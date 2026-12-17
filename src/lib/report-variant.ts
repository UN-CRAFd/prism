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
  // Final reports only: "During the project, this risk… occurred / did not occur".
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
  "risk.newMitigationPlaceholder": ["annual", "update"],
  "risk.changedMitigationPlaceholder": ["annual", "update"],
  "risk.happenedMitigationPlaceholder": ["annual", "update"],
  // Project updates only: Justification and HACT Recommendations pages.
  "sections.justification": ["update"],
  "sections.hact": ["update"],
  "tabInstructions.justification": ["update"],
  "tabInstructions.hact": ["update"],
  // Project updates only: the expenditure forecast / requested-budget layout.
  "expenditure.saveEstimatedFailed": ["update"],
  "expenditure.summary": ["update"],
  "expenditure.forecastsUnavailable": ["update"],
  "expenditure.columns.expenditureUsdToDate": ["update"],
  "expenditure.columns.toDateSuffix": ["update"],
  "expenditure.columns.extensionSuffix": ["update"],
  "expenditure.columns.differenceToApproved": ["update"],
  "expenditure.columns.newRequestedTotal": ["update"],
  "expenditure.columns.newRequestedTotalHint": ["update"],
  "expenditure.columns.estimatedAnnualExpenditure": ["update"],
  "expenditure.columns.annualExpenditureToDate": ["update"],
  "expenditure.hints": ["update"],
  "overviewFields.fillingOut": ["update"],
  "overviewFields.combinedNoteMany": ["update"],
  "overviewFields.combinedNoteOne": ["update"],
  "placeholders.justificationApplying": ["update"],
  "placeholders.justificationGeneral": ["update"],
  // Annual and final reports only: the over-spending warning under the expenditure table.
  "expenditure.warnings": ["annual", "final"],
  // Final reports only: the optional indicator comment.
  "indicators.optionalCommentPlaceholder": ["final"],
};

// ── Project document (ProDoc) ───────────────────────────────────────────────
// The ProDoc reads the MAIN label / option set (the same stored object as the annual report:
// app_settings "label_overrides" / "option_overrides", no ":variant" suffix). Which Settings filter shows
// which key is defined in lib/settings-scope.ts; this classification feeds it.

/** Label groups only the project document uses (not part of the report-form groups). */
export const PRODOC_ONLY_LABEL_GROUPS: readonly string[] = [
  "generalInfo", "narratives", "signatures", "documents", "prodocList",
  "prodocEditor", "prodocSdg", "workplanGrid", "expenditureGrid", "printProdoc", "reportUiShared",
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
  "indicators.columns.indicatorName", "indicators.columns.linkedResults", "indicators.prodocTable",
];

/** Keys inside report-form groups used by BOTH the project document and the report forms. */
const SHARED_LABEL_KEYS = [
  "sections.workplan", "sections.indicators", "sections.risk", "sections.expenditure", "sections.review",
  "risk.likelihood", "risk.impact", "risk.levels", "risk.selectLikelihood", "risk.selectImpact",
  "risk.columns.number", "risk.columns.risk", "risk.columns.riskLevel",
  "risk.owner",
  "indicators.cycles",
  "placeholders.riskName", "placeholders.riskDescription", "placeholders.riskCategories",
  "placeholders.indicatorName", "placeholders.indicatorDescription", "placeholders.meansOfVerification",
  "expenditure", "fundingSummary",
  "workplanHelp.heading", "workplanHelp.outcome", "workplanHelp.output", "workplanHelp.activity",
  "workplanHelp.outcomeTerm", "workplanHelp.outputTerm", "workplanHelp.activityTerm", "workplanHelp.quarterHeader", "workplanHelp.unknownError",
  "reportUiComments", "printCommon",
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
  "reportUi",
  "reportUiComments",
  "printReport",
  "printCommon",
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
