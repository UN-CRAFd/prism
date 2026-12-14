"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RotateCcw, ChevronRight, Type } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import labels, { baseLabels, flattenLabelLeaves, registerLabelVariantOverrides, type LabelLeaf } from "@/lib/labels";
import {
  SETTINGS_FILTERS, alsoChanges, copyTargets, entriesFor, filterLabel, groupTitle,
  type SettingEntry, type SettingsFilter, type StorageCopy,
} from "@/lib/settings-scope";
import { patchLeaves } from "@/components/admin/settings-scope";
import { AlsoChanges } from "@/components/admin/also-changes";
import type { BlockContext } from "@/components/admin/settings-block";
import { LockedRegion } from "@/components/admin/settings-lock";

// The editable label leaves, computed once from the compiled-in defaults.
const LEAF_BY_PATH = new Map(flattenLabelLeaves(baseLabels).map((l) => [l.path, l]));

// Split an edited multi-line value back into a clean string array (drops blank
// lines) for array-typed labels such as status option lists.
function toArray(value: string): string[] {
  return value.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
}

const API = "/api/admin/settings/labels";

async function fetchStore(store: StorageCopy): Promise<Record<string, unknown>> {
  const res = await fetch(`${API}?variant=${store}`);
  if (!res.ok) throw new Error(labels.adminUiSettings.labelsLoadFailed);
  return ((await res.json()).overrides ?? {}) as Record<string, unknown>;
}

