import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireSession, requireAdmin, resolvePartnerId, guardReport, forbidden } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { parseBody, invalidJson, badRequest, notFound, toIntId } from "@/lib/http";

// Partner feedback about PRISM itself. Storage: db/add-partner-feedback.sql.
//
// A partner fills in a short form: a required 1–5 ease-of-use rating, an optional
// 1–5 comparison rating (reporting in PRISM vs. before), an optional 1–5 satisfaction
// rating and three optional text answers (what was easy, what was
// hard, suggestions). No name is collected (submitter_name stays NULL). Storage of
// the ratings: db/add-feedback-ratings.sql and db/add-feedback-comparison.sql. The feedback belongs to the partner organisation of the session (never taken from the body) and may point
// at the document the form was opened from; it is allowed on locked documents.
//
// CRAF'd reads it on the admin side. `seen_at` is NULL until an admin explicitly marks the
// entry as reviewed (nothing sets it automatically) and drives the "New partner feedback"
// count and queue rows on the admin Home.
//
// POST   { reportId?, easeRating, comparisonRating?, satisfactionRating?, whatWasEasy?, whatWasHard?, suggestions?, pagePath? }
//                                      → { id }                 (partners only)
// GET                                  → every row, newest first  (admin)
// GET    ?count=unseen                 → { unseen }               (admin; entries not yet reviewed)
// PATCH  { id, reviewed: boolean }     → { id, seen_at }          (admin; true = review now, false = mark as new again)
// DELETE ?id=                          → remove one row           (admin)

const MAX_ANSWER = 2000;
const MAX_PATH = 300;

/** A whole number 1–5, else null. */
function rating(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5 ? v : null;
}

/** Trim a string; anything else, or an empty result, becomes null. */
function clean(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t === "" ? null : t;
}

export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  // Feedback comes from a partner organisation; an admin session cannot submit it.
  if (session.role === "admin") return forbidden();

  const body = await parseBody(req);
  if (!body) return invalidJson();

  const easeRating = rating(body.easeRating);
  if (easeRating === null) return badRequest("Please answer how easy the platform was to use");
  const hasComparison = body.comparisonRating !== undefined && body.comparisonRating !== null;
  const comparisonRating = hasComparison ? rating(body.comparisonRating) : null;
  if (hasComparison && comparisonRating === null) {
    return badRequest("Comparison rating must be a whole number from 1 to 5");
  }
  const hasSatisfaction = body.satisfactionRating !== undefined && body.satisfactionRating !== null;
  const satisfactionRating = hasSatisfaction ? rating(body.satisfactionRating) : null;
  if (hasSatisfaction && satisfactionRating === null) {
    return badRequest("Satisfaction rating must be a whole number from 1 to 5");
  }
  const whatWasEasy = clean(body.whatWasEasy);
  const whatWasHard = clean(body.whatWasHard);
  const suggestions = clean(body.suggestions);
  const rawPath = clean(body.pagePath);

  if ([whatWasEasy, whatWasHard, suggestions].some((a) => a !== null && a.length > MAX_ANSWER)) {
    return badRequest(`Each answer must be ${MAX_ANSWER} characters or fewer`);
  }
  if (rawPath && rawPath.length > MAX_PATH) {
    return badRequest(`pagePath must be ${MAX_PATH} characters or fewer`);
  }
  // Only a partner-area path is kept; anything else is dropped rather than stored.
  const pagePath = rawPath && rawPath.startsWith("/partner") ? rawPath : null;

  // reportId is optional (null = general feedback), but when sent it must be a valid id.
  let reportId: number | null = null;
  if (body.reportId !== undefined && body.reportId !== null && body.reportId !== "") {
    reportId = toIntId(body.reportId);
    if (reportId === null) return badRequest("reportId is invalid");
  }

  try {
    const partnerId = await resolvePartnerId(session);
    if (partnerId === null) return forbidden();

    // Feedback is allowed on locked documents, so no requireOpen — only ownership.
    if (reportId !== null) {
      const gate = await guardReport(session, reportId);
      if (gate) return gate;
    }

    const rows = await query<{ id: number }>(
      `INSERT INTO reporting_platform.partner_feedback
         (partner_id, report_id, submitter_name, what_was_easy, what_was_hard, suggestions, page_path,
          ease_rating, satisfaction_rating, comparison_rating)
       VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [partnerId, reportId, whatWasEasy, whatWasHard, suggestions, pagePath, easeRating, satisfactionRating, comparisonRating]
    );
    return NextResponse.json({ id: rows[0].id }, { status: 201 });
  } catch (err) {
    logger.error("POST /api/partner-feedback error:", err);
    return NextResponse.json({ error: "Failed to send feedback" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const session = await requireAdmin();
  if (session instanceof NextResponse) return session;

  try {
    if (req.nextUrl.searchParams.get("count") === "unseen") {
      const rows = await query<{ unseen: number }>(
        `SELECT COUNT(*)::int AS unseen
           FROM reporting_platform.partner_feedback
          WHERE seen_at IS NULL`
      );
      return NextResponse.json({ unseen: rows[0]?.unseen ?? 0 });
    }

    // LEFT JOINs: general feedback (no report) still appears.
    const rows = await query(
      `SELECT f.id, f.created_at, f.seen_at, f.submitter_name,
              f.what_was_easy, f.what_was_hard, f.suggestions,
              f.ease_rating, f.satisfaction_rating, f.comparison_rating,
              f.page_path, f.report_id,
              p.short_name   AS partner_short_name,
              p.long_name    AS partner_long_name,
              r.data_type    AS report_data_type,
              r.report_type  AS report_type,
              r.year         AS report_year,
              pr.project_title,
              pr.short_name  AS project_short_name
         FROM reporting_platform.partner_feedback f
         JOIN reporting_platform.partners p        ON p.id  = f.partner_id
         LEFT JOIN reporting_platform.reports r    ON r.id  = f.report_id
         LEFT JOIN reporting_platform.projects pr  ON pr.id = r.project_id
        ORDER BY f.created_at DESC, f.id DESC`
    );
    return NextResponse.json(rows);
  } catch (err) {
    logger.error("GET /api/partner-feedback error:", err);
    return NextResponse.json({ error: "Failed to load feedback" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const session = await requireAdmin();
  if (session instanceof NextResponse) return session;

  const body = await parseBody(req);
  if (!body) return invalidJson();
  const id = toIntId(body.id);
  if (id === null) return badRequest("id required");
  if (typeof body.reviewed !== "boolean") return badRequest("Expected { id, reviewed: boolean }");

  try {
    const rows = await query<{ id: number; seen_at: string | null }>(
      `UPDATE reporting_platform.partner_feedback
          SET seen_at = ${body.reviewed ? "now()" : "NULL"}
        WHERE id = $1
        RETURNING id, seen_at`,
      [id]
    );
    if (!rows.length) return notFound();
    return NextResponse.json(rows[0]);
  } catch (err) {
    logger.error("PATCH /api/partner-feedback error:", err);
    return NextResponse.json({ error: "Failed to update feedback" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const session = await requireAdmin();
  if (session instanceof NextResponse) return session;

  const id = toIntId(req.nextUrl.searchParams.get("id"));
  if (id === null) return badRequest("id required");

  try {
    const rows = await query<{ id: number }>(
      `DELETE FROM reporting_platform.partner_feedback WHERE id = $1 RETURNING id`,
      [id]
    );
    if (!rows.length) return notFound();
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error("DELETE /api/partner-feedback error:", err);
    return NextResponse.json({ error: "Failed to delete feedback" }, { status: 500 });
  }
}
