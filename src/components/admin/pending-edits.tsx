"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReportVariant, SettingsTab } from "@/lib/report-variant";

// Pending (unsaved) edits of the four Settings tabs (Annual report, Final report, Project update,
// Project document) for ONE card (Interface labels or Dropdown options). Every tab's editor stays
// mounted, so its edits survive switching tabs; "Save & apply" saves the pending edits of all tabs
// at once, each to its own stored set.

/** One write: change what is stored in `store`. */
export interface SavePart {
  store: ReportVariant;
  apply: (stored: Record<string, unknown>) => Record<string, unknown>;
}

export interface PendingHandle {
  /** Unsaved changes in this tab. */
  count: () => number;
  /** What saving this tab writes, or a message when it can't be saved yet. */
  collect: () => { error: string } | { parts: SavePart[] };
  /** The tab's current values are now the saved ones. */
  markSaved: () => void;
}

export interface PendingController {
  /** Unsaved changes per tab (state, for the tab strip and the "N unsaved changes" text). */
  counts: Partial<Record<SettingsTab, number>>;
  total: number;
  tabsWithChanges: number;
  register: (tab: SettingsTab, handle: PendingHandle) => () => void;
  report: (tab: SettingsTab, count: number) => void;
  /** Saves every tab's pending edits. Resolves with an error message, or null when saved. */
  saveAll: () => Promise<string | null>;
}

/** Set while the page is reloading on purpose after a save, so no "leave site?" warning appears. */
export const reloadingAfterSave = { current: false };

export function usePendingController(
  endpoint: string,
  registerClient: (variant: ReportVariant, overrides: unknown) => void,
  readError: string,
  saveError: string,
): PendingController {
  const [counts, setCounts] = useState<Partial<Record<SettingsTab, number>>>({});
  const handles = useRef(new Map<SettingsTab, PendingHandle>());

  const report = useCallback((tab: SettingsTab, count: number) => {
    setCounts((prev) => (prev[tab] === count ? prev : { ...prev, [tab]: count }));
  }, []);
  const register = useCallback((tab: SettingsTab, handle: PendingHandle) => {
    handles.current.set(tab, handle);
    return () => { if (handles.current.get(tab) === handle) handles.current.delete(tab); };
  }, []);

  const saveAll = useCallback(async (): Promise<string | null> => {
    const parts: SavePart[] = [];
    const dirty: PendingHandle[] = [];
    for (const h of handles.current.values()) {
      if (h.count() === 0) continue;
      const c = h.collect();
      if ("error" in c) return c.error;
      parts.push(...c.parts);
      dirty.push(h);
    }
    if (parts.length === 0) return null;
    // Everything is read first, so a failed read saves nothing.
    const stores = Array.from(new Set(parts.map((p) => p.store)));
    const next: { store: ReportVariant; overrides: Record<string, unknown> }[] = [];
    for (const store of stores) {
      const cur = await fetch(`${endpoint}?variant=${store}`);
      if (!cur.ok) return readError;
      let stored = ((await cur.json()).overrides ?? {}) as Record<string, unknown>;
      for (const p of parts) if (p.store === store) stored = p.apply(stored);
      next.push({ store, overrides: stored });
    }
    for (const { store, overrides } of next) {
      const res = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides, variant: store }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return (data as { error?: string })?.error ?? saveError;
    }
    for (const h of dirty) h.markSaved();
    if (stores.includes("annual")) {
      // Reload so the new main set is re-injected and applied app-wide (the open tab is kept in the URL).
      reloadingAfterSave.current = true;
      setTimeout(() => window.location.reload(), 600);
    } else {
      // Report-type copies only affect that report type's form: register them on the client.
      for (const { store, overrides } of next) registerClient(store, overrides);
    }
    return null;
  }, [endpoint, registerClient, readError, saveError]);

  const total = useMemo(() => Object.values(counts).reduce<number>((n, c) => n + (c ?? 0), 0), [counts]);
  const tabsWithChanges = useMemo(() => Object.values(counts).filter((c) => (c ?? 0) > 0).length, [counts]);
  return useMemo(
    () => ({ counts, total, tabsWithChanges, register, report, saveAll }),
    [counts, total, tabsWithChanges, register, report, saveAll]
  );
}

/** "3 unsaved changes in 2 report types" */
export function unsavedText(total: number, tabs: number): string {
  return `${total} unsaved ${total === 1 ? "change" : "changes"} in ${tabs} report ${tabs === 1 ? "type" : "types"}`;
}
