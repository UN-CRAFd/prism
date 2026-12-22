"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { usePastYears, PastYearChips, FilterChip } from "@/components/report-editor/past-year-chips";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { RequiredMark } from "@/components/ui/required-mark";
import { cn } from "@/lib/utils";
import { HEAD_TEXT, SUBHEAD_TEXT, CURRENT_YEAR_HEAD, HEAD_BG, HEAD_COLOR, SUBHEAD_BG } from "@/components/report-editor/matrix-table";
import labels from "@/lib/labels";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/multi-select";
import { ItemComments } from "@/components/report-editor/comments-context";
import { Badge, ScaleSelect } from "@/components/report-editor/scale-select";
import { SCALE_COLORS, FALLBACK_COLORS, likelihoodLabel, impactLabel, computeRiskLevelKey, reportRiskLevelInputs, mitigationRequired, riskLevelLabel, RISK_LEVEL_COLORS } from "@/lib/risk";
import type { Risk, RiskState, RiskStatus } from "@/components/report-editor/types";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Tag } from "@/components/ui/tag";
import { STATUS_COLORS } from "@/lib/indicators";
import { WordCounter } from "@/components/ui/word-counter";
import { useRiskOwners, RiskOwnerTag, RiskOwnerSelect, ownerValueOf } from "@/components/risk-owner";
import { useStickySet } from "@/components/report-editor/sticky-filter";
import { useReadOnly } from "@/components/ui/read-only-context";

// Final report "During the project, this risk…" answers, coloured like the Indicators status
// "Not achieved" (occurred, red) / "Achieved" (did not occur, green).
const OCCURRED_COLORS = { happened: STATUS_COLORS.not_achieved, unchanged: STATUS_COLORS.achieved } as const;
// Annual report answers, keyed by the STORED risk_status (never by label text, so renaming the
// texts in Settings can't change a colour): unchanged green, changed yellow, happened red.
const ANSWER_COLORS = { ...OCCURRED_COLORS, changed: RISK_LEVEL_COLORS.medium } as const;

// A cell the row's answer doesn't need: a grey dash.
const Dash = () => <span className="text-muted-foreground text-sm">—</span>;

function RiskLevelBadge({ likelihood, impact }: { likelihood: number | null; impact: number | null }) {
  const key = computeRiskLevelKey(likelihood, impact);
  if (!key) return <span className="text-muted-foreground text-sm">—</span>;
  return <Badge colors={RISK_LEVEL_COLORS[key]}>{riskLevelLabel(key)}</Badge>;
}

// Column layout:
//   #(48) | Risk(300) | Last report L(80)+I(80) |
//   Status(170)+Upd.L(100)+Upd.I(100)+[Level]+Upd.Mit.(230) | Actions(80, only when the report has a new risk)
// "Last report" (always shown, read-only, greyed like the chips): the latest previous
// likelihood / impact of a carried-over risk, computed by GET /api/risk; "—" for new risks.
// New risks (source_risk_id NULL): editable with pencil+trash; no status ("—").
// Old risks (source_risk_id NOT NULL): no actions; the Status column ("Since the last
// report, this risk…") drives what the current-year cells show:
//   not answered / unchanged → likelihood, impact, level and mitigation cells are EMPTY
//                              (an 'unchanged' answer is copied into updated_* by the
//                              server for print / history, but not shown here)
//   changed   → likelihood, impact and mitigation editable, all required
//   happened  → likelihood empty; impact + mitigation editable and required
//
// Final reports (isFinal) use the same layout without the updated Likelihood column and
// without a fixed "Last report" pair: "Former reports" year chips (like the budget's)
// pick which earlier reports are shown, each as read-only Likelihood + Impact columns:
//   #(48) | Risk(300) | [chosen former years, 160 each] |
//   During the project, this risk…(170) + Impact(100) + [Level] + Mitigation(rest) | Actions
// Mitigation takes the spare width, so the gaps around Impact stay even.
// "occurred" is stored as risk_status 'happened' and, like 'happened' on an annual report,
// opens the impact and the mitigation (both required); "did not occur" is stored as
// 'unchanged' (the server carries the previous likelihood / impact forward for the
// history). Risks added in a final report are risks that occurred: impact + mitigation.

