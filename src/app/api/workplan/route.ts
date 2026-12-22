import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { quarterFromDate, quartersBetween, workplanTypeCode, workplanStatusNeedsDetail } from "@/lib/workplan";
import { requireSession, requireAdmin, guardReport } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { hasUpdateModuleColumns } from "@/lib/update-columns";
import { sectionExtensionMonths } from "@/lib/update-modules";
import { isPartnerEditable, STATUS_APPROVED, STATUS_CLOSED } from "@/lib/report-status";
import { hasUpdateIndex } from "@/lib/report-conflict";
import { documentTitle } from "@/lib/project-updates";
import { hasWorkplanDescriptionCols, hasShowDescriptionsCol } from "@/lib/workplan-descriptions";

// The document a timeline comes from, as named on the work plan grid.
interface WindowDocument {
  title: string;
  approvedAt: string | null; // YYYY-MM-DD, only once the document is Approved / Closed
  submittedAt: string | null; // YYYY-MM-DD
}

const isApprovedStatus = (s: string) => s === STATUS_APPROVED || s === STATUS_CLOSED;

// ── Workplan progress, keyed by admin-managed update windows ─────────────────
//
// Progress rows attach to workplan_updates (project-level, [YEAR]+[code]) via
// update_id, not to reports. report_id on an entry is write provenance only.
//
// GET   ?reportId=  → { range, updates:[…], activeUpdateId, activities:[{…,byUpdate}] }
// PATCH { reportId, updateId, activityId, updated_quarters, status, comment }
//                   → upsert the entry for (updateId, activityId), gated so
//                     partners may only write their report's own window while
//                     their report is Open.

function toQuartersOrNull(v: unknown): string[] | null {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  return null;
}

// Flat cross-project listing (admin "Full Data" view): one row per workplan entry
// (an activity's progress within an update window).
const SELECT_ALL = `
  SELECT e.id, e.report_id, e.activity_id,
         e.updated_quarters, e.status, e.comment,
         a.outcome, a.objective_num, a.objective_text,
         a.activity_num, a.activity_text, a.implementing_agent,
         a.planned_quarters, a.sort_order,
         wu.year, wu.type_code,
         p.project_title, p.short_name AS project_short_name,
         pt.short_name AS partner_short_name, pt.long_name AS partner_long_name
    FROM reporting_platform.workplan_entries e
    JOIN reporting_platform.workplan_activities a ON a.id = e.activity_id
    JOIN reporting_platform.workplan_updates  wu ON wu.id = e.update_id
    JOIN reporting_platform.projects p  ON p.id  = wu.project_id
    JOIN reporting_platform.partners pt ON pt.id = p.partner_id
   ORDER BY wu.year DESC, pt.short_name, p.project_title, wu.sort_order, a.sort_order ASC, a.id ASC`;

