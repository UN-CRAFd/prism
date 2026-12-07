import { LABEL_VARIANT_GROUPS, pickGroups, type ReportVariant } from "@/lib/report-variant";
import { readVariantSetting, writeVariantSetting } from "@/lib/variant-settings";

// ─────────────────────────────────────────────────────────────────────────────
// Persisted UI-label overrides. Stored as one JSON blob in app_settings under
// `label_overrides` (a partial, same-shaped subtree of labels.json holding only
// the leaves an admin changed). Read during the root layout render and merged
// over the compiled-in defaults (see lib/labels.ts). No migration needed — the
// app_settings key/value table already exists.
//
// Final reports and project updates have their own copy of the report-form
// label groups (`label_overrides:final`, `label_overrides:update`; see
// lib/report-variant.ts). Those copies hold only LABEL_VARIANT_GROUPS.
// ─────────────────────────────────────────────────────────────────────────────

const LABEL_OVERRIDES_KEY = "label_overrides";

/** The stored label overrides for a variant, or `{}` if none/unreadable. Never
 *  throws — a DB hiccup must not break page rendering, only fall back to
 *  default labels. */
export async function getLabelOverrides(variant: ReportVariant = "annual"): Promise<Record<string, unknown>> {
  const stored = await readVariantSetting(LABEL_OVERRIDES_KEY, variant, (annual) => pickGroups(annual, LABEL_VARIANT_GROUPS));
  return variant === "annual" ? stored : pickGroups(stored, LABEL_VARIANT_GROUPS);
}

/** Persist the full overrides object for a variant (replaces any previous
 *  value). A final / update copy keeps only the report-form groups. */
export async function setLabelOverrides(overrides: Record<string, unknown>, variant: ReportVariant = "annual"): Promise<void> {
  await writeVariantSetting(
    LABEL_OVERRIDES_KEY,
    variant,
    variant === "annual" ? overrides : pickGroups(overrides, LABEL_VARIANT_GROUPS)
  );
}
