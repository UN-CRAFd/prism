import { applyOptionOverrides } from "@/lib/options";
import { OPTION_VARIANT_GROUPS, pickGroups, type ReportVariant } from "@/lib/report-variant";
import { readVariantSetting, writeVariantSetting } from "@/lib/variant-settings";

// ─────────────────────────────────────────────────────────────────────────────
// Persisted dropdown-option overrides. Stored as one JSON blob in app_settings
// under `option_overrides`: a partial `{ groupKey: { items: OptionItem[] } }` map
// holding only the groups an admin changed. Read during the root layout render
// (and by API routes that validate against these lists) and merged over the
// compiled-in defaults (see lib/options.ts). No migration needed — the
// app_settings key/value table already exists.
//
// Final reports and project updates have their own copy of the report-form
// option groups (`option_overrides:final` / `:update`; see lib/report-variant.ts).
// ─────────────────────────────────────────────────────────────────────────────

const OPTION_OVERRIDES_KEY = "option_overrides";

/** The stored option overrides for a variant, or `{}` if none/unreadable.
 *  Never throws — a DB hiccup must not break page rendering, only fall back to
 *  default options. */
export async function getOptionOverrides(variant: ReportVariant = "annual"): Promise<Record<string, unknown>> {
  const stored = await readVariantSetting(OPTION_OVERRIDES_KEY, variant, (annual) => pickGroups(annual, OPTION_VARIANT_GROUPS));
  return variant === "annual" ? stored : pickGroups(stored, OPTION_VARIANT_GROUPS);
}

/** Load persisted (main) overrides and patch the shared options singleton. Call
 *  this at the top of any API route that validates an incoming value against
 *  these lists — API routes don't render the root layout, so the singleton would
 *  otherwise hold only the compiled-in defaults and reject validly-added
 *  options. Idempotent and safe to call on every request. Never throws. */
export async function loadOptionOverrides(): Promise<void> {
  applyOptionOverrides(await getOptionOverrides());
}

/** Persist the full overrides object for a variant (replaces any previous
 *  value). A final / update copy keeps only the report-form groups. */
export async function setOptionOverrides(overrides: Record<string, unknown>, variant: ReportVariant = "annual"): Promise<void> {
  await writeVariantSetting(
    OPTION_OVERRIDES_KEY,
    variant,
    variant === "annual" ? overrides : pickGroups(overrides, OPTION_VARIANT_GROUPS)
  );
}
