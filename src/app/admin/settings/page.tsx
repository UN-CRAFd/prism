"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { KeyRound, Loader2, CheckCircle2, AlertCircle, Tag, List, Type, LayoutList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { LabelsEditor } from "@/components/admin/labels-editor";
import { OptionsEditor } from "@/components/admin/options-editor";
import { WordLimitsEditor } from "@/components/admin/word-limits-editor";
import { ReportSectionsEditor } from "@/components/admin/report-sections-editor";
import {
  SettingsBlock, SettingsPageContext, CollapsibleCard, UnsavedChip, reloadingAfterSave,
} from "@/components/admin/settings-block";
import { PASSWORD_RULES, passwordPolicyError } from "@/lib/password-policy";
import { SETTINGS_FILTERS, entriesFor, parseFilter, type SettingsFilter } from "@/lib/settings-scope";
import { cn } from "@/lib/utils";

// One sticky filter (General · Project document · Annual report · Final report · Project update) picks what the
// page shows. Each filter lists its blocks in a fixed order, only the ones that have content:
// 1 Wording · 2 Dropdowns · 3 Word limits · 4 Sections shown · 5 Admin password.
// Which stored setting is shown where is defined in lib/settings-scope.ts.

function AdminPasswordBlock() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Same rules as partner passwords (lib/password-policy), checked live.
  const policyError = passwordPolicyError(newPassword);
  const canSubmit =
    !!currentPassword &&
    !policyError &&
    newPassword === confirmPassword &&
    !saving;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    if (newPassword !== confirmPassword) {
      setError("New password and confirmation do not match.");
      return;
    }
    if (policyError) {
      setError(policyError);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/admin/settings/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error ?? "Failed to change password.");
        return;
      }
      setSuccess(true);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <CollapsibleCard
      id="password"
      title="Change admin password"
      icon={<KeyRound className="size-5 text-crafd-yellow-900 shrink-0" />}
      chip={currentPassword || newPassword || confirmPassword ? <UnsavedChip /> : null}
    >
    <form onSubmit={handleSubmit} className="mt-3">
        <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1 min-w-[160px] flex-1">
          <Label htmlFor="current-password" className="text-xs">Current</Label>
          <Input
            id="current-password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </div>
        <div className="space-y-1 min-w-[160px] flex-1">
          <Label htmlFor="new-password" className="text-xs">New</Label>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </div>
        <div className="space-y-1 min-w-[160px] flex-1">
          <Label htmlFor="confirm-password" className="text-xs">Confirm</Label>
          <Input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={!canSubmit} className="shrink-0">
          {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
          Change
        </Button>
        {error && (
          <span className="flex items-center gap-1.5 text-sm text-red-700 basis-full">
            <AlertCircle className="size-4 shrink-0" />{error}
          </span>
        )}
        {success && (
          <span className="flex items-center gap-1.5 text-sm text-green-700 basis-full">
            <CheckCircle2 className="size-4 shrink-0" />Password changed successfully.
          </span>
        )}
        {!error && confirmPassword.length > 0 && confirmPassword !== newPassword && (
          <span className="text-sm text-red-600 basis-full">Passwords do not match.</span>
        )}
        {/* Live checklist of the password rules (same as for partners). */}
        {newPassword.length > 0 && (
          <ul className="basis-full flex flex-wrap gap-x-4 gap-y-0.5 text-xs" aria-label="Password requirements">
            {PASSWORD_RULES.map((r) => {
              const met = r.test(newPassword);
              return (
                <li key={r.label} className={met ? "text-green-700" : "text-muted-foreground"}>
                  {met ? "✓" : "•"} {r.label}
                </li>
              );
            })}
          </ul>
        )}
        </div>
      </form>
    </CollapsibleCard>
  );
}

