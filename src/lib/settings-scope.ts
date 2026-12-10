// ─────────────────────────────────────────────────────────────────────────────
// Admin › Settings: which stored setting is SHOWN in which filter, and which stored copy owns it.
//
// This file is the single source of truth for the Settings page. It changes nothing about storage:
// the keys, endpoints and copies are exactly the existing ones.
//   label_overrides / :final / :update        (labels, per report-form group)
//   option_overrides / :final / :update       (dropdowns)
//   word_limits / :final / :update            (word limits)
//   report_hidden_sections { annual, final }  (section toggles)
// "annual" is the main set: it is also what the project document and the platform UI read.
//
// An entry = ONE stored value: (kind, key, storage copy). `filters` = where it is shown.
// A value shown in two filters is edited in both and written to the same copy (shared keys):
//   D1  report-form keys the project document reads from the Annual copy → [annual, prodoc]
//   D2  main-set keys read by the project document and every report type → [prodoc, annual, final, update]
// A report-form key that is NOT shared has one entry per report type's own copy ([annual], [final], [update]).
//
// The dev-only check at the bottom throws if an entry has no storage owner or no filter, if a stored value
// is listed twice, if a filter would show a key twice, or if a setting is missing from this file.
// ─────────────────────────────────────────────────────────────────────────────

import { baseLabels, flattenLabelLeaves } from "@/lib/labels";
import { baseOptions } from "@/lib/options";
import { WORD_LIMITS, SECTION_PRODOC_GENERAL, SECTION_PRODOC_NARRATIVES, isVariantWordLimitKey } from "@/lib/limits";
import { REPORT_SECTIONS } from "@/lib/report-sections";
import {
  LABEL_VARIANT_GROUPS, OPTION_VARIANT_GROUPS, VARIANT_ONLY_LABEL_KEYS, labelAudience,
} from "@/lib/report-variant";

export type SettingsFilter = "general" | "prodoc" | "annual" | "final" | "update";
export const SETTINGS_FILTERS: { value: SettingsFilter; label: string }[] = [
  { value: "general", label: "General" },
  { value: "prodoc", label: "Project document" },
  { value: "annual", label: "Annual report" },
  { value: "final", label: "Final report" },
  { value: "update", label: "Project update" },
];
export const filterLabel = (f: SettingsFilter) => SETTINGS_FILTERS.find((x) => x.value === f)?.label ?? f;
export function parseFilter(raw: string | null | undefined): SettingsFilter {
  return SETTINGS_FILTERS.some((f) => f.value === raw) ? (raw as SettingsFilter) : "general";
}

/** The stored copy that owns a value: "annual" = the main set, "final" / "update" = that report type's copy. */
export type StorageCopy = "annual" | "final" | "update";
export type SettingKind = "label" | "option" | "wordLimit" | "section";
export type SettingBlock = "wording" | "dropdowns" | "wordLimits" | "sections";

export interface SettingEntry {
  kind: SettingKind;
  /** Label path, option list key, word-limit key (or "narrative.*"), or section value. */
  key: string;
  /** Group the editor lists it under (label group, or a fixed-scale id); options / limits: unused. */
  group: string;
  storage: StorageCopy;
  filters: SettingsFilter[];
  block: SettingBlock;
  /** Hidden from Settings on purpose (no code reads it). Not shown in any filter. */
  hidden?: boolean;
}

// ── Display names ───────────────────────────────────────────────────────────

