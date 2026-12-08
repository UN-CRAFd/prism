"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2, Search, RotateCcw, CheckCircle2, AlertCircle, ChevronRight,
  Plus, Trash2, ArrowUp, ArrowDown, Check, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { baseOptions, registerOptionVariantOverrides, resolveLockedItems, type OptionGroup } from "@/lib/options";
import { LOCKED_STATUS_GROUPS } from "@/lib/report-status";
import { OPTION_VARIANT_GROUPS, PRODOC_ONLY_OPTION_GROUPS, PRODOC_SHARED_OPTION_GROUPS, type ReportVariant } from "@/lib/report-variant";
import { mergeScoped, type SettingsScope } from "@/components/admin/settings-scope";
import { unsavedText, type PendingController } from "@/components/admin/pending-edits";
import type { OrgSuggestion } from "@/lib/org-suggestions";
import { findLikelyMatch, insertAlphabetical } from "@/lib/org-names";
import { SearchableSelect } from "@/components/ui/searchable-select";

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

const ALL_GROUP_KEYS = Object.keys(baseOptions);
// Report forms keep their own copy of the report-form dropdowns per report type;
// platform dropdowns always come from the main (annual) set. The two scopes are
// edited in separate editors on the Settings page.
const VARIANT_GROUP_KEYS = ALL_GROUP_KEYS.filter((k) => (OPTION_VARIANT_GROUPS as readonly string[]).includes(k));
// Lists only the project document uses are edited on the Project document tab (main set), not here.
const PLATFORM_GROUP_KEYS = ALL_GROUP_KEYS.filter((k) => !(OPTION_VARIANT_GROUPS as readonly string[]).includes(k) && !PRODOC_ONLY_OPTION_GROUPS.includes(k));
// Project document tab: its own lists plus the ones it shares with the report forms (same stored set as the annual report).
const PRODOC_GROUP_KEYS = ALL_GROUP_KEYS.filter((k) => PRODOC_ONLY_OPTION_GROUPS.includes(k) || PRODOC_SHARED_OPTION_GROUPS.includes(k));
// Shared lists that are NOT report-form lists (one main set for everything): they are also shown on the
// report tabs, but always read and saved in the main ("annual") set, whichever tab is open.
const MAIN_SET_SHARED_KEYS = PRODOC_SHARED_OPTION_GROUPS.filter((k) => !(OPTION_VARIANT_GROUPS as readonly string[]).includes(k));
const withMainSetShared = (keys: string[]) => [...keys, ...MAIN_SET_SHARED_KEYS.filter((k) => !keys.includes(k))];
/** Which stored set a list lives in: report-form lists in the tab's own copy, every other list in the main set. */
const storeOf = (key: string, tabStore: ReportVariant): ReportVariant =>
  (OPTION_VARIANT_GROUPS as readonly string[]).includes(key) ? tabStore : "annual";
// Final reports use two fixed work plan statuses (Completed / Not completed,
// lib/workplan.ts), so the editable progress scale isn't listed for them.
const FINAL_VARIANT_GROUP_KEYS = VARIANT_GROUP_KEYS.filter((k) => k !== "workplanStatus");
const VARIANT_TAB_KEYS = withMainSetShared(VARIANT_GROUP_KEYS);
const FINAL_TAB_KEYS = withMainSetShared(FINAL_VARIANT_GROUP_KEYS);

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

