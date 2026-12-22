import labels from "@/lib/labels";

// Stable slugs stored in the DB (indicator_data.status CHECK, indicators.cycle CHECK).
// Display text lives in labels.json so it stays editable without a migration.

/** The fixed code of a standard indicator ("IN-12"), or null when it has none (custom indicators). */
export function formatIndicatorCode(n: number | null | undefined): string | null {
  return n == null ? null : `IN-${n}`;
}

export type IndicatorStatus = "on_track" | "off_track" | "ahead_of_schedule" | "achieved" | "not_achieved";
export type IndicatorCycle = "yearly" | "at_closure";

// Which statuses a document offers depends on what it reports. An annual report
// (and a project update) is a progress check, so it asks whether the indicator is
// on track. A final report closes the project, so the only question left is
// whether the target was met. Statuses saved earlier still display wherever they
// appear (statusLabel / STATUS_COLORS cover every key); only the dropdown narrows.
export const PROGRESS_STATUS_KEYS: IndicatorStatus[] = ["on_track", "off_track", "ahead_of_schedule"];
export const FINAL_STATUS_KEYS: IndicatorStatus[] = ["achieved", "not_achieved"];

export function statusKeysFor(reportType: string | null | undefined): IndicatorStatus[] {
  return reportType === "final" ? FINAL_STATUS_KEYS : PROGRESS_STATUS_KEYS;
}
// ── Final report: status worked out from the values ─────────────────────────
// progress = (achieved − baseline) / (target − baseline); the target is met when
// progress ≥ 1. Dividing by (target − baseline) keeps the direction: when the
// target is BELOW the baseline (e.g. reduce response time from 10 to 4 days) both
// differences are negative, so an achieved value at or under the target still
// gives progress ≥ 1.
//   missing      – no achieved value yet (status cleared)
//   no_reference – baseline or target is missing, so nothing to compare against
//   review       – target equals baseline, the ratio is undefined
// In the last two cases the status cannot be computed and stays a manual choice.
export type FinalIndicatorResult =
  | { kind: "missing" }
  | { kind: "no_reference" }
  | { kind: "review" }
  | { kind: "computed"; progress: number; status: "achieved" | "not_achieved" };

function toNumber(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/,/g, "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function finalIndicatorResult(baseline: unknown, target: unknown, achieved: unknown): FinalIndicatorResult {
  const d = toNumber(achieved);
  if (d === null) return { kind: "missing" };
  const b = toNumber(baseline);
  const c = toNumber(target);
  if (b === null || c === null) return { kind: "no_reference" };
  if (c === b) return { kind: "review" };
  const progress = (d - b) / (c - b);
  // Tiny tolerance so floating-point noise (e.g. 0.1 + 0.2) doesn't turn an exact hit into a miss.
  return { kind: "computed", progress, status: progress >= 1 - 1e-9 ? "achieved" : "not_achieved" };
}

/** Progress as shown to admins: "85%", "N/A" when target = baseline, "" when it can't be computed. */
export function formatProgress(r: FinalIndicatorResult): string {
  if (r.kind === "computed") return `${Math.round(r.progress * 100).toLocaleString("en-US")}%`;
  if (r.kind === "review") return "N/A";
  return "";
}

export const CYCLE_KEYS: IndicatorCycle[] = ["yearly", "at_closure"];
export const DEFAULT_CYCLE: IndicatorCycle = "at_closure";
export function isValidCycle(v: unknown): v is IndicatorCycle { return typeof v === "string" && (CYCLE_KEYS as string[]).includes(v); }

export function statusLabel(key: string | null | undefined): string {
  if (!key) return "";
  return labels.indicators.statuses[key as IndicatorStatus] ?? key;
}

export function cycleLabel(key: string | null | undefined): string {
  if (!key) return "";
  return labels.indicators.cycles[key as IndicatorCycle] ?? key;
}

export const STATUS_COLORS: Record<IndicatorStatus, { bg: string; text: string; border: string }> = {
  ahead_of_schedule: { bg: "bg-green-50",  text: "text-green-700",  border: "border-green-300"  },
  on_track:          { bg: "bg-crafd-yellow-300", text: "text-crafd-grey-800", border: "border-crafd-yellow-600" },
  off_track:         { bg: "bg-red-50",    text: "text-red-700",    border: "border-red-300"    },
  achieved:          { bg: "bg-green-50",  text: "text-green-700",  border: "border-green-300"  },
  not_achieved:      { bg: "bg-red-50",    text: "text-red-700",    border: "border-red-300"    },
};

// ── "Has data" for removing a standard indicator from a project ──────────────
// Baseline / target YEARS are not data (they can be pre-filled from the project dates).
const hasText = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== "";

/** Does this indicator line hold anything that would be lost by removing it? A project
 *  document line: baseline value, target value, linked outcomes / outputs. A report or
 *  project update line: achieved value, status, description (comment). */
export function indicatorLineHasData(
  dataType: string,
  l: {
    baseline_value?: unknown; target_value?: unknown; linked_results?: string[] | null;
    achieved_value?: unknown; status?: unknown; comment?: unknown;
  }
): boolean {
  return dataType === "prodoc"
    ? hasText(l.baseline_value) || hasText(l.target_value) || (l.linked_results ?? []).length > 0
    : hasText(l.achieved_value) || hasText(l.status) || hasText(l.comment);
}
