import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireSession, guardProject } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { getWordLimits } from "@/lib/word-limits";
import { narrativeLimitKey } from "@/lib/limits";
import { wordCount } from "@/lib/word-count";
import { uncoveredResults } from "@/lib/workplan";

// Project-document completion, per section.
//
//   • `sections` — a { [sectionValue]: boolean } map: true when the section
//     fulfils its fill-out criteria (drives the prodoc tab checkmarks).
//   • `counts` — { [sectionValue]: number }: how many things still need work
//     (missing fields, unfinished rows, mismatched totals); 0 when complete.
//   • `flags.budgetOver` — the budget (categories + indirect support costs)
//     is above the grant.
//
// Mirrors /api/report-completion, but project-scoped. A section is "complete"
// only when it is actually filled out — an empty section is never complete.
//
// `documents` is complete when at least one document is uploaded, or the
// partner ticked "No documents to upload" (projects.no_documents_confirmed).
// `signatures` is deliberately absent from the map: it is admin-only.
//
// Note: indicators and risk hang off the project's PRODOC report row
// (reports.data_type = 'prodoc'), not off the project directly.

type Row = Record<string, unknown>;
const n = (v: unknown) => Number((v as { toString: () => string })?.toString?.() ?? v ?? 0) || 0;

export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  const projectId = req.nextUrl.searchParams.get("projectId");
  if (!projectId) return NextResponse.json({ error: "projectId required" }, { status: 400 });

  const gate = await guardProject(session, projectId);
  if (gate) return gate;

  try {
    // The prodoc report row carries the indicator/risk children.
    const [prodoc, limits] = await Promise.all([
      query<{ id: number }>(
        `SELECT id FROM reporting_platform.reports
          WHERE project_id = $1 AND data_type = 'prodoc'`,
        [projectId]
      ),
      getWordLimits(),
    ]);
    if (prodoc.length === 0) return NextResponse.json({ error: "Project document not found" }, { status: 404 });
    const prodocId = prodoc[0].id;

    // Each check resolves to how many things still need work in that section
    // (fields, rows, totals); 0 = complete. The Review & Submit page shows the
    // count on each section button.
    const [general, narratives, indicators, risk, expenditure, workplan, documents] = await Promise.all([
      // General — required fields present; project name and description within their word limits.
      query<Row>(
        `SELECT p.project_title, p.grant_size_usd, p.project_start_date, p.project_duration_months,
                p.geographic_scope, p.gender_equality_marker, p.description
           FROM reporting_platform.projects p
          WHERE p.id = $1`,
        [projectId]
      ).then((r): number => {
        const row = r[0] ?? {};
        const blank = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "");
        let count = [
          "project_title", "grant_size_usd", "project_start_date", "project_duration_months",
          "geographic_scope", "gender_equality_marker",
        ].filter((k) => blank(row[k])).length;
        const desc = row.description as string | null;
        if (wordCount(desc) === 0 || wordCount(desc) > limits.limit("prodoc.description")) count++;
        if (wordCount(row.project_title as string | null) > limits.limit("prodoc.project_title")) count++;
        return count;
      }),

      // Narratives — every question answered and within its word limit.
      query<Row>(
        `SELECT narrative_key, answer FROM reporting_platform.project_narratives WHERE project_id = $1`,
        [projectId]
      ).then((rows): number => {
        if (rows.length === 0) return 1;
        return rows.filter((r) => {
          const a = (r.answer as string | null) ?? "";
          if (wordCount(a) === 0) return true;
          return wordCount(a) > limits.limit(narrativeLimitKey(r.narrative_key as string));
        }).length;
      }),

      // Indicators — every line has a baseline and a target, and is linked to at
      // least one outcome or output (objective) from the workplan; AND every
      // outcome / output of the workplan has at least one indicator linked to it
      // (uncoveredResults, so the key logic lives in one place).
      Promise.all([
        query<Row>(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE baseline_value IS NOT NULL AND baseline_value <> ''
                                     AND target_value  IS NOT NULL AND target_value  <> ''
                                     AND COALESCE(cardinality(linked_results), 0) > 0)::int AS ok
             FROM reporting_platform.indicator_data WHERE report_id = $1`,
          [prodocId]
        ),
        query<{ linked_results: string[] | null }>(
          `SELECT linked_results FROM reporting_platform.indicator_data WHERE report_id = $1`,
          [prodocId]
        ),
        query<{ outcome: string | null; objective_num: string | null; objective_text: string | null }>(
          `SELECT outcome, objective_num, objective_text
             FROM reporting_platform.workplan_activities WHERE project_id = $1`,
          [projectId]
        ),
      ]).then(([r, lines, acts]): number => {
        const total = n(r[0]?.total);
        const uncovered = uncoveredResults(acts, lines).length;
        if (total === 0) return Math.max(1, uncovered);
        // Each unfinished line counts once. An unlinked line is usually the
        // one that should cover an uncovered outcome / output, so uncovered
        // results only add what linking those lines can't account for.
        const unlinked = lines.filter((l) => (l.linked_results?.length ?? 0) === 0).length;
        return total - n(r[0]?.ok) + Math.max(0, uncovered - unlinked);
      }),

      // Risk — every risk scored (likelihood + impact) and has a description.
      query<Row>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE likelihood IS NOT NULL AND impact IS NOT NULL
                                   AND risk_description IS NOT NULL AND risk_description <> '')::int AS ok
           FROM reporting_platform.risk_management WHERE report_id = $1`,
        [prodocId]
      ).then((r): number => (n(r[0]?.total) === 0 ? 1 : n(r[0]?.total) - n(r[0]?.ok))),

      // Budgets — grant_size_usd set, budget total within [grant − 1, grant],
      // tranche total within [grant − 1, grant], no missing release dates, and
      // every category description within its word limit. `over` flags a budget
      // (categories + indirect support costs) above the grant.
      Promise.all([query<Row>(
        `SELECT
                p.grant_size_usd,
                ROUND(COALESCE(
                  (SELECT SUM(b.approved_amount)
                   FROM reporting_platform.expenditure_budgets b
                   WHERE b.project_id = p.id
                     AND b.year = ANY (reporting_platform.project_year_range(p.project_start_date, p.project_duration_months))
                  ), 0
                ) * (1 + COALESCE(p.indirect_cost_rate, 0.07)), 2) AS budget_total,
                COALESCE(
                  (SELECT SUM(tc.amount)
                   FROM reporting_platform.project_tranche_cells tc
                   WHERE tc.project_id = p.id
                  ), 0
                ) AS tranche_total,
                (SELECT COUNT(*)
                   FROM reporting_platform.project_tranche_cells tc
                  WHERE tc.project_id = p.id
                    AND tc.amount > 0
                    AND tc.release_date IS NULL
                )::int AS missing_release_dates
           FROM reporting_platform.projects p WHERE p.id = $1`,
        [projectId]
      ),
      query<Row>(
        `SELECT description FROM reporting_platform.expenditure_budget_category_notes WHERE project_id = $1`,
        [projectId]
      )]).then(([r, notes]): { count: number; over: boolean } => {
        const row = r[0];
        if (!row?.grant_size_usd) return { count: 1, over: false };
        const grant = Number(row.grant_size_usd);
        const budgetDiffCents = Math.round(grant * 100) - Math.round(Number(row.budget_total ?? 0) * 100);
        const trancheDiffCents = Math.round(grant * 100) - Math.round(Number(row.tranche_total ?? 0) * 100);
        const lim = limits.limit("expenditure_budget_category_notes.description");
        const count =
          (budgetDiffCents >= 0 && budgetDiffCents <= 100 ? 0 : 1) +
          (trancheDiffCents >= 0 && trancheDiffCents <= 100 ? 0 : 1) +
          n(row.missing_release_dates) +
          notes.filter((nr) => wordCount(nr.description as string | null) > lim).length;
        return { count, over: budgetDiffCents < 0 };
      }),

      // Workplan — every activity has outcome, objective text and activity text.
      query<Row>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE outcome        IS NOT NULL AND outcome        <> ''
                                   AND objective_text IS NOT NULL AND objective_text <> ''
                                   AND activity_text  IS NOT NULL AND activity_text  <> '')::int AS ok
           FROM reporting_platform.workplan_activities WHERE project_id = $1`,
        [projectId]
      ).then((r): number => (n(r[0]?.total) === 0 ? 1 : n(r[0]?.total) - n(r[0]?.ok))),

      // Documents — optional: complete with ≥1 upload or an explicit
      // "No documents to upload" confirmation.
      query<Row>(
        `SELECT p.no_documents_confirmed
                OR EXISTS (SELECT 1 FROM reporting_platform.project_documents d WHERE d.project_id = p.id)
                AS complete
           FROM reporting_platform.projects p WHERE p.id = $1`,
        [projectId]
      ).then((r): number => (r[0]?.complete === true ? 0 : 1)),
    ]);

    const counts: Record<string, number> = {
      general,
      narratives,
      indicators,
      risk,
      expenditure: expenditure.count,
      workplan,
      documents,
    };
    const sections: Record<string, boolean> = Object.fromEntries(
      Object.entries(counts).map(([k, c]) => [k, c === 0])
    );
    // Budget categories + indirect support costs add up to more than the grant.
    const flags = { budgetOver: expenditure.over };

    return NextResponse.json({ sections, counts, flags });
  } catch (err) {
    logger.error("GET /api/prodoc-completion error:", err);
    return NextResponse.json({ error: "Failed to load completion" }, { status: 500 });
  }
}