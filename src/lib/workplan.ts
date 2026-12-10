// Workplan domain helpers: quarter-key math + status metadata.
// Quarter keys are self-describing strings in the form "YYYY-Qn" (e.g. "2024-Q3").

import { optionValues, optionItems, optionLabel, optionDescription } from "@/lib/options";

// Status values are admin-editable (Settings → Dropdown options), so this is a
// plain string rather than a fixed union.
export type WorkplanStatus = string;

// FINAL REPORTS. A final report closes the project, so its work plan asks one
// question per activity: was it completed? Two fixed statuses (like the
// indicators' Achieved / Not achieved on a final report), not the progress
// scale. "Not completed" asks for an explanation; neither opens an updated
// timeline, since there is no time left to plan into. Stored verbatim in
// workplan_entries.status (TEXT, no constraint).
export const WORKPLAN_STATUS_COMPLETED = "Completed";
export const WORKPLAN_STATUS_NOT_COMPLETED = "Not completed";
const FINAL_WORKPLAN_STATUSES = [WORKPLAN_STATUS_COMPLETED, WORKPLAN_STATUS_NOT_COMPLETED];

// Progress scale for a workplan activity (ordered as configured), read live from
// the options registry. Stored verbatim in workplan_entries.status. A final
// report offers the two fixed statuses instead.
export function workplanStatuses(final = false): string[] {
  return final ? FINAL_WORKPLAN_STATUSES : optionValues("workplanStatus");
}

// Statuses that open the updated-timeline quarters (and the explanation) on a
// partner's progress line: the delays. Achieved / On Track (or no status yet)
// keep both hidden. Matched on the stored value.
const STATUSES_NEEDING_DETAIL = new Set(["Delayed", "At Risk", "Suspended"]);
export function workplanStatusNeedsDetail(status: string | null | undefined): boolean {
  return status != null && STATUSES_NEEDING_DETAIL.has(status);
}

// Statuses that ask for an explanation: the delays, and "Not completed" on a
// final report (explanation only — no timeline).
export function workplanStatusNeedsExplanation(status: string | null | undefined): boolean {
  return workplanStatusNeedsDetail(status) || status === WORKPLAN_STATUS_NOT_COMPLETED;
}

// The explanation to DISPLAY for an activity: the stored comment only while the status asks for
// one. Switching a status (e.g. "Not completed" -> "Completed") hides the field but keeps the old
// text in the database, so read-only views, print and exports go through this.
export function workplanExplanationToShow(status: string | null | undefined, comment: string | null | undefined): string | null {
  return workplanStatusNeedsExplanation(status) && comment ? comment : null;
}

// One-line meaning shown beside the status name in the progress dropdown.
export function workplanStatusDescription(status: string): string {
  if (status === WORKPLAN_STATUS_COMPLETED) return "Activity fully carried out.";
  if (status === WORKPLAN_STATUS_NOT_COMPLETED) return "Activity not (fully) carried out. Explain why.";
  return optionDescription("workplanStatus", status);
}

// Update-window types (the configurable legend). A window is labelled [YEAR] + [code].
// The stored code is the option `value`; the full name is the option `label`.
export function workplanUpdateTypes(): { code: string; label: string }[] {
  return optionItems("workplanUpdateType").map((i) => ({ code: i.value, label: i.label }));
}
export function workplanUpdateTypeCodes(): string[] {
  return optionValues("workplanUpdateType");
}
export function workplanUpdateTypeLabel(code: string): string {
  return optionLabel("workplanUpdateType", code);
}

// Short row label for a window, e.g. "2025 · BR".
export function workplanUpdateWindowLabel(u: { year: number; type_code: string }): string {
  return `${u.year} · ${u.type_code}`;
}

// Colour treatments for the status badge, echoing the reference spreadsheet. Kept
// in code (valid Tailwind classes) and keyed by the status text; unknown/added
// statuses fall back to a neutral treatment. Deliberately light: every status is
// a pale tint with dark text — no solid fills — so the column stays calm and no
// single answer shouts (Achieved/Suspended used to be solid green/red).
const WORKPLAN_STATUS_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  "Achieved": { bg: "bg-green-100", text: "text-green-800", border: "border-green-300" },
  "On Track": { bg: "bg-green-50", text: "text-green-800", border: "border-green-200" },
  "Delayed": { bg: "bg-crafd-yellow-100", text: "text-crafd-grey-800", border: "border-crafd-yellow-300" },
  "At Risk": { bg: "bg-crafd-yellow-150", text: "text-crafd-grey-800", border: "border-crafd-yellow-400" },
  "Suspended": { bg: "bg-red-50", text: "text-red-800", border: "border-red-200" },
  // Final report
  "Completed": { bg: "bg-green-100", text: "text-green-800", border: "border-green-300" },
  "Not completed": { bg: "bg-red-50", text: "text-red-800", border: "border-red-200" },
};
const WORKPLAN_STATUS_FALLBACK_COLOR = { bg: "bg-zinc-100", text: "text-zinc-700", border: "border-zinc-300" };
export function workplanStatusColor(status: string): { bg: string; text: string; border: string } {
  return WORKPLAN_STATUS_COLORS[status] ?? WORKPLAN_STATUS_FALLBACK_COLOR;
}

export interface Quarter {
  key: string; // "2024-Q3"
  year: number;
  q: number; // 1-4
}

export function formatQuarterKey(year: number, q: number): string {
  return `${year}-Q${q}`;
}

export function parseQuarter(key: string): Quarter | null {
  const m = /^(\d{4})-Q([1-4])$/.exec(key.trim());
  if (!m) return null;
  return { key, year: Number(m[1]), q: Number(m[2]) };
}

