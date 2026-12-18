import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireSession, requireAdmin, guardReport, guardRow } from "@/lib/authz";
import { logger } from "@/lib/logger";

// Testimonials section (qualitative). Two kinds, each with its own per-report cap:
//   • leadership — exactly one quote from the organisation's leadership (max 1)
//   (partner/user quotes, kind 'partner', were removed: old rows stay readable
//    and editable by id, but no new ones can be added)
//   • ground     — "Photos from Project Implementation": up to five implementation photos
//                  (max 5 rows); `quote` holds the description & caption,
//                  and its one photo (upload or link, with caption and
//                  credits) is its testimonial_photos row
// GET ?reportId=&kind= (kind optional), POST { reportId, kind, ... }, PATCH { id, ... }, DELETE ?id=
// Photos are now stored in testimonial_photos (many per testimonial); the GET
// response includes a `photos` array per row (no bytes — same fields as the
// /api/testimonial-photos list endpoint).

const FIELDS = ["quote", "person_name", "person_title"] as const;
const KIND_MAX: Record<string, number> = { leadership: 1, ground: 5 };

const RETURN_COLS = `id, report_id, kind, ${FIELDS.join(", ")}, sort_order`;

const PHOTO_COLS =
  "id, testimonial_id, photo_link, photo_file_name, photo_mime_type, photo_size_bytes, (photo_content IS NOT NULL) AS has_file, photo_label, photo_credits, sort_order";

// Author / Title of the leadership quote: at most 100 characters.
const PERSON_MAX = 100;
const PERSON_LABEL: Record<string, string> = { person_name: "Author", person_title: "Title" };
function tooLong(body: Record<string, unknown>, keep: Record<string, unknown> = {}): string | null {
  for (const f of ["person_name", "person_title"]) {
    const v = body[f];
    // A longer value already saved is left alone (only newly entered text is checked).
    if (typeof v === "string" && v.length > PERSON_MAX && v !== keep[f]) {
      return `${PERSON_LABEL[f]} must be at most ${PERSON_MAX} characters.`;
    }
  }
  return null;
}

type Kind = "leadership" | "ground";

function isKind(v: unknown): v is Kind {
  return v === "leadership" || v === "ground";
}

const KIND_NOUN: Record<Kind, [string, string]> = {
  leadership: ["leadership quote", "leadership quotes"],
  ground: ["project implementation photo", "project implementation photos"],
};