export const LABEL_GROUP_NAMES: Record<string, string> = {
  app: "App name", common: "Shared buttons & messages", sections: "Section & page names",
  tabInstructions: "Tab instructions", workplanUpdates: "Work plan update windows",
  signatures: "Signatures tab", documents: "Documents tab", generalInfo: "General information tab",
  narratives: "Narratives tab", reviewActions: "Admin review buttons", assessment: "Survey rating scale",
  reviewPage: "Review & Submit page", authorization: "Authorization (Overview)", risk: "Risk management",
  overviewFields: "Overview fields", keyAchievements: "Key achievements", testimonials: "Testimonials",
  externalCoverage: "External coverage", lessons: "Lessons learned", results: "Results",
  partnerships: "Partnerships", workplanHelp: "Work plan help texts", indicators: "Indicators",
  transfers: "Transfers to implementing partners", complementary: "Complementary funding",
  placeholders: "Input placeholders", partnerEditor: "Partner editor tools", adminEditor: "Admin editor tools",
  dashboard: "Partner report list", expenditure: "Budget & expenditure", guideEditor: "Guide editor",
  wiki: "Partner wiki", partnerStatus: "Status names (partner view)", partnerListFilterAll: "Partner list filter",
  partnerListDescriptions: "Partner list descriptions", partnerHome: "Partner home page",
  partnerProject: "Project document page (partner view)", fundingSummary: "Funding summary",
  prodocList: "Project document list",
  adminUiSettings: "Admin: Settings editors",
  adminUiComments: "Admin: Comments",
  adminUiQueue: "Admin: Action queue filter",
  adminUiDropdowns: "Admin: Settings – Dropdowns",
  adminUiUpdateMatrix: "Admin: Project update module matrix",
  adminUiReports: "Admin: Report & update lists",
  adminUiCommon: "Admin: Lists, filters & forms (shared)",
  sidebar: "Sidebar navigation",
  adminPagesDashboards: "Admin: Dashboards page",
  adminPagesPartnerPreview: "Admin: Preview as partner page",
  adminPagesHactRecommendations: "Admin: HACT Recommendations pages",
  adminPagesSurveyQuestions: "Admin: Survey Questions page",
  adminPagesData: "Admin: Full Report Data page",
  adminPagesProjects: "Admin: Project Documents page",
  adminPagesHome: "Admin: Home page",
  adminPagesUpload: "Admin: Import / Export page",
  adminPagesPartners: "Admin: Partners page",
  adminPagesVersionLog: "Admin: Version Log page",
  adminPagesProjectUpdates: "Admin: Project Updates page",
  adminPagesContacts: "Admin: Contacts page",
  adminPagesSettings: "Admin: Settings page",
  adminPagesReports: "Admin: Project Reports page",
  adminPagesIndicators: "Admin: Indicators page",
  adminPagesPartnerFeedback: "Admin: Partner Feedback page",
  adminPagesComments: "Admin: Comments page",
  adminPagesSecurity: "Admin: Security page",
  adminPagesNarrativeQuestions: "Admin: Narrative Questions page",
  workplanGrid: "Work plan editor (project document)",
  expenditureGrid: "Budget editor (project document)",
  systemLogin: "Sign-in page",
  systemErrors: "Error pages",
  systemAuth: "Session & sign-in messages",
  systemMagicLink: "Partner setup link page",
  partnerUiContacts: "Partner contacts page",
  partnerUiUpdates: "Partner project updates list",
  printProdoc: "Project document print / PDF",
  printCommon: "Print / PDF (shared by project document and reports)",
  printReport: "Report print / PDF",
  prodocEditor: "Project document: editor (header, editing lock, risks, submit, errors)",
  prodocSdg: "Project document: SDG targets",
  prodocGantt: "Project timeline chart (admin dashboards)",
  reportUi: "Report form (general)",
  reportUiHact: "HACT Recommendations table",
  reportUiComments: "Comments panel",
  reportUiShared: "Project document: collapsible text",
};

/** Label sets shown in the Dropdowns block as fixed scales: only renamed, never added / removed / reordered. */
export const SCALE_GROUPS: { id: string; prefix: string; title: string }[] = [
  { id: "scale.likelihood", prefix: "risk.likelihood", title: "Risk likelihood (fixed scale, 5 levels)" },
  { id: "scale.impact", prefix: "risk.impact", title: "Risk impact (fixed scale, 5 levels)" },
  { id: "scale.levels", prefix: "risk.levels", title: "Risk level names (fixed)" },
  { id: "scale.assessment", prefix: "assessment", title: "Survey rating scale (fixed)" },
];
const scaleGroupOf = (path: string) => SCALE_GROUPS.find((s) => path === s.prefix || path.startsWith(s.prefix + "."));
export const groupTitle = (group: string): string =>
  LABEL_GROUP_NAMES[group] ?? SCALE_GROUPS.find((s) => s.id === group)?.title ?? group;

