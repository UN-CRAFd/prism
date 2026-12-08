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

/** Label keys used by only some report types. The labels editor hides them (list, search, group
 *  counts, "Also found in") when editing a type that is not listed. Keys not listed apply to all. */
export const VARIANT_ONLY_LABEL_KEYS: Record<string, ReportVariant[]> = {
  // Final reports only: "Did this risk occur?" instead of an updated assessment.
  "tabInstructions.riskFinal": ["final"],
  "workplanHelp.notCompletedPlaceholder": ["final"],   // only the final report's "Not completed" status
  "indicators.statuses.achieved": ["final"],            // final reports ask only: target achieved / not
  "indicators.statuses.not_achieved": ["final"],
  "risk.occurred": ["final"],
  "risk.occurredShort": ["final"],
  "risk.occurredPlaceholder": ["final"],
  "risk.occurredYes": ["final"],
  "risk.occurredNo": ["final"],
  "risk.occurredMitigationPlaceholder": ["final"],
  // Annual reports and project updates only: the updated-assessment layout (not in final reports).
  "tabInstructions.risk": ["annual", "update"],         // final reports use tabInstructions.riskFinal
  "workplanHelp.explanationPlaceholder": ["annual", "update"], // Delayed / At risk / Suspended (final: Completed / Not completed)
  "indicators.statuses.on_track": ["annual", "update"],        // progress statuses (not offered in final reports)
  "indicators.statuses.off_track": ["annual", "update"],
  "indicators.statuses.ahead_of_schedule": ["annual", "update"],
  "risk.lastReport": ["annual", "update"],
  "risk.newMitigationPlaceholder": ["annual", "update"],
  "risk.changedMitigationPlaceholder": ["annual", "update"],
  "risk.happenedMitigationPlaceholder": ["annual", "update"],
  // Project updates only: Justification and HACT Recommendations pages.
  "sections.justification": ["update"],
  "sections.hact": ["update"],
  "tabInstructions.justification": ["update"],
  "tabInstructions.hact": ["update"],
};

/** Whether the Settings tab lists this label: report tabs hide project-document-only keys and the
 *  keys of other report types; the project document tab lists only what the ProDoc reads. */
export function labelAppliesToVariant(path: string, tab: SettingsTab): boolean {
  const audience = labelAudience(path);
  if (tab === "prodoc") return audience === "prodoc" || audience === "both";
  if (audience === "prodoc") return false;
  // Report tabs only list report-form groups (a shared key of a project document group isn't one).
  if (!(LABEL_VARIANT_GROUPS as readonly string[]).includes(path.split(".")[0])) return false;
  const only = VARIANT_ONLY_LABEL_KEYS[path];
  return !only || only.includes(tab);
}

// ── Project document (ProDoc) ───────────────────────────────────────────────
// The ProDoc reads the MAIN label / option set (the same stored object as the annual report:
// app_settings "label_overrides" / "option_overrides", no ":variant" suffix). The "Project document"
// tab in Admin › Settings therefore saves with variant "annual"; it only lists the keys the ProDoc uses.

/** Settings tabs: the three report types plus the project document. */
export type SettingsTab = ReportVariant | "prodoc";
export const SETTINGS_TABS: { value: SettingsTab; label: string }[] = [
  ...REPORT_VARIANTS,
  { value: "prodoc", label: "Project document" },
];

/** Label groups only the project document uses (not part of the report-form groups). */
export const PRODOC_ONLY_LABEL_GROUPS: readonly string[] = [
  "generalInfo", "narratives", "signatures", "documents", "prodocList",
];

/** Keys INSIDE report-form groups (below) that only the project document uses; hidden on the report tabs. */
const PRODOC_ONLY_LABEL_KEYS = [
  "sections.general", "sections.narratives", "sections.sdg", "sections.signatures", "sections.documents",
  "tabInstructions.general", "tabInstructions.narratives", "tabInstructions.sdg",
  "tabInstructions.signatures", "tabInstructions.documents",
  "tabInstructions.prodocIndicators", "tabInstructions.prodocRisk",
  "tabInstructions.prodocBudgets", "tabInstructions.prodocWorkplan",
  "placeholders.approvedMitigation", "placeholders.outcomeOrOutput", "placeholders.sdgFirst",
  "placeholders.sdgTarget", "placeholders.trancheActivities",
  "risk.columns.riskDescription", "risk.columns.approvedMitigation", "risk.columns.likelihood",
  "risk.columns.impact", "risk.columns.actions",
  "indicators.columns.baselineValue", "indicators.columns.baselineYear",
  "indicators.columns.targetValue", "indicators.columns.targetYear", "indicators.tagHelp",
];

/** Keys inside report-form groups used by BOTH the project document and the report forms. */
const SHARED_LABEL_KEYS = [
  "sections.workplan", "sections.indicators", "sections.risk", "sections.expenditure", "sections.review",
  "risk.likelihood", "risk.impact", "risk.levels", "risk.selectLikelihood", "risk.selectImpact",
  "risk.columns.number", "risk.columns.risk", "risk.columns.riskLevel",
  "indicators.cycles",
  "placeholders.riskName", "placeholders.riskDescription", "placeholders.riskCategories",
  "placeholders.indicatorName", "placeholders.indicatorDescription", "placeholders.meansOfVerification",
  "expenditure", "fundingSummary",
  "workplanHelp.heading", "workplanHelp.outcome", "workplanHelp.output", "workplanHelp.activity",
];

/** Shared keys inside the project-document-only groups (the report forms read them too). One main set:
 *  listed on the Project document tab only, with an "Also used in the reports" note. */
const SHARED_IN_PRODOC_GROUPS = [
  "generalInfo.detailsHeading",   // report Overview section heading
  "generalInfo.budget",           // Budget grid heading + description (also in reports)
  "prodocList.readyToSubmit",     // partner report / project update lists
];

const under = (path: string, keys: readonly string[]) => keys.some((k) => path === k || path.startsWith(k + "."));

/** Who reads a label: "report" (report forms only), "prodoc" (project document only), "both",
 *  or "platform" (neither: admin pages, home pages, app chrome). */
export type LabelAudience = "report" | "prodoc" | "both" | "platform";
export function labelAudience(path: string): LabelAudience {
  const group = path.split(".")[0];
  if (PRODOC_ONLY_LABEL_GROUPS.includes(group)) return under(path, SHARED_IN_PRODOC_GROUPS) ? "both" : "prodoc";
  if (!(LABEL_VARIANT_GROUPS as readonly string[]).includes(group)) return "platform";
  if (under(path, PRODOC_ONLY_LABEL_KEYS)) return "prodoc";
  if (under(path, SHARED_LABEL_KEYS)) return "both";
  return "report";
}

/** Dropdown lists (options.json) only the project document uses: shown on the Project document tab only. */
export const PRODOC_ONLY_OPTION_GROUPS: readonly string[] = [
  "projectStatus", "projectRole", "allocationModality", "investmentType", "investmentTheme",
  "genderEqualityMarker", "geographicScope", "prodocStatus", "documentType", "sdgPriority",
  "projectPartners",
];
/** Dropdown lists both the project document and the report forms use: riskCategory is a report-form list
 *  (per-report-type copy; the ProDoc reads the annual copy). implementingOrganizations is also read by both
 *  (General Info, report Partnerships / Transfers pickers) but is one main-set list, edited only in
 *  Platform settings › Dropdown options. */
export const PRODOC_SHARED_OPTION_GROUPS: readonly string[] = ["riskCategory"];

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
