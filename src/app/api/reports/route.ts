import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import pool, { query } from "@/lib/db";
import { requireSession, requireAdmin, editorProjectIds, resolveAsPartner } from "@/lib/authz";
import { loadOptionOverrides } from "@/lib/option-settings";
import { optionValues } from "@/lib/options";
import { logger } from "@/lib/logger";
import { REPORT_SCOPED_TABLES, PRODOC_PROJECT_SCOPED_TABLES } from "@/lib/report-tables";
import { isValidUpdateSections, nextUpdateIndex, PROJECT_UPDATE_SECTIONS } from "@/lib/project-updates";
import { hasArchivedColumn, hasUpdateIndex, normaliseUpdateIndex, reportConflictTarget } from "@/lib/report-conflict";
import { hasUpdateModuleColumns } from "@/lib/update-columns";
import {
  MAX_EXTENSION_MONTHS,
  MIN_EXTENSION_MONTHS,
  modulesToSections,
  needsMonths,
  normaliseModules,
  normaliseMonths,
  normaliseTypes,
} from "@/lib/update-modules";
import { workplanTypeCodeSql } from "@/lib/workplan";
import { submissionDateError } from "@/lib/submission-date";

const MIN_YEAR = 2020;
const MAX_YEAR = 2050;

// "Last edited" is content-aware: a report/prodoc is far more than its `reports`
// row — the real edits land in the section tables. So we take the GREATEST of the
// report row's own updated_at and the newest updated_at across every child table.
// (Postgres GREATEST ignores NULLs, so tables with no rows simply drop out.)
//
//  • report-scoped tables (report_id = r.id) count for every report AND the prodoc
//  • project-scoped definition tables (project_id) count only for the prodoc, which
//    IS the project definition — counting them for annual reports would make every
//    year of a project share one timestamp (editing 2025's workplan would bump 2024).
// The canonical table lists live in @/lib/report-tables so /api/reports and
// /api/reports/activity can never drift (see REPORT_SCOPED_TABLES import above).
// The live DB has drifted from db/schema.sql (see the schema-consolidation note):
// not every table actually carries `updated_at`. So we introspect once which of
// our candidate tables really have the column and build the GREATEST expression
// from just those — referencing a missing column would 500 the whole endpoint.
// Cached module-side; the set only changes on a migration, never at runtime.
let lastEditedExprCache: string | null = null;

async function getLastEditedExpr(): Promise<string> {
  if (lastEditedExprCache) return lastEditedExprCache;

  // reports/projects anchor the expression, so introspect them too — this DB may
  // not carry updated_at anywhere yet (schema drift). Any table without the column
  // is simply left out; if none have it, last_edited resolves to NULL (feature off).
  const present = await query<{ table_name: string }>(
    `SELECT table_name
       FROM information_schema.columns
      WHERE table_schema = 'reporting_platform'
        AND column_name  = 'updated_at'
        AND table_name   = ANY($1::text[])`,
    [["reports", "projects", ...REPORT_SCOPED_TABLES, ...PRODOC_PROJECT_SCOPED_TABLES]]
  );
  const have = new Set(present.map((r) => r.table_name));

  // Each table that has an updated_at contributes its newest row.
  // Postgres GREATEST ignores NULLs, so empty child tables simply drop out.
  const parts: string[] = [];
  if (have.has("reports")) parts.push("r.updated_at");
  for (const t of REPORT_SCOPED_TABLES) {
    if (have.has(t)) {
      parts.push(`(SELECT MAX(le.updated_at) FROM reporting_platform.${t} le WHERE le.report_id = r.id)`);
    }
  }
  for (const t of PRODOC_PROJECT_SCOPED_TABLES) {
    if (have.has(t)) {
      parts.push(
        `CASE WHEN r.data_type = 'prodoc' THEN (SELECT MAX(le.updated_at) FROM reporting_platform.${t} le WHERE le.project_id = r.project_id) END`
      );
    }
  }
  if (have.has("projects")) parts.push("CASE WHEN r.data_type = 'prodoc' THEN pr.updated_at END");

  lastEditedExprCache =
    parts.length === 0
      ? "NULL::timestamptz"
      : `GREATEST(\n        ${parts.join(",\n        ")}\n      )`;
  return lastEditedExprCache;
}

