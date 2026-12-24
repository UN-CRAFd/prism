import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireSession, guardReport } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { workplanTypeCodeSql, workplanExplanationToShow, WORKPLAN_STATUS_NOT_COMPLETED } from "@/lib/workplan";
import { countsTowardProgress } from "@/lib/report-sections";
import { getWordLimits } from "@/lib/word-limits";
import { wordCount } from "@/lib/word-count";
import { hasUpdateModuleColumns } from "@/lib/update-columns";
import { hasModule } from "@/lib/update-modules";
import { changedHighLevelSql } from "@/lib/risk";
import { reportVariant } from "@/lib/report-variant";
import { hiddenSectionsFor } from "@/lib/report-sections";
import { getHiddenReportSections } from "@/lib/section-settings";
import { budgetShownToPartner } from "@/lib/budget-visibility";

// Report completion, per section.
//
//   • `sections`      — { [sectionValue]: boolean } map used for sidebar checkmarks.
//   • `counts`        — { [sectionValue]: number }: how many things still need
//                       work (unfinished rows, missing entries, text over a word
//                       limit); 0 when complete. Shown on Review & Submit.
//   • `completed`     — number of progress-counting sections that are true.
//   • `totalSections` — number of progress-counting sections (all of them now,
//                       the combined Funding & Expenditure page counts once).
//
// Transfers to Implementing Partners and Complementary Funding are part of the
// Funding & Expenditure page, so they have no entry of their own: that page
// ("expenditure") is complete only when the budget AND the transfers AND the
// complementary funding are — on reports always (complementary unless hidden in
// Admin › Settings), on updates only for the parts the update carries (Budget module,
// Budget "+ transfers" add-on, Complementary Funding module).
//
// A section is "complete" only when it is actually filled out — an empty section
// is never complete (so the checkmark means "done", not "nothing to do").

type Row = Record<string, unknown>;
const n = (v: unknown) => Number((v as { toString: () => string })?.toString?.() ?? v ?? 0) || 0;

