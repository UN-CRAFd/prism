import { query } from "@/lib/db";

// Risk Owner (db/add-risk-owner.sql): risk_management.risk_owner_org holds the id of a
// participating project_organizations row (the same rows the Tranche release schedule uses);
// NULL means the project's lead organization. Until the migration has run the app works as
// before and simply has no owners. Only a positive answer is cached, so the column is picked
// up without a restart once the migration is applied.

let hasColCache = false;
export async function hasRiskOwnerCol(): Promise<boolean> {
  if (hasColCache) return true;
  const rows = await query<{ n: number }>(
    `SELECT COUNT(*)::int AS n
       FROM information_schema.columns
      WHERE table_schema = 'reporting_platform'
        AND table_name   = 'risk_management'
        AND column_name  = 'risk_owner_org'`
  );
  hasColCache = rows[0]?.n === 1;
  return hasColCache;
}

/** Select fragment (with leading comma) adding `effective_owner_org`: the owner of the risk's
 *  ORIGIN risk, so a carried-over risk always shows the owner set where it was first added. */
export async function ownerSelect(): Promise<string> {
  return (await hasRiskOwnerCol())
    ? `, (SELECT o.risk_owner_org FROM reporting_platform.risk_management o WHERE o.id = rm.origin_risk_id) AS effective_owner_org`
    : "";
}

export const LEAD_OWNER_VALUE = "lead";

export interface RiskOwnerOption {
  /** "lead" for the lead organization, otherwise the project_organizations id as a string. */
  value: string;
  /** Short name / abbreviation shown in tags and print. */
  abbr: string;
  /** Full name, for tooltips. */
  name: string;
}

/** The abbreviation of an organization name ("ICPAC: IGAD Climate …" → "ICPAC"). */
export function orgAbbr(name: string): string {
  const i = name.indexOf(":");
  return (i > 0 ? name.slice(0, i) : name).trim();
}

/** Lead organization + the project's PARTICIPATING organizations (never implementing ones). */
export async function loadOwnerOptions(projectId: number | string): Promise<RiskOwnerOption[]> {
  const lead = await query<{ short_name: string | null; long_name: string | null }>(
    `SELECT p.short_name, p.long_name
       FROM reporting_platform.projects pr
       JOIN reporting_platform.partners p ON p.id = pr.partner_id
      WHERE pr.id = $1`,
    [projectId]
  );
  const orgs = await query<{ id: number; name: string }>(
    `SELECT id, name FROM reporting_platform.project_organizations
      WHERE project_id = $1 AND type = 'participating'
      ORDER BY sort_order ASC, id ASC`,
    [projectId]
  );
  const out: RiskOwnerOption[] = [];
  const l = lead[0];
  const leadNames = new Set([l?.short_name, l?.long_name].filter(Boolean).map((v) => String(v).trim().toLowerCase()));
  if (l) {
    out.push({
      value: LEAD_OWNER_VALUE,
      abbr: (l.short_name ?? l.long_name ?? "").toUpperCase(),
      name: l.long_name ?? l.short_name ?? "",
    });
  }
  for (const o of orgs) {
    // The lead listed as a participating organization too: one option, not two.
    if (leadNames.has(o.name.trim().toLowerCase()) || leadNames.has(orgAbbr(o.name).toLowerCase())) continue;
    out.push({ value: String(o.id), abbr: orgAbbr(o.name), name: o.name });
  }
  return out;
}

/** Validate an owner coming from the client: null / "" / "lead" → NULL (lead); an id must be one
 *  of the project's participating organizations. `ok: false` = invalid. */
export async function resolveOwnerInput(
  projectId: number | string,
  raw: unknown
): Promise<{ ok: true; value: number | null } | { ok: false }> {
  if (raw === null || raw === undefined || raw === "" || raw === LEAD_OWNER_VALUE) return { ok: true, value: null };
  const id = Number(raw);
  if (!Number.isInteger(id)) return { ok: false };
  const opts = await loadOwnerOptions(projectId);
  return opts.some((o) => o.value === String(id)) ? { ok: true, value: id } : { ok: false };
}