// ── Where each group lives ──────────────────────────────────────────────────

const GENERAL_LABEL_GROUPS = [
  "common", "reviewPage", "reviewActions", "adminEditor", "dashboard", "partnerStatus", "partnerListFilterAll",
  "partnerListDescriptions", "partnerHome", "partnerProject", "guideEditor", "wiki",
  "adminUiSettings", "adminUiComments", "adminUiQueue", "adminUiDropdowns", "adminUiUpdateMatrix",
  "adminUiReports", "adminUiCommon", "sidebar", "adminPagesHome", "adminPagesDashboards",
  "adminPagesPartners", "adminPagesPartnerPreview", "adminPagesContacts", "adminPagesProjects", "adminPagesReports",
  "adminPagesProjectUpdates", "adminPagesHactRecommendations", "adminPagesData", "adminPagesIndicators", "adminPagesSurveyQuestions",
  "adminPagesNarrativeQuestions", "adminPagesComments", "adminPagesPartnerFeedback", "adminPagesUpload", "adminPagesVersionLog",
  "adminPagesSecurity", "adminPagesSettings", "systemLogin", "systemErrors", "systemAuth",
  "systemMagicLink", "partnerUiContacts", "partnerUiUpdates", "prodocGantt", "reportUiHact",
];
const PRODOC_LABEL_GROUPS = [
  "signatures", "documents", "narratives", "generalInfo", "prodocList",
  "prodocEditor", "prodocSdg", "workplanGrid", "expenditureGrid", "printProdoc", "reportUiShared",
];
/** Groups with no reader anywhere in the code (checked): left in labels.json, hidden from Settings. */
export const HIDDEN_LABEL_GROUPS = ["app", "workplanUpdates"];
/** Main-set keys inside project-document groups that the reports read too (D2). */
const D2_LABEL_KEYS = ["generalInfo.detailsHeading", "generalInfo.budget", "prodocList.readyToSubmit"];
const under = (path: string, keys: readonly string[]) => keys.some((k) => path === k || path.startsWith(k + "."));

const GENERAL_OPTIONS = ["implementingOrganizations", "projectStatus", "reportStatus", "reportType", "workplanUpdateType"];
const PRODOC_OPTIONS = [
  "allocationModality", "investmentType", "investmentTheme", "genderEqualityMarker",
  "projectPartners", "geographicScope", "prodocStatus", "documentType", "sdgPriority", "indicatorCategory",
];
/** Dropdowns with no reader anywhere in the code (checked). */
export const HIDDEN_OPTION_GROUPS = ["projectRole"];
/** Report-form dropdown the project document reads from the Annual copy (D1). */
const D1_OPTIONS = ["riskCategory"];
/** Report-form dropdowns not offered in some report types. */
const OPTION_NOT_IN: Record<string, SettingsFilter[]> = {
  workplanStatus: ["final"],            // final reports use the fixed Completed / Not completed
  hactStatus: ["annual", "final"],      // HACT recommendations are a project update page
};

const WORD_LIMIT_UPDATE_ONLY_SECTIONS = ["HACT", "Justification"];
const isProdocLimit = (key: string) =>
  [SECTION_PRODOC_GENERAL, SECTION_PRODOC_NARRATIVES].includes(WORD_LIMITS[key]?.section);

const REPORT_COPIES: StorageCopy[] = ["annual", "final", "update"];

// ── Entries ─────────────────────────────────────────────────────────────────