// The parent remounts the editor (key={variant}) when the variant changes, so
// `variant` is fixed for the lifetime of an instance. scope "platform" edits the
// dropdowns outside the report form (always the main set); scope "report" edits
// the report-form dropdowns of `variant`.
export function OptionsEditor({
  variant = "annual", scope, controller,
}: {
  variant?: ReportVariant;
  scope: SettingsScope;
  /** Settings tabs: shared pending-edits controller. All tabs stay mounted; "Save & apply" saves every tab's edits. */
  controller?: PendingController;
}) {
  const platform = scope === "platform";
  const prodoc = scope === "prodoc";
  const storeVariant: ReportVariant = platform || prodoc ? "annual" : variant;
  // Module-level arrays, so the identity is stable across renders (effect deps below).
  const GROUP_KEYS = platform
    ? PLATFORM_GROUP_KEYS
    : prodoc ? PRODOC_GROUP_KEYS
    : variant === "final" ? FINAL_TAB_KEYS : VARIANT_TAB_KEYS;
  const [groups, setGroups] = useState<Record<string, Row[]>>(() =>
    Object.fromEntries(GROUP_KEYS.map((k) => [k, baseRows(k)]))
  );
  // The lists as last loaded / saved: what "unsaved" is measured against.
  const [savedGroups, setSavedGroups] = useState<Record<string, Row[]>>(() =>
    Object.fromEntries(GROUP_KEYS.map((k) => [k, baseRows(k)]))
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [search, setSearch] = useState("");
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

  // Load stored overrides and overlay them onto the defaults.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Report-form lists come from the tab's own copy; shared main-set lists from the main set.
        const stores = Array.from(new Set(GROUP_KEYS.map((k) => storeOf(k, storeVariant))));
        const loaded: Partial<Record<ReportVariant, Record<string, { items?: unknown }>>> = {};
        for (const st of stores) {
          const res = await fetch(`/api/admin/settings/options?variant=${st}`);
          if (!res.ok) throw new Error("Failed to load options");
          loaded[st] = ((await res.json()).overrides ?? {}) as Record<string, { items?: unknown }>;
        }
        if (cancelled) return;
        const next: Record<string, Row[]> = {};
        for (const key of GROUP_KEYS) {
          const ov = loaded[storeOf(key, storeVariant)]?.[key]?.items;
          next[key] = LOCKED_STATUS_GROUPS.includes(key)
            ? toRows(key, resolveLockedItems(key, ov))
            : Array.isArray(ov)
              ? toRows(key, ov as { value: string; label: string; description?: string }[])
              : baseRows(key);
        }
        setGroups(next);
        setSavedGroups(next);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load options");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [GROUP_KEYS, storeVariant]);

  const q = search.trim().toLowerCase();
  const modifiedGroups = useMemo(
    () => GROUP_KEYS.filter((k) => isModified(k, groups[k] ?? [])),
    [groups, GROUP_KEYS]
  );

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

  const clearFeedback = () => { setSuccess(false); };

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
    setTimeout(() => document.getElementById(`options-group-${ORG_KEY}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
  }, [loading, showOrgReview]);

  async function reviewSuggestion(s: OrgSuggestion, action: "add" | "dismiss" | "match", target?: string) {
    const name = (suggestionEdits[s.key] ?? s.name).trim();
    if (action === "add" && !name) { setSuggestionError("Please enter a name."); return; }
    setSuggestionBusy(s.key); setSuggestionError(null);
    try {
      const res = await fetch("/api/admin/org-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, original: s.name, name: action === "match" ? target : name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setSuggestionError(data?.error ?? "Request failed"); return; }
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
      setSuggestionError("Network error. Please try again.");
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

  // `mine` = this editor's own changed groups. The platform and report (annual)
  // editors share one stored object and the PUT replaces all of it, so the current
  // stored value is read again here: groups this editor lists are replaced by `mine`,
  // every other stored group is kept (including the hidden "final" workplanStatus).
  async function save(mine: Record<string, { items: unknown }>) {
    setSaving(true); setError(null); setSuccess(false);
    try {
      // One stored set per place a listed dropdown lives in (usually one; on a report tab that also
      // lists a shared main-set dropdown, two). Everything is read first, so a failed read saves nothing.
      const stores = Array.from(new Set(GROUP_KEYS.map((k) => storeOf(k, storeVariant))));
      const payloads: { store: ReportVariant; overrides: Record<string, { items: unknown }> }[] = [];
      for (const st of stores) {
        const cur = await fetch(`/api/admin/settings/options?variant=${st}`);
        if (!cur.ok) { setError("Could not read the stored options; nothing was saved."); return; }
        const stored = ((await cur.json()).overrides ?? {}) as Record<string, { items: unknown }>;
        // Groups this editor lists in this set are replaced by `mine`; every other stored group is kept.
        const listed = new Set(GROUP_KEYS.filter((k) => storeOf(k, storeVariant) === st));
        const mineHere = Object.fromEntries(Object.entries(mine).filter(([k]) => listed.has(k)));
        payloads.push({ store: st, overrides: mergeScoped(stored, mineHere, (k) => listed.has(k)) });
      }
      for (const { store, overrides } of payloads) {
        const res = await fetch("/api/admin/settings/options", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ overrides, variant: store }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { setError(data?.error ?? "Failed to save options"); return; }
      }
      setSuccess(true);
      if (stores.includes("annual")) {
        // Reload so the new main options are re-injected and applied app-wide.
        setTimeout(() => window.location.reload(), 600);
      } else {
        // A variant copy only affects that report type's form: register it on
        // the client (never touch the main set) and stay on this variant.
        registerOptionVariantOverrides(storeVariant, payloads[0].overrides);
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function handleSave() {
    // Validate + build overrides for changed groups only.
    const overrides: Record<string, { items: unknown }> = {};
    for (const key of GROUP_KEYS) {
      const rows = groups[key] ?? [];
      if (!isModified(key, rows)) continue;
      const items = cleanItems(baseOptions[key], rows);
      if (items.length === 0) {
        setError(`"${baseOptions[key].label}" must have at least one option.`);
        return;
      }
      const values = items.map((i) => i.value);
      if (new Set(values).size !== values.length) {
        setError(`"${baseOptions[key].label}" has duplicate values.`);
        return;
      }
      overrides[key] = { items };
    }
    save(overrides);
  }

  function handleResetAll() {
    setGroups(Object.fromEntries(GROUP_KEYS.map((k) => [k, baseRows(k)])));
    // Platform editor: saved at once, as before. Settings tabs: only this tab goes back to the defaults,
    // as an unsaved change that "Save & apply" saves together with the other tabs' edits.
    if (controller) { setSuccess(false); return; }
    save({});
  }

  // ── Pending edits across the Settings tabs ──
  const groupSig = (key: string, rows: Row[] | undefined) => JSON.stringify(cleanItems(baseOptions[key], rows ?? []));
  const unsavedKeys = GROUP_KEYS.filter((k) => groupSig(k, groups[k]) !== groupSig(k, savedGroups[k]));
  const latest = useRef({ groups, savedGroups });
  latest.current = { groups, savedGroups };
  const unsavedCount = unsavedKeys.length;
  useEffect(() => { controller?.report(prodoc ? "prodoc" : variant, unsavedCount); }, [controller, prodoc, variant, unsavedCount]);
  useEffect(() => {
    if (!controller) return;
    return controller.register(prodoc ? "prodoc" : variant, {
      count: () => GROUP_KEYS.filter((k) => groupSig(k, latest.current.groups[k]) !== groupSig(k, latest.current.savedGroups[k])).length,
      collect: () => {
        // Only the dropdowns edited in this tab are written (back to the default = override removed).
        const changed: Record<string, { items: unknown } | null> = {};
        for (const key of GROUP_KEYS) {
          const rows = latest.current.groups[key] ?? [];
          if (groupSig(key, rows) === groupSig(key, latest.current.savedGroups[key])) continue;
          if (!isModified(key, rows)) { changed[key] = null; continue; }
          const items = cleanItems(baseOptions[key], rows);
          if (items.length === 0) return { error: `"${baseOptions[key].label}" must have at least one option.` };
          const values = items.map((i) => i.value);
          if (new Set(values).size !== values.length) return { error: `"${baseOptions[key].label}" has duplicate values.` };
          changed[key] = { items };
        }
        const stores = Array.from(new Set(Object.keys(changed).map((k) => storeOf(k, storeVariant))));
        return {
          parts: stores.map((st) => ({
            store: st,
            apply: (stored: Record<string, unknown>) => {
              const out = { ...stored };
              for (const [k, v] of Object.entries(changed)) {
                if (storeOf(k, storeVariant) !== st) continue;
                if (v === null) delete out[k]; else out[k] = v;
              }
              return out;
            },
          })),
        };
      },
      markSaved: () => setSavedGroups(latest.current.groups),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, prodoc, variant, storeVariant]);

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
        <Loader2 className="size-4 animate-spin" /> Loading options…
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
            placeholder="Search dropdowns or option values."
            className="pl-9"
          />
        </div>
        <span className="text-xs text-muted-foreground">
          {modifiedGroups.length > 0 ? `${modifiedGroups.length} modified` : "No changes"}
        </span>
        <Button variant="outline" size="sm" onClick={handleResetAll} disabled={saving || modifiedGroups.length === 0}>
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

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertCircle className="size-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
          <CheckCircle2 className="size-4 mt-0.5 shrink-0" />
          <span>{storeVariant === "annual" ? "Options saved. Reloading to apply…" : "Options saved."}</span>
        </div>
      )}

      {visibleGroups.length === 0 ? (
        <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
          No dropdowns match “{search}”.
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
                  {key === ORG_KEY && platform && (
                    <span className="text-xs text-muted-foreground italic">Also used in the project document and reports.</span>
                  )}
                  {PRODOC_SHARED_OPTION_GROUPS.includes(key) && (
                    <span className="text-xs text-muted-foreground italic">
                      {prodoc
                        ? (MAIN_SET_SHARED_KEYS.includes(key) ? "Also used in the reports." : "Also used in the annual report.")
                        : (variant === "annual" || MAIN_SET_SHARED_KEYS.includes(key)) ? "Also used in the project document." : null}
                    </span>
                  )}
                  {(modified || suggestionCount > 0) && (
                    <span className="ml-auto flex items-center gap-2">
                      {suggestionCount > 0 && (
                        <span className="text-xs rounded-full bg-crafd-yellow-400 text-black font-medium px-2 py-0.5">
                          {suggestionCount} new {suggestionCount === 1 ? "suggestion" : "suggestions"}
                        </span>
                      )}
                      {modified && (
                        <span className="text-xs rounded-full bg-crafd-yellow-100 text-crafd-grey-800 px-2 py-0.5">
                          modified
                        </span>
                      )}
                    </span>
                  )}
                </button>

                {open && (
                  <div className="border-t p-4 space-y-3 bg-muted/20">
                    <p className="text-xs text-muted-foreground">{group.description}</p>
                    {suggestionCount > 0 && (
                      <div className="rounded-lg border border-crafd-yellow-200 bg-crafd-yellow-100 p-3 space-y-2">
                        <p className="text-sm font-medium">New suggestions</p>
                        <p className="text-xs text-muted-foreground">
                          Names typed into reports that are not in this list. Fix any typo, then add the name to the
                          list (✓) or dismiss it (✗). Dismissing leaves the report data unchanged.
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
                                        Did you mean: <span className="font-medium">{likely}</span>?
                                        <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs"
                                          disabled={suggestionBusy === s.key} onClick={() => reviewSuggestion(s, "match", likely)}>
                                          Yes
                                        </Button>
                                      </span>
                                    )}
                                    <div className="w-56">
                                      <SearchableSelect
                                        optionKey=""
                                        items={entries.map((v) => ({ value: v, label: v }))}
                                        value=""
                                        onChange={(v) => reviewSuggestion(s, "match", v)}
                                        placeholder="Same as…"
                                        disabled={suggestionBusy === s.key}
                                        className="h-8"
                                      />
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                            <Button
                              type="button" size="sm" variant="outline" aria-label="Add to list" title="Add to list"
                              disabled={suggestionBusy === s.key} onClick={() => reviewSuggestion(s, "add")}
                            >
                              {suggestionBusy === s.key ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4 text-green-700" />}
                            </Button>
                            <Button
                              type="button" size="sm" variant="outline" aria-label="Dismiss" title="Dismiss"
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
                        These statuses control who can edit. You can rename them, but not add or remove them.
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
                                placeholder="value / code"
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
                              placeholder="label"
                              className="text-sm"
                            />
                            {group.hasDescription && (
                              <Textarea
                                rows={1}
                                value={row.description}
                                onChange={(e) => updateRow(key, row.uid, { description: e.target.value })}
                                placeholder="description (optional)"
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
                          <Plus className="size-4 mr-1.5" /> Add option
                        </Button>
                      )}
                      {modified && (
                        <Button variant="ghost" size="sm" onClick={() => resetGroup(key)}>
                          <RotateCcw className="size-4 mr-1.5" /> Reset to default
                        </Button>
                      )}
                    </div>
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
