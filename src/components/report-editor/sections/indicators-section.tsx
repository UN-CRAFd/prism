"use client";

import { Fragment, useEffect, useRef, type CSSProperties } from "react";
import { useReadOnly } from "@/components/ui/read-only-context";
import { Trash2 } from "lucide-react";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import labels from "@/lib/labels";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { InfoPopover } from "@/components/ui/info-popover";
import { RequiredMark } from "@/components/ui/required-mark";
import { ItemComments } from "@/components/report-editor/comments-context";
import { MatrixTableShell } from "@/components/report-editor/matrix-table";
import { usePastYears, PastYearChips, FilterChip } from "@/components/report-editor/past-year-chips";
import { useStickySet } from "@/components/report-editor/sticky-filter";
import { Badge } from "@/components/report-editor/scale-select";
import { FALLBACK_COLORS } from "@/lib/risk";
import { statusKeysFor, statusLabel, cycleLabel, formatIndicatorCode, STATUS_COLORS, indicatorLineHasData, finalIndicatorResult, formatProgress, type IndicatorStatus, type FinalIndicatorResult } from "@/lib/indicators";
import { numericAmount, formatIndicatorNumber } from "@/lib/numeric-input";
import { IndicatorValueInput } from "@/components/ui/indicator-value-input";
import type { IndicatorMatrixRow, IndicatorRecord, IndicatorState, IndicatorYearCell } from "@/components/report-editor/types";
import { Tag } from "@/components/ui/tag";
import { WordCounter } from "@/components/ui/word-counter";

function StatusBadge({ value }: { value: IndicatorStatus }) {
  return <Badge colors={STATUS_COLORS[value] ?? FALLBACK_COLORS}>{statusLabel(value)}</Badge>;
}

// Frozen left columns for the indicator matrix (name + baseline + target stay put
// while the per-year columns scroll horizontally — mirrors the expenditure grid).
//
// These widths have to stay exact numbers rather than a min/max range: each
// column's `left` offset is the sum of the widths before it, so a fluid width
// would desync the sticky offsets and overlap the columns. The indicator column
// is the one that holds prose (name, and the description / means-of-verification
// editors), so it gets the extra room.
const ICOL = {
  ind:      { left: 0,   w: 380 },
  baseline: { left: 380, w: 120 },
  target:   { left: 500, w: 120 },
} as const;
const IND_FROZEN_WIDTH = 620;

function ifz(key: keyof typeof ICOL, z = 20): CSSProperties {
  const c = ICOL[key];
  return { position: "sticky", left: c.left, width: c.w, minWidth: c.w, maxWidth: c.w, zIndex: z };
}

// Baseline / target reference value (the year isn't shown at reporting stage).
function RefValue({ value }: { value: string | null }) {
  if (!value) return <span className="text-muted-foreground/40">—</span>;
  return <span className="text-muted-foreground">{formatIndicatorNumber(value)}</span>;
}

export interface IndicatorsSectionProps {
  indicatorRows: IndicatorMatrixRow[];
  indicatorYears: number[];
  indicatorCurrentYear: number | null;
  // "annual" | "final" for reports (decides the status options); null for updates.
  indicatorReportType: string | null;
  // Earlier annual reports / project updates a report can show beside its own
  // values. Project updates keep their year-based history, so they ignore this.
  indicatorRecords: IndicatorRecord[];
  isUpdate: boolean;
  indicatorStates: Record<number, IndicatorState>;
  updateIndicator: (id: number, patch: Partial<IndicatorState>) => void;
  isAdmin: boolean;
  /** Admin only: remove a standard indicator from this project (see DELETE /api/indicator-data). */
  onRemoveStandard?: (row: IndicatorMatrixRow) => void;
  /** Other documents of the project that hold data per standard indicator, and this document's name. */
  otherDocsWithData?: Record<number, string[]>;
  currentDocLabel?: string;
  /** Final Reports: rewrite stale statuses to the computed one — only while the report is with the partner. */
  autoSyncStatus?: boolean;
  // Freeze the column headers to the top while the matrix body scrolls.
  fillHeight?: boolean;
}

