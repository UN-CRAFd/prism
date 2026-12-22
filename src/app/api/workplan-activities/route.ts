import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { quarterFromDate } from "@/lib/workplan";
import { requireSession, guardProject, guardProjectRow, guardProjectOpen } from "@/lib/authz";
import { hasWorkplanDescriptionCols, cleanDescription } from "@/lib/workplan-descriptions";
import { logger } from "@/lib/logger";

// ── Master workplan structure (project-level, admin-owned) ───────────────────
//
// The quarter range is derived from the project's start date + duration.
//
// GET    ?projectId=  → { range: {start,end}, activities: [...] }
// POST   { projectId, ...activityFields }        → create activity
// PATCH  { id, ...activityFields }               → update one activity
// DELETE ?id=         → delete activity
//
// Descriptions (db/add-workplan-descriptions.sql): `description` is the activity's own,
// `objective_description` the output's (sent with every row of the output, like objective_text).
// Ignored until the migration has run, and for a partner once the project document is no
// longer editable (Open / Partner Review) — the rest of the row still saves as before.

const ACTIVITY_FIELDS = [
  "outcome",
  "objective_num",
  "objective_text",
  "activity_num",
  "activity_text",
  "implementing_agent",
  "planned_quarters",
] as const;

function toQuarters(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  return [];
}

async function loadRange(projectId: string | number) {
  const rows = await query<{ start_date: string | null; end_date: string | null }>(
    `SELECT TO_CHAR(project_start_date, 'YYYY-MM-DD') AS start_date,
            TO_CHAR(COALESCE(end_date, reporting_platform.project_end_date(project_start_date, project_duration_months)), 'YYYY-MM-DD') AS end_date
       FROM reporting_platform.projects WHERE id = $1`,
    [projectId]
  );
  return {
    start: quarterFromDate(rows[0]?.start_date),
    end: quarterFromDate(rows[0]?.end_date),
  };
}

export async function GET(req: NextRequest) {
  const projectId = req.nextUrl.searchParams.get("projectId");
  if (!projectId) return NextResponse.json({ error: "projectId required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardProject(session, projectId);
  if (gate) return gate;

  try {
    const activities = await query(
      `SELECT * FROM reporting_platform.workplan_activities
        WHERE project_id = $1
        ORDER BY sort_order ASC, id ASC`,
      [projectId]
    );
    const range = await loadRange(projectId);
    return NextResponse.json({ range, activities, descriptionsAvailable: await hasWorkplanDescriptionCols() });
  } catch (err) {
    logger.error("GET /api/workplan-activities error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { projectId } = body;
  if (!projectId) return NextResponse.json({ error: "projectId required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardProject(session, projectId as string | number);
  if (gate) return gate;

  try {
    let sortOrder: number;
    if (typeof body.sort_order === "number") {
      sortOrder = body.sort_order;
    } else {
      const maxRow = await query<{ max: number | null }>(
        `SELECT MAX(sort_order) AS max FROM reporting_platform.workplan_activities WHERE project_id = $1`,
        [projectId]
      );
      sortOrder = (maxRow[0]?.max ?? 0) + 1;
    }

    const withDescriptions = (await hasWorkplanDescriptionCols())
      && ("description" in body || "objective_description" in body)
      && (await guardProjectOpen(session, projectId as string | number)) === null;
    const rows = await query(
      `INSERT INTO reporting_platform.workplan_activities
         (project_id, outcome, objective_num, objective_text,
          activity_num, activity_text, implementing_agent, planned_quarters, sort_order${withDescriptions ? ", description, objective_description" : ""})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9${withDescriptions ? ", $10, $11" : ""})
       RETURNING *`,
      [
        projectId,
        (body.outcome as string) || null,
        (body.objective_num as string) || null,
        (body.objective_text as string) || null,
        (body.activity_num as string) || null,
        (body.activity_text as string) || null,
        (body.implementing_agent as string) || null,
        JSON.stringify(toQuarters(body.planned_quarters)),
        sortOrder,
        ...(withDescriptions ? [cleanDescription(body.description), cleanDescription(body.objective_description)] : []),
      ]
    );
    return NextResponse.json(rows[0], { status: 201 });
  } catch (err) {
    logger.error("POST /api/workplan-activities error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Update one activity.
  const { id } = body;
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardProjectRow(session, "workplan_activities", id as string | number);
  if (gate) return gate;

  const updates: string[] = [];
  const values: unknown[] = [id];
  for (const field of ACTIVITY_FIELDS) {
    if (!(field in body)) continue;
    if (field === "planned_quarters") {
      values.push(JSON.stringify(toQuarters(body[field])));
      updates.push(`planned_quarters = $${values.length}::jsonb`);
    } else {
      values.push((body[field] as string) || null);
      updates.push(`${field} = $${values.length}`);
    }
  }
  if (typeof body.sort_order === "number") {
    values.push(body.sort_order);
    updates.push(`sort_order = $${values.length}`);
  }
  if (("description" in body || "objective_description" in body) && (await hasWorkplanDescriptionCols())) {
    const owner = await query<{ project_id: number }>(
      `SELECT project_id FROM reporting_platform.workplan_activities WHERE id = $1`,
      [id]
    );
    if (owner.length && (await guardProjectOpen(session, owner[0].project_id)) === null) {
      for (const field of ["description", "objective_description"] as const) {
        if (!(field in body)) continue;
        values.push(cleanDescription(body[field]));
        updates.push(`${field} = $${values.length}`);
      }
    }
  }
  if (updates.length === 0) return NextResponse.json({ error: "No fields to update" }, { status: 400 });

  try {
    const rows = await query(
      `UPDATE reporting_platform.workplan_activities
          SET ${updates.join(", ")}
        WHERE id = $1
      RETURNING *`,
      values
    );
    if (!rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(rows[0]);
  } catch (err) {
    logger.error("PATCH /api/workplan-activities error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardProjectRow(session, "workplan_activities", id);
  if (gate) return gate;

  try {
    await query(`DELETE FROM reporting_platform.workplan_activities WHERE id = $1`, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error("DELETE /api/workplan-activities error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