function buildLabelEntries(): SettingEntry[] {
  const out: SettingEntry[] = [];
  const add = (path: string, storage: StorageCopy, filters: SettingsFilter[], hidden = false) => {
    const scale = scaleGroupOf(path);
    out.push({
      kind: "label", key: path, group: scale ? scale.id : path.split(".")[0], storage, filters,
      block: scale ? "dropdowns" : "wording", ...(hidden ? { hidden: true } : {}),
    });
  };
  for (const leaf of flattenLabelLeaves(baseLabels)) {
    const path = leaf.path;
    const group = path.split(".")[0];
    if (HIDDEN_LABEL_GROUPS.includes(group)) { add(path, "annual", [], true); continue; }
    if (!(LABEL_VARIANT_GROUPS as readonly string[]).includes(group)) {
      if (under(path, D2_LABEL_KEYS)) add(path, "annual", ["prodoc", "annual", "final", "update"]);
      else if (GENERAL_LABEL_GROUPS.includes(group)) add(path, "annual", ["general"]);
      else if (PRODOC_LABEL_GROUPS.includes(group)) add(path, "annual", ["prodoc"]);
      else add(path, "annual", []); // unclassified: caught by the dev check
      continue;
    }
    const audience = labelAudience(path); // "prodoc" (P only) | "both" (D1) | "report"
    if (audience === "prodoc") { add(path, "annual", ["prodoc"]); continue; }
    const onlyKey = Object.keys(VARIANT_ONLY_LABEL_KEYS).filter((k) => path === k || path.startsWith(k + ".")).sort((a, b) => b.length - a.length)[0];
    const only = onlyKey ? VARIANT_ONLY_LABEL_KEYS[onlyKey] : undefined;
    for (const copy of REPORT_COPIES) {
      if (only && !only.includes(copy)) continue;
      const filters: SettingsFilter[] = copy === "annual" && audience === "both" ? ["annual", "prodoc"] : [copy];
      add(path, copy, filters);
    }
  }
  return out;
}

function buildOptionEntries(): SettingEntry[] {
  const out: SettingEntry[] = [];
  const add = (key: string, storage: StorageCopy, filters: SettingsFilter[], hidden = false) =>
    out.push({ kind: "option", key, group: key, storage, filters, block: "dropdowns", ...(hidden ? { hidden: true } : {}) });
  for (const key of Object.keys(baseOptions)) {
    if (HIDDEN_OPTION_GROUPS.includes(key)) { add(key, "annual", [], true); continue; }
    if (!(OPTION_VARIANT_GROUPS as readonly string[]).includes(key)) {
      if (GENERAL_OPTIONS.includes(key)) add(key, "annual", ["general"]);
      else if (PRODOC_OPTIONS.includes(key)) add(key, "annual", ["prodoc"]);
      else add(key, "annual", []); // unclassified: caught by the dev check
      continue;
    }
    for (const copy of REPORT_COPIES) {
      if ((OPTION_NOT_IN[key] ?? []).includes(copy)) continue;
      add(key, copy, copy === "annual" && D1_OPTIONS.includes(key) ? ["annual", "prodoc"] : [copy]);
    }
  }
  return out;
}

function buildWordLimitEntries(): SettingEntry[] {
  const out: SettingEntry[] = [];
  const add = (key: string, storage: StorageCopy, filters: SettingsFilter[]) =>
    out.push({ kind: "wordLimit", key, group: WORD_LIMITS[key]?.section ?? "narrative", storage, filters, block: "wordLimits" });
  for (const key of Object.keys(WORD_LIMITS)) {
    if (isProdocLimit(key)) { add(key, "annual", ["prodoc"]); continue; }
    const updateOnly = WORD_LIMIT_UPDATE_ONLY_SECTIONS.includes(WORD_LIMITS[key].section);
    for (const copy of REPORT_COPIES) {
      if (updateOnly && copy !== "update") continue;
      add(key, copy, [copy]);
    }
  }
  // Narrative-question limits: an admin-managed set, one "narrative.<key>" each, all in the main copy.
  out.push({ kind: "wordLimit", key: "narrative.*", group: "narrative", storage: "annual", filters: ["prodoc"], block: "wordLimits" });
  return out;
}

function buildSectionEntries(): SettingEntry[] {
  const out: SettingEntry[] = [];
  for (const s of REPORT_SECTIONS) {
    for (const copy of ["annual", "final"] as const) {
      out.push({ kind: "section", key: s.value, group: "sections", storage: copy, filters: [copy], block: "sections" });
    }
  }
  return out;
}

export const SETTING_ENTRIES: SettingEntry[] = [
  ...buildLabelEntries(), ...buildOptionEntries(), ...buildWordLimitEntries(), ...buildSectionEntries(),
];