export function IndicatorsSection({
  indicatorRows,
  indicatorYears,
  indicatorCurrentYear,
  indicatorReportType,
  indicatorRecords,
  isUpdate,
  indicatorStates,
  updateIndicator,
  isAdmin,
  onRemoveStandard,
  otherDocsWithData = {},
  currentDocLabel,
  autoSyncStatus = false,
  fillHeight = false,
}: IndicatorsSectionProps) {
  const statusKeys = statusKeysFor(indicatorReportType);

  // ── Past columns ──────────────────────────────────────────────────────────
  // Reports page back by document (earlier annual reports and project updates,
  // keyed by report id — two can share a year). Project updates still page back
  // by year over earlier updates. Both hooks always run; `byDocument` picks one.
  const byDocument = !isUpdate;
  const years = usePastYears(indicatorYears, indicatorCurrentYear, "indicators");
  const [shownRecords, updateShownRecords] = useStickySet<number>("past-records:indicators");
  const toggleRecord = (id: number) => updateShownRecords((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  // Column-group keys handed to the table shell. In document mode the past keys
  // are report ids and the current report is CURRENT_KEY (ids are never 0).
  const CURRENT_KEY = 0;
  const currentKey = byDocument ? CURRENT_KEY : indicatorCurrentYear;
  const visibleKeys = byDocument
    ? [...indicatorRecords.filter((r) => shownRecords.has(r.report_id)).map((r) => r.report_id), CURRENT_KEY]
    : years.visibleYears;
  const recordTitle = new Map(indicatorRecords.map((r) => [r.report_id, r.title]));
  // Final Report: with only the current columns showing there is no year band at all; with past
  // records shown, the current group is headed "Final Report" instead of the year.
  const isFinalReport = indicatorReportType === "final" && !isUpdate;
  const hideYearRow = isFinalReport && visibleKeys.length === 1;
  const keyLabel = byDocument
    ? (key: number) => (key === CURRENT_KEY ? (isFinalReport ? labels.indicators.finalReportHeader : indicatorCurrentYear) : recordTitle.get(key) ?? key)
    : undefined;
  // Final Report: the status follows from baseline / target / achieved value
  // (see finalIndicatorResult). Admins also see the progress percentage.
  const showProgress = isFinalReport && isAdmin;
  const refValues = (row: IndicatorMatrixRow, state: IndicatorState) => ({
    baseline: !row.is_standard ? state.baseline_value : row.baseline_value,
    target: !row.is_standard ? state.target_value : row.target_value,
  });
  // The status a final-report line should hold for a result. undefined = cannot be
  // computed (baseline / target missing or equal): the manual choice stays.
  const autoStatus = (r: FinalIndicatorResult): string | null | undefined =>
    r.kind === "computed" ? r.status : r.kind === "missing" ? null : undefined;

  // Lines saved before the status was automated (or whose baseline / target changed
  // since) can hold a status that no longer matches the values. Bring them in line
  // once per mismatch so the completion check and exports agree with the badge.
  // Skipped on view-only documents, which must not write.
  const readOnly = useReadOnly();
  const syncedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!isFinalReport || readOnly || !autoSyncStatus) return;
    for (const row of indicatorRows) {
      const state = indicatorStates[row.currentLineId];
      if (!state) continue;
      const { baseline, target } = refValues(row, state);
      const want = autoStatus(finalIndicatorResult(baseline, target, state.achieved_value));
      if (want === undefined || want === (state.status ?? null)) continue;
      const key = `${row.currentLineId}:${want}`;
      if (syncedRef.current.has(key)) continue;
      syncedRef.current.add(key);
      // One line per pass: updateIndicator spreads the current map, so several calls
      // in one go would overwrite each other. The state change re-runs this effect.
      updateIndicator(row.currentLineId, { status: want });
      return;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFinalReport, readOnly, autoSyncStatus, indicatorRows, indicatorStates]);

  const pastCell = (row: IndicatorMatrixRow, key: number): IndicatorYearCell | undefined =>
    byDocument ? row.byRecord?.[key] : row.byYear[key];

  // One table: the standard indicators first, then the project's custom ones.
  const standardRows = indicatorRows.filter((row) => row.is_standard);
  const projectRows = indicatorRows.filter((row) => !row.is_standard);

  const renderIndicatorTable = (rows: IndicatorMatrixRow[]) => {
    // An empty table keeps its box, border and frozen header and says so on a row
    // inside — same as the project document's indicator table. A separate dashed
    // placeholder would make the empty state look unlike the populated one.
    // 3 frozen + columns per visible year (3 for current, 2 for past).
    const emptyColSpan = 3
      + visibleKeys.reduce((acc, k) => acc + (k === currentKey ? (showProgress ? 4 : 3) : 2), 0);

    const pastSubCols = [
      { label: labels.indicators.columns.achievedValue, minWidth: "min-w-[90px]", align: "right" as const },
      { label: labels.indicators.columns.status, minWidth: "min-w-[110px]", align: "center" as const },
    ];

    return (
      <MatrixTableShell
        fillHeight={fillHeight}
        hugContent
        hideYearRow={hideYearRow}
        minWidth={IND_FROZEN_WIDTH}
        leadingCols={[
          {
            label: labels.indicators.columns.indicatorName,
            style: ifz("ind", 30),
          },
          { label: labels.indicators.columns.baseline, style: ifz("baseline", 30), align: "right" },
          { label: labels.indicators.columns.target, style: ifz("target", 30), align: "right" },
        ]}
        years={visibleKeys}
        currentYear={currentKey}
        yearLabel={keyLabel}
        subCols={[
          { label: <>{labels.indicators.columns.achievedValue}<RequiredMark /></>, minWidth: "w-[130px] min-w-[130px] whitespace-nowrap", align: "right" },
          ...(showProgress
            ? [{
                label: (
                  <Hint label={labels.indicators.progressHint} multiline>
                    <span className="cursor-help">{labels.indicators.progressColumn}</span>
                  </Hint>
                ),
                minWidth: "w-[90px] min-w-[90px] whitespace-nowrap",
                align: "right" as const,
              }]
            : []),
          { label: <>{labels.indicators.columns.status}<RequiredMark /></>, minWidth: "w-[170px] min-w-[170px] whitespace-nowrap", align: "center" },
          { label: <>{labels.indicators.columns.comment}<RequiredMark /></>, minWidth: "w-full min-w-[120px]" },
        ]}
        pastSubCols={pastSubCols}
      >
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={emptyColSpan} className="border-t px-4 py-8 text-center text-sm text-muted-foreground">
                {labels.indicators.emptyTable}
              </td>
            </tr>
          )}
          {rows.map((row, idx) => {
            const state = indicatorStates[row.currentLineId];
            if (!state) return null;
            const ref = refValues(row, state);
            const result = isFinalReport ? finalIndicatorResult(ref.baseline, ref.target, state.achieved_value) : null;
            // Computed (or cleared for a missing value): the status is shown, not chosen.
            const statusIsAuto = result !== null && autoStatus(result) !== undefined;
            const shownStatus = result && statusIsAuto ? autoStatus(result) ?? null : state.status;
            return (
              <tr key={row.indicator_id} className="align-top">
                <td style={ifz("ind")} className="px-3 py-2 border-r border-t bg-card">
                  <div className="flex items-start gap-2">
                    <span className="shrink-0 mt-0.5 w-6 text-sm tabular-nums text-crafd-grey-600 text-right">{idx + 1}.</span>
                    <div className="flex-1 min-w-0">
                      <>
                        <div className="flex items-start gap-2">
                          {/* The info icon sits inside the <p>, so it trails the name
                              directly and wraps with it. As a sibling it would be a
                              flex item and the flex-1 name would push it to the far
                              edge of the column. Only the comments button, which is a
                              row-level action rather than part of the label, stays
                              pinned right. Matches the project document's rows. */}
                          <p className="font-medium leading-snug flex-1">
                            {isAdmin && row.is_standard && formatIndicatorCode(row.indicator_code_number) && (
                              <Tag className="mr-1.5 align-middle">{formatIndicatorCode(row.indicator_code_number)}</Tag>
                            )}
                            {row.indicator_name}
                            <span className="ml-1.5 inline-block align-middle">
                              <InfoPopover description={row.indicator_description} meansOfVerification={row.means_of_verification} />
                            </span>
                          </p>
                          {isAdmin && row.is_standard && onRemoveStandard && (() => {
                            // Greyed out while the indicator has data here or in any other document of the project.
                            const blockers = [
                              ...(indicatorLineHasData(isUpdate ? "update" : "report", state) ? [currentDocLabel ?? labels.indicators.thisDocument] : []),
                              ...(otherDocsWithData[row.indicator_id] ?? []),
                            ];
                            const blocked = blockers.length > 0;
                            return (
                              <Hint label={blocked ? labels.indicators.removeBlocked.replace("{documents}", blockers.join(", ")) : labels.indicators.removeIndicator} disabled>
                                <button
                                  type="button"
                                  disabled={blocked}
                                  onClick={() => onRemoveStandard(row)}
                                  className="shrink-0 mt-0.5 text-muted-foreground enabled:hover:text-destructive disabled:opacity-40 disabled:cursor-not-allowed"
                                  aria-label={`Remove indicator ${row.indicator_name}`}
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </Hint>
                            );
                          })()}
                          <ItemComments section="indicators" itemId={row.currentLineId} />
                        </div>
                        {/* Theme/type and standard/custom tags are omitted here —
                            they don't matter at reporting stage. */}
                        {row.cycle && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            <Tag>{cycleLabel(row.cycle)}</Tag>
                          </div>
                        )}
                      </>
                    </div>
                  </div>
                </td>
                <td style={ifz("baseline")} className="px-2 py-2 border-r border-t bg-card tabular-nums text-right">
                  <RefValue value={!row.is_standard ? state.baseline_value : row.baseline_value} />
                </td>
                <td style={ifz("target")} className="px-2 py-2 border-r border-t bg-card tabular-nums text-right">
                  <RefValue value={!row.is_standard ? state.target_value : row.target_value} />
                </td>

                {visibleKeys.map((key) => {
                  const current = key === currentKey;
                  if (current) {
                    return (
                      <Fragment key={key}>
                        <td className="px-1 py-1 border-l border-t bg-crafd-yellow/10">
                          <IndicatorValueInput
                            inputMode="decimal"
                            value={state.achieved_value}
                            onChange={(e) => {
                              const achieved_value = numericAmount(e.target.value);
                              if (!isFinalReport) {
                                updateIndicator(row.currentLineId, { achieved_value });
                                return;
                              }
                              // Save the worked-out status with the value, so the completion
                              // check and exports see the same status as the badge.
                              const status = autoStatus(finalIndicatorResult(ref.baseline, ref.target, achieved_value));
                              updateIndicator(row.currentLineId, status === undefined ? { achieved_value } : { achieved_value, status });
                            }}
                            placeholder={labels.placeholders.achievedValue}
                            className="text-sm h-8 text-right tabular-nums"
                          />
                        </td>
                        {showProgress && result && (
                          <td className="px-2 py-2 border-t bg-crafd-yellow/10 tabular-nums text-right text-sm text-muted-foreground whitespace-nowrap">
                            {formatProgress(result) || <span className="text-muted-foreground/40">—</span>}
                          </td>
                        )}
                        <td className="px-1 py-1 border-t bg-crafd-yellow/10 whitespace-nowrap">
                          {statusIsAuto ? (
                            <Hint label={labels.indicators.statusAutoHint}>
                              <div className="flex h-8 items-center justify-center">
                                {shownStatus
                                  ? <StatusBadge value={shownStatus as IndicatorStatus} />
                                  : <span className="text-muted-foreground/40">—</span>}
                              </div>
                            </Hint>
                          ) : (
                          <Select
                            value={state.status ?? "none"}
                            onValueChange={(v) => updateIndicator(row.currentLineId, { status: v === "none" ? null : v })}
                          >
                            <SelectTrigger className="w-full h-8 px-2 gap-1.5 justify-center">
                              {state.status
                                ? <StatusBadge value={state.status as IndicatorStatus} />
                                : <span className="text-muted-foreground/60 text-sm px-1 whitespace-nowrap">{labels.indicators.selectStatus}</span>}
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none"><span className="text-muted-foreground">—</span></SelectItem>
                              {statusKeys.map((k) => (
                                <SelectItem key={k} value={k}><StatusBadge value={k} /></SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          )}
                          {result && !statusIsAuto && (
                            <p className="mt-1 max-w-[160px] whitespace-normal text-xs text-muted-foreground">{labels.indicators.statusManualHint}</p>
                          )}
                        </td>
                        <td className="px-1 py-1 border-t bg-crafd-yellow/10">
                          <Textarea
                            value={state.comment}
                            onChange={(e) => updateIndicator(row.currentLineId, { comment: e.target.value })}
                            placeholder={
                              isFinalReport
                                ? (shownStatus === "achieved" ? labels.indicators.finalCommentAchieved : labels.indicators.finalCommentNotAchieved)
                                : state.status === "achieved" ? labels.indicators.optionalCommentPlaceholder.replace("{placeholder}", labels.placeholders.indicatorComment) : labels.placeholders.indicatorComment
                            }
                            className="text-sm min-h-[36px] resize-y"
                          />
                          <WordCounter value={state.comment} limitKey="indicator_data.comment" />
                        </td>
                      </Fragment>
                    );
                  }
                  const cell = pastCell(row, key);
                  return (
                    <Fragment key={key}>
                      <td className="px-2 py-2 border-l border-t text-muted-foreground tabular-nums text-right bg-neutral-50 opacity-60">
                        {formatIndicatorNumber(cell?.achieved_value) || <span className="text-muted-foreground/40">—</span>}
                      </td>
                      <td className="px-2 py-2 border-t text-center text-muted-foreground bg-neutral-50 opacity-60">
                        {cell?.status ? <div className="flex justify-center"><StatusBadge value={cell.status as IndicatorStatus} /></div> : <span className="text-muted-foreground/40">—</span>}
                      </td>
                    </Fragment>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </MatrixTableShell>
    );
  };

  return (
    // Same shape as the project document's indicators tab. fillHeight: the section
    // claims the tab's remaining height and never scrolls itself — the table
    // claims that height and scrolls internally, so the page stays put.
    // No wrapper around the table: MatrixTableShell brings its own layout slot, and
    // a second one would break the `max-h-full` cap by giving the card an
    // auto-height parent to measure against.
    <div className={cn("flex flex-col gap-4", fillHeight && "flex-1 min-h-0")}>
      {/* Past-year chips keep the left of the row. */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {byDocument ? (
          indicatorRecords.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-muted-foreground">{labels.common.pastRecords}</span>
              {indicatorRecords.map((r) => (
                <FilterChip key={r.report_id} on={shownRecords.has(r.report_id)} onClick={() => toggleRecord(r.report_id)}>
                  {r.title}
                </FilterChip>
              ))}
            </div>
          )
        ) : (
          <PastYearChips pastYears={years.pastYears} shownYears={years.shownYears} onToggle={years.toggleYear} />
        )}
      </div>
      {renderIndicatorTable([...standardRows, ...projectRows])}
    </div>
  );
}
