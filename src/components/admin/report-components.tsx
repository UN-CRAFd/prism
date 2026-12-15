"use client";

import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CalendarDays,
  MoreHorizontal,
  Pencil,
  Printer,
  Trash2,
} from "lucide-react";
import { cn, formatDate, projectSlug, timeAgo, shortName } from "@/lib/utils";
import { submissionDateError } from "@/lib/submission-date";
import { StatusPill } from "@/components/partner/status-pill";
import { reportStatusStyle } from "@/lib/reports";
import { optionValues, optionItems } from "@/lib/options";
import type { Report } from "@/lib/types";
import { Field, FormShell } from "@/components/admin/shared";
import {
  MAX_EXTENSION_MONTHS,
  MIN_EXTENSION_MONTHS,
  modulesToSections,
  needsMonths,
} from "@/lib/update-modules";
import { UpdateModuleMatrix } from "@/components/admin/update-module-matrix";
import { documentTitle, nextUpdateIndex } from "@/lib/project-updates";
import { StatusChangeDialog } from "@/components/ui/status-change-dialog";
import { progressSections } from "@/lib/report-sections";
import { Hint } from "@/components/ui/hint";
import { isPartnerEditable } from "@/lib/report-status";
import { reportStatusLabel } from "@/lib/status-label";
import labels from "@/lib/labels";

const YEARS = [2023, 2024, 2025, 2026];

function ChangeDateDialogUI({
  currentDate,
  startDate,
  onCancel,
  onSave,
}: {
  currentDate: string | null;
  /** The project's start date: the new date must be after it. */
  startDate?: string | null;
  onCancel: () => void;
  onSave: (date: string) => Promise<string | null>;
}) {
  const [value, setValue] = useState(currentDate ?? "");
  const dateError = submissionDateError(value, startDate);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (dateError) return;
    setSaving(true);
    setError(null);
    const err = await onSave(value);
    setSaving(false);
    if (err) setError(err);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onCancel}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <div
        className="relative z-10 w-full max-w-sm mx-4 rounded-xl border border-border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-6 space-y-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <CalendarDays className="size-4" />
            </span>
            <p className="mt-1.5 text-sm font-semibold text-foreground">{labels.adminUiReports.changeSubmissionDate}</p>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-foreground">{labels.adminUiReports.submissionDate}</label>
            <DateInput
              className={dateError ? "[&_input]:border-destructive [&_input]:ring-destructive/20 [&_input]:ring-[3px]" : undefined}
              value={value}
              onChange={(v) => setValue(v)}
            />
            {dateError
              ? <p className="text-xs text-destructive">{dateError}</p>
              : <p className="text-xs text-muted-foreground">{labels.adminUiReports.leaveEmptyToClear}</p>}
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 px-6 pb-5">
          <Button variant="outline" size="sm" onClick={onCancel} disabled={saving}>{labels.common.cancel}</Button>
          <Button size="sm" onClick={handleSave} disabled={saving}>{saving ? labels.common.saving : labels.adminUiReports.save}</Button>
        </div>
      </div>
    </div>
  );
}

function ChangeDateDialog({
  open,
  currentDate,
  startDate,
  onCancel,
  onSave,
}: {
  open: boolean;
  currentDate: string | null;
  startDate?: string | null;
  onCancel: () => void;
  onSave: (date: string) => Promise<string | null>;
}) {
  if (!open || typeof window === "undefined") return null;
  return createPortal(
    <ChangeDateDialogUI currentDate={currentDate} startDate={startDate} onCancel={onCancel} onSave={onSave} />,
    document.body
  );
}

export interface Project {
  id: number;
  project_title: string;
  partner_short_name: string;
  partner_long_name: string | null;
  project_start_date?: string | null;
}

export type ReportRow = Report;

export type GroupMode = "year" | "organization" | "status";

// Single neutral style; kept as a one-element array so any indexed access still works.
export const GROUP_COLORS = [
  { bg: "bg-white", border: "border-crafd-grey-100", icon: "text-crafd-grey-400", label: "text-crafd-grey-800" },
];