export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  const reportId = req.nextUrl.searchParams.get("reportId");
  const kind = req.nextUrl.searchParams.get("kind");
  try {
    if (reportId) {
      const gate = await guardReport(session, reportId);
      if (gate) return gate;
      const params: unknown[] = [reportId];
      let where = "report_id = $1";
      if (kind && isKind(kind)) {
        params.push(kind);
        where += " AND kind = $2";
      }
      const rows = await query(
        `SELECT ${RETURN_COLS}
           FROM reporting_platform.testimonials
          WHERE ${where}
          ORDER BY sort_order ASC, id ASC`,
        params
      );
      // Attach photos for each testimonial (no bytes).
      const typedRows = rows as Array<{ id: number } & Record<string, unknown>>;
      const ids = typedRows.map((r) => r.id);
      const photos = ids.length
        ? await query(
            `SELECT ${PHOTO_COLS}
               FROM reporting_platform.testimonial_photos
              WHERE testimonial_id = ANY($1)
              ORDER BY sort_order ASC, id ASC`,
            [ids]
          )
        : [];
      const photosByTestimonial = new Map<number, unknown[]>();
      for (const ph of photos as Array<{ testimonial_id: number }>) {
        const arr = photosByTestimonial.get(ph.testimonial_id) ?? [];
        arr.push(ph);
        photosByTestimonial.set(ph.testimonial_id, arr);
      }
      return NextResponse.json(
        typedRows.map((r) => ({ ...r, photos: photosByTestimonial.get(r.id) ?? [] }))
      );
    }

    // Cross-report listing with project/partner context (admin / export views).
    const gate = await requireAdmin();
    if (gate instanceof NextResponse) return gate;
    const rows = await query(
      `SELECT
         t.id, t.report_id, t.kind, ${FIELDS.map((f) => `t.${f}`).join(", ")},
         t.sort_order,
         r.year, r.report_type,
         p.project_title, p.short_name AS project_short_name,
         pt.short_name AS partner_short_name, pt.long_name AS partner_long_name
       FROM reporting_platform.testimonials t
       JOIN reporting_platform.reports  r  ON r.id  = t.report_id
       JOIN reporting_platform.projects p  ON p.id  = r.project_id
       JOIN reporting_platform.partners pt ON pt.id = p.partner_id
       WHERE r.data_type = 'report'
       ORDER BY r.year DESC, pt.short_name, p.project_title, t.kind, t.sort_order`
    );
    const typedRows2 = rows as Array<{ id: number } & Record<string, unknown>>;
    const ids = typedRows2.map((r) => r.id);
    const photos = ids.length
      ? await query(
          `SELECT ${PHOTO_COLS}
             FROM reporting_platform.testimonial_photos
            WHERE testimonial_id = ANY($1)
            ORDER BY sort_order ASC, id ASC`,
          [ids]
        )
      : [];
    const photosByTestimonial = new Map<number, unknown[]>();
    for (const ph of photos as Array<{ testimonial_id: number }>) {
      const arr = photosByTestimonial.get(ph.testimonial_id) ?? [];
      arr.push(ph);
      photosByTestimonial.set(ph.testimonial_id, arr);
    }
    return NextResponse.json(
      typedRows2.map((r) => ({ ...r, photos: photosByTestimonial.get(r.id) ?? [] }))
    );
  } catch (err) {
    logger.error("GET /api/testimonials error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { reportId, kind } = body;
  if (!reportId) return NextResponse.json({ error: "reportId is required" }, { status: 400 });
  if (!isKind(kind)) return NextResponse.json({ error: "kind must be 'leadership' or 'ground'" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardReport(session, reportId as string | number, { requireOpen: true });
  if (gate) return gate;

  try {
    const existing = await query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM reporting_platform.testimonials WHERE report_id = $1 AND kind = $2`,
      [reportId, kind]
    );
    const count = Number(existing[0].count);
    const max = KIND_MAX[kind];
    if (count >= max) {
      return NextResponse.json(
        { error: `Maximum of ${max} ${KIND_NOUN[kind][max === 1 ? 0 : 1]} per report` },
        { status: 400 }
      );
    }

    const lengthErr = tooLong(body);
    if (lengthErr) return NextResponse.json({ error: lengthErr }, { status: 400 });

    const cols = ["report_id", "kind", ...FIELDS, "sort_order"];
    const values = [reportId, kind, ...FIELDS.map((f) => body[f] ?? null), count + 1];
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");

    const rows = await query(
      `INSERT INTO reporting_platform.testimonials (${cols.join(", ")})
       VALUES (${placeholders})
       RETURNING ${RETURN_COLS}`,
      values
    );
    // Adding a photo row clears "No photos to report" (as /api/partnerships does for its flag).
    if (kind === "ground") {
      await query(
        `UPDATE reporting_platform.reports SET no_ground_photos_confirmed = FALSE WHERE id = $1 AND no_ground_photos_confirmed`,
        [reportId]
      );
    }
    return NextResponse.json(rows[0], { status: 201 });
  } catch (err) {
    logger.error("POST /api/testimonials error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { id } = body;
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardRow(session, "testimonials", id as string | number, { requireOpen: true });
  if (gate) return gate;

  try {
    // Only the fields the client sent: a Photos from Project Implementation row sends just
    // its description (quote), so it never blanks person_name / person_title.
    const sent = FIELDS.filter((f) => f in body);
    if (sent.length === 0) return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    const current = await query<Record<string, unknown>>(
      `SELECT person_name, person_title FROM reporting_platform.testimonials WHERE id = $1`,
      [id]
    );
    const lengthErr = tooLong(body, current[0] ?? {});
    if (lengthErr) return NextResponse.json({ error: lengthErr }, { status: 400 });
    const setClause = sent.map((f, i) => `${f} = $${i + 1}`).join(", ");
    const values = [...sent.map((f) => body[f] ?? null), id];
    const rows = await query(
      `UPDATE reporting_platform.testimonials
          SET ${setClause}, updated_at = NOW()
        WHERE id = $${sent.length + 1}
      RETURNING ${RETURN_COLS}`,
      values
    );
    if (!rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(rows[0]);
  } catch (err) {
    logger.error("PATCH /api/testimonials error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardRow(session, "testimonials", id, { requireOpen: true });
  if (gate) return gate;

  try {
    await query(`DELETE FROM reporting_platform.testimonials WHERE id = $1`, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error("DELETE /api/testimonials error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
