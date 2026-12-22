"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AlertTriangle, Loader2, Plus, Trash2, FileQuestion, Pencil, Lock, Printer, X } from "lucide-react";
import { cn, projectSlug } from "@/lib/utils";
import { HEAD_TEXT, HEAD_BG, HEAD_COLOR } from "@/components/report-editor/matrix-table";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/lib/auth-context";
import labels from "@/lib/labels";
import { formatInstruction } from "@/lib/format-instruction";
import { PRODOC_SECTIONS } from "@/lib/prodoc-sections";
import { numericYear, isValidYear } from "@/lib/numeric-input";
import { WorkplanAdminEditor, WorkplanInstruction } from "@/components/workplan-grid";
import { ExpenditureAdminEditor } from "@/components/expenditure-grid";
import { NarrativesAdminEditor } from "@/components/admin/narratives-editor";
import { GeneralInfoAdminEditor } from "@/components/admin/general-info-editor";
import { TrancheScheduleEditor } from "@/components/admin/tranche-schedule-editor";
import { SdgTargetsEditor } from "@/components/admin/sdg-targets-editor";
import { SignaturesEditor } from "@/components/admin/signatures-editor";
import { DocumentsEditor } from "@/components/admin/documents-editor";
import { AutosaveIndicator, type SaveState } from "@/components/autosave";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { LoadingState } from "@/components/admin/shared";
import { Combobox, type ComboboxItem } from "@/components/ui/combobox";
import { MptfoProjectLine } from "@/components/mptfo-project-line";
import { PeriodChip } from "@/components/report-editor/period-chip";
import { reportingPeriod } from "@/lib/project-updates";
import { useErrorToast } from "@/components/ui/error-toast";
import { MultiSelect } from "@/components/ui/multi-select";
import { ReadOnlyProvider } from "@/components/ui/read-only-context";
import { InfoPopover } from "@/components/ui/info-popover";
import { RequiredMark } from "@/components/ui/required-mark";
import { CommentsProvider, ItemComments } from "@/components/report-editor/comments-context";
import { Badge, ScaleSelect } from "@/components/report-editor/scale-select";
import { ClampedText } from "@/components/report-editor/clamped-text";
import { riskLevelLabel, computeRiskLevelKey, RISK_LEVEL_COLORS } from "@/lib/risk";
import { useRiskOwners, RiskOwnerTag, RiskOwnerSelect, ownerValueOf, ownerToApi } from "@/components/risk-owner";
import { cycleLabel, formatIndicatorCode } from "@/lib/indicators";
import { getEditorSessionId } from "@/lib/editor-session-id";
import { useUndoHistory } from "@/components/report-editor/use-undo-history";
import { ProdocIndicatorsSection, type ProdocIndicatorEdit } from "@/components/admin/prodoc-indicators-section";
import { type ContributorActivity } from "@/components/report-editor/contributor-matrix";
import { isPartnerEditable, isFinalStatus } from "@/lib/report-status";
import { Tag } from "@/components/ui/tag";
import { SectionNavBar } from "@/components/ui/section-nav-bar";
import { ReviewActions } from "@/components/admin/review-actions";
import { useActivityTracker } from "@/lib/use-activity-tracker";
import { ReviewSubmitPage } from "@/components/review-submit-page";

// Fixed view-only sentence, chosen by status VALUE (not the admin-editable label).
function viewOnlyText(status: string | null | undefined, noun: string): string {
  const v = labels.prodocEditor.viewOnly;
  if (status === "Under Review") return v.underReview.replace("{noun}", noun);
  if (status === "Closed" || status === "Approved") return v.approved.replace("{noun}", noun);
  return v.other.replace("{noun}", noun);
}

function RiskLevelBadge({ likelihood, impact }: { likelihood: number | null; impact: number | null }) {
  const key = computeRiskLevelKey(likelihood, impact);
  if (!key) return <span className="text-muted-foreground text-sm">—</span>;
  return <Badge colors={RISK_LEVEL_COLORS[key]}>{riskLevelLabel(key)}</Badge>;
}

function resolveId(map: Map<number, number>, id: number): number {
  let cur = id;
  const seen = new Set<number>();
  while (map.has(cur) && !seen.has(cur)) { seen.add(cur); cur = map.get(cur)!; }
  return cur;
}

// ── Project Document Editor ──────────────────────────────────────────────────
// Defines the baseline/template for a project on its project document (prodoc —
// the single reports row with data_type='prodoc'). Risk/indicators are stored
// against the prodoc id (a prodoc is a reports row); workplan + expenditure plan
// are project-level. New reports snapshot these baselines at creation. (Survey
// questions are not part of the prodoc — reports seed them from the admin's
// standard survey questions / the project's previous report.)

interface Prodoc {
  id: number;            // the prodoc's reports.id — used as the section reportId
  project_id: number;
  project_title: string;
  project_short_name: string | null;
  mptfo_project_number?: string | null;
  partner_short_name: string;
  owner_partner_id: number;  // projects.partner_id — the project lead's org

  project_start_date: string | null;
  project_duration_months: number | null;
  end_date?: string | null;
  status: string | null; // Open | Under Review | Partner Review | Approved (legacy: Closed) — gates editability
}

interface Risk {
  id: number;
  report_id: number;
  risk_name: string;
  risk_description: string | null;
  risk_category: string[] | null;
  likelihood: number | null;
  impact: number | null;
  approved_mitigation: string | null;
  updated_mitigation: string | null;
  project_revision: boolean;
  /** Owner (db/add-risk-owner.sql): participating organization id; null/absent = the lead organization. */
  effective_owner_org?: number | null;
}

interface IndicatorLine {
  id: number;
  indicator_id: number;
  baseline_value: string | null;
  baseline_year: number | null;
  target_value: string | null;
  target_year: number | null;
  achieved_value: string | null;
  status: string | null;
  comment: string | null;
  indicator_name: string;
  indicator_description: string | null;
  means_of_verification: string | null;
  category: string | null;
  cycle: string | null;
  is_standard: boolean;
  indicator_code_number?: number | null;
  linked_results: string[];
}

interface LibraryIndicator {
  id: number;
  name: string;
  is_standard: boolean;
  code_number?: number | null;
  // Distinct projects that already reference this indicator (via indicator_data).
  // Used to rank recurring custom indicators as suggestions in the add flow.
  usage_project_count?: number;
}

// `label` is a getter so it reflects admin label overrides applied after this
// array is built at module load (see lib/labels.ts).
// Indicator baseline/target values are quantitative (review feedback): keep the
// inputs numeric — digits and at most one decimal point; everything else typed
// or pasted is dropped before it reaches state.
function numericValue(v: string): string {
  const s = v.replace(/[^\d.]/g, "");
  const i = s.indexOf(".");
  return i === -1 ? s : s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, "");
}


type LockPhase = "idle" | "acquiring" | "held" | "blocked" | "available" | "warning" | "timed-out" | "lock-error";

// Keep these in sync with LOCK_TIMEOUT_MS in src/app/api/prodoc-lock/route.ts.
const LOCK_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
const LOCK_WARNING_MS = 9 * 60 * 1000; // warn 1 minute before timeout

function toSlug(d: Prodoc) {
  return projectSlug(d.project_short_name, d.project_title);
}

