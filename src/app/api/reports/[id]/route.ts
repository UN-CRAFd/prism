import { NextRequest, NextResponse } from "next/server";
import pool, { query } from "@/lib/db";
import { requireSession, requireAdmin, guardReport, forbidden } from "@/lib/authz";
import { loadOptionOverrides } from "@/lib/option-settings";
import { optionValues } from "@/lib/options";
import { logger } from "@/lib/logger";
import { logStatusChange, readDeleteActor } from "@/lib/version-log";
import { refreshProjectStatuses } from "@/lib/project-status";
import { hasUpdateModuleColumns } from "@/lib/update-columns";
import { hasUpdateIndex } from "@/lib/report-conflict";
import { documentTitle } from "@/lib/project-updates";
import { submissionDateError } from "@/lib/submission-date";

const ALLOWED_FIELDS = ["year", "report_submission_date", "authorized", "status"];

// GET /api/reports/[id]
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await requireSession();
    if (session instanceof NextResponse) return session;
    const gate = await guardReport(session, id);
    if (gate) return gate;

    // Project-update name parts (documentTitle()), each behind its migration guard.
    const updateCols = [
      ...((await hasUpdateModuleColumns()) ? ["r.update_types"] : []),
      ...((await hasUpdateIndex()) ? ["r.update_index"] : []),
    ];
    const rows = await query(
      `SELECT
         r.id, r.project_id, r.year, r.report_type, r.data_type,
         r.report_submission_date, r.authorized, r.status, r.created_at, r.show_final_budget, r.show_annual_budget,
         ${updateCols.length ? updateCols.join(", ") + "," : ""}
         p.project_title,
         p.short_name   AS project_short_name,
         pt.short_name  AS partner_short_name,
         pt.long_name   AS partner_long_name
       FROM reporting_platform.reports  r
       JOIN reporting_platform.projects p  ON p.id  = r.project_id
       JOIN reporting_platform.partners pt ON pt.id = p.partner_id
       WHERE r.id = $1`,
      [id]
    );
    if (rows.length === 0) return NextResponse.json({ error: "Report not found" }, { status: 404 });
    return NextResponse.json(rows[0]);
  } catch (err) {
    logger.error("GET /api/reports/[id] error:", err);
    return NextResponse.json({ error: "Failed to fetch report" }, { status: 500 });
  }
}

// PUT /api/reports/[id] — update report fields
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    // Admin-only: partners authorise reports through /api/overview, which
    // enforces the Open-report lock. This route must never accept partner writes.
    const session = await requireAdmin();
    if (session instanceof NextResponse) return session;
    const gate = await guardReport(session, id);
    if (gate) return gate;

    const body = await request.json();

    await loadOptionOverrides(); // editable report statuses reflect admin overrides
    // Project documents have their own workflow list (Open / Under Review /
    // Approved); reports and project updates use the report-status list.
    let validStatuses = new Set(optionValues("reportStatus"));
    if (body.status !== undefined) {
      const kind = await query<{ data_type: string }>(
        `SELECT data_type FROM reporting_platform.reports WHERE id = $1`,
        [id]
      );
      if (kind[0]?.data_type === "prodoc") validStatuses = new Set(optionValues("prodocStatus"));
    }

    // The submission (due) date must be after the project's start date.
    if (typeof body.report_submission_date === "string" && body.report_submission_date) {
      const proj = await query<{ start: string | null }>(
        `SELECT TO_CHAR(pr.project_start_date, 'YYYY-MM-DD') AS start
           FROM reporting_platform.reports r
           JOIN reporting_platform.projects pr ON pr.id = r.project_id
          WHERE r.id = $1`,
        [id]
      );
      const dateErr = submissionDateError(body.report_submission_date, proj[0]?.start);
      if (dateErr) return NextResponse.json({ error: dateErr }, { status: 400 });
    }

    const setClauses: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    for (const field of ALLOWED_FIELDS) {
      if (body[field] === undefined) continue;
      if (field === "status" && !validStatuses.has(body[field] as string)) {
        return NextResponse.json({ error: "Invalid status value" }, { status: 400 });
      }
      if (field === "year") {
        const y = Number(body.year);
        if (!Number.isInteger(y) || y < 2020 || y > 2050) {
          return NextResponse.json({ error: "Invalid year" }, { status: 400 });
        }
        setClauses.push(`year = $${idx++}`);
        values.push(y);
        continue;
      }
      if (field === "authorized" && typeof body.authorized !== "boolean") {
        return NextResponse.json({ error: "authorized must be true or false" }, { status: 400 });
      }
      setClauses.push(`${field} = $${idx++}`);
      values.push(body[field]);
    }

    if (setClauses.length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }

    // Fetch current state before updating, so we can detect a status change and
    // record the log entry with the correct from_status and entity context.
    const current = await query<{ status: string; data_type: string; year: number; report_type: string; project_id: number }>(
      `SELECT status, data_type, year, report_type, project_id
         FROM reporting_platform.reports WHERE id = $1`,
      [id]
    );
    if (current.length === 0) {
      return NextResponse.json({ error: "Report not found" }, { status: 404 });
    }
    const { status: fromStatus, data_type, year, report_type, project_id } = current[0];

    const newStatus = body.status as string | undefined;
    const statusChanging = newStatus !== undefined && newStatus !== fromStatus;

    if (!statusChanging) {
      // No status transition — plain update, no transaction needed.
      values.push(id);
      const rows = await query(
        `UPDATE reporting_platform.reports SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`,
        values
      );
      if (rows.length === 0) {
        return NextResponse.json({ error: "Report not found" }, { status: 404 });
      }
      return NextResponse.json(rows[0]);
    }

    // Status is changing — run the update and log write in one transaction so a
    // failed log entry rolls back the status change rather than leaving it unrecorded.
    const entityType = data_type === "prodoc" ? "prodoc" : "report";
    const entityLabel = data_type === "prodoc"
      ? "Project Document"
      : report_type
        ? `${report_type.charAt(0).toUpperCase()}${report_type.slice(1)} Report ${year}`
        : `Annual Report ${year}`;

    // Moving to Under Review is a submission: record when (same as report-submit / prodoc-submit).
    if (newStatus === "Under Review") setClauses.push("submitted_at = now()");

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      values.push(id);
      const updateResult = await client.query(
        `UPDATE reporting_platform.reports SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`,
        values
      );
      if (updateResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Report not found" }, { status: 404 });
      }

      await logStatusChange(
        {
          entity_type: entityType,
          entity_id: Number(id),
          entity_label: entityLabel,
          project_id,
          from_status: fromStatus,
          to_status: newStatus,
          actor_role: session.role,
          actor_org: session.org ?? null,
          actor_name: (body.actor_name as string | undefined) ?? null,
          actor_email: typeof body.actor_email === "string" ? body.actor_email.trim().slice(0, 254) || null : null,
          reason: (body.reason as string | undefined) ?? null,
        },
        client
      );

      // A workflow change (a project document becoming Approved, the final report
      // being Closed, …) can change the project's automatic status — recompute it in
      // this same transaction (manual projects are skipped; changes are logged).
      await refreshProjectStatuses(client, project_id);

      await client.query("COMMIT");
      return NextResponse.json(updateResult.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error("PUT /api/reports/[id] error:", err);
    return NextResponse.json({ error: "Failed to update report" }, { status: 500 });
  }
}

