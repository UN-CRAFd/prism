import { NextRequest, NextResponse } from "next/server";
import pool, { query } from "@/lib/db";
import { requireSession, requireAdmin, guardReport, guardRow, forbidden } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { PARTNER_EDITABLE_STATUSES } from "@/lib/report-status";
import { hasUpdateIndex } from "@/lib/report-conflict";
import { hasUpdateModuleColumns } from "@/lib/update-columns";
import { documentTitle } from "@/lib/project-updates";
import { indicatorLineHasData } from "@/lib/indicators";

// Per-report indicator lines. Keyed by reportId for consistency with every other
// section route. Each row joins its master indicator for display fields.
//
//   GET    ?reportId=X  → lines for a report (with indicator name/description/…)
//   POST   { reportId, indicator_id, baseline_value, baseline_year, target_value, target_year }  (admin scaffold)
//   PATCH  { id, ...fields }  (admin: baseline/target; partner: achieved_value/status/comment)
//   DELETE ?id=X

const SELECT_WITH_INDICATOR = `
  SELECT d.id, d.report_id, d.indicator_id,
         d.baseline_value, d.baseline_year, d.target_value, d.target_year,
         d.achieved_value, d.status, d.comment, d.linked_activity_id, d.linked_results, d.sort_order,
         i.name AS indicator_name,
         i.description AS indicator_description,
         i.means_of_verification,
         i.category,
         i.cycle,
         i.is_standard,
         i.code_number AS indicator_code_number
    FROM reporting_platform.indicator_data d
    JOIN reporting_platform.indicators i ON i.id = d.indicator_id`;

const MIN_YEAR = 2000;
const MAX_YEAR = 2050;

const toYear = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
};

// Returns a 400 response if v is not null and outside [MIN_YEAR, MAX_YEAR], otherwise null.
function validateYear(v: unknown, fieldName: string): NextResponse | null {
  const n = toYear(v);
  if (n !== null && (n < MIN_YEAR || n > MAX_YEAR || !Number.isInteger(n))) {
    return NextResponse.json(
      { error: `${fieldName} must be a whole number between ${MIN_YEAR} and ${MAX_YEAR}` },
      { status: 400 }
    );
  }
  return null;
}

// Keep annual/final reports AND project updates that are still partner-editable in step with the
// project document's indicators (the ProDoc is the source). Loading a document calls this for the
// whole project, so the rule is applied to every document that qualifies.
//
//  - Only documents whose workflow status is partner-editable (PARTNER_EDITABLE_STATUSES: Open or
//    Partner Review, the same set guardReport's requireOpen uses) are touched. Submitted, under
//    review, approved or closed documents get no inserts and no updates.
//  - ProDoc indicators missing from such a document are inserted.
//  - Indicators it already has are updated from the ProDoc, but only the ProDoc-owned columns:
//    baseline_value, baseline_year, target_value, target_year, linked_activity_id, linked_results
//    and sort_order. Partner-entered fields (achieved_value, status, comment, ...) are never
//    changed. Rows already identical are skipped, so a plain load writes nothing.
//
// Updates are included because an update that carries the Indicators page must
// show exactly what an annual report would. The unique (report_id, indicator_id)
// constraint makes this safe to call repeatedly while loading a document.
async function syncAnnualIndicators(projectId: number) {
  await query(
    `INSERT INTO reporting_platform.indicator_data
       (report_id, indicator_id, baseline_value, baseline_year, target_value, target_year, linked_activity_id, linked_results, sort_order)
     SELECT annual.id, pd.indicator_id, pd.baseline_value, pd.baseline_year,
            pd.target_value, pd.target_year, pd.linked_activity_id, pd.linked_results, pd.sort_order
       FROM reporting_platform.reports annual
       JOIN reporting_platform.reports prodoc
         ON prodoc.project_id = annual.project_id AND prodoc.data_type = 'prodoc'
       JOIN reporting_platform.indicator_data pd ON pd.report_id = prodoc.id
      WHERE annual.project_id = $1
        AND annual.data_type IN ('report', 'update')
        AND annual.status::text = ANY($2::text[])
     ON CONFLICT (report_id, indicator_id) DO UPDATE SET
       baseline_value     = EXCLUDED.baseline_value,
       baseline_year      = EXCLUDED.baseline_year,
       target_value       = EXCLUDED.target_value,
       target_year        = EXCLUDED.target_year,
       linked_activity_id = EXCLUDED.linked_activity_id,
       linked_results     = EXCLUDED.linked_results,
       sort_order         = EXCLUDED.sort_order
     WHERE (indicator_data.baseline_value, indicator_data.baseline_year, indicator_data.target_value, indicator_data.target_year,
            indicator_data.linked_activity_id, indicator_data.linked_results, indicator_data.sort_order)
           IS DISTINCT FROM
           (EXCLUDED.baseline_value, EXCLUDED.baseline_year, EXCLUDED.target_value, EXCLUDED.target_year,
            EXCLUDED.linked_activity_id, EXCLUDED.linked_results, EXCLUDED.sort_order)`,
    [projectId, PARTNER_EDITABLE_STATUSES]
  );
}

