import { query } from "@/lib/db";
import { cleanHiddenSections, type HiddenReportSections } from "@/lib/report-sections";

// Which report sections are hidden for annual and for final reports (see
// lib/report-sections.ts). One JSON object in app_settings:
// { annual: string[], final: string[] }.

const HIDDEN_SECTIONS_KEY = "report_hidden_sections";

/** The stored hidden sections, or `{}`. Never throws. */
export async function getHiddenReportSections(): Promise<HiddenReportSections> {
  try {
    const rows = await query<{ value: string }>(
      `SELECT value FROM reporting_platform.app_settings WHERE key = $1 LIMIT 1`,
      [HIDDEN_SECTIONS_KEY]
    );
    return rows[0]?.value ? cleanHiddenSections(JSON.parse(rows[0].value)) : {};
  } catch {
    return {};
  }
}

export async function setHiddenReportSectionsSetting(value: unknown): Promise<HiddenReportSections> {
  const clean = cleanHiddenSections(value);
  await query(
    `INSERT INTO reporting_platform.app_settings (key, value)
     VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [HIDDEN_SECTIONS_KEY, JSON.stringify(clean)]
  );
  return clean;
}
