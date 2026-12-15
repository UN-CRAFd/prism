// ─────────────────────────────────────────────────────────────────────────────
// Single choke point for writing entries to reporting_platform.version_log.
//
// Every status transition on a report, prodoc, or project must go through
// `logStatusChange` rather than issuing ad-hoc INSERTs in route handlers.
// Centralising here means auditing, field changes, and new entity types only
// need to be updated in one place.
//
// Append-only by design: the `prism_app` database role has INSERT and SELECT
// on version_log — no UPDATE or DELETE. A log entry is an immutable fact that
// a transition happened; removing or altering rows would compromise the audit
// trail. See db/roles.sql.
//
// Transaction handling:
//   - No client passed → uses the module-level `query` helper (pool checkout,
//     auto-release). Errors are caught and logged; the caller's action proceeds.
//   - Client passed → uses client.query so the INSERT joins the caller's
//     transaction. Errors are rethrown: the caller must roll back rather than
//     commit a status change with no corresponding log entry.
// ─────────────────────────────────────────────────────────────────────────────

import { PoolClient } from "pg";
import { query } from "@/lib/db";
import { logger } from "@/lib/logger";

// Schema-drift guard: project_title / partner_name come from db/version-log-keep-history.sql.
// Until it has run, rows are written without them (as before). Only a positive answer is
// cached, so the new columns are picked up without a restart once the migration is applied.
let hasSnapshotColsCache = false;
export async function hasSnapshotCols(client?: PoolClient): Promise<boolean> {
  if (hasSnapshotColsCache) return true;
  const sql = `SELECT COUNT(*)::int AS n
                 FROM information_schema.columns
                WHERE table_schema = 'reporting_platform'
                  AND table_name   = 'version_log'
                  AND column_name  = ANY($1::text[])`;
  const args = [["project_title", "partner_name"]];
  const rows = client ? (await client.query<{ n: number }>(sql, args)).rows : await query<{ n: number }>(sql, args);
  hasSnapshotColsCache = rows[0]?.n === 2;
  return hasSnapshotColsCache;
}

// Schema-drift guard for actor_email (db/add-version-log-actor-email.sql). Same approach as above:
// only a positive answer is cached, so the column is used without a restart once it exists.
let hasActorEmailCache = false;
export async function hasActorEmailCol(client?: PoolClient): Promise<boolean> {
  if (hasActorEmailCache) return true;
  try {
    const sql = `SELECT COUNT(*)::int AS n
                   FROM information_schema.columns
                  WHERE table_schema = 'reporting_platform'
                    AND table_name   = 'version_log'
                    AND column_name  = 'actor_email'`;
    const rows = client ? (await client.query<{ n: number }>(sql)).rows : await query<{ n: number }>(sql);
    hasActorEmailCache = rows[0]?.n === 1;
  } catch {
    hasActorEmailCache = false;
  }
  return hasActorEmailCache;
}

export interface VersionLogEntry {
  entity_type: "report" | "prodoc" | "project" | "partner" | "update";
  entity_id: number;
  entity_label?: string | null;
  /** Null for entries not tied to a project (partner deletions). */
  project_id: number | null;
  from_status?: string | null;
  to_status: string;
  actor_role: "admin" | "partner";
  actor_org?: string | null;
  actor_name?: string | null;
  /** Email of the admin picked in the status-change dialog; stored once the column exists. */
  actor_email?: string | null;
  reason?: string | null;
}

export async function logStatusChange(
  entry: VersionLogEntry,
  client?: PoolClient
): Promise<void> {
  const {
    entity_type,
    entity_id,
    entity_label,
    project_id,
    from_status,
    to_status,
    actor_role,
    actor_org,
    actor_name,
    actor_email,
    reason,
  } = entry;

  // Every row also stores the project title and partner name, so the entry still reads
  // correctly after the project is deleted (project_id is then set to NULL).
  let withSnapshot = false;
  try {
    withSnapshot = await hasSnapshotCols(client);
  } catch {
    withSnapshot = false;
  }
  const withEmail = await hasActorEmailCol(client);
  const emailCol = withEmail ? ", actor_email" : "";
  const emailVal = withEmail ? ", $11" : "";
  const sql = withSnapshot
    ? `
    INSERT INTO reporting_platform.version_log
      (entity_type, entity_id, entity_label, project_id,
       from_status, to_status, actor_role, actor_org, actor_name,
       reason, snapshot, project_title, partner_name${emailCol})
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULL,
      (SELECT p.project_title FROM reporting_platform.projects p WHERE p.id = $4),
      CASE WHEN $1::text = 'partner'
        THEN (SELECT COALESCE(pt.long_name, pt.short_name)
                FROM reporting_platform.partners pt WHERE pt.id = $2)
        ELSE (SELECT COALESCE(pt.long_name, pt.short_name)
                FROM reporting_platform.projects p
                JOIN reporting_platform.partners pt ON pt.id = p.partner_id
               WHERE p.id = $4)
      END${emailVal})
  `
    : `
    INSERT INTO reporting_platform.version_log
      (entity_type, entity_id, entity_label, project_id,
       from_status, to_status, actor_role, actor_org, actor_name,
       reason, snapshot${emailCol})
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULL${emailVal})
  `;

  const params = [
    entity_type,
    entity_id,
    entity_label ?? null,
    project_id,
    from_status ?? null,
    to_status,
    actor_role,
    actor_org ?? null,
    actor_name ?? null,
    reason ?? null,
    ...(withEmail ? [actor_email ?? null] : []),
  ];

  if (client) {
    // Inside a transaction — rethrow so the caller can roll back.
    await client.query(sql, params);
  } else {
    try {
      await query(sql, params);
    } catch (err) {
      logger.error("version_log insert failed", err, { entity_type, entity_id });
    }
  }
}

/** Reads { actor_name, reason } from a DELETE request body. Returns null when the name is
 *  missing or blank (the caller answers 400 "Please enter your name"). */
export async function readDeleteActor(
  request: Request
): Promise<{ actorName: string; reason: string | null } | null> {
  const body = (await request.json().catch(() => null)) as { actor_name?: unknown; reason?: unknown } | null;
  const actorName = typeof body?.actor_name === "string" ? body.actor_name.trim() : "";
  if (!actorName) return null;
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  return { actorName, reason: reason || null };
}
