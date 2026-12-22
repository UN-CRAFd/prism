import { NextResponse } from "next/server";
import pool, { query } from "@/lib/db";
import { requireSession, requireAdmin, guardProject, guardProjectOpen } from "@/lib/authz";
import { sanitizeRichText } from "@/lib/sanitize";
import { isGrantSizeOutOfRange } from "@/lib/grant-limits";
import { logger } from "@/lib/logger";
import { logStatusChange, readDeleteActor } from "@/lib/version-log";
import { ADMIN_ONLY_CLASSIFICATION_FIELDS, stripAdminOnlyProjectFields } from "@/lib/project-fields";
import { refreshProjectStatuses } from "@/lib/project-status";
import { isValidISODate, monthsRoundedUp } from "@/lib/project-dates";
import labels from "@/lib/labels";

const ALLOWED_FIELDS = [
  "partner_id", "project_title", "short_name", "description", "status",
  "mptfo_project_number", "grant_size_usd", "project_start_date", "project_duration_months", "end_date", "geographic_scope",
  "keyword",
  "universal_markers", "optional_markers", "fund_specific_markers", "indirect_cost_rate",
  "allocation_modality", "investment_type", "investment_theme", "gender_equality_marker",
];

// Fields only an admin may write. `partner_id` would let a partner reassign the
// project to another organization (ownership escalation); `short_name` is the
// routing slug; `indirect_cost_rate` is admin-owned (the rate lives on the admin
// expenditure tab); `mptfo_project_number` is Secretariat-assigned.
// `implementing_partners` is intentionally NOT here — partners may list their
// participating organizations & implementing partners in the prodoc.
// Non-admin sessions have these fields silently ignored rather than trusted from
// the request body.
const ADMIN_ONLY_FIELDS = new Set([
  "partner_id", "short_name", "status", "indirect_cost_rate", "mptfo_project_number",
  ...ADMIN_ONLY_CLASSIFICATION_FIELDS,
]);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await requireSession();
    if (session instanceof NextResponse) return session;
    const gate = await guardProject(session, id);
    if (gate) return gate;

    const rows = await query(
      `SELECT p.*, pr.short_name AS partner_short_name, pr.long_name AS partner_long_name
         FROM reporting_platform.projects p
         JOIN reporting_platform.partners pr ON pr.id = p.partner_id
        WHERE p.id = $1`,
      [id]
    );
    if (rows.length === 0) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    const row = rows[0] as Record<string, unknown>;
    return NextResponse.json(session.role === "admin" ? row : stripAdminOnlyProjectFields(row));
  } catch (err) {
    logger.error("GET /api/projects/[id] error:", err);
    return NextResponse.json({ error: "Failed to load project" }, { status: 500 });
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await requireSession();
    if (session instanceof NextResponse) return session;
    const gate = await guardProject(session, id);
    if (gate) return gate;
    const openGate = await guardProjectOpen(session, id);
    if (openGate) return openGate;

    const body = await request.json();

    if (body.description !== undefined) {
      body.description = sanitizeRichText(body.description as string);
    }

    // projects.grant_size_usd is NUMERIC(15,2); cap it before it reaches the UPDATE.
    if (body.grant_size_usd !== undefined && body.grant_size_usd !== null
        && isGrantSizeOutOfRange(Number(body.grant_size_usd))) {
      return NextResponse.json(
        { error: "Requested funding amount must be between 0 and 1,000,000,000 USD." },
        { status: 400 }
      );
    }

    // End date: "" means cleared. The project's months are DERIVED from start → end (rounded up)
    // whenever the resulting row has both dates, so a client-sent months value is ignored then.
    if (body.end_date === "") body.end_date = null;
    if (body.project_start_date === "") body.project_start_date = null;
    if (body.end_date !== undefined && body.end_date !== null && !isValidISODate(body.end_date)) {
      return NextResponse.json({ error: "End date must be a valid date (YYYY-MM-DD)." }, { status: 400 });
    }
    let derivedMonths: number | null = null;
    if (body.end_date !== undefined || body.project_start_date !== undefined || body.project_duration_months !== undefined) {
      const cur = await query<{ s: string | null; e: string | null }>(
        `SELECT TO_CHAR(project_start_date, 'YYYY-MM-DD') AS s, TO_CHAR(end_date, 'YYYY-MM-DD') AS e
           FROM reporting_platform.projects WHERE id = $1`,
        [id]
      );
      if (cur.length) {
        const start = (body.project_start_date !== undefined ? body.project_start_date : cur[0].s) as string | null;
        const end = (body.end_date !== undefined ? body.end_date : cur[0].e) as string | null;
        if (start && end) {
          if (end <= start) {
            return NextResponse.json({ error: labels.adminPagesProjects.endBeforeStart }, { status: 400 });
          }
          derivedMonths = monthsRoundedUp(start, end);
        }
      }
    }

    const setClauses: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    for (const field of ALLOWED_FIELDS) {
      if (body[field] === undefined) continue;
      if (session.role !== "admin" && ADMIN_ONLY_FIELDS.has(field)) continue;
      if (field === "project_duration_months" && derivedMonths !== null) continue; // derived below
      setClauses.push(`${field} = $${idx++}`);
      // `description` is rich-text HTML rendered later via dangerouslySetInnerHTML;
      // sanitize it on write so a stored payload can't execute in a viewer's browser.
      values.push(field === "description" ? sanitizeRichText(body[field] as string) : body[field]);
    }

    if (derivedMonths !== null) {
      setClauses.push(`project_duration_months = $${idx++}`);
      values.push(derivedMonths);
    }

    // Project status: picking one by hand (admin) marks it manual, so the automatic
    // rules leave it alone; `status_manual: false` ("Automatic") hands it back.
    const backToAuto = session.role === "admin" && body.status_manual === false;
    if (session.role === "admin" && body.status !== undefined && !backToAuto) {
      setClauses.push("status_manual = true");
    }
    if (backToAuto) setClauses.push("status_manual = false");
    const datesChanged = body.project_start_date !== undefined || body.project_duration_months !== undefined || body.end_date !== undefined;

    // Editor grants (prodoc edit rights) are admin-only — an editor must not be
    // able to grant rights to others. Only reconcile when the key is present.
    const manageEditors = session.role === "admin" && body.editor_partner_ids !== undefined;
    const partnerIdForFilter = Number(body.partner_id);
    const editorIds = manageEditors && Array.isArray(body.editor_partner_ids)
      ? [...new Set((body.editor_partner_ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n !== partnerIdForFilter))]
      : [];

    if (setClauses.length === 0 && !manageEditors) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      let row: Record<string, unknown> | undefined;
      if (setClauses.length > 0) {
        values.push(id);
        const upd = await client.query(
          `UPDATE reporting_platform.projects SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`,
          values
        );
        if (upd.rows.length === 0) {
          await client.query("ROLLBACK");
          return NextResponse.json({ error: "Project not found" }, { status: 404 });
        }
        row = upd.rows[0];
      } else {
        const cur = await client.query(`SELECT * FROM reporting_platform.projects WHERE id = $1`, [id]);
        if (cur.rows.length === 0) {
          await client.query("ROLLBACK");
          return NextResponse.json({ error: "Project not found" }, { status: 404 });
        }
        row = cur.rows[0];
      }

      // Recompute the automatic status when the project went back to Automatic or
      // its dates changed (end date = start + duration); then return the fresh row.
      if (backToAuto || datesChanged) {
        await refreshProjectStatuses(client, Number(id));
        const fresh = await client.query(`SELECT * FROM reporting_platform.projects WHERE id = $1`, [id]);
        if (fresh.rows.length) row = fresh.rows[0];
      }

      if (manageEditors) {
        // Full replace: delete grants not in the new set, then upsert the set.
        await client.query(
          `DELETE FROM reporting_platform.project_editors
            WHERE project_id = $1 AND NOT (partner_id = ANY($2::int[]))`,
          [id, editorIds]
        );
        if (editorIds.length) {
          await client.query(
            `INSERT INTO reporting_platform.project_editors (project_id, partner_id)
             SELECT $1, unnest($2::int[])
             ON CONFLICT DO NOTHING`,
            [id, editorIds]
          );
        }
      }

      await client.query("COMMIT");
      return NextResponse.json(session.role === "admin" || !row ? row : stripAdminOnlyProjectFields(row));
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error("PUT /api/projects/[id] error:", err);
    return NextResponse.json({ error: "Failed to update project" }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const actor = await readDeleteActor(request);
  if (!actor) return NextResponse.json({ error: "Please enter your name" }, { status: 400 });

  const { id } = await params;

  // The prodoc (data_type='prodoc') is an inseparable part of the project and is
  // deleted with it. Real reporting-year rows (data_type='report') still block —
  // those carry submitted data and must be removed deliberately first.
  const client = await pool.connect();
  try {
    const realReports = await client.query(
      `SELECT id FROM reporting_platform.reports WHERE project_id = $1 AND data_type IN ('report', 'update') LIMIT 1`,
      [id]
    );
    if (realReports.rows.length > 0) {
      return NextResponse.json(
        { error: "Cannot delete project with existing reports or project updates. Remove them first." },
        { status: 409 }
      );
    }

    await client.query("BEGIN");
    const found = await client.query<{ id: number; project_title: string; prodoc_id: number | null; prodoc_status: string | null }>(
      `SELECT p.id, p.project_title,
              (SELECT r.id FROM reporting_platform.reports r WHERE r.project_id = p.id AND r.data_type = 'prodoc' LIMIT 1) AS prodoc_id,
              (SELECT r.status FROM reporting_platform.reports r WHERE r.project_id = p.id AND r.data_type = 'prodoc' LIMIT 1) AS prodoc_status
         FROM reporting_platform.projects p WHERE p.id = $1 FOR UPDATE OF p`,
      [id]
    );
    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    // Log first, in this transaction: if the entry can't be written, nothing is deleted.
    await logStatusChange(
      {
        entity_type: "prodoc",
        entity_id: found.rows[0].prodoc_id ?? found.rows[0].id,
        entity_label: found.rows[0].project_title,
        project_id: found.rows[0].id,
        from_status: found.rows[0].prodoc_status,
        to_status: "Deleted",
        actor_role: "admin",
        actor_name: actor.actorName,
        reason: actor.reason,
      },
      client
    );
    // Drop the prodoc first (reports.project_id is ON DELETE RESTRICT); its
    // section data cascades via report_id. Project-level children cascade with
    // the project itself.
    await client.query(
      `DELETE FROM reporting_platform.reports WHERE project_id = $1 AND data_type = 'prodoc'`,
      [id]
    );
    const deleted = await client.query(
      `DELETE FROM reporting_platform.projects WHERE id = $1 RETURNING id`,
      [id]
    );
    if (deleted.rows.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    logger.error("DELETE /api/projects/[id] error:", err);
    return NextResponse.json({ error: "Failed to delete project" }, { status: 500 });
  } finally {
    client.release();
  }
}