// Headless editor for the labels of ONE block of ONE filter (the Wording block, or the fixed scales in the
// Dropdowns block). It lists `entries`, each tied to the stored copy that owns it, reports its unsaved state
// to the block, and saves through the block's single Save button. Only the labels edited here are written
// (back to the default = override removed), each to its own copy, so shared copies are never overwritten.
export function LabelsEditor({
  filter, entries, ctx, editorId, crossFilter = false,
}: {
  filter: SettingsFilter;
  entries: SettingEntry[];
  ctx: BlockContext;
  editorId: string;
  /** Wording block: while searching, list the other filters that have a match ("Also found in"). */
  crossFilter?: boolean;
}) {
  const { search, report, register, goToFilter } = ctx;
  const leaves: (LabelLeaf & { entry: SettingEntry })[] = useMemo(
    () => entries.flatMap((e) => { const l = LEAF_BY_PATH.get(e.key); return l ? [{ ...l, entry: e }] : []; }),
    [entries]
  );
  const entryByPath = useMemo(() => new Map(entries.map((e) => [e.key, e])), [entries]);
  const groups = useMemo(() => Array.from(new Set(entries.map((e) => e.group))), [entries]);

  const base = useMemo(() => Object.fromEntries(leaves.map((l) => [l.path, l.base])), [leaves]);
  const [values, setValues] = useState<Record<string, string>>(base);
  // The values as last loaded / saved: what "unsaved" is measured against.
  const [savedValues, setSavedValues] = useState<Record<string, string>>(base);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

  // Load every stored copy this editor lists and overlay it onto the defaults.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stores = Array.from(new Set(entries.map((e) => e.storage)));
        const stored: Partial<Record<StorageCopy, Record<string, string>>> = {};
        for (const st of stores) {
          const flat: Record<string, string> = {};
          for (const leaf of flattenLabelLeaves(await fetchStore(st))) flat[leaf.path] = leaf.base;
          stored[st] = flat;
        }
        if (cancelled) return;
        const next = { ...base };
        for (const l of leaves) {
          const own = stored[l.entry.storage]?.[l.path];
          if (own !== undefined) next[l.path] = own;
        }
        setValues(next);
        setSavedValues(next);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : labels.adminUiSettings.labelsLoadFailed);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [entries, leaves, base]);

  const q = search.trim().toLowerCase();
  const unsavedPaths = useMemo(() => leaves.filter((l) => values[l.path] !== savedValues[l.path]).map((l) => l.path), [leaves, values, savedValues]);
  const modifiedCount = useMemo(() => leaves.reduce((n, l) => (values[l.path] !== l.base ? n + 1 : n), 0), [leaves, values]);

  // "Also apply to": per edited label, the other report copies to copy the new text into on save.
  const [applyTo, setApplyTo] = useState<Record<string, StorageCopy[]>>({});
  const toggleApply = (path: string, copy: StorageCopy, on: boolean) =>
    setApplyTo((prev) => {
      const cur = prev[path] ?? [];
      return { ...prev, [path]: on ? [...cur.filter((c) => c !== copy), copy] : cur.filter((c) => c !== copy) };
    });
  const unsavedSet = useMemo(() => new Set(unsavedPaths), [unsavedPaths]);

  const latest = useRef({ values, unsavedPaths, applyTo });
  latest.current = { values, unsavedPaths, applyTo };
  useEffect(() => { report(editorId, unsavedPaths.length, modifiedCount); }, [report, editorId, unsavedPaths.length, modifiedCount]);

  useEffect(() => {
    return register(editorId, {
      save: async () => {
        const changesByStore = new Map<StorageCopy, Record<string, unknown>>();
        for (const path of latest.current.unsavedPaths) {
          const leaf = LEAF_BY_PATH.get(path);
          const entry = entryByPath.get(path);
          if (!leaf || !entry) continue;
          const val = latest.current.values[path];
          const changes = changesByStore.get(entry.storage) ?? {};
          changes[path] = val === leaf.base ? undefined : leaf.kind === "array" ? toArray(val) : val;
          changesByStore.set(entry.storage, changes);
        }
        // Copy each edited text ONCE into the ticked report copies (this key only). A direct edit of the
        // same key in that copy, made in this same save, wins over the copied value.
        for (const path of latest.current.unsavedPaths) {
          const leaf = LEAF_BY_PATH.get(path);
          const entry = entryByPath.get(path);
          if (!leaf || !entry) continue;
          const val = latest.current.values[path];
          for (const target of copyTargets(entry)) {
            if (!(latest.current.applyTo[path] ?? []).includes(target.storage)) continue;
            const changes = changesByStore.get(target.storage) ?? {};
            if (path in changes) continue;
            changes[path] = val === leaf.base ? undefined : leaf.kind === "array" ? toArray(val) : val;
            changesByStore.set(target.storage, changes);
          }
        }
        if (changesByStore.size === 0) return {};
        try {
          // Read every store first, so a failed read saves nothing.
          const next: [StorageCopy, Record<string, unknown>][] = [];
          for (const [store, changes] of changesByStore) next.push([store, patchLeaves(await fetchStore(store), changes)]);
          for (const [store, overrides] of next) {
            const res = await fetch(API, {
              method: "PUT", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ overrides, variant: store }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) return { error: (data as { error?: string })?.error ?? labels.adminUiSettings.labelsSaveFailed };
          }
          setSavedValues(latest.current.values);
          setApplyTo({});
          const reload = next.some(([store]) => store === "annual");
          // A report type's own copy only affects that report type's form: register it on the client.
          if (!reload) for (const [store, overrides] of next) registerLabelVariantOverrides(store, overrides);
          return { reload };
        } catch {
          return { error: labels.adminUiSettings.labelsReadFailed };
        }
      },
    });
  }, [register, editorId, base, entryByPath]);

  const setValue = (path: string, value: string) => setValues((prev) => ({ ...prev, [path]: value }));
  const resetOne = (path: string) => { const l = LEAF_BY_PATH.get(path); if (l) setValue(path, l.base); };

  // ── "Also found in": the other filters' own entries and stored values ──
  const [otherStored, setOtherStored] = useState<Partial<Record<StorageCopy, Record<string, string>>> | null>(null);
  const wantOthers = crossFilter && q !== "" && otherStored === null;
  useEffect(() => {
    if (!wantOthers) return;
    let cancelled = false;
    (async () => {
      const out: Partial<Record<StorageCopy, Record<string, string>>> = {};
      for (const st of ["annual", "final", "update"] as const) {
        try {
          const flat: Record<string, string> = {};
          for (const leaf of flattenLabelLeaves(await fetchStore(st))) flat[leaf.path] = leaf.base;
          out[st] = flat;
        } catch { out[st] = {}; }
      }
      if (!cancelled) setOtherStored(out);
    })();
    return () => { cancelled = true; };
  }, [wantOthers]);
  const otherMatches = useMemo(() => {
    if (!crossFilter || !q || !otherStored) return [];
    return SETTINGS_FILTERS.filter((f) => f.value !== filter)
      .map((f) => {
        const count = entriesFor(f.value, { kind: "label", block: "wording" }).filter((e) => {
          if (entryByPath.get(e.key)?.storage === e.storage) return false; // the same stored value is listed here already
          const leaf = LEAF_BY_PATH.get(e.key);
          if (!leaf) return false;
          const own = otherStored[e.storage]?.[e.key];
          if ((own ?? "").toLowerCase().includes(q)) return true;
          // This filter has its own copy of the key: only a stored text that differs can add a match.
          if (entryByPath.has(e.key)) return false;
          return e.key.toLowerCase().includes(q) || (own ?? leaf.base).toLowerCase().includes(q);
        }).length;
        return { ...f, count };
      })
      .filter((f) => f.count > 0);
  }, [crossFilter, q, otherStored, filter, entryByPath]);

  // Which labels match the search is worked out when the SEARCH TEXT changes (or the stored values finish
  // loading), not on every edit: a label you are editing stays on screen even if its new text no longer matches.
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const matchedPaths = useMemo(() => {
    const current = valuesRef.current;
    const matched = new Set<string>();
    for (const l of leaves) {
      if (!q || l.path.toLowerCase().includes(q) || l.base.toLowerCase().includes(q) || (current[l.path] ?? "").toLowerCase().includes(q)) matched.add(l.path);
    }
    return matched;
  }, [q, loading, leaves]);

  const grouped = useMemo(
    () => groups.map((group) => ({ group, leaves: leaves.filter((l) => l.entry.group === group && matchedPaths.has(l.path)) }))
      .filter((g) => g.leaves.length > 0),
    [groups, leaves, matchedPaths]
  );

  const isOpen = (group: string) => !!q || openGroups.has(group);
  const toggle = (group: string) =>
    setOpenGroups((prev) => { const n = new Set(prev); if (n.has(group)) n.delete(group); else n.add(group); return n; });

  const badge = (e: SettingEntry) => <AlsoChanges filters={alsoChanges(e, filter)} />;

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 justify-center text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> {labels.common.loading}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {otherMatches.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {labels.adminUiSettings.alsoFoundIn}{" "}
          {otherMatches.map((f, i) => (
            <span key={f.value}>
              {i > 0 && " · "}
              <button
                type="button"
                onClick={() => goToFilter(f.value, ctx.search)}
                className="font-medium text-foreground underline underline-offset-2 hover:text-crafd-yellow-900"
              >
                {f.label} ({f.count})
              </button>
            </span>
          ))}
        </p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}

      {grouped.length === 0 ? (
        <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
          {labels.adminUiSettings.noLabelsMatch.replace("{search}", search)}
        </div>
      ) : (
        <div className="space-y-2">
          {grouped.map(({ group, leaves: gl }) => {
            const groupModified = gl.filter((l) => values[l.path] !== l.base).length;
            const open = isOpen(group);
            const headerBadge = badge(gl[0].entry);
            return (
              <div key={group} className="rounded-lg border overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggle(group)}
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-muted/40 transition-colors"
                >
                  <ChevronRight className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-90")} />
                  <span className="font-medium text-sm">{groupTitle(group)}</span>
                  <span className="text-xs text-muted-foreground">({gl.length})</span>
                  {group.startsWith("scale.") && headerBadge}
                  {groupModified > 0 && (
                    <span className="ml-auto text-xs rounded-full bg-crafd-yellow-100 text-crafd-grey-800 px-2 py-0.5">
                      {labels.adminUiSettings.nModified.replace("{count}", String(groupModified))}
                    </span>
                  )}
                </button>

                {open && (
                  <LockedRegion>
                  <div className="divide-y border-t">
                    {gl.map((leaf) => {
                      const val = values[leaf.path] ?? "";
                      const shown = savedValues[leaf.path] ?? leaf.base;
                      const modified = val !== leaf.base;
                      return (
                        <div key={leaf.path} className={cn("px-4 py-3", modified && "bg-crafd-yellow-100")}>
                          <div className="flex items-center gap-2 mb-1.5">
                            <code className="text-xs text-muted-foreground break-all">{leaf.path}</code>
                            {leaf.kind === "array" && (
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground/80">
                                <Type className="size-3" /> {labels.adminUiSettings.listOnePerLine}
                              </span>
                            )}
                            {modified && (
                              <button
                                type="button"
                                onClick={() => resetOne(leaf.path)}
                                className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                              >
                                <RotateCcw className="size-3" /> {labels.adminUiSettings.reset}
                              </button>
                            )}
                          </div>
                          {leaf.kind === "array" || shown.length > 60 || shown.includes("\n") ? (
                            <Textarea value={val} onChange={(e) => setValue(leaf.path, e.target.value)} className="text-sm min-h-[64px] resize-y" />
                          ) : (
                            <Input value={val} onChange={(e) => setValue(leaf.path, e.target.value)} className="text-sm" />
                          )}
                          {!group.startsWith("scale.") && alsoChanges(leaf.entry, filter).length > 0 && <p className="mt-1">{badge(leaf.entry)}</p>}
                          {!group.startsWith("scale.") && unsavedSet.has(leaf.path) && copyTargets(leaf.entry).length > 0 && (
                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                              <span className="text-muted-foreground">{labels.adminUiSettings.alsoApplyTo}</span>
                              {copyTargets(leaf.entry).map((t) => (
                                <label key={t.storage} className="inline-flex items-center gap-1.5">
                                  <input
                                    type="checkbox"
                                    className="accent-crafd-yellow size-4"
                                    checked={(applyTo[leaf.path] ?? []).includes(t.storage)}
                                    onChange={(e) => toggleApply(leaf.path, t.storage, e.target.checked)}
                                  />
                                  {filterLabel(t.storage)}
                                  <AlsoChanges filters={alsoChanges(t, t.filters[0])} />
                                </label>
                              ))}
                            </div>
                          )}
                          {leaf.path.startsWith("tabInstructions.") && (
                            <p className="mt-1 text-xs text-muted-foreground">{labels.adminUiSettings.formattingHint}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  </LockedRegion>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