export function ProdocEditorView({ mode = "admin" }: { mode?: "admin" | "partner" }) {
  const router = useRouter();
  const params = useParams<{ project?: string; section?: string }>();
  const { user } = useAuth();

  const { pushCommand } = useUndoHistory({
    resetKeys: [params.project, params.section],
  });

  const isPartner = mode === "partner";
  const routeBase = isPartner ? "/partner/prodoc-editor" : "/admin/prodoc-editor";
  // Partners never see admin-only tabs; `hidden` tabs are shelved for everyone
  // (their render branch stays, so they can be re-enabled by dropping the flag).
  const sections = PRODOC_SECTIONS.filter((s) => !s.hidden && (!isPartner || !s.adminOnly));

  const confirm = useConfirm();
  const [docs, setDocs] = useState<Prodoc[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [selectedProdocId, setSelectedProdocId] = useState<string>("");
  const [selectedSection, setSelectedSection] = useState<string>(params.section ?? "general");


  const [error, setError] = useState<string | null>(null);
  // Per-line, per-field year validity. Keyed by indicator line id.
  const [yearErrors, setYearErrors] = useState<Record<number, { baseline: boolean; target: boolean }>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [editorSaveState, setEditorSaveState] = useState<SaveState>("idle");

  // Editor lock
  const [lockPhase, setLockPhase] = useState<LockPhase>("idle");
  const [lockHolder, setLockHolder] = useState<{ name: string; role: string } | null>(null);
  // Refs mirror mutable values needed inside async callbacks and cleanup fns
  // without creating stale closures. Updated synchronously on every render.
  const lockPhaseRef = useRef<LockPhase>("idle");
  lockPhaseRef.current = lockPhase;
  const selectedProdocIdRef = useRef(selectedProdocId);
  selectedProdocIdRef.current = selectedProdocId;
  const lastEditRef = useRef<number>(0);           // timestamp of last user-initiated write
  const selectedProjectIdRef = useRef<number | null>(null); // projects.id for the selected prodoc

  // Risk
  const [risks, setRisks] = useState<Risk[]>([]);
  const [loadingRisk, setLoadingRisk] = useState(false);
  const [newRiskName, setNewRiskName] = useState("");
  const [newRiskDescription, setNewRiskDescription] = useState("");
  const [newRiskCategory, setNewRiskCategory] = useState<string[]>([]);
  const [newRiskLikelihood, setNewRiskLikelihood] = useState<number | null>(null);
  const [newRiskImpact, setNewRiskImpact] = useState<number | null>(null);
  const [newRiskApprovedMitigation, setNewRiskApprovedMitigation] = useState("");
  const [showAddRiskRow, setShowAddRiskRow] = useState(false);
  const [addingRisk, setAddingRisk] = useState(false);
  const [newRiskErrors, setNewRiskErrors] = useState({ name: false, description: false, likelihood: false, impact: false });
  const [deletingRiskId, setDeletingRiskId] = useState<number | null>(null);
  const [editingRiskId, setEditingRiskId] = useState<number | null>(null);
  // Risks whose full description + mitigation are shown in the row below them.
  const [expandedRiskIds, setExpandedRiskIds] = useState<Set<number>>(new Set());
  const toggleRiskExpanded = (id: number) =>
    setExpandedRiskIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const [editingRiskName, setEditingRiskName] = useState("");
  const [editingRiskDescription, setEditingRiskDescription] = useState("");
  const [editingRiskCategory, setEditingRiskCategory] = useState<string[]>([]);
  const [editingRiskApprovedMitigation, setEditingRiskApprovedMitigation] = useState("");
  const [editRiskErrors, setEditRiskErrors] = useState({ name: false, description: false });
  // Risk owner: dropdown value ("lead" or a participating organization id) of the draft / edited risk.
  const [newRiskOwner, setNewRiskOwner] = useState("lead");
  const [editingRiskOwner, setEditingRiskOwner] = useState("lead");

  // Indicator inline edit — custom indicators are partner-editable; standard indicators are admin-only.
  const [editingIndicatorId, setEditingIndicatorId] = useState<number | null>(null);
  const [editingIndName, setEditingIndName] = useState("");
  const [editingIndDescription, setEditingIndDescription] = useState("");
  const [editingIndMov, setEditingIndMov] = useState("");

  // Indicators
  const [indicatorLines, setIndicatorLines] = useState<IndicatorLine[]>([]);
  const [library, setLibrary] = useState<LibraryIndicator[]>([]);
  const [loadingIndicators, setLoadingIndicators] = useState(false);
  const [addingIndicator, setAddingIndicator] = useState(false);
  // Create-a-custom-indicator panel (revealed from the search box's "create new").
  const [creatingIndicator, setCreatingIndicator] = useState(false);
  const [newIndName, setNewIndName] = useState("");
  const [newIndDescription, setNewIndDescription] = useState("");
  const [newIndMeansOfVerification, setNewIndMeansOfVerification] = useState("");

  // Workplan activities for the linked outcome / objective picker on the indicators tab.
  const [activities, setActivities] = useState<ContributorActivity[]>([]);

  // Keep-alive: sections are mounted once and hidden via `hidden` attribute. Only
  // sections that have been visited (added to visitedRef) get mounted. Background
  // tabs are pre-mounted one at a time with idle callbacks. setMountTick forces a
  // re-render so the new visitedRef entries are picked up.
  const visitedRef = useRef<Set<string>>(new Set([selectedSection]));
  const [, setMountTick] = useState(0);
  // Bumped when the user returns to the Budgets tab — signals ExpenditureAdminEditor
  // and TrancheScheduleEditor to re-fetch their data quietly (no spinner).
  const [expenditureRefreshKey, setExpenditureRefreshKey] = useState(0);
  const prevSectionRef = useRef<string>("");

  const loadActivities = useCallback(async (prodocId: string) => {
    const projectId = docs.find((d) => String(d.id) === prodocId)?.project_id;
    if (!projectId) return;
    try {
      const res = await fetch(`/api/workplan-activities?projectId=${projectId}`);
      if (!res.ok) return;
      const data = await res.json();
      setActivities(Array.isArray(data.activities) ? data.activities : []);
    } catch { /* quiet — empty list is fine */ }
  }, [docs]);

  const riskIdAliasRef = useRef<Map<number, number>>(new Map());
  const indicatorIdAliasRef = useRef<Map<number, number>>(new Map());

  // ── Load project documents & pre-select from URL params ─────────────────

  useEffect(() => {
    if (isPartner && !user) return; // wait for auth before filtering to the org
    fetch("/api/reports?data_type=prodoc")
      .then((r) => r.json())
      .then((data: Prodoc[]) => {
        // The API already scopes this list to what the partner may see — their
        // own projects PLUS any they were granted edit rights on (editor
        // prodocs are owned by a different partner, so a client-side owner
        // filter here would wrongly drop them). Trust the server scoping.
        const list = Array.isArray(data) ? data : [];
        setDocs(list);
        if (params.project) {
          const match = list.find((d) => toSlug(d) === params.project);
          if (match) setSelectedProdocId(String(match.id));
        } else if (isPartner && list.length > 0) {
          // No project in the URL — navigate to the first so the sidebar highlights correctly.
          router.replace(`${routeBase}/${toSlug(list[0])}/general`);
        }
      })
      .catch(() => setError(labels.prodocEditor.errors.loadDocuments))
      .finally(() => setLoadingDocs(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPartner, user]);

  useEffect(() => {
    if (!params.section) return;
    setSelectedSection(params.section);
    setError(null); setSubmitError(null); setYearErrors({});
    setShowAddRiskRow(false); setNewRiskName(""); setNewRiskDescription(""); setNewRiskCategory([]); setNewRiskLikelihood(null); setNewRiskImpact(null); setNewRiskApprovedMitigation(""); setNewRiskErrors({ name: false, description: false, likelihood: false, impact: false });
    setEditingRiskId(null); setEditingRiskName(""); setEditingRiskDescription(""); setEditingRiskCategory([]); setEditingRiskApprovedMitigation(""); setEditRiskErrors({ name: false, description: false });
    setEditingIndicatorId(null); setEditingIndName(""); setEditingIndDescription(""); setEditingIndMov("");
    setAddingIndicator(false); setCreatingIndicator(false); setNewIndName(""); setNewIndDescription(""); setNewIndMeansOfVerification("");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.section]);

  // ── Load section data when document or section changes ──────────────────

  const loadRisks = useCallback(async (prodocId: string) => {
    setLoadingRisk(true); setError(null);
    try {
      const res = await fetch(`/api/risk?reportId=${prodocId}`);
      if (!res.ok) throw new Error(labels.prodocEditor.errors.loadRisks);
      setRisks(await res.json());
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); }
    finally { setLoadingRisk(false); }
  }, []);

  const loadIndicators = useCallback(async (prodocId: string) => {
    setLoadingIndicators(true); setError(null);
    try {
      const [linesRes, libRes] = await Promise.all([
        fetch(`/api/indicator-data?reportId=${prodocId}`),
        // Indicators are a shared global vocabulary now — fetch the whole library.
        fetch(`/api/indicators`),
      ]);
      if (!linesRes.ok || !libRes.ok) throw new Error(labels.prodocEditor.errors.loadIndicators);
      setIndicatorLines(await linesRes.json());
      setLibrary(await libRes.json());
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); }
    finally { setLoadingIndicators(false); }
  }, []);

  // Like loadIndicators but skips the loading spinner — used when switching back
  // to the indicators tab after previously having loaded the data.
  const loadIndicatorsQuiet = useCallback(async (prodocId: string) => {
    try {
      const [linesRes, libRes] = await Promise.all([
        fetch(`/api/indicator-data?reportId=${prodocId}`),
        fetch(`/api/indicators`),
      ]);
      if (!linesRes.ok || !libRes.ok) return;
      setIndicatorLines(await linesRes.json());
      setLibrary(await libRes.json());
    } catch { /* quiet — stale data stays visible */ }
  }, []);

  // Admin: which other documents of this project hold data for each standard indicator
  // (greys out the remove button). The ProDoc's own data is read live by the section.
  const [otherDocsWithData, setOtherDocsWithData] = useState<Record<number, string[]>>({});
  const { toast, showToast } = useErrorToast();
  const loadStandardUsage = useCallback(async (prodocId: string) => {
    try {
      const res = await fetch(`/api/indicator-data?reportId=${prodocId}&usage=1`);
      if (res.ok) setOtherDocsWithData(await res.json());
    } catch { /* the server still refuses removal when there is data */ }
  }, []);
  useEffect(() => {
    if (!selectedProdocId || isPartner) return;
    loadStandardUsage(selectedProdocId);
  }, [selectedProdocId, isPartner, loadStandardUsage]);

  // Load risk + indicator data once per selected prodoc, regardless of which tab
  // is active. With keep-alive, all tabs may be mounted before the user visits them.
  useEffect(() => {
    if (!selectedProdocId) return;
    setRisks([]); setIndicatorLines([]); setLibrary([]); setActivities([]);
    loadRisks(selectedProdocId);
    loadIndicators(selectedProdocId);
    loadActivities(selectedProdocId);
  }, [selectedProdocId, loadRisks, loadIndicators, loadActivities]);

  // Track which sections have been visited; handle quiet refreshes when the user
  // switches back to expenditure or indicators; pre-mount background tabs one at a
  // time using idle callbacks so the first tab load stays on the critical path.
  useEffect(() => {
    if (!selectedProdocId) return;
    const prev = prevSectionRef.current;
    prevSectionRef.current = selectedSection;
    visitedRef.current.add(selectedSection);
    if (prev && prev !== selectedSection) {
      if (selectedSection === "expenditure") setExpenditureRefreshKey((k) => k + 1);
      if (selectedSection === "indicators") { loadIndicatorsQuiet(selectedProdocId); loadActivities(selectedProdocId); }
    }
    const unvisited = PRODOC_SECTIONS
      .filter((s) => !s.hidden && (!isPartner || !s.adminOnly) && !visitedRef.current.has(s.value))
      .map((s) => s.value);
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
        requestIdleCallback(fn, { timeout: 2000 });
      } else {
        setTimeout(fn, 50);
      }
    };
    scheduleNext();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSection, selectedProdocId]);

  // Status → who can edit (same rule as reports):
  //   Open / Partner Review → admin + partner · Under Review → admin only ·
  //   Approved (or legacy Closed) → no one. Partners may edit ONLY in the
  //   partner-editable statuses (an unknown status locks them, matching the
  //   server); admins are locked only by the final statuses.
  // Computed here (before lock effects) so the acquire effect can depend on it.
  const selectedDoc = docs.find((d) => String(d.id) === selectedProdocId);
  // Lead + participating organizations the risk owner can be (none until db/add-risk-owner.sql has run).
  const riskOwners = useRiskOwners(selectedDoc?.project_id ?? null);
  const statusReadOnly =
    !!selectedDoc &&
    (isPartner ? !isPartnerEditable(selectedDoc.status) : isFinalStatus(selectedDoc.status));

  // ── Editor lock effects ──────────────────────────────────────────────

  // Release lock with keepalive so the browser sends the request even during
  // page unload. Called from the acquire-effect cleanup AND beforeunload.
  function releaseLock(projectId: number) {
    return fetch("/api/prodoc-lock", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project_id: projectId, session_id: getEditorSessionId() }),
      keepalive: true,
    }).catch(() => {});
  }

  // Send a DELETE on page close/refresh. The acquire-effect cleanup covers
  // navigation within the app; this covers true browser unloads.
  useEffect(() => {
    function handleBeforeUnload() {
      const projectId = selectedProjectIdRef.current;
      const phase = lockPhaseRef.current;
      if (projectId != null && (phase === "held" || phase === "warning")) releaseLock(projectId);
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  // Acquire the lock when a project is selected; release it on project change or
  // unmount. Uses AbortController so a stale response from a previous project
  // never updates state after the effect has been cleaned up.
  useEffect(() => {
    const projectId = selectedProjectIdRef.current;
    if (!selectedProdocId || projectId == null) {
      setLockPhase("idle"); lockPhaseRef.current = "idle";
      return;
    }
    if (statusReadOnly) {
      setLockPhase("idle"); lockPhaseRef.current = "idle";
      return;
    }
    const controller = new AbortController();
    setLockPhase("acquiring"); lockPhaseRef.current = "acquiring";

    (async () => {
      try {
        const res = await fetch("/api/prodoc-lock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project_id: projectId, session_id: getEditorSessionId() }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (res.ok) {
          setLockPhase("held"); lockPhaseRef.current = "held";
          lastEditRef.current = Date.now();
        } else if (res.status === 409) {
          const data = await res.json();
          if (controller.signal.aborted) return;
          setLockPhase("blocked"); lockPhaseRef.current = "blocked";
          setLockHolder({ name: data.holder_name ?? "?", role: data.holder_role ?? "?" });
        } else {
          if (res.status === 403) {
            console.error("[prodoc-lock] 403 acquiring lock — verify guardProject receives projects.id", { project_id: projectId });
          }
          setLockPhase("lock-error"); lockPhaseRef.current = "lock-error";
          setError(labels.prodocEditor.errors.lockCheck);
        }
      } catch {
        if (!controller.signal.aborted) {
          setLockPhase("lock-error"); lockPhaseRef.current = "lock-error";
          setError(labels.prodocEditor.errors.lockCheck);
        }
      }
    })();

    return () => {
      controller.abort();
      const phase = lockPhaseRef.current;
      if (phase === "held" || phase === "warning") releaseLock(projectId);
      setLockPhase("idle"); lockPhaseRef.current = "idle";
      setLockHolder(null);
    };
  }, [selectedProdocId, statusReadOnly]);

  // Tick every 10 s to evaluate inactivity warning/timeout with fine enough
  // granularity that the warning cannot be skipped. Heartbeat POST sent at most
  // once per 60 s (when tab visible) so the server sees the same rate as before.
  const isHolding = lockPhase === "held" || lockPhase === "warning";
  useEffect(() => {
    if (!isHolding || !selectedProdocId) return;

    async function verifyOwnership() {
      const phase = lockPhaseRef.current;
      if (phase !== "held" && phase !== "warning") return;
      const pid = selectedProjectIdRef.current;
      if (pid == null) return;
      try {
        const sid = encodeURIComponent(getEditorSessionId());
        const r = await fetch(`/api/prodoc-lock?project_id=${pid}&session_id=${sid}`);
        if (!r.ok) {
          setLockPhase("lock-error"); lockPhaseRef.current = "lock-error";
          setError(labels.prodocEditor.errors.lockCheck);
          return;
        }
        const data = await r.json();
        if (data.held && !data.byMe) {
          setLockPhase("blocked"); lockPhaseRef.current = "blocked";
          setLockHolder({ name: data.holder_name ?? "?", role: data.holder_role ?? "?" });
        } else if (!data.held) {
          // Lock lapsed while we were away. Only re-acquire if the inactivity
          // limit hasn't been reached — time on another tab counts against it.
          if (Date.now() - lastEditRef.current >= LOCK_TIMEOUT_MS) {
            setLockPhase("timed-out"); lockPhaseRef.current = "timed-out";
            return;
          }
          try {
            const reacquire = await fetch("/api/prodoc-lock", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ project_id: pid, session_id: getEditorSessionId() }),
            });
            if (reacquire.ok) {
              setLockPhase("held"); lockPhaseRef.current = "held";
              lastEditRef.current = Date.now();
            } else if (reacquire.status === 409) {
              const taken = await reacquire.json();
              setLockPhase("blocked"); lockPhaseRef.current = "blocked";
              setLockHolder({ name: taken.holder_name ?? "?", role: taken.holder_role ?? "?" });
            } else {
              setLockPhase("lock-error"); lockPhaseRef.current = "lock-error";
              setError(labels.prodocEditor.errors.lockCheck);
            }
          } catch {
            setLockPhase("lock-error"); lockPhaseRef.current = "lock-error";
            setError(labels.prodocEditor.errors.lockCheck);
          }
        }
      } catch {
        setLockPhase("lock-error"); lockPhaseRef.current = "lock-error";
        setError(labels.prodocEditor.errors.lockCheck);
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") verifyOwnership();
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);

    let lastHeartbeat = Date.now();

    const interval = setInterval(async () => {
      const phase = lockPhaseRef.current;
      if (phase !== "held" && phase !== "warning") return;
      if (document.visibilityState !== "visible") return;

      const now = Date.now();
      const timeSinceEdit = now - lastEditRef.current;
      const pid = selectedProjectIdRef.current;

      if (timeSinceEdit >= LOCK_TIMEOUT_MS) {
        if (pid != null) await releaseLock(pid);
        setLockPhase("timed-out"); lockPhaseRef.current = "timed-out";
        return;
      }

      if (timeSinceEdit >= LOCK_WARNING_MS && phase === "held") {
        setLockPhase("warning"); lockPhaseRef.current = "warning";
      }

      if (pid == null) return;

      if (now - lastHeartbeat >= 60_000) {
        lastHeartbeat = now;
        try {
          const r = await fetch("/api/prodoc-lock", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ project_id: pid, session_id: getEditorSessionId() }),
          });
          if (r.status === 403) console.error("[prodoc-lock] 403 on heartbeat — verify guardProject receives projects.id", { project_id: pid });
          if (r.status === 409) {
            const data = await r.json();
            setLockPhase("blocked"); lockPhaseRef.current = "blocked";
            setLockHolder({ name: data.holder_name ?? "?", role: data.holder_role ?? "?" });
          } else if (!r.ok) {
            setLockPhase("lock-error"); lockPhaseRef.current = "lock-error";
            setError(labels.prodocEditor.errors.lockCheck);
          }
        } catch {
          setLockPhase("lock-error"); lockPhaseRef.current = "lock-error";
          setError(labels.prodocEditor.errors.lockCheck);
        }
      }
    }, 10_000);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [isHolding, selectedProdocId]);

  // Poll GET every 15 s while blocked; transition to "available" when the lock frees.
  useEffect(() => {
    if (lockPhase !== "blocked" || !selectedProdocId) return;
    const poll = setInterval(async () => {
      try {
        const pid = selectedProjectIdRef.current;
        if (pid == null) return;
        const sid = encodeURIComponent(getEditorSessionId());
        const res = await fetch(`/api/prodoc-lock?project_id=${pid}&session_id=${sid}`);
        if (!res.ok) return;
        const data = await res.json();
        if (!data.held) {
          setLockPhase("available"); lockPhaseRef.current = "available";
        } else {
          setLockHolder({ name: data.holder_name ?? "?", role: data.holder_role ?? "?" });
        }
      } catch { /* network error during poll — ignore */ }
    }, 15_000);
    return () => clearInterval(poll);
  }, [lockPhase, selectedProdocId]);

  // ── Navigation ────────────────────────────────────────────────────────

  function pushUrl(doc: Prodoc, section: string) {
    router.push(`${routeBase}/${toSlug(doc)}/${section}`);
  }

  function handleSectionChange(val: string) {
    if (val === selectedSection) return;
    setSelectedSection(val);
    setError(null); setSubmitError(null); setYearErrors({});
    setShowAddRiskRow(false); setNewRiskName(""); setNewRiskDescription(""); setNewRiskCategory([]); setNewRiskLikelihood(null); setNewRiskImpact(null); setNewRiskApprovedMitigation(""); setNewRiskErrors({ name: false, description: false, likelihood: false, impact: false });
    setEditingRiskId(null); setEditingRiskName(""); setEditingRiskDescription(""); setEditingRiskCategory([]); setEditingRiskApprovedMitigation(""); setEditRiskErrors({ name: false, description: false });
    setEditingIndicatorId(null); setEditingIndName(""); setEditingIndDescription(""); setEditingIndMov("");
    setAddingIndicator(false); setCreatingIndicator(false); setNewIndName(""); setNewIndDescription(""); setNewIndMeansOfVerification("");
    const doc = docs.find((d) => String(d.id) === selectedProdocId);
    if (doc) pushUrl(doc, val);
  }

  // ── Risk CRUD ───────────────────────────────────────────────────────────

  async function handleRiskAdd() {
    if (!selectedProdocId) return;
    const errs = {
      name: !newRiskName.trim(),
      description: !newRiskDescription.trim(),
      likelihood: newRiskLikelihood == null,
      impact: newRiskImpact == null,
    };
    if (errs.name || errs.description || errs.likelihood || errs.impact) {
      setNewRiskErrors(errs);
      return;
    }
    // The owner is required: it must be one of the listed organizations (the default is the lead).
    if (riskOwners.available && !riskOwners.options.some((o) => o.value === newRiskOwner)) {
      setError(labels.risk.owner.required);
      return;
    }
    setNewRiskErrors({ name: false, description: false, likelihood: false, impact: false });
    handleSaveStateChange("saving");
    setAddingRisk(true); setError(null);
    try {
      const addBody = { reportId: Number(selectedProdocId), risk_name: newRiskName, risk_description: newRiskDescription, likelihood: newRiskLikelihood, impact: newRiskImpact, risk_category: newRiskCategory, approved_mitigation: newRiskApprovedMitigation || null, ...(riskOwners.available ? { risk_owner_org: ownerToApi(newRiskOwner) } : {}) };
      const res = await fetch("/api/risk", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(addBody),
      });
      if (!res.ok) throw new Error(labels.prodocEditor.errors.addRisk);
      const created: Risk = await res.json();
      setRisks((prev) => [...prev, created]);
      setShowAddRiskRow(false); setNewRiskName(""); setNewRiskDescription(""); setNewRiskCategory([]); setNewRiskLikelihood(null); setNewRiskImpact(null); setNewRiskApprovedMitigation(""); setNewRiskErrors({ name: false, description: false, likelihood: false, impact: false });
      handleSaveStateChange("saved");
      const riskAnchorId = created.id;
      pushCommand({
        undo: async () => {
          const liveId = resolveId(riskIdAliasRef.current, riskAnchorId);
          const res = await fetch(`/api/risk?id=${liveId}`, { method: "DELETE" });
          if (!res.ok) { setError(labels.prodocEditor.errors.undoRiskAdd); return; }
          setRisks((prev) => prev.filter((r) => r.id !== liveId));
        },
        redo: async () => {
          const res = await fetch("/api/risk", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(addBody),
          });
          if (!res.ok) { setError(labels.prodocEditor.errors.redoRiskAdd); return; }
          const recreated: Risk = await res.json();
          riskIdAliasRef.current.set(resolveId(riskIdAliasRef.current, riskAnchorId), recreated.id);
          setRisks((prev) => [...prev, recreated]);
        },
      });
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); handleSaveStateChange("error"); }
    finally { setAddingRisk(false); }
  }

  async function handleRiskEditSave(id: number) {
    const editErrs = { name: !editingRiskName.trim(), description: !editingRiskDescription.trim() };
    if (editErrs.name || editErrs.description) { setEditRiskErrors(editErrs); return; }
    if (riskOwners.available && !riskOwners.options.some((o) => o.value === editingRiskOwner)) {
      setError(labels.risk.owner.required);
      return;
    }
    setEditRiskErrors({ name: false, description: false });
    handleSaveStateChange("saving");
    setError(null);
    try {
      const prevRisk = risks.find((r) => r.id === id);
      const prevValues = prevRisk ? { risk_name: prevRisk.risk_name, risk_description: prevRisk.risk_description, risk_category: prevRisk.risk_category, approved_mitigation: prevRisk.approved_mitigation, ...(riskOwners.available ? { risk_owner_org: prevRisk.effective_owner_org ?? null } : {}) } : null;
      const newValues = { risk_name: editingRiskName, risk_description: editingRiskDescription || null, risk_category: editingRiskCategory, approved_mitigation: editingRiskApprovedMitigation || null, ...(riskOwners.available ? { risk_owner_org: ownerToApi(editingRiskOwner) } : {}) };
      const res = await fetch("/api/risk", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...newValues }),
      });
      if (!res.ok) throw new Error(labels.prodocEditor.errors.updateRisk);
      const updated: Risk = await res.json();
      setRisks((prev) => prev.map((r) => r.id === id ? updated : r));
      setEditingRiskId(null);
      handleSaveStateChange("saved");
      if (prevValues) {
        pushCommand({
          undo: async () => {
            const res = await fetch("/api/risk", {
              method: "PATCH", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id, ...prevValues }),
            });
            if (!res.ok) { setError(labels.prodocEditor.errors.undoRiskEdit); return; }
            const reverted: Risk = await res.json();
            setRisks((prev) => prev.map((r) => r.id === id ? reverted : r));
          },
          redo: async () => {
            const res = await fetch("/api/risk", {
              method: "PATCH", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id, ...newValues }),
            });
            if (!res.ok) { setError(labels.prodocEditor.errors.redoRiskEdit); return; }
            const reapplied: Risk = await res.json();
            setRisks((prev) => prev.map((r) => r.id === id ? reapplied : r));
          },
        });
      }
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); handleSaveStateChange("error"); }
  }

  async function handleIndicatorEditSave(indicatorId: number) {
    if (!editingIndName.trim()) return;
    handleSaveStateChange("saving");
    setError(null);
    try {
      const prevLine = indicatorLines.find((l) => l.indicator_id === indicatorId);
      const prevValues = prevLine ? { name: prevLine.indicator_name, description: prevLine.indicator_description, means_of_verification: prevLine.means_of_verification } : null;
      const newValues = { name: editingIndName, description: editingIndDescription || null, means_of_verification: editingIndMov || null };
      const res = await fetch(`/api/indicators/${indicatorId}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...newValues, reportId: Number(selectedProdocId) }),
      });
      if (!res.ok) throw new Error(labels.prodocEditor.errors.updateIndicator);
      const updated = await res.json();
      // A project-specific copy was made (the indicator is shared with another
      // project): the line moves to the copy's id, and the copy joins the library.
      // Undo / redo then edit the copy, which only this project uses.
      const targetId: number = updated.id ?? indicatorId;
      if (updated.copied_from != null) setLibrary((prev) => [...prev, updated]);
      setIndicatorLines((prev) => prev.map((l) =>
        l.indicator_id === indicatorId
          ? { ...l, indicator_id: targetId, indicator_name: updated.name, indicator_description: updated.description, means_of_verification: updated.means_of_verification }
          : l
      ));
      setEditingIndicatorId(null);
      handleSaveStateChange("saved");
      if (prevValues) {
        pushCommand({
          undo: async () => {
            const res = await fetch(`/api/indicators/${targetId}`, {
              method: "PUT", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...prevValues, reportId: Number(selectedProdocId) }),
            });
            if (!res.ok) { setError(labels.prodocEditor.errors.undoIndicatorEdit); return; }
            const reverted = await res.json();
            setIndicatorLines((prev) => prev.map((l) =>
              l.indicator_id === targetId
                ? { ...l, indicator_name: reverted.name, indicator_description: reverted.description, means_of_verification: reverted.means_of_verification }
                : l
            ));
          },
          redo: async () => {
            const res = await fetch(`/api/indicators/${targetId}`, {
              method: "PUT", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...newValues, reportId: Number(selectedProdocId) }),
            });
            if (!res.ok) { setError(labels.prodocEditor.errors.redoIndicatorEdit); return; }
            const reapplied = await res.json();
            setIndicatorLines((prev) => prev.map((l) =>
              l.indicator_id === targetId
                ? { ...l, indicator_name: reapplied.name, indicator_description: reapplied.description, means_of_verification: reapplied.means_of_verification }
                : l
            ));
          },
        });
      }
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); handleSaveStateChange("error"); }
  }

  async function handleProdocIndicatorEdit(indicatorId: number, lineId: number, patch: ProdocIndicatorEdit) {
    handleSaveStateChange("saving");
    setError(null);
    try {
      const indicatorRes = await fetch(`/api/indicators/${indicatorId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: patch.name,
          description: patch.description,
          means_of_verification: patch.means_of_verification,
          cycle: patch.cycle,
          // Only sent when it changed, so saving other fields never touches the category.
          ...(patch.category !== (indicatorLines.find((l) => l.id === lineId)?.category ?? null) ? { category: patch.category } : {}),
          // Which document the edit comes from: a custom indicator shared with
          // another project is copied for this project instead of being refused.
          reportId: Number(selectedProdocId),
        }),
      });
      if (!indicatorRes.ok) {
        const body = await indicatorRes.json().catch(() => null) as { error?: string } | null;
        throw new Error(body?.error || labels.prodocEditor.errors.updateIndicator);
      }
      const updated = await indicatorRes.json();
      // A project-specific copy was made: the line now points at the new id,
      // and the copy joins the library next to the original.
      if (updated.copied_from != null) {
        setLibrary((prev) => [...prev, updated]);
      }
      setIndicatorLines((prev) => prev.map((line) => line.id === lineId
        ? {
            ...line,
            indicator_id: updated.id,
            indicator_name: updated.name,
            indicator_description: updated.description,
            means_of_verification: updated.means_of_verification,
            cycle: updated.cycle,
            category: updated.category ?? null,
          }
        : line));
      handleSaveStateChange("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.prodocEditor.errors.updateIndicator);
      handleSaveStateChange("error");
      throw e;
    }
  }

  async function handleProdocIndicatorValues(
    lineId: number,
    values: Pick<ProdocIndicatorEdit, "baseline_value" | "baseline_year" | "target_value" | "target_year" | "linked_results">,
  ) {
    handleSaveStateChange("saving");
    setError(null);
    try {
      const res = await fetch("/api/indicator-data", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: lineId, ...values }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || labels.prodocEditor.errors.updateIndicatorValues);
      }
      setIndicatorLines((prev) => prev.map((line) => line.id === lineId ? { ...line, ...values } : line));
      handleSaveStateChange("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.prodocEditor.errors.updateIndicatorValues);
      handleSaveStateChange("error");
      throw e;
    }
  }

  async function handleRiskDelete(id: number) {
    const risk = risks.find((r) => r.id === id);
    if (!await confirm({ message: labels.prodocEditor.deleteRiskConfirm.replace("{name}", risk?.risk_name ?? labels.prodocEditor.deleteRiskFallbackName) })) return;
    handleSaveStateChange("saving");
    setDeletingRiskId(id); setError(null);
    try {
      const capturedRisk = risk!;
      const capturedIndex = risks.findIndex((r) => r.id === id);
      const res = await fetch(`/api/risk?id=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(labels.prodocEditor.errors.deleteRisk);
      setRisks((prev) => prev.filter((r) => r.id !== id));
      handleSaveStateChange("saved");
      const riskKnownId = id;
      pushCommand({
        undo: async () => {
          const cRes = await fetch("/api/risk", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reportId: capturedRisk.report_id, risk_name: capturedRisk.risk_name, risk_description: capturedRisk.risk_description ?? null, risk_category: capturedRisk.risk_category ?? [], approved_mitigation: capturedRisk.approved_mitigation ?? null, ...(riskOwners.available ? { risk_owner_org: capturedRisk.effective_owner_org ?? null } : {}) }),
          });
          if (!cRes.ok) { setError(labels.prodocEditor.errors.restoreRisk); return; }
          const created: Risk = await cRes.json();
          riskIdAliasRef.current.set(resolveId(riskIdAliasRef.current, riskKnownId), created.id);
          if (capturedRisk.likelihood != null || capturedRisk.impact != null) {
            const pRes = await fetch("/api/risk", {
              method: "PATCH", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: created.id, likelihood: capturedRisk.likelihood, impact: capturedRisk.impact }),
            });
            if (!pRes.ok) { setError(labels.prodocEditor.errors.restoreRiskAssessment); return; }
            const patched: Risk = await pRes.json();
            setRisks((prev) => { const next = [...prev]; next.splice(capturedIndex, 0, patched); return next; });
          } else {
            setRisks((prev) => { const next = [...prev]; next.splice(capturedIndex, 0, created); return next; });
          }
        },
        redo: async () => {
          const liveId = resolveId(riskIdAliasRef.current, riskKnownId);
          const res = await fetch(`/api/risk?id=${liveId}`, { method: "DELETE" });
          if (!res.ok) { setError(labels.prodocEditor.errors.redoRiskDelete); return; }
          setRisks((prev) => prev.filter((r) => r.id !== liveId));
        },
      });
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); handleSaveStateChange("error"); }
    finally { setDeletingRiskId(null); }
  }

  // Likelihood/impact are inline dropdowns (no edit mode) — save immediately on
  // change, optimistic like the indicator baseline/target cells.
  async function updateRiskAssessment(id: number, patch: { likelihood?: number | null; impact?: number | null }) {
    const prevRisk = risks.find((r) => r.id === id);
    const prevValues = prevRisk ? { likelihood: prevRisk.likelihood, impact: prevRisk.impact } : null;
    handleSaveStateChange("saving");
    setRisks((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setError(null);
    const res = await fetch("/api/risk", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...patch }),
    });
    if (!res.ok) { setError(labels.prodocEditor.errors.saveRiskAssessment); handleSaveStateChange("error"); return; }
    handleSaveStateChange("saved");
    if (prevValues) {
      pushCommand({
        undo: async () => {
          const res = await fetch("/api/risk", {
            method: "PATCH", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, ...prevValues }),
          });
          if (!res.ok) { setError(labels.prodocEditor.errors.undoRiskAssessment); return; }
          setRisks((prev) => prev.map((r) => (r.id === id ? { ...r, ...prevValues } : r)));
        },
        redo: async () => {
          const res = await fetch("/api/risk", {
            method: "PATCH", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, ...patch }),
          });
          if (!res.ok) { setError(labels.prodocEditor.errors.redoRiskAssessment); return; }
          setRisks((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
        },
      });
    }
  }

  // ── Indicators CRUD ───────────────────────────────────────────────────────

  selectedProjectIdRef.current = selectedDoc?.project_id ?? null;

  // Per-section completion for the open project document (drives the tab checks).
  const [sectionComplete, setSectionComplete] = useState<Record<string, boolean> | null>(null);
  // How many things each section still needs, and whether the budget is above
  // the grant — shown on the Review & Submit section buttons.
  const [sectionCounts, setSectionCounts] = useState<Record<string, number>>({});
  const [budgetOver, setBudgetOver] = useState(false);
  const applyCompletion = useCallback((d: { sections?: Record<string, boolean>; counts?: Record<string, number>; flags?: { budgetOver?: boolean } }) => {
    setSectionComplete(d.sections ?? {});
    setSectionCounts(d.counts ?? {});
    setBudgetOver(d.flags?.budgetOver === true);
  }, []);
  const completionProjectId = selectedDoc?.project_id ?? null;

  useEffect(() => {
    if (completionProjectId == null) { setSectionComplete(null); return; }
    const load = () =>
      fetch(`/api/prodoc-completion?projectId=${completionProjectId}`)
        .then((r) => r.json())
        .then(applyCompletion)
        .catch(() => {});
    load();
    // Immediate-save tabs (e.g. Documents) announce completion changes this way.
    window.addEventListener("prism:completion-changed", load);
    return () => window.removeEventListener("prism:completion-changed", load);
  }, [completionProjectId, selectedSection, applyCompletion]);
  // Lock → blocked while another session holds the lock (or while we're acquiring).
  const lockBlocking =
    lockPhase === "blocked" || lockPhase === "available" || lockPhase === "acquiring" || lockPhase === "timed-out" || lockPhase === "lock-error";
  const readOnly = statusReadOnly || lockBlocking;


  // ── Review & Submit tab ──────────────────────────────────────────────────
  // The incomplete sections as links, the data-use agreement (reports.authorized
  // on the prodoc row, read and written through /api/overview like a report's),
  // and the server's own pre-submit check (check_only) for blockers that aren't
  // a section tick — e.g. tranche / budget totals that don't match the funding.
  const incompleteForReview =
    sectionComplete !== null
      ? sections
          .filter((s) => sectionComplete[s.value] === false)
          .map((s) => ({
            value: s.value,
            label: s.label,
            count: sectionCounts[s.value],
            overspent: s.value === "expenditure" && budgetOver,
          }))
      : [];
  const [agreed, setAgreed] = useState(false);
  const [serverIssues, setServerIssues] = useState<string[]>([]);
  const [checkingSubmit, setCheckingSubmit] = useState(false);

  useEffect(() => {
    if (!selectedProdocId) return;
    let cancelled = false;
    fetch(`/api/overview?reportId=${selectedProdocId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled) setAgreed(d?.authorized === true); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedProdocId]);

  const submitOpen = isPartnerEditable(selectedDoc?.status);

  // Review & Submit is available in every status; Submit itself is only enabled
  // while the document is open (Open / Partner Review).
  const navSections = sections;
  useEffect(() => {
    if (selectedSection !== "review" || completionProjectId == null || !submitOpen) { setServerIssues([]); return; }
    let cancelled = false;
    setCheckingSubmit(true);
    fetch("/api/prodoc-submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project_id: completionProjectId, check_only: true }),
    })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!cancelled) setServerIssues(!r.ok && typeof d?.error === "string" ? [d.error] : []);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setCheckingSubmit(false); });
    return () => { cancelled = true; };
  }, [selectedSection, completionProjectId, submitOpen, sectionComplete]);

  async function handleAgreedChange(next: boolean) {
    if (!selectedProdocId) return;
    setAgreed(next);
    const res = await fetch("/api/overview", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportId: Number(selectedProdocId), authorized: next }),
    }).catch(() => null);
    if (!res?.ok) { setAgreed(!next); setError(labels.prodocEditor.errors.saveAgreement); }
  }


  // Called by every handler that writes data. Resets the inactivity clock and
  // clears the expiry warning if it was showing.
  function noteEdit() {
    lastEditRef.current = Date.now();
    if (lockPhaseRef.current === "warning") {
      setLockPhase("held"); lockPhaseRef.current = "held";
    }
  }

  // Wrapper for autosave editors so the edit clock resets when a save starts.
  // Must keep a stable identity: child grids re-send their own state from effects
  // keyed on this callback, which would overwrite "saved" with "idle" each render.
  // Only touches refs and state setters, so noteEdit's logic is inlined with [] deps.
  const handleSaveStateChange = useCallback((state: SaveState) => {
    setEditorSaveState(state);
    if (state === "saving") {
      lastEditRef.current = Date.now();
      if (lockPhaseRef.current === "warning") {
        setLockPhase("held"); lockPhaseRef.current = "held";
      }
    }
  }, []);

  // Any interaction (not only saves) counts as activity while the lock is held; once the
  // session has timed out the tracker is off, so mouse movement never re-acquires the lock.
  useActivityTracker(noteEdit, lockPhase === "held" || lockPhase === "warning");

  const prevSaveStateRef = useRef<SaveState | null>(null);
  useEffect(() => {
    if (editorSaveState === "saved" && prevSaveStateRef.current !== "saved" && completionProjectId != null)
      fetch(`/api/prodoc-completion?projectId=${completionProjectId}`)
        .then((r) => r.json())
        .then((d) => {
          applyCompletion(d);
          // The sidebar keeps its own copy of the ticks; tell it to refetch.
          window.dispatchEvent(new Event("prism:completion-changed"));
        })
        .catch(() => {});
    prevSaveStateRef.current = editorSaveState;
  }, [editorSaveState, completionProjectId]);

  // Partner submits the project document for secretariat review.
  // Errors from the API are shown near the button (submitError) rather than in
  // the content-area banner, which may be off-screen when the user is scrolled
  // to the tranche matrix.
  async function handleSubmit() {
    if (!selectedDoc) return;
    const ok = await confirm({
      title: labels.prodocEditor.submitConfirm.title,
      message: labels.prodocEditor.submitConfirm.message,
      confirmLabel: labels.prodocEditor.submitConfirm.confirm,
      cancelLabel: labels.common.cancel,
      variant: "default",
    });
    if (!ok) return;

    setSubmitLoading(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/prodoc-submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: selectedDoc.project_id }),
      });
      const data = await res.json() as { error?: string };
      if (!res.ok) {
        setSubmitError(data.error ?? labels.prodocEditor.errors.submit);
      } else {
        setDocs((prev) =>
          prev.map((d) => (d.id === selectedDoc.id ? { ...d, status: "Under Review" } : d))
        );
        await confirm({
          acknowledgement: true,
          title: labels.prodocEditor.submitted.title,
          message: labels.prodocEditor.submitted.message,
          confirmLabel: labels.prodocEditor.submitted.confirm,
        });
      }
    } catch {
      setSubmitError(labels.prodocEditor.errors.submitRetry);
    } finally {
      setSubmitLoading(false);
    }
  }

  // Shown in the "available" banner after polling detects the lock freed.
  async function handleStartEditing() {
    const projectId = selectedDoc?.project_id;
    if (!selectedProdocId || projectId == null) return;
    setLockPhase("acquiring"); lockPhaseRef.current = "acquiring";
    const res = await fetch("/api/prodoc-lock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project_id: projectId, session_id: getEditorSessionId() }),
    });
    if (res.ok) {
      setLockPhase("held"); lockPhaseRef.current = "held";
      lastEditRef.current = Date.now();
      setLockHolder(null);
    } else if (res.status === 409) {
      const data = await res.json();
      setLockPhase("blocked"); lockPhaseRef.current = "blocked";
      setLockHolder({ name: data.holder_name ?? "?", role: data.holder_role ?? "?" });
    } else {
      if (res.status === 403) {
        console.error("[prodoc-lock] 403 on start-editing — verify guardProject receives projects.id", { project_id: projectId });
      }
      setLockPhase("lock-error"); lockPhaseRef.current = "lock-error";
      setError(labels.prodocEditor.errors.lockCheck);
    }
  }

  async function addIndicatorLine(indicatorId: number) {
    if (!selectedProdocId || !selectedDoc) return;
    handleSaveStateChange("saving");

    // Calculate baseline year (project start) and target year (project end)
    let baselineYear: number | null = null;
    let targetYear: number | null = null;

    if (selectedDoc.project_start_date) {
      baselineYear = new Date(selectedDoc.project_start_date).getFullYear();
      if (selectedDoc.end_date) {
        targetYear = Number(selectedDoc.end_date.slice(0, 4));
      } else if (selectedDoc.project_duration_months) {
        const endDate = new Date(selectedDoc.project_start_date);
        endDate.setMonth(endDate.getMonth() + selectedDoc.project_duration_months);
        targetYear = endDate.getFullYear();
      } else {
        targetYear = baselineYear;
      }
    }

    const addBody = { reportId: Number(selectedProdocId), indicator_id: indicatorId, baseline_year: baselineYear, target_year: targetYear };
    const res = await fetch("/api/indicator-data", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(addBody),
    });
    if (!res.ok) { const err = await res.json(); setError(err.error || labels.prodocEditor.errors.addIndicator); handleSaveStateChange("error"); return; }
    const created: IndicatorLine = await res.json();
    setIndicatorLines((prev) => [...prev, created]);
    handleSaveStateChange("saved");
    const indAnchorId = created.id;
    pushCommand({
      undo: async () => {
        const liveId = resolveId(indicatorIdAliasRef.current, indAnchorId);
        const res = await fetch(`/api/indicator-data?id=${liveId}`, { method: "DELETE" });
        if (!res.ok) { setError(labels.prodocEditor.errors.undoIndicatorAdd); return; }
        setIndicatorLines((prev) => prev.filter((l) => l.id !== liveId));
      },
      redo: async () => {
        const res = await fetch("/api/indicator-data", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(addBody),
        });
        if (!res.ok) { setError(labels.prodocEditor.errors.redoIndicatorAdd); return; }
        const recreated: IndicatorLine = await res.json();
        indicatorIdAliasRef.current.set(resolveId(indicatorIdAliasRef.current, indAnchorId), recreated.id);
        setIndicatorLines((prev) => [...prev, recreated]);
      },
    });
  }

  async function handleIndicatorSelect(item: ComboboxItem) {
    setAddingIndicator(true); setError(null);
    try { await addIndicatorLine(item.id); }
    finally { setAddingIndicator(false); }
  }

  async function handleProdocIndicatorCreate(name: string, description: string, meansOfVerification: string, cycle: string, category: string | null) {
    setAddingIndicator(true);
    setError(null);
    try {
      const res = await fetch("/api/indicators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description, means_of_verification: meansOfVerification, cycle, category, is_standard: false }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || labels.prodocEditor.errors.createIndicator);
      }
      const created: LibraryIndicator = await res.json();
      setLibrary((prev) => [...prev, created]);
      await addIndicatorLine(created.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.prodocEditor.errors.createIndicator);
      handleSaveStateChange("error");
      throw e;
    } finally {
      setAddingIndicator(false);
    }
  }

  // Opening the create panel from the search box — pre-fill the typed text as the
  // name; description + means of verification are then required before saving.
  function handleIndicatorCreate(name: string) {
    setNewIndName(name);
    setNewIndDescription("");
    setNewIndMeansOfVerification("");
    setCreatingIndicator(true);
  }

  function cancelIndicatorCreate() {
    setCreatingIndicator(false);
    setNewIndName(""); setNewIndDescription(""); setNewIndMeansOfVerification("");
  }

  // Indicators created here are always custom (partner-defined vocabulary), whether
  // an admin or a partner is editing. They require a name, description and means of
  // verification, then join the shared library and are attached to this document.
  async function submitIndicatorCreate() {
    if (!selectedDoc) return;
    if (!newIndName.trim() || !newIndDescription.trim() || !newIndMeansOfVerification.trim()) return;
    handleSaveStateChange("saving");
    setAddingIndicator(true); setError(null);
    try {
      const res = await fetch("/api/indicators", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newIndName.trim(),
          description: newIndDescription.trim(),
          means_of_verification: newIndMeansOfVerification.trim(),
          is_standard: false,
        }),
      });
      if (!res.ok) { const err = await res.json(); throw new Error(err.error || labels.prodocEditor.errors.createIndicator); }
      const created: LibraryIndicator = await res.json();
      setLibrary((prev) => [...prev, created]);
      await addIndicatorLine(created.id);
      cancelIndicatorCreate();
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); handleSaveStateChange("error"); }
    finally { setAddingIndicator(false); }
  }

  function updateIndicatorLineLocal(id: number, patch: Partial<IndicatorLine>) {
    setIndicatorLines((prev) => prev.map((l) => l.id === id ? { ...l, ...patch } : l));
  }

  async function saveIndicatorLine(id: number) {
    const line = indicatorLines.find((l) => l.id === id);
    if (!line) return;
    const badBaseline = !isValidYear(line.baseline_year);
    const badTarget = !isValidYear(line.target_year);
    setYearErrors((prev) => ({ ...prev, [id]: { baseline: badBaseline, target: badTarget } }));
    if (badBaseline || badTarget) {
      handleSaveStateChange("error");
      return;
    }
    handleSaveStateChange("saving");
    setError(null);
    const res = await fetch("/api/indicator-data", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        baseline_value: line.baseline_value,
        baseline_year: line.baseline_year,
        target_value: line.target_value,
        target_year: line.target_year,
      }),
    });
    if (!res.ok) { const err = await res.json(); setError(err.error || labels.prodocEditor.errors.save); handleSaveStateChange("error"); }
    else handleSaveStateChange("saved");
  }

  async function handleIndicatorDelete(id: number) {
    const capturedLine = indicatorLines.find((l) => l.id === id);
    const message = capturedLine?.is_standard
      ? labels.prodocEditor.removeIndicator.standardConfirm
      : labels.prodocEditor.removeIndicator.customConfirm;
    if (!await confirm({ message, confirmLabel: labels.prodocEditor.removeIndicator.confirm, variant: "default" })) return;
    // A standard indicator that turns out to hold data is refused (409) without touching the
    // document, so that is not an autosave: it only shows a toast and leaves the save status alone.
    const standard = !!capturedLine?.is_standard;
    if (!standard) handleSaveStateChange("saving");
    setError(null);
    const capturedIndex = indicatorLines.findIndex((l) => l.id === id);
    const capturedReportId = Number(selectedProdocId);
    const res = await fetch(`/api/indicator-data?id=${id}`, { method: "DELETE" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      if (standard && res.status === 409) {
        showToast(err.error || labels.prodocEditor.errors.indicatorHasData);
        if (selectedProdocId) loadStandardUsage(selectedProdocId);
        return;
      }
      setError(err.error || labels.prodocEditor.errors.removeIndicator); handleSaveStateChange("error"); return;
    }
    if (standard && selectedProdocId) loadStandardUsage(selectedProdocId);
    handleSaveStateChange("saving");
    setIndicatorLines((prev) => prev.filter((l) => l.id !== id));
    handleSaveStateChange("saved");
    if (capturedLine) {
      const indKnownId = id;
      pushCommand({
        undo: async () => {
          const cRes = await fetch("/api/indicator-data", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reportId: capturedReportId, indicator_id: capturedLine.indicator_id, baseline_year: capturedLine.baseline_year, target_year: capturedLine.target_year }),
          });
          if (!cRes.ok) { setError(labels.prodocEditor.errors.restoreIndicator); return; }
          const created: IndicatorLine = await cRes.json();
          indicatorIdAliasRef.current.set(resolveId(indicatorIdAliasRef.current, indKnownId), created.id);
          if (capturedLine.baseline_value != null || capturedLine.target_value != null) {
            const pRes = await fetch("/api/indicator-data", {
              method: "PATCH", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: created.id, baseline_value: capturedLine.baseline_value, baseline_year: capturedLine.baseline_year, target_value: capturedLine.target_value, target_year: capturedLine.target_year }),
            });
            if (!pRes.ok) { setError(labels.prodocEditor.errors.restoreIndicatorValues); return; }
            const patched: IndicatorLine = await pRes.json();
            setIndicatorLines((prev) => { const next = [...prev]; next.splice(capturedIndex, 0, patched); return next; });
          } else {
            setIndicatorLines((prev) => { const next = [...prev]; next.splice(capturedIndex, 0, created); return next; });
          }
        },
        redo: async () => {
          const liveId = resolveId(indicatorIdAliasRef.current, indKnownId);
          const res = await fetch(`/api/indicator-data?id=${liveId}`, { method: "DELETE" });
          if (!res.ok) { setError(labels.prodocEditor.errors.redoIndicatorDelete); return; }
          setIndicatorLines((prev) => prev.filter((l) => l.id !== liveId));
        },
      });
    }
  }

  // Suggestion ordering comes from the API (standard first, then custom indicators
  // by how many distinct projects already use them). The hint surfaces that signal:
  // standard entries read "Standard"; recurring customs read "Used by N projects".
  const indicatorComboItems: ComboboxItem[] = library
    .filter((lib) => !indicatorLines.some((l) => l.indicator_id === lib.id))
    .map((lib) => ({
      id: lib.id,
      label: lib.name,
      hint: lib.is_standard
        ? labels.indicators.prodocTable.standardTag
        : (lib.usage_project_count ?? 0) > 0
        ? (lib.usage_project_count === 1 ? labels.prodocEditor.indicatorUsedByOne : labels.prodocEditor.indicatorUsedByMany).replace("{count}", String(lib.usage_project_count))
        : labels.indicators.prodocTable.customTag,
    }));
  // ── Render ──────────────────────────────────────────────────────────────

  const sectionLoading =
    selectedSection === "risk" ? loadingRisk :
    selectedSection === "indicators" ? loadingIndicators : false;

  // Quant tables that scroll inside their own bounded box with a frozen column
  // header (matching the report editor), so the header stays pinned while the
  // body scrolls rather than scrolling with the whole page.
  const fillHeight =
    !!selectedProdocId &&
    ["workplan", "indicators", "risk"].includes(selectedSection);

  const currentSection = PRODOC_SECTIONS.find((s) => s.value === selectedSection) ?? null;

  // Every section opens at the top: reset the page scroller and any table's own
  // scroll box, which would otherwise keep the previous position.
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    root.scrollTo({ top: 0 });
    root.querySelectorAll<HTMLElement>('[class*="overflow-"]').forEach((el) => {
      if (el.scrollTop > 0) el.scrollTop = 0;
    });
  }, [selectedSection]);

  const nextSection = (() => {
    const i = navSections.findIndex((s) => s.value === selectedSection);
    return i >= 0 && i < navSections.length - 1 ? navSections[i + 1] : null;
  })();

  const prevSection = (() => {
    const i = navSections.findIndex((s) => s.value === selectedSection);
    return i > 0 ? navSections[i - 1] : null;
  })();

  // Frozen column header for the inline risk/indicators tables: pin each header
  // cell to the top of the bounded scroll box. The tables are border-collapse,
  // so the collapsed bottom border vanishes on sticky cells — an inset box-shadow
  // redraws it. Opaque bg keeps scrolled rows from showing through.
  const stickyHead = fillHeight ? "sticky top-0 z-10 bg-neutral-100" : "";
  const stickyHeadStyle = fillHeight ? { boxShadow: "inset 0 -1px 0 var(--border)" } : undefined;
  // The new-risk entry row pins to the bottom of the scroll box so it stays
  // visible however many risks scroll above it (opaque bg, top edge redrawn).
  const stickyFoot = fillHeight ? "sticky bottom-0 z-10 bg-neutral-50" : "";
  const stickyFootStyle = fillHeight ? { boxShadow: "inset 0 1px 0 var(--border)" } : undefined;

  return (
    // Reuse the report editor's comment thread system for the project document:
    // comments are keyed on a reports.id, and a prodoc IS a reports row, so the
    // same provider/route power admin↔partner comments here with no new backend.
    // Partners are read-only (view + confirm addressed); admins add/resolve/delete.
    <CommentsProvider
      reportId={selectedProdocId ? Number(selectedProdocId) : null}
      enabled={!!selectedProdocId}
      readOnly={isPartner}
      role={isPartner ? "partner" : "admin"}
      editable={!isPartner || !statusReadOnly}
    >
    <div className="flex flex-col h-full">

      {/* Header */}
      <div className="on-dark bg-neutral-950 text-white px-8 min-h-32 py-4 flex items-center justify-between gap-12 shrink-0">
        <div className="min-w-0 flex-1">
          {/* Title, then the page locator under it. The section is named by the
              headline on the page itself, not up here. */}
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="t-title-banner truncate min-w-0 cursor-default">{labels.partnerProject.projectDocument}</h1>
            {(() => {
              // The project's whole span, the same "Mon YYYY — Mon YYYY" as a Final Report's pill
              // (end date if set, else start + months). Hidden without a start date.
              const period = selectedDoc
                ? reportingPeriod({
                    data_type: "report", report_type: "final", year: 0,
                    project_start_date: selectedDoc.project_start_date,
                    project_duration_months: selectedDoc.project_duration_months,
                    end_date: selectedDoc.end_date,
                  })
                : null;
              return period ? <PeriodChip period={period} info={false} /> : null;
            })()}
          </div>
          {/* Under the title: "<lead partner's short name> › <project name>", the same for admins
              and partners and the same as the report headers. */}
          {selectedDoc && (
            <Tooltip>
              <TooltipTrigger asChild>
                <p className="text-sm text-neutral-400 mt-1 truncate cursor-default">
                  {selectedDoc.partner_short_name}
                  <span className="mx-1">›</span>
                  <span className="text-neutral-200">{selectedDoc.project_title}</span>
                </p>
              </TooltipTrigger>
              <TooltipContent>{selectedDoc.project_title}</TooltipContent>
            </Tooltip>
          )}
          <MptfoProjectLine number={selectedDoc?.mptfo_project_number} />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Save indicator for every section that writes (review feedback):
              autosave editors report via the callback prop; the risk/indicator
              inline saves call handleSaveStateChange around their fetches. */}
          {selectedProdocId && ["general", "narratives", "sdg", "indicators", "risk", "expenditure", "workplan"].includes(selectedSection) && (
            <AutosaveIndicator state={editorSaveState} tone="dark" />
          )}

          {/* Hidden on Review & Submit, which has its own Print button. */}
          {selectedProdocId && selectedSection !== "review" && (
            <Button
              size="sm"
              className="h-9 shrink-0"
              onClick={() => window.open(`/prodoc-print/${selectedProdocId}?auto=1`, "_blank")}
            >
              <Printer className="size-4 mr-1.5" />
              {labels.prodocEditor.print}
            </Button>
          )}

        </div>
      </div>

      {/* Content — quant tables fill the leftover height and scroll inside their
          own box (single scroller, frozen header); every other section scrolls here. */}
      <div ref={contentRef} className={cn("flex-1 px-8 py-6", fillHeight ? "flex flex-col min-h-0 overflow-hidden" : "overflow-auto")}>
        {/* Page headline: the section's name, big, so similar-looking sections
            can't be confused. */}
        {currentSection && selectedProdocId && (
          <h2 className="text-2xl font-bold text-neutral-900 mb-4 shrink-0">{currentSection.label}</h2>
        )}

        {error && (
          <Notice variant="error" className="mb-4">
            {error}
          </Notice>
        )}
        {toast}

        {statusReadOnly && selectedProdocId && (
          <Notice variant="status" icon={<Lock />} className="mb-4">
            {viewOnlyText(selectedDoc?.status, labels.prodocEditor.viewOnly.noun)}
          </Notice>
        )}

        {/* Lock acquisition in progress */}
        {!statusReadOnly && selectedProdocId && lockPhase === "acquiring" && (
          <Notice variant="neutral" icon={<Loader2 className="animate-spin" />} className="mb-4">
            {labels.prodocEditor.lock.checking}
          </Notice>
        )}

        {/* Editing session ended due to inactivity */}
        {!statusReadOnly && selectedProdocId && lockPhase === "timed-out" && (
          <Notice
            variant="status"
            icon={<Lock />}
            className="mb-4"
            action={<Button size="sm" variant="outline" onClick={handleStartEditing}>{labels.prodocEditor.startEditing}</Button>}
          >
            {labels.prodocEditor.lock.timedOut}
          </Notice>
        )}

        {/* Another session holds the lock */}
        {!statusReadOnly && selectedProdocId && lockPhase === "blocked" && lockHolder && (
          <Notice variant="status" icon={<Lock />} className="mb-4">
            <b>{lockHolder.name}</b> {labels.prodocEditor.lock.heldBy}
          </Notice>
        )}

        {/* Lock just freed — user must click to claim it */}
        {!statusReadOnly && selectedProdocId && lockPhase === "available" && (
          <Notice
            variant="success"
            className="mb-4"
            action={<Button size="sm" variant="outline" onClick={handleStartEditing}>{labels.prodocEditor.startEditing}</Button>}
          >
            {labels.prodocEditor.lock.available}
          </Notice>
        )}

        {/* Inactivity warning — lock will expire in ~1 minute */}
        {!statusReadOnly && selectedProdocId && lockPhase === "warning" && (
          <Notice
            variant="status"
            icon={<AlertTriangle />}
            className="mb-4"
            action={<Button size="sm" variant="outline" onClick={noteEdit}>{labels.prodocEditor.lock.keepEditing}</Button>}
          >
            {labels.prodocEditor.lock.expiring}
          </Notice>
        )}

        {/* Section-level comment thread for finalizing the project document: admins
            leave a note on the current section for the partner to address, partners
            see and confirm it. `item_id` null anchors it to the whole section. Kept
            OUTSIDE the read-only fieldset below so admins can still comment on an
            Under Review document and partners can still confirm on a locked one.
            (Partners see nothing here until a comment exists — ItemComments self-hides.) */}
        {selectedProdocId && !sectionLoading && selectedSection !== "review" && (
          <div className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
            {!isPartner && <span>{labels.prodocEditor.commentOnSection}</span>}
            <ItemComments section={selectedSection} itemId={null} />
          </div>
        )}

        {/* Title sentence for the quant tabs (review feedback): the other sections'
            editors render their own tabInstructions box; these four sections render
            inline here. Shown when view-only too, below the locked banner. */}
        {selectedProdocId &&
          ["indicators", "risk", "expenditure", "workplan"].includes(selectedSection) && (
          <Notice variant="info" className="mb-4">
            {selectedSection === "workplan"
              ? <WorkplanInstruction text={labels.tabInstructions.prodocWorkplan} />
              : formatInstruction(
                  selectedSection === "indicators" ? labels.tabInstructions.prodocIndicators
                  : selectedSection === "risk" ? labels.tabInstructions.prodocRisk
                  : labels.tabInstructions.prodocBudgets)}
          </Notice>
        )}

        {/* Two complementary read-only mechanisms lock a view-only prodoc, mirroring
            the report editor:
            (1) the disabled <fieldset> natively locks every native control inside
            (input, textarea, checkbox, button) while keeping scrolling/selection;
            (2) <ReadOnlyProvider> locks every Radix Select in the subtree — those
            portalled triggers are NOT reliably disabled by fieldset[disabled] (a
            Chromium/WebKit quirk), so without it the General Info status/relationship
            and SDG goal/target dropdowns would stay live on a closed document.
            Keep the fieldset at its default (block) display: a flex/grid fieldset
            worsens the cascade bug for native controls too. If a section ever needs a
            fill-height flex layout, put the flex on an inner wrapper, not the fieldset.
            The header status dropdown sits outside this subtree so admins can still
            reopen a closed prodoc. */}
        <ReadOnlyProvider readOnly={readOnly}>
        <fieldset disabled={readOnly} className={cn("min-w-0 border-0 p-0 m-0", fillHeight && "flex-1 min-h-0")}>
        <div
          className={cn("min-w-0", fillHeight && "flex flex-col h-full min-h-0")}
          onClick={noteEdit}
          onInput={noteEdit}
        >
        {!selectedProdocId ? (
          !params.project ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
              <FileQuestion className="size-10 opacity-30" />
              <p className="text-sm">
                {loadingDocs || (isPartner && docs.length > 0)
                  ? labels.common.loading
                  : isPartner
                    ? labels.prodocEditor.noDocumentForPartner
                    : labels.prodocEditor.selectProject}
              </p>
            </div>
          ) : loadingDocs ? (
            <div className="flex items-center gap-2 py-8 justify-center text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span className="text-sm">{labels.prodocEditor.loadingDocument}</span>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
              <FileQuestion className="size-10 opacity-30" />
              <p className="text-sm">{labels.prodocEditor.notFound}</p>
            </div>
          )

        ) : (
          <>
            {visitedRef.current.has("general") && (
              <div hidden={selectedSection !== "general"}>
                {selectedDoc ? <GeneralInfoAdminEditor projectId={selectedDoc.project_id} onSaveStateChange={handleSaveStateChange} isAdmin={!isPartner} readOnly={readOnly} pushCommand={pushCommand} /> : null}
              </div>
            )}

            {visitedRef.current.has("risk") && (
              <div hidden={selectedSection !== "risk"} className={cn(fillHeight ? "flex flex-col flex-1 min-h-0 gap-3" : "space-y-3")}>
                {loadingRisk && risks.length === 0 ? (
                  <LoadingState className="py-8" />
                ) : risks.length === 0 && !showAddRiskRow ? (
                  <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
                    {labels.adminEditor.emptyRisks}
                  </div>
                ) : (
                  <div className={cn("scroll-fade rounded-xl border bg-card overflow-auto min-h-0", !fillHeight && "max-h-[28rem]")}>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className={cn("border-b", HEAD_BG)}>
                          <th className={cn("text-left px-4 py-3 w-8", stickyHead, HEAD_COLOR, HEAD_TEXT)} style={stickyHeadStyle}>{labels.risk.columns.number}</th>
                          <th className={cn("text-left px-4 py-3 w-96", stickyHead, HEAD_COLOR, HEAD_TEXT)} style={stickyHeadStyle}>{labels.risk.columns.risk}<RequiredMark /></th>
                          <th className={cn("text-left px-4 py-3 w-32", stickyHead, HEAD_COLOR, HEAD_TEXT)} style={stickyHeadStyle}>{labels.risk.columns.likelihood}<RequiredMark /></th>
                          <th className={cn("text-left px-4 py-3 w-32", stickyHead, HEAD_COLOR, HEAD_TEXT)} style={stickyHeadStyle}>{labels.risk.columns.impact}<RequiredMark /></th>
                          <th className={cn("text-left px-4 py-3 w-28", stickyHead, HEAD_COLOR, HEAD_TEXT)} style={stickyHeadStyle}>{labels.risk.columns.riskLevel}</th>
                          <th className={cn("text-left pl-4 pr-2 py-3", stickyHead, HEAD_COLOR, HEAD_TEXT)} style={stickyHeadStyle}>{labels.risk.columns.approvedMitigation}</th>
                          <th className={cn("text-left px-4 py-3 w-[1%] whitespace-nowrap", stickyHead, HEAD_COLOR, HEAD_TEXT)} style={stickyHeadStyle}>{labels.risk.columns.actions}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {risks.map((risk, i) => {
                          const isEditing = editingRiskId === risk.id;
                          return (
                            <Fragment key={risk.id}>
                            <tr className="transition-colors hover:bg-muted/20">
                              <td className="px-4 py-3 text-sm tabular-nums text-crafd-grey-600 align-top"><div className="flex h-8 items-center">{i + 1}.</div></td>
                              {isEditing ? (
                                <>
                                  <td className="px-4 py-3 align-top">
                                    <div className="flex flex-col gap-2">
                                      <Input value={editingRiskName} onChange={(e) => { setEditingRiskName(e.target.value); if (editRiskErrors.name) setEditRiskErrors((p) => ({ ...p, name: false })); }} placeholder={labels.placeholders.riskName} className={cn("text-sm", editRiskErrors.name && "border-destructive focus-visible:ring-destructive")} autoFocus />
                                      <Textarea value={editingRiskDescription} onChange={(e) => { setEditingRiskDescription(e.target.value); if (editRiskErrors.description) setEditRiskErrors((p) => ({ ...p, description: false })); }} placeholder={labels.placeholders.riskDescription} className={cn("text-sm min-h-[60px] resize-y", editRiskErrors.description && "border-destructive focus-visible:ring-destructive")} />
                                      <MultiSelect optionKey="riskCategory" value={editingRiskCategory} onChange={setEditingRiskCategory} placeholder={labels.placeholders.riskCategories} />
                                      {riskOwners.available && <RiskOwnerSelect options={riskOwners.options} value={editingRiskOwner} onChange={setEditingRiskOwner} />}
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 align-top">
                                    <ScaleSelect kind="likelihood" value={risk.likelihood} placeholder={labels.risk.selectLikelihood} onValueChange={(v) => updateRiskAssessment(risk.id, { likelihood: v })} />
                                  </td>
                                  <td className="px-4 py-3 align-top">
                                    <ScaleSelect kind="impact" value={risk.impact} placeholder={labels.risk.selectImpact} onValueChange={(v) => updateRiskAssessment(risk.id, { impact: v })} />
                                  </td>
                                  <td className="px-4 py-3 align-top">
                                    <div className="flex h-8 items-center"><RiskLevelBadge likelihood={risk.likelihood} impact={risk.impact} /></div>
                                  </td>
                                  <td className="px-4 py-3 align-top">
                                    <Textarea value={editingRiskApprovedMitigation} onChange={(e) => setEditingRiskApprovedMitigation(e.target.value)} placeholder={labels.placeholders.approvedMitigation} className="text-sm min-h-[80px] resize-y" />
                                  </td>
                                  <td className="px-4 py-3 align-top">
                                    <div className="flex items-center justify-end gap-2">
                                      <Button size="sm" variant="outline" onClick={() => handleRiskEditSave(risk.id)}>{labels.adminEditor.save}</Button>
                                      <Button size="sm" variant="outline" onClick={() => { setEditingRiskId(null); setEditingRiskName(""); setEditingRiskDescription(""); setEditingRiskCategory([]); setEditingRiskApprovedMitigation(""); setEditRiskErrors({ name: false, description: false }); }}>{labels.common.cancel}</Button>
                                    </div>
                                  </td>
                                </>
                              ) : (
                                <>
                                  <td className="px-4 py-3 align-top">
                                    <div className="flex items-start gap-2">
                                      <div className="flex-1 min-w-0">
                                        <p className="text-sm font-medium">{risk.risk_name}</p>
                                        {risk.risk_description && (
                                          <ClampedText text={risk.risk_description} className="text-xs text-muted-foreground mt-0.5" expanded={expandedRiskIds.has(risk.id)} onToggle={() => toggleRiskExpanded(risk.id)} />
                                        )}
                                        {((risk.risk_category && risk.risk_category.length > 0) || riskOwners.available) && (
                                          <div className="mt-1.5 flex flex-wrap gap-1">
                                            {riskOwners.available && <RiskOwnerTag options={riskOwners.options} value={ownerValueOf(risk.effective_owner_org)} />}
                                            {(risk.risk_category ?? []).map((cat) => (
                                              <Tag key={cat}>{cat}</Tag>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 align-top">
                                    <ScaleSelect kind="likelihood" value={risk.likelihood} placeholder={labels.risk.selectLikelihood} onValueChange={(v) => updateRiskAssessment(risk.id, { likelihood: v })} />
                                  </td>
                                  <td className="px-4 py-3 align-top">
                                    <ScaleSelect kind="impact" value={risk.impact} placeholder={labels.risk.selectImpact} onValueChange={(v) => updateRiskAssessment(risk.id, { impact: v })} />
                                  </td>
                                  <td className="px-4 py-3 align-top">
                                    <div className="flex h-8 items-center"><RiskLevelBadge likelihood={risk.likelihood} impact={risk.impact} /></div>
                                  </td>
                                  <td className="pl-4 pr-2 py-3 align-top">
                                    {risk.approved_mitigation
                                      ? <ClampedText text={risk.approved_mitigation} className="text-sm text-muted-foreground" expanded={expandedRiskIds.has(risk.id)} onToggle={() => toggleRiskExpanded(risk.id)} />
                                      : <span className="text-sm text-muted-foreground/40">—</span>}
                                  </td>
                                  <td className="px-4 py-3 align-top">
                                    <div className="flex h-8 items-center justify-start gap-2">
                                      <button onClick={() => { setEditingRiskId(risk.id); setEditingRiskOwner(ownerValueOf(risk.effective_owner_org)); setEditingRiskName(risk.risk_name); setEditingRiskDescription(risk.risk_description ?? ""); setEditingRiskCategory(risk.risk_category ?? []); setEditingRiskApprovedMitigation(risk.approved_mitigation ?? ""); setEditRiskErrors({ name: false, description: false }); }} className="text-muted-foreground enabled:hover:text-foreground transition-colors disabled:cursor-default disabled:opacity-40">
                                        <Pencil className="size-3.5" />
                                      </button>
                                      <button onClick={() => handleRiskDelete(risk.id)} disabled={deletingRiskId === risk.id} className="text-muted-foreground enabled:hover:text-destructive transition-colors disabled:opacity-40 disabled:cursor-default">
                                        {deletingRiskId === risk.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                                      </button>
                                    </div>
                                  </td>
                                </>
                              )}
                            </tr>
                            {!isEditing && expandedRiskIds.has(risk.id) && (risk.risk_description || risk.approved_mitigation) && (
                              <tr className="bg-crafd-yellow-50">
                                <td colSpan={4} className="px-4 pb-4 pt-1">
                                  {risk.risk_description && (
                                    <div>
                                      <p className="text-xs font-semibold text-crafd-grey-600 mb-1">{labels.risk.columns.riskDescription}</p>
                                      <p className="text-sm text-crafd-grey-800 whitespace-pre-wrap">{risk.risk_description}</p>
                                    </div>
                                  )}
                                </td>
                                <td />
                                <td colSpan={2} className="px-4 pb-4 pt-1">
                                  {risk.approved_mitigation && (
                                    <div>
                                      <p className="text-xs font-semibold text-crafd-grey-600 mb-1">{labels.risk.columns.approvedMitigation}</p>
                                      <p className="text-sm text-crafd-grey-800 whitespace-pre-wrap">{risk.approved_mitigation}</p>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                            </Fragment>
                          );
                        })}
                        {showAddRiskRow && (
                          <>
                            <tr className="bg-muted/10">
                              <td className={cn("px-4 py-3 text-sm tabular-nums text-crafd-grey-600 align-top", stickyFoot)} style={stickyFootStyle}><div className="flex h-8 items-center">{risks.length + 1}.</div></td>
                              <td className={cn("px-4 py-3 align-top", stickyFoot)} style={stickyFootStyle}>
                                <div className="flex flex-col gap-2">
                                  <Input placeholder={labels.placeholders.riskName} value={newRiskName} onChange={(e) => { setNewRiskName(e.target.value); if (newRiskErrors.name) setNewRiskErrors((p) => ({ ...p, name: false })); }} className={cn("text-sm", newRiskErrors.name && "border-destructive focus-visible:ring-destructive")} autoFocus />
                                  <Textarea placeholder={labels.placeholders.riskDescription} value={newRiskDescription} onChange={(e) => { setNewRiskDescription(e.target.value); if (newRiskErrors.description) setNewRiskErrors((p) => ({ ...p, description: false })); }} className={cn("text-sm min-h-[60px] resize-y", newRiskErrors.description && "border-destructive focus-visible:ring-destructive")} />
                                  <MultiSelect optionKey="riskCategory" value={newRiskCategory} onChange={setNewRiskCategory} placeholder={labels.placeholders.riskCategories} />
                                  {riskOwners.available && <RiskOwnerSelect options={riskOwners.options} value={newRiskOwner} onChange={setNewRiskOwner} />}
                                  {(newRiskErrors.name || newRiskErrors.description || newRiskErrors.likelihood || newRiskErrors.impact) && (
                                    <p className="text-xs text-destructive">{labels.prodocEditor.riskIncomplete}</p>
                                  )}
                                </div>
                              </td>
                              <td className={cn("px-4 py-3 align-top", stickyFoot)} style={stickyFootStyle}>
                                <div className={cn(newRiskErrors.likelihood && "rounded-md ring-1 ring-destructive")}>
                                  <ScaleSelect kind="likelihood" value={newRiskLikelihood} placeholder={labels.risk.selectLikelihood} onValueChange={(v) => { setNewRiskLikelihood(v); if (newRiskErrors.likelihood) setNewRiskErrors((p) => ({ ...p, likelihood: false })); }} />
                                </div>
                              </td>
                              <td className={cn("px-4 py-3 align-top", stickyFoot)} style={stickyFootStyle}>
                                <div className={cn(newRiskErrors.impact && "rounded-md ring-1 ring-destructive")}>
                                  <ScaleSelect kind="impact" value={newRiskImpact} placeholder={labels.risk.selectImpact} onValueChange={(v) => { setNewRiskImpact(v); if (newRiskErrors.impact) setNewRiskErrors((p) => ({ ...p, impact: false })); }} />
                                </div>
                              </td>
                              <td className={cn("px-4 py-3 align-top", stickyFoot)} style={stickyFootStyle}>
                                <div className="flex h-8 items-center"><RiskLevelBadge likelihood={newRiskLikelihood} impact={newRiskImpact} /></div>
                              </td>
                              {/* Mitigation and Actions merged for the draft row: the textarea at full
                                  width, Save / Cancel underneath — so the Actions column keeps its width. */}
                              <td colSpan={2} className={cn("px-4 py-3 align-top", stickyFoot)} style={stickyFootStyle}>
                                <div className="space-y-2">
                                  <Textarea placeholder={labels.placeholders.approvedMitigation} value={newRiskApprovedMitigation} onChange={(e) => setNewRiskApprovedMitigation(e.target.value)} className="text-sm min-h-[80px] resize-y" />
                                  <div className="flex items-center justify-end gap-2">
                                    <Button size="sm" variant="outline" onClick={handleRiskAdd} disabled={addingRisk}>
                                      {addingRisk ? <Loader2 className="size-4 animate-spin" /> : labels.adminEditor.save}
                                    </Button>
                                    <Button size="sm" variant="outline" onClick={() => { setShowAddRiskRow(false); setNewRiskName(""); setNewRiskDescription(""); setNewRiskCategory([]); setNewRiskLikelihood(null); setNewRiskImpact(null); setNewRiskApprovedMitigation(""); setNewRiskErrors({ name: false, description: false, likelihood: false, impact: false }); }}>{labels.common.cancel}</Button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                            </>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
                {!showAddRiskRow && !readOnly && (
                  <div className="flex justify-end">
                    <Button type="button" variant="add" size="sm" onClick={() => { setNewRiskOwner("lead"); setShowAddRiskRow(true); }} className="gap-1 disabled:cursor-default disabled:opacity-40">
                      <Plus className="size-4" />{labels.prodocEditor.addRisk}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {visitedRef.current.has("indicators") && (
              <div hidden={selectedSection !== "indicators"} className={cn(fillHeight && "flex flex-col flex-1 min-h-0")}>
                {loadingIndicators && indicatorLines.length === 0 ? (
                  <LoadingState className="py-8" />
                ) : (
                  <ProdocIndicatorsSection
                    lines={indicatorLines}
                    indicatorItems={indicatorComboItems}
                    onAdd={handleIndicatorSelect}
                    onCreate={handleProdocIndicatorCreate}
                    onEdit={handleProdocIndicatorEdit}
                    onUpdateValues={handleProdocIndicatorValues}
                    onDelete={handleIndicatorDelete}
                    isAdmin={!isPartner}
                    readOnly={readOnly}
                    fillHeight={fillHeight}
                    activities={activities}
                    otherDocsWithData={otherDocsWithData}
                    standardToAdd={isPartner ? [] : library
                      .filter((lib) => lib.is_standard && !indicatorLines.some((l) => l.indicator_id === lib.id))
                      .map((lib) => {
                        // "IN-12 · name": typing the code in the picker finds the indicator.
                        const code = formatIndicatorCode(lib.code_number);
                        return { id: lib.id, label: code ? `${code} · ${lib.name}` : lib.name, hint: labels.indicators.prodocTable.standardTag, is_standard: true };
                      })}
                  />
                )}
              </div>
            )}

            {visitedRef.current.has("narratives") && (
              <div hidden={selectedSection !== "narratives"}>
                {selectedDoc ? <NarrativesAdminEditor projectId={selectedDoc.project_id} onSaveStateChange={handleSaveStateChange} readOnly={readOnly} /> : null}
              </div>
            )}

            {visitedRef.current.has("sdg") && (
              <div hidden={selectedSection !== "sdg"}>
                {selectedDoc ? <SdgTargetsEditor projectId={selectedDoc.project_id} onSaveStateChange={handleSaveStateChange} readOnly={readOnly} /> : null}
              </div>
            )}

            {!isPartner && visitedRef.current.has("signatures") && (
              <div hidden={selectedSection !== "signatures"}>
                {selectedDoc ? <SignaturesEditor projectId={selectedDoc.project_id} readOnly={readOnly} /> : null}
              </div>
            )}


            {visitedRef.current.has("documents") && (
              <div hidden={selectedSection !== "documents"}>
                {selectedDoc ? <DocumentsEditor projectId={selectedDoc.project_id} readOnly={readOnly} /> : null}
              </div>
            )}

            {visitedRef.current.has("workplan") && (
              <div hidden={selectedSection !== "workplan"} className={cn(fillHeight && "flex flex-col flex-1 min-h-0")}>
                {selectedDoc ? (
                  <WorkplanAdminEditor projectId={selectedDoc.project_id} defaultAgent={selectedDoc.partner_short_name} onSaveStateChange={handleSaveStateChange} fillHeight={fillHeight} pushCommand={pushCommand} />
                ) : null}
              </div>
            )}

            {visitedRef.current.has("expenditure") && (
              <div hidden={selectedSection !== "expenditure"}>
                {selectedDoc ? (
                  <div className="space-y-6">
                    <ExpenditureAdminEditor projectId={selectedDoc.project_id} isAdmin={!isPartner} onSaveStateChange={handleSaveStateChange} fillHeight={false} refreshKey={expenditureRefreshKey} />
                    <TrancheScheduleEditor projectId={selectedDoc.project_id} onSaveStateChange={handleSaveStateChange} isAdmin={!isPartner} readOnly={readOnly} refreshKey={expenditureRefreshKey} />
                  </div>
                ) : null}
              </div>
            )}
          </>
        )}
        </div>
        </fieldset>
        </ReadOnlyProvider>
        {/* Review & Submit sits outside the read-only fieldset (like the report
            editor's) so Submit stays hoverable and clickable on a locked document
            and can say why it can't be submitted; the agreement and Submit carry
            their own guards. */}
        {selectedProdocId && visitedRef.current.has("review") && (
          <div hidden={selectedSection !== "review"}>
            {selectedDoc ? (
              <ReviewSubmitPage
                incomplete={incompleteForReview}
                issues={serverIssues}
                checking={sectionComplete === null || checkingSubmit}
                onGoTo={handleSectionChange}
                agreed={agreed}
                onAgreedChange={handleAgreedChange}
                agreementEditable={submitOpen && !readOnly}
                onPrint={() => window.open(`/prodoc-print/${selectedProdocId}?auto=1`, "_blank")}
                nextSteps={labels.reviewPage.nextStepsProdoc}
                submit={{
                  open: submitOpen,
                  allowed: isPartner && submitOpen,
                  incompleteNote: labels.prodocEditor.submitIncomplete,
                  notAllowedNote: isPartner && !submitOpen
                    ? selectedDoc.status === "Approved" ? labels.prodocEditor.submitApproved : labels.prodocEditor.submitUnderReview
                    : labels.prodocEditor.submitNotAllowed,
                  loading: submitLoading,
                  error: submitError,
                  onSubmit: handleSubmit,
                }}
                // Same page for admins (a mirror of the partner's view); only
                // the feedback form can't be filled in by them.
                feedback={{ reportId: selectedDoc.id, documentLabel: `${labels.partnerProject.projectDocument} – ${selectedDoc.project_title}`, readOnly: !isPartner }}
              />
            ) : null}
          </div>
        )}
      </div>
      {selectedProdocId && (
        <SectionNavBar
          back={prevSection ? { label: prevSection.label, onClick: () => handleSectionChange(prevSection.value) } : null}
          next={nextSection ? { label: nextSection.label, onClick: () => handleSectionChange(nextSection.value) } : null}
        >
          {/* Partners submit from the last tab, Review & Submit. */}
          {!isPartner && selectedDoc?.status === "Under Review" ? (
            <ReviewActions
              kind="prodoc"
              docId={selectedDoc.id}
              currentStatus={selectedDoc.status}
              onStatusChanged={(status) => setDocs((prev) => prev.map((d) => (d.id === selectedDoc.id ? { ...d, status } : d)))}
              onError={setError}
            />
          ) : null}
        </SectionNavBar>
      )}
    </div>

    </CommentsProvider>
  );
}
