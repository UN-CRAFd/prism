import baseJson from "./options.json";
import { LOCKED_STATUS_GROUPS } from "./report-status";
import { OPTION_VARIANT_GROUPS, pickGroups, type ReportVariant } from "./report-variant";

// ─────────────────────────────────────────────────────────────────────────────
// Runtime-editable dropdown option lists ("choice enums").
//
// Same mechanism as lib/labels.ts: every consumer imports accessors from THIS
// module (not options.json), so admin-authored overrides take effect live without
// a redeploy. Overrides are stored in app_settings (see lib/option-settings.ts),
// applied to the SERVER copy during the root layout render, and injected into the
// initial HTML as `window.__OPTION_OVERRIDES__` so the CLIENT copy is patched
// before first paint (server and client render identical markup — no hydration
// mismatch).
//
// Item arrays are merged IN PLACE (length reset + push) so a reference captured at
// module scope (`const items = options.workplanStatus.items`) reflects edits too.
//
// NOTE: API routes do not render the root layout, so any route that validates an
// incoming value against these lists must first load overrides itself — call
// applyOptionOverrides(await getOptionOverrides()) before reading the accessors.
// ─────────────────────────────────────────────────────────────────────────────

export interface OptionItem {
  /** Stored/persisted value. For "flat" groups this equals the label. */
  value: string;
  /** Display text shown in the dropdown. */
  label: string;
  /** Optional helper text (only some groups use it, e.g. workplan status). */
  description?: string;
}

export interface OptionGroup {
  /** Human-friendly name of this dropdown, shown in the admin editor. */
  label: string;
  /** Help text describing where the dropdown appears. */
  description: string;
  /** "flat": value mirrors label (single field). "keyed": stable value + label. */
  kind: "flat" | "keyed";
  /** Whether items carry an editable description field. */
  hasDescription?: boolean;
  items: OptionItem[];
}

export type OptionsRegistry = Record<string, OptionGroup>;

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** Pristine defaults — never mutated. Used by the admin editor. */
export const baseOptions: OptionsRegistry = baseJson as OptionsRegistry;

/** The live, shared registry every consumer reads through the accessors below. */
const options: OptionsRegistry = clone(baseOptions);

/** Deep-merge override `items` arrays onto the live registry, mutating existing
 *  arrays/objects in place so module-scope references stay valid. Only known
 *  groups are patched; unknown keys in overrides are ignored. */
function mergeInPlace(target: Record<string, unknown>, source: unknown): void {
  if (!source || typeof source !== "object" || Array.isArray(source)) return;
  for (const [key, sv] of Object.entries(source as Record<string, unknown>)) {
    const tv = target[key];
    if (Array.isArray(sv)) {
      if (Array.isArray(tv)) {
        tv.length = 0;
        (tv as unknown[]).push(...sv);
      } else {
        target[key] = sv;
      }
    } else if (
      sv && typeof sv === "object" &&
      tv && typeof tv === "object" && !Array.isArray(tv)
    ) {
      mergeInPlace(tv as Record<string, unknown>, sv);
    } else {
      target[key] = sv;
    }
  }
}

/** For the locked status groups (see lib/report-status.ts) the VALUES and their order
 *  always come from the compiled-in defaults; an override may only rename the label
 *  (and description) of an item with the same value. Override items whose value isn't
 *  a default value are ignored — so a stale override with extra/missing statuses in
 *  the database can't break editability rules. */
export function resolveLockedItems(groupKey: string, overrideItems: unknown): OptionItem[] {
  const defaults = baseOptions[groupKey]?.items ?? [];
  const byValue = new Map<string, Record<string, unknown>>();
  if (Array.isArray(overrideItems)) {
    for (const it of overrideItems) {
      if (it && typeof it === "object" && typeof (it as Record<string, unknown>).value === "string") {
        byValue.set((it as { value: string }).value, it as Record<string, unknown>);
      }
    }
  }
  return defaults.map((d) => {
    const o = byValue.get(d.value);
    const label = o && typeof o.label === "string" && o.label.trim() ? o.label.trim() : d.label;
    const description = o && typeof o.description === "string" && o.description.trim()
      ? o.description.trim()
      : d.description;
    return description ? { value: d.value, label, description } : { value: d.value, label };
  });
}

/** Apply admin overrides onto the live options registry (idempotent). Overrides
 *  are a partial `{ groupKey: { items: OptionItem[] } }` map. */
export function applyOptionOverrides(overrides: unknown): void {
  if (overrides && typeof overrides === "object" && !Array.isArray(overrides)) mainOverrides = overrides;
  applyOptionOverridesRaw(overrides);
}

