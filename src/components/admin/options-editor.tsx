"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2, ChevronRight, RotateCcw,
  Plus, Trash2, ArrowUp, ArrowDown, Check, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { baseOptions, registerOptionVariantOverrides, resolveLockedItems, type OptionGroup } from "@/lib/options";
import { LOCKED_STATUS_GROUPS } from "@/lib/report-status";
import { alsoChanges, type SettingEntry, type SettingsFilter, type StorageCopy } from "@/lib/settings-scope";
import { AlsoChanges } from "@/components/admin/also-changes";
import type { BlockContext } from "@/components/admin/settings-block";
import type { OrgSuggestion } from "@/lib/org-suggestions";
import { findLikelyMatch, insertAlphabetical } from "@/lib/org-names";
import { SearchableSelect } from "@/components/ui/searchable-select";
import labels from "@/lib/labels";
import { LockedRegion } from "@/components/admin/settings-lock";

// The dropdown that gets the "new suggestions" review box (see lib/org-suggestions.ts).
const ORG_KEY = "implementingOrganizations";

// One editable row. `uid` is a stable client-side id so React keys survive
// reordering/removal (the value itself may change as the admin edits it).
interface Row {
  uid: string;
  value: string;
  label: string;
  description: string;
}

// Monotonic client-side row ids — only ever used as React keys.
let UID_SEQ = 0;
function makeUid(): string {
  return `row-${++UID_SEQ}`;
}

function toRows(_groupKey: string, items: { value: string; label: string; description?: string }[]): Row[] {
  return items.map((it) => ({
    uid: makeUid(),
    value: it.value,
    label: it.label,
    description: it.description ?? "",
  }));
}

function baseRows(groupKey: string): Row[] {
  return toRows(groupKey, baseOptions[groupKey].items);
}

// Normalise rows to comparable items (drop blanks, trim).
function cleanItems(group: OptionGroup, rows: Row[]): { value: string; label: string; description?: string }[] {
  const out: { value: string; label: string; description?: string }[] = [];
  for (const r of rows) {
    const label = r.label.trim();
    // flat groups mirror value from label; keyed groups keep their own value.
    const value = (group.kind === "flat" ? label : r.value.trim());
    if (!value || !label) continue;
    const item: { value: string; label: string; description?: string } = { value, label };
    if (group.hasDescription && r.description.trim()) item.description = r.description.trim();
    out.push(item);
  }
  return out;
}

// Compare a group's edited rows against its compiled-in defaults.
function isModified(groupKey: string, rows: Row[]): boolean {
  const a = cleanItems(baseOptions[groupKey], rows);
  const b = baseOptions[groupKey].items.map((it) => ({
    value: it.value, label: it.label, ...(it.description ? { description: it.description } : {}),
  }));
  return JSON.stringify(a) !== JSON.stringify(b);
}


const API = "/api/admin/settings/options";

async function fetchStore(store: StorageCopy): Promise<Record<string, { items?: unknown }>> {
  const res = await fetch(`${API}?variant=${store}`);
  if (!res.ok) throw new Error(labels.adminUiDropdowns.loadFailed);
  return ((await res.json()).overrides ?? {}) as Record<string, { items?: unknown }>;
}

