import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireSession, guardProject, guardProjectRow } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { refuseIfLocked } from "@/lib/contributor-lock";

// Master "complementary contributor" records — the contributing organisation
// (name, website, funding type), project-scoped. Sibling of transfer-partners.
//
//   POST   { project_id, contributor_name, website, funding_type }
//   PATCH  { id, contributor_name?, website?, funding_type? }
//   DELETE ?id=X   (cascades to complementary_data)

const ALLOWED = ["contributor_name", "website", "funding_type"] as const;

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { project_id } = body;
  if (!project_id) return NextResponse.json({ error: "project_id is required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardProject(session, project_id as string | number);
  if (gate) return gate;

  try {
    const maxRow = await query<{ max: number | null }>(
      `SELECT MAX(sort_order) AS max FROM reporting_platform.complementary_contributors WHERE project_id = $1`,
      [project_id]
    );
    const sortOrder = (maxRow[0]?.max ?? 0) + 1;

    const rows = await query(
      `INSERT INTO reporting_platform.complementary_contributors
         (project_id, contributor_name, website, funding_type, sort_order)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        project_id,
        (body.contributor_name as string) || null,
        (body.website as string) || null,
        (body.funding_type as string) || null,
        sortOrder,
      ]
    );
    return NextResponse.json(rows[0], { status: 201 });
  } catch (err) {
    logger.error("POST /api/complementary-contributors error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { id } = body;
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardProjectRow(session, "complementary_contributors", id as string | number);
  if (gate) return gate;

  // Identity fields of a row from an earlier report (a line in an earlier year) are locked.
  // The report being edited must be named so the check can't be skipped.
  if (!body.reportId) return NextResponse.json({ error: "reportId is required" }, { status: 400 });
  const locked = await refuseIfLocked("complementary", id as string | number, body.reportId as string | number);
  if (locked) return locked;

  const updates: string[] = [];
  const values: unknown[] = [id];
  for (const field of ALLOWED) {
    if (!(field in body)) continue;
    values.push((body[field] as string) || null);
    updates.push(`${field} = $${values.length}`);
  }
  if (updates.length === 0) {
    return NextResponse.json({ error: "No fields to update" }, { status: 400 });
  }

  try {
    // Set updated_at explicitly rather than relying on the DB trigger — the live
    // schema has drifted from db/schema.sql before, so don't assume the trigger
    // exists. Harmless if it does (it just re-sets the same instant).
    const rows = await query(
      `UPDATE reporting_platform.complementary_contributors
          SET ${updates.join(", ")}, updated_at = NOW()
        WHERE id = $1
      RETURNING *`,
      values
    );
    if (!rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(rows[0]);
  } catch (err) {
    logger.error("PATCH /api/complementary-contributors error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardProjectRow(session, "complementary_contributors", id);
  if (gate) return gate;

  const reportId = req.nextUrl.searchParams.get("reportId");
  if (!reportId) return NextResponse.json({ error: "reportId is required" }, { status: 400 });
  const locked = await refuseIfLocked("complementary", id, reportId);
  if (locked) return locked;

  try {
    await query(`DELETE FROM reporting_platform.complementary_contributors WHERE id = $1`, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error("DELETE /api/complementary-contributors error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
