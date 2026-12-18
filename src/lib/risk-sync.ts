import type { PoolClient } from "pg";
import { query } from "@/lib/db";
import { PARTNER_EDITABLE_STATUSES } from "@/lib/report-status";

// Report risks follow the current project document (ProDoc), like syncAnnualIndicators does for
// indicators. A report/update risk that comes from the ProDoc is a row with
// source_risk_id = <the ProDoc risk's id> (created by copyProdocBaseline in api/reports).
//
// Only documents the partner can still edit are touched (PARTNER_EDITABLE_STATUSES: Open or
// Partner Review, the set guardReport's requireOpen uses). Submitted, under review, approved and
// closed documents get no inserts and no updates.

/**
 * Called when a report or update loads its risks (GET /api/risk); project-scoped, so loading one
 * document keeps every editable document of the project current. For each editable report/update:
 *  - every ProDoc risk without a copy gets one, created like copyProdocBaseline does it (name,
 *    description, likelihood, impact, approved mitigation, source_risk_id; origin_risk_id is set by
 *    the DB trigger) together with its categories;
 *  - existing copies are updated from their ProDoc risk: risk_name, risk_description, likelihood,
 *    impact, approved_mitigation and the categories. Rows already identical are skipped
 *    (IS DISTINCT FROM / only the differing categories), so a plain load writes nothing.
 * Never touched: the partner fields (updated_likelihood, updated_impact, updated_mitigation,
 * project_revision, risk_status), risks added in a report (source_risk_id NULL) and risks carried
 * over from earlier report years (their source is the earlier report's risk, not the ProDoc).
 */
export async function syncProdocRisks(projectId: number) {
  const editable = [...PARTNER_EDITABLE_STATUSES];

  // 1. Missing copies.
  await query(
    `INSERT INTO reporting_platform.risk_management
       (report_id, risk_name, risk_description, likelihood, impact, approved_mitigation, source_risk_id)
     SELECT r.id, p.risk_name, p.risk_description, p.likelihood, p.impact, p.approved_mitigation, p.id
       FROM reporting_platform.reports r
       JOIN reporting_platform.reports pd ON pd.project_id = r.project_id AND pd.data_type = 'prodoc'
       JOIN reporting_platform.risk_management p ON p.report_id = pd.id
      WHERE r.project_id = $1
        AND r.data_type IN ('report', 'update')
        AND r.status::text = ANY($2::text[])
        AND NOT EXISTS (SELECT 1 FROM reporting_platform.risk_management x
                         WHERE x.report_id = r.id AND x.source_risk_id = p.id)`,
    [projectId, editable]
  );

  // 2. Existing copies: only the ProDoc-owned columns, and only when something differs.
  await query(
    `UPDATE reporting_platform.risk_management c
        SET risk_name           = p.risk_name,
            risk_description    = p.risk_description,
            likelihood          = p.likelihood,
            impact              = p.impact,
            approved_mitigation = p.approved_mitigation
       FROM reporting_platform.risk_management p
       JOIN reporting_platform.reports pd ON pd.id = p.report_id AND pd.data_type = 'prodoc'
       JOIN reporting_platform.reports r  ON r.project_id = pd.project_id AND r.data_type IN ('report', 'update')
      WHERE pd.project_id = $1
        AND c.source_risk_id = p.id
        AND c.report_id = r.id
        AND r.status::text = ANY($2::text[])
        AND (c.risk_name, c.risk_description, c.likelihood, c.impact, c.approved_mitigation)
            IS DISTINCT FROM
            (p.risk_name, p.risk_description, p.likelihood, p.impact, p.approved_mitigation)`,
    [projectId, editable]
  );

  // 3. Categories of the copies = the ProDoc risk's categories (drop extras, add missing).
  await query(
    `DELETE FROM reporting_platform.risk_categories rc
      USING reporting_platform.risk_management c
       JOIN reporting_platform.reports r ON r.id = c.report_id
       JOIN reporting_platform.risk_management p ON p.id = c.source_risk_id
       JOIN reporting_platform.reports pd ON pd.id = p.report_id AND pd.data_type = 'prodoc'
      WHERE rc.risk_id = c.id
        AND r.project_id = $1 AND r.data_type IN ('report', 'update')
        AND r.status::text = ANY($2::text[])
        AND NOT EXISTS (SELECT 1 FROM reporting_platform.risk_categories pc
                         WHERE pc.risk_id = p.id AND pc.category = rc.category)`,
    [projectId, editable]
  );
  await query(
    `INSERT INTO reporting_platform.risk_categories (risk_id, category)
     SELECT c.id, pc.category
       FROM reporting_platform.risk_management c
       JOIN reporting_platform.reports r ON r.id = c.report_id
       JOIN reporting_platform.risk_management p ON p.id = c.source_risk_id
       JOIN reporting_platform.reports pd ON pd.id = p.report_id AND pd.data_type = 'prodoc'
       JOIN reporting_platform.risk_categories pc ON pc.risk_id = p.id
      WHERE r.project_id = $1 AND r.data_type IN ('report', 'update')
        AND r.status::text = ANY($2::text[])
     ON CONFLICT (risk_id, category) DO NOTHING`,
    [projectId, editable]
  );
}

/**
 * Deleting a ProDoc risk (inside the caller's transaction, before the row itself is deleted):
 *  - its copies in partner-editable reports/updates are deleted (they follow the ProDoc);
 *  - its copies in every other document (submitted, under review, approved, closed) must keep
 *    looking like ProDoc risks. The FK is ON DELETE SET NULL, and a NULL source_risk_id means
 *    "added by the partner" (editable, deletable, extra fields in completion). So each of those
 *    copies is re-pointed at ITSELF (source_risk_id = its own id): still NOT NULL, so it stays
 *    locked and is read as a ProDoc risk everywhere, and the ProDoc row it no longer joins to is
 *    simply gone. Its origin_risk_id (history, owner lookup) is left as it was. No schema change.
 */
export async function detachProdocRiskCopies(client: PoolClient, prodocRiskId: number) {
  await client.query(
    `DELETE FROM reporting_platform.risk_management c
      USING reporting_platform.reports r
      WHERE c.source_risk_id = $1
        AND r.id = c.report_id
        AND r.data_type IN ('report', 'update')
        AND r.status::text = ANY($2::text[])`,
    [prodocRiskId, [...PARTNER_EDITABLE_STATUSES]]
  );
  await client.query(
    `UPDATE reporting_platform.risk_management SET source_risk_id = id WHERE source_risk_id = $1`,
    [prodocRiskId]
  );
}