export default function AdminSettingsPage() {
  const confirm = useConfirm();
  const [filter, setFilter] = useState<SettingsFilter>("general");
  // Search pushed to another filter from "Also found in" (n changes on every click).
  const [seed, setSeed] = useState<{ filter: SettingsFilter; text: string; n: number } | undefined>(undefined);
  // Unsaved changes per block of the open filter.
  const [dirty, setDirty] = useState<Record<string, { title: string; count: number }>>({});
  const onDirty = useCallback((blockId: string, title: string, count: number) => {
    setDirty((prev) => {
      if ((prev[blockId]?.count ?? 0) === count) return prev;
      const next = { ...prev };
      if (count === 0) delete next[blockId]; else next[blockId] = { title, count };
      return next;
    });
  }, []);
  const dirtyBlocks = Object.values(dirty);
  // Collapsed blocks (by block id): kept while switching filters, not across reloads.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggleCollapsed = useCallback((id: string) =>
    setCollapsed((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const expandBlock = useCallback((id: string) =>
    setCollapsed((prev) => { if (!prev.has(id)) return prev; const n = new Set(prev); n.delete(id); return n; }), []);

  // ?tab= picks the filter (default General; unknown values fall back to General). An old ?open= link
  // with no ?tab= lands on General, where the dropdown it points at lives.
  useEffect(() => {
    setFilter(parseFilter(new URLSearchParams(window.location.search).get("tab")));
  }, []);

  // Leaving or reloading the page with unsaved edits: the browser asks first (not for the reload after a save).
  const dirtyTotal = dirtyBlocks.reduce((n, b) => n + b.count, 0);
  useEffect(() => {
    if (dirtyTotal === 0) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (reloadingAfterSave.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyTotal]);

  const goToFilter = useCallback(async (next: SettingsFilter, search?: string) => {
    if (next !== filter && dirtyBlocks.length > 0) {
      const ok = await confirm({
        title: "Unsaved changes",
        message: `You have unsaved changes in ${dirtyBlocks.map((b) => b.title).join(", ")}. They will be lost.`,
        confirmLabel: "Discard and switch",
        cancelLabel: "Keep editing",
        variant: "destructive",
        blockDismiss: true,
      });
      if (!ok) return;
    }
    setDirty({});
    setSeed(search ? { filter: next, text: search, n: (seed?.n ?? 0) + 1 } : undefined);
    setFilter(next);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", next);
    if (next !== "general") params.delete("open");
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
  }, [filter, dirtyBlocks, confirm, seed?.n]);

  const wording = useMemo(() => entriesFor(filter, { kind: "label", block: "wording" }), [filter]);
  const scales = useMemo(() => entriesFor(filter, { kind: "label", block: "dropdowns" }), [filter]);
  const lists = useMemo(() => entriesFor(filter, { kind: "option" }), [filter]);
  const hasLimits = entriesFor(filter, { kind: "wordLimit" }).length > 0;
  const isReportType = filter === "annual" || filter === "final" || filter === "update";
  const filterName = SETTINGS_FILTERS.find((f) => f.value === filter)?.label ?? "";

  const pageCtx = useMemo(
    () => ({ filter, goToFilter, seed, onDirty, collapsed, toggleCollapsed, expandBlock }),
    [filter, goToFilter, seed, onDirty, collapsed, toggleCollapsed, expandBlock]
  );

  return (
    <SettingsPageContext.Provider value={pageCtx}>
      <div className="flex flex-col min-h-full bg-background">
        <div className="bg-neutral-950 text-white px-8 h-32 flex flex-col justify-center">
          <h1 className="t-title-banner">Settings</h1>
          <p className="text-neutral-400 text-sm mt-2">
            Manage the CRAF&apos;d Secretariat admin account
          </p>
        </div>

        {/* The one filter: sticky, so it stays in reach while scrolling */}
        <div className="sticky top-0 z-30 bg-background/95 backdrop-blur border-b px-8 py-3">
          <div role="radiogroup" aria-label="Settings filter" className="inline-flex flex-wrap rounded-lg border bg-card p-1">
            {SETTINGS_FILTERS.map((f) => {
              const active = f.value === filter;
              return (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => goToFilter(f.value)}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer",
                    active ? "bg-crafd-grey-900 text-white" : "text-crafd-grey-800 hover:bg-muted"
                  )}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>

        <div key={filter} className="flex-1 px-8 py-8 space-y-8">
          {(filter === "final" || filter === "update") && (
            <p className="text-sm text-muted-foreground">
              Saved separately. Changes to Annual report don&apos;t apply here, except items marked &lsquo;Also changes&rsquo;.
            </p>
          )}

          {/* 1. Wording */}
          {wording.length > 0 && (
            <SettingsBlock
              id="wording"
              title="Wording"
              icon={<Tag className="size-5 text-crafd-yellow-900 shrink-0" />}
              searchPlaceholder="Search labels by text or key."
              description={
                <p>
                  Override the wording shown in the {filter === "general" ? "platform" : filterName.toLowerCase()} (field names,
                  headings, instructions, placeholders). Changes apply from the next page load. Leave a field untouched to
                  keep the default. Use <span className="font-medium">Reset</span> to restore a single default or{" "}
                  <span className="font-medium">Reset all</span> to restore every default listed here.
                </p>
              }
            >
              {(ctx) => <LabelsEditor filter={filter} entries={wording} ctx={ctx} editorId="wording" crossFilter />}
            </SettingsBlock>
          )}

          {/* 2. Dropdowns (dropdown lists + fixed scales, one Save) */}
          {(lists.length > 0 || scales.length > 0) && (
            <SettingsBlock
              id="dropdowns"
              title="Dropdowns"
              icon={<List className="size-5 text-crafd-yellow-900 shrink-0" />}
              searchPlaceholder="Search dropdowns or option values."
              description={
                <p>
                  Add, edit, reorder, or remove the choices in the dropdowns. Fixed scales can only be renamed. Changes
                  apply from the next page load. Renaming an option does not change values already saved on existing
                  records. Use <span className="font-medium">Reset to default</span> on a dropdown or{" "}
                  <span className="font-medium">Reset all</span> to restore every default listed here.
                </p>
              }
            >
              {(ctx) => (
                <>
                  {lists.length > 0 && <OptionsEditor filter={filter} entries={lists} ctx={ctx} editorId="options" />}
                  {scales.length > 0 && <LabelsEditor filter={filter} entries={scales} ctx={ctx} editorId="scales" />}
                </>
              )}
            </SettingsBlock>
          )}

          {/* 3. Word limits */}
          {hasLimits && (
            <SettingsBlock
              id="wordLimits"
              title="Word limits"
              icon={<Type className="size-5 text-crafd-yellow-900 shrink-0" />}
              hideModified
              description={
                <>
                  <p>
                    {filter === "prodoc"
                      ? "Set the maximum number of words for each free-text field in the project document. These limits are shared by all report types. Narrative questions added later default to 500 words."
                      : `Set the maximum number of words for each free-text field in ${filterName.toLowerCase()}s.`}
                  </p>
                  <p>
                    <span className="font-medium">Note:</span> Lowering a limit does not change existing text. Over-limit
                    text is flagged in the editor and must be shortened before the section counts as complete (and before submitting).
                  </p>
                </>
              }
            >
              {(ctx) => <WordLimitsEditor filter={filter} ctx={ctx} editorId="wordLimits" />}
            </SettingsBlock>
          )}

          {/* 4. Sections shown */}
          {(filter === "annual" || filter === "final") && (
            <SettingsBlock
              id="sections"
              title="Sections shown"
              icon={<LayoutList className="size-5 text-crafd-yellow-900 shrink-0" />}
              hideModified
              description={
                <>
                  <p>
                    Choose which sections {filterName.toLowerCase()}s show (checked = shown). Overview is always shown.
                  </p>
                  <p>
                    <span className="font-medium">Note:</span> Hiding a section removes it from the tabs, sidebar, progress,
                    completion check and PDF for this report type. Data already entered is kept.
                  </p>
                </>
              }
            >
              {(ctx) => <ReportSectionsEditor variant={filter} ctx={ctx} editorId="sections" />}
            </SettingsBlock>
          )}
          {filter === "update" && (
            <CollapsibleCard id="sections" title="Sections shown" icon={<LayoutList className="size-5 text-crafd-yellow-900 shrink-0" />}>
              <p className="text-sm text-muted-foreground">
                Which pages a project update shows is set per update type on the{" "}
                <Link href="/admin/project-updates" className="font-medium text-foreground underline underline-offset-2">
                  Project updates
                </Link>{" "}
                page.
              </p>
            </CollapsibleCard>
          )}

          {/* 5. Admin password: General only */}
          {filter === "general" && <AdminPasswordBlock />}

          {!isReportType && filter === "prodoc" && wording.length === 0 && null}
        </div>
      </div>
    </SettingsPageContext.Provider>
  );
}
