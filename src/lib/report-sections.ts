import labels from "@/lib/labels";

// The ordered list of partner-report sections. Shared by the report-editor tab
// bar and the sidebar sub-menu so the two can never drift. `value` is the URL
// segment used in /partner/report-editor/[project]/[year]/[section].

// Sections left out of the progress percentage and the sidebar completion tick.
// Overview: it has nothing to fill in (the authorization moved to Review & Submit), so it
// no longer counts toward progress. Transfers and Complementary Funding used to be listed
// here because an empty one counted as complete, but they now work like the ProDoc's
// Documents — complete when every row is filled OR the partner ticked "nothing to report" —
// so they count toward progress and show ticks.
const OPTIONAL_PROGRESS_SECTIONS: string[] = ["overview"];
export const countsTowardProgress = (sectionValue: string) => !OPTIONAL_PROGRESS_SECTIONS.includes(sectionValue);

// The sections an update's progress is measured over: its unlocked sections minus
// any optional ones — unless that leaves nothing, in which case they all count so
// the update can reach 100%.
export function progressSections(unlocked: string[]): string[] {
  // Complementary Funding is part of the Funding & Expenditure page, so it has no tick of its own.
  const merged = [...new Set(unlocked.map(editorTabFor))];
  const counted = merged.filter(countsTowardProgress);
  return counted.length > 0 ? counted : merged;
}

// Comment / data sections that live inside another editor tab. Transfers to
// Implementing Partners and Complementary Funding are part of the Funding &
// Expenditure tab ("expenditure"), but their row comments and data keep their own
// section keys — links to them open that tab.
export function editorTabFor(section: string): string {
  return section === "transfers" || section === "complementary" ? "expenditure" : section;
}

export type ReportSectionGroup = "Qualitative" | "Quantitative";

export interface ReportSection {
  value: string;
  label: string;
  group: ReportSectionGroup;
  /** Set when the section is shown inside another tab (Complementary Funding inside
   *  "expenditure"): it has no tab, sidebar entry or Back/Next stop of its own, but
   *  stays in this list so Admin › Settings can still hide it. */
  inTab?: string;
}

// Per-group accent colors, so the two report-section groups are visually
// distinct wherever they're listed. Shared by the partner sidebar sub-menu and
// the admin tab bar so the colors can never drift. Qualitative keeps the CRAF'd
// brand yellow; Quantitative uses a contrasting blue. Class strings are written
// out in full (not composed) so Tailwind's scanner keeps them.
export interface GroupStyle {
  /** Active pill in the partner sidebar (soft tinted background + colored text). */
  sidebarActive: string;
  /** Active underline tab in the admin tab bar. */
  tabActive: string;
  /** Group header / label text. */
  header: string;
}

export const GROUP_STYLES: Record<ReportSectionGroup, GroupStyle> = {
  // Headers are dark yellow so "Qualitative" / "Quantitative" read as section
  // labels, not as tabs you can click.
  Qualitative: {
    sidebarActive: "bg-crafd-yellow-light text-black",
    tabActive: "border-crafd-yellow text-crafd-grey-900",
    header: "text-crafd-yellow-900",
  },
  Quantitative: {
    sidebarActive: "bg-crafd-yellow-light text-black",
    tabActive: "border-crafd-yellow text-crafd-grey-900",
    header: "text-crafd-yellow-900",
  },
};

// `label` is a getter so it re-reads the (possibly admin-overridden) labels
// singleton on every access, rather than snapshotting the default at module load
// — the array itself is built once at import, before overrides are applied.
export const REPORT_SECTIONS: ReportSection[] = [
  // Qualitative: Overview → External Coverage
  { value: "overview", get label() { return labels.sections.overview; }, group: "Qualitative" },
  { value: "surveys", get label() { return labels.sections.surveys; }, group: "Qualitative" },
  { value: "achievements", get label() { return labels.sections.keyAchievements; }, group: "Qualitative" },
  { value: "results", get label() { return labels.sections.results; }, group: "Qualitative" },
  { value: "partnerships", get label() { return labels.sections.partnerships; }, group: "Qualitative" },
  { value: "lessons", get label() { return labels.sections.lessons; }, group: "Qualitative" },
  { value: "external-coverage", get label() { return labels.sections.externalCoverage; }, group: "Qualitative" },
  { value: "testimonials", get label() { return labels.sections.testimonials; }, group: "Qualitative" },
  // Quantitative: Workplan → Complementary Funding
  { value: "workplan", get label() { return labels.sections.workplan; }, group: "Quantitative" },
  { value: "indicators", get label() { return labels.sections.indicators; }, group: "Quantitative" },
  // Funding & Expenditure = Budget + Transfers + Complementary Funding. The ProDoc keeps
  // its own "Budget" tab (lib/prodoc-sections.ts), so reports use their own label.
  { value: "expenditure", get label() { return labels.sections.fundingExpenditure; }, group: "Quantitative" },
  { value: "risk", get label() { return labels.sections.risk; }, group: "Quantitative" },
  { value: "complementary", get label() { return labels.sections.complementary; }, group: "Quantitative", inTab: "expenditure" },
];