// Headless editor for the dropdown lists of the Dropdowns block of ONE filter. It lists `entries` (each tied
// to the stored copy that owns it), reports its unsaved state to the block and saves through the block's
// single Save button. Only the lists edited here are written (back to the default = override removed), each
// into its own copy, so the shared option_overrides blobs are never overwritten.
export function OptionsEditor({
  filter, entries, ctx, editorId,
}: {
  filter: SettingsFilter;
  entries: SettingEntry[];
  ctx: BlockContext;
  editorId: string;
}) {
  const { search, report, register } = ctx;
  const GROUP_KEYS = useMemo(() => entries.map((e) => e.key), [entries]);
  const entryByKey = useMemo(() => new Map(entries.map((e) => [e.key, e])), [entries]);
  const [groups, setGroups] = useState<Record<string, Row[]>>(() =>
    Object.fromEntries(GROUP_KEYS.map((k) => [k, baseRows(k)]))
  );
  // The lists as last loaded / saved: what "unsaved" is measured against.
  const [savedGroups, setSavedGroups] = useState<Record<string, Row[]>>(() =>
    Object.fromEntries(GROUP_KEYS.map((k) => [k, baseRows(k)]))
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

  // Load every stored copy this editor lists and overlay it onto the defaults.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stores = Array.from(new Set(entries.map((e) => e.storage)));
        const loaded: Partial<Record<StorageCopy, Record<string, { items?: unknown }>>> = {};
        for (const st of stores) loaded[st] = await fetchStore(st);
        if (cancelled) return;
        const next: Record<string, Row[]> = {};
        for (const e of entries) {
          const key = e.key;
          const ov = loaded[e.storage]?.[key]?.items;
          next[key] = LOCKED_STATUS_GROUPS.includes(key)
            ? toRows(key, resolveLockedItems(key, ov))
            : Array.isArray(ov)
              ? toRows(key, ov as { value: string; label: string; description?: string }[])
              : baseRows(key);
        }
        setGroups(next);
        setSavedGroups(next);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : labels.adminUiDropdowns.loadFailed);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [entries]);

  const q = search.trim().toLowerCase();

  // Which dropdowns match the search is worked out when the SEARCH TEXT changes (or the stored
  // options finish loading), not on every edit: a dropdown whose option you are editing stays on
  // screen even if the new text no longer matches. Typing a new search recomputes from the current values.
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const visibleGroups = useMemo(() => {
    if (!q) return GROUP_KEYS;
    const current = groupsRef.current;
    return GROUP_KEYS.filter((k) => {
      const g = baseOptions[k];
      if (g.label.toLowerCase().includes(q) || k.toLowerCase().includes(q)) return true;
      return (current[k] ?? []).some(
        (r) => r.label.toLowerCase().includes(q) || r.value.toLowerCase().includes(q)
      );
    });
  }, [q, loading, GROUP_KEYS]);

  const isOpen = (key: string) => !!q || openGroups.has(key);
  const toggle = (key: string) =>
    setOpenGroups((prev) => {
      const n = new Set(prev);
      if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });

  const clearFeedback = () => { /* feedback lives in the block */ };

  // ── New organization name suggestions (Implementing organizations only) ──
  const showOrgReview = (GROUP_KEYS as readonly string[]).includes(ORG_KEY);
  const [suggestions, setSuggestions] = useState<OrgSuggestion[]>([]);
  const [suggestionEdits, setSuggestionEdits] = useState<Record<string, string>>({});
  const [suggestionBusy, setSuggestionBusy] = useState<string | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);

  useEffect(() => {
    if (!showOrgReview) return;
    let cancelled = false;
    fetch("/api/admin/org-suggestions")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (!cancelled && data?.suggestions) setSuggestions(data.suggestions); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [showOrgReview]);

  // Arriving from the admin home queue (?open=implementingOrganizations): open and scroll to it.
  useEffect(() => {
    if (loading || !showOrgReview) return;
    if (new URLSearchParams(window.location.search).get("open") !== ORG_KEY) return;
    setOpenGroups((prev) => new Set(prev).add(ORG_KEY));
    ctx.expand(); // the Dropdowns block may be collapsed: open it before scrolling
    setTimeout(() => document.getElementById(`options-group-${ORG_KEY}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
  }, [loading, showOrgReview]);

  async function reviewSuggestion(s: OrgSuggestion, action: "add" | "dismiss" | "match", target?: string) {
    const name = (suggestionEdits[s.key] ?? s.name).trim();
    if (action === "add" && !name) { setSuggestionError(labels.adminUiDropdowns.enterName); return; }
    setSuggestionBusy(s.key); setSuggestionError(null);
    try {
      const res = await fetch("/api/admin/org-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, original: s.name, name: action === "match" ? target : name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setSuggestionError(data?.error ?? labels.adminUiDropdowns.requestFailed); return; }
      setSuggestions((prev) => prev.filter((x) => x.key !== s.key));
      if (action === "add") {
        // The server already saved the name in the list; mirror it here so a later
        // "Save & apply" does not drop it.
        const value = (data.value as string) ?? name;
        setGroups((prev) => {
          const rows = prev[ORG_KEY] ?? [];
          if (rows.some((x) => x.value.trim().toLowerCase() === value.toLowerCase())) return prev;
          // Same alphabetical position the server used; the rest of the list keeps its order.
          const at = insertAlphabetical(rows, { uid: makeUid(), value, label: value, description: "" });
          return { ...prev, [ORG_KEY]: at };
        });
        // ...and in the saved snapshot, so the name the server just saved doesn't count as an unsaved edit.
        setSavedGroups((prev) => {
          const rows = prev[ORG_KEY] ?? [];
          if (rows.some((x) => x.value.trim().toLowerCase() === value.toLowerCase())) return prev;
          return { ...prev, [ORG_KEY]: insertAlphabetical(rows, { uid: makeUid(), value, label: value, description: "" }) };
        });
      }
    } catch {
      setSuggestionError(labels.adminUiSettings.networkError);
    } finally {
      setSuggestionBusy(null);
    }
  }

  function updateRow(groupKey: string, uid: string, patch: Partial<Row>) {
    setGroups((prev) => ({
      ...prev,
      [groupKey]: (prev[groupKey] ?? []).map((r) => (r.uid === uid ? { ...r, ...patch } : r)),
    }));
    clearFeedback();
  }
  function addRow(groupKey: string) {
    setGroups((prev) => ({
      ...prev,
      [groupKey]: [...(prev[groupKey] ?? []), { uid: makeUid(), value: "", label: "", description: "" }],
    }));
    clearFeedback();
  }
  function removeRow(groupKey: string, uid: string) {
    setGroups((prev) => ({
      ...prev,
      [groupKey]: (prev[groupKey] ?? []).filter((r) => r.uid !== uid),
    }));
    clearFeedback();
  }
  function moveRow(groupKey: string, uid: string, dir: -1 | 1) {
    setGroups((prev) => {
      const rows = [...(prev[groupKey] ?? [])];
      const i = rows.findIndex((r) => r.uid === uid);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= rows.length) return prev;
      [rows[i], rows[j]] = [rows[j], rows[i]];
      return { ...prev, [groupKey]: rows };
    });
    clearFeedback();
  }
  function resetGroup(groupKey: string) {
    setGroups((prev) => ({ ...prev, [groupKey]: baseRows(groupKey) }));
    clearFeedback();
  }


  // ── Unsaved / modified state, reported to the block ──
  const groupSig = (key: string, rows: Row[] | undefined) => JSON.stringify(cleanItems(baseOptions[key], rows ?? []));
  const unsavedKeys = GROUP_KEYS.filter((k) => groupSig(k, groups[k]) !== groupSig(k, savedGroups[k]));
  const modifiedCount = GROUP_KEYS.filter((k) => isModified(k, groups[k] ?? [])).length;
  const latest = useRef({ groups, savedGroups });
  latest.current = { groups, savedGroups };
  useEffect(() => { report(editorId, unsavedKeys.length, modifiedCount); }, [report, editorId, unsavedKeys.length, modifiedCount]);

  useEffect(() => {
    return register(editorId, {
      save: async () => {
        // Only the dropdowns edited here are written (back to the default = override removed).
        const changed: Record<string, { items: unknown } | null> = {};
        for (const key of GROUP_KEYS) {
          const rows = latest.current.groups[key] ?? [];
          if (groupSig(key, rows) === groupSig(key, latest.current.savedGroups[key])) continue;
          if (!isModified(key, rows)) { changed[key] = null; continue; }
          const items = cleanItems(baseOptions[key], rows);
          if (items.length === 0) return { error: labels.adminUiDropdowns.needsOneOption.replace("{name}", baseOptions[key].label) };
          const values = items.map((i) => i.value);
          if (new Set(values).size !== values.length) return { error: labels.adminUiDropdowns.duplicateValues.replace("{name}", baseOptions[key].label) };
          changed[key] = { items };
        }
        const keys = Object.keys(changed);
        if (keys.length === 0) return {};
        try {
          // Read every store first, so a failed read saves nothing.
          const stores = Array.from(new Set(keys.map((k) => entryByKey.get(k)!.storage)));
          const next: [StorageCopy, Record<string, unknown>][] = [];
          for (const st of stores) {
            const out: Record<string, unknown> = { ...(await fetchStore(st)) };
            for (const k of keys) {
              if (entryByKey.get(k)!.storage !== st) continue;
              if (changed[k] === null) delete out[k]; else out[k] = changed[k];
            }
            next.push([st, out]);
          }
          for (const [store, overrides] of next) {
            const res = await fetch(API, {
              method: "PUT", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ overrides, variant: store }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) return { error: (data as { error?: string })?.error ?? labels.adminUiDropdowns.saveFailed };
          }
          setSavedGroups(latest.current.groups);
          const reload = next.some(([store]) => store === "annual");
          // A report type's own copy only affects that report type's form: register it on the client.
          if (!reload) for (const [store, overrides] of next) registerOptionVariantOverrides(store, overrides);
          return { reload };
        } catch {
          return { error: labels.adminUiDropdowns.readFailed };
        }
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [register, editorId, GROUP_KEYS, entryByKey]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 justify-center text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> {labels.adminUiDropdowns.loading}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-red-700">{error}</p>}

      {visibleGroups.length === 0 ? (
        <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
          {labels.adminUiDropdowns.noMatch.replace("{search}", search)}
        </div>
      ) : (
        <div className="space-y-2">
          {visibleGroups.map((key) => {
            const group = baseOptions[key];
            const rows = groups[key] ?? [];
            const open = isOpen(key);
            const modified = isModified(key, rows);
            const locked = LOCKED_STATUS_GROUPS.includes(key);
            const suggestionCount = key === ORG_KEY ? suggestions.length : 0;
            return (
              <div key={key} id={`options-group-${key}`} className="rounded-lg border overflow-hidden scroll-mt-4">
                <button
                  type="button"
                  onClick={() => toggle(key)}
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-muted/40 transition-colors"
                >
                  <ChevronRight className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-90")} />
                  <span className="font-medium text-sm">{group.label}</span>
                  <span className="text-xs text-muted-foreground">({rows.length})</span>
                  <AlsoChanges filters={alsoChanges(entryByKey.get(key)!, filter)} />
                  {(modified || suggestionCount > 0) && (
                    <span className="ml-auto flex items-center gap-2">
                      {suggestionCount > 0 && (
                        <span className="text-xs rounded-full bg-crafd-yellow-400 text-black font-medium px-2 py-0.5">
                          {(suggestionCount === 1 ? labels.adminUiDropdowns.newSuggestionOne : labels.adminUiDropdowns.newSuggestionsMany).replace("{count}", String(suggestionCount))}
                        </span>
                      )}
                      {modified && (
                        <span className="text-xs rounded-full bg-crafd-yellow-100 text-crafd-grey-800 px-2 py-0.5">
                          {labels.adminUiDropdowns.modified}
                        </span>
                      )}
                    </span>
                  )}
                </button>

                {open && (
                  <LockedRegion>
                  <div className="border-t p-4 space-y-3 bg-muted/20">
                    <p className="text-xs text-muted-foreground">{group.description}</p>
                    {suggestionCount > 0 && (
                      <div className="rounded-lg border border-crafd-yellow-200 bg-crafd-yellow-100 p-3 space-y-2">
                        <p className="text-sm font-medium">{labels.adminUiDropdowns.newSuggestionsTitle}</p>
                        <p className="text-xs text-muted-foreground">
                          {labels.adminUiDropdowns.newSuggestionsHelp}
                        </p>
                        {suggestionError && <p className="text-xs text-destructive">{suggestionError}</p>}
                        {suggestions.map((s) => (
                          <div key={s.key} className="flex items-start gap-2 rounded-md bg-card border p-2">
                            <div className="flex-1 min-w-0 space-y-1">
                              <Input
                                value={suggestionEdits[s.key] ?? s.name}
                                onChange={(e) => setSuggestionEdits((prev) => ({ ...prev, [s.key]: e.target.value }))}
                                disabled={suggestionBusy === s.key}
                                className="text-sm h-8"
                              />
                              <ul className="text-xs text-muted-foreground space-y-0.5">
                                {s.usages.map((u) => <li key={u}>{u}</li>)}
                              </ul>
                              {(() => {
                                const entries = (groups[ORG_KEY] ?? []).map((r) => r.value).filter(Boolean);
                                const likely = findLikelyMatch(suggestionEdits[s.key] ?? s.name, entries);
                                return (
                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    {likely && (
                                      <span className="flex items-center gap-1.5 text-xs">
                                        {labels.adminUiDropdowns.didYouMeanBefore}{" "}<span className="font-medium">{likely}</span>{labels.adminUiDropdowns.didYouMeanAfter}
                                        <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs"
                                          disabled={suggestionBusy === s.key} onClick={() => reviewSuggestion(s, "match", likely)}>
                                          {labels.adminUiDropdowns.yes}
                                        </Button>
                                      </span>
                                    )}
                                    <div className="w-56">
                                      <SearchableSelect
                                        optionKey=""
                                        items={entries.map((v) => ({ value: v, label: v }))}
                                        value=""
                                        onChange={(v) => reviewSuggestion(s, "match", v)}
                                        placeholder={labels.adminUiDropdowns.sameAs}
                                        disabled={suggestionBusy === s.key}
                                        className="h-8"
                                      />
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                            <Button
                              type="button" size="sm" variant="outline" aria-label="Add to list" title={labels.adminUiDropdowns.addToList}
                              disabled={suggestionBusy === s.key} onClick={() => reviewSuggestion(s, "add")}
                            >
                              {suggestionBusy === s.key ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4 text-green-700" />}
                            </Button>
                            <Button
                              type="button" size="sm" variant="outline" aria-label="Dismiss" title={labels.adminUiDropdowns.dismiss}
                              disabled={suggestionBusy === s.key} onClick={() => reviewSuggestion(s, "dismiss")}
                            >
                              <X className="size-4 text-red-700" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    {locked && (
                      <p className="text-xs text-muted-foreground">
                        {labels.adminUiDropdowns.lockedStatusesHint}
                      </p>
                    )}

                    <div className="space-y-2">
                      {rows.map((row, i) => (
                        <div key={row.uid} className="flex items-start gap-2">
                          {!locked && (
                          <div className="flex flex-col gap-0.5 pt-1">
                            <button
                              type="button"
                              onClick={() => moveRow(key, row.uid, -1)}
                              disabled={i === 0}
                              className="text-muted-foreground hover:text-foreground disabled:opacity-30"
                              aria-label="Move up"
                            >
                              <ArrowUp className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveRow(key, row.uid, 1)}
                              disabled={i === rows.length - 1}
                              className="text-muted-foreground hover:text-foreground disabled:opacity-30"
                              aria-label="Move down"
                            >
                              <ArrowDown className="size-3.5" />
                            </button>
                          </div>
                          )}

                          <div className="flex-1 grid gap-2" style={{
                            gridTemplateColumns:
                              group.kind === "keyed"
                                ? (group.hasDescription ? "140px 1fr 1fr" : "160px 1fr")
                                : (group.hasDescription ? "1fr 1fr" : "1fr"),
                          }}>
                            {group.kind === "keyed" && (
                              <Input
                                value={row.value}
                                onChange={(e) => updateRow(key, row.uid, { value: e.target.value })}
                                placeholder={labels.adminUiDropdowns.valuePlaceholder}
                                readOnly={locked}
                                className={cn("text-sm font-mono", locked && "bg-muted/40 text-muted-foreground cursor-default")}
                              />
                            )}
                            <Input
                              value={row.label}
                              onChange={(e) =>
                                updateRow(key, row.uid,
                                  group.kind === "flat"
                                    ? { label: e.target.value, value: e.target.value }
                                    : { label: e.target.value })
                              }
                              placeholder={labels.adminUiDropdowns.labelPlaceholder}
                              className="text-sm"
                            />
                            {group.hasDescription && (
                              <Textarea
                                rows={1}
                                value={row.description}
                                onChange={(e) => updateRow(key, row.uid, { description: e.target.value })}
                                placeholder={labels.adminUiDropdowns.descriptionPlaceholder}
                                className="text-sm min-h-9"
                              />
                            )}
                          </div>

                          {!locked && (
                          <button
                            type="button"
                            onClick={() => removeRow(key, row.uid)}
                            className="pt-2 text-muted-foreground hover:text-red-600"
                            aria-label="Remove option"
                          >
                            <Trash2 className="size-4" />
                          </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      {!locked && (
                        <Button variant="add" size="sm" onClick={() => addRow(key)}>
                          <Plus className="size-4 mr-1.5" /> {labels.adminUiDropdowns.addOption}
                        </Button>
                      )}
                      {modified && (
                        <Button variant="ghost" size="sm" onClick={() => resetGroup(key)}>
                          <RotateCcw className="size-4 mr-1.5" /> {labels.adminUiDropdowns.resetToDefault}
                        </Button>
                      )}
                    </div>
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
