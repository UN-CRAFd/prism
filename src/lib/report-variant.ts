// ─────────────────────────────────────────────────────────────────────────────
// Report variants: the three kinds of document a partner fills in — annual
// report, final report, project update — each with its OWN copy of the
// admin-editable settings for the report form:
//
//   • interface wording (labels)   — only the report-form label groups below
//   • dropdown options             — only the report-form option groups below
//   • word limits                  — only the report/update field limits
//   • which sections a report shows (annual + final; updates already choose
//     their pages through the update-module matrix)
//
// "annual" is the platform's main set: it is stored under the original
// app_settings keys and also drives everything outside the report form (admin
// pages, ProDoc, home pages). "final" and "update" are stored under
// `<key>:final` / `<key>:update`. A variant copy is seeded from the annual
// values the first time it is read, and from then on the copies are fully
// independent: editing one never changes another.
//
// No imports on purpose: labels.ts and options.ts import this module.
// ─────────────────────────────────────────────────────────────────────────────

export type ReportVariant = "annual" | "final" | "update";

export const REPORT_VARIANTS: { value: ReportVariant; label: string }[] = [
  { value: "annual", label: "Annual report" },
  { value: "final", label: "Final report" },
  { value: "update", label: "Project update" },
];

export function isReportVariant(v: unknown): v is ReportVariant {
  return v === "annual" || v === "final" || v === "update";
}

/** The variant a document belongs to. ProDocs and anything unknown use the
 *  main ("annual") set. */
export function reportVariant(
  dataType: string | null | undefined,
  reportType: string | null | undefined
): ReportVariant {
  if (dataType === "update") return "update";
  if (dataType === "prodoc") return "annual";
  return reportType === "final" ? "final" : "annual";
}

/** The app_settings key holding a variant's copy of a setting. */
export function variantSettingKey(baseKey: string, variant: ReportVariant): string {
  return variant === "annual" ? baseKey : `${baseKey}:${variant}`;
}

/** Top-level groups of labels.json that belong to the report form, and so are
 *  kept per variant. Every other group (app chrome, admin pages, ProDoc, home
 *  pages, …) always comes from the main set. */
export const LABEL_VARIANT_GROUPS = [
  "sections",
  "tabInstructions",
  "assessment",
  "authorization",
  "overviewFields",
  "keyAchievements",
  "partnerships",
  "results",
  "lessons",
  "externalCoverage",
  "testimonials",
  "risk",
  "indicators",
  "workplanHelp",
  "expenditure",
  "fundingSummary",
  "transfers",
  "complementary",
  "placeholders",
  "partnerEditor",
] as const;

/** Dropdown groups (options.json) used inside the report form, kept per
 *  variant. Platform groups — statuses, report types, project fields — are
 *  never per variant. */
export const OPTION_VARIANT_GROUPS = [
  "surveyCategory",
  "riskCategory",
  "workplanStatus",
  "hactStatus",
  "externalCoverageType",
  "lessonsCategory",
  "transferPartnerType",
  "complementaryFundingType",
] as const;

/** Keep only the given top-level keys of an overrides object. */
export function pickGroups(
  overrides: unknown,
  groups: readonly string[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) return out;
  for (const g of groups) {
    const v = (overrides as Record<string, unknown>)[g];
    if (v !== undefined) out[g] = v;
  }
  return out;
}