// Sections grouped in order, for rendering group headers in the sidebar.
export const REPORT_SECTION_GROUPS: { label: ReportSectionGroup; sections: ReportSection[] }[] = [
  { label: "Qualitative", sections: REPORT_SECTIONS.filter((s) => s.group === "Qualitative" && !s.inTab) },
  { label: "Quantitative", sections: REPORT_SECTIONS.filter((s) => s.group === "Quantitative" && !s.inTab) },
];

// ── Sections hidden per report type ─────────────────────────────────────────
// Admin › Settings can hide whole sections from annual or final reports
// (project updates choose their pages through the update-module matrix
// instead). Stored in app_settings "report_hidden_sections" (lib/section-settings.ts),
// set on the server during the root layout render and injected into the page as
// `window.__REPORT_HIDDEN_SECTIONS__` for the client. A hidden section drops out of
// the tabs, the sidebar, the progress count, the completion check and the PDF;
// its data stays in the database. Overview can't be hidden: it holds the
// authorization the report is submitted under.

export type HideableVariant = "annual" | "final";
export type HiddenReportSections = Partial<Record<HideableVariant, string[]>>;
export const NEVER_HIDDEN_SECTIONS = ["overview"];

let hiddenSections: HiddenReportSections = {};

/** Keep only known, hideable section values per variant. */
export function cleanHiddenSections(raw: unknown): HiddenReportSections {
  const out: HiddenReportSections = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const known = new Set(REPORT_SECTIONS.map((s) => s.value));
  for (const v of ["annual", "final"] as const) {
    const list = (raw as Record<string, unknown>)[v];
    if (!Array.isArray(list)) continue;
    out[v] = [...new Set(list.filter((x): x is string =>
      typeof x === "string" && known.has(x) && !NEVER_HIDDEN_SECTIONS.includes(x)))];
  }
  return out;
}

export function setHiddenReportSections(raw: unknown): void {
  hiddenSections = cleanHiddenSections(raw);
}

export function hiddenSectionsFor(variant: string, source: HiddenReportSections = hiddenSections): string[] {
  return variant === "annual" || variant === "final" ? source[variant] ?? [] : [];
}

/** The tabs a report of this variant shows, in order (sections that live inside another tab are not tabs). */
export function reportSectionsFor(variant: string): ReportSection[] {
  const hidden = hiddenSectionsFor(variant);
  return REPORT_SECTIONS.filter((s) => !s.inTab && !hidden.includes(s.value));
}

/** Whether a section is hidden for this variant in Admin › Settings (also for sections inside another tab). */
export function isSectionHidden(variant: string, section: string): boolean {
  return hiddenSectionsFor(variant).includes(section);
}

/** reportSectionsFor, grouped for the sidebar; empty groups are dropped. */
export function reportSectionGroupsFor(variant: string): { label: ReportSectionGroup; sections: ReportSection[] }[] {
  const visible = new Set(reportSectionsFor(variant).map((s) => s.value));
  return REPORT_SECTION_GROUPS
    .map((g) => ({ label: g.label, sections: g.sections.filter((s) => visible.has(s.value)) }))
    .filter((g) => g.sections.length > 0);
}

if (typeof window !== "undefined") {
  setHiddenReportSections((window as unknown as { __REPORT_HIDDEN_SECTIONS__?: unknown }).__REPORT_HIDDEN_SECTIONS__);
}

// Given a pathname, return the report context when the user is inside the
// report editor (/partner/report-editor/{project}/{year}/{section}), else null.
export function parseReportPath(pathname: string): { project: string; year: string; section: string } | null {
  const parts = pathname.split("/").filter(Boolean); // ["partner", "report-editor", project, year, section]
  if (parts[0] !== "partner" || parts[1] !== "report-editor" || parts.length < 5) return null;
  // A report path always has a 4-digit year in the fourth slot.
  if (!/^\d{4}$/.test(parts[3])) return null;
  return { project: parts[2], year: parts[3], section: parts[4] };
}

// Given a pathname, return the update context when the user is inside the
// project-updates editor (/partner/project-updates/{project}/{year}/{section}), else null.
export function parseUpdatePath(pathname: string): { project: string; year: string; section: string } | null {
  const parts = pathname.split("/").filter(Boolean); // ["partner", "project-updates", project, year, section]
  if (parts[0] !== "partner" || parts[1] !== "project-updates" || parts.length < 5) return null;
  if (!/^\d{4}$/.test(parts[3])) return null;
  return { project: parts[2], year: parts[3], section: parts[4] };
}