function applyOptionOverridesRaw(overrides: unknown): void {
  if (overrides && typeof overrides === "object" && !Array.isArray(overrides)) {
    // Only patch groups that exist in the base registry.
    const filtered: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(overrides as Record<string, unknown>)) {
      if (!(key in options)) continue;
      if (LOCKED_STATUS_GROUPS.includes(key)) {
        const rawItems = val && typeof val === "object" && !Array.isArray(val)
          ? (val as Record<string, unknown>).items
          : val;
        filtered[key] = { items: resolveLockedItems(key, rawItems) };
      } else {
        filtered[key] = val;
      }
    }
    mergeInPlace(options as unknown as Record<string, unknown>, filtered);
  }
}

// ── Report variants (see lib/report-variant.ts) ─────────────────────────────
// Final reports and project updates have their own copy of the report-form
// dropdown groups. Switching variant resets those groups to the defaults and
// applies the variant's copy; every other group keeps the main overrides.
// Client-only: the server singleton always holds the main set.

let mainOverrides: unknown = {};
const variantOverrides: Partial<Record<ReportVariant, unknown>> = {};
let activeVariant: ReportVariant = "annual";

/** Register a variant's stored overrides (only its report-form groups count). */
export function registerOptionVariantOverrides(variant: ReportVariant, overrides: unknown): void {
  variantOverrides[variant] = overrides;
  if (variant === activeVariant && variant !== "annual") {
    activeVariant = "annual";
    setOptionVariant(variant);
  }
}

/** Point the report-form dropdown groups at a variant's copy. */
export function setOptionVariant(variant: ReportVariant): void {
  if (variant === activeVariant) return;
  activeVariant = variant;
  for (const g of OPTION_VARIANT_GROUPS) {
    const live = options[g];
    const def = baseOptions[g];
    if (live && def) {
      live.items.length = 0;
      live.items.push(...clone(def.items));
    }
  }
  const source = variant === "annual" ? mainOverrides : (variantOverrides[variant] ?? mainOverrides);
  applyOptionOverridesRaw(pickGroups(source, OPTION_VARIANT_GROUPS));
}

/** The items a variant's copy gives a group, without touching the live
 *  singleton — for server code that renders one document's dropdown values
 *  (e.g. a PDF) while other requests may be running. */
export function variantOptionItems(key: string, overrides: unknown): OptionItem[] {
  const raw = pickGroups(overrides, [key])[key];
  const items = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { items?: unknown }).items : raw;
  return Array.isArray(items) && items.length > 0 ? (items as OptionItem[]) : clone(baseOptions[key]?.items ?? []);
}

/** A group's items as a given variant has them, whatever variant is currently
 *  switched in (client: e.g. the admin survey library listing annual and final
 *  questions side by side). Non-variant groups return the live items. */
export function optionItemsFor(variant: ReportVariant, key: string): OptionItem[] {
  if (!(OPTION_VARIANT_GROUPS as readonly string[]).includes(key)) return optionItems(key);
  const source = variant === "annual" ? mainOverrides : (variantOverrides[variant] ?? mainOverrides);
  return variantOptionItems(key, source);
}

// On the client the server injects overrides as a global before the app bundle
// runs, so patch the singleton at module init — before any component renders.
if (typeof window !== "undefined") {
  const w = window as unknown as {
    __OPTION_OVERRIDES__?: unknown;
    __OPTION_VARIANT_OVERRIDES__?: Partial<Record<ReportVariant, unknown>>;
  };
  if (w.__OPTION_OVERRIDES__) applyOptionOverrides(w.__OPTION_OVERRIDES__);
  for (const [v, o] of Object.entries(w.__OPTION_VARIANT_OVERRIDES__ ?? {})) {
    variantOverrides[v as ReportVariant] = o;
  }
}

// ── Accessors (read the live singleton every call) ───────────────────────────

/** Live items for a group, or [] for an unknown key. */
export function optionItems(key: string): OptionItem[] {
  return options[key]?.items ?? [];
}

/** Live list of stored values for a group. */
export function optionValues(key: string): string[] {
  return optionItems(key).map((i) => i.value);
}

/** Display label for a stored value, falling back to the value itself. */
export function optionLabel(key: string, value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return optionItems(key).find((i) => i.value === value)?.label ?? value;
}

/** Optional description for a stored value, or "" if none. */
export function optionDescription(key: string, value: string | null | undefined): string {
  if (!value) return "";
  return optionItems(key).find((i) => i.value === value)?.description ?? "";
}

export default options;
