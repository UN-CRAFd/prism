import labels from "./labels";
import { RATING_RAMP, type RatingColors } from "@/lib/rating-colors";

/**
 * Single source of truth for risk-management domain logic.
 * Display text lives in labels.json; this module derives the numeric
 * lookups, the risk-level matrix and the colour config from it so the
 * UI, the API and the file-upload parser can never drift apart.
 */

export type RiskLevelKey = "low" | "medium" | "high" | "veryHigh";

const LIKELIHOOD = labels.risk.likelihood as Record<string, string>;
const IMPACT = labels.risk.impact as Record<string, string>;
const LEVELS = labels.risk.levels as Record<RiskLevelKey, string>;

// ── Label helpers ──────────────────────────────────────────────────────────

export function likelihoodLabel(value: number | null): string {
  return value == null ? "" : LIKELIHOOD[String(value)] ?? String(value);
}

export function impactLabel(value: number | null): string {
  return value == null ? "" : IMPACT[String(value)] ?? String(value);
}

export function riskLevelLabel(key: RiskLevelKey): string {
  return LEVELS[key];
}

// ── Text → number (used by the CSV/XLSX upload parser) ──────────────────────

function valueFromLabel(map: Record<string, string>, raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const n = Number(trimmed);
  if (Number.isFinite(n) && n >= 1 && n <= 5) return Math.round(n);
  const match = Object.entries(map).find(([, label]) => label.toLowerCase() === trimmed.toLowerCase());
  return match ? Number(match[0]) : null;
}

export const likelihoodFromText = (raw: string | undefined) => valueFromLabel(LIKELIHOOD, raw);
export const impactFromText = (raw: string | undefined) => valueFromLabel(IMPACT, raw);

// ── Risk-level matrix ───────────────────────────────────────────────────────
// Indexed [likelihood - 1][impact - 1]. Mirrors the source Excel formula
// exactly; kept as a table so it is decoupled from the (editable) labels.

const RISK_MATRIX: RiskLevelKey[][] = [
  //  impact →   Insignificant  Minor       Moderate  Major       Extreme
  /* Rare       */ ["low",       "low",      "medium", "medium",   "high"],
  /* Unlikely   */ ["low",       "low",      "medium", "medium",   "high"],
  /* Possible   */ ["low",       "medium",   "high",   "high",     "high"],
  /* Likely     */ ["medium",    "medium",   "high",   "high",     "veryHigh"],
  /* Very Likely*/ ["medium",    "high",     "high",   "veryHigh", "veryHigh"],
];

export function computeRiskLevelKey(likelihood: number | null, impact: number | null): RiskLevelKey | null {
  if (likelihood == null || impact == null) return null;
  return RISK_MATRIX[likelihood - 1]?.[impact - 1] ?? null;
}

// ── Colour config (shared styling for the coloured word badges) ─────────────

// Same light-orange ramp as the survey ratings (lib/rating-colors.ts), so every
// rating in the platform reads the same way: stronger = higher, no red/green.
type BadgeColors = RatingColors;

// Likelihood / impact 1–5.
export const SCALE_COLORS: Record<number, BadgeColors> = RATING_RAMP;

// Risk levels use light tints from the Work Plan status badges (WORKPLAN_STATUS_COLORS in
// lib/workplan.ts): low / medium are yellow, high / very high are red.
// Likelihood and impact keep the orange ramp above.
export const RISK_LEVEL_COLORS: Record<RiskLevelKey, BadgeColors> = {
  low:      { bg: "bg-crafd-yellow-100", text: "text-crafd-grey-800", border: "border-crafd-yellow-300" },
  medium:   { bg: "bg-crafd-yellow-400", text: "text-crafd-grey-800", border: "border-crafd-yellow-500" },
  high:     { bg: "bg-red-100", text: "text-red-900", border: "border-red-300" },
  veryHigh: { bg: "bg-red-200", text: "text-red-900", border: "border-red-300" },
};

export const FALLBACK_COLORS: BadgeColors = { bg: "bg-muted", text: "text-muted-foreground", border: "border-border" };

// The [1..5] scale used to render dropdown options.
export const SCALE = [1, 2, 3, 4, 5] as const;

// ── Risk level of a carried-over risk in a report ───────────────────────────
// Which likelihood / impact feed the admin "Risk level" column, by the partner's answer:
//   changed   → the updated values (both must be set for a level to show)
//   unchanged → the "Last report" values
//   happened  → the highest likelihood on the scale, with the updated impact
//   not answered → nothing
export function reportRiskLevelInputs(
  status: "unchanged" | "changed" | "happened" | null,
  updatedLikelihood: number | null,
  updatedImpact: number | null,
  lastLikelihood: number | null,
  lastImpact: number | null,
): { likelihood: number | null; impact: number | null } {
  switch (status) {
    case "changed":   return { likelihood: updatedLikelihood, impact: updatedImpact };
    case "unchanged": return { likelihood: lastLikelihood, impact: lastImpact };
    case "happened":  return { likelihood: SCALE[SCALE.length - 1], impact: updatedImpact };
    default:          return { likelihood: null, impact: null };
  }
}

// ── Updated mitigation on the report Risk tab (annual reports / project updates) ─
// Whether the partner has to give (and sees) the updated mitigation:
//   new risk (added in this report) → always
//   happened                        → always
//   changed                         → only when the updated likelihood × impact is High / Very high
//   unchanged / not answered        → never
// Text already stored for a risk where this is false is kept in the database, but neither shown nor counted.
// Final reports have their own occurred Yes/No rule and do not use this.
const HIGH_LEVELS: RiskLevelKey[] = ["high", "veryHigh"];

export function mitigationRequired(
  status: "unchanged" | "changed" | "happened" | null,
  updatedLikelihood: number | null,
  updatedImpact: number | null,
  isNew: boolean,
): boolean {
  if (isNew) return true;
  if (status === "happened") return true;
  if (status === "changed") {
    const level = computeRiskLevelKey(updatedLikelihood, updatedImpact);
    return level != null && HIGH_LEVELS.includes(level);
  }
  return false;
}

/** SQL twin of the "changed" branch of mitigationRequired, generated from the same matrix so they cannot drift. */
export function changedHighLevelSql(likelihoodCol = "updated_likelihood", impactCol = "updated_impact"): string {
  const pairs: string[] = [];
  RISK_MATRIX.forEach((row, l) => row.forEach((key, i) => {
    if (HIGH_LEVELS.includes(key)) pairs.push(`(${l + 1},${i + 1})`);
  }));
  return `(${likelihoodCol}, ${impactCol}) IN (${pairs.join(",")})`;
}