// Status control for the table views: the same options, confirmation dialog and
// API call as the card's "..." menu. Reports, project updates and project
// documents all share the report status model.
// Table cells shared by the Reports and Project Updates lists.
// Completion bar: yellow while the document is Open (being filled in), grey once
// it has moved on to review or is closed.
export function ReportProgressCell({ pct, open }: { pct: number; open: boolean }) {
  return (
    <div className="flex items-center gap-2 min-w-[90px]">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${open ? "bg-crafd-yellow" : "bg-crafd-grey-400"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-8 text-right text-xs tabular-nums text-muted-foreground">{pct}%</span>
    </div>
  );
}

export function ReportStatusSelect({
  report,
  onStatusChange,
}: {
  report: ReportRow;
  onStatusChange?: (id: number, status: ReportRow["status"]) => void;
}) {
  const [status, setStatus] = useState<ReportRow["status"]>(report.status);
  useEffect(() => { setStatus(report.status); }, [report.status]);
  const [pendingStatus, setPendingStatus] = useState<ReportRow["status"] | null>(null);

  async function applyStatusChange({ actorName, actorEmail, reason }: { actorName: string; actorEmail?: string; reason: string }) {
    const newStatus = pendingStatus;
    if (!newStatus) return;
    setPendingStatus(null);
    setStatus(newStatus);
    onStatusChange?.(report.id, newStatus);
    await fetch(`/api/reports/${report.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: newStatus,
        actor_name: actorName || null,
        actor_email: actorEmail || null,
        reason: reason || null,
      }),
    });
  }

  return (
    <>
      <Select value={status} onValueChange={(v) => setPendingStatus(v as ReportRow["status"])}>
        <Hint label={labels.adminUiReports.changeStatus}>
          <SelectTrigger
            className={`!h-7 w-fit shrink-0 px-2 text-xs font-semibold border rounded-full [&>svg]:size-3 [&>svg]:shrink-0 ${reportStatusStyle(status)}`}
          >
            <SelectValue />
          </SelectTrigger>
        </Hint>
        <SelectContent>
          {/* A value with no matching option stays visible (raw) so the trigger is never blank. */}
          {(optionValues("reportStatus").includes(status) ? optionValues("reportStatus") : [...optionValues("reportStatus"), status])
            .map((st) => (
              <SelectItem key={st} value={st}>{reportStatusLabel(st)}</SelectItem>
            ))}
        </SelectContent>
      </Select>
      <StatusChangeDialog
        open={pendingStatus !== null}
        fromStatus={reportStatusLabel(status)}
        toStatus={reportStatusLabel(pendingStatus)}
        onCancel={() => setPendingStatus(null)}
        onConfirm={applyStatusChange}
        people
      />
    </>
  );
}

// Completion (%) per document id, from /api/report-completion. Reports count every
// section; an update only counts the pages it unlocked (same rule as the partner
// Project Updates list). Failures read as 0 rather than breaking the page.
export function useReportCompletion(rows: { id: number; data_type?: string; unlocked_sections?: string[] }[]): Record<number, number> {
  const [completion, setCompletion] = useState<Record<number, number>>({});
  useEffect(() => {
    if (rows.length === 0) return;
    let cancelled = false;
    Promise.all(
      rows.map((row) =>
        fetch(`/api/report-completion?reportId=${row.id}`)
          .then((res) => res.json())
          .then((data: { sections?: Record<string, boolean>; completed?: number; totalSections?: number }) => {
            let done: number;
            let total: number;
            if (row.data_type === "update" && row.unlocked_sections) {
              const sections = data.sections ?? {};
              const counted = progressSections(row.unlocked_sections);
              total = counted.length;
              done = counted.filter((k) => sections[k] === true).length;
            } else {
              done = data.completed ?? 0;
              total = data.totalSections ?? 0;
            }
            return { id: row.id, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
          })
          .catch(() => ({ id: row.id, pct: 0 }))
      )
    ).then((results) => {
      if (cancelled) return;
      const c: Record<number, number> = {};
      for (const { id, pct } of results) c[id] = pct;
      setCompletion(c);
    });
    return () => { cancelled = true; };
  }, [rows]);
  return completion;
}

// Row "…" menu for the Project Reports and Project Updates tables — the same
// trigger as the Projects table's row menu. Edit changes the submission date only
// (project, type and year are fixed once a report exists). Lives in the table's
// own click-stopping cell, so using it never opens the row.
export function ReportRowMenu({
  report,
  onDelete,
  onDateChanged,
}: {
  report: ReportRow;
  onDelete: () => void;
  onDateChanged: (id: number, date: string) => void;
}) {
  const [dateOpen, setDateOpen] = useState(false);

  async function handleSaveDate(date: string): Promise<string | null> {
    if (!date) return labels.adminUiReports.submissionDateRequired;
    const res = await fetch(`/api/reports/${report.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ report_submission_date: date }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return data.error || labels.adminUiReports.updateDateFailed;
    }
    onDateChanged(report.id, date);
    setDateOpen(false);
    return null;
  }

  return (
    <>
      <DropdownMenu>
        <Hint label={labels.adminUiReports.moreActions}>
          <DropdownMenuTrigger aria-label="More actions"
            className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDateOpen(true)}>
            <Pencil />
            {labels.adminUiCommon.edit}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => window.open(`/report-print/${report.id}?auto=1`, "_blank")}>
            <Printer />
            {labels.adminUiReports.print}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>
            <Trash2 />
            {labels.adminUiCommon.delete}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ChangeDateDialog
        open={dateOpen}
        currentDate={report.report_submission_date ?? null}
        startDate={report.project_start_date}
        onCancel={() => setDateOpen(false)}
        onSave={handleSaveDate}
      />
    </>
  );
}

