import { MAX_WORD_LIMIT, defaultWordLimit, isVariantWordLimitKey } from "@/lib/limits";
import { type ReportVariant } from "@/lib/report-variant";
import { readVariantSetting, writeVariantSetting } from "@/lib/variant-settings";

// Server side of the word limits: admin overrides live in app_settings under the key
// "word_limits" as { limitKey: number }. (The old "char_limits" key is ignored.)
//
// Final reports and project updates keep their own copy of the report-form limits
// ("word_limits:final" / "word_limits:update"; see lib/report-variant.ts). ProDoc
// and narrative-question limits always come from the main ("annual") copy.

const WORD_LIMITS_KEY = "word_limits";

function validLimit(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_WORD_LIMIT ? v : null;
}

function cleanStored(raw: Record<string, unknown>, keep: (key: string) => boolean): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const n = validLimit(v);
    if (n !== null && defaultWordLimit(k) !== null && keep(k)) out[k] = n;
  }
  return out;
}

const onlyVariantKeys = (raw: Record<string, unknown>) => cleanStored(raw, isVariantWordLimitKey);

/** The overrides that apply to a variant (keys whose value differs from the
 *  default): the main copy's ProDoc / narrative limits plus the variant's own
 *  report-form limits. For "annual" this is simply the main copy. Never throws. */
export async function getWordLimitOverrides(variant: ReportVariant = "annual"): Promise<Record<string, number>> {
  const main = cleanStored(await readVariantSetting(WORD_LIMITS_KEY, "annual", (a) => a), () => true);
  if (variant === "annual") return main;
  const own = onlyVariantKeys(await readVariantSetting(WORD_LIMITS_KEY, variant, onlyVariantKeys));
  const shared = Object.fromEntries(Object.entries(main).filter(([k]) => !isVariantWordLimitKey(k)));
  return { ...shared, ...own };
}

export interface WordLimits {
  /** Effective limit (override, else default) for a registered key. */
  limit: (key: string) => number;
  overrides: Record<string, number>;
}

export async function getWordLimits(variant: ReportVariant = "annual"): Promise<WordLimits> {
  const overrides = await getWordLimitOverrides(variant);
  return {
    overrides,
    limit: (key) => overrides[key] ?? defaultWordLimit(key) ?? MAX_WORD_LIMIT,
  };
}

/** Validate and persist the overrides for a variant (replaces that variant's
 *  stored blob). Values equal to the default aren't stored. A final / update copy
 *  only holds report-form limits; any other key is rejected. Returns `{ error }`
 *  on invalid input. */
export async function setWordLimits(input: unknown, variant: ReportVariant = "annual"): Promise<{ error?: string }> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "limits must be an object" };
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    const def = defaultWordLimit(key);
    if (def === null) return { error: `Unknown limit "${key}"` };
    if (variant !== "annual" && !isVariantWordLimitKey(key)) {
      return { error: `"${key}" is shared by every report type; edit it under Annual report` };
    }
    const n = validLimit(val);
    if (n === null) return { error: `"${key}" must be a whole number from 1 to ${MAX_WORD_LIMIT.toLocaleString("en-US")}` };
    if (n !== def) out[key] = n;
  }
  await writeVariantSetting(WORD_LIMITS_KEY, variant, out);
  return {};
}