// The module-matrix columns are guarded the same way as getLastEditedExpr above
// — see lib/update-columns.ts, shared with the other routes that read them.

// GET /api/reports — list all reports with project + partner info
// Optional query param: ?data_type=report|prodoc
export async function GET(request: Request) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  // Admin "preview as partner": run the partner branch below with that partner's identity.
  const asPartner = await resolveAsPartner(session, new URL(request.url).searchParams);
  if (asPartner instanceof NextResponse) return asPartner;
  const scope = asPartner ?? session;

  try {
    const { searchParams } = new URL(request.url);
    const dataType = searchParams.get("data_type");

    // Partners see only their own organization's reports; admins see all.
    const scoped = scope.role !== "admin";
    const conditions: string[] = [];
    const values: unknown[] = [];
    if (dataType) {
      const allowed = ["report", "prodoc", "update"];
      const dt = allowed.includes(dataType) ? dataType : "report";
      conditions.push(`r.data_type = '${dt}'`);
    }
    if (scoped) {
      // A partner sees reports their org owns PLUS all reports (any data_type)
      // for projects they were granted access to via project_editors.
      values.push(scope.org);
      const ownArm = `lower(p.short_name) = lower($${values.length})`;
      const editorIds = await editorProjectIds(scope);
      if (editorIds.length) {
        values.push(editorIds);
        conditions.push(
          `(${ownArm} OR r.project_id = ANY($${values.length}::int[]))`
        );
      } else {
        conditions.push(ownArm);
      }
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const lastEditedExpr = await getLastEditedExpr();
    // Project-update columns, each behind its own migration guard (see above).
    const updateCols = [
      ...((await hasUpdateModuleColumns()) ? ["r.update_types", "r.update_modules", "r.update_months"] : []),
      ...((await hasUpdateIndex()) ? ["r.update_index"] : []),
      // Archiving is project-level (POST /api/projects/[id]/archive cascades to
      // the documents); OR-ing the project's flag also covers a document created
      // after its project was archived. Before db/add-archived.sql every row
      // reads as active.
      (await hasArchivedColumn()) ? "(r.archived OR pr.archived) AS archived" : "FALSE AS archived",
    ];
    const moduleCols = updateCols.length ? `${updateCols.join(",\n        ")},` : "";
    const rows = await query(
      `SELECT
        r.id,
        r.project_id,
        r.year,
        TO_CHAR(r.report_submission_date, 'YYYY-MM-DD') AS report_submission_date,
        r.authorized,
        r.status,
        TO_CHAR(r.submitted_at, 'YYYY-MM-DD') AS submitted_at,
        r.created_at,
        r.updated_at,
        r.data_type,
        r.report_type,
        r.unlocked_sections,
        r.show_final_budget,
        r.show_annual_budget,
        ${moduleCols}
        pr.project_title,
        pr.short_name                                   AS project_short_name,
        pr.mptfo_project_number,
        pr.grant_size_usd,
        pr.geographic_scope,
        pr.status                                       AS project_status,
        (SELECT TO_CHAR(MAX(vl.created_at), 'YYYY-MM-DD')
           FROM reporting_platform.version_log vl
          WHERE vl.entity_id = r.id
            AND vl.entity_type IN ('prodoc', 'report', 'update')
            AND vl.to_status IN ('Approved', 'Closed'))  AS approved_at,
        (SELECT TO_CHAR(MAX(vl.created_at), 'YYYY-MM-DD')
           FROM reporting_platform.version_log vl
          WHERE vl.entity_id = r.id
            AND vl.entity_type IN ('prodoc', 'report', 'update')
            AND vl.to_status = 'Under Review')           AS under_review_at,
        TO_CHAR(pr.project_start_date, 'YYYY-MM-DD')   AS project_start_date,
        pr.project_duration_months,
        TO_CHAR(pr.end_date, 'YYYY-MM-DD')              AS end_date,
        pr.partner_id                                   AS owner_partner_id,
        p.short_name                                    AS partner_short_name,
        p.long_name                                     AS partner_long_name,
        p.organization_website,
        ${lastEditedExpr}                               AS last_edited
      FROM reporting_platform.reports r
      JOIN reporting_platform.projects pr ON pr.id = r.project_id
      JOIN reporting_platform.partners p  ON p.id  = pr.partner_id
      ${where}
      ORDER BY r.year DESC, p.short_name, pr.project_title`,
      values
    );
    return NextResponse.json(rows);
  } catch (err) {
    logger.error("GET /api/reports error:", err);
    return NextResponse.json({ error: "Failed to load reports" }, { status: 500 });
  }
}