// Ordered, inclusive list of quarter keys between two quarter keys.
// Returns [] for missing/invalid input. Caps at 40 quarters (10 years) as a guard.
export function quarterRange(start?: string | null, end?: string | null): string[] {
  if (!start || !end) return [];
  const s = parseQuarter(start);
  const e = parseQuarter(end);
  if (!s || !e) return [];

  const startIdx = s.year * 4 + (s.q - 1);
  const endIdx = e.year * 4 + (e.q - 1);
  if (endIdx < startIdx) return [];

  const out: string[] = [];
  for (let i = startIdx; i <= endIdx && out.length < 40; i++) {
    out.push(formatQuarterKey(Math.floor(i / 4), (i % 4) + 1));
  }
  return out;
}

// How many quarters lie between two quarter keys — "2027-Q1" → "2027-Q3" is 2.
// 0 when they are the same quarter, when `to` is earlier, or on invalid input.
//
// This is how an extended time frame is sized: the extension is measured on the
// calendar, by asking which quarter the project's new end date falls in, not by
// dividing its length by three. A project ending mid-quarter that is extended by
// two months ends in the SAME quarter and so gains no column at all, while the
// same two months on a project ending at a quarter boundary gain one.
export function quartersBetween(from: string | null | undefined, to: string | null | undefined): number {
  if (!from || !to) return 0;
  const a = parseQuarter(from);
  const b = parseQuarter(to);
  if (!a || !b) return 0;
  return Math.max(0, (b.year * 4 + (b.q - 1)) - (a.year * 4 + (a.q - 1)));
}

// The `count` quarter keys that follow `last` — "2027-Q3" + 2 → ["2027-Q4",
// "2028-Q1"]. Used to hang an extended time frame off the end of a project's
// own range, so the extra columns continue the sequence rather than restarting
// it. Capped at 40 like quarterRange; [] for missing/invalid input.
export function quartersAfter(last: string | null | undefined, count: number): string[] {
  if (!last || count <= 0) return [];
  const q = parseQuarter(last);
  if (!q) return [];
  const out: string[] = [];
  const first = q.year * 4 + (q.q - 1) + 1;
  for (let i = 0; i < Math.min(count, 40); i++) {
    const idx = first + i;
    out.push(formatQuarterKey(Math.floor(idx / 4), (idx % 4) + 1));
  }
  return out;
}

// Group an ordered quarter-key list by year, preserving order.
export function groupQuartersByYear(keys: string[]): { year: number; quarters: Quarter[] }[] {
  const groups: { year: number; quarters: Quarter[] }[] = [];
  for (const key of keys) {
    const q = parseQuarter(key);
    if (!q) continue;
    let group = groups[groups.length - 1];
    if (!group || group.year !== q.year) {
      group = { year: q.year, quarters: [] };
      groups.push(group);
    }
    group.quarters.push(q);
  }
  return groups;
}

// Derive the quarter that a date falls in, as a key. Accepts "YYYY-MM-DD" etc.
export function quarterFromDate(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const m = /^(\d{4})-(\d{2})/.exec(dateStr);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return formatQuarterKey(year, Math.floor((month - 1) / 3) + 1);
}

export interface ResultOption {
  key: string;
  label: string;
  kind: "outcome" | "objective";
}

// De-duplicated, ordered list of linkable results derived from workplan activities.
// Emits one 'outcome:<n>' entry per distinct outcome group (n = objective_num before
// the first dot) followed by its 'objective:<num>' entries. Rows without
// objective_num are skipped.
export function resultOptions(activities: {
  outcome?: string | null;
  objective_num?: string | null;
  objective_text?: string | null;
}[]): ResultOption[] {
  const seenOutcomes = new Set<string>();
  const seenObjectives = new Set<string>();
  const out: ResultOption[] = [];
  for (const a of activities) {
    const num = a.objective_num?.trim();
    if (!num) continue;
    const n = num.split(".")[0];
    if (!seenOutcomes.has(n)) {
      seenOutcomes.add(n);
      const text = a.outcome?.trim();
      out.push({ key: `outcome:${n}`, label: text ? `${n}. Outcome: ${text}` : `${n}. Outcome`, kind: "outcome" });
    }
    if (!seenObjectives.has(num)) {
      seenObjectives.add(num);
      const text = a.objective_text?.trim();
      out.push({ key: `objective:${num}`, label: text ? `${num}. Output: ${text}` : `${num}. Output`, kind: "objective" });
    }
  }
  return out;
}

// Label for a linked-result key, or the key itself if not found (e.g. after renumbering).
export function resultLabel(
  key: string,
  activities: Parameters<typeof resultOptions>[0],
): string {
  return resultOptions(activities).find((o) => o.key === key)?.label ?? key;
}

// Outcomes and outputs of the work plan that no indicator line is linked to. Keys in
// linked_results that no longer exist in the work plan (e.g. after renumbering) count
// for nothing; an empty work plan yields [] (the Workplan section flags that itself).
export function uncoveredResults(
  activities: Parameters<typeof resultOptions>[0],
  lines: { linked_results: string[] | null | undefined }[],
): ResultOption[] {
  const linked = new Set<string>();
  for (const l of lines) for (const k of l.linked_results ?? []) linked.add(k);
  return resultOptions(activities).filter((o) => !linked.has(o.key));
}

// Derive the workplan window type code for a given report.
export function workplanTypeCode(dataType: string, reportType: string | null): string {
  if (dataType === "update") return "PU";
  if (reportType === "final") return "FR";
  return "AR";
}

// SQL CASE expression returning the type code for a given table alias.
export function workplanTypeCodeSql(alias: string): string {
  return `CASE WHEN ${alias}.data_type::text = 'update' THEN 'PU' WHEN ${alias}.report_type::text = 'final' THEN 'FR' ELSE 'AR' END`;
}