export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  const reportId = req.nextUrl.searchParams.get("reportId");
  if (!reportId) return NextResponse.json({ error: "reportId required" }, { status: 400 });

  const gate = await guardReport(session, reportId);
  if (gate) return gate;

  try {
    const withModules = await hasUpdateModuleColumns();
    const meta = await query<{ project_id: number; data_type: string; report_type: string | null; show_final_budget: boolean; show_annual_budget: boolean; update_modules: string[] | null }>(
      `SELECT project_id, data_type, report_type, show_final_budget, show_annual_budget, ${withModules ? "update_modules" : "NULL::text[] AS update_modules"}
         FROM reporting_platform.reports WHERE id = $1`,
      [reportId]
    );
    if (meta.length === 0) return NextResponse.json({ error: "Report not found" }, { status: 404 });
    const { project_id: projectId, data_type: dataType, report_type: reportType, show_final_budget: showFinalBudget, show_annual_budget: showAnnualBudget, update_modules: updateModules } = meta[0];
    // Annual report, final report or project update: each has its own word
    // limits and (for reports) its own hidden sections (lib/report-variant.ts).
    const variant = reportVariant(dataType, reportType);
    const includesTransfers = dataType !== "update" || hasModule(updateModules, "transfers");

    // Every check below resolves to HOW MANY things still need work in its
    // section (unfinished rows, missing entries); 0 = complete. The Review &
    // Submit page shows the count on each section button.

    // A row-list section: complete when it has >= min filled rows and no empty ones.
    // `field` may be several columns: a row then counts as filled only when ALL are set.
    // Still to do: every unfilled row, plus the rows missing to reach `min`.
    const listSection = (table: string, field: string | string[], min: number) => {
      const cols = Array.isArray(field) ? field : [field];
      const filledSql = cols.map((c) => `btrim(COALESCE(${c}, '')) <> ''`).join(" AND ");
      return query<Row>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE ${filledSql})::int AS filled
           FROM reporting_platform.${table} WHERE report_id = $1`,
        [reportId]
      ).then((r) => {
        const total = n(r[0]?.total), filled = n(r[0]?.filled);
        // Empty rows count once; rows still missing to reach `min` (that don't
        // exist yet) add on top — an empty row already counts toward `min`.
        return (total - filled) + Math.max(0, min - total);
      });
    };
    // Every row must be complete, and there must be at least one.
    const rowsToDo = (r: Row[]) => (n(r[0]?.total) === 0 ? 1 : n(r[0]?.total) - n(r[0]?.ok));
    // Every row complete, or none and "nothing to report" ticked.
    const rowsOrConfirmedToDo = (r: Row[]) =>
      n(r[0]?.total) > 0 ? n(r[0]?.total) - n(r[0]?.ok) : r[0]?.confirmed === true ? 0 : 1;

    const [
      overview, surveys, risk, indicators, transfers, complementary,
      achievements, partnerships, results, lessons, coverage,
      workplan, expenditure, testimonials,
    ] = await Promise.all([
      // Overview — complete when the partner has ticked the authorization
      // (the data-use agreement, ticked on the Review & Submit page).
      query<Row>(
        `SELECT authorized FROM reporting_platform.reports WHERE id = $1`,
        [reportId]
      ).then((r) => (r[0]?.authorized === true ? 0 : 1)),

      // Surveys — every question assessed and its context filled in.
      query<Row>(
        `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE assessment IS NOT NULL AND btrim(COALESCE(context, '')) <> '')::int AS ok
           FROM reporting_platform.surveys WHERE report_id = $1`,
        [reportId]
      ).then(rowsToDo),

      // Risk — every risk is complete (and there is at least one):
      //   • added in this report (source_risk_id NULL): name, description, at least one category,
      //     updated likelihood + impact and mitigation entered;
      //   • carried over: it answered "Since the last report, this risk…" (risk_status) —
      //       unchanged → complete (values are copied from the previous report);
      //       changed   → updated likelihood + impact entered, plus a mitigation only when the
      //                   resulting level is High / Very high (mitigationRequired in lib/risk.ts);
      //       happened  → updated impact + a mitigation (what happened / what was done).
      // Uses updated_* (not the approved ProDoc columns). No status yet = incomplete.
      // A final report asks "During the project, this risk… occurred / did not occur" and
      // no updated likelihood:
      //   • added in this report: name, description, at least one category, an updated
      //     impact and a mitigation;
      //   • carried over: did not occur ('unchanged') → complete; occurred ('happened') →
      //     an updated impact and a mitigation.
      variant === "final" ? query<Row>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE
                     (source_risk_id IS NULL
                     AND NULLIF(TRIM(risk_name), '') IS NOT NULL
                     AND NULLIF(TRIM(risk_description), '') IS NOT NULL
                     AND EXISTS (SELECT 1 FROM reporting_platform.risk_categories rc WHERE rc.risk_id = risk_management.id)
                     AND updated_impact IS NOT NULL
                     AND NULLIF(TRIM(updated_mitigation), '') IS NOT NULL)
                  OR (source_risk_id IS NOT NULL AND risk_status = 'unchanged')
                  OR (source_risk_id IS NOT NULL AND risk_status = 'happened' AND updated_impact IS NOT NULL
                      AND NULLIF(TRIM(updated_mitigation), '') IS NOT NULL)
                )::int AS ok
           FROM reporting_platform.risk_management WHERE report_id = $1`,
        [reportId]
      ).then(rowsToDo) : query<Row>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE
                     (source_risk_id IS NULL AND updated_likelihood IS NOT NULL AND updated_impact IS NOT NULL
                     AND NULLIF(TRIM(risk_name), '') IS NOT NULL
                     AND NULLIF(TRIM(risk_description), '') IS NOT NULL
                     AND EXISTS (SELECT 1 FROM reporting_platform.risk_categories rc WHERE rc.risk_id = risk_management.id)
                     AND NULLIF(TRIM(updated_mitigation), '') IS NOT NULL)
                  OR risk_status = 'unchanged'
                  OR (risk_status = 'changed' AND updated_likelihood IS NOT NULL AND updated_impact IS NOT NULL
                      AND (NOT (${changedHighLevelSql()}) OR NULLIF(TRIM(updated_mitigation), '') IS NOT NULL))
                  OR (risk_status = 'happened' AND updated_impact IS NOT NULL AND NULLIF(TRIM(updated_mitigation), '') IS NOT NULL)
                )::int AS ok
           FROM reporting_platform.risk_management WHERE report_id = $1`,
        [reportId]
      ).then(rowsToDo),

      // Indicators — every line has an achieved value + status, and a description when the status is
      // 'not_achieved'.
      // Mirrors the reportFilter in GET /api/indicator-data: for annual reports
      // only count rows whose indicator is on the project document, because
      // orphaned rows (from indicators removed from the prodoc) are never shown
      // on the Indicators tab and the partner has no way to fill them in.
      query<Row>(
        dataType === "report"
          ? `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE achieved_value IS NOT NULL AND achieved_value <> '' AND status IS NOT NULL
                                      AND (status <> 'not_achieved' OR btrim(COALESCE(comment, '')) <> ''))::int AS ok
               FROM reporting_platform.indicator_data
              WHERE report_id = $1
                AND indicator_id IN (
                      SELECT pd.indicator_id
                        FROM reporting_platform.indicator_data pd
                        JOIN reporting_platform.reports prodoc ON prodoc.id = pd.report_id
                       WHERE prodoc.project_id = $2
                         AND prodoc.data_type = 'prodoc'
                    )`
          : `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE achieved_value IS NOT NULL AND achieved_value <> '' AND status IS NOT NULL
                                      AND (status <> 'not_achieved' OR btrim(COALESCE(comment, '')) <> ''))::int AS ok
               FROM reporting_platform.indicator_data WHERE report_id = $1`,
        dataType === "report" ? [reportId, projectId] : [reportId]
      ).then(rowsToDo),

      // Transfers. The listed rows are the organizations with a line in this document or in a
      // document of an EARLIER year. Rows listed → complete when each has an amount for this
      // document (0 counts, empty doesn't) and each row added in this document (no earlier
      // line) has its organization name; the "No transfers to report" tick plays no part.
      // No rows listed → complete only when the tick is set (reports.no_transfers_confirmed).
      query<Row>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE x.own_amount_set AND (x.earlier OR COALESCE(x.name, '') <> ''))::int AS ok,
                (SELECT no_transfers_confirmed FROM reporting_platform.reports WHERE id = $1) AS confirmed
           FROM (
             SELECT tp.organization_name AS name,
                    (own.id IS NOT NULL AND own.amount_transferred IS NOT NULL) AS own_amount_set,
                    EXISTS (SELECT 1 FROM reporting_platform.transfer_data d
                              JOIN reporting_platform.reports r ON r.id = d.report_id
                             WHERE d.transfer_partner_id = tp.id AND r.project_id = cur.project_id AND r.year < cur.year) AS earlier,
                    own.id AS own_id
               FROM reporting_platform.reports cur
               JOIN reporting_platform.transfer_partners tp ON tp.project_id = cur.project_id
               LEFT JOIN reporting_platform.transfer_data own ON own.transfer_partner_id = tp.id AND own.report_id = cur.id
              WHERE cur.id = $1
           ) x
          WHERE x.own_id IS NOT NULL OR x.earlier`,
        [reportId]
      ).then(rowsOrConfirmedToDo),

      // Complementary — same rule; a row added in this document also needs its funding type.
      query<Row>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE x.own_amount_set
                                   AND (x.earlier OR (COALESCE(x.name, '') <> '' AND btrim(COALESCE(x.funding_type, '')) <> '')))::int AS ok,
                (SELECT no_complementary_confirmed FROM reporting_platform.reports WHERE id = $1) AS confirmed
           FROM (
             SELECT c.contributor_name AS name, c.funding_type,
                    (own.id IS NOT NULL AND own.contribution_amount IS NOT NULL) AS own_amount_set,
                    EXISTS (SELECT 1 FROM reporting_platform.complementary_data d
                              JOIN reporting_platform.reports r ON r.id = d.report_id
                             WHERE d.contributor_id = c.id AND r.project_id = cur.project_id AND r.year < cur.year) AS earlier,
                    own.id AS own_id
               FROM reporting_platform.reports cur
               JOIN reporting_platform.complementary_contributors c ON c.project_id = cur.project_id
               LEFT JOIN reporting_platform.complementary_data own ON own.contributor_id = c.id AND own.report_id = cur.id
              WHERE cur.id = $1
           ) x
          WHERE x.own_id IS NOT NULL OR x.earlier`,
        [reportId]
      ).then(rowsOrConfirmedToDo),

      listSection("key_achievements", ["achievement", "significance"], 3),
      // Partnerships — every row has the partner organisation and its contribution (result) filled, OR zero rows
      // and "No partnerships to report" ticked (reports.no_partnerships_confirmed).
      query<Row>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE partner_organization IS NOT NULL AND partner_organization <> ''
                                   AND btrim(COALESCE(result, '')) <> '')::int AS ok,
                (SELECT no_partnerships_confirmed FROM reporting_platform.reports WHERE id = $1) AS confirmed
           FROM reporting_platform.partnerships WHERE report_id = $1`,
        [reportId]
      ).then(rowsOrConfirmedToDo),
      // Results: context, data-driven decision and resulting impact on every row, exactly 3 rows (capped at 3 by /api/results).
      listSection("results", ["context", "data_driven_decision", "resulting_impact"], 3),
      // Lessons learned: category, lesson learned and adjustment informed are ALL required per row.
      listSection("lessons_learned", ["category", "lesson_learned", "adjustment_informed"], 1),
      listSection("external_coverage", ["type", "description", "reach_indicator"], 3),

      // Workplan — every activity has a progress status in this report's own window
      // (the AR or FR row whose year and type_code match the report). No matching
      // window ⇒ incomplete. The explanation is required whenever the UI shows it
      // (workplanStatusNeedsExplanation in lib/workplan.ts): Delayed / At Risk / Suspended,
      // and "Not completed" on a final report.
      query<Row>(
               `SELECT (SELECT COUNT(*) FROM reporting_platform.workplan_activities WHERE project_id = $1)::int AS activities,
                (SELECT COUNT(*) FROM reporting_platform.workplan_activities a
                   JOIN reporting_platform.workplan_entries e ON e.activity_id = a.id
                   JOIN reporting_platform.workplan_updates wu ON wu.id = e.update_id AND wu.project_id = $1
                   JOIN reporting_platform.reports r ON r.id = $2
                  WHERE a.project_id = $1
                    AND wu.year = r.year
                    AND wu.type_code = ${workplanTypeCodeSql("r")}
                    AND e.status IS NOT NULL
                    AND (e.status NOT IN ('Delayed', 'At Risk', 'Suspended', $3) OR btrim(COALESCE(e.comment, '')) <> ''))::int AS done`,
        [projectId, reportId, WORKPLAN_STATUS_NOT_COMPLETED]
      ).then((r) => (n(r[0]?.activities) === 0 ? 1 : n(r[0]?.activities) - n(r[0]?.done))),

      // Expenditure — complete when at least one category has an annual expenditure
      // above 0 for this report (blank amounts count as 0, so a report with nothing
      // entered is not complete); on a project update each such category also needs its
      // description (expenditure_entries.comment).
      query<Row>(
        `SELECT EXISTS (SELECT 1 FROM reporting_platform.expenditure_entries
                         WHERE report_id = $1 AND annual_expenditure > 0) AS ok,
                -- Project updates only: every category with an amount needs its description.
                ${dataType === "update"
                  ? `NOT EXISTS (SELECT 1 FROM reporting_platform.expenditure_entries
                                  WHERE report_id = $1 AND annual_expenditure > 0
                                    AND btrim(COALESCE(comment, '')) = '')`
                  : "TRUE"} AS descriptions_ok`,
        [reportId]
      ).then((r) => (r[0]?.ok && r[0]?.descriptions_ok === true ? 0 : 1)),

      // Testimonials — a leadership row must have quote, person_name and
      // person_title filled, and every photo must have caption and credits.
      // (Old partner/user quote rows — kind 'partner', a removed sub-section —
      // are ignored throughout.)
      // "Photos from Project Implementation" (kind='ground'): every started entry needs its
      // description & caption and at least one photo; like every testimonial photo, each needs a
      // caption and credits. Zero entries count as complete only when "No photos to report" is
      // ticked (reports.no_ground_photos_confirmed) — otherwise the section adds 1 to the count.
      query<Row>(
        `SELECT EXISTS (SELECT 1 FROM reporting_platform.testimonials
                         WHERE report_id = $1 AND kind = 'leadership'
                           AND COALESCE(trim(quote), '') <> ''
                           AND COALESCE(trim(person_name), '') <> ''
                           AND COALESCE(trim(person_title), '') <> '') AS leadership_ok,
               (
                 SELECT COUNT(*) FROM reporting_platform.testimonials
                  WHERE report_id = $1
                    AND kind = 'leadership'
                    AND (COALESCE(trim(quote), '') <> '' OR COALESCE(trim(person_name), '') <> '' OR COALESCE(trim(person_title), '') <> '')
                    AND (COALESCE(trim(quote), '') = '' OR COALESCE(trim(person_name), '') = '' OR COALESCE(trim(person_title), '') = '')
               )::int AS fields_bad,
               (
                 SELECT COUNT(*) FROM reporting_platform.testimonials t
                  WHERE t.report_id = $1
                    AND t.kind = 'ground'
                    -- started: anything filled in or attached …
                    AND (COALESCE(trim(t.quote), '') <> ''
                         OR EXISTS (SELECT 1 FROM reporting_platform.testimonial_photos p WHERE p.testimonial_id = t.id))
                    -- … but not complete
                    AND (COALESCE(trim(t.quote), '') = ''
                         OR NOT EXISTS (SELECT 1 FROM reporting_platform.testimonial_photos p WHERE p.testimonial_id = t.id))
               )::int AS ground_bad,
               (
                 SELECT COUNT(*)
                   FROM reporting_platform.testimonial_photos p
                   JOIN reporting_platform.testimonials t ON t.id = p.testimonial_id
                  WHERE t.report_id = $1
                    AND t.kind <> 'partner'
                    AND (COALESCE(trim(p.photo_label), '') = '' OR COALESCE(trim(p.photo_credits), '') = '')
               )::int AS photos_bad,
               (SELECT COUNT(*) FROM reporting_platform.testimonials WHERE report_id = $1 AND kind = 'ground')::int AS ground_total,
               (SELECT no_ground_photos_confirmed FROM reporting_platform.reports WHERE id = $1) AS ground_confirmed`,
        [reportId]
      ).then((r) =>
        // A missing leadership quote counts once — unless a started one is
        // already counted as unfinished.
        (r[0]?.leadership_ok === true || n(r[0]?.fields_bad) > 0 ? 0 : 1) +
        n(r[0]?.fields_bad) + n(r[0]?.ground_bad) + n(r[0]?.photos_bad) +
        (n(r[0]?.ground_total) === 0 && r[0]?.ground_confirmed !== true ? 1 : 0)
      ),
    ]);

    // ── Word limits ──────────────────────────────────────────────────────────
    // A section is also incomplete when ANY limited text in it is over its word limit —
    // optional columns included (significance, survey context, indicator / workplan /
    // expenditure comment, …). Counted in JS after selecting the text columns.
    const wl = await getWordLimits(variant);
    // How many rows have some text over its limit.
    const rowsOver = (rows: Row[], cols: Record<string, string>) =>
      rows.filter((row) => Object.entries(cols).some(([col, key]) => wordCount(row[col] as string | null) > wl.limit(key))).length;
    const overIn = (sql: string, params: unknown[], cols: Record<string, string>) =>
      query<Row>(sql, params).then((rows) => rowsOver(rows, cols));
    // Tables that may not exist on every database (HACT, justifications): treat as within limits.
    const overInSafe = (sql: string, params: unknown[], cols: Record<string, string>) =>
      overIn(sql, params, cols).catch(() => 0);
    const listOver = (table: string, cols: Record<string, string>) =>
      overIn(`SELECT ${Object.keys(cols).join(", ")} FROM reporting_platform.${table} WHERE report_id = $1`, [reportId], cols);

    const [
      surveysOver, riskOver, indicatorsOver, achievementsOver, partnershipsOver, resultsOver,
      lessonsOver, coverageOver, workplanOver, expenditureOver, testimonialsOver, hactOver, justificationOver,
    ] = await Promise.all([
      listOver("surveys", { context: "surveys.context" }),
      // risk_description only counts for risks added in this report: carried-over risks
      // keep the ProDoc's description, which the partner can't edit.
      overIn(
        `SELECT CASE WHEN source_risk_id IS NULL THEN risk_description END AS risk_description,
                CASE WHEN source_risk_id IS NULL OR risk_status = 'happened'
                          OR (risk_status = 'changed' AND ${changedHighLevelSql()})
                     THEN updated_mitigation END AS updated_mitigation
           FROM reporting_platform.risk_management WHERE report_id = $1`,
        [reportId],
        { risk_description: "risk_management.risk_description", updated_mitigation: "risk_management.updated_mitigation" }
      ),
      overIn(
        dataType === "report"
          ? `SELECT comment FROM reporting_platform.indicator_data
              WHERE report_id = $1
                AND indicator_id IN (
                      SELECT pd.indicator_id
                        FROM reporting_platform.indicator_data pd
                        JOIN reporting_platform.reports prodoc ON prodoc.id = pd.report_id
                       WHERE prodoc.project_id = $2 AND prodoc.data_type = 'prodoc')`
          : `SELECT comment FROM reporting_platform.indicator_data WHERE report_id = $1`,
        dataType === "report" ? [reportId, projectId] : [reportId],
        { comment: "indicator_data.comment" }
      ),
      listOver("key_achievements", { achievement: "key_achievements.achievement", significance: "key_achievements.significance" }),
      listOver("partnerships", { result: "partnerships.result" }),
      listOver("results", { context: "results.context", data_driven_decision: "results.data_driven_decision", resulting_impact: "results.resulting_impact" }),
      listOver("lessons_learned", { lesson_learned: "lessons_learned.lesson_learned", adjustment_informed: "lessons_learned.adjustment_informed" }),
      listOver("external_coverage", { description: "external_coverage.description", reach_indicator: "external_coverage.reach_indicator" }),
      // The report's own work plan window (same match as the Workplan rule above). Only an
      // explanation the form shows counts: a leftover comment behind a status that doesn't
      // ask for one is hidden from the user, so it can't put the report over the limit.
      query<Row>(
        `SELECT e.status, e.comment
           FROM reporting_platform.workplan_entries e
           JOIN reporting_platform.workplan_updates wu ON wu.id = e.update_id AND wu.project_id = $1
           JOIN reporting_platform.reports r ON r.id = $2
          WHERE wu.year = r.year AND wu.type_code = ${workplanTypeCodeSql("r")}`,
        [projectId, reportId]
      ).then((rows) =>
        rowsOver(
          rows.map((r) => ({ comment: workplanExplanationToShow(r.status as string | null, r.comment as string | null) })),
          { comment: "workplan_entries.comment" }
        )
      ),
      // The Budget description is only typed on project updates; on a report it shows
      // the project document's text, locked, so an old per-report comment never counts.
      dataType === "update"
        ? listOver("expenditure_entries", { comment: "expenditure_entries.comment" })
        : Promise.resolve(0),
      query<Row>(`SELECT kind, quote FROM reporting_platform.testimonials WHERE report_id = $1`, [reportId]).then((rows) =>
        rows.filter((t) => {
          const key =
            t.kind === "leadership" ? "testimonials.leadership_quote"
            : t.kind === "ground" ? "testimonials.ground_description"
            : null;
          return key !== null && wordCount(t.quote as string | null) > wl.limit(key);
        }).length
      ),
      // HACT and Justification only exist on project updates.
      dataType === "update"
        ? overInSafe(`SELECT partner_comment FROM reporting_platform.hact_recommendations WHERE project_id = $1`, [projectId], { partner_comment: "hact_recommendations.partner_comment" })
        : Promise.resolve(0),
      dataType === "update"
        ? overInSafe(`SELECT justification FROM reporting_platform.update_justifications WHERE report_id = $1`, [reportId], { justification: "update_justifications.justification" })
        : Promise.resolve(0),
    ]);

    // HACT / Justification only exist on project updates (tables may be missing: treat as filled).
    const [hactFilled, justificationFilled] = dataType === "update"
      ? await Promise.all([
          query<Row>(
            `SELECT NOT EXISTS (SELECT 1 FROM reporting_platform.hact_recommendations
                                 WHERE project_id = $1 AND COALESCE(status, '') <> 'Implemented'
                                   AND btrim(COALESCE(partner_comment, '')) = '') AS ok`,
            [projectId]
          ).then((r) => r[0]?.ok === true).catch(() => true),
          query<Row>(
            `SELECT EXISTS (SELECT 1 FROM reporting_platform.update_justifications
                             WHERE report_id = $1 AND btrim(COALESCE(justification, '')) <> '') AS ok`,
            [reportId]
          ).then((r) => r[0]?.ok === true).catch(() => true),
        ])
      : [true, true];

    // Sections hidden for this report type (Admin › Settings). Complementary Funding is a
    // subsection of the Funding & Expenditure page and can be hidden on its own.
    const hiddenSections = hiddenSectionsFor(variant, await getHiddenReportSections());
    // Reports always have the Budget part; updates only with the Budget module.
    // Final Reports hide the budget table from the partner unless the admin switch is on; Annual Reports
    // show it unless it is switched off (lib/budget-visibility.ts).
    const showsBudget = variant === "update"
      ? hasModule(updateModules, "expenditure")
      : budgetShownToPartner({ data_type: dataType, report_type: reportType, show_final_budget: showFinalBudget, show_annual_budget: showAnnualBudget });
    const showsComplementary = dataType === "update"
      ? hasModule(updateModules, "complementary")
      : !hiddenSections.includes("complementary");

    // What still needs work per section: unfinished entries plus entries over a
    // word limit. 0 = complete.
    const counts: Record<string, number> = {
      overview,
      surveys: surveys + surveysOver,
      achievements: achievements + achievementsOver,
      partnerships: partnerships + partnershipsOver,
      results: results + resultsOver,
      lessons: lessons + lessonsOver,
      "external-coverage": coverage + coverageOver,
      risk: risk + riskOver,
      indicators: indicators + indicatorsOver,
      workplan: workplan + workplanOver,
      // Funding & Expenditure is one page: Budget + Transfers + Complementary Funding, so there is
      // no "complementary" entry of its own. Each part counts only when the document has it.
      expenditure: (showsBudget ? expenditure + expenditureOver : 0)
        + (includesTransfers ? transfers : 0)
        + (showsComplementary ? complementary : 0),
      testimonials: testimonials + testimonialsOver,
      // Project updates only: HACT needs a partner comment on every recommendation the partner can
      // still edit (status not "Implemented"); the justification needs text. Over-limit entries add on top.
      ...(dataType === "update"
        ? { hact: (hactFilled ? 0 : 1) + hactOver, justification: (justificationFilled ? 0 : 1) + justificationOver }
        : {}),
    };

    // Sections hidden for this report type (Admin › Settings) don't exist on it:
    // no tick, no progress, no submit blocking.
    for (const key of hiddenSections) delete counts[key];

    const sections: Record<string, boolean> = Object.fromEntries(
      Object.entries(counts).map(([k, c]) => [k, c === 0])
    );

    // The progress figures use countsTowardProgress (currently every section);
    // `sections` itself carries every section for ticks and submit blocking.
    const counted = Object.entries(sections).filter(([key]) => countsTowardProgress(key));
    const completed = counted.filter(([, ok]) => ok).length;
    const totalSections = counted.length;

    return NextResponse.json({ sections, counts, completed, totalSections });
  } catch (err) {
    logger.error("GET /api/report-completion error:", err);
    return NextResponse.json({ error: "Failed to load completion" }, { status: 500 });
  }
}