function parseYear(value: unknown): number | null {
  const year = Number(value);
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) return null;
  return year;
}

// Seed a freshly-created report from its project's project document (prodoc):
// copy the baseline lines (risk register, indicator lines with their baselines/
// targets) so the report opens as a snapshot of the prodoc. The partner then
// fills the per-report actuals (scores, achieved values). Survey questions are
// NOT part of the prodoc — they are seeded separately (see seedReportSurveys).
// Project-level definitions (workplan, expenditure budgets, transfer partners,
// complementary contributors) are shared by project_id and need no copy.
//
// Set-based over a list of new report ids so it serves both the single and the
// annual paths. Each new report is joined to its project's prodoc.
async function copyProdocBaseline(client: PoolClient, reportIds: number[]) {
  if (reportIds.length === 0) return;

  await client.query(
    `INSERT INTO reporting_platform.risk_management
       (report_id, risk_name, risk_description, likelihood, impact, approved_mitigation, source_risk_id)
     SELECT nr.id, rm.risk_name, rm.risk_description, rm.likelihood, rm.impact, rm.approved_mitigation, rm.id
       FROM reporting_platform.reports nr
       JOIN reporting_platform.reports pd
         ON pd.project_id = nr.project_id AND pd.data_type = 'prodoc'
       JOIN reporting_platform.risk_management rm ON rm.report_id = pd.id
      WHERE nr.id = ANY($1::int[])`,
    [reportIds]
  );

  // Copy risks added in prior report years (source_risk_id IS NULL = added during
  // reporting, not in the ProDoc), once per origin_risk_id, so the new report
  // opens with the project's full risk history pre-populated.
  await client.query(
    `INSERT INTO reporting_platform.risk_management
       (report_id, risk_name, risk_description, source_risk_id, origin_risk_id)
     SELECT nr.id, rm.risk_name, rm.risk_description, rm.id, rm.origin_risk_id
       FROM reporting_platform.reports nr
       JOIN reporting_platform.reports r ON r.project_id = nr.project_id AND r.data_type = 'report'
       JOIN reporting_platform.risk_management rm ON rm.report_id = r.id
      WHERE nr.id = ANY($1::int[])
        AND r.year < nr.year
        AND rm.source_risk_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM reporting_platform.risk_management x
                         WHERE x.report_id = nr.id AND x.origin_risk_id = rm.origin_risk_id)`,
    [reportIds]
  );

  await client.query(
    `INSERT INTO reporting_platform.risk_categories (risk_id, category)
     SELECT rr.id, rc.category
       FROM reporting_platform.reports nr
       JOIN reporting_platform.reports pd
         ON pd.project_id = nr.project_id AND pd.data_type = 'prodoc'
       JOIN reporting_platform.risk_management rr ON rr.report_id = nr.id AND rr.source_risk_id IS NOT NULL
       JOIN reporting_platform.risk_categories rc ON rc.risk_id = rr.source_risk_id
      WHERE nr.id = ANY($1::int[])
     ON CONFLICT (risk_id, category) DO NOTHING`,
    [reportIds]
  );

  await client.query(
    `INSERT INTO reporting_platform.indicator_data
       (report_id, indicator_id, baseline_value, baseline_year, target_value, target_year, linked_results, sort_order)
     SELECT nr.id, d.indicator_id, d.baseline_value, d.baseline_year, d.target_value, d.target_year, d.linked_results, d.sort_order
       FROM reporting_platform.reports nr
       JOIN reporting_platform.reports pd
         ON pd.project_id = nr.project_id AND pd.data_type = 'prodoc'
       JOIN reporting_platform.indicator_data d ON d.report_id = pd.id
      WHERE nr.id = ANY($1::int[])`,
    [reportIds]
  );
}

