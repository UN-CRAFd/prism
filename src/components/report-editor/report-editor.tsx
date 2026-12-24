"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { ReadOnlyProvider } from "@/components/ui/read-only-context";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Loader2, FileQuestion, Lock, AlertTriangle, Printer } from "lucide-react";
import { cn, projectSlug } from "@/lib/utils";
import labels from "@/lib/labels";
import { formatInstruction } from "@/lib/format-instruction";
import { hasModule } from "@/lib/update-modules";
import { WorkplanPartnerEditor, WorkplanInstruction } from "@/components/workplan-grid";
import { useUndoHistory } from "@/components/report-editor/use-undo-history";
import { SectionTableEditor, buildSectionSpecs } from "@/components/section-table-editor";
import { ExpenditurePartnerEditor, fetchBudgetOverspent } from "@/components/expenditure-grid";
import { ReviewSubmitPage } from "@/components/review-submit-page";
import { useAutosave, AutosaveIndicator, type SaveState } from "@/components/autosave";
import { LoadingState } from "@/components/admin/shared";
import { reportSectionsFor, isSectionHidden, editorTabFor } from "@/lib/report-sections";
import { reportVariant } from "@/lib/report-variant";
import { budgetShownToPartner } from "@/lib/budget-visibility";
import { useReportVariant } from "@/lib/use-report-variant";
import { useErrorToast } from "@/components/ui/error-toast";
import type { EditorFirstPaint } from "@/lib/editor-first-paint";
import { CommentsProvider, ItemComments } from "@/components/report-editor/comments-context";
import type { Report } from "@/lib/types";
import { DOC_ID_PARAM, documentPath, documentTitle, reportingPeriod, resolveDocument } from "@/lib/project-updates";
import { updatePagesFor } from "@/lib/update-sections";
import { JustificationSection } from "@/components/report-editor/sections/justification-section";
import { HactSection } from "@/components/report-editor/sections/hact-section";
import { ContributorMatrix, TRANSFERS_MATRIX_CONFIG, COMPLEMENTARY_MATRIX_CONFIG } from "@/components/report-editor/contributor-matrix";
import {
  EMPTY_OVERVIEW,
  type Survey,
  type RowState,
  type OverviewData,
  type Risk,
  type RiskState,
  type IndicatorMatrixRow,
  type IndicatorRecord,
  type IndicatorState,
} from "@/components/report-editor/types";
import { OverviewSection } from "@/components/report-editor/sections/overview-section";
import { PeriodChip } from "@/components/report-editor/period-chip";
import { SurveysSection } from "@/components/report-editor/sections/surveys-section";
import { RiskSection } from "@/components/report-editor/sections/risk-section";
import { IndicatorsSection } from "@/components/report-editor/sections/indicators-section";
import { TestimonialsSection } from "@/components/report-editor/sections/testimonials-section";
import { useReportLock } from "@/components/report-editor/use-report-lock";
import { MptfoProjectLine } from "@/components/mptfo-project-line";
import { Hint } from "@/components/ui/hint";
import { isPartnerEditable, isFinalStatus } from "@/lib/report-status";
import { SectionNavBar } from "@/components/ui/section-nav-bar";
import { ownerValueOf, ownerToApi } from "@/components/risk-owner";
import { ReviewActions } from "@/components/admin/review-actions";

// Fixed view-only sentence, chosen by status VALUE (not the admin-editable label).
function viewOnlyText(status: string | null | undefined, noun: string): string {
  if (status === "Under Review") return labels.reportUi.viewOnlyUnderReview.replace("{noun}", noun);
  if (status === "Closed" || status === "Approved") return labels.reportUi.viewOnlyApproved.replace("{noun}", noun);
  return labels.reportUi.viewOnly.replace("{noun}", noun);
}

function toSlug(r: Report): string {
  return projectSlug(r.project_short_name, r.project_title);
}

// Quant tables that scroll inside their own bounded box with a frozen column
// header (rather than scrolling with the whole page). The section fills the
// leftover height so the header stays pinned while the body scrolls.
// Budget (expenditure) is deliberately absent: like the ProDoc Budget tab, the
// whole page scrolls rather than the table inside a fixed-height box.
// Transfers to Implementing Partners and Complementary Funding live inside the
// Funding & Expenditure tab (below the budget table), so that tab scrolls with the page too.
const FILL_HEIGHT_SECTIONS = new Set(["workplan", "indicators"]);

export interface ReportEditorProps {
  // "partner" filters reports to the logged-in partner and is editable;
  // "admin" shows every report and (with forceReadOnly) is a read-only mirror.
  mode?: "partner" | "admin";
  forceReadOnly?: boolean;
  basePath?: string;
  dataType?: "report" | "update";
  /** Variant + tab-instruction texts worked out on the server (lib/editor-first-paint.ts), so the
   *  first paint — before the report has loaded — is the same on the server and in the browser. */
  firstPaint?: EditorFirstPaint;
}

