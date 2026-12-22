import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireSession, guardReport } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { ROLE_SIGNATORY } from "@/lib/contact-roles";
import { hasRiskOwnerCol, loadOwnerOptions, LEAD_OWNER_VALUE } from "@/lib/risk-owner";
import { hasWorkplanDescriptionCols } from "@/lib/workplan-descriptions";

// Consolidated prodoc data for the print/PDF view. Returns every section of a
// project document in one payload so the print page can render it in one pass.
//   GET /api/reports/[id]/prodoc-export  (id = the prodoc's reports.id)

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

    const metaRows = await query<Record<string, unknown>>(
      `SELECT
         r.id, r.year, r.data_type,
         p.id                                            AS project_id,
         p.project_title, p.short_name AS project_short_name,
         p.description, p.status,
         p.mptfo_project_number, p.grant_size_usd, p.geographic_scope, p.gender_equality_marker,
         COALESCE(
           (SELECT json_agg(json_build_object('id', po.id, 'name', po.name) ORDER BY po.sort_order, po.id)
              FROM reporting_platform.project_organizations po
             WHERE po.project_id = p.id AND po.type = 'participating'),
           '[]'::json
         ) AS participating_organizations,
         COALESCE(
           (SELECT json_agg(json_build_object('id', po.id, 'name', po.name) ORDER BY po.sort_order, po.id)
              FROM reporting_platform.project_organizations po
             WHERE po.project_id = p.id AND po.type = 'implementing'),
           '[]'::json
         ) AS implementing_partners,
         p.indirect_cost_rate,
         TO_CHAR(p.project_start_date, 'YYYY-MM-DD')     AS project_start_date,
         p.project_duration_months,
         TO_CHAR(COALESCE(p.end_date, reporting_platform.project_end_date(p.project_start_date, p.project_duration_months)), 'YYYY-MM-DD') AS project_end_date,
         reporting_platform.project_year_range(p.project_start_date, p.project_duration_months) AS years,
         pt.short_name AS partner_short_name, pt.long_name AS partner_long_name,
         pt.organization_website
       FROM reporting_platform.reports r
       JOIN reporting_platform.projects p  ON p.id  = r.project_id
       JOIN reporting_platform.partners pt ON pt.id = p.partner_id
       WHERE r.id = $1`,
      [id]
    );

    if (metaRows.length === 0) {
      return NextResponse.json({ error: "Project document not found" }, { status: 404 });
    }
    const meta = metaRows[0];
    const projectId = meta.project_id as number;

    // Risk owner (db/add-risk-owner.sql): the owner's abbreviation per risk; NULL = the lead organization.
    const riskOwnerCol = await hasRiskOwnerCol();
    const [narratives, risks, indicators, activities, budgets, categoryNotes, trancheCells, projectContacts, signatureContacts, standaloneSignatories, sdgTargets] = await Promise.all([
      query(
        `SELECT narrative_key, label, answer
           FROM reporting_platform.project_narratives
          WHERE project_id = $1 AND answer IS NOT NULL AND answer <> ''
          ORDER BY sort_order, id`,
        [projectId]
      ),
      query(
        `SELECT rm.risk_name, rm.risk_description, rm.likelihood, rm.impact, rm.approved_mitigation,
                ${riskOwnerCol ? "rm.risk_owner_org," : ""}
                COALESCE(
                  (SELECT ARRAY_AGG(rc.category ORDER BY rc.category)
                     FROM reporting_platform.risk_categories rc
                    WHERE rc.risk_id = rm.id),
                  '{}'
                ) AS categories
           FROM reporting_platform.risk_management rm
          WHERE rm.report_id = $1
          ORDER BY rm.id`,
        [id]
      ),
      query(
        `SELECT i.name AS indicator_name, i.description AS indicator_description,
                i.category, i.cycle, i.is_standard,
                d.baseline_value, d.baseline_year, d.target_value, d.target_year,
                d.linked_results
           FROM reporting_platform.indicator_data d
           JOIN reporting_platform.indicators i ON i.id = d.indicator_id
          WHERE d.report_id = $1
          ORDER BY d.sort_order, d.id`,
        [id]
      ),
      query(
        `SELECT outcome, objective_num, objective_text, activity_num, activity_text,
                ${(await hasWorkplanDescriptionCols()) ? "objective_description, description," : ""}
                implementing_agent, planned_quarters
           FROM reporting_platform.workplan_activities
          WHERE project_id = $1
          ORDER BY sort_order, id`,
        [projectId]
      ),
      // LEFT JOIN so every expenditure category appears even when no budget row
      // exists for this project — the print page renders missing cells as $0.
      query(
        `SELECT ec.name AS category_name, ec.sort_order, eb.year, eb.approved_amount
           FROM reporting_platform.expenditure_categories ec
           LEFT JOIN reporting_platform.expenditure_budgets eb
             ON eb.category_id = ec.id AND eb.project_id = $1
          ORDER BY ec.sort_order, eb.year`,
        [projectId]
      ),
      query(
        `SELECT ec.name AS category_name, ebn.description
           FROM reporting_platform.expenditure_budget_category_notes ebn
           JOIN reporting_platform.expenditure_categories ec ON ec.id = ebn.category_id
          WHERE ebn.project_id = $1`,
        [projectId]
      ),
      // Tranche release matrix. Only participating orgs receive tranches — matches
      // the editor's client-side filter (general-info-editor.tsx line 256).
      // LEFT JOIN so every participating org appears even with no cells.
      query(
        `SELECT po.id   AS organization_id,
                po.name AS organization_name,
                po.sort_order,
                ptc.tranche_number,
                ptc.amount,
                ptc.date_description,
                ptc.release_date::text AS release_date
           FROM reporting_platform.project_organizations po
           LEFT JOIN reporting_platform.project_tranche_cells ptc
             ON ptc.organization_id = po.id AND ptc.project_id = $1
          WHERE po.project_id = $1
            AND po.type = 'participating'
          ORDER BY po.sort_order, po.id, ptc.tranche_number`,
        [projectId]
      ),
      // All project contacts for the Contacts section of the printed document.
      query(
        `SELECT pc.name, pc.organization, pc.job_title, pc.email,
                jc.roles
           FROM reporting_platform.project_contacts jc
           JOIN reporting_platform.partner_contacts pc ON pc.id = jc.contact_id
          WHERE jc.project_id = $1
          ORDER BY
            CASE WHEN pc.organization IS NULL OR pc.organization = '' THEN 1 ELSE 0 END,
            LOWER(pc.organization),
            jc.sort_order,
            pc.name`,
        [projectId]
      ),
      // Signature slots: contacts with 'Signatory' among their pipe-delimited
      // roles. Signing is off-platform; prodoc_signatures data is not used.
      query(
        `SELECT pc.name, pc.job_title, pc.organization, jc.roles
           FROM reporting_platform.project_contacts jc
           JOIN reporting_platform.partner_contacts pc ON pc.id = jc.contact_id
          WHERE jc.project_id = $1
            AND $2 = ANY(string_to_array(jc.roles, '|'))
          ORDER BY jc.sort_order, pc.name`,
        [projectId, ROLE_SIGNATORY]
      ),
      query(
        `SELECT title, signee_name, organization
           FROM reporting_platform.prodoc_signatories
          WHERE project_id = $1
          ORDER BY sort_order, id`,
        [projectId]
      ),
      query(
        `SELECT sdg_goal, target_code, percentage, priority
           FROM reporting_platform.project_sdg_targets
          WHERE project_id = $1
          ORDER BY (priority = 'secondary'), sdg_goal, target_code`,
        [projectId]
      ),
    ]);

    const signatures = {
      contacts: signatureContacts as { name: string; job_title: string | null; organization: string | null; roles: string | null }[],
      standaloneSignatories: standaloneSignatories as { title: string | null; signee_name: string | null; organization: string | null }[],
    };

    // `risk_owner`: abbreviation of each risk's owner (lead organization when none stored); absent
    // until db/add-risk-owner.sql has run, so the print shows no Risk owner column before then.
    let risksOut: unknown[] = risks;
    if (riskOwnerCol) {
      const owners = await loadOwnerOptions(projectId);
      const abbr = new Map(owners.map((o) => [o.value, o.abbr]));
      risksOut = (risks as { risk_owner_org?: number | null }[]).map((r) => ({
        ...r,
        risk_owner: abbr.get(r.risk_owner_org == null ? LEAD_OWNER_VALUE : String(r.risk_owner_org)) ?? "",
      }));
    }

    return NextResponse.json({ meta, narratives, risks: risksOut, indicators, activities, budgets, categoryNotes, trancheCells, contacts: projectContacts, signatures, sdgTargets });
  } catch (err) {
    logger.error("GET /api/reports/[id]/prodoc-export error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