// Seed a new report's survey questions. Surveys are not stored on the prodoc; the
// template lives in standard_survey_questions (admin-authored, keyed by report
// type) and flows forward through each project's report chain:
//   • final report            → the standard FINAL questions
//   • first annual report      → the standard ANNUAL questions
//   • subsequent annual report → a copy of the previous annual report's questions,
//     so edits to one year's survey carry into the next
// Set-based over a list of new report ids; each report keys off its own
// report_type, so it serves both the single and the annual-batch paths.
// A brand-new report has no surveys yet, and the two inserts below are mutually
// exclusive per report (annual-with-prior vs. everything else) and each source is
// itself duplicate-free, so no de-dup is needed. (The live `surveys` table has no
// UNIQUE(report_id, question), so an ON CONFLICT arbiter on those columns can't be
// used regardless — the report re-insert is already guarded upstream.)
async function seedReportSurveys(client: PoolClient, reportIds: number[]) {
  if (reportIds.length === 0) return;

  // Annual reports that already have a prior annual report: copy that report's
  // questions (the most recent earlier year), so template changes propagate forward.
  await client.query(
    `INSERT INTO reporting_platform.surveys (report_id, question, category)
     SELECT nr.id, s.question, s.category
       FROM reporting_platform.reports nr
       JOIN LATERAL (
         SELECT pr.id
           FROM reporting_platform.reports pr
          WHERE pr.project_id = nr.project_id
            AND pr.data_type = 'report'
            AND pr.report_type = 'annual'
            AND pr.year < nr.year
          ORDER BY pr.year DESC, pr.id DESC
          LIMIT 1
       ) prev ON TRUE
       JOIN reporting_platform.surveys s ON s.report_id = prev.id
      WHERE nr.id = ANY($1::int[])
        AND nr.report_type = 'annual'
      ORDER BY nr.id, s.id`,
    [reportIds]
  );

  // The rest fall back to the global standard questions for their type: every
  // final report, plus the first annual report of a project (no prior annual to
  // copy from). Matched by report_type. The ::text casts bridge a live-schema
  // drift where reports.report_type is TEXT while standard_survey_questions
  // .report_type is the report_type_enum — a bare `=` would raise "operator does
  // not exist: report_type_enum = text".
  await client.query(
    `INSERT INTO reporting_platform.surveys (report_id, question, category)
     SELECT nr.id, sq.question, sq.category
       FROM reporting_platform.reports nr
       JOIN reporting_platform.standard_survey_questions sq
         ON sq.report_type::text = nr.report_type::text
      WHERE nr.id = ANY($1::int[])
        AND (
          nr.report_type = 'final'
          OR NOT EXISTS (
            SELECT 1
              FROM reporting_platform.reports pr
             WHERE pr.project_id = nr.project_id
               AND pr.data_type = 'report'
               AND pr.report_type = 'annual'
               AND pr.year < nr.year
          )
        )
      ORDER BY nr.id, sq.sort_order, sq.id`,
    [reportIds]
  );
}

// Seed a project update's survey questions.
//
// A project update that stands in for an annual (or final) report has to ask the
// same survey questions that report would, so the page is identical rather than
// merely present. The annual path keys off reports.report_type, which is NULL on
// an update, so the template type is passed in explicitly instead — derived from
// the update's selected types.
//
// Same flow-forward rule as seedReportSurveys: copy the project's most recent
// report of that type so edits to one year's survey carry over, and fall back to
// the admin-authored standard questions when there is no earlier report. The
// NOT EXISTS guard makes the two arms mutually exclusive.
async function seedUpdateSurveys(
  client: PoolClient,
  reportIds: number[],
  templateType: "annual" | "final"
) {
  if (reportIds.length === 0) return;

  await client.query(
    `INSERT INTO reporting_platform.surveys (report_id, question, category)
     SELECT nr.id, s.question, s.category
       FROM reporting_platform.reports nr
       JOIN LATERAL (
         SELECT pr.id
           FROM reporting_platform.reports pr
          WHERE pr.project_id = nr.project_id
            AND pr.data_type = 'report'
            AND pr.report_type::text = $2
            AND pr.year <= nr.year
          ORDER BY pr.year DESC, pr.id DESC
          LIMIT 1
       ) prev ON TRUE
       JOIN reporting_platform.surveys s ON s.report_id = prev.id
      WHERE nr.id = ANY($1::int[])
      ORDER BY nr.id, s.id`,
    [reportIds, templateType]
  );

  await client.query(
    `INSERT INTO reporting_platform.surveys (report_id, question, category)
     SELECT nr.id, sq.question, sq.category
       FROM reporting_platform.reports nr
       JOIN reporting_platform.standard_survey_questions sq
         ON sq.report_type::text = $2
      WHERE nr.id = ANY($1::int[])
        AND NOT EXISTS (
          SELECT 1 FROM reporting_platform.surveys x WHERE x.report_id = nr.id
        )
      ORDER BY nr.id, sq.sort_order, sq.id`,
    [reportIds, templateType]
  );
}

