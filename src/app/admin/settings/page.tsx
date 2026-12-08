"use client";

export const dynamic = "force-dynamic";

import { useEffect, useState } from "react";
import { KeyRound, Loader2, CheckCircle2, AlertCircle, Tag, List, Type, LayoutList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LabelsEditor } from "@/components/admin/labels-editor";
import { OptionsEditor } from "@/components/admin/options-editor";
import { usePendingController, reloadingAfterSave } from "@/components/admin/pending-edits";
import { registerLabelVariantOverrides } from "@/lib/labels";
import { registerOptionVariantOverrides } from "@/lib/options";
import { WordLimitsEditor } from "@/components/admin/word-limits-editor";
import { ReportSectionsEditor } from "@/components/admin/report-sections-editor";
import { PASSWORD_RULES, passwordPolicyError } from "@/lib/password-policy";
import { SETTINGS_TABS, PRODOC_ONLY_OPTION_GROUPS, type ReportVariant, type SettingsTab } from "@/lib/report-variant";
import { cn } from "@/lib/utils";

export default function AdminSettingsPage() {
  // Which report type's copy of the labels / options / word limits is edited.
  const [variant, setVariant] = useState<SettingsTab>("annual");
  // Each tab's editors stay mounted once opened, so unsaved edits survive switching tabs; "Save & apply"
  // saves the pending edits of every tab (see components/admin/pending-edits.tsx).
  const [visited, setVisited] = useState<Set<SettingsTab>>(new Set<SettingsTab>(["annual"]));
  const labelCtl = usePendingController("/api/admin/settings/labels", registerLabelVariantOverrides,
    "Could not read the stored labels; nothing was saved.", "Failed to save labels");
  const optionCtl = usePendingController("/api/admin/settings/options", registerOptionVariantOverrides,
    "Could not read the stored options; nothing was saved.", "Failed to save options");
  const pendingTotal = labelCtl.total + optionCtl.total;
  // Leaving or reloading the page with unsaved edits: the browser asks first (not for the reload after a save).
  useEffect(() => {
    if (pendingTotal === 0) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (reloadingAfterSave.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pendingTotal]);
  const tabPending = (tab: SettingsTab) => (labelCtl.counts[tab] ?? 0) + (optionCtl.counts[tab] ?? 0);
  // The open tab is kept in the URL (?tab=), so the page that reloads after saving the main set comes back
  // to it. Links such as /admin/settings?open=implementingOrganizations open the project document tab.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab");
    const open = params.get("open");
    const initial = SETTINGS_TABS.some((t) => t.value === tab) ? (tab as SettingsTab)
      : open && PRODOC_ONLY_OPTION_GROUPS.includes(open) ? "prodoc" : null;
    if (initial) { setVariant(initial); setVisited((prev) => new Set(prev).add(initial)); }
  }, []);
  const selectTab = (tab: SettingsTab) => {
    setVariant(tab);
    setVisited((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
    const params = new URLSearchParams(window.location.search);
    params.set("tab", tab);
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
  };
  // Label search pushed to another tab when opened from "Also found in" (n changes on every click).
  const [labelSeed, setLabelSeed] = useState<{ tab: SettingsTab; text: string; n: number } | undefined>(undefined);
  const variantLabel = SETTINGS_TABS.find((v) => v.value === variant)?.label ?? "";
  const isProdocTab = variant === "prodoc";
  const appliesTo = isProdocTab
    ? "Changes apply to the project document (items marked “Also used in the annual report” change it too)"
    : `Changes apply to ${variantLabel.toLowerCase()}s only`;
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
    <div className="flex flex-col min-h-full bg-background">
      <div className="bg-neutral-950 text-white px-8 h-32 flex flex-col justify-center">
        <h1 className="t-title-banner">Settings</h1>
        <p className="text-neutral-400 text-sm mt-2">
          Manage the CRAF&apos;d Secretariat admin account
        </p>
      </div>

      <div className="flex-1 px-8 py-8 space-y-8">
        {/* Change admin password — heading above a single compact row */}
        <form onSubmit={handleSubmit} className="rounded-xl border bg-card p-6">
          <div className="flex items-center gap-3 mb-4">
            <KeyRound className="size-5 text-crafd-yellow-900 shrink-0" />
            <h2 className="t-heading-section">Change admin password</h2>
          </div>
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

        {/* ── Platform settings: not tied to a report type (no switch) ── */}
        <section className="space-y-6">
          <div className="border-b pb-2">
            <h2 className="t-heading-section">Platform settings</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Wording and dropdowns used across the platform (admin pages, home pages, statuses). Everything for the project document (wording, dropdowns, word limits) is under Report forms › Project document.
            </p>
          </div>

          {/* Interface labels (left) + Dropdown options (right) */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 items-start">
            <div className="rounded-xl border bg-card p-6">
              <div className="flex items-center gap-3 mb-1">
                <Tag className="size-5 text-crafd-yellow-900 shrink-0" />
                <h2 className="t-heading-section">Interface labels</h2>
              </div>
              <p className="text-sm text-muted-foreground mb-6">
                Override the platform&apos;s user-facing text (field names, headings, instructions, placeholders)
                outside the report forms. Changes apply from the next page load. Leave a field untouched to keep
                the default. Use <span className="font-medium">Reset</span> to restore a single default or{" "}
                <span className="font-medium">Reset all</span> to clear every platform override (report form
                wording is not affected).
              </p>
              <LabelsEditor scope="platform" />
            </div>

            <div className="rounded-xl border bg-card p-6">
              <div className="flex items-center gap-3 mb-1">
                <List className="size-5 text-crafd-yellow-900 shrink-0" />
                <h2 className="t-heading-section">Dropdown options</h2>
              </div>
              <p className="text-sm text-muted-foreground mb-6">
                Add, edit, reorder, or remove the choices in the platform&apos;s dropdowns (statuses, report
                types, project fields, and more). Changes apply from the next page load. Renaming an option
                does not change values already saved on existing records. Use{" "}
                <span className="font-medium">Reset to default</span> on a dropdown or{" "}
                <span className="font-medium">Reset all</span> to restore the platform originals (report form
                dropdowns are not affected).
              </p>
              <OptionsEditor scope="platform" />
            </div>
          </div>
        </section>

        {/* ── Report forms: one copy per report type (switch) ── */}
        <section className="space-y-6">
          <div className="border-b pb-2">
            <h2 className="t-heading-section">Report forms</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Wording, dropdowns, word limits and sections of the report forms. Each report type has its own copy.
            </p>
          </div>

          {/* Report sections shown per report type (not affected by the switch below) */}
          <div className="rounded-xl border bg-card p-6">
            <div className="flex items-center gap-3 mb-1">
              <LayoutList className="size-5 text-crafd-yellow-900 shrink-0" />
              <h2 className="t-heading-section">Report sections</h2>
            </div>
            <p className="text-sm text-muted-foreground mb-1">
              Choose which sections annual and final reports show (checked = shown). Overview is
              always shown. Project update pages are chosen per update type in the update-module
              matrix.
            </p>
            <p className="text-sm text-muted-foreground mb-6">
              <span className="font-medium">Note:</span> Hiding a section removes it from the tabs,
              sidebar, progress, completion check and PDF for that report type. Data already entered
              is kept.
            </p>
            <ReportSectionsEditor />
          </div>

          {/* Report type switch: drives the labels / options / word-limits cards below */}
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium" id="settings-variant-label">Settings for:</span>
            <div
              role="radiogroup"
              aria-labelledby="settings-variant-label"
              className="inline-flex rounded-lg border bg-card p-1"
            >
              {SETTINGS_TABS.map((v) => {
                const active = v.value === variant;
                return (
                  <button
                    key={v.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => selectTab(v.value)}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer",
                      active
                        ? "bg-crafd-grey-900 text-white"
                        : "text-crafd-grey-800 hover:bg-muted"
                    )}
                  >
                    {v.label}
                    {tabPending(v.value) > 0 && (
                      <span
                        className="ml-1.5 inline-flex items-center gap-1 align-middle text-xs"
                        title={`${tabPending(v.value)} unsaved ${tabPending(v.value) === 1 ? "change" : "changes"}`}
                      >
                        <span className="size-2 rounded-full bg-crafd-yellow-400" aria-hidden />
                        <span className={active ? "text-white" : "text-crafd-grey-800"}>{tabPending(v.value)}</span>
                        <span className="sr-only">unsaved</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Interface labels (left) + Dropdown options (right) */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 items-start">
            <div className="rounded-xl border bg-card p-6">
              <div className="flex items-center gap-3 mb-1">
                <Tag className="size-5 text-crafd-yellow-900 shrink-0" />
                <h2 className="t-heading-section">Interface labels</h2>
                <span className="text-xs text-muted-foreground">{variantLabel}</span>
              </div>
              <p className="text-sm text-muted-foreground mb-6">
                {isProdocTab
                  ? "Override the wording of the project document (field names, headings, instructions, placeholders)."
                  : "Override the wording of the report form (field names, headings, instructions, placeholders)."}
                {" "}{appliesTo}, from the next page load. Leave a field untouched to keep the default.
                Use <span className="font-medium">Reset</span> to restore a single default or{" "}
                <span className="font-medium">Reset all</span> to clear every override listed here.
                {variant === "annual" && " Labels marked “Also used in the project document” are shared with it."}
              </p>
              {SETTINGS_TABS.filter((t) => visited.has(t.value)).map((t) => (
                <div key={t.value} hidden={t.value !== variant}>
                  <LabelsEditor
                    scope={t.value === "prodoc" ? "prodoc" : "report"}
                    variant={t.value === "prodoc" ? "annual" : t.value}
                    controller={labelCtl}
                    seed={labelSeed}
                    onOpenVariant={(v, s) => { selectTab(v); setLabelSeed({ tab: v, text: s, n: (labelSeed?.n ?? 0) + 1 }); }}
                  />
                </div>
              ))}
            </div>

            <div className="rounded-xl border bg-card p-6">
              <div className="flex items-center gap-3 mb-1">
                <List className="size-5 text-crafd-yellow-900 shrink-0" />
                <h2 className="t-heading-section">Dropdown options</h2>
                <span className="text-xs text-muted-foreground">{variantLabel}</span>
              </div>
              <p className="text-sm text-muted-foreground mb-6">
                Add, edit, reorder, or remove the choices in the {isProdocTab ? "project document" : "report form"}&apos;s dropdowns.
                {" "}{appliesTo}, from the next page load. Renaming an option does not change values
                already saved on existing records. Use{" "}
                <span className="font-medium">Reset to default</span> on a dropdown or{" "}
                <span className="font-medium">Reset all</span> to restore the originals listed here.
              </p>
              {SETTINGS_TABS.filter((t) => visited.has(t.value)).map((t) => (
                <div key={t.value} hidden={t.value !== variant}>
                  <OptionsEditor
                    scope={t.value === "prodoc" ? "prodoc" : "report"}
                    variant={t.value === "prodoc" ? "annual" : t.value}
                    controller={optionCtl}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Word limits: per report type; the Project document tab holds the project document's limits */}
          <div className="rounded-xl border bg-card p-6">
            <div className="flex items-center gap-3 mb-1">
              <Type className="size-5 text-crafd-yellow-900 shrink-0" />
              <h2 className="t-heading-section">Word limits</h2>
              <span className="text-xs text-muted-foreground">{variantLabel}</span>
            </div>
            <p className="text-sm text-muted-foreground mb-1">
              {isProdocTab
                ? "Set the maximum number of words for each free-text field in the project document. These limits are shared by all report types. Narrative questions added later default to 500 words."
                : <>Set the maximum number of words for each free-text field in {variantLabel.toLowerCase()}s. {appliesTo}. The project document limits are on the Project document tab.</>}
            </p>
            <p className="text-sm text-muted-foreground mb-6">
              <span className="font-medium">Note:</span> Lowering a limit does not change existing
              text. Over-limit text is flagged in the editor and must be shortened before the
              section counts as complete (and before submitting).
            </p>
            {isProdocTab
              ? <WordLimitsEditor key="prodoc" scope="prodoc" />
              : <WordLimitsEditor key={variant} scope="report" variant={variant as ReportVariant} />}
          </div>
        </section>
      </div>
    </div>
  );
}