// The card used by the Reports grid and, with the three optional props below,
// by the Project Updates grid: an update is the same object with its own type
// badges, its own editor and its own wording. Left alone, every prop keeps the
// report behaviour it had before, so the Reports page is untouched.
export function ReportCard({
  report,
  onDelete,
  groupMode = "year",
  typeBadges,
  href,
  footerLabel = labels.adminUiReports.footerReport,
  completion = 0,
  onStatusChange,
}: {
  report: ReportRow;
  onDelete: () => void;
  groupMode?: GroupMode;
  /** Badges shown beside the partner/year one. Defaults to the report type. */
  typeBadges?: { text: string; title?: string }[];
  /** Where the card opens. Defaults to this report's editor. */
  href?: string;
  /** Small uppercase label in the footer ("Project Report" / "Project Update"). */
  footerLabel?: string;
  /** Completion percentage (0–100) for the footer progress bar. */
  completion?: number;
  /** Called after a status change is saved, so the page can keep its list in step. */
  onStatusChange?: (id: number, status: ReportRow["status"]) => void;
}) {
  const router = useRouter();
  // The /api/reports/[id]/pdf endpoint still exists but its output is not presentable
  // yet, so the Print control was pulled rather than the feature deleted.
  const [status, setStatus] = useState<ReportRow["status"]>(report.status);
  // Follow the list when the status is changed elsewhere (e.g. the table view).
  useEffect(() => { setStatus(report.status); }, [report.status]);
  const [pendingStatus, setPendingStatus] = useState<ReportRow["status"] | null>(null);
  const [submissionDate, setSubmissionDate] = useState<string | null>(report.report_submission_date ?? null);
  const [dateDialogOpen, setDateDialogOpen] = useState(false);

  async function handleSaveDate(date: string): Promise<string | null> {
    const res = await fetch(`/api/reports/${report.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ report_submission_date: date || null }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return data.error || labels.adminUiReports.updateDateFailed;
    }
    setSubmissionDate(date || null);
    setDateDialogOpen(false);
    return null;
  }

  function handleStatusChange(newStatus: ReportRow["status"]) {
    setPendingStatus(newStatus);
  }

  async function applyStatusChange({ actorName, actorEmail, reason }: { actorName: string; actorEmail?: string; reason: string }) {
    const newStatus = pendingStatus;
    if (!newStatus) return;
    setPendingStatus(null);
    setStatus(newStatus);
    onStatusChange?.(report.id, newStatus);
    await fetch(`/api/reports/${report.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: newStatus,
        actor_name: actorName || null,
        actor_email: actorEmail || null,
        reason: reason || null,
      }),
    });
  }

  const slug = projectSlug(report.project_short_name, report.project_title);
  const target = href ?? `/admin/report-editor/${slug}/${report.year}/overview`;
  const badges = typeBadges ?? [{ text: report.report_type ?? "annual" }];

  return (
    <>
    <Card
      onClick={() => router.push(target)}
      className="group rounded-xl border bg-card p-5 flex flex-col gap-3 transition-colors hover:bg-muted/30 cursor-pointer"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <p className="text-sm text-muted-foreground mb-1 uppercase">
            {groupMode === "organization" ? report.year : shortName(report.partner_short_name)}
            {badges.map((b) => (
              <span key={b.text}>
                {" · "}
                <Hint label={b.title}>
                  <span>{b.text}</span>
                </Hint>
              </span>
            ))}
          </p>
          <p className="text-lg font-semibold leading-snug">{report.project_title}</p>
        </div>
        <div className="shrink-0">
            <DropdownMenu>
              <DropdownMenuTrigger
                onClick={(e) => e.stopPropagation()}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <MoreHorizontal className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>{labels.adminUiReports.status}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent onClick={(e) => e.stopPropagation()}>
                    <DropdownMenuRadioGroup value={status} onValueChange={(v) => handleStatusChange(v as ReportRow["status"])}>
                      {optionValues("reportStatus").map((s) => (
                        <DropdownMenuRadioItem key={s} value={s}>{reportStatusLabel(s)}</DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setDateDialogOpen(true)}>
                  <CalendarDays />
                  {labels.adminUiReports.changeSubmissionDate}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                  {labels.adminUiCommon.delete}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
      </div>

      {submissionDate && (
        <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="size-3 shrink-0" />
            {labels.adminUiReports.due.replace("{date}", formatDate(submissionDate))}
          </span>
        </div>
      )}

      {/* Footer — same pattern as the Projects card: label + last edited, then
          status and progress. The whole card opens the document. */}
      <div className="mt-auto pt-3 border-t">
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{footerLabel}</p>
          {report.last_edited && (
            <Hint label={labels.adminUiReports.lastEdited.replace("{date}", formatDate(report.last_edited))}>
              <span className="text-xs text-muted-foreground">
                {labels.adminUiReports.editedAgo.replace("{ago}", timeAgo(report.last_edited))}
              </span>
            </Hint>
          )}
        </div>
        <div className="flex items-center gap-2">
          <StatusPill status={status} />
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full ${isPartnerEditable(status) ? "bg-crafd-yellow" : "bg-crafd-grey-400"} rounded-full transition-all duration-300`}
              style={{ width: `${completion}%` }}
            />
          </div>
          <span className="w-8 text-right text-xs tabular-nums text-muted-foreground">{completion}%</span>
        </div>
      </div>
    </Card>

    <ChangeDateDialog
      open={dateDialogOpen}
      currentDate={submissionDate}
      startDate={report.project_start_date}
      onCancel={() => setDateDialogOpen(false)}
      onSave={handleSaveDate}
    />

    <StatusChangeDialog
      open={pendingStatus !== null}
      fromStatus={reportStatusLabel(status)}
      toStatus={reportStatusLabel(pendingStatus)}
      onCancel={() => setPendingStatus(null)}
      onConfirm={applyStatusChange}
      people
    />
    </>
  );
}

export function CreateReportForm({
  open,
  onClose,
  projects,
  dataType,
  onRefresh,
  title,
  existing = [],
}: {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  dataType: "report" | "prodoc" | "update";
  onRefresh: () => void;
  title: string;
  /** Documents of this type that already exist, so the form can preview the
   *  name a new update will get — indexed only if its exact name is taken. */
  existing?: Pick<Report, "project_id" | "year" | "update_types" | "update_index">[];
}) {
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [projectId, setProjectId] = useState<string>("");
  const [year, setYear] = useState<string>("");
  const [submissionDate, setSubmissionDate] = useState<string>("");
  const [reportType, setReportType] = useState<string>(() => optionValues("reportType")[0] ?? "annual");
  const [projectYears, setProjectYears] = useState<number[]>([]);
  const [loadingYears, setLoadingYears] = useState(false);
  // A project update is assembled from the module matrix: the update types the
  // admin ticked (columns) and the modules the update covers (rows). The editor
  // tabs (`unlocked_sections`) are derived from the modules at submit time.
  const [updateTypes, setUpdateTypes] = useState<string[]>([]);
  const [updateModules, setUpdateModules] = useState<string[]>([]);
  // One extension length for the whole update, shared by every row that shows a
  // months field — so the Work Plan and Expenditure figures cannot disagree.
  const [updateMonths, setUpdateMonths] = useState<number | null>(null);

  // Fetch available years when project is selected
  useEffect(() => {
    if (!projectId) {
      setProjectYears([]);
      setYear("");
      return;
    }
    const loadYears = async () => {
      setLoadingYears(true);
      try {
        const res = await fetch(`/api/expenditure-budgets?projectId=${projectId}`);
        // Only real years count: a project without dates can come back with
        // null / 0 / NaN entries, which must not turn into picker options.
        const raw: unknown[] = res.ok ? ((await res.json()).years ?? []) : [];
        const valid = Array.from(
          new Set(raw.filter((y): y is number => Number.isInteger(y) && (y as number) >= 2000 && (y as number) <= 2100))
        ).sort((a, b) => a - b);
        setProjectYears(valid);
        setYear(valid.length ? String(valid[valid.length - 1]) : "");
      } catch (e) {
        console.error("Failed to load project years:", e);
      } finally {
        setLoadingYears(false);
      }
    };
    loadYears();
  }, [projectId]);

  // The name the new update will get ("2027-BR-TR-AR", or "… (2)" if the project
  // already has that exact name for the year). Preview only — the API assigns
  // it the same way (nextUpdateIndex) when the update is created.
  const updateName = useMemo(() => {
    if (dataType !== "update" || !projectId || !year || updateTypes.length === 0) return null;
    const siblings = existing.filter(
      (r) => r.project_id === Number(projectId) && r.year === Number(year)
    );
    const index = nextUpdateIndex(Number(year), updateTypes, siblings);
    return documentTitle({ data_type: "update", year: Number(year), update_types: updateTypes, update_index: index });
  }, [existing, dataType, projectId, year, updateTypes]);

  function reset() {
    setProjectId("");
    setYear("");
    setProjectYears([]);
    setSubmissionDate("");
    setReportType(optionValues("reportType")[0] ?? "annual");
    setUpdateTypes([]);
    setUpdateModules([]);
    setUpdateMonths(null);
    setFormError(null);
  }

  function handleClose() {
    reset();
    onClose();
  }

  // Every field on this form is required; Create stays disabled until all are set.
  const dateLabel = dataType === "update" ? labels.adminUiReports.dueDate : labels.adminUiReports.submissionDate;
  const hasDate = dataType === "report" || dataType === "update";
  const startDate = projects.find((p) => String(p.id) === projectId)?.project_start_date ?? null;
  const dateError = hasDate ? submissionDateError(submissionDate, startDate) : null;
  const missing = [
    !projectId && labels.adminUiReports.fieldProject,
    dataType === "report" && !reportType && labels.adminUiReports.fieldReportType,
    !year && labels.adminUiReports.fieldYear,
    hasDate && !submissionDate && dateLabel,
  ].filter((m): m is string => !!m);

  async function handleSubmit() {
    setFormError(null);
    if (!projectId) { setFormError(labels.adminUiReports.selectProjectError); return; }
    if (!year) { setFormError(labels.adminUiReports.yearRequired); return; }
    if (dateError) return;
    // The partner's pages follow from the chosen modules: each module group maps
    // to one page, and the add-ons under it pick which version that page renders.
    const derivedSections = modulesToSections(updateModules);
    if (dataType === "update") {
      if (updateModules.length === 0) {
        setFormError(labels.adminUiReports.selectModuleError);
        return;
      }
      // An extended-time-frame row without a figure would read "by XX months".
      if (
        needsMonths(updateModules) &&
        (updateMonths === null ||
          !Number.isInteger(updateMonths) ||
          updateMonths < MIN_EXTENSION_MONTHS ||
          updateMonths > MAX_EXTENSION_MONTHS)
      ) {
        setFormError(
          labels.adminUiReports.extensionLengthError
            .replace("{min}", String(MIN_EXTENSION_MONTHS))
            .replace("{max}", String(MAX_EXTENSION_MONTHS))
        );
        return;
      }
    }

    setSaving(true);
    try {
      const body: Record<string, unknown> =
        dataType === "update"
          ? { project_id: Number(projectId), year: Number(year), report_submission_date: submissionDate || null, data_type: "update", unlocked_sections: derivedSections, update_types: updateTypes, update_modules: updateModules, update_months: needsMonths(updateModules) ? updateMonths : null }
          : { project_id: Number(projectId), year: Number(year), report_submission_date: submissionDate || null, data_type: dataType, report_type: reportType };

      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || labels.adminUiReports.createFailed);
      }

      reset();
      onClose();
      onRefresh();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : labels.adminUiReports.unknownError);
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return (
    <FormShell
      title={title}
      onClose={handleClose}
      error={formError}
      saving={saving}
      editMode={false}
      onCancel={handleClose}
      onSubmit={handleSubmit}
      submitDisabled={missing.length > 0 || !!dateError}
    >
      <div className="space-y-4">
        <div className={`grid w-full gap-4 ${dataType === "prodoc" ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"}`}>
          <Field label={labels.adminUiReports.fieldProject} required>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger className="w-full [&>span]:truncate [&>span]:block">
                <SelectValue placeholder={labels.adminUiReports.selectProject} />
              </SelectTrigger>
              <SelectContent>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {shortName(p.partner_short_name)} — {p.project_title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          {dataType === "report" && (
            <Field label={labels.adminUiReports.fieldReportType} required>
              <Select value={reportType} onValueChange={setReportType}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {optionItems("reportType").map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}

          <Field label={labels.adminUiReports.fieldYear} required>
            <Select value={year} onValueChange={setYear} disabled={!projectId || loadingYears || projectYears.length === 0}>
              <SelectTrigger className="w-full"><SelectValue placeholder={loadingYears ? labels.adminUiReports.loadingYears : labels.adminUiReports.selectYear} /></SelectTrigger>
              <SelectContent>
                {projectYears.map((y) => (
                  <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {projectId && !loadingYears && projectYears.length === 0 && (
              <p className="text-xs text-muted-foreground">{labels.adminUiReports.noYearsHint}</p>
            )}
          </Field>

          {dataType === "update" && (
            <Field
              label={labels.adminUiReports.fieldName}
              hint={labels.adminUiReports.nameHint}
            >
              <Input
                className="w-full"
                value={updateName ?? ""}
                readOnly
                disabled
                placeholder={labels.adminUiReports.namePlaceholder}
              />
            </Field>
          )}

          {(dataType === "report" || dataType === "update") && (
            <Field label={dateLabel} required>
              <DateInput
                className={cn("w-full", dateError && "[&_input]:border-destructive [&_input]:ring-destructive/20 [&_input]:ring-[3px]")}
                value={submissionDate}
                onChange={(v) => setSubmissionDate(v)}
              />
              {dateError && <p className="text-xs text-destructive">{dateError}</p>}
            </Field>
          )}
        </div>

        {dataType === "update" && (
          <Field
            label={labels.adminUiReports.fieldSectionsToUnlock}
            required
            hint={labels.adminUiReports.sectionsToUnlockHint}
          >
            <UpdateModuleMatrix
              months={updateMonths}
              onMonthsChange={setUpdateMonths}
              selectedTypes={updateTypes}
              onTypesChange={setUpdateTypes}
              selectedModules={updateModules}
              onModulesChange={setUpdateModules}
            />
          </Field>
        )}
        {missing.length > 0 && (
          <p className="text-xs text-muted-foreground">{labels.adminUiReports.stillRequired.replace("{fields}", missing.join(", "))}</p>
        )}
      </div>
    </FormShell>
  );
}