// Populate expenditure entries for the report.
// Creates one row per category. approved_amount is GENERATED — it derives both the
// project and the year from the entry's report (report_id → reports), so budget
// changes in the prodoc automatically update all reports and no year is stored on
// the row. Variance columns are auto-calculated when annual_expenditure is filled in.
async function populateExpenditureEntries(client: PoolClient, reportIds: number[]) {
  if (reportIds.length === 0) return;

  await client.query(
    `INSERT INTO reporting_platform.expenditure_entries
       (report_id, category_id)
     SELECT nr.id, ec.id
       FROM reporting_platform.reports nr
       CROSS JOIN reporting_platform.expenditure_categories ec
      WHERE nr.id = ANY($1::int[])
        AND nr.data_type IN ('report', 'update')
      ON CONFLICT (report_id, category_id) DO NOTHING`,
    [reportIds]
  );
}

// Ensure each new report has its matching workplan update window, and make that
// window the project's active one. Workplan progress attaches to admin-managed
// update windows (workplan_updates), each labelled [YEAR]+[code]. Each report's
// editable window is identified by matching (year, type_code) — annual → 'AR',
// final → 'FR' — so no is_active flag is needed. We auto-create the matching
// window keyed on (project_id, year, type_code), mirroring the migration-046
// backfill mapping.
//
// Idempotent creation: a NOT EXISTS anti-join skips any (project, year, code)
// window that already exists, so re-creating a report (or an admin having added
// the window by hand) creates nothing.
async function seedWorkplanUpdateWindows(client: PoolClient, reportIds: number[]) {
  if (reportIds.length === 0) return;

  const typeCodeExpr = workplanTypeCodeSql("nr");
  await client.query<{ id: number; project_id: number }>(
    `INSERT INTO reporting_platform.workplan_updates (project_id, year, type_code, sort_order)
     SELECT nr.project_id, nr.year,
            ${typeCodeExpr} AS type_code,
            COALESCE(
              (SELECT MAX(wu.sort_order) FROM reporting_platform.workplan_updates wu
                WHERE wu.project_id = nr.project_id), 0)
              + ROW_NUMBER() OVER (PARTITION BY nr.project_id ORDER BY nr.year, nr.id) AS sort_order
       FROM reporting_platform.reports nr
      WHERE nr.id = ANY($1::int[])
        AND nr.data_type IN ('report', 'update')
        AND NOT EXISTS (
          SELECT 1 FROM reporting_platform.workplan_updates wu
           WHERE wu.project_id = nr.project_id
             AND wu.year = nr.year
             AND wu.type_code = ${typeCodeExpr}
        )`,
    [reportIds]
  );
}