export function ReportEditor({
  mode = "partner",
  forceReadOnly = false,
  basePath = "/partner",
  dataType = "report",
  firstPaint,
}: ReportEditorProps = {}) {
  const { user } = useAuth();
  const params = useParams<{ project: string; year: string; section: string }>();
  const searchParams = useSearchParams();
  const confirm = useConfirm();
  const router = useRouter();


  const [reports, setReports] = useState<Report[]>([]);
  const [reportId, setReportId] = useState<number | null>(null);
  const [loadingReports, setLoadingReports] = useState(true);

  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [rowStates, setRowStates] = useState<Record<number, RowState>>({});
  const [loadingSurveys, setLoadingSurveys] = useState(false);

  const [overview, setOverview] = useState<OverviewData>(EMPTY_OVERVIEW);
  const [overviewDirty, setOverviewDirty] = useState(false);
  const [loadingOverview, setLoadingOverview] = useState(false);

  const [risks, setRisks] = useState<Risk[]>([]);
  const [riskStates, setRiskStates] = useState<Record<number, RiskState>>({});
  const [loadingRisk, setLoadingRisk] = useState(false);

  // Past-year risk history (prodoc baseline + updated values per report year).

  // Risks are report-scoped and can be added here; editing and deleting their
  // core (admin-owned) fields is the ProDoc editor's job.
  const [newRiskName, setNewRiskName] = useState("");
  const [newRiskDescription, setNewRiskDescription] = useState("");
  const [newRiskCategory, setNewRiskCategory] = useState<string[]>([]);
  const [addingRisk, setAddingRisk] = useState(false);

  const [indicatorRows, setIndicatorRows] = useState<IndicatorMatrixRow[]>([]);
  const [indicatorYears, setIndicatorYears] = useState<number[]>([]);
  const [indicatorCurrentYear, setIndicatorCurrentYear] = useState<number | null>(null);
  const [indicatorReportType, setIndicatorReportType] = useState<string | null>(null);
  const [indicatorRecords, setIndicatorRecords] = useState<IndicatorRecord[]>([]);
  const [indicatorStates, setIndicatorStates] = useState<Record<number, IndicatorState>>({});
  const [loadingIndicators, setLoadingIndicators] = useState(false);
  // Admin: other documents of this project holding data per standard indicator (greys out remove).
  const [otherDocsWithData, setOtherDocsWithData] = useState<Record<number, string[]>>({});
  const { toast, showToast } = useErrorToast();

  // Undo / redo over the parent-managed section edits. History is per section
  // visit (reset when the section or report changes, inside the hook).
  const scheduleRef = useRef<(() => void) | undefined>(undefined);
  const { pushCommand } = useUndoHistory({
    resetKeys: [reportId, params.section],
    onAfterApply: () => scheduleRef.current?.(),
  });

  // Every section autosaves. The child editors (list sections, expenditure,
  // workplan) report their save state up via onSaveStateChange; the parent-managed
  // sections (surveys, overview, risk, indicators) drive the autosave hook below.
  const [childSaveState, setChildSaveState] = useState<SaveState>("idle");

  // ── Which document is open ────────────────────────────────────────────────
  //
  // `?u=<id>` pins it exactly. Several updates can share a project and year, so
  // the path {project}/{year} alone is ambiguous and would resolve to whichever
  // row the API happened to return first.
  //
  // The id is honoured ONLY when it belongs to this project+year, so a stale or
  // hand-edited id can never silently open someone else's document — it falls
  // through to the path match. The fallback is sorted, not "first found", so an
  // un-pinned URL always lands on the year's original (un-indexed) update rather
  // than varying with row order.
  const candidates = useMemo(
    () => reports.filter((r) => toSlug(r) === params.project && String(r.year) === params.year),
    [reports, params.project, params.year]
  );
  const pinnedId = Number(searchParams.get(DOC_ID_PARAM));
  const selectedReport = useMemo(
    () => resolveDocument(candidates, pinnedId),
    [candidates, pinnedId]
  );

  // The update this editor is showing, if any — its selected modules decide both
  // which pages exist and which version each one renders.
  const activeUpdate = dataType === "update" ? selectedReport : undefined;

  // Annual report, final report or project update: each has its own copy of the
  // report-form wording, dropdowns, word limits and (reports) visible sections
  // (lib/report-variant.ts). Switched in while this document is open.
  const variant = selectedReport ? reportVariant(dataType, selectedReport.report_type) : null;
  useReportVariant(variant);

  // Built once per variant so the labels the specs read reflect admin overrides
  // (see buildSectionSpecs); identity stays stable across re-renders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sectionSpecs = useMemo(() => buildSectionSpecs(), [variant]);

  // For updates: pages come from UPDATE_SECTIONS (which includes the update-only
  // Justification and HACT pages), narrowed to the ones this update unlocked.
  // For reports: REPORT_SECTIONS minus those hidden for this report type in
  // Admin › Settings.
  const sections = useMemo(() => {
    if (dataType !== "update") return reportSectionsFor(variant ?? "annual");
    const unlocked = activeUpdate?.unlocked_sections ?? [];
    return updatePagesFor(unlocked);
  }, [dataType, activeUpdate, variant]);

  // ── What this document is called ───────────────────────────────────────────
  // The editor serves reports and project updates from the same component, so
  // every line that names the document reads it from here rather than saying
  // "report" regardless. Reports keep their exact wording: substituting
  // `docNoun` back in reproduces the original strings character for character.
  const isUpdateDoc = dataType === "update";
  const docNoun = isUpdateDoc ? labels.reportUi.nounUpdate : labels.reportUi.nounReport;
  const docNounCap = isUpdateDoc ? labels.reportUi.nounUpdateCap : labels.reportUi.nounReportCap;
  const docNounArticle = isUpdateDoc ? labels.reportUi.articleUpdate : labels.reportUi.articleReport;
  const bannerTitle = isUpdateDoc ? labels.partnerEditor.updateTitle : labels.partnerEditor.title;

  const defaultSection = sections[0]?.value ?? "overview";

  // Transfers sits inside the Budget tab: always on reports, and on updates
  // only when the "+ transfers to implementing partners" add-on was chosen.
  const showTransfers = dataType !== "update" || hasModule(activeUpdate?.update_modules, "transfers");
  // Complementary Funding sits below Transfers on the same page. Reports: unless hidden in
  // Admin › Settings. Updates: only when the complementary module was chosen. The budget grid
  // itself shows on updates only when the update has the Budget module (an update with just
  // Complementary Funding gets the page with that subsection only).
  const showComplementary = dataType === "update"
    ? (activeUpdate?.unlocked_sections ?? []).includes("complementary")
    : !isSectionHidden(variant ?? "annual", "complementary");
  // Tab instruction text. Until the report has loaded, it comes from the server-provided first
  // paint (same string on server and client); afterwards from the live labels, switched to the variant.
  const instructionText = (key: string): string | null | undefined =>
    !selectedReport && firstPaint
      ? firstPaint.tabInstructions[key]
      : (labels.tabInstructions as Record<string, unknown>)[key] as string | undefined;
  // One info Notice for a Funding & Expenditure part, from that part's own instruction.
  const partInstruction = (key: string) => {
    const t = instructionText(key);
    return typeof t === "string" && t.trim() !== "" ? <Notice variant="info">{formatInstruction(t)}</Notice> : null;
  };
  // The budget table is hidden from partners when the admin switch says so: off by default on Final
  // Reports, on by default on Annual Reports (lib/budget-visibility.ts). Admins always see it.
  const isFinalReportDoc = dataType !== "update" && selectedReport?.report_type === "final";
  const isAnnualReportDoc = dataType !== "update" && !!selectedReport && selectedReport.report_type !== "final";
  const budgetSwitchField = isFinalReportDoc ? "show_final_budget" : "show_annual_budget";
  const budgetSwitchOn = !!selectedReport && budgetShownToPartner(selectedReport);
  const budgetHiddenFromPartner = !!selectedReport && mode !== "admin" && !budgetShownToPartner(selectedReport);
  const showBudget = !budgetHiddenFromPartner && (dataType !== "update" || (activeUpdate?.unlocked_sections ?? []).includes("expenditure"));
  async function toggleBudgetSwitch() {
    if (!reportId) return;
    const next = !budgetSwitchOn;
    const apply = (v: boolean) => setReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, [budgetSwitchField]: v } : r)));
    apply(next);
    const res = await fetch("/api/expenditure", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportId, [budgetSwitchField]: next }),
    }).catch(() => null);
    if (!res || !res.ok) {
      apply(!next);
      const err = res ? await res.json().catch(() => ({})) : {};
      setError((err as { error?: string }).error || labels.common.saveFailed);
    }
  }

  // Keep-alive: each section mounts once and is hidden via the `hidden` attribute
  // rather than being unmounted on tab switch. visitedRef tracks which sections have
  // been mounted at least once. setMountTick forces a re-render after the ref grows.
  const visitedRef = useRef<Set<string>>(new Set([params.section ?? defaultSection]));
  const [, setMountTick] = useState(0);

  // Every tab opens at the top. Sections are kept alive (hidden, not unmounted),
  // so the page scroller — and any table's own scroll box inside the section —
  // would otherwise keep the position left from the previous visit.
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    root.scrollTo({ top: 0 });
    root.querySelectorAll<HTMLElement>('[class*="overflow-"]').forEach((el) => {
      if (el.scrollTop > 0) el.scrollTop = 0;
    });
  }, [params.section]);


  const [error, setError] = useState<string | null>(null);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sectionCompletion, setSectionCompletion] = useState<Record<string, boolean> | null>(null);
  // How many things each section still needs (Review & Submit's section buttons).
  const [sectionCounts, setSectionCounts] = useState<Record<string, number>>({});

  const loadSurveys = useCallback(async (id: number) => {
    setLoadingSurveys(true);
    setError(null);
    try {
      const res = await fetch(`/api/surveys?reportId=${id}`);
      if (!res.ok) throw new Error(labels.reportUi.loadSurveysFailed);
      const data: Survey[] = await res.json();
      setSurveys(data);
      const states: Record<number, RowState> = {};
      for (const s of data) {
        states[s.id] = { assessment: s.assessment, context: s.context ?? "", dirty: false };
      }
      setRowStates(states);
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.reportUi.unknownError);
    } finally {
      setLoadingSurveys(false);
    }
  }, []);

  const loadOverview = useCallback(async (id: number) => {
    setLoadingOverview(true);
    setError(null);
    try {
      const res = await fetch(`/api/overview?reportId=${id}`);
      if (!res.ok) throw new Error(labels.reportUi.loadOverviewFailed);
      const data = await res.json();
      if (data) {
        setOverview({
          project_title: data.project_title ?? "",
          mptfo_project_number: data.mptfo_project_number ?? "",
          organization_name: data.organization_name ?? "",
          organization_short_name: data.organization_short_name ?? "",
          organization_website: data.organization_website ?? "",
          grant_size_usd: data.grant_size_usd != null ? String(data.grant_size_usd) : "",
          participating_organizations: Array.isArray(data.participating_organizations) ? data.participating_organizations : [],
          implementing_partners: Array.isArray(data.implementing_partners) ? data.implementing_partners : [],
          geographic_scope: data.geographic_scope ?? "",
          report_submission_date: data.report_submission_date?.slice(0, 10) ?? "",
          project_start_date: data.project_start_date?.slice(0, 10) ?? "",
          project_duration_months: data.project_duration_months != null ? String(data.project_duration_months) : "",
          end_date: data.end_date?.slice(0, 10) ?? "",
          authorized: data.authorized ?? false,
        });
      }
      setOverviewDirty(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.reportUi.unknownError);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadRisk = useCallback(async (id: number) => {
    setLoadingRisk(true);
    setError(null);
    try {
      const res = await fetch(`/api/risk?reportId=${id}`);
      if (!res.ok) throw new Error(labels.reportUi.loadRisksFailed);
      const data: Risk[] = await res.json();
      setRisks(data);
      const states: Record<number, RiskState> = {};
      for (const r of data) {
        states[r.id] = {
          risk_name: r.risk_name,
          risk_description: r.risk_description ?? "",
          risk_category: r.risk_category ?? [],
          updated_likelihood: r.updated_likelihood,
          updated_impact: r.updated_impact,
          updated_mitigation: r.updated_mitigation ?? "",
          project_revision: r.project_revision,
          risk_status: r.risk_status ?? null,
          risk_owner: ownerValueOf(r.effective_owner_org),
          dirty: false,
        };
      }
      setRiskStates(states);
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.reportUi.unknownError);
    } finally {
      setLoadingRisk(false);
    }
  }, []);

  const loadIndicators = useCallback(async (id: number) => {
    setLoadingIndicators(true);
    setError(null);
    try {
      const res = await fetch(`/api/indicator-data?reportId=${id}&matrix=1`);
      if (!res.ok) throw new Error(labels.reportUi.loadIndicatorsFailed);
      const data: {
        years: number[];
        currentYear: number | null;
        reportType: string | null;
        records: IndicatorRecord[];
        rows: IndicatorMatrixRow[];
      } = await res.json();
      setIndicatorRows(data.rows);
      setIndicatorYears(data.years);
      setIndicatorCurrentYear(data.currentYear);
      setIndicatorReportType(data.reportType ?? null);
      setIndicatorRecords(data.records ?? []);
      const states: Record<number, IndicatorState> = {};
      for (const row of data.rows) {
        const cell = data.currentYear != null ? row.byYear[data.currentYear] : undefined;
        states[row.currentLineId] = {
          baseline_value: row.baseline_value ?? "",
          baseline_year: row.baseline_year != null ? String(row.baseline_year) : "",
          target_value: row.target_value ?? "",
          target_year: row.target_year != null ? String(row.target_year) : "",
          achieved_value: cell?.achieved_value ?? "",
          status: cell?.status ?? null,
          comment: cell?.comment ?? "",
          dirty: false,
        };
      }
      setIndicatorStates(states);
      if (mode === "admin") {
        fetch(`/api/indicator-data?reportId=${id}&usage=1`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d: Record<number, string[]> | null) => { if (d) setOtherDocsWithData(d); })
          .catch(() => {});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.reportUi.unknownError);
    } finally {
      setLoadingIndicators(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Admin: remove a standard indicator from this project (its ProDoc and every report / update).
  // The server refuses with a message naming the documents when any of them holds data.
  async function removeStandardIndicator(row: IndicatorMatrixRow) {
    if (!await confirm({
      message: labels.indicators.removeStandardConfirm,
      confirmLabel: labels.indicators.removeStandardButton,
      variant: "default",
    })) return;
    setError(null);
    try {
      const res = await fetch(`/api/indicator-data?id=${row.currentLineId}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        // Normally prevented by the greyed-out button; the server is the safety net.
        showToast(body?.error ?? labels.indicators.removeFailed);
        if (reportId != null) await loadIndicators(reportId);
        return;
      }
      if (reportId != null) await loadIndicators(reportId);
    } catch {
      setError(labels.indicators.removeFailed);
    }
  }

  const fetchCompletion = useCallback(async (id: number) => {
    try {
      const res = await fetch(`/api/report-completion?reportId=${id}`);
      if (!res.ok) return;
      const data: { sections: Record<string, boolean>; counts?: Record<string, number> } = await res.json();
      setSectionCompletion(data.sections);
      setSectionCounts(data.counts ?? {});
    } catch {
      // don't block submit on transient network errors
    }
  }, []);

  // Load reports once per project/year
  useEffect(() => {
    if (!user) return;
    setLoadingReports(true);
    setReportId(null);
    fetch(`/api/reports?data_type=${dataType}`)
      .then((r) => r.json())
      .then((all: Report[]) => {
        const list = Array.isArray(all) ? all : [];
        setReports(list);
        // Same resolver the rest of the editor uses. This one decides `reportId`,
        // which every section's data fetch keys off — matching on project+year
        // here would load a sibling update's content behind the right tabs.
        const match = resolveDocument(
          list.filter((r) => toSlug(r) === params.project && String(r.year) === params.year),
          Number(searchParams.get(DOC_ID_PARAM))
        );
        if (match) {
          setReportId(match.id);
          setOverview({
            project_title: match.project_title || "",
            mptfo_project_number: match.mptfo_project_number || "",
            organization_name: match.partner_long_name || "",
            organization_short_name: match.partner_short_name || "",
            organization_website: match.organization_website || "",
            grant_size_usd: match.grant_size_usd != null ? String(match.grant_size_usd) : "",
            participating_organizations: [],
            implementing_partners: [],
            geographic_scope: match.geographic_scope || "",
            report_submission_date: match.report_submission_date?.slice(0, 10) || "",
            project_start_date: match.project_start_date?.slice(0, 10) || "",
            project_duration_months: match.project_duration_months != null ? String(match.project_duration_months) : "",
            end_date: match.end_date?.slice(0, 10) ?? "",
            authorized: false,
          });
        }
      })
      .catch(() => {})
      .finally(() => setLoadingReports(false));
  // Re-resolves when the pin changes too, so switching between two updates of
  // the same year actually reloads the content rather than just the tabs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, params.project, params.year, searchParams.get(DOC_ID_PARAM)]);

  // Load all parent-managed section data once per report (not per section switch).
  // With keep-alive, all four sections are mounted before the user visits them so
  // their data must be available up-front. Config-driven list sections and the
  // transfer/complementary matrices load their own data inside their child components.
  useEffect(() => {
    if (!reportId) return;
    setChildSaveState("idle");
    // Reset visited sections for the new report so old-report tab state is discarded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    visitedRef.current = new Set([params.section ?? "overview"]);
    setMountTick((t) => t + 1);
    loadSurveys(reportId);
    loadOverview(reportId);
    loadRisk(reportId);
    loadIndicators(reportId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId, loadSurveys, loadOverview, loadRisk, loadIndicators, reports]);

  useEffect(() => {
    if (!reportId) return;
    fetchCompletion(reportId);
  }, [reportId, params.section, fetchCompletion]);

  // Reset section-specific UI state on section change so that forms left open
  // on one section (e.g. "Add risk") do not reappear when returning to it.
  useEffect(() => {
    setSubmitError(null);
    setAddingRisk(false);
    setNewRiskName("");
    setNewRiskCategory([]);
    setChildSaveState("idle");
  }, [params.section]);

  // Track visited sections and pre-mount background tabs one at a time so the
  // first visible section stays on the critical path.
  useEffect(() => {
    if (!reportId) return;
    visitedRef.current.add(params.section);
    const unvisited = sections.map((s) => s.value).filter((k) => !visitedRef.current.has(k));
    if (!unvisited.length) return;
    let i = 0;
    const scheduleNext = () => {
      if (i >= unvisited.length) return;
      const fn = () => {
        visitedRef.current.add(unvisited[i]);
        i++;
        setMountTick((t) => t + 1);
        scheduleNext();
      };
      if (typeof requestIdleCallback !== "undefined") {
        requestIdleCallback(fn, { timeout: 300 });
      } else {
        setTimeout(fn, 50);
      }
    };
    scheduleNext();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.section, reportId]);

  function handleSectionChange(section: string) {
    if (!selectedReport || section === params.section) return;
    router.push(documentPath(basePath, selectedReport, toSlug(selectedReport), section));
  }

  async function handleSubmit() {
    if (!selectedReport || !reportId) return;
    const ok = await confirm({
      title: labels.reportUi.submitTitle.replace("{noun}", docNoun),
      message:
        labels.reportUi.submitMessage.replace("{noun}", docNoun),
      confirmLabel: labels.reviewPage.submitButton,
      cancelLabel: labels.common.cancel,
      variant: "default",
    });
    if (!ok) return;

    setSubmitLoading(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/report-submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ report_id: reportId }),
      });
      const data = await res.json() as { error?: string };
      if (!res.ok) {
        setSubmitError(data.error ?? labels.reportUi.submitFailed.replace("{noun}", docNoun));
      } else {
        setReports((prev) =>
          prev.map((r) => (r.id === reportId ? { ...r, status: "Under Review" } : r))
        );
        await confirm({
          acknowledgement: true,
          title: labels.reportUi.submittedTitle.replace("{Noun}", docNounCap),
          message:
            labels.reportUi.submittedMessage.replace("{noun}", docNoun),
          confirmLabel: labels.reportUi.ok,
        });
      }
    } catch {
      setSubmitError(labels.reportUi.submitFailedRetry.replace("{noun}", docNoun));
    } finally {
      setSubmitLoading(false);
    }
  }

  // ── Autosave for the parent-managed sections ──────────────────────────────
  // Saves every dirty item across surveys / overview / risk / indicators, so an
  // in-flight edit is never dropped when the user switches section before it
  // fires. A dirty flag is only cleared if the content is unchanged since the
  // snapshot, so edits made during the network round-trip survive.
  const overviewRef = useRef<OverviewData>(overview);
  useEffect(() => { overviewRef.current = overview; }, [overview]);

  const flushParent = async () => {
    if (!reportId) return;
    const dirtySurveys = surveys.filter((s) => rowStates[s.id]?.dirty);
    const surveySnap = new Map(dirtySurveys.map((s) => [s.id, JSON.stringify({ a: rowStates[s.id].assessment, c: rowStates[s.id].context })]));
    const dirtyRisks = risks.filter((r) => riskStates[r.id]?.dirty);
    const riskSnap = new Map(dirtyRisks.map((r) => [r.id, JSON.stringify({ n: riskStates[r.id].risk_name, d: riskStates[r.id].risk_description, c: riskStates[r.id].risk_category, ul: riskStates[r.id].updated_likelihood, ui: riskStates[r.id].updated_impact, m: riskStates[r.id].updated_mitigation, p: riskStates[r.id].project_revision, s: riskStates[r.id].risk_status, o: riskStates[r.id].risk_owner })]));
    // Rows the server rewrote for 'unchanged' risks (see the risk PATCH below).
    const copiedByServer = new Map<number, Risk>();
    const dirtyInd = indicatorRows.filter((r) => indicatorStates[r.currentLineId]?.dirty);
    const indSnap = new Map(dirtyInd.map((r) => [r.currentLineId, JSON.stringify(indicatorStates[r.currentLineId])]));
    const saveOverview = overviewDirty;
    const overviewSnap = JSON.stringify(overview);

    const ok = async (r: Response) => {
      if (!r.ok) {
        const errData = await r.json().catch(() => ({}));
        throw new Error(errData.error || labels.common.saveFailed);
      }
    };
    try {
      await Promise.all([
        ...dirtySurveys.map((s) => {
          const st = rowStates[s.id];
          return fetch("/api/surveys", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: s.id, assessment: st.assessment, context: st.context || null }) }).then(ok);
        }),
        ...dirtyRisks.map((r) => {
          const st = riskStates[r.id];
          const patch: Record<string, unknown> = { id: r.id, updated_likelihood: st.updated_likelihood, updated_impact: st.updated_impact, updated_mitigation: st.updated_mitigation || null, project_revision: st.project_revision };
          if (r.source_risk_id === null) {
            patch.risk_name = st.risk_name; patch.risk_description = st.risk_description || null; patch.risk_category = st.risk_category;
            // Only a changed owner is sent (carried-over risks read theirs from the origin risk).
            if (st.risk_owner !== ownerValueOf(r.effective_owner_org)) patch.risk_owner_org = ownerToApi(st.risk_owner);
          }
          else patch.risk_status = st.risk_status;
          return fetch("/api/risk", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).then(async (res) => {
            await ok(res);
            // 'unchanged': the server copied the previous likelihood / impact and cleared the
            // mitigation (ignoring the values sent above) — keep its row to show those.
            if (st.risk_status === "unchanged") copiedByServer.set(r.id, await res.json());
          });
        }),
        ...dirtyInd.map((r) => {
          const st = indicatorStates[r.currentLineId];
          return fetch("/api/indicator-data", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
            id: r.currentLineId,
            baseline_value: st.baseline_value || null,
            baseline_year: st.baseline_year || null,
            target_value: st.target_value || null,
            target_year: st.target_year || null,
            achieved_value: st.achieved_value || null,
            status: st.status,
            comment: st.comment || null,
          }) }).then(ok);
        }),
        ...(saveOverview ? [fetch("/api/overview", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reportId, authorized: overview.authorized }) }).then(ok)] : []),
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.common.saveFailed);
      throw e;
    }

    if (dirtySurveys.length) setRowStates((prev) => {
      const n = { ...prev };
      for (const s of dirtySurveys) { const cur = prev[s.id]; if (cur && JSON.stringify({ a: cur.assessment, c: cur.context }) === surveySnap.get(s.id)) n[s.id] = { ...cur, dirty: false }; }
      return n;
    });
    if (dirtyRisks.length) setRiskStates((prev) => {
      const n = { ...prev };
      for (const r of dirtyRisks) {
        const cur = prev[r.id];
        if (cur && JSON.stringify({ n: cur.risk_name, d: cur.risk_description, c: cur.risk_category, ul: cur.updated_likelihood, ui: cur.updated_impact, m: cur.updated_mitigation, p: cur.project_revision, s: cur.risk_status }) === riskSnap.get(r.id)) {
          // Unedited since the save: not dirty again. For an 'unchanged' risk, take the
          // server's copied values straight into state (no updateRisk, so no re-save).
          const copy = copiedByServer.get(r.id);
          n[r.id] = copy
            ? { ...cur, updated_likelihood: copy.updated_likelihood, updated_impact: copy.updated_impact, updated_mitigation: copy.updated_mitigation ?? "", dirty: false }
            : { ...cur, dirty: false };
        }
      }
      return n;
    });
    if (dirtyInd.length) setIndicatorStates((prev) => {
      const n = { ...prev };
      for (const r of dirtyInd) { const cur = prev[r.currentLineId]; if (cur && JSON.stringify(cur) === indSnap.get(r.currentLineId)) n[r.currentLineId] = { ...cur, dirty: false }; }
      return n;
    });
    if (saveOverview && JSON.stringify(overviewRef.current) === overviewSnap) setOverviewDirty(false);
  };

  const parentAutosave = useAutosave(flushParent);
  useEffect(() => { scheduleRef.current = parentAutosave.schedule; }, [parentAutosave.schedule]);

  // Flush any pending parent-managed edit when navigating away from the editor.
  useEffect(() => () => { parentAutosave.flushNow(); }, [parentAutosave.flushNow]);

  function updateRow(id: number, patch: Partial<RowState>) {
    pushMapEdit(setRowStates, rowStates, id, patch, { dirty: true });
  }

  // The data-use agreement (reports.authorized), ticked on Review & Submit.
  // Saved straight away, like the ProDoc's, then the ticks are refreshed.
  async function handleAgreedChange(next: boolean) {
    if (!reportId) return;
    setOverview((prev) => ({ ...prev, authorized: next }));
    const res = await fetch("/api/overview", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportId, authorized: next }),
    }).catch(() => null);
    if (!res?.ok) {
      setOverview((prev) => ({ ...prev, authorized: !next }));
      setError(labels.reportUi.agreementSaveFailed);
      return;
    }
    fetchCompletion(reportId).then(() => window.dispatchEvent(new Event("prism:completion-changed")));
  }

  function updateRisk(id: number, patch: Partial<RiskState>) {
    pushMapEdit(setRiskStates, riskStates, id, patch, { dirty: true });
  }

  // Resolves true once the risk was created, so the section can close its draft row.
  // `assessment` (the draft row's likelihood / impact) is written onto the new risk
  // exactly as the table's own likelihood / impact selects do: into riskStates as
  // updated_likelihood / updated_impact with dirty = true, which autosave then sends
  // as a PATCH to /api/risk. (Calling updateRisk right after the create would read a
  // stale riskStates, so the entry is built here, where the created risk is known.)
  async function handleRiskAdd(assessment?: { updated_likelihood: number | null; updated_impact: number | null }, owner?: string): Promise<boolean> {
    if (!newRiskName.trim() || !reportId) return false;
    setAddingRisk(true);
    setError(null);
    try {
      const res = await fetch("/api/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId,
          risk_name: newRiskName,
          risk_description: newRiskDescription || null,
          risk_category: newRiskCategory,
          ...(owner !== undefined ? { risk_owner_org: ownerToApi(owner) } : {}),
        }),
      });
      if (!res.ok) throw new Error(labels.risk.addFailed);
      const created: Risk = await res.json();
      setRisks((prev) => [...prev, created]);
      setRiskStates((prev) => ({
        ...prev,
        [created.id]: {
          risk_name: created.risk_name,
          risk_description: created.risk_description ?? "",
          risk_category: created.risk_category ?? [],
          updated_likelihood: assessment?.updated_likelihood ?? created.updated_likelihood,
          updated_impact: assessment?.updated_impact ?? created.updated_impact,
          updated_mitigation: created.updated_mitigation ?? "",
          project_revision: created.project_revision,
          risk_status: null, // risks added in this report have no status
          risk_owner: ownerValueOf(created.effective_owner_org),
          dirty: assessment != null,
        },
      }));
      if (assessment) parentAutosave.schedule();
      setNewRiskName("");
      setNewRiskDescription("");
      setNewRiskCategory([]);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.reportUi.unknownError);
      return false;
    } finally {
      setAddingRisk(false);
    }
  }

  async function handleRiskDelete(id: number) {
    const ok = await confirm({
      title: labels.risk.removeTitle,
      message: labels.risk.removeMessage,
      confirmLabel: labels.risk.removeConfirm,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/risk?id=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(labels.risk.deleteFailed);
      setRisks((prev) => prev.filter((r) => r.id !== id));
      setRiskStates((prev) => { const n = { ...prev }; delete n[id]; return n; });
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.reportUi.unknownError);
    }
  }

  function updateIndicator(id: number, patch: Partial<IndicatorState>) {
    pushMapEdit(setIndicatorStates, indicatorStates, id, patch, { dirty: true });
  }

  // A single-field edit on a keyed-state map. Captures the before/after values so
  // undo restores the previous value (re-flagged dirty so autosave persists it)
  // and redo re-applies. `dirty` is the section's dirty flag(s).
  function pushMapEdit<T extends object>(
    setMap: Dispatch<SetStateAction<Record<number, T>>>,
    current: Record<number, T>,
    id: number,
    patch: Partial<T>,
    dirty: Partial<T>,
  ) {
    const before = current[id];
    const after = { ...before, ...patch, ...dirty } as T;
    setMap({ ...current, [id]: after });
    pushCommand({
      undo: () => setMap((m) => ({ ...m, [id]: { ...before, ...dirty } as T })),
      redo: () => setMap((m) => ({ ...m, [id]: after })),
    });
    parentAutosave.schedule();
  }

  // Put the id in the URL whenever it is missing or wrong, so sharing, reloading
  // and the back button all land on the document actually being shown. Only for
  // documents that need pinning — report and prodoc URLs stay as they are.
  useEffect(() => {
    if (!selectedReport || selectedReport.data_type !== "update" || !params.section) return;
    if (selectedReport.id === pinnedId) return;
    router.replace(
      documentPath(basePath, selectedReport, toSlug(selectedReport), params.section)
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedReport?.id, pinnedId, params.section]);

  // Redirect to the first available section if the current one isn't on this
  // document (not unlocked on an update; hidden for this report type).
  // Review & Submit isn't in `sections`; its own effect (below) decides
  // whether it exists.
  useEffect(() => {
    if (!selectedReport || sections.length === 0) return;
    if (params.section && params.section !== "review" && !sections.find((s) => s.value === params.section)) {
      // A section that now lives inside another tab (old Complementary link) opens that tab.
      const host = sections.find((s) => s.value === editorTabFor(params.section));
      router.replace(documentPath(basePath, selectedReport, toSlug(selectedReport), (host ?? sections[0]).value));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataType, selectedReport, sections, params.section]);

  // Status → who can edit:
  //   Open / Partner Review → admin + partner
  //   Under Review          → admin only (partner is read-only)
  //   Closed                → no one
  // Partners may edit ONLY in the partner-editable statuses (an unknown status
  // locks them, matching the server); admins are locked only by Closed/Approved.
  // (forceReadOnly still wins as an explicit override.)
  const statusReadOnly =
    forceReadOnly ||
    (!!selectedReport &&
      (mode !== "admin"
        ? !isPartnerEditable(selectedReport.status)
        : isFinalStatus(selectedReport.status)));

  const { phase, holder, noteEdit, startEditing, isReadOnlyByLock } = useReportLock({
    reportId,
    enabled: !statusReadOnly && reportId != null,
  });

  const readOnly = statusReadOnly || isReadOnlyByLock;
  const sectionLoading =
    params.section === "surveys" ? loadingSurveys :
    params.section === "overview" ? loadingOverview :
    params.section === "risk" ? loadingRisk :
    params.section === "indicators" ? loadingIndicators : false;
  const notFound = !loadingReports && !selectedReport;

  // ── Review & Submit ───────────────────────────────────────────────────────
  // The last tab, as on the ProDoc: incomplete sections (with how much is left
  // in each), the data-use agreement, print, feedback and Submit. It is available
  // in every status; Submit itself is only enabled while the document is open
  // (Open / Partner Review).
  const submitOpen = isPartnerEditable(selectedReport?.status);
  const reviewSection = { value: "review", get label() { return labels.sections.review; } };
  const navSections: { value: string; label: string }[] = [...sections, reviewSection];

  // Budget overspent (categories or indirect support costs): checked from the
  // saved figures whenever Review & Submit is opened.
  // Display only: it marks the Funding & Expenditure item on Review & Submit but never makes the
  // section incomplete, removes its tick or blocks Submit.
  const [budgetOver, setBudgetOver] = useState(false);
  useEffect(() => {
    if (params.section !== "review" || !reportId || budgetHiddenFromPartner || !sections.some((s) => s.value === "expenditure")) { setBudgetOver(false); return; }
    let cancelled = false;
    fetchBudgetOverspent(reportId).then((v) => { if (!cancelled) setBudgetOver(v); }).catch(() => {});
    return () => { cancelled = true; };
  }, [params.section, reportId, sections, budgetHiddenFromPartner]);

  // Overview is left out: its only requirement is the agreement, which sits on
  // Review & Submit itself.
  const incompleteForReview =
    sectionCompletion !== null
      ? sections
          .filter((s) => s.value !== "overview" && sectionCompletion[s.value] === false)
          .map((s) => ({
            value: s.value,
            label: s.label,
            count: sectionCounts[s.value],
            overspent: s.value === "expenditure" && budgetOver && !budgetHiddenFromPartner,
          }))
      : [];

  // The parent-managed sections drive `parentAutosave`; the rest report up via
  // `childSaveState`. The top-bar indicator shows whichever owns the active tab.
  const parentManaged = ["surveys", "overview", "risk", "indicators"].includes(params.section);
  const displaySaveState = parentManaged ? parentAutosave.state : childSaveState;

  const prevSaveStateRef = useRef<SaveState | null>(null);
  useEffect(() => {
    if (displaySaveState === "saved" && prevSaveStateRef.current !== "saved" && reportId)
      // After a save only (not on load / section change): tell the sidebar, which
      // keeps its own copy of the ticks, to refetch.
      fetchCompletion(reportId).then(() => window.dispatchEvent(new Event("prism:completion-changed")));
    prevSaveStateRef.current = displaySaveState;
  }, [displaySaveState, reportId, fetchCompletion]);

  // Wire noteEdit so the inactivity clock resets whenever a save begins.
  useEffect(() => {
    if (parentAutosave.state === "saving") noteEdit();
  }, [parentAutosave.state, noteEdit]);

  useEffect(() => {
    if (phase === "lock-error") setError(labels.reportUi.lockCheckFailed);
  }, [phase]);

  function handleChildSaveStateChange(state: SaveState) {
    setChildSaveState(state);
    if (state === "saving") noteEdit();
  }

  // Sections whose table freezes its column header inside a bounded scroll box.
  const fillHeight = FILL_HEIGHT_SECTIONS.has(params.section);

  const currentSection = navSections.find((s) => s.value === params.section) ?? null;

  const nextSection = (() => {
    const i = navSections.findIndex((s) => s.value === params.section);
    return i >= 0 && i < navSections.length - 1 ? navSections[i + 1] : null;
  })();

  const prevSection = (() => {
    const i = navSections.findIndex((s) => s.value === params.section);
    return i > 0 ? navSections[i - 1] : null;
  })();

  const canSubmit =
    mode !== "admin" &&
    isPartnerEditable(selectedReport?.status) &&
    user?.organization?.toLowerCase() === selectedReport?.partner_short_name?.toLowerCase();

  return (
    <CommentsProvider reportId={reportId} enabled={reportId != null} readOnly={mode !== "admin"} role={mode === "admin" ? "admin" : "partner"} editable={mode === "admin" || !statusReadOnly}>
    <div className="flex flex-col h-full bg-background">

      {/* Top bar */}
      <div className="bg-neutral-950 text-white px-8 min-h-32 py-4 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0 flex-1">
          {/* Title, then the page locator under it: document type › project.
              The section itself is named by the headline on the page (below),
              not up here — tabs that look alike are told apart by that headline. */}
          {selectedReport ? (
            <>
              {(() => {
                const title = documentTitle(selectedReport);
                const period = reportingPeriod({ ...selectedReport, data_type: dataType });
                // With the period shown, the title's year is redundant: drop it
                // ("Annual Report 2024" → "Annual Report", "2026-BR" → "BR").
                const shownTitle = period ? title.replace(/^\d{4}-| \d{4}(?= \(|$)/, "") : title;
                return (
                  <div className="flex items-center gap-3 min-w-0">
                    <h1 className="t-title-banner capitalize truncate min-w-0">{shownTitle}</h1>
                    {period && (
                      // Info chip: hover / focus shows what the dates mean, a click or
                      // tap pins the tooltip open (labels.reportUi.reportingPeriodTooltip).
                      <PeriodChip period={period} isUpdate={dataType === "update"} />
                    )}
                  </div>
                );
              })()}
              <Hint label={selectedReport.project_title}>
                <p className="text-neutral-400 text-sm mt-1 truncate">
                  {selectedReport.partner_short_name}
                  <span className="mx-1">›</span>
                  <span className="text-neutral-200">{selectedReport.project_title}</span>
                </p>
              </Hint>
              <MptfoProjectLine number={selectedReport.mptfo_project_number} />
            </>
          ) : (
            <h1 className="t-title-banner">{bannerTitle}</h1>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {reportId && !sectionLoading && !notFound && (
            <AutosaveIndicator tone="dark" idleAsSaved state={displaySaveState} />
          )}
          {/* Hidden on Review & Submit, which has its own Print button. */}
          {reportId && params.section !== "review" && (
            <Button size="sm" className="on-dark h-9 shrink-0"
              onClick={() => window.open(`/report-print/${reportId}?auto=1`, "_blank")}>
              <Printer className="size-4 mr-1.5" />
              {labels.reportUi.print}
            </Button>
          )}


        </div>
      </div>


      {/* Content — the workplan fills the leftover height and scrolls inside its
          own box (single scroller, frozen header); every other tab scrolls here. */}
      <div ref={contentRef} className={cn("flex-1 px-8 py-6", fillHeight ? "flex flex-col min-h-0 overflow-hidden" : "overflow-auto")}>
        {/* Page headline: the section's name, big, so tabs that look alike
            (e.g. Achievements and Partnerships) can't be confused. */}
        {currentSection && !notFound && (
          <h2 className="text-2xl font-bold text-neutral-900 mb-4 shrink-0">{currentSection.label}</h2>
        )}

        {error && (
          <Notice variant="error" className="mb-4">
            {error}
          </Notice>
        )}
        {toast}

        {statusReadOnly && !sectionLoading && !notFound && (
          <Notice variant="status" icon={<Lock />} className="mb-4">
            {viewOnlyText(selectedReport?.status, isUpdateDoc ? labels.reportUi.nounProjectUpdate : labels.reportUi.nounReport)} {labels.reportUi.contactSecretariat}
          </Notice>
        )}

        {/* Tab instructions — always shown, below the view-only banner when there is one. The Overview
            has one for Annual and Final Reports, not for Project Updates. */}
        {/* Funding & Expenditure and Testimonials show each part's own instruction under its heading. */}
        {!(params.section === "overview" && dataType === "update") && params.section !== "testimonials" && params.section !== "expenditure" && !notFound && (() => {
          // A final report asks a different risk question (did it occur? what did you do?),
          // so it has its own instruction.
          const instructionVariant = selectedReport ? variant : (firstPaint?.variant ?? null);
          const instructionKey = params.section === "risk" && instructionVariant === "final" ? "riskFinal" : params.section;
          const instruction = instructionText(instructionKey);
          return typeof instruction === "string" && instruction.trim() !== "" ? (
            <Notice variant="info" className="mb-4">
              {params.section === "workplan" ? <WorkplanInstruction text={instruction} /> : formatInstruction(instruction)}
            </Notice>
          ) : null;
        })()}

        {/* Lock acquisition in progress */}
        {!statusReadOnly && reportId && phase === "acquiring" && (
          <Notice variant="neutral" icon={<Loader2 className="animate-spin" />} className="mb-4">
            {labels.reportUi.checkingLock}
          </Notice>
        )}

        {/* Editing session ended due to inactivity */}
        {!statusReadOnly && reportId && phase === "timed-out" && (
          <Notice
            variant="status"
            icon={<Lock />}
            className="mb-4"
            action={<Button size="sm" variant="outline" onClick={startEditing}>{labels.reportUi.startEditing}</Button>}
          >
            {labels.reportUi.sessionEnded}
          </Notice>
        )}

        {/* Another session holds the lock */}
        {!statusReadOnly && reportId && phase === "blocked" && holder && (
          <Notice variant="status" icon={<Lock />} className="mb-4">
            <b>{holder.name}</b>{" "}{labels.reportUi.lockHeldBy.replace("{noun}", docNoun)}
          </Notice>
        )}

        {/* Lock just freed — user must click to claim it */}
        {!statusReadOnly && reportId && phase === "available" && (
          <Notice
            variant="success"
            className="mb-4"
            action={<Button size="sm" variant="outline" onClick={startEditing}>{labels.reportUi.startEditing}</Button>}
          >
            {labels.reportUi.lockAvailable.replace("{noun}", docNoun)}
          </Notice>
        )}

        {/* Inactivity warning — lock will expire in ~1 minute */}
        {!statusReadOnly && reportId && phase === "warning" && (
          <Notice
            variant="status"
            icon={<AlertTriangle />}
            className="mb-4"
            action={<Button size="sm" variant="outline" onClick={noteEdit}>{labels.reportUi.keepEditing}</Button>}
          >
            {labels.reportUi.sessionWarning}
          </Notice>
        )}

        {/* Section-level comment thread — mirrors the prodoc editor. Placed outside
            the read-only fieldset so admins can comment on Under Review reports and
            partners can still confirm on a locked one. ItemComments self-hides when
            there are no comments and the user cannot create them. */}
        {reportId && !sectionLoading && !notFound && params.section !== "review" && (
          <div className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
            {mode === "admin" && <span>{labels.reportUi.commentOnSection}</span>}
            <ItemComments section={params.section} itemId={null} />
          </div>
        )}

        {/* Two complementary read-only mechanisms cover the whole section view:
            (1) the disabled <fieldset> natively locks every native control inside
            (input, textarea, button) while keeping scrolling and text selection;
            (2) <ReadOnlyProvider> locks every Radix Select AND DropdownMenu in the
            subtree — those portalled triggers are NOT reliably disabled by
            fieldset[disabled] (a Chromium/WebKit quirk, worse still if the fieldset
            is display:flex), so without it dropdowns like the workplan status,
            survey assessment, indicator status or the complementary linked-activities
            menu would stay live on a closed report. Together they mean no per-control
            readOnly threading is needed for the standard controls. The fieldset also
            stays at its default (block) display for the same cascade reason — the
            workplan's flex layout lives on the inner wrapper. */}
        <ReadOnlyProvider readOnly={readOnly}>
        <fieldset disabled={readOnly} className={cn("min-w-0 border-0 p-0 m-0", fillHeight && "flex-1 min-h-0")}>
        <div className={cn("min-w-0", fillHeight && "flex flex-col h-full min-h-0")}>
        {notFound ? (
          <div className="flex flex-col items-center justify-center h-64 gap-3 text-muted-foreground">
            <FileQuestion className="size-10 opacity-30" />
            <p className="text-sm">{params.project ? (isUpdateDoc ? labels.partnerEditor.updateNotFound : labels.partnerEditor.notFound) : labels.reportUi.selectDocument.replace("{article}", docNounArticle)}</p>
          </div>
        ) : loadingReports ? (
          <div className="flex items-center justify-center py-20 gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> {labels.common.loading}
          </div>

        ) : (
          <>
            {/* Parent-managed: surveys, overview, risk, indicators */}
            {visitedRef.current.has("surveys") && (
              <div hidden={params.section !== "surveys"}>
                {loadingSurveys && surveys.length === 0 ? (
                  <LoadingState />
                ) : (
                  <SurveysSection surveys={surveys} rowStates={rowStates} updateRow={updateRow} />
                )}
              </div>
            )}

            {visitedRef.current.has("overview") && (
              <div hidden={params.section !== "overview"}>
                {loadingOverview ? (
                  <LoadingState />
                ) : (
                  <OverviewSection
                    overview={overview}
                    documentName={selectedReport ? documentTitle(selectedReport) : undefined}
                    updateTypes={activeUpdate?.update_types}
                    readOnly={statusReadOnly}
                    isUpdate={dataType === "update"}
                  />
                )}
              </div>
            )}

            {visitedRef.current.has("risk") && (
              <div hidden={params.section !== "risk"}>
                {loadingRisk && risks.length === 0 ? (
                  <LoadingState />
                ) : (
                  <RiskSection
                    risks={risks}
                    riskStates={riskStates}
                    reportYear={selectedReport?.year ?? 0}
                    projectId={selectedReport?.project_id ?? null}
                    isAdmin={mode === "admin"}
                    isFinal={variant === "final"}
                    newRiskName={newRiskName}
                    setNewRiskName={setNewRiskName}
                    newRiskDescription={newRiskDescription}
                    setNewRiskDescription={setNewRiskDescription}
                    newRiskCategory={newRiskCategory}
                    setNewRiskCategory={setNewRiskCategory}
                    addingRisk={addingRisk}
                    handleRiskAdd={handleRiskAdd}
                    updateRisk={updateRisk}
                    handleRiskDelete={handleRiskDelete}
                  />
                )}
              </div>
            )}

            {visitedRef.current.has("indicators") && (
              <div hidden={params.section !== "indicators"} className={cn(fillHeight && "flex flex-col flex-1 min-h-0")}>
                {loadingIndicators && indicatorRows.length === 0 ? (
                  <LoadingState />
                ) : (
                  <IndicatorsSection
                    indicatorRows={indicatorRows}
                    indicatorYears={indicatorYears}
                    indicatorCurrentYear={indicatorCurrentYear}
                    indicatorReportType={indicatorReportType}
                    indicatorRecords={indicatorRecords}
                    isUpdate={dataType === "update"}
                    indicatorStates={indicatorStates}
                    updateIndicator={updateIndicator}
                    isAdmin={mode === "admin"}
                    onRemoveStandard={mode === "admin" && !readOnly ? removeStandardIndicator : undefined}
                    otherDocsWithData={otherDocsWithData}
                    currentDocLabel={selectedReport ? documentTitle(selectedReport) : undefined}
                    autoSyncStatus={!!selectedReport && isPartnerEditable(selectedReport.status)}
                    fillHeight={fillHeight}
                  />
                )}
              </div>
            )}

            {/* Child-managed: testimonials, sectionSpecs, workplan, expenditure (+ transfers, complementary) */}
            {visitedRef.current.has("testimonials") && reportId && (
              <div hidden={params.section !== "testimonials"}>
                <TestimonialsSection reportId={reportId} readOnly={readOnly} onSaveStateChange={handleChildSaveStateChange} pushCommand={pushCommand} />
              </div>
            )}

            {Object.keys(sectionSpecs).map((sectionKey) =>
              visitedRef.current.has(sectionKey) && reportId ? (
                <div key={sectionKey} hidden={params.section !== sectionKey}>
                  <SectionTableEditor
                    reportId={reportId}
                    spec={sectionSpecs[sectionKey]}
                    onSaveStateChange={handleChildSaveStateChange}
                    commentSection={sectionKey}
                    pushCommand={pushCommand}
                  />
                </div>
              ) : null
            )}

            {visitedRef.current.has("workplan") && reportId && selectedReport && (
              <div hidden={params.section !== "workplan"} className={cn(fillHeight && "flex flex-col flex-1 min-h-0")}>
                {/* No version banner: the grid shows which version it is by
                    being it — with the "+ extended time frame" module it simply
                    carries the extra quarter columns the extension buys. */}
                <WorkplanPartnerEditor
                  reportId={reportId}
                  onSaveStateChange={handleChildSaveStateChange}
                  fillHeight
                  readOnly={readOnly}
                  isAdmin={mode === "admin"}
                  pushCommand={pushCommand}
                />
              </div>
            )}

            {visitedRef.current.has("expenditure") && reportId && (
              <div hidden={params.section !== "expenditure"} className={cn(fillHeight && "flex flex-col flex-1 min-h-0")}>
                {showBudget && (
                  <div className="space-y-4">
                    {(isFinalReportDoc || isAnnualReportDoc) && mode === "admin" && (
                      <div
                        role="switch"
                        aria-checked={budgetSwitchOn}
                        tabIndex={0}
                        onClick={toggleBudgetSwitch}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleBudgetSwitch(); } }}
                        className="inline-flex cursor-pointer select-none items-center gap-2 text-xs text-crafd-grey-800"
                      >
                        <span className={cn("relative inline-block h-5 w-9 shrink-0 rounded-full border transition-colors", budgetSwitchOn ? "border-crafd-yellow-600 bg-crafd-yellow-400" : "border-crafd-grey-200 bg-crafd-grey-100")}>
                          <span className={cn("absolute top-0.5 size-3.5 rounded-full bg-white shadow transition-all", budgetSwitchOn ? "left-[18px]" : "left-0.5")} />
                        </span>
                        {labels.reportUi.showFinalBudget}
                      </div>
                    )}
                    <h3 className="t-heading-editor">{labels.sections.expenditure}</h3>
                    {partInstruction("expenditure")}
                    <ExpenditurePartnerEditor
                      reportId={reportId}
                      onSaveStateChange={handleChildSaveStateChange}
                      fillHeight={fillHeight}
                    />
                  </div>
                )}
                {/* Transfers to Implementing Partners — part of the Budget tab, below
                    the budget table. Reports always carry it; a project update only
                    when its modules include the Budget "+ transfers" add-on. */}
                {showTransfers && (
                  <div className={cn("space-y-4", showBudget && "mt-10")}>
                    <h3 className="t-heading-editor">{labels.sections.transfers}</h3>
                    {partInstruction("transfers")}
                    <ContributorMatrix
                      reportId={reportId}
                      projectId={reports.find((r) => r.id === reportId)?.project_id ?? null}
                      config={TRANSFERS_MATRIX_CONFIG}
                      pushCommand={pushCommand}
                      onSaveStateChange={handleChildSaveStateChange}
                      onError={setError}
                    />
                  </div>
                )}
                {/* Complementary Funding — below Transfers; its data and comments keep the
                    "complementary" key. */}
                {showComplementary && (
                  <div className={cn("space-y-4", (showBudget || showTransfers) && "mt-10")}>
                    <h3 className="t-heading-editor">{labels.sections.complementary}</h3>
                    {partInstruction("complementary")}
                    <ContributorMatrix
                      reportId={reportId}
                      projectId={reports.find((r) => r.id === reportId)?.project_id ?? null}
                      config={COMPLEMENTARY_MATRIX_CONFIG}
                      pushCommand={pushCommand}
                      onSaveStateChange={handleChildSaveStateChange}
                      onError={setError}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Update-only pages. Structure in place, fields still to build. */}
            {visitedRef.current.has("justification") && reportId && (
              <div hidden={params.section !== "justification"}>
                <JustificationSection
                  reportId={reportId}
                  updateTypes={activeUpdate?.update_types}
                  readOnly={readOnly}
                  onSaveStateChange={handleChildSaveStateChange}
                />
              </div>
            )}

            {visitedRef.current.has("hact") && reportId && (
              <div hidden={params.section !== "hact"}>
                <HactSection
                  reportId={reportId}
                  isAdmin={mode === "admin"}
                  readOnly={readOnly}
                  onSaveStateChange={handleChildSaveStateChange}
                />
              </div>
            )}

            {/* Fallback for unknown sections */}
            {params.section && !navSections.find((s) => s.value === params.section) && !(params.section in sectionSpecs) && (
              <div className="flex flex-col items-center justify-center h-64 gap-3 text-muted-foreground">
                <FileQuestion className="size-8 opacity-30" />
                <p className="text-sm">{labels.partnerEditor.sectionNotFound}</p>
              </div>
            )}
          </>
        )}
        </div>
        </fieldset>
        </ReadOnlyProvider>

        {/* Review & Submit sits outside the read-only fieldset so Print and
            Feedback work in the admin mirror and while another session holds
            the lock; the agreement and Submit carry their own guards. */}
        {visitedRef.current.has("review") && reportId && selectedReport && !notFound && !loadingReports && (
          <div hidden={params.section !== "review"}>
            <ReviewSubmitPage
              documentKind={isUpdateDoc ? "update" : selectedReport.report_type === "final" ? "final" : "annual"}
              incomplete={incompleteForReview}
              overBudgetItem={budgetOver && !budgetHiddenFromPartner && sectionCompletion?.expenditure === true
                ? sections.find((s) => s.value === "expenditure") ?? undefined
                : undefined}
              checking={sectionCompletion === null}
              onGoTo={handleSectionChange}
              agreed={overview.authorized}
              onAgreedChange={handleAgreedChange}
              agreementEditable={submitOpen && !readOnly && mode !== "admin"}
              onPrint={() => window.open(`/report-print/${reportId}?auto=1`, "_blank")}
              nextSteps={isUpdateDoc ? labels.reviewPage.nextStepsUpdate : labels.reviewPage.nextStepsReport}
              submit={{
                open: submitOpen,
                allowed: canSubmit && !readOnly,
                notAllowedNote: mode !== "admin" && !submitOpen
                  ? selectedReport?.status === "Closed"
                    ? (isUpdateDoc ? labels.reportUi.submitClosedUpdate : labels.reportUi.submitClosed)
                    : (isUpdateDoc ? labels.reportUi.submitUnderReviewUpdate : labels.reportUi.submitUnderReview)
                  : canSubmit && isReadOnlyByLock
                  ? labels.reportUi.submitBlockedByLock.replace("{noun}", docNoun)
                  : labels.reportUi.submitPartnerOnly.replace("{noun}", isUpdateDoc ? labels.reportUi.nounProjectUpdate : labels.reportUi.nounReport),
                incompleteNote: isUpdateDoc ? labels.reportUi.submitIncompleteUpdate : labels.reportUi.submitIncomplete,
                loading: submitLoading,
                error: submitError,
                onSubmit: handleSubmit,
              }}
              // Same page for admins (a mirror of the partner's view); only the
              // feedback form can't be filled in by them.
              feedback={{
                reportId: selectedReport.id,
                documentLabel: `${documentTitle(selectedReport)} – ${selectedReport.project_title}`,
                readOnly: mode === "admin",
              }}
            />
          </div>
        )}

      </div>
      {reportId && !notFound && !loadingReports && (
        <SectionNavBar
          back={prevSection ? { label: prevSection.label, onClick: () => handleSectionChange(prevSection.value) } : null}
          next={nextSection ? { label: nextSection.label, text: params.section === "overview" && !isUpdateDoc ? labels.reportUi.startReport : undefined, onClick: () => handleSectionChange(nextSection.value) } : null}
        >
          {/* Partners submit from the last tab, Review & Submit. */}
          {mode === "admin" && !isUpdateDoc && selectedReport?.status === "Under Review" ? (
            <ReviewActions
              kind="report"
              docId={selectedReport.id}
              currentStatus={selectedReport.status}
              onStatusChanged={(status) => setReports((prev) => prev.map((r) => (r.id === selectedReport.id ? { ...r, status } : r)))}
              onError={setError}
            />
          ) : null}
        </SectionNavBar>
      )}
    </div>

    </CommentsProvider>
  );
}