/** Entries shown in a filter (optionally only one kind / block). Hidden entries are never shown. */
export function entriesFor(filter: SettingsFilter, pick?: { kind?: SettingKind; block?: SettingBlock }): SettingEntry[] {
  return SETTING_ENTRIES.filter(
    (e) => !e.hidden && e.filters.includes(filter) && (!pick?.kind || e.kind === pick.kind) && (!pick?.block || e.block === pick.block)
  );
}

/** The OTHER report copies (Annual / Final / Project update) that have their own entry for the same
 *  label key: where "Also apply to" can copy an edit. Only for Wording-block labels; Project-document-only,
 *  D2 and General keys have a single entry (none). VARIANT_ONLY_LABEL_KEYS is already reflected in the entries. */
export function copyTargets(entry: SettingEntry): SettingEntry[] {
  if (entry.kind !== "label" || entry.block !== "wording" || entry.hidden) return [];
  return SETTING_ENTRIES.filter(
    (e) => e.kind === "label" && e.block === "wording" && !e.hidden && e.key === entry.key && e.storage !== entry.storage
  );
}

/** The other filters that show the very same stored value ("Also changes: …"). */
export function alsoChanges(entry: SettingEntry, filter: SettingsFilter): SettingsFilter[] {
  return entry.filters.filter((f) => f !== filter);
}

/** Paths of the labels hidden from Settings (no reader). */
export const HIDDEN_LABEL_PATHS = new Set(SETTING_ENTRIES.filter((e) => e.kind === "label" && e.hidden).map((e) => e.key));

// ── Dev-only consistency check ──────────────────────────────────────────────

export function assertSettingsScope(entries: SettingEntry[] = SETTING_ENTRIES): void {
  const problems: string[] = [];
  const seen = new Set<string>();
  const perFilter = new Set<string>();
  for (const e of entries) {
    const id = `${e.kind}:${e.storage}:${e.key}`;
    if (!e.storage) problems.push(`${e.kind} "${e.key}" has no storage owner`);
    if (seen.has(id)) problems.push(`${e.kind} "${e.key}" is owned twice by the "${e.storage}" copy`);
    seen.add(id);
    if (!e.hidden && e.filters.length === 0) problems.push(`${e.kind} "${e.key}" (${e.storage}) is shown in no filter`);
    for (const f of e.filters) {
      const fid = `${f}|${e.kind}:${e.key}`;
      if (perFilter.has(fid)) problems.push(`${e.kind} "${e.key}" would be shown twice in the ${f} filter (two owners)`);
      perFilter.add(fid);
    }
  }
  // Every setting must be listed.
  const has = (kind: SettingKind, key: string) => entries.some((e) => e.kind === kind && e.key === key);
  for (const leaf of flattenLabelLeaves(baseLabels)) if (!has("label", leaf.path)) problems.push(`label "${leaf.path}" is not in settings-scope`);
  for (const key of Object.keys(baseOptions)) if (!has("option", key)) problems.push(`option list "${key}" is not in settings-scope`);
  for (const key of Object.keys(WORD_LIMITS)) if (!has("wordLimit", key)) problems.push(`word limit "${key}" is not in settings-scope`);
  for (const s of REPORT_SECTIONS) if (!has("section", s.value)) problems.push(`section "${s.value}" is not in settings-scope`);
  if (problems.length) throw new Error("settings-scope check failed:\n - " + problems.join("\n - "));
}

/** Counts for a summary: entries per filter and shared values. */
export function scopeSummary(): { perFilter: Record<SettingsFilter, number>; d1: number; d2: number; hidden: number; total: number } {
  const perFilter = { general: 0, prodoc: 0, annual: 0, final: 0, update: 0 } as Record<SettingsFilter, number>;
  let d1 = 0, d2 = 0, hidden = 0;
  for (const e of SETTING_ENTRIES) {
    if (e.hidden) { hidden++; continue; }
    for (const f of e.filters) perFilter[f]++;
    if (e.filters.length === 2 && e.filters.includes("annual") && e.filters.includes("prodoc")) d1++;
    if (e.filters.length === 4) d2++;
  }
  return { perFilter, d1, d2, hidden, total: SETTING_ENTRIES.length };
}

if (process.env.NODE_ENV !== "production") assertSettingsScope();