export interface RiskSectionProps {
  risks: Risk[];
  riskStates: Record<number, RiskState>;
  reportYear: number;
  /** The report's project: the risk owners are its lead + participating organizations. */
  projectId?: number | null;
  isAdmin: boolean;
  /** Final report: "During the project, this risk… occurred / did not occur", no updated likelihood. */
  isFinal?: boolean;

  newRiskName: string;
  setNewRiskName: (v: string) => void;
  newRiskDescription: string;
  setNewRiskDescription: (v: string) => void;
  newRiskCategory: string[];
  setNewRiskCategory: (v: string[]) => void;
  addingRisk: boolean;
  handleRiskAdd: (assessment?: { updated_likelihood: number | null; updated_impact: number | null }, owner?: string) => Promise<boolean>;

  updateRisk: (id: number, patch: Partial<RiskState>) => void;
  handleRiskDelete: (id: number) => Promise<void>;
}

const BASE_MIN_W = 1188;   // min-width of the table (incl. the 160px "Last report" group and the 170px status column)
const LIKELIHOOD_W = 100;  // the updated Likelihood column (not on final reports)
const PAST_GROUP_W = 160;  // one former report's Likelihood + Impact (final reports, when shown)

// Read-only badges for the "Last report" columns. The wrapping cell already has
// opacity-60, so the colours show as suitably muted without further changes.
function HistLikelihood({ v }: { v: number | null | undefined }) {
  if (v == null) return <span className="text-muted-foreground/40">—</span>;
  return <Badge colors={SCALE_COLORS[v] ?? FALLBACK_COLORS}>{likelihoodLabel(v)}</Badge>;
}

function HistImpact({ v }: { v: number | null | undefined }) {
  if (v == null) return <span className="text-muted-foreground/40">—</span>;
  return <Badge colors={SCALE_COLORS[v] ?? FALLBACK_COLORS}>{impactLabel(v)}</Badge>;
}

// Small "Added in YYYY" badge shown under a risk name for non-ProDoc risks.
function AddedBadge({ year }: { year: number }) {
  return (
    <Tag variant="highlight" className="mt-1.5">
      {labels.risk.addedIn.replace("{year}", String(year))}
    </Tag>
  );
}

