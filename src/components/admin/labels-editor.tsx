"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2, Search, RotateCcw, CheckCircle2, AlertCircle, ChevronRight, Type,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  baseLabels, flattenLabelLeaves, registerLabelVariantOverrides, setNested, type LabelLeaf,
} from "@/lib/labels";
import { LABEL_VARIANT_GROUPS, SETTINGS_TABS, labelAppliesToVariant, labelAudience, type ReportVariant, type SettingsTab } from "@/lib/report-variant";
import { mergeLeaves, patchLeaves, type SettingsScope } from "@/components/admin/settings-scope";
import { unsavedText, type PendingController } from "@/components/admin/pending-edits";

// All editable label leaves (dot paths), computed once from the compiled-in
// defaults. Overrides only ever change these same leaves.
const ALL_LEAVES: LabelLeaf[] = flattenLabelLeaves(baseLabels);
const LEAF_BY_PATH = new Map(ALL_LEAVES.map((l) => [l.path, l]));
const groupOf = (l: LabelLeaf) => l.path.split(".")[0];

// Report forms keep their own copy of the report-form groups per report type; every
// other group (platform) always comes from the main (annual) set. The two scopes are
// edited in separate editors on the Settings page.
// A third scope, "prodoc", edits the labels the project document reads (also the main set).
const PLATFORM_LEAVES = ALL_LEAVES.filter((l) => labelAudience(l.path) === "platform");
const PLATFORM_GROUPS = Array.from(new Set(PLATFORM_LEAVES.map(groupOf)));
// Leaves one Settings tab lists (report tab or project document tab).
const leavesForTab = (tab: SettingsTab) => ALL_LEAVES.filter((l) => labelAudience(l.path) !== "platform" && labelAppliesToVariant(l.path, tab));
const storeVariantOf = (tab: SettingsTab): ReportVariant => (tab === "prodoc" ? "annual" : tab);

function baseValues(leaves: LabelLeaf[]): Record<string, string> {
  return Object.fromEntries(leaves.map((l) => [l.path, l.base]));
}

// Split an edited multi-line value back into a clean string array (drops blank
// lines) for array-typed labels such as status option lists.
function toArray(value: string): string[] {
  return value.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
}