// Flat cross-report listing (admin "Full Data" view): one row per indicator line
// per report — i.e. one row per year-entry, with project/partner context joined.
const SELECT_ALL = `
  SELECT d.id, d.report_id, d.indicator_id,
         d.baseline_value, d.baseline_year, d.target_value, d.target_year,
         d.achieved_value, d.status, d.comment, d.linked_activity_id, d.sort_order,
         i.name AS indicator_name, i.category, i.cycle,
         CASE WHEN i.is_standard AND i.code_number IS NOT NULL THEN 'IN-' || i.code_number END AS indicator_code,
         r.year, r.report_type,
         p.project_title, p.short_name AS project_short_name,
         pt.short_name AS partner_short_name, pt.long_name AS partner_long_name
    FROM reporting_platform.indicator_data d
    JOIN reporting_platform.indicators i  ON i.id  = d.indicator_id
    JOIN reporting_platform.reports    r  ON r.id  = d.report_id
    JOIN reporting_platform.projects   p  ON p.id  = r.project_id
    JOIN reporting_platform.partners   pt ON pt.id = p.partner_id
   WHERE r.data_type = 'report'
   ORDER BY r.year DESC, pt.short_name, p.project_title, d.sort_order ASC, d.id ASC`;

async function standardIndicatorUsage(reportId: string): Promise<Record<number, string[]>> {
  const withIndex = await hasUpdateIndex();
  const withTypes = await hasUpdateModuleColumns();
  const rows = await query<{
    indicator_id: number; data_type: string; report_type: string | null; year: number;
    update_types: string[] | null; update_index: string | null;
    baseline_value: string | null; target_value: string | null; linked_results: string[] | null;
    achieved_value: string | null; status: string | null; comment: string | null;
  }>(
    `SELECT d.indicator_id, r.data_type::text AS data_type, r.report_type::text AS report_type, r.year,
            ${withTypes ? "r.update_types" : "NULL::text[] AS update_types"},
            ${withIndex ? "r.update_index" : "NULL::text AS update_index"},
            d.baseline_value, d.target_value, d.linked_results, d.achieved_value, d.status, d.comment
       FROM reporting_platform.indicator_data d
       JOIN reporting_platform.indicators i ON i.id = d.indicator_id AND i.is_standard
       JOIN reporting_platform.reports r ON r.id = d.report_id
      WHERE r.project_id = (SELECT project_id FROM reporting_platform.reports WHERE id = $1)
        AND d.report_id <> $1
      ORDER BY r.year, r.id`,
    [reportId]
  );
  const out: Record<number, string[]> = {};
  for (const r of rows) {
    if (!indicatorLineHasData(r.data_type, r)) continue;
    (out[r.indicator_id] ??= []).push(documentTitle(r));
  }
  return out;
}

