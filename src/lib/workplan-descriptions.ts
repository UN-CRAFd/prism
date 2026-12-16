import { query } from "@/lib/db";

// Schema-drift guards for db/add-workplan-descriptions.sql. Until that migration has run, the
// work plan works exactly as before and simply has no descriptions. Only a positive answer is
// cached, so the columns are picked up without a restart once the migration is applied.

let hasDescriptionColsCache = false;
/** workplan_activities.description + objective_description exist. */
export async function hasWorkplanDescriptionCols(): Promise<boolean> {
  if (hasDescriptionColsCache) return true;
  const rows = await query<{ n: number }>(
    `SELECT COUNT(*)::int AS n
       FROM information_schema.columns
      WHERE table_schema = 'reporting_platform'
        AND table_name   = 'workplan_activities'
        AND column_name  IN ('description', 'objective_description')`
  );
  hasDescriptionColsCache = rows[0]?.n === 2;
  return hasDescriptionColsCache;
}

let hasShowColCache = false;
/** reports.show_workplan_descriptions exists. */
export async function hasShowDescriptionsCol(): Promise<boolean> {
  if (hasShowColCache) return true;
  const rows = await query<{ n: number }>(
    `SELECT COUNT(*)::int AS n
       FROM information_schema.columns
      WHERE table_schema = 'reporting_platform'
        AND table_name   = 'reports'
        AND column_name  = 'show_workplan_descriptions'`
  );
  hasShowColCache = rows[0]?.n === 1;
  return hasShowColCache;
}

/** Longest description stored. */
export const MAX_DESCRIPTION_LENGTH = 2000;

/** One description value as stored: trimmed, capped, or null when empty. */
export function cleanDescription(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().slice(0, MAX_DESCRIPTION_LENGTH);
  return s || null;
}