// The parent remounts the editor (key={variant}) when the variant changes, so
// `variant` is fixed for the lifetime of an instance. scope "platform" edits the
// groups outside the report form and the project document (always the main set); scope
// "report" edits the report-form groups of `variant`; scope "prodoc" edits what the
// project document reads (the main set too: it saves exactly where the annual report does).
export function LabelsEditor({
  variant = "annual",
  scope,
  initialSearch = "",
  onOpenVariant,
  controller,
  seed,
}: {
  variant?: ReportVariant;
  scope: SettingsScope;
  /** Search text to start with — carried over when switching report type from a match below. */
  initialSearch?: string;
  /** Report scope: switch the page to another report type, keeping the search. */
  onOpenVariant?: (tab: SettingsTab, search: string) => void;
  /** Settings tabs: shared pending-edits controller. All tabs stay mounted; "Save & apply" saves every tab's edits. */
  controller?: PendingController;
  /** Search text pushed from "Also found in" in another tab (`n` changes on every click). */
  seed?: { tab: SettingsTab; text: string; n: number };
}) {
  const platform = scope === "platform";
  const tab: SettingsTab = scope === "prodoc" ? "prodoc" : variant;
  const storeVariant: ReportVariant = platform ? "annual" : storeVariantOf(tab);
  // Keys that don't apply to this tab (other report types, or the project document / report
  // forms only) are left out everywhere: list, search, group counts, "modified" count.
  const LEAVES = useMemo(() => (platform ? PLATFORM_LEAVES : leavesForTab(tab)), [platform, tab]);
  const GROUPS = useMemo(
    () => (platform ? PLATFORM_GROUPS : Array.from(new Set(LEAVES.map(groupOf)))),
    [platform, LEAVES]
  );
  const ownedPaths = useMemo(() => new Set(LEAVES.map((l) => l.path)), [LEAVES]);
  const [values, setValues] = useState<Record<string, string>>(() => baseValues(LEAVES));
  // The values as last loaded / saved: what "unsaved" is measured against.
  const [savedValues, setSavedValues] = useState<Record<string, string>>(() => baseValues(LEAVES));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [search, setSearch] = useState(initialSearch);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

  // Load stored overrides and overlay them onto the defaults.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/admin/settings/labels?variant=${storeVariant}`);
        if (!res.ok) throw new Error("Failed to load labels");
        const data = await res.json();
        if (cancelled) return;
        const next = baseValues(LEAVES);
        for (const leaf of flattenLabelLeaves(data.overrides ?? {})) {
          if (leaf.path in next) next[leaf.path] = leaf.base;
        }
        setValues(next);
        setSavedValues(next);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load labels");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [LEAVES, storeVariant]);

  const q = search.trim().toLowerCase();

  // Each report type stores its own wording, so text seen on a final report or
  // update may not exist in this one. While searching, the other report types
  // are checked too (their stored overrides only — defaults are shared) and
  // listed with a link that opens them with the same search.
  const crossVariant = !platform && !!onOpenVariant;
  const [otherOverrides, setOtherOverrides] = useState<Partial<Record<SettingsTab, Record<string, string>>> | null>(null);
  const wantOthers = crossVariant && q !== "" && otherOverrides === null;
  useEffect(() => {
    if (!wantOthers) return;
    let cancelled = false;
    Promise.all(
      SETTINGS_TABS.filter((v) => v.value !== tab).map(async (v) => {
        const res = await fetch(`/api/admin/settings/labels?variant=${storeVariantOf(v.value)}`);
        if (!res.ok) return [v.value, {}] as const;
        const data = await res.json();
        const flat: Record<string, string> = {};
        for (const leaf of flattenLabelLeaves(data.overrides ?? {})) flat[leaf.path] = leaf.base;
        return [v.value, flat] as const;
      })
    )
      .then((entries) => { if (!cancelled) setOtherOverrides(Object.fromEntries(entries)); })
      .catch(() => { if (!cancelled) setOtherOverrides({}); });
    return () => { cancelled = true; };
  }, [wantOthers, tab]);
  const otherMatches = useMemo(() => {
    if (!crossVariant || !q || !otherOverrides) return [];
    return SETTINGS_TABS.filter((v) => v.value !== tab)
      .map((v) => {
        const flat = otherOverrides[v.value] ?? {};
        // Each other tab searches its OWN applicable keys and its own stored values. A key this tab
        // doesn't list (e.g. tabInstructions.riskFinal while on Project update) is matched like it
        // would be there: by key, default text or stored text. A key this tab lists too is only
        // counted when the other tab's stored text differs (the default text is already shown here).
        const count = leavesForTab(v.value).filter((l) => {
          const own = (flat[l.path] ?? "").toLowerCase();
          if (own.includes(q)) return true;
          if (ownedPaths.has(l.path)) return false;
          return l.path.toLowerCase().includes(q) || (flat[l.path] ?? l.base).toLowerCase().includes(q);
        }).length;
        return { ...v, count };
      })
      .filter((v) => v.count > 0);
  }, [crossVariant, q, otherOverrides, tab, ownedPaths]);
  const modifiedCount = useMemo(
    () => LEAVES.reduce((n, l) => (values[l.path] !== l.base ? n + 1 : n), 0),
    [values, LEAVES]
  );

  // Which labels match the search is worked out when the SEARCH TEXT changes (or the stored
  // values finish loading), not on every edit: a label you are editing stays on screen even
  // if its new text no longer matches. Typing a new search recomputes from the current values.
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const matchedPaths = useMemo(() => {
    const current = valuesRef.current;
    const matched = new Set<string>();
    for (const l of LEAVES) {
      if (
        !q ||
        l.path.toLowerCase().includes(q) ||
        l.base.toLowerCase().includes(q) ||
        (current[l.path] ?? "").toLowerCase().includes(q)
      ) matched.add(l.path);
    }
    return matched;
  }, [q, loading, LEAVES]);

  // Leaves grouped by top-level section, filtered by the search query.
  const grouped = useMemo(
    () =>
      GROUPS.map((group) => ({
        group,
        leaves: LEAVES.filter((l) => l.path.split(".")[0] === group && matchedPaths.has(l.path)),
      })).filter((g) => g.leaves.length > 0),
    [matchedPaths, LEAVES, GROUPS]
  );

  const isOpen = (group: string) => !!q || openGroups.has(group);
  const toggle = (group: string) =>
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group); else next.add(group);
      return next;
    });

  const setValue = (path: string, value: string) => {
    setValues((prev) => ({ ...prev, [path]: value }));
    setSuccess(false);
  };
  const resetOne = (path: string) => {
    const leaf = LEAF_BY_PATH.get(path);
    if (leaf) setValue(path, leaf.base);
  };

  // `mine` = this editor's own overrides (the labels it lists only). The platform, report
  // (annual) and project document editors share one stored object, and the PUT replaces all
  // of it, so the current stored value is read again here and only the labels this editor
  // lists are replaced; every other stored label (hidden ones too) is kept as is.
  async function save(mine: Record<string, unknown>) {
    setSaving(true); setError(null); setSuccess(false);
    try {
      const cur = await fetch(`/api/admin/settings/labels?variant=${storeVariant}`);
      if (!cur.ok) { setError("Could not read the stored labels; nothing was saved."); return; }
      const stored = ((await cur.json()).overrides ?? {}) as Record<string, unknown>;
      const overrides = mergeLeaves(stored, mine, (path) => ownedPaths.has(path));
      const res = await fetch("/api/admin/settings/labels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides, variant: storeVariant }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data?.error ?? "Failed to save labels"); return; }
      setSuccess(true);
      if (storeVariant === "annual") {
        // Reload so the new main labels are re-injected and applied app-wide.
        setTimeout(() => window.location.reload(), 600);
      } else {
        // A variant copy only affects that report type's form: register it on
        // the client (never touch the main set) and stay on this variant.
        registerLabelVariantOverrides(storeVariant, overrides);
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const handleSave = () => {
    const overrides: Record<string, unknown> = {};
    for (const leaf of LEAVES) {
      const val = values[leaf.path];
      if (val === leaf.base) continue;
      setNested(overrides, leaf.path, leaf.kind === "array" ? toArray(val) : val);
    }
    save(overrides);
  };

  const handleResetAll = () => {
    setValues(baseValues(LEAVES));
    // Platform editor: saved at once, as before. Settings tabs: only this tab goes back to the defaults,
    // as an unsaved change that "Save & apply" saves together with the other tabs' edits.
    if (controller) { setSuccess(false); return; }
    save({});
  };

  // ── Pending edits across the Settings tabs ──
  const unsavedPaths = useMemo(
    () => LEAVES.filter((l) => values[l.path] !== savedValues[l.path]).map((l) => l.path),
    [LEAVES, values, savedValues]
  );
  const latest = useRef({ values, savedValues, unsavedPaths });
  latest.current = { values, savedValues, unsavedPaths };
  useEffect(() => { controller?.report(tab, unsavedPaths.length); }, [controller, tab, unsavedPaths.length]);
  useEffect(() => {
    if (!controller) return;
    return controller.register(tab, {
      count: () => latest.current.unsavedPaths.length,
      collect: () => {
        // Only the labels edited in this tab are written (back to the default = override removed).
        const changes: Record<string, unknown> = {};
        for (const path of latest.current.unsavedPaths) {
          const leaf = LEAF_BY_PATH.get(path);
          if (!leaf) continue;
          const val = latest.current.values[path];
          changes[path] = val === leaf.base ? undefined : leaf.kind === "array" ? toArray(val) : val;
        }
        return { parts: [{ store: storeVariant, apply: (stored) => patchLeaves(stored, changes) }] };
      },
      markSaved: () => setSavedValues(latest.current.values),
    });
  }, [controller, tab, storeVariant]);
  useEffect(() => {
    if (controller && seed && seed.tab === tab) setSearch(seed.text);
  }, [seed?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveAllTabs() {
    if (!controller) return;
    setSaving(true); setError(null); setSuccess(false);
    try {
      const err = await controller.saveAll();
      if (err) setError(err); else setSuccess(true);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 justify-center text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading labels…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search labels by text or key."
            className="pl-9"
          />
        </div>
        <span className="text-xs text-muted-foreground">
          {modifiedCount > 0 ? `${modifiedCount} modified` : "No changes"}
        </span>
        <Button variant="outline" size="sm" onClick={handleResetAll} disabled={saving || modifiedCount === 0}>
          <RotateCcw className="size-4 mr-1.5" /> Reset all
        </Button>
        {controller && controller.total > 0 && (
          <span className="text-xs font-medium text-crafd-yellow-900">
            {unsavedText(controller.total, controller.tabsWithChanges)}
          </span>
        )}
        <Button size="sm" onClick={controller ? saveAllTabs : handleSave} disabled={saving || (!!controller && controller.total === 0)}>
          {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
          Save &amp; apply
        </Button>
      </div>

      {otherMatches.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Also found in:{" "}
          {otherMatches.map((v, i) => (
            <span key={v.value}>
              {i > 0 && " · "}
              <button
                type="button"
                onClick={() => onOpenVariant?.(v.value, search)}
                className="font-medium text-foreground underline underline-offset-2 hover:text-crafd-yellow-900"
              >
                {v.label} ({v.count})
              </button>
            </span>
          ))}
        </p>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertCircle className="size-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
          <CheckCircle2 className="size-4 mt-0.5 shrink-0" />
          <span>{storeVariant === "annual" ? "Labels saved. Reloading to apply…" : "Labels saved."}</span>
        </div>
      )}

      {grouped.length === 0 ? (
        <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
          No labels match “{search}”.
        </div>
      ) : (
        <div className="space-y-2">
          {grouped.map(({ group, leaves }) => {
            const groupModified = leaves.filter((l) => values[l.path] !== l.base).length;
            const open = isOpen(group);
            return (
              <div key={group} className="rounded-lg border overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggle(group)}
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-muted/40 transition-colors"
                >
                  <ChevronRight className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-90")} />
                  <span className="font-medium text-sm">{group}</span>
                  <span className="text-xs text-muted-foreground">({leaves.length})</span>
                  {groupModified > 0 && (
                    <span className="ml-auto text-xs rounded-full bg-crafd-yellow-100 text-crafd-grey-800 px-2 py-0.5">
                      {groupModified} modified
                    </span>
                  )}
                </button>

                {open && (
                  <div className="divide-y border-t">
                    {leaves.map((leaf) => {
                      const val = values[leaf.path] ?? "";
                      const modified = val !== leaf.base;
                      return (
                        <div key={leaf.path} className={cn("px-4 py-3", modified && "bg-crafd-yellow-100")}>
                          <div className="flex items-center gap-2 mb-1.5">
                            <code className="text-xs text-muted-foreground break-all">{leaf.path}</code>
                            {leaf.kind === "array" && (
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground/80">
                                <Type className="size-3" /> list (one per line)
                              </span>
                            )}
                            {modified && (
                              <button
                                type="button"
                                onClick={() => resetOne(leaf.path)}
                                className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                              >
                                <RotateCcw className="size-3" /> Reset
                              </button>
                            )}
                          </div>
                          {leaf.kind === "array" || val.length > 60 || val.includes("\n") ? (
                            <Textarea
                              value={val}
                              onChange={(e) => setValue(leaf.path, e.target.value)}
                              className="text-sm min-h-[64px] resize-y"
                            />
                          ) : (
                            <Input
                              value={val}
                              onChange={(e) => setValue(leaf.path, e.target.value)}
                              className="text-sm"
                            />
                          )}
                          {labelAudience(leaf.path) === "both" && (tab === "annual" || tab === "prodoc") && (
                            <p className="mt-1 text-xs text-muted-foreground italic">
                              {tab !== "prodoc"
                                ? "Also used in the project document."
                                : (LABEL_VARIANT_GROUPS as readonly string[]).includes(leaf.path.split(".")[0])
                                  ? "Also used in the annual report."
                                  : "Also used in the reports."}
                            </p>
                          )}
                          {leaf.path.startsWith("tabInstructions.") && (
                            <p className="mt-1 text-xs text-muted-foreground">Use **bold** and [link text](https://…) for formatting.</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