export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  const reportId = req.nextUrl.searchParams.get("reportId");
  const matrix = req.nextUrl.searchParams.get("matrix");

  // Admin: which OTHER documents of this report's project hold data for each standard
  // indicator, as { indicator_id: [document names] }. Drives the greyed-out trash button
  // (the open document's own data is read from its live editor state).
  if (reportId && req.nextUrl.searchParams.get("usage")) {
    const adminGate = await requireAdmin();
    if (adminGate instanceof NextResponse) return adminGate;
    try {
      return NextResponse.json(await standardIndicatorUsage(reportId));
    } catch (err) {
      logger.error("GET /api/indicator-data (usage) error:", err);
      return NextResponse.json({ error: "Request failed" }, { status: 500 });
    }
  }
  if (!reportId) {
    // Cross-report "Full Data" listing is admin-only.
    const gate = await requireAdmin();
    if (gate instanceof NextResponse) return gate;
    try {
      return NextResponse.json(await query(SELECT_ALL));
    } catch (err) {
      logger.error("GET /api/indicator-data (all) error:", err);
      return NextResponse.json({ error: "Request failed" }, { status: 500 });
    }
  }

  const gate = await guardReport(session, reportId);
  if (gate) return gate;

  const reportMeta = await query<{ project_id: number; data_type: string }>(
    `SELECT project_id, data_type FROM reporting_platform.reports WHERE id = $1`,
    [reportId]
  );
  const isAnnualReport = reportMeta[0]?.data_type === "report";
  // Project updates sync too, so their Indicators page picks up prodoc
  // indicators added after the update was created — same as a report. The sync
  // is project-scoped, so loading either document keeps both current.
  const syncsFromProdoc = isAnnualReport || reportMeta[0]?.data_type === "update";
  if (syncsFromProdoc && reportMeta[0]) {
    await syncAnnualIndicators(reportMeta[0].project_id);
  }

  // Matrix view (partner report): pivot each indicator on the current report across
  // every year of the same project, so previous/later reports for that exact
  // indicator show alongside the current one.
  if (matrix) {
    try {
      return await getMatrix(reportId);
    } catch (err) {
      logger.error("GET /api/indicator-data (matrix) error:", err);
      return NextResponse.json({ error: "Request failed" }, { status: 500 });
    }
  }

  try {
    const reportFilter = isAnnualReport
      ? `AND d.indicator_id IN (
           SELECT pd.indicator_id
             FROM reporting_platform.indicator_data pd
             JOIN reporting_platform.reports prodoc ON prodoc.id = pd.report_id
            WHERE prodoc.project_id = (SELECT project_id FROM reporting_platform.reports WHERE id = $1)
              AND prodoc.data_type = 'prodoc'
         )`
      : "";
    const rows = await query(
      `${SELECT_WITH_INDICATOR}
        WHERE d.report_id = $1 ${reportFilter}
        ORDER BY d.sort_order ASC, d.id ASC`,
      [reportId]
    );
    return NextResponse.json(rows);
  } catch (err) {
    logger.error("GET /api/indicator-data error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

type MatrixRawRow = {
  id: number;
  report_id: number;
  indicator_id: number;
  baseline_value: string | null;
  baseline_year: number | null;
  target_value: string | null;
  target_year: number | null;
  achieved_value: string | null;
  status: string | null;
  comment: string | null;
  linked_activity_id: number | null;
  linked_results: string[];
  sort_order: number;
  report_year: number;
  report_data_type: string;
  is_current: boolean;
  indicator_name: string;
  indicator_description: string | null;
  means_of_verification: string | null;
  category: string | null;
  cycle: string | null;
  is_standard: boolean;
  indicator_code_number: number | null;
};

// A report's indicator history spans documents, not just years: the earlier
// annual reports AND the project updates that carry an Indicators page. Those
// can share a year (an update mid-2026, the annual report for 2026), so the
// history is keyed by report id — `byYear` would let one overwrite the other.
//
// "Earlier" means what the partner had filed before this report: reports for an
// earlier year, and updates up to and including this report's year (an update is
// filed during its year; the report for that year comes after it closes).
//
// Project updates keep their existing year-based history for now: for them
// `records` is empty and the editor falls back to `byYear`.
type MatrixRecord = { report_id: number; year: number; title: string };

async function getRecords(projectId: number, reportId: string, currentYear: number): Promise<MatrixRecord[]> {
  const withIndex = await hasUpdateIndex();
  const withTypes = await hasUpdateModuleColumns();
  const docs = await query<{
    id: number; year: number; data_type: string; report_type: string | null;
    update_types: string[] | null; update_index: string | null;
  }>(
    `SELECT r.id, r.year, r.data_type::text AS data_type, r.report_type::text AS report_type,
            ${withTypes ? "r.update_types" : "NULL::text[] AS update_types"},
            ${withIndex ? "r.update_index" : "NULL::text AS update_index"}
       FROM reporting_platform.reports r
      WHERE r.project_id = $1
        AND r.id <> $2
        AND (
              (r.data_type = 'report' AND r.year < $3)
           OR (r.data_type = 'update' AND r.year <= $3 AND 'indicators' = ANY(r.unlocked_sections))
        )
      -- Within a year the update came first, then the report.
      ORDER BY r.year ASC, (r.data_type = 'report') ASC, r.id ASC`,
    [projectId, reportId, currentYear]
  );
  return docs.map((d) => ({ report_id: d.id, year: d.year, title: documentTitle(d) }));
}

async function getMatrix(reportId: string) {
  const meta = await query<{ project_id: number; year: number; data_type: string; report_type: string | null }>(
    `SELECT project_id, year, data_type, report_type::text AS report_type FROM reporting_platform.reports WHERE id = $1`,
    [reportId]
  );
  if (meta.length === 0) {
    return NextResponse.json({ years: [], currentYear: null, reportType: null, records: [], rows: [] });
  }
  const { project_id: projectId, year: currentYear, data_type: dataType, report_type: reportType } = meta[0];
  const isReport = dataType === "report";
  const records = isReport ? await getRecords(projectId, reportId, currentYear) : [];
  const projectIndicatorFilter = dataType === "report"
    ? `AND d.indicator_id IN (
         SELECT pd.indicator_id
           FROM reporting_platform.indicator_data pd
           JOIN reporting_platform.reports prodoc ON prodoc.id = pd.report_id
          WHERE prodoc.project_id = $1 AND prodoc.data_type = 'prodoc'
       )`
    : "";

  const rows = await query<MatrixRawRow>(
    `SELECT d.id, d.report_id, d.indicator_id,
            d.baseline_value, d.baseline_year, d.target_value, d.target_year,
            d.achieved_value, d.status, d.comment, d.linked_activity_id, d.linked_results, d.sort_order,
            r.year AS report_year, r.data_type::text AS report_data_type, (r.id = $2) AS is_current,
            i.name AS indicator_name, i.description AS indicator_description,
            i.means_of_verification, i.category, i.cycle, i.is_standard,
            i.code_number AS indicator_code_number
       FROM reporting_platform.indicator_data d
       JOIN reporting_platform.reports r ON r.id = d.report_id
       JOIN reporting_platform.indicators i ON i.id = d.indicator_id
      WHERE r.project_id = $1
        AND (r.data_type = $3 OR r.id = ANY($4::int[]))
        AND d.indicator_id IN (
          SELECT indicator_id FROM reporting_platform.indicator_data WHERE report_id = $2
        )
        ${projectIndicatorFilter}
      ORDER BY r.year ASC`,
    [projectId, reportId, dataType, records.map((r) => r.report_id)]
  );

  // Row skeleton + order come from the current report's lines.
  const byIndicator = new Map<number, Record<string, unknown>>();
  for (const r of rows.filter((r) => r.is_current).sort((a, b) => a.sort_order - b.sort_order)) {
    byIndicator.set(r.indicator_id, {
      indicator_id: r.indicator_id,
      indicator_name: r.indicator_name,
      indicator_description: r.indicator_description,
      means_of_verification: r.means_of_verification,
      category: r.category,
      cycle: r.cycle,
      is_standard: r.is_standard,
      indicator_code_number: r.indicator_code_number,
      baseline_value: r.baseline_value,
      baseline_year: r.baseline_year,
      target_value: r.target_value,
      target_year: r.target_year,
      linked_activity_id: r.linked_activity_id,
      linked_results: r.linked_results,
      currentLineId: r.id,
      byYear: {} as Record<number, unknown>,
      byRecord: {} as Record<number, unknown>,
    });
  }

  const yearsSet = new Set<number>();
  for (const r of rows) {
    const row = byIndicator.get(r.indicator_id);
    const cell = {
      id: r.id,
      report_id: r.report_id,
      achieved_value: r.achieved_value,
      status: r.status,
      comment: r.comment,
    };
    if (row && !r.is_current) (row.byRecord as Record<number, unknown>)[r.report_id] = cell;
    // byYear stays same-type only: a same-year update must never stand in for
    // this report's own current-year cell.
    if (r.report_data_type !== dataType) continue;
    yearsSet.add(r.report_year);
    if (row) (row.byYear as Record<number, unknown>)[r.report_year] = cell;
  }

  const years = [...yearsSet].sort((a, b) => a - b);
  return NextResponse.json({ years, currentYear, reportType: isReport ? reportType : null, records, rows: [...byIndicator.values()] });
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { reportId, indicator_id } = body;
  if (!reportId || !indicator_id) {
    return NextResponse.json({ error: "reportId and indicator_id are required" }, { status: 400 });
  }

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardReport(session, reportId as string | number, { requireOpen: true });
  if (gate) return gate;

  const reportMeta = await query<{ project_id: number; data_type: string }>(
    `SELECT project_id, data_type FROM reporting_platform.reports WHERE id = $1`,
    [reportId]
  );
  if (reportMeta[0]?.data_type === "report") {
    const projectIndicator = await query(
      `SELECT 1
         FROM reporting_platform.indicator_data pd
         JOIN reporting_platform.reports prodoc ON prodoc.id = pd.report_id
        WHERE prodoc.project_id = $1
          AND prodoc.data_type = 'prodoc'
          AND pd.indicator_id = $2
        LIMIT 1`,
      [reportMeta[0].project_id, indicator_id]
    );
    if (!projectIndicator.length) {
      return NextResponse.json({ error: "Add this indicator to the project document first" }, { status: 400 });
    }
  }

  const baselineYearErr = validateYear(body.baseline_year, "baseline_year");
  if (baselineYearErr) return baselineYearErr;
  const targetYearErr = validateYear(body.target_year, "target_year");
  if (targetYearErr) return targetYearErr;

  // Indicators are a shared global vocabulary, so any (non-archived) indicator may
  // be attached to a report the caller owns. Just confirm the indicator exists.
  const exists = await query(
    `SELECT 1 FROM reporting_platform.indicators
      WHERE id = $1 AND archived_at IS NULL
      LIMIT 1`,
    [indicator_id]
  );
  if (!exists.length) {
    return NextResponse.json(
      { error: "indicator_id not found" },
      { status: 400 }
    );
  }

  try {
    const existing = await query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM reporting_platform.indicator_data WHERE report_id = $1`,
      [reportId]
    );
    const nextOrder = Number(existing[0].count) + 1;

    const inserted = await query<{ id: number }>(
      `INSERT INTO reporting_platform.indicator_data
         (report_id, indicator_id, baseline_value, baseline_year, target_value, target_year, linked_results, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        reportId,          // $1
        indicator_id,      // $2
        body.baseline_value || null,                                      // $3
        toYear(body.baseline_year),                                       // $4
        body.target_value || null,                                        // $5
        toYear(body.target_year),                                         // $6
        Array.isArray(body.linked_results) ? body.linked_results : [],   // $7
        nextOrder,                                                        // $8
      ]
    );

    // Return the row joined with its indicator so the client can render immediately.
    const rows = await query(`${SELECT_WITH_INDICATOR} WHERE d.id = $1`, [inserted[0].id]);

    if (reportMeta[0]?.data_type === "prodoc") {
      await query(
        `INSERT INTO reporting_platform.indicator_data
           (report_id, indicator_id, baseline_value, baseline_year, target_value, target_year, linked_results, sort_order)
         SELECT annual.id, $1, $2, $3, $4, $5, $6,
                COALESCE((SELECT MAX(x.sort_order) FROM reporting_platform.indicator_data x WHERE x.report_id = annual.id), 0) + 1
           FROM reporting_platform.reports annual
          WHERE annual.project_id = $7
            AND annual.data_type IN ('report', 'update')
         ON CONFLICT (report_id, indicator_id) DO NOTHING`,
        [
          indicator_id,                                                        // $1
          body.baseline_value || null,                                         // $2
          toYear(body.baseline_year),                                          // $3
          body.target_value || null,                                           // $4
          toYear(body.target_year),                                            // $5
          Array.isArray(body.linked_results) ? body.linked_results : [],      // $6
          reportMeta[0].project_id,                                            // $7
        ]
      );
    }
    return NextResponse.json(rows[0], { status: 201 });
  } catch (err) {
    logger.error("POST /api/indicator-data error:", err);
    if (String(err).includes("duplicate key")) {
      return NextResponse.json({ error: "This indicator is already on the report" }, { status: 409 });
    }
    const pgCode = (err as Record<string, unknown>)?.code;
    if (pgCode === "23514") {
      return NextResponse.json(
        { error: `A year value is outside the allowed range (${MIN_YEAR}–${MAX_YEAR})` },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { id, ...fields } = body;
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardRow(session, "indicator_data", id as string | number, { requireOpen: true });
  if (gate) return gate;

  const allowed = [
    "baseline_value", "baseline_year", "target_value", "target_year",
    "achieved_value", "status", "comment", "linked_results",
  ] as const;

  if ("baseline_year" in fields) {
    const err = validateYear(fields.baseline_year, "baseline_year");
    if (err) return err;
  }
  if ("target_year" in fields) {
    const err = validateYear(fields.target_year, "target_year");
    if (err) return err;
  }
  if ("linked_results" in fields) {
    const lr = fields.linked_results;
    if (!Array.isArray(lr) || lr.some((s) => typeof s !== "string" || !/^(outcome|objective):\S+$/.test(s))) {
      return NextResponse.json(
        { error: "linked_results must be an array of strings each matching outcome:<n> or objective:<num>" },
        { status: 400 }
      );
    }
  }

  const updates: string[] = [];
  const values: unknown[] = [id];

  for (const field of allowed) {
    if (!(field in fields)) continue;
    let val: unknown = fields[field];
    if (field === "baseline_year" || field === "target_year") val = toYear(val);
    else if (field === "linked_results") val = Array.isArray(val) ? val : [];
    else val = val || null;
    values.push(val);
    updates.push(`${field} = $${values.length}`);
  }

  if (updates.length === 0) {
    return NextResponse.json({ error: "No fields to update" }, { status: 400 });
  }

  try {
    await query(
      `UPDATE reporting_platform.indicator_data SET ${updates.join(", ")}, updated_at = NOW() WHERE id = $1`,
      values
    );
    const rows = await query(`${SELECT_WITH_INDICATOR} WHERE d.id = $1`, [id]);
    if (!rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(rows[0]);
  } catch (err) {
    logger.error("PATCH /api/indicator-data error:", err);
    const pgCode = (err as Record<string, unknown>)?.code;
    if (pgCode === "23514") {
      return NextResponse.json(
        { error: `A year value is outside the allowed range (${MIN_YEAR}–${MAX_YEAR})` },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

// Removing a STANDARD indicator is an admin action scoped to ONE project: it deletes the
// indicator's line on the project document and on every report and project update of that
// project (the library and other projects are untouched). Allowed only while all of those
// lines are empty; otherwise 409 names the documents that hold data. Comments on those lines
// (item_comments is a soft reference to indicator_data.id, so nothing cascades) are deleted in
// the same transaction rather than left orphaned. Deleting from the ProDoc as well is what keeps
// syncAnnualIndicators from re-adding the line to the reports.
const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

async function removeStandardIndicatorFromProject(projectId: number, indicatorId: number): Promise<NextResponse> {
  const withIndex = await hasUpdateIndex();
  const withTypes = await hasUpdateModuleColumns();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lines = await client.query<{
      id: number; report_id: number; data_type: string; report_type: string | null; year: number;
      update_types: string[] | null; update_index: string | null;
      baseline_value: string | null; baseline_year: number | null; target_value: string | null; target_year: number | null;
      linked_results: string[] | null; achieved_value: string | null; status: string | null; comment: string | null;
    }>(
      `SELECT d.id, d.report_id, r.data_type::text AS data_type, r.report_type::text AS report_type, r.year,
              ${withTypes ? "r.update_types" : "NULL::text[] AS update_types"},
              ${withIndex ? "r.update_index" : "NULL::text AS update_index"},
              d.baseline_value, d.baseline_year, d.target_value, d.target_year, d.linked_results,
              d.achieved_value, d.status, d.comment
         FROM reporting_platform.indicator_data d
         JOIN reporting_platform.reports r ON r.id = d.report_id
        WHERE r.project_id = $1 AND d.indicator_id = $2
        FOR UPDATE OF d`,
      [projectId, indicatorId]
    );

    const withData = lines.rows.filter((l) => indicatorLineHasData(l.data_type, l));
    if (withData.length > 0) {
      await client.query("ROLLBACK");
      const names = withData.map((l) => documentTitle(l));
      return NextResponse.json(
        { error: `This indicator has data in ${names.join(", ")}. Clear it there first.` },
        { status: 409 }
      );
    }

    const ids = lines.rows.map((l) => l.id);
    if (ids.length > 0) {
      await client.query(
        `DELETE FROM reporting_platform.item_comments
          WHERE section = 'indicators' AND item_id = ANY($1::int[]) AND report_id = ANY($2::int[])`,
        [ids, lines.rows.map((l) => l.report_id)]
      );
      await client.query(`DELETE FROM reporting_platform.indicator_data WHERE id = ANY($1::int[])`, [ids]);
    }
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, removed: ids.length });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    logger.error("DELETE /api/indicator-data (standard, project scope) error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  } finally {
    client.release();
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  // Standard indicator lines: admin only, and removed project-wide (see above).
  const line = await query<{ indicator_id: number; project_id: number; is_standard: boolean }>(
    `SELECT d.indicator_id, r.project_id, i.is_standard
       FROM reporting_platform.indicator_data d
       JOIN reporting_platform.indicators i ON i.id = d.indicator_id
       JOIN reporting_platform.reports r ON r.id = d.report_id
      WHERE d.id = $1`,
    [id]
  );
  if (line[0]?.is_standard) {
    if (session.role !== "admin") return forbidden();
    return removeStandardIndicatorFromProject(line[0].project_id, line[0].indicator_id);
  }

  const gate = await guardRow(session, "indicator_data", id, { requireOpen: true });
  if (gate) return gate;

  try {
    await query(`DELETE FROM reporting_platform.indicator_data WHERE id = $1`, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error("DELETE /api/indicator-data error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