export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  const reportId = req.nextUrl.searchParams.get("reportId");
  if (!reportId) {
    // Cross-report "Full Data" listing is admin-only.
    const gate = await requireAdmin();
    if (gate instanceof NextResponse) return gate;
    try {
      return NextResponse.json(await query(SELECT_ALL));
    } catch (err) {
      logger.error("GET /api/workplan (all) error:", err);
      return NextResponse.json({ error: "Request failed" }, { status: 500 });
    }
  }

  const gate = await guardReport(session, reportId);
  if (gate) return gate;

  try {
    // Resolve the project + current year + derive the quarter range from
    // start + duration. An update carrying the Work Plan "+ extended time frame"
    // module gets a second end date out of the same helper — the project as it
    // would run with the extra months — and the two are compared below.
    const moduleCols = await hasUpdateModuleColumns();
    const projRows = await query<{
      project_id: number;
      year: number;
      data_type: string;
      report_type: string | null;
      start_date: string | null;
      end_date: string | null;
      extended_end: string | null;
      update_modules: string[] | null;
      update_months: number | null;
    }>(
      `SELECT p.id AS project_id, r.year, r.data_type, r.report_type,
              TO_CHAR(p.project_start_date, 'YYYY-MM-DD') AS start_date,
              TO_CHAR(COALESCE(p.end_date, reporting_platform.project_end_date(p.project_start_date, p.project_duration_months)), 'YYYY-MM-DD') AS end_date,
              ${moduleCols
                ? `TO_CHAR(CASE WHEN p.end_date IS NOT NULL
                     THEN (p.end_date + make_interval(months => COALESCE(r.update_months, 0)))::date
                     ELSE reporting_platform.project_end_date(
                       p.project_start_date,
                       COALESCE(p.project_duration_months, 12) + COALESCE(r.update_months, 0))
                   END, 'YYYY-MM-DD') AS extended_end,
                   r.update_modules, r.update_months`
                : `NULL::text AS extended_end,
                   NULL::text[] AS update_modules, NULL::integer AS update_months`}
         FROM reporting_platform.reports r
         JOIN reporting_platform.projects p ON p.id = r.project_id
        WHERE r.id = $1`,
      [reportId]
    );
    if (!projRows.length) return NextResponse.json({ error: "Report not found" }, { status: 404 });

    const {
      project_id, year: reportYear, data_type: reportDataType, report_type,
      start_date, end_date, extended_end, update_modules, update_months,
    } = projRows[0];

    // How far past the project's own end the grid runs, MEASURED ON THE CALENDAR:
    // the extension is a longer project (the same project_end_date helper, asked
    // for duration + the extra months), and the grid grows by however many
    // quarters separate the old end quarter from the new one. So extra months
    // that land inside the project's final quarter add no column, and the number
    // of columns never depends on rounding a month count. An annual report (and
    // an update without the add-on) gets 0 — the page's general version is the
    // project timeline exactly as it stands.
    const extensionMonths =
      reportDataType === "update"
        ? sectionExtensionMonths("workplan", update_modules, update_months)
        : 0;
    const extensionQuarters =
      extensionMonths > 0
        ? quartersBetween(quarterFromDate(end_date), quarterFromDate(extended_end))
        : 0;

    // Descriptions come live from the ProDoc rows (db/add-workplan-descriptions.sql); the
    // per-report admin switch decides whether partners get them at all — checked here, not
    // just in the UI. Until the migration has run there are none.
    const descriptionsAvailable = await hasWorkplanDescriptionCols();
    let showDescriptions = true;
    if (descriptionsAvailable && (await hasShowDescriptionsCol())) {
      const flag = await query<{ show: boolean }>(
        `SELECT show_workplan_descriptions AS show FROM reporting_platform.reports WHERE id = $1`,
        [reportId]
      );
      showDescriptions = flag[0]?.show !== false;
    }
    const sendDescriptions = descriptionsAvailable && (session.role === "admin" || showDescriptions);

    // Project structure + baseline (admin-owned; read-only to partners).
    const activities = await query<Record<string, unknown> & { id: number }>(
      `SELECT
         a.id,
         a.outcome,
         a.objective_num,
         a.objective_text,
         a.activity_num,
         a.activity_text,
         a.implementing_agent,
         ${sendDescriptions ? "a.objective_description, a.description," : ""}
         a.planned_quarters,
         a.sort_order
       FROM reporting_platform.workplan_activities a
      WHERE a.project_id = $1
      ORDER BY a.sort_order ASC, a.id ASC`,
      [project_id]
    );

    // Update windows for this report. Updates also include PU windows; reports
    // use AR/FR only. Load up to and including this report's year.
    const typeCodes = reportDataType === "update" ? `('AR', 'FR', 'PU')` : `('AR', 'FR')`;
    const updates = await query<{
      id: number;
      year: number;
      type_code: string;
      sort_order: number;
      is_active: boolean;
      hidden: boolean;
    }>(
      `SELECT id, year, type_code, sort_order, is_active, hidden
         FROM reporting_platform.workplan_updates
        WHERE project_id = $1
          AND year <= $2
          AND type_code IN ${typeCodes}
        ORDER BY sort_order, year, id`,
      [project_id, reportYear]
    );
    // The report's own window matches by year and type code.
    const ownTypeCode = workplanTypeCode(reportDataType, report_type);
    const activeUpdateId = updates.find((u) => u.year === reportYear && u.type_code === ownTypeCode)?.id ?? null;

    // The document behind each window, and behind the baseline (the ProDoc), so
    // the grid can say WHICH plan a timeline comes from and when it was approved
    // ("Annual Report 2025 · approved 14/03/2026"). A window is matched to its
    // documents by year + type code. Several project updates in one year share
    // the PU window: the latest approved one names it. For this report's own
    // window it is this report.
    const docCols = [
      ...(moduleCols ? ["r.update_types"] : []),
      ...((await hasUpdateIndex()) ? ["r.update_index"] : []),
    ];
    const docRows = await query<{
      id: number;
      year: number;
      data_type: string;
      report_type: string | null;
      update_types?: string[] | null;
      update_index?: string | null;
      status: string;
      submitted_at: string | null;
      approved_at: string | null;
    }>(
      `SELECT r.id, r.year, r.data_type, r.report_type, r.status,
              ${docCols.length ? docCols.join(", ") + "," : ""}
              TO_CHAR(r.submitted_at, 'YYYY-MM-DD') AS submitted_at,
              (SELECT TO_CHAR(MAX(vl.created_at), 'YYYY-MM-DD')
                 FROM reporting_platform.version_log vl
                WHERE vl.entity_id = r.id
                  AND vl.entity_type IN ('prodoc', 'report', 'update')
                  AND vl.to_status IN ('Approved', 'Closed')) AS approved_at
         FROM reporting_platform.reports r
        WHERE r.project_id = $1
          AND r.year <= $2`,
      [project_id, reportYear]
    );
    const toDoc = (d: (typeof docRows)[number]): WindowDocument => ({
      title: documentTitle(d),
      approvedAt: isApprovedStatus(d.status) ? d.approved_at : null,
      submittedAt: d.submitted_at,
    });
    const prodoc = docRows.find((d) => d.data_type === "prodoc");
    const windowDocs: Record<number, WindowDocument> = {};
    for (const u of updates) {
      const own = u.id === activeUpdateId ? docRows.find((d) => String(d.id) === String(reportId)) : undefined;
      const candidates = docRows
        .filter((d) => d.data_type !== "prodoc" && d.year === u.year && workplanTypeCode(d.data_type, d.report_type) === u.type_code)
        .sort((a, b) =>
          Number(isApprovedStatus(b.status)) - Number(isApprovedStatus(a.status))
          || (b.approved_at ?? "").localeCompare(a.approved_at ?? "")
          || b.id - a.id);
      const doc = own ?? candidates[0];
      if (doc) windowDocs[u.id] = toDoc(doc);
    }

    // Every window's progress entry, pivoted per activity/window.
    const entryRows = await query<{
      activity_id: number;
      update_id: number;
      updated_quarters: string[] | null;
      status: string | null;
      comment: string | null;
    }>(
      `SELECT e.activity_id, e.update_id, e.updated_quarters, e.status, e.comment
         FROM reporting_platform.workplan_entries e
         JOIN reporting_platform.workplan_updates wu ON wu.id = e.update_id
        WHERE wu.project_id = $1`,
      [project_id]
    );

    const byActivity = new Map<number, Record<number, unknown>>();
    for (const e of entryRows) {
      let m = byActivity.get(e.activity_id);
      if (!m) { m = {}; byActivity.set(e.activity_id, m); }
      m[e.update_id] = { updated_quarters: e.updated_quarters ?? [], status: e.status, comment: e.comment };
    }

    return NextResponse.json({
      range: { start: quarterFromDate(start_date), end: quarterFromDate(end_date) },
      // The extended-time-frame version of the page: `quarters` columns hung off
      // the end of `range`. `months` is the extension as applied for, which can
      // be non-zero with no column to show for it when the extra time stays
      // inside the project's final quarter.
      extension: { months: extensionMonths > 0 ? extensionMonths : null, quarters: extensionQuarters },
      updates: updates.map((u) => ({ ...u, document: windowDocs[u.id] ?? null })),
      baselineDocument: prodoc ? toDoc(prodoc) : null,
      descriptionsAvailable,
      showDescriptions,
      activeUpdateId,
      activities: activities.map((a) => ({ ...a, byUpdate: byActivity.get(a.id) ?? {} })),
    });
  } catch (err) {
    logger.error("GET /api/workplan error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Admin switch: show the Work Plan descriptions to the partner on this report.
  if (typeof body.show_workplan_descriptions === "boolean" && body.reportId && !body.activityId) {
    const admin = await requireAdmin();
    if (admin instanceof NextResponse) return admin;
    try {
      if (!(await hasShowDescriptionsCol())) {
        return NextResponse.json(
          { error: "Work Plan descriptions are not available on this database yet — run db/add-workplan-descriptions.sql" },
          { status: 400 }
        );
      }
      const rows = await query(
        `UPDATE reporting_platform.reports SET show_workplan_descriptions = $2 WHERE id = $1 RETURNING id`,
        [body.reportId, body.show_workplan_descriptions]
      );
      if (!rows.length) return NextResponse.json({ error: "Report not found" }, { status: 404 });
      return NextResponse.json({ ok: true, showDescriptions: body.show_workplan_descriptions });
    } catch (err) {
      logger.error("PATCH /api/workplan (show descriptions) error:", err);
      return NextResponse.json({ error: "Request failed" }, { status: 500 });
    }
  }

  const { reportId, updateId, activityId } = body;
  if (!reportId || !updateId || !activityId) {
    return NextResponse.json({ error: "reportId, updateId and activityId required" }, { status: 400 });
  }

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardReport(session, reportId as string | number);
  if (gate) return gate;

  const status = (body.status as string) || null;
  // An updated timeline only counts as input under a delay (Delayed / At Risk /
  // Suspended). With no status, Achieved or On Track the timeline is unchanged,
  // so any ticks sent along are dropped and nothing is stored.
  const updatedQuarters = workplanStatusNeedsDetail(status) ? toQuartersOrNull(body.updated_quarters) : null;
  const comment = (body.comment as string) || null;

  try {
    // Validate the window against the report and enforce the edit gate. Partners
    // may only write their report's own window (year + type_code match) while the
    // report is Open; admins bypass all conditions.
    const ctx = await query<{
      window_project: number;
      year: number;
      type_code: string;
      report_status: string;
      report_project: number;
      report_year: number;
      data_type: string;
      report_type: string | null;
    }>(
      `SELECT wu.project_id AS window_project, wu.year, wu.type_code,
              r.status AS report_status, r.project_id AS report_project,
              r.year AS report_year, r.data_type, r.report_type
         FROM reporting_platform.workplan_updates wu
         CROSS JOIN reporting_platform.reports r
        WHERE wu.id = $1 AND r.id = $2`,
      [updateId, reportId]
    );
    if (!ctx.length) return NextResponse.json({ error: "Window or report not found" }, { status: 404 });
    const c = ctx[0];

    if (session.role !== "admin") {
      const expectedTypeCode = workplanTypeCode(c.data_type, c.report_type);
      const isOwnWindow = c.year === c.report_year && c.type_code === expectedTypeCode;
      const allowed =
        isOwnWindow && isPartnerEditable(c.report_status) &&
        c.window_project === c.report_project;
      if (!allowed) {
        return NextResponse.json({ error: "This update window is not editable" }, { status: 403 });
      }
    }

    const rows = await query(
      `INSERT INTO reporting_platform.workplan_entries
         (update_id, report_id, activity_id, updated_quarters, status, comment)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       ON CONFLICT (update_id, activity_id) DO UPDATE
         SET updated_quarters = EXCLUDED.updated_quarters,
             status           = EXCLUDED.status,
             comment          = EXCLUDED.comment,
             report_id        = EXCLUDED.report_id,
             updated_at       = NOW()
       RETURNING *`,
      [
        updateId,
        reportId,
        activityId,
        updatedQuarters === null ? null : JSON.stringify(updatedQuarters),
        status,
        comment,
      ]
    );
    return NextResponse.json(rows[0]);
  } catch (err) {
    logger.error("PATCH /api/workplan error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