// PATCH /api/reports/[id] — update risk_shared_years (admin only)
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const { id } = await params;
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const years = body.risk_shared_years;
  if (!Array.isArray(years) || !years.every((y) => Number.isInteger(Number(y)))) {
    return NextResponse.json({ error: "risk_shared_years must be an integer array" }, { status: 400 });
  }
  const yearInts = years.map(Number);

  try {
    const report = await query<{ project_id: number; year: number }>(
      `SELECT project_id, year FROM reporting_platform.reports WHERE id = $1 AND data_type = 'report'`,
      [id]
    );
    if (!report.length) return NextResponse.json({ error: "Report not found" }, { status: 404 });

    if (yearInts.length > 0) {
      const { project_id, year: currentYear } = report[0];
      const pastYears = await query<{ year: number }>(
        `SELECT year FROM reporting_platform.reports
          WHERE project_id = $1 AND data_type = 'report' AND year < $2`,
        [project_id, currentYear]
      );
      const validSet = new Set(pastYears.map((r) => r.year));
      if (!yearInts.every((y) => validSet.has(y))) {
        return NextResponse.json({ error: "Some years are not past years of this project" }, { status: 400 });
      }
    }

    await query(
      `UPDATE reporting_platform.reports SET risk_shared_years = $1 WHERE id = $2`,
      [yearInts, id]
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error("PATCH /api/reports/[id] error:", err);
    return NextResponse.json({ error: "Failed to update report" }, { status: 500 });
  }
}

// DELETE /api/reports/[id] — delete a report (indicator_data cascade)
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const actor = await readDeleteActor(request);
  if (!actor) return NextResponse.json({ error: "Please enter your name" }, { status: 400 });

  const client = await pool.connect();
  try {
    const { id } = await params;
    const updateCols = [
      ...((await hasUpdateModuleColumns()) ? ["update_types"] : []),
      ...((await hasUpdateIndex()) ? ["update_index"] : []),
    ];
    await client.query("BEGIN");
    const found = await client.query<{
      id: number; project_id: number; status: string | null; data_type: string;
      report_type: string | null; year: number;
      update_types?: string[] | null; update_index?: string | null;
    }>(
      `SELECT id, project_id, status, data_type, report_type, year${updateCols.map((c) => `, ${c}`).join("")}
         FROM reporting_platform.reports WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Report not found" }, { status: 404 });
    }
    const doc = found.rows[0];
    // A project always keeps exactly one project document, so prodocs can't be
    // deleted — only reporting-year rows can.
    if (doc.data_type === "prodoc") {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: "Project documents cannot be deleted; each project keeps exactly one." },
        { status: 409 }
      );
    }

    await logStatusChange(
      {
        entity_type: doc.data_type === "update" ? "update" : "report",
        entity_id: doc.id,
        entity_label: documentTitle(doc),
        project_id: doc.project_id,
        from_status: doc.status,
        to_status: "Deleted",
        actor_role: "admin",
        actor_name: actor.actorName,
        reason: actor.reason,
      },
      client
    );
    await client.query(`DELETE FROM reporting_platform.reports WHERE id = $1`, [id]);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    logger.error("DELETE /api/reports/[id] error:", err);
    return NextResponse.json({ error: "Failed to delete report" }, { status: 500 });
  } finally {
    client.release();
  }
}
