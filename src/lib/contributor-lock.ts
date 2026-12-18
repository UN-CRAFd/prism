import { NextResponse } from "next/server";
import { query } from "@/lib/db";

// Transfers and Complementary Funding rows that come from an earlier report are locked:
// a row "comes from an earlier report" when its organization has an amount recorded in
// another year of the same project. On such a row the organization identity (name, website,
// type) can't be edited and the row can't be deleted; the current-year amount and linked
// activities stay editable. The check is made here too, so it can't be bypassed.

const KINDS = {
  transfers: { data: "transfer_data", master: "transfer_partners", entity: "transfer_partner_id", amount: "amount_transferred" },
  complementary: { data: "complementary_data", master: "complementary_contributors", entity: "contributor_id", amount: "contribution_amount" },
} as const;

export type ContributorKind = keyof typeof KINDS;

export const CONTRIBUTOR_LOCKED_MESSAGE =
  "This row comes from an earlier report, so its organization details can't be changed or the row deleted. You can still update this year's amount and linked activities.";

/** True when `entityId` has an amount recorded in a year other than the year of `reportId`. */
export async function hasOtherYearAmounts(kind: ContributorKind, entityId: string | number, reportId: string | number): Promise<boolean> {
  const k = KINDS[kind];
  const rows = await query(
    `SELECT 1
       FROM reporting_platform.${k.data} d
       JOIN reporting_platform.reports r   ON r.id = d.report_id
       JOIN reporting_platform.reports cur ON cur.id = $2 AND cur.project_id = r.project_id
      WHERE d.${k.entity} = $1
        AND r.year <> cur.year
        AND d.${k.amount} IS NOT NULL
      LIMIT 1`,
    [entityId, reportId]
  );
  return rows.length > 0;
}

/** 403 response when the row is locked for this report, otherwise null. */
export async function refuseIfLocked(kind: ContributorKind, entityId: string | number, reportId: string | number): Promise<NextResponse | null> {
  // The named report must be in the same project as the organization, or the check could be dodged.
  const k = KINDS[kind];
  const same = await query(
    `SELECT 1 FROM reporting_platform.${k.master} m
       JOIN reporting_platform.reports cur ON cur.project_id = m.project_id
      WHERE m.id = $1 AND cur.id = $2`,
    [entityId, reportId]
  );
  if (!same.length) return NextResponse.json({ error: "reportId does not belong to this organization's project" }, { status: 400 });
  if (await hasOtherYearAmounts(kind, entityId, reportId)) {
    return NextResponse.json({ error: CONTRIBUTOR_LOCKED_MESSAGE }, { status: 403 });
  }
  return null;
}

/** For a data line (transfer_data / complementary_data row): the entity id and report id it belongs to. */
export async function lineOwner(kind: ContributorKind, lineId: string | number): Promise<{ entityId: number; reportId: number } | null> {
  const k = KINDS[kind];
  const rows = await query<{ entity_id: number; report_id: number }>(
    `SELECT ${k.entity} AS entity_id, report_id FROM reporting_platform.${k.data} WHERE id = $1`,
    [lineId]
  );
  return rows.length ? { entityId: rows[0].entity_id, reportId: rows[0].report_id } : null;
}
