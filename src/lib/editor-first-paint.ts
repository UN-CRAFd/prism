import { query } from "@/lib/db";
import { getLabelOverrides } from "@/lib/label-settings";
import { baseLabels } from "@/lib/labels";
import { projectSlug } from "@/lib/utils";
import { reportVariant, type ReportVariant } from "@/lib/report-variant";

// ─────────────────────────────────────────────────────────────────────────────
// What the report editor must show on its FIRST paint (server render + hydration).
//
// The editor only learns which document it is showing (and so its variant: annual /
// final / update) after it has fetched the report, in the browser. Until then both the
// server render and the first client render of its tab instruction used the main set,
// and the server render did not even have the admin overrides: the root layout applies
// them to the server-component copy of lib/labels.ts, while client components are
// server-rendered from a separate copy that never receives them. The client then patched
// its own copy from `window.__LABEL_OVERRIDES__` → server and client text differed.
//
// So the editor's route layout (a server component) works out the variant and the
// variant's tab-instruction texts here and hands them to the editor as plain props.
// Props are serialised into the page, so server and client render the identical string,
// and nothing shared is mutated — concurrent requests for different variants cannot
// see each other's text.
// ─────────────────────────────────────────────────────────────────────────────

export interface EditorFirstPaint {
  variant: ReportVariant;
  /** labels.tabInstructions as this variant has them (defaults + the variant's overrides). */
  tabInstructions: Record<string, string>;
}

async function variantForReport(project: string, year: string): Promise<ReportVariant> {
  const yearNum = Number(year);
  if (!Number.isInteger(yearNum)) return "annual";
  try {
    // Same pick as the editor's resolveDocument(): the project's report for that year, lowest id.
    const rows = await query<{ report_type: string | null; short_name: string | null; project_title: string }>(
      `SELECT r.report_type, p.short_name, p.project_title
         FROM reporting_platform.reports r
         JOIN reporting_platform.projects p ON p.id = r.project_id
        WHERE r.data_type = 'report' AND r.year = $1
        ORDER BY r.id`,
      [yearNum]
    );
    const match = rows.find((r) => projectSlug(r.short_name, r.project_title) === project);
    return match ? reportVariant("report", match.report_type) : "annual";
  } catch {
    return "annual";
  }
}

export async function editorFirstPaint(
  dataType: "report" | "update",
  project: string,
  year: string
): Promise<EditorFirstPaint> {
  const variant = dataType === "update" ? "update" : await variantForReport(project, year);
  const overrides = await getLabelOverrides(variant);
  const tabInstructions: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseLabels.tabInstructions as Record<string, unknown>)) {
    if (typeof v === "string") tabInstructions[k] = v;
  }
  const over = overrides.tabInstructions;
  if (over && typeof over === "object" && !Array.isArray(over)) {
    for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
      if (typeof v === "string") tabInstructions[k] = v;
    }
  }
  return { variant, tabInstructions };
}