// POST /api/reports
// Single report: { project_id, year, report_submission_date? }
// Annual report (all projects): { year, annual: true, report_submission_date? }
export async function POST(request: Request) {
  // Creating reports (single or the annual batch) is an admin lifecycle operation.
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const year = parseYear(body.year);
  if (year === null) {
    return NextResponse.json(
      { error: `year is required and must be between ${MIN_YEAR} and ${MAX_YEAR}` },
      { status: 400 }
    );
  }
  const submissionDate = (body.report_submission_date as string) || null;
  const dataType = body.data_type === "prodoc" ? "prodoc" : body.data_type === "update" ? "update" : "report";
  // Report types are admin-editable (Settings → Dropdown options). Accept any
  // configured value for a single report; fall back to "annual" (or the first
  // configured type) when unspecified/unknown. The annual batch below always
  // creates "annual" reports regardless, since its seeding logic is annual-specific.
  await loadOptionOverrides();
  const reportTypeValues = optionValues("reportType");
  const reportType =
    typeof body.report_type === "string" && reportTypeValues.includes(body.report_type)
      ? body.report_type
      : reportTypeValues.includes("annual")
        ? "annual"
        : reportTypeValues[0] ?? "annual";

  // Project documents are created automatically with their project (exactly one
  // per project), so they can't be added by hand here.
  if (dataType === "prodoc") {
    return NextResponse.json(
      { error: "Project documents are created automatically with their project." },
      { status: 400 }
    );
  }

  // The submission (due) date must be after the project's start date.
  if (submissionDate && !body.annual) {
    const pid = Number(body.project_id);
    if (Number.isInteger(pid) && pid > 0) {
      const proj = await query<{ start: string | null }>(
        `SELECT TO_CHAR(project_start_date, 'YYYY-MM-DD') AS start FROM reporting_platform.projects WHERE id = $1`,
        [pid]
      );
      const dateErr = submissionDateError(submissionDate, proj[0]?.start);
      if (dateErr) return NextResponse.json({ error: dateErr }, { status: 400 });
    }
  }

  // ── Project update ──
  if (dataType === "update") {
    if (body.annual) {
      return NextResponse.json(
        { error: "annual mode is not supported for project updates" },
        { status: 400 }
      );
    }
    const projectId = Number(body.project_id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return NextResponse.json(
        { error: "project_id is required for a project update" },
        { status: 400 }
      );
    }
    // Preferred path: the client sends the module-matrix selection and the editor
    // tabs are DERIVED here, so `unlocked_sections` can never disagree with the
    // modules. Older clients that still post `unlocked_sections` directly keep
    // working through the fallback arm.
    const updateModules = normaliseModules(body.update_modules);
    const updateTypes = normaliseTypes(body.update_types);
    let unlockedSections: string[];

    if (updateModules.length > 0) {
      unlockedSections = modulesToSections(updateModules);
      if (unlockedSections.length === 0) {
        return NextResponse.json(
          { error: "The selected modules unlock no editor section — include a Work Plan, Budget or Risk module" },
          { status: 400 }
        );
      }
    } else if (isValidUpdateSections(body.unlocked_sections)) {
      unlockedSections = PROJECT_UPDATE_SECTIONS.filter((k) =>
        (body.unlocked_sections as string[]).includes(k)
      );
    } else {
      return NextResponse.json(
        { error: "update_modules must be a non-empty array of valid module keys" },
        { status: 400 }
      );
    }

    // The extension length only means anything alongside a months module, and a
    // months module without it would read "by XX months" in the editor.
    const updateMonths = normaliseMonths(body.update_months);
    if (needsMonths(updateModules) && updateMonths === null) {
      return NextResponse.json(
        { error: `update_months must be a whole number between ${MIN_EXTENSION_MONTHS} and ${MAX_EXTENSION_MONTHS} when an extended-time-frame module is selected` },
        { status: 400 }
      );
    }

    const withUpdateIndex = await hasUpdateIndex();
    const withModuleCols = await hasUpdateModuleColumns();
    const conflictTarget = await reportConflictTarget();
    const updateClient = await pool.connect();
    try {
      await updateClient.query("BEGIN");

      // The index is the update's name after the year — "BR-TR-AR", or
      // "BR-TR-AR (2)" when the project already has that exact name for the year
      // (see nextUpdateIndex). Assigned here, not taken from the client, so it
      // always matches the types. A request without types (an older client)
      // keeps sending its own free-text index. Without the index column the
      // database allows only one update per year, so there is nothing to assign.
      let updateIndex = "";
      if (withUpdateIndex) {
        if (withModuleCols && updateTypes.length > 0) {
          const siblings = await updateClient.query<{ update_types: string[] | null; update_index: string | null }>(
            `SELECT update_types, update_index FROM reporting_platform.reports
              WHERE project_id = $1 AND year = $2 AND data_type = 'update'`,
            [projectId, year]
          );
          updateIndex = nextUpdateIndex(year, updateTypes, siblings.rows.map((r) => ({ ...r, year })));
        } else {
          updateIndex = normaliseUpdateIndex(body.update_index);
        }
      }

      const updateCols = [
        ...(withModuleCols ? ["update_types", "update_modules", "update_months"] : []),
        ...(withUpdateIndex ? ["update_index"] : []),
      ];
      const updateValues: unknown[] = [
        ...(withModuleCols
          ? [updateTypes, updateModules, needsMonths(updateModules) ? updateMonths : null]
          : []),
        ...(withUpdateIndex ? [updateIndex] : []),
      ];

      const inserted = await updateClient.query<{ id: number }>(
        `INSERT INTO reporting_platform.reports (project_id, year, report_submission_date, data_type, report_type, unlocked_sections${
          updateCols.map((c) => `, ${c}`).join("")
        })
         VALUES ($1, $2, $3, 'update', NULL, $4${
           updateValues.map((_, i) => `, $${i + 5}`).join("")
         })
         ON CONFLICT ${conflictTarget} DO NOTHING
         RETURNING *`,
        [projectId, year, submissionDate, unlockedSections, ...updateValues]
      );

      if (inserted.rows.length === 0) {
        await updateClient.query("ROLLBACK");
        return NextResponse.json(
          {
            error: withUpdateIndex
              ? "A project update with this name already exists for this project and year — please try again"
              : "This database allows only one project update per year — run db/add-update-index.sql to enable more",
          },
          { status: 409 }
        );
      }

      await copyProdocBaseline(updateClient, [inserted.rows[0].id]);
      await populateExpenditureEntries(updateClient, [inserted.rows[0].id]);
      await seedWorkplanUpdateWindows(updateClient, [inserted.rows[0].id]);
      // Only when the update actually carries the Surveys page — seeding one that
      // has no survey tab would leave orphan questions nobody can answer.
      if (unlockedSections.includes("surveys")) {
        await seedUpdateSurveys(
          updateClient,
          [inserted.rows[0].id],
          updateTypes.includes("final_report") ? "final" : "annual"
        );
      }

      await updateClient.query("COMMIT");
      return NextResponse.json(inserted.rows[0], { status: 201 });
    } catch (err) {
      await updateClient.query("ROLLBACK").catch(() => {});
      logger.error("POST /api/reports (update) error:", err);
      return NextResponse.json({ error: "Failed to create project update" }, { status: 500 });
    } finally {
      updateClient.release();
    }
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // ── Annual report: one report per project, seeded in two set-based queries ──
    if (body.annual) {
      const inserted = await client.query<{ id: number }>(
        `INSERT INTO reporting_platform.reports (project_id, year, report_submission_date, data_type, report_type)
         SELECT pr.id, $1, $2, $3, $4 FROM reporting_platform.projects pr
         ON CONFLICT ${await reportConflictTarget()} DO NOTHING
         RETURNING id`,
        [year, submissionDate, dataType, "annual"]
      );

      const totalProjects = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM reporting_platform.projects`
      );

      await copyProdocBaseline(client, inserted.rows.map((r) => r.id));
      await seedReportSurveys(client, inserted.rows.map((r) => r.id));
      await populateExpenditureEntries(client, inserted.rows.map((r) => r.id));
      await seedWorkplanUpdateWindows(client, inserted.rows.map((r) => r.id));

      await client.query("COMMIT");
      return NextResponse.json(
        {
          created: inserted.rows.length,
          skipped: totalProjects.rows[0].count - inserted.rows.length,
        },
        { status: 201 }
      );
    }

    // ── Single report ──
    const projectId = Number(body.project_id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: "project_id is required for a single report" },
        { status: 400 }
      );
    }

    const inserted = await client.query<{ id: number }>(
      `INSERT INTO reporting_platform.reports (project_id, year, report_submission_date, data_type, report_type)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ${await reportConflictTarget()} DO NOTHING
       RETURNING *`,
      [projectId, year, submissionDate, dataType, reportType]
    );

    if (inserted.rows.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: "A report already exists for this project and year" },
        { status: 409 }
      );
    }

    await copyProdocBaseline(client, [inserted.rows[0].id]);
    await seedReportSurveys(client, [inserted.rows[0].id]);
    await populateExpenditureEntries(client, [inserted.rows[0].id]);
    await seedWorkplanUpdateWindows(client, [inserted.rows[0].id]);

    await client.query("COMMIT");
    return NextResponse.json(inserted.rows[0], { status: 201 });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    logger.error("POST /api/reports error:", err);
    return NextResponse.json({ error: "Failed to create report" }, { status: 500 });
  } finally {
    client.release();
  }
}
