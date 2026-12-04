import base from "./labels.json";
import { LABEL_VARIANT_GROUPS, pickGroups, type ReportVariant } from "./report-variant";

// ─────────────────────────────────────────────────────────────────────────────
// Runtime-editable UI labels.
//
// Every component/route imports the default export of this module (NOT the raw
// labels.json) so that admin-authored overrides can take effect live, without a
// redeploy. Overrides are stored in app_settings (see lib/label-settings.ts),
// applied to the SERVER copy during the root layout render, and injected into the
// initial HTML as `window.__LABEL_OVERRIDES__` so the CLIENT copy is patched
// before first paint (server and client render identical text — no hydration
// mismatch).
//
// Why in-place mutation: ~35 files read from a single shared object, some at
// module scope (`const g = labels.generalInfo`). We deep-merge override *leaf*
// values into that same object reference, so those captured sub-objects reflect
// the change too — no per-file rewrite to a hook was needed.
// ─────────────────────────────────────────────────────────────────────────────

export type Labels = typeof base;

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** Pristine defaults — never mutated. Used by the admin labels editor to show
 *  the original text and to compute which values are overrides. */
export const baseLabels: Labels = base;

/** The live, shared labels object every consumer imports. */
const labels: Labels = clone(base);

/** Deep-merge `source` into `target`, mutating existing nested objects AND arrays
 *  in place (so both sub-object and array references captured at module scope
 *  elsewhere stay valid and reflect the override). Strings are replaced; unknown
 *  keys are added. */
function mergeInPlace(target: Record<string, unknown>, source: unknown): void {
  if (!source || typeof source !== "object" || Array.isArray(source)) return;
  for (const [key, sv] of Object.entries(source as Record<string, unknown>)) {
    const tv = target[key];
    if (Array.isArray(sv) && Array.isArray(tv)) {
      // Replace contents in place — keeps the array reference stable.
      tv.length = 0;
      (tv as unknown[]).push(...sv);
    } else if (
      sv && typeof sv === "object" && !Array.isArray(sv) &&
      tv && typeof tv === "object" && !Array.isArray(tv)
    ) {
      mergeInPlace(tv as Record<string, unknown>, sv);
    } else {
      target[key] = sv;
    }
  }
}

/** The main ("annual") overrides last applied — the report-form groups fall
 *  back to these when switching back to the annual variant. */
let mainOverrides: unknown = {};

/** Apply admin overrides onto the live labels object (idempotent). These are
 *  the main set: annual reports and everything outside the report form. */
export function applyLabelOverrides(overrides: unknown): void {
  if (overrides && typeof overrides === "object") {
    mainOverrides = overrides;
    mergeInPlace(labels as Record<string, unknown>, overrides);
  }
}

// ── Report variants (see lib/report-variant.ts) ─────────────────────────────
// Final reports and project updates have their own copy of the report-form
// label groups. Switching variant resets those groups to the defaults and
// applies the variant's copy; every other group keeps the main overrides.
// Client-only: the server singleton always holds the main set.

const variantOverrides: Partial<Record<ReportVariant, unknown>> = {};
let activeVariant: ReportVariant = "annual";

/** Register a variant's stored overrides (only its report-form groups count). */
export function registerLabelVariantOverrides(variant: ReportVariant, overrides: unknown): void {
  variantOverrides[variant] = overrides;
  if (variant === activeVariant && variant !== "annual") {
    activeVariant = "annual";
    setLabelVariant(variant);
  }
}

/** Point the report-form label groups at a variant's copy. */
export function setLabelVariant(variant: ReportVariant): void {
  if (variant === activeVariant) return;
  activeVariant = variant;
  const live = labels as unknown as Record<string, Record<string, unknown>>;
  const defaults = baseLabels as unknown as Record<string, Record<string, unknown>>;
  for (const g of LABEL_VARIANT_GROUPS) {
    if (live[g] && defaults[g]) mergeInPlace(live[g], clone(defaults[g]));
  }
  const source = variant === "annual" ? mainOverrides : (variantOverrides[variant] ?? mainOverrides);
  mergeInPlace(labels as Record<string, unknown>, pickGroups(source, LABEL_VARIANT_GROUPS));
}

// On the client the server injects overrides as a global before the app bundle
// runs, so patch the singleton at module init — before any component renders.
if (typeof window !== "undefined") {
  const w = window as unknown as {
    __LABEL_OVERRIDES__?: unknown;
    __LABEL_VARIANT_OVERRIDES__?: Partial<Record<ReportVariant, unknown>>;
  };
  if (w.__LABEL_OVERRIDES__) applyLabelOverrides(w.__LABEL_OVERRIDES__);
  for (const [v, o] of Object.entries(w.__LABEL_VARIANT_OVERRIDES__ ?? {})) {
    variantOverrides[v as ReportVariant] = o;
  }
}

// ── Helpers for the admin labels editor ─────────────────────────────────────

export interface LabelLeaf {
  /** Dot path, e.g. "generalInfo.fields.startDate". */
  path: string;
  /** Base (default) value. Arrays are joined with newlines. */
  base: string;
  kind: "string" | "array";
}

/** Flatten the label tree into editable string / string[] leaves (dot paths).
 *  Non-string, non-string-array values are skipped (none exist today). */
export function flattenLabelLeaves(obj: unknown, prefix = ""): LabelLeaf[] {
  const out: LabelLeaf[] = [];
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      out.push({ path, base: v, kind: "string" });
    } else if (Array.isArray(v) && v.every((x) => typeof x === "string")) {
      out.push({ path, base: (v as string[]).join("\n"), kind: "array" });
    } else if (v && typeof v === "object") {
      out.push(...flattenLabelLeaves(v, path));
    }
  }
  return out;
}

/** Assign `value` at a dot path inside `target`, creating intermediate objects. */
export function setNested(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let node = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!node[key] || typeof node[key] !== "object") node[key] = {};
    node = node[key] as Record<string, unknown>;
  }
  node[parts[parts.length - 1]] = value;
}

export default labels;