export function RiskSection({
  risks,
  riskStates,
  reportYear,
  projectId = null,
  isAdmin,
  isFinal = false,
  newRiskName,
  setNewRiskName,
  newRiskDescription,
  setNewRiskDescription,
  newRiskCategory,
  setNewRiskCategory,
  addingRisk,
  handleRiskAdd,
  updateRisk,
  handleRiskDelete,
}: RiskSectionProps) {
  // Current-year cells carry the light-yellow input-column background (as in Work Plan,
  // Indicators and Funding & Expenditure), also when they only show a "—"; none when read-only.
  const readOnly = useReadOnly();
  const [editingRiskId, setEditingRiskId] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftCategory, setDraftCategory] = useState<string[]>([]);
  // Risk owner (lead + participating organizations of the project); nothing shows until
  // db/add-risk-owner.sql has run. Carried-over risks show it read-only; risks added here pick it.
  const owners = useRiskOwners(projectId);
  const [draftOwner, setDraftOwner] = useState("lead");
  const [newOwner, setNewOwner] = useState("lead");

  // The draft row for a new risk: opened by "Add risk", nothing is created until
  // Save. Its field values live in the parent (newRisk*), as the old form's did.
  const [showAddRow, setShowAddRow] = useState(false);
  const [addTried, setAddTried] = useState(false);
  const [newLikelihood, setNewLikelihood] = useState<number | null>(null);
  const [newImpact, setNewImpact] = useState<number | null>(null);
  const draftRowRef = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (showAddRow) draftRowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [showAddRow]);

  // Only a NEWLY ADDED risk row is highlighted yellow, fading back to white after ~2 s;
  // editing an existing row never highlights it. saveNewRisk remembers the ids that
  // existed before the add, and the effect picks out the one that appears afterwards.
  const [freshRiskId, setFreshRiskId] = useState<number | null>(null);
  const idsBeforeAddRef = useRef<Set<number> | null>(null);
  const freshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const before = idsBeforeAddRef.current;
    if (!before) return;
    const added = risks.find((r) => !before.has(r.id));
    if (!added) return;
    idsBeforeAddRef.current = null;
    if (freshTimer.current) clearTimeout(freshTimer.current);
    setFreshRiskId(added.id);
    freshTimer.current = setTimeout(() => setFreshRiskId(null), 2000);
  }, [risks]);
  useEffect(() => () => { if (freshTimer.current) clearTimeout(freshTimer.current); }, []);

  async function saveNewRisk() {
    // A final report records no likelihood for a new risk (it occurred), only its impact.
    const ownerMissing = owners.available && !owners.options.some((o) => o.value === newOwner);
    if (!newRiskName.trim() || !newRiskDescription.trim() || newImpact == null || (!isFinal && newLikelihood == null) || ownerMissing) {
      setAddTried(true);
      return;
    }
    idsBeforeAddRef.current = new Set(risks.map((r) => r.id));
    const added = await handleRiskAdd({ updated_likelihood: isFinal ? null : newLikelihood, updated_impact: newImpact }, owners.available ? newOwner : undefined);
    if (!added) idsBeforeAddRef.current = null;
    if (added) {
      setShowAddRow(false);
      setAddTried(false);
      setNewLikelihood(null);
      setNewImpact(null);
      setNewOwner("lead");
    }
  }

  function cancelNewRisk() {
    setShowAddRow(false);
    setAddTried(false);
    setNewLikelihood(null);
    setNewImpact(null);
    setNewRiskName("");
    setNewRiskDescription("");
    setNewRiskCategory([]);
    setNewOwner("lead");
  }

  // The Actions column only exists when there is something to act on: a
  // risk added in this report (carried-over risks can't be edited or deleted).
  const hasNewRisk = risks.some((r) => r.source_risk_id === null);

  // "Former reports" chips (final reports): every earlier report year any risk
  // appears in. Each chip shown adds that year's Likelihood + Impact, read-only.
  const historyYears = useMemo(
    () => (isFinal ? [...new Set(risks.flatMap((r) => (r.history ?? []).map((h) => h.year))), reportYear] : []),
    [isFinal, risks, reportYear],
  );
  const { pastYears, shownYears, toggleYear } = usePastYears(historyYears, isFinal ? reportYear : null, "risk");
  const shownPast = pastYears.filter((y) => shownYears.has(y));
  const histFor = (risk: Risk, year: number) => (risk.history ?? []).find((h) => h.year === year);

  const showLikelihood = !isFinal;
  // Annual reports: one chip shows / hides the fixed "Last report" group (shown by default, so
  // the sticky set holds the HIDE flag). A final report has no such group.
  const [lastReportHidden, updateLastReportHidden] = useStickySet<string>("risk-last-report");
  const showLastReport = !isFinal && !lastReportHidden.has("hidden");
  const toggleLastReport = () => updateLastReportHidden((prev) => {
    const next = new Set(prev);
    if (next.has("hidden")) next.delete("hidden"); else next.add("hidden");
    return next;
  });
  // A final report drops the updated Likelihood and the fixed "Last report" pair (160); an
  // annual report drops the pair while its chip is off.
  const minWidth = BASE_MIN_W - (showLikelihood ? 0 : LIKELIHOOD_W) - (showLastReport ? 0 : 160) + shownPast.length * PAST_GROUP_W - (hasNewRisk ? 0 : 80);
  // Draft row: the form spans Risk, the former years, Last report, the status and
  // the assessment (Likelihood, Impact); on an admin report it stops before Risk level.
  const formCols = 1 + 2 * shownPast.length + (showLastReport ? 2 : 0) + 1 + (showLikelihood ? 1 : 0) + 1;

  // "Since the last report, this risk…": picking a response resets the current-year
  // assessment. 'changed' / 'happened' start from empty likelihood, impact and
  // mitigation ('happened' keeps likelihood null); on save 'unchanged' makes the server
  // copy the previous values into updated_* (its cells stay empty here).
  function setRiskStatus(riskId: number, next: RiskStatus | null) {
    updateRisk(riskId, {
      risk_status: next,
      updated_likelihood: null,
      updated_impact: null,
      updated_mitigation: "",
    });
  }

  function startEdit(risk: Risk, state: RiskState) {
    setEditingRiskId(risk.id);
    setDraftName(state.risk_name);
    setDraftDescription(state.risk_description);
    setDraftCategory(state.risk_category);
    setDraftOwner(state.risk_owner);
  }

  function handleSaveEdit(id: number) {
    if (!draftName.trim()) return;
    if (owners.available && !owners.options.some((o) => o.value === draftOwner)) return;
    updateRisk(id, { risk_name: draftName.trim(), risk_description: draftDescription, risk_category: draftCategory, ...(owners.available ? { risk_owner: draftOwner } : {}) });
    setEditingRiskId(null);
  }

  // Sub-header cell classes for the "Last report" columns (read-only, greyed).
  const histSubHead = cn("px-2 py-1.5 text-left border-b", SUBHEAD_BG, HEAD_COLOR, SUBHEAD_TEXT);
  // Current-year sub-header cell classes.
  const curSubHead = cn("px-2 py-1.5 text-left border-b", SUBHEAD_TEXT, HEAD_COLOR, CURRENT_YEAR_HEAD);

  return (
    <div className="space-y-4">
      {/* Former reports (final reports): same year chips as the budget's. */}
      {isFinal && <PastYearChips pastYears={pastYears} shownYears={shownYears} onToggle={toggleYear} />}
      {/* Annual reports: a single chip for the "Last report" columns. */}
      {!isFinal && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-muted-foreground">{labels.common.formerReports}</span>
          <FilterChip on={showLastReport} onClick={toggleLastReport}>{labels.risk.lastReport}</FilterChip>
        </div>
      )}
      {risks.length === 0 && !showAddRow ? (
        <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
          {labels.partnerEditor.emptyRisks}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="text-sm border-separate border-spacing-0" style={{ minWidth: `${minWidth}px`, width: "100%" }}>
            <thead>
              {/* Row 1: group labels */}
              <tr className={HEAD_TEXT}>
                <th rowSpan={2} className={cn("text-left px-3 py-2 border-b align-bottom", HEAD_COLOR, HEAD_BG)} style={{ width: 48, minWidth: 48 }}>
                  {labels.risk.columns.number}
                </th>
                <th rowSpan={2} className={cn("text-left px-3 py-2 border-b align-bottom", HEAD_COLOR, HEAD_BG)} style={{ width: 300, minWidth: 300 }}>
                  {labels.risk.columns.risk}<RequiredMark />
                </th>

                {/* Former reports (final reports, when their chip is on): read-only
                    likelihood + impact as that report recorded them. */}
                {shownPast.map((y) => (
                  <th key={y} colSpan={2} className={cn("px-2 py-2 text-center border-l border-b", HEAD_COLOR, HEAD_BG)} style={{ width: PAST_GROUP_W, minWidth: PAST_GROUP_W }}>
                    {y}
                  </th>
                ))}

                {/* Last report (annual reports): latest previous likelihood + impact (read-only).
                    A final report has no fixed column: the chips pick the earlier reports. */}
                {showLastReport && (
                <th
                  colSpan={2}
                  className={cn("px-2 py-2 text-center border-l border-b", HEAD_COLOR, HEAD_BG)}
                  style={{ width: 160, minWidth: 160 }}
                >
                  {labels.risk.lastReport}
                </th>
                )}

                {/* Current-year group: Status + [Likelihood] + Impact + [Risk Level (admin)] + Mitigation */}
                {isAdmin ? (
                  <>
                    {/* Risk level is a header cell covering both header rows, so the year
                        group is split around it (Status / Likelihood / Impact, then Mitigation). */}
                    <th colSpan={showLikelihood ? 3 : 2} className={cn("px-2 py-2 text-center border-l border-b", HEAD_COLOR, CURRENT_YEAR_HEAD)}>
                      {reportYear}
                    </th>
                    <th rowSpan={2} className={cn("px-2 py-1.5 text-left border-l border-b align-bottom", HEAD_COLOR, CURRENT_YEAR_HEAD)} style={{ width: 100, minWidth: 100 }}>
                      {labels.risk.columns.riskLevel}
                    </th>
                    <th className={cn("px-2 py-2 border-b", HEAD_COLOR, CURRENT_YEAR_HEAD)} />
                  </>
                ) : (
                  <th colSpan={showLikelihood ? 4 : 3} className={cn("px-2 py-2 text-center border-l border-b", HEAD_COLOR, CURRENT_YEAR_HEAD)}>
                    {reportYear}
                  </th>
                )}

                {hasNewRisk && <th rowSpan={2} className={cn("border-b", HEAD_BG)} style={{ width: 80, minWidth: 80 }} />}
              </tr>

              {/* Row 2: sub-column labels */}
              <tr>
                {shownPast.map((y) => (
                  <Fragment key={y}>
                    <th className={cn(histSubHead, "border-l")} style={{ width: 80, minWidth: 80 }}>{labels.risk.columns.reportLikelihood}</th>
                    <th className={histSubHead} style={{ width: 80, minWidth: 80 }}>{labels.risk.columns.reportImpact}</th>
                  </Fragment>
                ))}
                {showLastReport && (<>
                <th className={cn(histSubHead, "border-l")} style={{ width: 80, minWidth: 80 }}>{labels.risk.columns.reportLikelihood}</th>
                <th className={histSubHead} style={{ width: 80, minWidth: 80 }}>{labels.risk.columns.reportImpact}</th>
                </>)}
                <th className={cn(curSubHead, "border-l")} style={{ width: 170, minWidth: 170 }}>{isFinal ? labels.risk.occurred : labels.risk.columns.status}<RequiredMark className="text-crafd-yellow-900" /></th>
                {showLikelihood && <th className={curSubHead} style={{ width: 100, minWidth: 100 }}>{labels.risk.columns.reportLikelihood}<RequiredMark className="text-crafd-yellow-900" /></th>}
                <th className={curSubHead} style={{ width: 100, minWidth: 100 }}>{labels.risk.columns.reportImpact}<RequiredMark className="text-crafd-yellow-900" /></th>
                <th className={curSubHead} style={isFinal ? { minWidth: 230, maxWidth: 320 } : { width: 230, minWidth: 230, maxWidth: 320 }}>{labels.risk.columns.mitigation}<RequiredMark className="text-crafd-yellow-900" /></th>
              </tr>
            </thead>

            <tbody className="divide-y">
              {risks.map((risk, i) => {
                const state = riskStates[risk.id];
                if (!state) return null;
                const isNew = risk.source_risk_id === null;
                const isEditing = editingRiskId === risk.id;
                // Badge year: current report for newly-added risks, origin_year for
                // risks carried from a prior report year, null for ProDoc risks.
                const addedYear = isNew ? reportYear : risk.origin_year;
                // Carried-over risks: the current-year cells follow the status (see the
                // column-layout comment). New risks are always fully editable.
                const rs = isNew ? null : state.risk_status;
                const answeredChanged = !isNew && rs === "changed";
                const answeredHappened = !isNew && rs === "happened";
                const editLikelihood = isNew || answeredChanged;
                const editImpact = isNew || answeredChanged || answeredHappened;
                // Changed: only when the updated likelihood × impact is High / Very high (re-evaluated live).
                const editMitigation = mitigationRequired(rs, state.updated_likelihood, state.updated_impact, isNew);
                const curBg = !readOnly && "bg-crafd-yellow/10";

                return (
                  <tr key={risk.id} className={cn("align-top transition-colors duration-700", risk.id === freshRiskId && "bg-crafd-yellow-100")}>
                    {/* # */}
                    <td className="px-3 py-3 border-t">
                      <span className="flex h-8 items-center text-sm tabular-nums text-crafd-grey-600">{i + 1}.</span>
                    </td>

                    {/* Risk name + description + categories + added-year badge */}
                    <td className="px-3 py-3 border-t border-l align-middle">
                      {isNew && isEditing ? (
                        <div className="space-y-1.5">
                          <Input
                            value={draftName}
                            onChange={(e) => setDraftName(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Escape") setEditingRiskId(null); }}
                            className="text-sm h-8"
                            autoFocus
                            placeholder={labels.placeholders.riskName}
                          />
                          <Textarea
                            value={draftDescription}
                            onChange={(e) => setDraftDescription(e.target.value)}
                            className="text-sm min-h-[60px] resize-y"
                            placeholder={labels.placeholders.riskDescription}
                          />
                          <WordCounter value={draftDescription} limitKey="risk_management.risk_description" />
                          <MultiSelect
                            optionKey="riskCategory"
                            value={draftCategory}
                            onChange={setDraftCategory}
                            placeholder={labels.placeholders.riskCategories}
                          />
                          {owners.available && <RiskOwnerSelect compact options={owners.options} value={draftOwner} onChange={setDraftOwner} />}
                          <div className="flex items-center gap-1.5 pt-0.5">
                            <AddedBadge year={reportYear} />
                            <Button size="sm" className="h-6 px-2 text-xs" onClick={() => handleSaveEdit(risk.id)} disabled={!draftName.trim()}>{labels.adminEditor.save}</Button>
                            <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setEditingRiskId(null)}>{labels.common.cancel}</Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start gap-2">
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-sm">{isNew ? state.risk_name : risk.risk_name}</p>
                            {(isNew ? state.risk_description : risk.risk_description) && (
                              <p className="text-xs text-muted-foreground mt-0.5">{isNew ? state.risk_description : risk.risk_description}</p>
                            )}
                            {(() => {
                              const cats = isNew ? state.risk_category : (risk.risk_category ?? []);
                              return cats.length > 0 || owners.available ? (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {owners.available && <RiskOwnerTag options={owners.options} value={isNew ? state.risk_owner : ownerValueOf(risk.effective_owner_org)} />}
                                  {cats.map((cat) => (
                                    <Tag key={cat}>{cat}</Tag>
                                  ))}
                                </div>
                              ) : null;
                            })()}
                            {addedYear !== null && <AddedBadge year={addedYear} />}
                          </div>
                          <ItemComments section="risk" itemId={risk.id} />
                        </div>
                      )}
                    </td>

                    {/* Former reports (final reports, when shown): what that report recorded — greyed, read-only */}
                    {shownPast.map((y) => {
                      const h = isNew ? undefined : histFor(risk, y);
                      return (
                        <Fragment key={y}>
                          <td className="px-3 py-3 border-t border-l bg-neutral-50 opacity-60">
                            <HistLikelihood v={h?.likelihood} />
                          </td>
                          <td className="px-3 py-3 border-t bg-neutral-50 opacity-60">
                            <HistImpact v={h?.impact} />
                          </td>
                        </Fragment>
                      );
                    })}

                    {/* Annual reports only — a final report picks its earlier reports with the chips. */}
                    {showLastReport && (<>
                    {/* Last report: latest previous likelihood / impact — greyed, read-only; "—" for new risks */}
                    <td className="px-3 py-3 border-t border-l bg-neutral-50 opacity-60">
                      <HistLikelihood v={isNew ? null : risk.previous_likelihood} />
                    </td>
                    <td className="px-3 py-3 border-t bg-neutral-50 opacity-60">
                      <HistImpact v={isNew ? null : risk.previous_impact} />
                    </td>
                    </>)}

                    {/* Annual: "Since the last report, this risk…"; final: "During the
                        project, this risk… occurred / did not occur" (carried-over risks
                        only; a risk added in a final report occurred). */}
                    <td className={cn("px-3 py-3 border-t border-l", curBg)}>
                      {isNew ? (
                        isFinal
                          ? <div className="flex h-8 items-center"><Badge colors={OCCURRED_COLORS.happened}>{labels.risk.occurredYes}</Badge></div>
                          : <Dash />
                      ) : isFinal ? (
                        <Select
                          value={state.risk_status === "happened" || state.risk_status === "unchanged" ? state.risk_status : "none"}
                          onValueChange={(v) => setRiskStatus(risk.id, v === "none" ? null : v as RiskStatus)}
                        >
                          <SelectTrigger className="w-full h-8 px-2 gap-1.5">
                            {state.risk_status === "happened" || state.risk_status === "unchanged"
                              ? <Badge colors={OCCURRED_COLORS[state.risk_status]}>{state.risk_status === "happened" ? labels.risk.occurredYes : labels.risk.occurredNo}</Badge>
                              : <span className="text-muted-foreground text-sm px-1">{labels.risk.occurredPlaceholder}</span>}
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none"><span className="text-muted-foreground">—</span></SelectItem>
                            <SelectItem value="unchanged"><Badge colors={OCCURRED_COLORS.unchanged}>{labels.risk.occurredNo}</Badge></SelectItem>
                            <SelectItem value="happened"><Badge colors={OCCURRED_COLORS.happened}>{labels.risk.occurredYes}</Badge></SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <Select value={state.risk_status ?? "none"} onValueChange={(v) => setRiskStatus(risk.id, v === "none" ? null : v as RiskStatus)}>
                          <SelectTrigger className="w-full h-8 px-2 gap-1.5">
                            {state.risk_status
                              ? <Badge colors={ANSWER_COLORS[state.risk_status]}>{labels.risk.status[state.risk_status]}</Badge>
                              : <span className="text-muted-foreground text-sm px-1">{labels.risk.statusPlaceholder}</span>}
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none"><span className="text-muted-foreground">—</span></SelectItem>
                            {(["unchanged", "changed", "happened"] as const).map((k) => (
                              <SelectItem key={k} value={k}><Badge colors={ANSWER_COLORS[k]}>{labels.risk.status[k]}</Badge></SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </td>

                    {/* Updated likelihood (empty unless editable; not on final reports) */}
                    {showLikelihood && (
                      <td className={cn("px-3 py-3 border-t", curBg)}>
                        {editLikelihood ? (
                          <ScaleSelect
                            kind="likelihood"
                            value={state.updated_likelihood}
                            placeholder={labels.risk.selectLikelihood}
                            onValueChange={(v) => updateRisk(risk.id, { updated_likelihood: v })}
                          />
                        ) : <Dash />}
                      </td>
                    )}

                    {/* Updated impact (empty unless editable) */}
                    <td className={cn("px-3 py-3 border-t", curBg)}>
                      {editImpact ? (
                        <ScaleSelect
                          kind="impact"
                          value={state.updated_impact}
                          placeholder={labels.risk.selectImpact}
                          onValueChange={(v) => updateRisk(risk.id, { updated_impact: v })}
                        />
                      ) : <Dash />}
                    </td>

                    {/* Risk level (admin only): new risks as before (on a final report a new
                        risk occurred, so it is rated like "occurred"); carried-over only once
                        both are set */}
                    {isAdmin && (
                      <td className="px-3 py-3 border-t">
                        <div className="flex h-8 items-center">
                          {isNew && !isFinal
                            ? <RiskLevelBadge likelihood={state.updated_likelihood} impact={state.updated_impact} />
                            : (() => {
                                const { likelihood, impact } = reportRiskLevelInputs(
                                  isNew ? "happened" : state.risk_status, state.updated_likelihood, state.updated_impact,
                                  risk.previous_likelihood ?? null, risk.previous_impact ?? null,
                                );
                                return likelihood != null && impact != null
                                  ? <RiskLevelBadge likelihood={likelihood} impact={impact} />
                                  : null;
                              })()}
                        </div>
                      </td>
                    )}

                    {/* Updated mitigation (empty unless editable) */}
                    <td className={cn("px-3 py-3 border-t", curBg)} style={{ maxWidth: 320 }}>
                      {editMitigation ? (
                        <>
                          <Textarea
                            value={state.updated_mitigation}
                            onChange={(e) => updateRisk(risk.id, { updated_mitigation: e.target.value })}
                            placeholder={isFinal ? labels.risk.occurredMitigationPlaceholder : answeredHappened ? labels.risk.happenedMitigationPlaceholder : answeredChanged ? labels.risk.changedMitigationPlaceholder : labels.risk.newMitigationPlaceholder}
                            className="text-sm min-h-[80px] resize-y w-full"
                          />
                          <WordCounter value={state.updated_mitigation} limitKey="risk_management.updated_mitigation" />
                        </>
                      ) : <Dash />}
                    </td>

                    {/* Actions — pencil + trash for new risks only */}
                    {hasNewRisk && (
                      <td className="px-3 py-3 border-t border-l">
                        {isNew && !isEditing && (
                          <div className="flex h-8 items-center gap-0.5">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-foreground"
                              onClick={() => startEdit(risk, state)}
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-destructive"
                              onClick={() => handleRiskDelete(risk.id)}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}

              {/* Draft row for a new risk — nothing is created until Save. */}
              {showAddRow && (
                <tr ref={draftRowRef} className="align-top bg-muted/10">
                  <td className="px-3 py-3 border-t">
                    <span className="flex h-8 items-center text-sm tabular-nums text-crafd-grey-600">{risks.length + 1}.</span>
                  </td>
                  {/* One full-width form cell spanning every column after the row number
                      (risk + former reports + last report + status +
                      updated-assessment + actions), so it always reaches the right edge. */}
                  {/* Admin report: the form stops before the Risk level column. */}
                  <td colSpan={isAdmin ? formCols : formCols + 1 + (hasNewRisk ? 1 : 0)} className="px-3 py-3 border-t border-l">
                    {/* w-0 + min-w-full: fills the cell exactly but adds nothing to the
                        table's column sizing, so the form can never push past the table. */}
                    <div className="w-0 min-w-full space-y-2">
                      <Input
                        value={newRiskName}
                        onChange={(e) => setNewRiskName(e.target.value)}
                        placeholder={labels.placeholders.riskName}
                        className={cn("text-sm h-8", addTried && !newRiskName.trim() && "border-destructive focus-visible:ring-destructive")}
                        autoFocus
                      />
                      <Textarea
                        value={newRiskDescription}
                        onChange={(e) => setNewRiskDescription(e.target.value)}
                        placeholder={labels.placeholders.riskDescription}
                        className={cn("text-sm min-h-[60px] resize-y", addTried && !newRiskDescription.trim() && "border-destructive focus-visible:ring-destructive")}
                      />
                      <WordCounter value={newRiskDescription} limitKey="risk_management.risk_description" />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="w-64 max-w-full">
                            <MultiSelect optionKey="riskCategory" value={newRiskCategory} onChange={setNewRiskCategory} placeholder={labels.placeholders.riskCategories} />
                          </div>
                          {owners.available && (
                            <div className="w-56 max-w-full">
                              <RiskOwnerSelect compact options={owners.options} value={newOwner} onChange={setNewOwner} invalid={addTried && !owners.options.some((o) => o.value === newOwner)} />
                            </div>
                          )}
                          {showLikelihood && (
                            <div className={cn(addTried && newLikelihood == null && "rounded-md ring-1 ring-destructive")}>
                              <ScaleSelect kind="likelihood" value={newLikelihood} onValueChange={setNewLikelihood} placeholder={labels.risk.selectLikelihood} />
                            </div>
                          )}
                          <div className={cn(addTried && newImpact == null && "rounded-md ring-1 ring-destructive")}>
                            <ScaleSelect kind="impact" value={newImpact} onValueChange={setNewImpact} placeholder={labels.risk.selectImpact} />
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Button size="sm" variant="outline" onClick={saveNewRisk} disabled={addingRisk}>
                            {addingRisk ? <Loader2 className="size-4 animate-spin" /> : labels.adminEditor.save}
                          </Button>
                          <Button size="sm" variant="outline" onClick={cancelNewRisk} disabled={addingRisk}>{labels.common.cancel}</Button>
                        </div>
                      </div>
                    </div>
                  </td>
                  {isAdmin && (
                    <>
                      <td className="border-t" />
                      <td colSpan={1 + (hasNewRisk ? 1 : 0)} className="border-t" />
                    </>
                  )}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Below the table, right-aligned, like the project document's Risk tab. Hidden
          while the draft row is open (one draft at a time). */}
      {!showAddRow && (
        <div className="flex justify-end">
          <Button type="button" variant="add" size="sm" onClick={() => setShowAddRow(true)} className="gap-1 disabled:cursor-default disabled:opacity-40">
            <Plus className="size-4" />{labels.risk.addRisk}
          </Button>
        </div>
      )}
    </div>
  );
}
