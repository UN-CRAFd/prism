"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search, RotateCcw, CheckCircle2, AlertCircle, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SettingsFilter } from "@/lib/settings-scope";

// One block of the Settings page (Wording, Dropdowns, Word limits, Sections shown). A block has ONE
// toolbar: search, "N modified", Reset all and a single Save & apply. The editors inside it (labels,
// dropdown lists, ...) are headless panels that report their unsaved state and save through this block.

/** Set while the page reloads on purpose after a save, so no "leave site?" warning appears. */
export const reloadingAfterSave = { current: false };

export interface EditorApi {
  /** Writes this editor's unsaved changes. `reload`: the main set changed, so the page must reload to apply it. */
  save: () => Promise<{ error?: string; reload?: boolean }>;
  /** Back to the defaults (an unsaved change; Save & apply writes it). */
  reset?: () => void;
}

export interface BlockContext {
  search: string;
  filter: SettingsFilter;
  /** Called by each editor whenever its counts change. */
  report: (editorId: string, dirty: number, modified: number) => void;
  register: (editorId: string, api: EditorApi) => () => void;
  /** Switch the page to another filter (asks first when something is unsaved), carrying a search. */
  goToFilter: (filter: SettingsFilter, search?: string) => void;
  /** Opens this block if it is collapsed (before scrolling to something inside it). */
  expand: () => void;
}

interface PageContextValue {
  filter: SettingsFilter;
  goToFilter: (filter: SettingsFilter, search?: string) => void;
  seed?: { filter: SettingsFilter; text: string; n: number };
  /** Blocks the user collapsed (by block id). Kept while switching filters, not across reloads. */
  collapsed: Set<string>;
  toggleCollapsed: (blockId: string) => void;
  expandBlock: (blockId: string) => void;
  onDirty: (blockId: string, title: string, count: number) => void;
}
export const SettingsPageContext = createContext<PageContextValue | null>(null);
export function useSettingsPage(): PageContextValue {
  const ctx = useContext(SettingsPageContext);
  if (!ctx) throw new Error("SettingsBlock must be used inside SettingsPageContext");
  return ctx;
}

/** A Settings card with a header that collapses / expands its body. The body is only hidden, never
 *  unmounted, so collapsing keeps any unsaved edits. */
export function CollapsibleCard({
  id, title, icon, chip, children,
}: {
  id: string;
  title: string;
  icon?: React.ReactNode;
  /** Shown in the header while collapsed (e.g. "Unsaved changes"). */
  chip?: React.ReactNode;
  children: React.ReactNode;
}) {
  const page = useSettingsPage();
  const collapsed = page.collapsed.has(id);
  return (
    <section className="rounded-xl border bg-card p-6" data-settings-block={id}>
      <h2 className="t-heading-section">
        <button
          type="button"
          onClick={() => page.toggleCollapsed(id)}
          aria-expanded={!collapsed}
          aria-controls={`settings-block-${id}`}
          className="flex w-full items-center gap-3 text-left cursor-pointer"
        >
          {icon}
          <span>{title}</span>
          {collapsed && chip}
          <span className="ml-auto text-muted-foreground" aria-hidden>
            {collapsed ? <ChevronRight className="size-5" /> : <ChevronDown className="size-5" />}
          </span>
        </button>
      </h2>
      <div id={`settings-block-${id}`} hidden={collapsed} className="mt-1">
        {children}
      </div>
    </section>
  );
}

export const UnsavedChip = () => (
  <span className="text-xs font-medium rounded-full bg-crafd-yellow-100 text-crafd-grey-800 px-2 py-0.5">Unsaved changes</span>
);

export function SettingsBlock({
  id, title, icon, description, searchPlaceholder, hideModified, children,
}: {
  id: string;
  title: string;
  icon?: React.ReactNode;
  description?: React.ReactNode;
  /** Shows a search box (wording, dropdowns). */
  searchPlaceholder?: string;
  /** Hide the "N modified" / Reset all controls (blocks without a defaults concept). */
  hideModified?: boolean;
  children: (ctx: BlockContext) => React.ReactNode;
}) {
  const page = useSettingsPage();
  const [search, setSearch] = useState(() => (page.seed && page.seed.filter === page.filter && id === "wording" ? page.seed.text : ""));
  const [counts, setCounts] = useState<Record<string, { dirty: number; modified: number }>>({});
  const apis = useRef(new Map<string, EditorApi>());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (page.seed && page.seed.filter === page.filter && id === "wording") setSearch(page.seed.text);
  }, [page.seed?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const report = useCallback((editorId: string, dirty: number, modified: number) => {
    setCounts((prev) => {
      const cur = prev[editorId];
      return cur && cur.dirty === dirty && cur.modified === modified ? prev : { ...prev, [editorId]: { dirty, modified } };
    });
    if (dirty > 0) { setSuccess(null); }
  }, []);
  const register = useCallback((editorId: string, api: EditorApi) => {
    apis.current.set(editorId, api);
    return () => { if (apis.current.get(editorId) === api) apis.current.delete(editorId); };
  }, []);

  const dirty = useMemo(() => Object.values(counts).reduce((n, c) => n + c.dirty, 0), [counts]);
  const modified = useMemo(() => Object.values(counts).reduce((n, c) => n + c.modified, 0), [counts]);
  useEffect(() => { page.onDirty(id, title, dirty); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => page.onDirty(id, title, 0), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setSaving(true); setError(null); setSuccess(null);
    try {
      let reload = false;
      for (const api of apis.current.values()) {
        const res = await api.save();
        if (res.error) { setError(res.error); return; }
        if (res.reload) reload = true;
      }
      if (reload) {
        reloadingAfterSave.current = true;
        setSuccess("Saved. Reloading to apply…");
        setTimeout(() => window.location.reload(), 600);
      } else {
        setSuccess("Saved.");
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const ctx: BlockContext = { search, filter: page.filter, report, register, goToFilter: page.goToFilter, expand: () => page.expandBlock(id) };

  return (
    <CollapsibleCard id={id} title={title} icon={icon} chip={dirty > 0 ? <UnsavedChip /> : null}>
      {description && <div className="text-sm text-muted-foreground mb-5 space-y-1">{description}</div>}

      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          {searchPlaceholder && (
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={searchPlaceholder} className="pl-9" />
            </div>
          )}
          <span className="flex-1" />
          {!hideModified && (
            <>
              <span className="text-xs text-muted-foreground">{modified > 0 ? `${modified} modified` : "No changes"}</span>
              <Button
                variant="outline" size="sm"
                onClick={() => { for (const api of apis.current.values()) api.reset?.(); setSuccess(null); }}
                disabled={saving || modified === 0}
              >
                <RotateCcw className="size-4 mr-1.5" /> Reset all
              </Button>
            </>
          )}
          {dirty > 0 && (
            <span className="text-xs font-medium text-crafd-yellow-900">
              {dirty} unsaved {dirty === 1 ? "change" : "changes"}
            </span>
          )}
          <Button size="sm" onClick={save} disabled={saving || dirty === 0}>
            {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
            Save &amp; apply
          </Button>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            <AlertCircle className="size-4 mt-0.5 shrink-0" /><span>{error}</span>
          </div>
        )}
        {success && !error && (
          <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
            <CheckCircle2 className="size-4 mt-0.5 shrink-0" /><span>{success}</span>
          </div>
        )}

        {children(ctx)}
      </div>
    </CollapsibleCard>
  );
}
