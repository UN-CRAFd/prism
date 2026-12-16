"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Input } from "@/components/ui/input";
import labels from "@/lib/labels";
import { numericAmount } from "@/lib/numeric-input";
import { isGrantSizeOutOfRange, MAX_GRANT_SIZE_USD } from "@/lib/grant-limits";
import { Loader2, CheckCircle2, Wallet, AlertTriangle } from "lucide-react";
import { LoadingState } from "@/components/admin/shared";
import { InfoPopover } from "@/components/ui/info-popover";
import { RequiredMark } from "@/components/ui/required-mark";
import { cn } from "@/lib/utils";
import { useAutosave, type SaveState } from "@/components/autosave";
import { FundingSummary } from "@/components/funding-summary";
import { formatAmount, num, categoriesOverspendWarning, iscOverspent, type ExpenditureCategory } from "@/lib/expenditure";
import { CURRENT_YEAR_HEAD, HEAD_BG, HEAD_COLOR, HEAD_DIVIDER, HEAD_DIVIDER_COLOR, SUBHEAD_BG, HEAD_TEXT, SUBHEAD_TEXT } from "@/components/report-editor/matrix-table";
import { usePastYears, PastYearChips } from "@/components/report-editor/past-year-chips";
import { Hint } from "@/components/ui/hint";
import { Textarea } from "@/components/ui/textarea";
import { WordCounter } from "@/components/ui/word-counter";
import { CollapsedTextarea } from "@/components/ui/collapsed-textarea";

// ─────────────────────────────────────────────────────────────────────────────
// Expenditure reporting grid. Stored inputs are approved annual budgets (admin),
// actual annual expenditure (partner) and — on a project update carrying a
// budget revision — the proposed new budget (partner). Every total / sub-total /
// indirect / difference is computed here from those.
//
// THE FOUR VERSIONS of this page, selected by the update's modules and resolved
// by /api/expenditure (never by the client):
//
//   1. Expenditure (actual spending)  — the annual report's table, unchanged.
//   2. + proposed new budget          — two more columns in the Total block, and
//                                       the rule that the grant size cannot move.
//   3. + extended time frame          — a column for each year the extension
//                                       reaches into past the project's end.
//   4. both                           — the two are independent, so ticking both
//                                       simply turns both on.
// ─────────────────────────────────────────────────────────────────────────────

interface BudgetRow { category_id: number; year: number; approved_amount: number | null }
interface ExpRow {
  category_id: number;
  year: number;
  annual_expenditure: number | null;
  // Whole-period figure carried on the update's own row, so it is read off the
  // current year's entry rather than summed across years.
  proposed_amount?: number | null;
  comment: string | null;
}

interface ExpenditurePayload {
  indirectRate: number;
  currentYear: number;
  categories: ExpenditureCategory[];
  years: number[];
  reportYears: number[];
  budgets: BudgetRow[];
  expenditure: ExpRow[];
  /** Indirect support costs actually spent, per year, where a figure has been
   *  entered. Years without one fall back to the rate (see iscFor below). */
  indirect?: { year: number; annual_expenditure: number | null }[];
  /** The page is a project update. Everything beyond the annual report's table
   *  — the entered indirect support costs and the budget flags — hangs off this. */
  isUpdate?: boolean;
  /** The page is a final report: years closed by earlier annual reports show
   *  approved and spent only, without their own Difference column. */
  isFinal?: boolean;
  /** True when `currentYear` is still running: the update is not standing in for
   *  the annual report, so its column asks for spending to date, not a closed
   *  annual figure. */
  currentYearToDate?: boolean;
  /** Version 2/4: show the proposed new budget columns. */
  proposedBudget?: boolean;
  /** Budget revisions: the planned-budget table exists (db/add-expenditure-forecasts.sql).
   *  When it does, the new requested total is computed, not typed. */
  forecastsAvailable?: boolean;
  /** Years a planned budget can be entered for: every year after the reported
   *  one (extension years included) and, for a "to date" update, the rest of
   *  the reported year. */
  forecastYears?: number[];
  /** category_id null = planned indirect support costs for that year. */
  forecasts?: { category_id: number | null; year: number; planned_amount: number | null }[];
  /** Version 3/4: `years` are the ones the extension adds past the project end;
   *  empty when the extra months stay inside the final year. */
  extension?: { months: number; years: number[]; endDate: string | null };
  /** The project document's description per budget category. A project report
   *  shows it read-only in the Description column. */
  categoryNotes?: { category_id: number; description: string | null }[];
}

function parseAmount(s: string): number | null {
  const cleaned = s.replace(/[, ]/g, "").trim();
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return isNaN(n) ? null : n;
}

// Same per-amount cap as the requested funding amount (lib/grant-limits). An
// out-of-range cell is outlined with a hint and left out of the autosave.
function amountInvalid(s: string): boolean {
  const n = parseAmount(s);
  return n !== null && isGrantSizeOutOfRange(n);
}

// A read-only computed number cell (muted for approved, coloured for differences).
// A blank (null) value reads as 0.00; `blank` overrides that with a fixed text for the
// few cells where "nothing" is meaningful (an extension year has no approved budget).
function Num({ value, kind = "plain", blank }: { value: number | null; kind?: "plain" | "approved" | "diff" | "strong"; blank?: string }) {
  const cls =
    kind === "approved" ? "text-muted-foreground font-normal" :
    kind === "diff" ? (num(value) < 0 ? "text-red-600" : num(value) > 0 ? "text-green-700" : "text-muted-foreground") :
    kind === "strong" ? "font-semibold" : "";
  // [overflow-wrap:anywhere]: a very large amount wraps onto a second line inside its
  // column (still right-aligned) instead of spilling over the neighbouring column.
  return <span className={cn("tabular-nums [overflow-wrap:anywhere]", cls)}>{value === null && blank !== undefined ? blank : formatAmount(num(value))}</span>;
}

// Amount input for the grids. A blank reads as 0.00: when not focused it shows the amount as
// 1,234,567.00 (empty = 0.00); on focus the raw value is shown (an empty field is shown empty)
// and the text is selected (typing replaces it). onChange still sends the raw text ("" for an
// empty field, so parseAmount keeps storing null) — only the display changes.
function AmountInput({
  value, onChange, className, "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  "aria-label"?: string;
}) {
  const [focused, setFocused] = useState(false);
  const shown = focused
    ? value
    : value.trim() === ""
      ? "0.00"
      : /^\d+(\.\d+)?$/.test(value.trim()) ? formatAmount(Number(value)) : value;
  const invalid = amountInvalid(value);
  return (
    <div className="relative">
      <Input
        value={shown}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => { setFocused(true); e.target.select(); }}
        onBlur={() => setFocused(false)}
        inputMode="decimal"
        className={cn(className, invalid && "border-destructive focus-visible:ring-destructive")}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
      />
      {/* Absolutely positioned so the hint never changes the row height. */}
      {invalid && (
        <p className="absolute right-0 top-full z-10 mt-0.5 whitespace-nowrap rounded bg-card px-1 text-xs text-destructive">
          {labels.expenditure.amountMax.replace("{amount}", MAX_GRANT_SIZE_USD.toLocaleString("en-US"))}
        </p>
      )}
    </div>
  );
}

// Leading columns: the row labels ("Budget categories") plus the "Total" box.
// Only the row-label column is frozen (sticky left); the Total columns scroll
// with the year columns. Fixed widths keep header, body and footer aligned.
// The Total block is two columns wider in the proposed-new-budget versions, so
// the offsets are derived from whichever columns are in play rather than being
// written down once.
type FrozenKey = "cat" | "app" | "exp" | "diff" | "prop";
const FCOL_WIDTH: Record<FrozenKey, number> = {
  cat: 192, app: 130, exp: 130, diff: 120, prop: 140,
};
const PLAIN_COLS: FrozenKey[] = ["cat", "app", "exp", "diff"];
const PROPOSED_COLS: FrozenKey[] = [...PLAIN_COLS, "prop"];

function frozenLayout(proposed: boolean) {
  const keys = proposed ? PROPOSED_COLS : PLAIN_COLS;
  // The difference column earns a little more room once its header has to say
  // WHICH difference it is; the plain table keeps its original widths exactly.
  const w = proposed ? { ...FCOL_WIDTH, diff: 150 } : FCOL_WIDTH;
  const offset = {} as Record<FrozenKey, number>;
  let width = 0;
  for (const k of keys) { offset[k] = width; width += w[k]; }
  return {
    width,
    left: (key: FrozenKey) => offset[key],
    fz: (key: FrozenKey, z = 20): CSSProperties =>
      key === "cat"
        ? { position: "sticky", left: offset[key], width: w[key], minWidth: w[key], maxWidth: w[key], zIndex: z }
        : { width: w[key], minWidth: w[key], maxWidth: w[key] },
  };
}

// Columns for years the extension adds, tinted so proposed extra time is never
// read as approved project period. Matches the work plan grid's treatment.
const EXTENSION_HEAD = "bg-crafd-yellow-300 text-crafd-grey-800";
const EXTENSION_CELL = "bg-crafd-yellow-100";
// The line where one year's columns start: darker than the cell grid, so years stay
// apart even where a past year's cells are faded (opacity also fades the border).
const YEAR_EDGE = "border-l-crafd-grey-400";

// A collapsed border vanishes under a sticky cell; redraw it with an inset shadow.
const HEAD_SHADOW = `inset 0 -1px 0 ${HEAD_DIVIDER_COLOR}`; // bottom
const HEAD_SHADOW_L = `inset 1px 0 0 ${HEAD_DIVIDER_COLOR}, inset 0 -1px 0 ${HEAD_DIVIDER_COLOR}`; // left + bottom
// Category labels read as row headers (bold, dark grey, tinted background), so they
// stand apart from the amounts and descriptions the partner types in. Opaque
// (grey-100 at 50% on white): the report grid freezes this column, and a
// translucent tint would let the scrolling year columns show through.
const CATEGORY_BG = "bg-[#f3f3f3]";

// ═══════════════════════════════════════════════════════════════════════════
// Partner editor — enter the current report year's expenditure + comments
// ═══════════════════════════════════════════════════════════════════════════

interface EditState { exp: string; prop: string; comment: string; dirty: boolean }

// Planned budgets are keyed per category and year.
// "isc" is the indirect support costs row, which is not a category.
const planKey = (catId: number | "isc", year: number) => `${catId}-${year}`;

// The new requested total for one category on a budget revision: everything
// spent so far (stored years plus the figure being typed for the reported
// year) and everything planned from here on. Pure, so the save path can work
// it out from the latest refs exactly as the table shows it.
function requestedTotalOf(
  d: ExpenditurePayload,
  edits: Record<number, EditState>,
  planned: Record<string, string>,
  catId: number,
): number {
  // A plannable year (the reported year included, when it is not closed by
  // this update) counts with its planned figure, never with spending.
  const plannable = new Set(d.forecastYears ?? []);
  let spent = 0;
  for (const y of d.years) {
    if (plannable.has(y)) continue;
    spent += y === d.currentYear
      ? num(parseAmount(edits[catId]?.exp ?? ""))
      : num(d.expenditure.find((e) => e.category_id === catId && e.year === y)?.annual_expenditure ?? null);
  }
  const plannedSum = (d.forecastYears ?? []).reduce((a, y) => a + num(parseAmount(planned[planKey(catId, y)] ?? "")), 0);
  return spent + plannedSum;
}

/** Fetch a report's / update's Budget payload and say whether the table warns
 *  that categories or indirect support costs are overspent — the same rules
 *  ExpenditurePartnerEditor applies below (lib/expenditure.ts: categoriesOverspendWarning /
 *  iscOverspent), worked out from the SAVED figures:
 *    • categories overspent (reports: past 10% of the project costs, the red box under the
 *      table; updates: any overspend, the row triangle), or
 *    • ISC spent beyond the approved ISC (the red box / the red ISC row).
 *  Used by Review & Submit to mark the Funding & Expenditure button (display
 *  only). Keep in step with the overspend / ISC block inside ExpenditurePartnerEditor. */
export async function fetchBudgetOverspent(reportId: number): Promise<boolean> {
  const res = await fetch(`/api/expenditure?reportId=${reportId}`);
  if (!res.ok) return false;
  const d: ExpenditurePayload = await res.json();
  const { categories, years, currentYear, indirectRate } = d;
  const isUpdate = d.isUpdate === true;
  const autoRequested = d.proposedBudget === true;
  const forecastYearSet = new Set(autoRequested ? d.forecastYears ?? [] : []);

  const bud = (y: number, c: number) => d.budgets.find((b) => b.year === y && b.category_id === c)?.approved_amount ?? null;
  const exp = (y: number, c: number) =>
    forecastYearSet.has(y) ? null : d.expenditure.find((e) => e.year === y && e.category_id === c)?.annual_expenditure ?? null;
  const planned = (y: number, c: number | null) =>
    d.forecasts?.find((f) => f.year === y && f.category_id === c)?.planned_amount ?? null;
  const approvedTotal = (c: number) => years.reduce((a, y) => a + num(bud(y, c)), 0);
  const totalExp = (c: number) => years.reduce((a, y) => a + num(exp(y, c)), 0);
  const plannedTotal = (c: number | null) => [...forecastYearSet].reduce((a, y) => a + num(planned(y, c)), 0);
  const sumApprovedTotal = categories.reduce((a, c) => a + approvedTotal(c.id), 0);
  const sumExp = (y: number) => categories.reduce((a, c) => a + num(exp(y, c.id)), 0);

  // Categories: same "runs past" measure as the grid (its budgetRef is the
  // approved total here, since a budget revision always computes its request).
  const overFor = (c: number) =>
    autoRequested
      ? Math.max(0, totalExp(c) + plannedTotal(c) - approvedTotal(c))
      : Math.max(0, totalExp(c) - approvedTotal(c));
  const overspendTotal = categories.reduce((a, c) => a + overFor(c.id), 0);

  // Indirect support costs: spent (entered, or the rate on spending where the
  // grid falls back to it) against the approved ceiling.
  const storedIsc = (y: number) => d.indirect?.find((i) => i.year === y)?.annual_expenditure ?? null;
  const iscFor = (y: number): number | null => {
    if (forecastYearSet.has(y)) return null;
    if (y === currentYear) {
      const typed = storedIsc(y);
      if (typed !== null || isUpdate) return typed;
      return sumExp(y) * indirectRate;
    }
    return storedIsc(y) ?? (sumExp(y) > 0 ? sumExp(y) * indirectRate : null);
  };
  const iscTotal = years.reduce((a, y) => a + num(iscFor(y)), 0);
  const iscLeft = sumApprovedTotal * indirectRate - iscTotal - (autoRequested ? plannedTotal(null) : 0);

  // The approved total is the base the grid measures against here (no typed requested budget).
  const overspendShare = sumApprovedTotal > 0 ? (overspendTotal / sumApprovedTotal) * 100 : 0;
  return categoriesOverspendWarning(overspendTotal, overspendShare, isUpdate) || iscOverspent(iscLeft);
}

export function ExpenditurePartnerEditor({
  reportId,
  onSaveStateChange,
  fillHeight = false,
}: {
  reportId: number;
  onSaveStateChange?: (s: SaveState) => void;
  // Freeze the column headers to the top while the grid body scrolls.
  fillHeight?: boolean;
}) {
  const [data, setData] = useState<ExpenditurePayload | null>(null);
  const [edits, setEdits] = useState<Record<number, EditState>>({});
  // Indirect support costs spent in the reported year. Not a category, so it is
  // held and saved on its own rather than inside `edits`.
  const [iscExp, setIscExp] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const dataRef = useRef<ExpenditurePayload | null>(null);
  useEffect(() => { dataRef.current = data; }, [data]);
  const editsRef = useRef<Record<number, EditState>>({});
  useEffect(() => { editsRef.current = edits; }, [edits]);
  const iscRef = useRef("");
  useEffect(() => { iscRef.current = iscExp; }, [iscExp]);
  const iscDirtyRef = useRef(false);
  // Planned budgets for the remaining years (budget revisions), keyed planKey().
  const [planned, setPlanned] = useState<Record<string, string>>({});
  const plannedRef = useRef<Record<string, string>>({});
  useEffect(() => { plannedRef.current = planned; }, [planned]);
  const plannedDirtyRef = useRef<Set<string>>(new Set());

  // The two header rows are both sticky, so the second has to be pinned exactly
  // one first-row down. That height was hard-coded at 32px, which held only
  // while every cell in the top row was a single short line — a wrapped year
  // label ("2029 · extension") made the row taller and the second row then
  // overlapped it as soon as the table scrolled. Measured instead, and kept in
  // step by a ResizeObserver, so the two can never come apart.
  const headRowRef = useRef<HTMLTableRowElement>(null);
  const [headRowHeight, setHeadRowHeight] = useState(32);
  useEffect(() => {
    const el = headRowRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setHeadRowHeight(el.getBoundingClientRect().height || 32);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
    // `data` is the dependency that matters: the header only exists once it has
    // loaded. After that the observer keeps the figure current by itself.
  }, [data]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/expenditure?reportId=${reportId}`);
      if (!res.ok) throw new Error(labels.expenditure.loadFailed);
      const d: ExpenditurePayload = await res.json();
      setData(d);
      const init: Record<number, EditState> = {};
      for (const c of d.categories) {
        const e = d.expenditure.find((x) => x.category_id === c.id && x.year === d.currentYear);
        init[c.id] = {
          exp: e?.annual_expenditure != null ? String(e.annual_expenditure) : "",
          prop: e?.proposed_amount != null ? String(e.proposed_amount) : "",
          comment: e?.comment ?? "",
          dirty: false,
        };
      }
      setEdits(init);
      const isc = d.indirect?.find((i) => i.year === d.currentYear)?.annual_expenditure;
      setIscExp(isc != null ? String(isc) : "");
      iscDirtyRef.current = false;
      const plan: Record<string, string> = {};
      for (const f of d.forecasts ?? []) {
        if (f.planned_amount != null) plan[planKey(f.category_id ?? "isc", f.year)] = String(f.planned_amount);
      }
      setPlanned(plan);
      plannedRef.current = plan;
      plannedDirtyRef.current = new Set();
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.expenditure.unknownError);
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => { load(); }, [load]);

  // Lookup maps.
  const budgetMap = useMemo(() => {
    const m: Record<number, Record<number, number | null>> = {};
    data?.budgets.forEach((b) => { (m[b.year] ??= {})[b.category_id] = b.approved_amount; });
    return m;
  }, [data]);
  const storedExpMap = useMemo(() => {
    const m: Record<number, Record<number, number | null>> = {};
    data?.expenditure.forEach((e) => { (m[e.year] ??= {})[e.category_id] = e.annual_expenditure; });
    return m;
  }, [data]);
  const storedIscMap = useMemo(() => {
    const m: Record<number, number | null> = {};
    data?.indirect?.forEach((i) => { m[i.year] = i.annual_expenditure; });
    return m;
  }, [data]);

  // Save every dirty category. A category's dirty flag is only cleared if its
  // value hasn't changed since we snapshotted it, so edits made mid-save survive.
  const flush = useCallback(async () => {
    const d = dataRef.current;
    if (!d) return;
    // Planned budgets first. A cell leaves the dirty set only once its own save
    // has succeeded, so a failed request is retried on the next save instead of
    // being forgotten.
    const autoRequested = d.proposedBudget === true;
    // Failures are collected and reported at the end, so one failing part
    // (e.g. estimates before the migration has run) never stops the others —
    // spending, comments and indirect support costs — from being saved.
    let plannedFailed = false;
    if (autoRequested && plannedDirtyRef.current.size) {
      const keys = Array.from(plannedDirtyRef.current);
      const results = await Promise.allSettled(keys.map(async (key) => {
        const snap = plannedRef.current[key] ?? "";
        // Out of range: left out of the save (it stays dirty until valid again).
        if (amountInvalid(snap)) return;
        const [catPart, yearPart] = key.split("-");
        const catId = catPart === "isc" ? null : Number(catPart);
        const year = Number(yearPart);
        const r = await fetch("/api/expenditure", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reportId, categoryId: catId, year, planned_amount: parseAmount(snap) }),
        });
        if (!r.ok) throw new Error(labels.expenditure.saveEstimatedFailed);
        // Typed again while saving → stays dirty for the next round.
        if ((plannedRef.current[key] ?? "") === snap) plannedDirtyRef.current.delete(key);
      }));
      plannedFailed = results.some((r) => r.status === "rejected");
    }

    // A row with an out-of-range amount is left out of the save and stays dirty.
    const dirty = d.categories.filter((c) => editsRef.current[c.id]?.dirty && !amountInvalid(editsRef.current[c.id].exp));
    // The requested total is part of the snapshot: on a budget revision it moves
    // with the planned cells, so a row whose plan changed mid-save stays dirty.
    const requestedOf = (catId: number) =>
      autoRequested
        ? requestedTotalOf(d, editsRef.current, plannedRef.current, catId)
        : parseAmount(editsRef.current[catId]?.prop ?? "");
    const snapOf = (catId: number) => {
      const e = editsRef.current[catId];
      return JSON.stringify({ exp: e.exp, prop: e.prop, comment: e.comment, req: requestedOf(catId) });
    };
    const snaps = new Map(dirty.map((c) => [c.id, snapOf(c.id)]));
    const catResults = await Promise.allSettled(dirty.map((c) => {
      const e = editsRef.current[c.id];
      return fetch("/api/expenditure", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId,
          categoryId: c.id,
          annual_expenditure: parseAmount(e.exp),
          // Only the budget-revision versions carry one. The plain page leaves
          // the field out rather than posting a null, so a figure already
          // proposed on this document survives the module being switched off.
          // With planned budgets it is the computed total (spent + planned),
          // stored so prints and exports keep reading one whole-period figure.
          ...(d.proposedBudget ? { proposed_amount: requestedOf(c.id) } : {}),
          comment: e.comment || null,
        }),
      }).then((r) => { if (!r.ok) throw new Error(labels.expenditure.saveCategoryFailed.replace("{name}", c.name)); });
    }));
    // Indirect support costs: one figure on the document, saved on its own.
    let iscFailed = false;
    if (iscDirtyRef.current && !amountInvalid(iscRef.current)) {
      const snap = iscRef.current;
      iscDirtyRef.current = false;
      const res = await fetch("/api/expenditure", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportId, indirect_expenditure: parseAmount(snap) }),
      }).catch(() => null);
      if (!res || !res.ok) {
        iscDirtyRef.current = true;
        iscFailed = true;
      }
    }
    // Only rows that actually saved (and were not edited meanwhile) are clean.
    const saved = new Set(dirty.filter((_, i) => catResults[i].status === "fulfilled").map((c) => c.id));
    setEdits((prev) => {
      const n = { ...prev };
      for (const c of dirty) {
        const cur = prev[c.id];
        if (cur && saved.has(c.id) && snapOf(c.id) === snaps.get(c.id)) {
          n[c.id] = { ...cur, dirty: false };
        }
      }
      return n;
    });
    if (plannedFailed) throw new Error(labels.expenditure.saveEstimatedFailed);
    if (catResults.some((r) => r.status === "rejected")) throw new Error(labels.expenditure.saveFailed);
    if (iscFailed) throw new Error(labels.expenditure.saveIscFailed);
  }, [reportId]);

  const { schedule, flushNow } = useAutosave(flush, { onStateChange: onSaveStateChange });

  // Flush any pending edit on unmount (e.g. switching section tabs).
  useEffect(() => () => { flushNow(); }, [flushNow]);

  const pastYearsInput = useMemo(() => {
    if (!data) return [];
    const reportYearSet = new Set(data.reportYears);
    return data.years.filter((y) => y === data.currentYear || reportYearSet.has(y));
  }, [data]);
  const { pastYears, shownYears, toggleYear, visibleYears } = usePastYears(pastYearsInput, data?.currentYear ?? null, "expenditure");

  function update(catId: number, patch: Partial<EditState>) {
    setEdits((prev) => ({ ...prev, [catId]: { ...prev[catId], ...patch, dirty: true } }));
    schedule();
  }

  function setIsc(v: string) {
    setIscExp(numericAmount(v));
    iscDirtyRef.current = true;
    schedule();
  }

  // Estimated indirect support costs for one year. Not a category, so nothing
  // else needs re-saving.
  function setPlannedIsc(year: number, v: string) {
    const key = planKey("isc", year);
    setPlanned((prev) => ({ ...prev, [key]: numericAmount(v) }));
    plannedDirtyRef.current.add(key);
    schedule();
  }

  // An estimated budget moves the category's requested total, so the category
  // row is marked dirty too — that is what writes the new total back.
  function setPlannedCell(catId: number, year: number, v: string) {
    const key = planKey(catId, year);
    setPlanned((prev) => ({ ...prev, [key]: numericAmount(v) }));
    plannedDirtyRef.current.add(key);
    setEdits((prev) => ({ ...prev, [catId]: { ...prev[catId], dirty: true } }));
    schedule();
  }

  if (loading) return <LoadingState />;
  if (error) {
    return <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>;
  }
  if (!data) return null;

  const { categories, years, currentYear, indirectRate } = data;

  // ── Which version of the page this is ──────────────────────────────────────
  const isUpdate = data.isUpdate === true;
  const toDate = data.currentYearToDate === true;
  const showProposed = data.proposedBudget === true;
  // Budget revision: the requested total is ALWAYS computed — spent so far +
  // planned for every remaining year of the project cycle — and never typed.
  // (Before db/add-expenditure-forecasts.sql has run, planned figures cannot be
  // saved yet; the page says so rather than falling back to manual entry.)
  const autoRequested = showProposed;
  const forecastYearSet = new Set(autoRequested ? data.forecastYears ?? [] : []);
  const extensionYears = data.extension?.years ?? [];
  const extensionSet = new Set(extensionYears);
  const L = frozenLayout(showProposed);
  // SINGLE-YEAR PROJECT: the approved budget covers exactly one year column —
  // `years` (the project's years, plus any extension years, plus the reported
  // year) holds one entry. The "Total" group would only repeat that year, so the
  // table drops it and the year header: Categories | Description | Approved
  // budget | Expenditure | Difference. A budget revision (proposed columns) keeps
  // the full layout; extension years make `years` longer, so those are unchanged.
  const singleYear = years.length === 1 && !showProposed;

  // A year's expenditure columns show only when a report exists for it (the
  // current report year always qualifies). Years without a report show just the
  // approved annual budget.
  const reportYearSet = new Set(data.reportYears);
  const hasReport = (year: number) => year === currentYear || reportYearSet.has(year);
  // Final report: an earlier annual report's year shows approved and spent only —
  // its own Difference is dropped (the Total group keeps one for the whole project).
  const yearDiff = (year: number) => !(data.isFinal === true && year !== currentYear);

  // Normally the table stops at the report year — later years are nobody's
  // business yet. An extension changes that: the point of the page is the time
  // being added, so the rest of the period is shown too, ending in the new
  // year(s). Without the years in between, the added year would hang off the
  // report year with a gap where the project's own remaining years should be.
  // A budget revision does the same: the remaining years are where the money is
  // being moved to, so each one is shown with a planned-budget cell.
  const columnYears = extensionYears.length || autoRequested
    ? [...new Set([...visibleYears, ...years.filter((y) => y > currentYear)])].sort((a, b) => a - b)
    : visibleYears;

  const budFor = (year: number, catId: number) => budgetMap[year]?.[catId] ?? null;
  // A plannable year has no spending column: it is budgeted, not reported.
  const expFor = (year: number, catId: number): number | null =>
    forecastYearSet.has(year) ? null
    : year === currentYear ? parseAmount(edits[catId]?.exp ?? "") : (storedExpMap[year]?.[catId] ?? null);
  const approvedTotal = (catId: number) => years.reduce((a, y) => a + num(budFor(y, catId)), 0);
  const totalExp = (catId: number) => years.reduce((a, y) => a + num(expFor(y, catId)), 0);
  const plannedFor = (year: number, catId: number) => parseAmount(planned[planKey(catId, year)] ?? "");
  const plannedTotal = (catId: number) => [...forecastYearSet].reduce((a, y) => a + num(plannedFor(y, catId)), 0);
  // The new requested total budget. On a budget revision with planned budgets
  // it is spent so far + planned for the rest of the period; otherwise (DB not
  // migrated yet) it is what the partner typed on the row.
  const proposedFor = (catId: number): number | null =>
    autoRequested ? totalExp(catId) + plannedTotal(catId) : parseAmount(edits[catId]?.prop ?? "");

  // Column sums for the computed rows.
  const sumApprovedTotal = categories.reduce((a, c) => a + approvedTotal(c.id), 0);
  const sumExpTotal = categories.reduce((a, c) => a + totalExp(c.id), 0);
  const sumProposedTotal = categories.reduce((a, c) => a + num(proposedFor(c.id)), 0);
  const sumPlannedTotal = categories.reduce((a, c) => a + plannedTotal(c.id), 0);
  const sumApproved = (y: number) => categories.reduce((a, c) => a + num(budFor(y, c.id)), 0);
  const sumExp = (y: number) => categories.reduce((a, c) => a + num(expFor(y, c.id)), 0);
  const sumPlanned = (y: number) => categories.reduce((a, c) => a + num(plannedFor(y, c.id)), 0);

  // ── Indirect support costs ─────────────────────────────────────────────────
  //
  // What was SPENT on indirect support costs is entered for the reported year
  // (on annual / final reports and updates alike; earlier years on their own
  // documents). On an update the reported year counts what is typed — blank
  // until something is entered. On an annual / final report the year follows
  // the rate on its spending, as it always did, until a figure is typed. An
  // earlier year without an entered figure counts at the rate on that year's
  // spending. Estimated years count nothing as spent.
  const iscFor = (y: number): number | null => {
    if (forecastYearSet.has(y)) return null; // estimated year: nothing reported
    if (y === currentYear) {
      const typed = parseAmount(iscExp);
      if (typed !== null || isUpdate) return typed;
      return sumExp(y) * indirectRate;
    }
    // A past year without an entered figure was closed by an annual report,
    // which never stores one: it shows the rate on the spending of that year,
    // so that is what the year counts with here too.
    return storedIscMap[y] ?? (sumExp(y) > 0 ? sumExp(y) * indirectRate : null);
  };
  const iscTotal = years.reduce((a, y) => a + num(iscFor(y)), 0);

  // THE ISC CEILING. The claim may not come to more than the indirect support
  // costs the project was granted — the rate on the APPROVED project costs,
  // which is the figure sitting in this row's own "Approved total budget" cell.
  // What the categories actually spent does not enter into it: spending less
  // than planned does not shrink the indirect support costs allowed, and
  // spending more does not stretch them.
  const iscCeiling = sumApprovedTotal * indirectRate;

  // OVERSPEND ACROSS CATEGORIES. Per category, how far it runs past its
  // budget; underspend is not netted off, because money saved on one line does
  // not license overspending on another. Indirect support costs are not a
  // category and stay out of it. CRAFd looks at the budget past 10% of the
  // project costs, the steering committee past 20%.
  //
  // What "runs past" means depends on the version:
  //   • planned budgets — the new requested total (spent + planned) against the
  //     approved total: the reallocation being asked for. The requested total
  //     can never be below spending, so measuring spending against it would
  //     never show anything.
  //   • typed requested budget (DB not migrated) — spending against the typed
  //     figure where there is one, otherwise against the approved total.
  //   • no budget revision — spending against the approved total.
  const budgetRef = (catId: number) =>
    (showProposed && !autoRequested ? parseAmount(edits[catId]?.prop ?? "") : null) ?? approvedTotal(catId);
  const overspendFor = (catId: number) =>
    autoRequested
      ? Math.max(0, num(proposedFor(catId)) - approvedTotal(catId))
      : Math.max(0, totalExp(catId) - budgetRef(catId));
  const overspendByCategory = new Map(categories.map((c) => [c.id, overspendFor(c.id)]));
  const overspendTotal = [...overspendByCategory.values()].reduce((a, v) => a + v, 0);
  const overspendBase = autoRequested
    ? sumApprovedTotal
    : categories.reduce((a, c) => a + budgetRef(c.id), 0);
  const overspendShare = overspendBase > 0 ? (overspendTotal / overspendBase) * 100 : 0;
  // Annual / final reports warn about the categories only past CRAF'd's 10% threshold.
  const categoriesWarn = categoriesOverspendWarning(overspendTotal, overspendShare, isUpdate);
  const overspendLevel: "none" | "crafd" | "steering" =
    !isUpdate || overspendShare <= 10 ? "none" : overspendShare > 20 ? "steering" : "crafd";

  // ── The four summary boxes (updates) ───────────────────────────────────────
  // 1. Project-cost budget left: approved project costs less what has been spent
  //    and — on a budget revision — what is planned for the rest of the period.
  //    That is the money still free to move between categories.
  const budgetLeft = sumApprovedTotal - sumExpTotal - (autoRequested ? sumPlannedTotal : 0);
  // 2. Indirect support cost budget left: approved ceiling less what was spent.
  const plannedIsc = (y: number) => parseAmount(planned[planKey("isc", y)] ?? "");
  const iscPlannedTotal = [...forecastYearSet].reduce((a, y) => a + num(plannedIsc(y)), 0);
  //    On a budget revision the planned indirect support costs count too.
  const iscLeft = iscCeiling - iscTotal - (autoRequested ? iscPlannedTotal : 0);
  // The ISC row's new requested total: spent so far + estimated (budget
  // revisions), like a category's.
  const iscRequested = iscTotal + (autoRequested ? iscPlannedTotal : 0);
  // 4. Indirect support costs as a share of the APPROVED project costs: ISC
  //    spent (plus, on a budget revision, the estimated ISC for the remaining
  //    years) divided by the approved project costs. It grows as ISC is spent
  //    or estimated, and may reach the project's rate (e.g. 7%) at most.
  const iscCounted = iscTotal + (autoRequested ? iscPlannedTotal : 0);
  const iscShare = sumApprovedTotal > 0 ? (iscCounted / sumApprovedTotal) * 100 : null;
  const iscShareAllowed = indirectRate * 100;
  const pct = (v: number) => `${v.toFixed(1)}%`;
  // A rate as people say it: "8", or "8.3" when it isn't whole (the label adds the "%").
  const rateNumber = (v: number) => String(Number(v.toFixed(1)));

  // Columns each year spans: the report's three (approved / spent / difference)
  // or the approved budget alone, plus a planned-budget column where the year
  // can still be planned.
  // A plannable year: approved annual budget | planned annual budget | difference.
  const yearSpan = (y: number) => (forecastYearSet.has(y) ? 3 : hasReport(y) ? (yearDiff(y) ? 3 : 2) : 1);

  const withIndirect = (sub: number, mult: number) => sub * mult; // sub, indirect, or total via mult

  // Render a computed footer row (sub total / indirect / total) across all
  // columns. The three money columns are passed in rather than derived from one
  // multiplier: the indirect row's SPENDING is entered, not a multiple of the
  // sub total, so the rows no longer share a single formula. `flag` marks a row
  // that needs attention — "warn" (orange) for the first threshold, "error"
  // (red) for the one that needs an approval — and carries the hint.
  // `expInput` makes the reported year's expenditure cell editable (indirect
  // support costs only).
  //
  // CALLED AS A FUNCTION, not rendered as <ComputedRow/>. It closes over the
  // table's state, so it has to live in here — and a component declared inside
  // another is a NEW type on every render, which makes React throw the subtree
  // away and build it again. That cost the indirect support costs input its
  // focus after every single keystroke. A plain call just returns the rows.
  function computedRow({
    label, strong, flag, hint, info,
    approvedT, expT, proposedT, proposedTitle, approvedYear, expYear, expInput, plannedYear, planInput,
  }: {
    label: string;
    strong?: boolean;
    flag?: "warn" | "error";
    hint?: string;
    /** Helper text shown in an info popover next to the row label. */
    info?: string;
    approvedT: number;
    expT: number;
    proposedT: number;
    /** Hover note for the requested-budget cell, where that figure is fixed. */
    proposedTitle?: string;
    approvedYear: (y: number) => number;
    expYear: (y: number) => number | null;
    expInput?: { value: string; onChange: (v: string) => void };
    /** Estimated-budget columns; rows without one (or a null) leave them blank. */
    plannedYear?: (y: number) => number | null;
    /** Makes the planned cell editable (indirect support costs). */
    planInput?: (y: number) => { value: string; onChange: (v: string) => void };
  }) {
    const bg =
      flag === "error" ? "bg-red-50" :
      flag === "warn" ? "bg-crafd-yellow-100" :
      strong ? "bg-neutral-100" : "bg-neutral-50";
    const labelCell = (
        <td style={L.fz("cat")} className={cn("px-3 py-2 text-sm border-r border-t", bg)}>
          <Hint label={flag ? hint : undefined}>
            <span className="inline-flex items-center gap-1.5">
              {flag && (
                <AlertTriangle
                  className={cn("size-3.5 shrink-0", flag === "error" ? "text-red-600" : "text-crafd-yellow-900")}
                  aria-hidden
                />
              )}
              {label}
              {info && <InfoPopover description={info} triggerTitle={labels.expenditure.aboutRow} descriptionHeading={label} />}
            </span>
          </Hint>
        </td>
    );
    if (singleYear) {
      return (
        <tr className={cn("border-t", bg, strong && "font-semibold", flag === "error" && "text-red-900", flag === "warn" && "text-crafd-grey-800")}>
          {labelCell}
          {isUpdate && <td className={cn("border-l border-t", bg)} />}
          <td className={cn("px-3 py-2 text-right border-l border-t", bg)}><Num value={approvedT} kind="approved" /></td>
          {expInput ? (
            <td className="px-1 py-1 text-right border-t bg-crafd-yellow/10">
              <AmountInput value={expInput.value} onChange={expInput.onChange} className="h-8 text-sm text-right tabular-nums" aria-label="Indirect support costs spent" />
            </td>
          ) : (
            <td className={cn("px-3 py-2 text-right border-t", bg)}><Num value={expT} kind={strong ? "strong" : "plain"} /></td>
          )}
          <td className={cn("px-3 py-2 text-right border-t", bg)}><Num value={approvedT - expT} kind="diff" /></td>
        </tr>
      );
    }
    return (
      <tr className={cn("border-t", bg, strong && "font-semibold", flag === "error" && "text-red-900", flag === "warn" && "text-crafd-grey-800")}>
        {labelCell}
        <td style={L.fz("app")} className={cn("px-3 py-2 text-right border-t", bg)}><Num value={approvedT} kind="approved" /></td>
        <td style={L.fz("exp")} className={cn("px-3 py-2 text-right border-t", bg)}><Num value={expT} kind={strong ? "strong" : "plain"} /></td>
        <td style={L.fz("diff")} className={cn("px-3 py-2 text-right border-t", !showProposed && "border-r", bg)}><Num value={approvedT - expT} kind="diff" /></td>
        {showProposed && (
          <>
            <Hint label={proposedTitle}>
              <td style={L.fz("prop")} className={cn("px-3 py-2 text-right border-l border-r border-t", bg)}>
                <Num value={proposedT} kind={flag || strong ? "strong" : "plain"} />
              </td>
            </Hint>
          </>
        )}
        {isUpdate && <td className={cn("border-l border-t", bg)} />}
        {columnYears.map((y) => {
          const ap = approvedYear(y);
          // Estimated year: approved | estimated | difference. The ISC row's
          // estimate is editable; the sub total and total show the sums.
          if (forecastYearSet.has(y)) {
            const pl = plannedYear ? plannedYear(y) : null;
            return (
              <Fragment key={y}>
                <td className={cn("px-2 py-2 text-right border-l border-t", YEAR_EDGE, extensionSet.has(y) && EXTENSION_CELL)}><Num value={ap} kind="approved" blank={extensionSet.has(y) ? "—" : undefined} /></td>
                {planInput ? (
                  <td className="px-1 py-1 text-right border-t bg-crafd-yellow/10">
                    <AmountInput
                      value={planInput(y).value}
                      onChange={(v) => planInput(y).onChange(v)}
                      className="h-8 text-sm text-right tabular-nums"
                      aria-label={`Estimated indirect support costs ${y}`}
                    />
                  </td>
                ) : (
                  <td className="px-2 py-2 text-right border-t">{pl !== null ? <Num value={pl} kind={strong ? "strong" : "plain"} /> : null}</td>
                )}
                <td className="px-2 py-2 text-right border-t">{pl !== null ? <Num value={ap - pl} kind="diff" /> : null}</td>
              </Fragment>
            );
          }
          if (!hasReport(y)) return <ApprovedOnlyCell key={y} approved={ap} extension={extensionSet.has(y)} />;
          const ex = expYear(y);
          return (
            <FooterYearCells
              key={y}
              approved={ap}
              exp={ex}
              strong={strong}
              past={y !== currentYear}
              showDiff={yearDiff(y)}
              expInput={y === currentYear ? expInput : undefined}
            />
          );
        })}
      </tr>
    );
  }

  return (
    <div className={cn("flex flex-col gap-4", fillHeight && "flex-1 min-h-0")}>
      {pastYears.length > 0 && (
        <div className="shrink-0">
          <PastYearChips pastYears={pastYears} shownYears={shownYears} onToggle={toggleYear} />
        </div>
      )}
      {/* Four summary boxes in place of the old notices. Boxes 1 and 2 are the
          money still free to move — green while there is some, red once it is
          overspent; box 3 follows the 10% / 20% thresholds; box 4 compares the
          indirect support costs with the most the rate allows. Updates only:
          the annual and final report's page is unchanged. */}
      {isUpdate && (
        <div className="shrink-0 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {/* Just the figures. A sentence appears only when categories or the
              indirect support costs are overspent. */}
          <SummaryBox
            label={labels.expenditure.summary.budgetRemaining}
            value={formatAmount(budgetLeft) || "0"}
            tone={budgetLeft < -0.005 ? "bad" : "good"}
          />
          <SummaryBox
            label={labels.expenditure.summary.iscRemaining}
            value={formatAmount(iscLeft) || "0"}
            tone={iscLeft < -0.005 ? "bad" : "good"}
            note={iscLeft < -0.005 ? labels.expenditure.summary.iscOver : undefined}
          />
          <SummaryBox
            label={labels.expenditure.summary.categoriesOverspent}
            value={pct(overspendShare)}
            tone={overspendTotal <= 0.005 ? "good" : overspendLevel === "none" ? "warn" : "bad"}
            note={
              overspendLevel === "steering"
                ? labels.expenditure.summary.overSteering
                : overspendLevel === "crafd"
                  ? labels.expenditure.summary.overCrafd
                  : undefined
            }
          />
          <SummaryBox
            label={labels.expenditure.summary.iscShare}
            value={iscShare === null ? "—" : pct(iscShare)}
            tone={iscShare === null ? "neutral" : iscShare - iscShareAllowed > 0.05 ? "bad" : "good"}
            note={
              iscShare !== null && iscShare - iscShareAllowed > 0.05
                ? labels.expenditure.summary.iscShareOver.replace("{percent}", iscShare.toFixed(1)).replace("{rate}", rateNumber(iscShareAllowed))
                : undefined
            }
          />
        </div>
      )}
      {showProposed && data.forecastsAvailable !== true && (
        <div className="shrink-0 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs text-red-900">
          {labels.expenditure.forecastsUnavailable}{" "}
          <code>db/add-expenditure-forecasts.sql</code>.
        </div>
      )}
    {/* Box and table stretch to the full width when there is room (e.g. sidebar
        collapsed); the table keeps its min-width, so a narrow page scrolls instead. */}
    <div className={cn("scroll-fade w-full max-w-full rounded-xl border bg-card", fillHeight ? "flex-1 min-h-0 overflow-auto" : "overflow-x-auto")}
      // Left edge fade starts after the frozen "Budget categories" column.
      style={{ "--scroll-fade-left": `${FCOL_WIDTH.cat}px` } as CSSProperties}>
      <table className="w-full text-sm border-separate border-spacing-0" style={{ minWidth: L.width }}>
        <thead>
          {singleYear ? (
            <tr className="text-xs" ref={headRowRef}>
              {(() => {
                const stick = fillHeight ? { position: "sticky" as const, top: 0, zIndex: 30 } : undefined;
                const base = cn("px-3 py-2 border-b align-bottom", HEAD_DIVIDER, HEAD_COLOR, HEAD_TEXT, fillHeight && "sticky top-0 z-30");
                return (
                  <>
                    <th style={fillHeight ? { ...L.fz("cat", 40), top: 0 } : L.fz("cat", 30)} className={cn("text-left border-r", base, HEAD_BG, fillHeight && "sticky")}>{labels.expenditure.budgetCategories}</th>
                    {isUpdate && <th style={stick} className={cn("text-left border-l w-[280px] min-w-[280px] max-w-[280px]", base, HEAD_BG)}>{labels.expenditure.description}<RequiredMark /></th>}
                    <th style={stick} className={cn("text-right border-l min-w-[130px]", base, HEAD_BG)}>{labels.expenditure.columns.approvedBudgetUsd}</th>
                    <th style={stick} className={cn("text-right border-l min-w-[130px]", base, CURRENT_YEAR_HEAD)}>{toDate ? labels.expenditure.columns.expenditureUsdToDate : labels.expenditure.columns.expenditureUsd}<RequiredMark /></th>
                    <th style={stick} className={cn("text-right border-l min-w-[120px]", base, HEAD_BG)}>{labels.expenditure.columns.differenceUsd}</th>
                  </>
                );
              })()}
            </tr>
          ) : (
          <>
          <tr className="text-xs" ref={headRowRef}>
            <th rowSpan={2} style={fillHeight ? { ...L.fz("cat", 40), top: 0 } : L.fz("cat", 30)} className={cn("text-left px-3 py-2 border-r border-b align-bottom", HEAD_DIVIDER, HEAD_COLOR, HEAD_BG, HEAD_TEXT, fillHeight && "sticky")}>{labels.expenditure.budgetCategories}</th>
            <th colSpan={showProposed ? 4 : 3} style={fillHeight ? { position: "sticky", top: 0, zIndex: 30 } : undefined} className={cn("px-2 py-2 text-center border-r border-b", HEAD_DIVIDER, HEAD_COLOR, HEAD_BG, HEAD_TEXT, fillHeight && "h-8")}>{labels.expenditure.totalUsd}</th>
            {isUpdate && (
            <th
              rowSpan={2}
              className={cn(
                "text-left px-2 py-2 border-l border-b align-bottom w-[280px] min-w-[280px] max-w-[280px]",
                HEAD_DIVIDER,
                HEAD_COLOR,
                HEAD_BG,
                HEAD_TEXT,
                fillHeight && "sticky top-0 z-30"
              )}
            >
              {labels.expenditure.description}<RequiredMark />
            </th>
            )}
            {/* nowrap: a year label that wrapped would make this row taller
                than the row below expects, and the two would overlap. */}
            {columnYears.map((y) => (
              <th key={y} colSpan={yearSpan(y)} className={cn("px-2 py-2 text-center border-l border-b whitespace-nowrap", HEAD_DIVIDER, YEAR_EDGE, HEAD_COLOR, HEAD_TEXT, y === currentYear ? CURRENT_YEAR_HEAD : extensionSet.has(y) ? EXTENSION_HEAD : HEAD_BG, fillHeight && "sticky top-0 z-30 h-8")}>
                {labels.expenditure.columns.yearUsd.replace("{year}", String(y))}
                {/* The year being reported is only part of a year unless this
                    update is also the annual report. */}
                {y === currentYear && toDate && !forecastYearSet.has(y) && <span className="ml-1 font-normal normal-case">{labels.expenditure.columns.toDateSuffix}</span>}
                {extensionSet.has(y) && <span className="ml-1 font-normal normal-case">{labels.expenditure.columns.extensionSuffix}</span>}
              </th>
            ))}
          </tr>
          <tr className="text-muted-foreground">
            <th style={fillHeight ? { ...L.fz("app", 40), top: headRowHeight } : L.fz("app", 30)} className={cn("px-2 py-1.5 text-right border-b", HEAD_DIVIDER, SUBHEAD_BG, SUBHEAD_TEXT, HEAD_COLOR, fillHeight && "sticky")}>{labels.expenditure.columns.approvedTotalBudget}</th>
            <th style={fillHeight ? { ...L.fz("exp", 40), top: headRowHeight } : L.fz("exp", 30)} className={cn("px-2 py-1.5 text-right border-b", HEAD_DIVIDER, SUBHEAD_BG, SUBHEAD_TEXT, HEAD_COLOR, fillHeight && "sticky")}>{labels.expenditure.columns.totalExpenditure}</th>
            {/* "Difference" only needs qualifying once there is a second one to
                tell it apart from — the plain page keeps the shorter header. */}
            <th style={fillHeight ? { ...L.fz("diff", 40), top: headRowHeight } : L.fz("diff", 30)} className={cn("px-2 py-1.5 text-right border-b", HEAD_DIVIDER, SUBHEAD_BG, !showProposed && "border-r", SUBHEAD_TEXT, HEAD_COLOR, fillHeight && "sticky")}>
              {showProposed ? labels.expenditure.columns.differenceToApproved : labels.expenditure.columns.difference}
            </th>
            {showProposed && (
              <>
                <Hint label={autoRequested ? labels.expenditure.columns.newRequestedTotalHint : undefined}>
                  <th
                    style={fillHeight ? { ...L.fz("prop", 40), top: headRowHeight } : L.fz("prop", 30)}
                    className={cn("px-2 py-1.5 text-right border-l border-r border-b", HEAD_DIVIDER, CURRENT_YEAR_HEAD, SUBHEAD_TEXT, HEAD_COLOR, fillHeight && "sticky")}
                  >
                    {labels.expenditure.columns.newRequestedTotal}
                  </th>
                </Hint>
              </>
            )}
            {columnYears.map((y) =>
              forecastYearSet.has(y)
                ? <PlannedYearHead key={y} current={y === currentYear} extension={extensionSet.has(y)} fillHeight={fillHeight} top={headRowHeight} />
                : hasReport(y)
                  ? <FragmentYearHead key={y} current={y === currentYear} toDate={y === currentYear && toDate} showDiff={yearDiff(y)} fillHeight={fillHeight} top={headRowHeight} />
                  : <ApprovedOnlyHead key={y} fillHeight={fillHeight} extension={extensionSet.has(y)} top={headRowHeight} />
            )}
          </tr>
          </>
          )}
        </thead>
        <tbody>
          {categories.map((c) => {
            const approvedT = approvedTotal(c.id);
            const expT = totalExp(c.id);
            const proposedT = proposedFor(c.id);
            // Every overspent row is marked, whatever the totals come to: the
            // triangle says "this category is over its approved budget", which
            // is worth seeing long before the 10% notice appears.
            const over = overspendByCategory.get(c.id) ?? 0;
            const overspent = isUpdate && over > 0.005;
            return (
              <tr key={c.id}>
                <td style={L.fz("cat")} className={cn("px-3 py-2 border-r border-t align-top font-semibold text-crafd-grey-800", CATEGORY_BG)}>
                  <Hint label={
                      overspent
                        ? autoRequested
                          ? labels.expenditure.hints.requestedAboveApproved.replace("{amount}", formatAmount(over))
                          : (showProposed && parseAmount(edits[c.id]?.prop ?? "") !== null
                              ? labels.expenditure.hints.overspentAgainstRequested
                              : labels.expenditure.hints.overspentAgainstApproved
                            ).replace("{amount}", formatAmount(over))
                        : undefined
                    }>
                    <span
                      className="inline-flex items-start gap-1"
                    >
                      {overspent && <AlertTriangle className="size-3.5 shrink-0 text-crafd-yellow-900" aria-hidden />}
                      {c.name}
                      <InfoPopover description={(labels.expenditure.categoryDescriptions as Record<string, string | undefined>)[c.name]} triggerTitle={labels.expenditure.categoryDescriptionTitle} descriptionHeading={labels.expenditure.aboutCategory} />
                    </span>
                  </Hint>
                </td>
                {singleYear ? (
                  <>
                    {isUpdate ? (
                      <td className="px-1 py-1 border-l border-t bg-crafd-yellow/10 w-[280px] min-w-[280px] max-w-[280px]">
                        <CollapsedTextarea
                          value={edits[c.id]?.comment ?? ""}
                          onChange={(e) => update(c.id, { comment: e.target.value })}
                          placeholder={labels.expenditure.descriptionPlaceholder}
                          className="text-xs"
                        />
                        <WordCounter value={edits[c.id]?.comment} limitKey="expenditure_entries.comment" />
                      </td>
                    ) : null}
                    <td className="px-2 py-2 text-right border-l border-t"><Num value={approvedT} kind="approved" /></td>
                    <td className="px-1 py-1 text-right border-t bg-crafd-yellow/10">
                      <AmountInput
                        value={edits[c.id]?.exp ?? ""}
                        onChange={(v) => update(c.id, { exp: numericAmount(v) })}
                        className="h-8 text-sm text-right tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-2 text-right border-t"><Num value={approvedT - expT} kind="diff" /></td>
                  </>
                ) : (
                  <>
                {/* Totals render bold in the default (black) text colour — review feedback. */}
                <td style={L.fz("app")} className="px-2 py-2 text-right border-t bg-card"><Num value={approvedT} kind="approved" /></td>
                <td style={L.fz("exp")} className="px-2 py-2 text-right border-t bg-card"><Num value={expT} kind="strong" /></td>
                <td style={L.fz("diff")} className={cn("px-2 py-2 text-right border-t bg-card", !showProposed && "border-r")}><Num value={approvedT - expT} kind="diff" /></td>
                {showProposed && (
                  <>
                    {/* Calculated, never typed: spent so far + planned for the
                        remaining years of the project cycle. */}
                    <Hint label={labels.expenditure.hints.spentPlusEstimated.replace("{spent}", formatAmount(expT) || "0").replace("{estimated}", formatAmount(plannedTotal(c.id)) || "0")}>
                      <td
                        style={L.fz("prop")}
                        className="px-2 py-2 text-right border-l border-r border-t bg-card"
                      >
                        <Num value={proposedT} kind="strong" />
                      </td>
                    </Hint>
                  </>
                )}
                {isUpdate ? (
                  <td className="px-1 py-1 border-l border-t bg-crafd-yellow/10 w-[280px] min-w-[280px] max-w-[280px]">
                    <CollapsedTextarea
                      value={edits[c.id]?.comment ?? ""}
                      onChange={(e) => update(c.id, { comment: e.target.value })}
                      placeholder={labels.expenditure.descriptionPlaceholder}
                      className="text-xs"
                    />
                    <WordCounter value={edits[c.id]?.comment} limitKey="expenditure_entries.comment" />
                  </td>
                ) : null}
                  </>
                )}
                {!singleYear && columnYears.map((y) => {
                    const ap = budFor(y, c.id);
                    // Plannable year: approved | planned (editable) | difference.
                    if (forecastYearSet.has(y)) {
                      const pl = plannedFor(y, c.id);
                      return (
                        <Fragment key={y}>
                          <td className={cn("px-2 py-2 text-right border-l border-t", YEAR_EDGE, extensionSet.has(y) && EXTENSION_CELL)}>
                            <Num value={ap} kind="approved" blank={extensionSet.has(y) ? "—" : undefined} />
                          </td>
                          <td className="px-1 py-1 text-right border-t bg-crafd-yellow/10">
                            <AmountInput
                              value={planned[planKey(c.id, y)] ?? ""}
                              onChange={(v) => setPlannedCell(c.id, y, v)}
                              className="h-8 text-sm text-right tabular-nums"
                              aria-label={`Estimated annual expenditure ${y} for ${c.name}`}
                            />
                          </td>
                          <td className="px-2 py-2 text-right border-t">
                            <Num value={num(ap) - num(pl)} kind="diff" />
                          </td>
                        </Fragment>
                      );
                    }
                    // Years without a report show only the approved annual budget.
                    if (!hasReport(y)) return <ApprovedOnlyCell key={y} approved={ap} extension={extensionSet.has(y)} />;
                    const editable = y === currentYear;
                    const ex = expFor(y, c.id);
                    return (
                      <YearCells
                        key={y}
                        editable={editable}
                        past={y !== currentYear}
                        approved={ap}
                        exp={ex}
                        diff={yearDiff(y) ? num(ap) - num(ex) : null}
                        expInput={edits[c.id]?.exp ?? ""}
                        onExp={(v) => update(c.id, { exp: numericAmount(v) })}
                      />
                    );
                  })}
                </tr>
              );
            })}
            {/* The sub total carries the overspend verdict and nothing else:
                orange past 10%, red past 20% (the boxes above say the rest). */}
            {computedRow({
              label: labels.expenditure.rows.subTotal,
              flag:
                overspendLevel === "steering" ? "error" :
                overspendLevel === "crafd" ? "warn" : undefined,
              hint:
                overspendLevel === "steering"
                  ? labels.expenditure.hints.subTotalSteering.replace("{amount}", formatAmount(overspendTotal)).replace("{share}", overspendShare.toFixed(1))
                  : labels.expenditure.hints.subTotalCrafd.replace("{amount}", formatAmount(overspendTotal)).replace("{share}", overspendShare.toFixed(1)),
              approvedT: sumApprovedTotal,
              expT: sumExpTotal,
              proposedT: sumProposedTotal,
              approvedYear: (y) => sumApproved(y),
              expYear: (y) => sumExp(y),
              plannedYear: (y) => sumPlanned(y),
            })}
            {/* Approved indirect costs follow the rate. What was spent on them is
                entered (or, for years closed by an annual report, follows the
                rate on that year's spending). On a budget revision the
                REQUESTED figure works like a category's: spent so far + the
                estimated indirect support costs for the remaining years. */}
            {computedRow({
              label: labels.expenditure.rows.indirect.replace("{rate}", String(Math.round(indirectRate * 100))),
              flag: isUpdate && iscLeft < -0.005 ? "error" : undefined,
              hint: labels.expenditure.hints.iscOver,
              info: labels.expenditure.iscDescription,
              approvedT: withIndirect(sumApprovedTotal, indirectRate),
              expT: iscTotal,
              proposedT: iscRequested,
              proposedTitle: labels.expenditure.hints.spentPlusEstimated.replace("{spent}", formatAmount(iscTotal) || "0").replace("{estimated}", formatAmount(iscPlannedTotal) || "0"),
              approvedYear: (y) => withIndirect(sumApproved(y), indirectRate),
              expYear: (y) => iscFor(y),
              expInput: { value: iscExp, onChange: setIsc },
              // Estimated years: the indirect support costs are estimated year by year too.
              plannedYear: (y) => plannedIsc(y),
              planInput: (y) => ({ value: planned[planKey("isc", y)] ?? "", onChange: (v) => setPlannedIsc(y, v) }),
            })}
            {computedRow({
              label: labels.expenditure.rows.total,
              strong: true,
              approvedT: withIndirect(sumApprovedTotal, 1 + indirectRate),
              expT: sumExpTotal + iscTotal,
              // Requested project costs plus the requested indirect support costs.
              proposedT: sumProposedTotal + iscRequested,
              approvedYear: (y) => withIndirect(sumApproved(y), 1 + indirectRate),
              expYear: (y) => sumExp(y) + num(iscFor(y)),
              plannedYear: (y) => sumPlanned(y) + num(plannedIsc(y)),
            })}
          </tbody>
        </table>
      </div>
      {/* Annual / final reports: no summary boxes, but a warning box appears
          under the table once the categories are overspent by more than 10% of the
          project costs (CRAF'd's threshold; the bracket shows the real share, e.g. 12.3%),
          or the indirect support costs spent exceed the approved amount. Same measures as the update boxes above. */}
      {!isUpdate && (categoriesWarn || iscOverspent(iscLeft)) && (
        // One warning triangle per problem, so two overspends read as two.
        <div role="alert" className="shrink-0 space-y-1.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {categoriesWarn && (
            <p className="flex items-start gap-2">
              <AlertTriangle className="size-4 shrink-0 mt-0.5 text-red-600" aria-hidden />
              <span>{labels.expenditure.warnings.categoriesOverspent.replace("{amount}", formatAmount(overspendTotal)).replace("{share}", pct(overspendShare))}</span>
            </p>
          )}
          {iscOverspent(iscLeft) && (
            <p className="flex items-start gap-2">
              <AlertTriangle className="size-4 shrink-0 mt-0.5 text-red-600" aria-hidden />
              {/* The ISC as a share of the approved budget (same basis as iscLeft), against the rate allowed. */}
              <span>
                {iscShare !== null
                  ? labels.expenditure.warnings.iscOverspentMax.replace("{percent}", iscShare.toFixed(1)).replace("{rate}", rateNumber(indirectRate * 100))
                  : <>{labels.expenditure.warnings.iscOverspent.replace("{amount}", formatAmount(-iscLeft))}{labels.expenditure.warnings.iscOverspentEnd}</>}
              </span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// One summary box above the table. Green while there is money left (or the
// figure is within its limit), red once it is overspent; amber for "worth a
// look but not yet a problem".
function SummaryBox({
  label, value, tone, note,
}: {
  label: string;
  value: string;
  tone: "good" | "warn" | "bad" | "neutral";
  /** Shown only when something needs attention (an overspend). */
  note?: string;
}) {
  const styles = {
    good: "border-green-200 bg-green-50 text-green-800",
    warn: "border-crafd-yellow-400 bg-crafd-yellow-100 text-crafd-grey-800",
    bad: "border-red-200 bg-red-50 text-red-800",
    neutral: "border-border bg-card text-foreground",
  }[tone];
  return (
    <div className={cn("rounded-lg border px-4 py-2.5", styles)} role="status">
      <div className="text-xs font-medium opacity-75">{label}</div>
      <div className="text-xl font-semibold tabular-nums leading-tight mt-0.5">{value}</div>
      {note && <div className="mt-1 text-xs leading-snug">{note}</div>}
    </div>
  );
}

// Header sub-cells for a plannable year on a budget revision (a remaining
// project year, an extension year, or the reported year when this update does
// not close it): approved annual budget | planned annual budget | difference.
function PlannedYearHead({ current = false, extension = false, fillHeight = false, top }: { current?: boolean; extension?: boolean; fillHeight?: boolean; top: number }) {
  const sticky = fillHeight && "sticky z-30";
  const style = fillHeight ? { position: "sticky" as const, top } : undefined;
  const bg = current ? CURRENT_YEAR_HEAD : extension ? EXTENSION_HEAD : SUBHEAD_BG;
  return (
    <>
      <th style={style} className={cn("px-2 py-1.5 text-right border-l border-b min-w-[100px]", HEAD_DIVIDER, YEAR_EDGE, SUBHEAD_TEXT, HEAD_COLOR, bg, sticky)}>{labels.expenditure.columns.approvedAnnualBudget}</th>
      <th style={style} className={cn("px-2 py-1.5 text-right border-b min-w-[110px]", HEAD_DIVIDER, SUBHEAD_TEXT, HEAD_COLOR, bg, sticky)}>{labels.expenditure.columns.estimatedAnnualExpenditure}</th>
      <th style={style} className={cn("px-2 py-1.5 text-right border-b min-w-[90px]", HEAD_DIVIDER, SUBHEAD_TEXT, HEAD_COLOR, bg, sticky)}>{labels.expenditure.columns.difference}</th>
    </>
  );
}

// Header sub-cells for one year (approved / expenditure / difference / comment).
// `toDate` marks a year still running — a project update that is not also the
// annual report asks for the spending so far, not a closed annual figure. The
// difference is this year's approved annual budget less this year's spending.
// `top` is the measured height of the row above, so this row pins directly
// under it however tall it turns out to be.
function FragmentYearHead({ current, toDate = false, showDiff = true, fillHeight = false, top }: { current: boolean; toDate?: boolean; showDiff?: boolean; fillHeight?: boolean; top: number }) {
  const sticky = fillHeight && "sticky z-30";
  const style = fillHeight ? { position: "sticky" as const, top } : undefined;
  const bg = current ? CURRENT_YEAR_HEAD : SUBHEAD_BG;
  return (
    <>
      <th style={style} className={cn("px-2 py-1.5 text-right border-l border-b min-w-[100px]", HEAD_DIVIDER, YEAR_EDGE, SUBHEAD_TEXT, HEAD_COLOR, bg, sticky)}>{labels.expenditure.columns.approvedAnnualBudget}</th>
      <th style={style} className={cn("px-2 py-1.5 text-right border-b min-w-[100px]", HEAD_DIVIDER, SUBHEAD_TEXT, HEAD_COLOR, bg, sticky)}>{toDate ? labels.expenditure.columns.annualExpenditureToDate : labels.expenditure.columns.annualExpenditure}{current && <RequiredMark />}</th>
      {showDiff && <th style={style} className={cn("px-2 py-1.5 text-right border-b min-w-[90px]", HEAD_DIVIDER, SUBHEAD_TEXT, HEAD_COLOR, bg, sticky)}>{labels.expenditure.columns.difference}</th>}
    </>
  );
}

// Header sub-cell for a non-current year: only the approved annual budget is
// shown (partners can't enter expenditure/comments for years that aren't their
// current report year). A year the extension adds is tinted and has no approved
// budget to show — the time is proposed, not granted.
function ApprovedOnlyHead({ fillHeight = false, extension = false, top }: { fillHeight?: boolean; extension?: boolean; top: number }) {
  const sticky = fillHeight && "sticky z-30";
  return (
    <th style={fillHeight ? { position: "sticky", top } : undefined} className={cn("px-2 py-1.5 text-right border-l border-b min-w-[100px]", HEAD_DIVIDER, YEAR_EDGE, SUBHEAD_TEXT, extension ? EXTENSION_HEAD : SUBHEAD_BG, sticky)}>{labels.expenditure.columns.approvedAnnualBudget}</th>
  );
}

// Body / footer cell for a non-current year: only the approved annual budget.
function ApprovedOnlyCell({ approved, extension = false }: { approved: number | null; extension?: boolean }) {
  return (
    <td className={cn("px-2 py-2 text-right border-l border-t", YEAR_EDGE, extension && EXTENSION_CELL)}>
      <Num value={approved} kind="approved" blank={extension ? "—" : undefined} />
    </td>
  );
}

// Body cells for one year on a category row.
function YearCells({
  editable, past = false, approved, exp, diff, expInput, onExp,
}: {
  editable: boolean;
  past?: boolean;
  approved: number | null;
  exp: number | null;
  /** Null drops the Difference cell (earlier years on a final report). */
  diff: number | null;
  expInput: string;
  onExp: (v: string) => void;
}) {
  return (
    <>
      <td className={cn("px-2 py-2 text-right border-l border-t", YEAR_EDGE, past && "bg-neutral-50 opacity-60")}>
        <Num value={approved} kind="approved" />
      </td>
      <td className={cn("px-1 py-1 text-right border-t", editable && "bg-crafd-yellow/10", past && "bg-neutral-50 opacity-60")}>
        {editable ? (
          <AmountInput
            value={expInput}
            onChange={onExp}
            className="h-8 text-sm text-right tabular-nums"
          />
        ) : (
          <Num value={exp} />
        )}
      </td>
      {diff !== null && <td className={cn("px-2 py-2 text-right border-t", past && "bg-neutral-50 opacity-60")}><Num value={diff} kind="diff" /></td>}
    </>
  );
}

// Footer (computed) cells for one year. `expInput` makes the expenditure cell
// editable — the indirect support costs row on a project update, where what was
// spent is entered rather than derived from the rate.
function FooterYearCells({
  approved, exp, strong, past = false, showDiff = true, expInput,
}: {
  approved: number;
  // Null where nothing has been entered — the indirect support costs row on an
  // update only holds the years someone has filled in.
  exp: number | null;
  strong?: boolean;
  past?: boolean;
  showDiff?: boolean;
  expInput?: { value: string; onChange: (v: string) => void };
}) {
  return (
    <>
      <td className={cn("px-2 py-2 text-right border-l border-t", YEAR_EDGE, past && "opacity-60")}><Num value={approved} kind="approved" /></td>
      <td className={cn(expInput ? "px-1 py-1 bg-crafd-yellow/10" : "px-2 py-2", "text-right border-t", past && "opacity-60")}>
        {expInput ? (
          <AmountInput
            value={expInput.value}
            onChange={expInput.onChange}
            className="h-8 text-sm text-right tabular-nums"
            aria-label="Indirect support costs spent"
          />
        ) : (
          <Num value={exp} kind={strong ? "strong" : "plain"} />
        )}
      </td>
      {showDiff && <td className={cn("px-2 py-2 text-right border-t", past && "opacity-60")}><Num value={approved - num(exp)} kind="diff" /></td>}
    </>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Admin editor — approved annual budgets per category × year + indirect rate
// ═══════════════════════════════════════════════════════════════════════════

export function ExpenditureAdminEditor({ projectId, isAdmin = true, fillHeight = false, onSaveStateChange, refreshKey }: { projectId: number; isAdmin?: boolean; fillHeight?: boolean; onSaveStateChange?: (s: SaveState) => void; refreshKey?: number }) {
  const [categories, setCategories] = useState<ExpenditureCategory[]>([]);
  const [years, setYears] = useState<number[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({}); // `${catId}-${year}` → string
  const [categoryNotes, setCategoryNotes] = useState<Record<number, string>>({}); // catId → description
  // The indirect support cost rate is project-level admin data, edited here.
  // `rate` is the persisted fraction (0.07); `rateInput` is the editable
  // percentage string shown in the field.
  const [rate, setRate] = useState(0.07);
  const [rateInput, setRateInput] = useState("7");
  const [grantSize, setGrantSize] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  // Mirror saves to the page-level indicator when the parent listens (review
  // feedback: "All changes saved" now also covers the Budgets tab).
  useEffect(() => { onSaveStateChange?.(saveState); }, [saveState, onSaveStateChange]);
  const [error, setError] = useState<string | null>(null);

  const dirtyAmountsRef = useRef<Set<string>>(new Set());
  const dirtyCatNotesRef = useRef<Set<number>>(new Set());
  const amountsRef = useRef<Record<string, string>>({});
  const categoryNotesRef = useRef<Record<number, string>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);
  const flushRef = useRef<() => void>(() => {});

  useEffect(() => { amountsRef.current = amounts; }, [amounts]);
  useEffect(() => { categoryNotesRef.current = categoryNotes; }, [categoryNotes]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catRes, budRes, projRes] = await Promise.all([
        fetch("/api/expenditure-categories"),
        fetch(`/api/expenditure-budgets?projectId=${projectId}`),
        fetch(`/api/projects/${projectId}`),
      ]);
      if (!catRes.ok || !budRes.ok || !projRes.ok) throw new Error(labels.expenditureGrid.loadFailed);
      const cats: ExpenditureCategory[] = await catRes.json();
      const bud: { indirectRate: number; years: number[]; budgets: BudgetRow[]; categoryNotes: { category_id: number; description: string | null }[] } = await budRes.json();
      const proj: { grant_size_usd: number | null } = await projRes.json();
      setCategories(cats);
      setYears(bud.years);
      setRate(bud.indirectRate);
      setRateInput(String(Math.round(bud.indirectRate * 100 * 100) / 100));
      setGrantSize(proj.grant_size_usd);
      const m: Record<string, string> = {};
      for (const b of bud.budgets) {
        const key = `${b.category_id}-${b.year}`;
        if (b.approved_amount != null) m[key] = String(b.approved_amount);
      }
      setAmounts(m);
      const notes: Record<number, string> = {};
      for (const n of bud.categoryNotes ?? []) {
        if (n.description) notes[n.category_id] = n.description;
      }
      setCategoryNotes(notes);
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.expenditure.unknownError);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  // Quiet re-fetch when the parent switches back to the Budgets tab (refreshKey
  // increments). No spinner — existing rows stay visible during the background update.
  useEffect(() => {
    if (!refreshKey) return;
    (async () => {
      try {
        const [catRes, budRes, projRes] = await Promise.all([
          fetch("/api/expenditure-categories"),
          fetch(`/api/expenditure-budgets?projectId=${projectId}`),
          fetch(`/api/projects/${projectId}`),
        ]);
        if (!catRes.ok || !budRes.ok || !projRes.ok) return;
        const cats: ExpenditureCategory[] = await catRes.json();
        const bud: { indirectRate: number; years: number[]; budgets: BudgetRow[]; categoryNotes: { category_id: number; description: string | null }[] } = await budRes.json();
        const proj: { grant_size_usd: number | null } = await projRes.json();
        setCategories(cats);
        setYears(bud.years);
        setRate(bud.indirectRate);
        setRateInput(String(Math.round(bud.indirectRate * 100 * 100) / 100));
        setGrantSize(proj.grant_size_usd);
        const m: Record<string, string> = {};
        for (const b of bud.budgets) {
          const key = `${b.category_id}-${b.year}`;
          if (b.approved_amount != null) m[key] = String(b.approved_amount);
        }
        setAmounts(m);
        const notes: Record<number, string> = {};
        for (const n of bud.categoryNotes ?? []) {
          if (n.description) notes[n.category_id] = n.description;
        }
        setCategoryNotes(notes);
      } catch { /* quiet */ }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const flush = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaveState("saving");
    try {
      const amountKeys = Array.from(dirtyAmountsRef.current);
      dirtyAmountsRef.current.clear();
      const noteCatIds = Array.from(dirtyCatNotesRef.current);
      dirtyCatNotesRef.current.clear();
      for (const key of amountKeys) {
        const [catId, year] = key.split("-").map(Number);
        const res = await fetch("/api/expenditure-budgets", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId,
            categoryId: catId,
            year,
            approved_amount: parseAmount(amountsRef.current[key] ?? ""),
          }),
        });
        if (!res.ok) throw new Error(labels.expenditureGrid.saveBudgetFailed);
      }
      for (const catId of noteCatIds) {
        const note = (categoryNotesRef.current[catId] ?? "").trim();
        const res = await fetch("/api/expenditure-budgets", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId,
            categoryId: catId,
            description: note === "" ? null : note,
          }),
        });
        if (!res.ok) throw new Error(labels.expenditureGrid.saveDescriptionFailed);
      }
      setSaveState("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.common.saveFailed);
      setSaveState("error");
    } finally {
      savingRef.current = false;
      if (dirtyAmountsRef.current.size || dirtyCatNotesRef.current.size) flushRef.current();
    }
  };
  flushRef.current = flush;

  const scheduleFlush = useCallback(() => {
    setSaveState("saving");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => flushRef.current(), 700);
  }, []);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (dirtyAmountsRef.current.size || dirtyCatNotesRef.current.size) flushRef.current();
  }, []);

  function setAmount(catId: number, year: number, raw: string) {
    const v = numericAmount(raw);
    const key = `${catId}-${year}`;
    setAmounts((prev) => ({ ...prev, [key]: v }));
    dirtyAmountsRef.current.add(key);
    scheduleFlush();
  }

  function setCategoryNote(catId: number, v: string) {
    setCategoryNotes((prev) => ({ ...prev, [catId]: v }));
    dirtyCatNotesRef.current.add(catId);
    scheduleFlush();
  }

  // Persist the indirect rate on blur/change. Percentage in the field → stored
  // as a fraction. Empty input falls back to the 7% default.
  async function commitRate() {
    const pct = rateInput.trim() === "" ? 7 : Number(rateInput);
    if (isNaN(pct)) { setRateInput(String(Math.round(rate * 100 * 100) / 100)); return; }
    const fraction = pct / 100;
    if (fraction === rate) return;
    setRate(fraction);
    setSaveState("saving");
    try {
      const res = await fetch("/api/expenditure-budgets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, indirect_cost_rate: fraction }),
      });
      if (!res.ok) throw new Error(labels.expenditureGrid.saveRateFailed);
      setSaveState("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.common.saveFailed);
      setSaveState("error");
    }
  }

  const amt = (catId: number, year: number) => parseAmount(amounts[`${catId}-${year}`] ?? "");
  const catTotal = (catId: number) => years.reduce((a, y) => a + num(amt(catId, y)), 0);
  const yearSub = (year: number) => categories.reduce((a, c) => a + num(amt(c.id, year)), 0);
  const totalSub = categories.reduce((a, c) => a + catTotal(c.id), 0);

  if (loading) return <LoadingState />;

  const totalBudget = Math.round(totalSub * (1 + rate) * 100) / 100;
  return (
    <div className={cn("rounded-xl border bg-card p-6 space-y-4", fillHeight && "flex flex-col flex-1 min-h-0 space-y-0 gap-4")}>
      <div className="flex items-center gap-2">
        <Wallet className="size-4 text-muted-foreground" />
        <h3 className="t-heading-editor">{labels.generalInfo.budget.heading}</h3>
      </div>
      <p className="text-sm text-crafd-grey-600">{labels.generalInfo.budget.description}</p>
      {error && <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>}

      {years.length === 0 ? (
        <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
          {labels.expenditureGrid.noYears}
        </div>
      ) : (
        <>
          <div className={cn("scroll-fade rounded-xl border", fillHeight ? "flex-1 min-h-0 overflow-auto" : "overflow-x-auto")}>
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className={cn("border-b", HEAD_BG)}>
                  <th style={fillHeight ? { boxShadow: HEAD_SHADOW } : undefined} className={cn("text-left px-3 py-2 w-48 min-w-[180px]", HEAD_TEXT, HEAD_BG, HEAD_COLOR, fillHeight && "sticky top-0 z-10")}>{labels.expenditure.budgetCategories}</th>
                  <th style={fillHeight ? { boxShadow: HEAD_SHADOW_L } : undefined} className={cn("px-2 py-2 text-right border-l min-w-[110px]", HEAD_DIVIDER, HEAD_TEXT, HEAD_BG, HEAD_COLOR, fillHeight && "sticky top-0 z-10")}>{labels.expenditure.totalUsd}</th>
                  <th style={fillHeight ? { boxShadow: HEAD_SHADOW_L } : undefined} className={cn("px-2 py-2 text-left border-l min-w-[200px] w-72", HEAD_DIVIDER, HEAD_TEXT, HEAD_BG, HEAD_COLOR, fillHeight && "sticky top-0 z-10")}>{labels.expenditure.description}</th>
                  {years.map((y) => (
                    <th key={y} style={fillHeight ? { boxShadow: HEAD_SHADOW_L } : undefined} className={cn("px-2 py-2 text-right border-l min-w-[110px]", HEAD_DIVIDER, HEAD_TEXT, HEAD_BG, HEAD_COLOR, fillHeight && "sticky top-0 z-10")}>{y}<RequiredMark /></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.id} className="border-t hover:bg-muted/10">
                    <td className={cn("px-3 py-2 border-r w-48 align-top font-semibold text-crafd-grey-800", CATEGORY_BG)}>
                      <span className="inline-flex items-start gap-1">
                        {c.name}
                        <InfoPopover description={(labels.expenditure.categoryDescriptions as Record<string, string | undefined>)[c.name]} triggerTitle={labels.expenditure.categoryDescriptionTitle} descriptionHeading={labels.expenditure.aboutCategory} />
                      </span>
                    </td>
                    {/* Per-category total renders bold in the default (black) colour — review feedback. */}
                    <td className="px-2 py-2 text-right border-l"><Num value={catTotal(c.id)} kind="strong" /></td>
                    <td className="px-2 py-1 border-l w-72">
                      <Textarea
                        value={categoryNotes[c.id] ?? ""}
                        onChange={(e) => setCategoryNote(c.id, e.target.value)}
                        placeholder={labels.expenditure.descriptionPlaceholder}
                        className="text-xs min-h-[60px] resize-y w-full"
                      />
                      <WordCounter value={categoryNotes[c.id]} limitKey="expenditure_budget_category_notes.description" />
                    </td>
                    {years.map((y) => (
                      <td key={y} className="px-1 py-1 border-l">
                        <AmountInput
                          value={amounts[`${c.id}-${y}`] ?? ""}
                          onChange={(v) => setAmount(c.id, y, v)}
                          className="h-8 w-full min-w-0 flex-1 text-sm text-right tabular-nums"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="border-t bg-neutral-100 font-semibold">
                  <td className="px-3 py-2 border-r">{labels.expenditure.rows.subTotal}</td>
                  <td className="px-2 py-2 text-right border-l"><Num value={totalSub} /></td>
                  <td className="border-l" />
                  {years.map((y) => (<td key={y} className="px-2 py-2 text-right border-l"><Num value={yearSub(y)} /></td>))}
                </tr>
                <tr className="border-t bg-muted/30">
                  <td className="px-3 py-2 border-r">
                    <span className="inline-flex items-center gap-1">
                      {labels.expenditure.rows.indirect.replace("{rate}", String(Math.round(rate * 100)))}
                      <InfoPopover description={labels.expenditure.iscDescription} triggerTitle={labels.expenditure.aboutRow} descriptionHeading={labels.expenditureGrid.iscHeading} />
                    </span>
                  </td>
                  <td className="px-2 py-2 text-right border-l"><Num value={totalSub * rate} /></td>
                  <td className="border-l" />
                  {years.map((y) => (<td key={y} className="px-2 py-2 text-right border-l"><Num value={yearSub(y) * rate} /></td>))}
                </tr>
                <tr className="border-t bg-neutral-100 font-semibold">
                  <td className="px-3 py-2 border-r">{labels.expenditure.rows.total}</td>
                  <td className="px-2 py-2 text-right border-l"><Num value={totalBudget} kind="strong" /></td>
                  <td className="border-l" />
                  {years.map((y) => (<td key={y} className="px-2 py-2 text-right border-l"><Num value={yearSub(y) * (1 + rate)} kind="strong" /></td>))}
                </tr>
              </tbody>
            </table>
          </div>

          {/* Below table: compact rate editor (admin-only) + funding summary */}
          {isAdmin && (
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-sm text-muted-foreground shrink-0">{labels.expenditureGrid.rateLabel}</span>
              <Input
                inputMode="decimal"
                value={rateInput}
                onChange={(e) => setRateInput(numericAmount(e.target.value))}
                onBlur={commitRate}
                className="h-8 w-20 text-sm text-right tabular-nums"
              />
              <span className="text-sm text-muted-foreground">%</span>
              {/* When the parent shows the page-level indicator, skip this inline copy. */}
              {!onSaveStateChange && (saveState === "saving" ? (
                <span className="flex items-center gap-1.5 text-muted-foreground text-xs"><Loader2 className="size-3 animate-spin" /> {labels.common.saving}</span>
              ) : saveState === "saved" ? (
                <span className="flex items-center gap-1.5 text-green-600 text-xs"><CheckCircle2 className="size-4" /> {labels.common.saved}</span>
              ) : saveState === "error" ? (
                <span className="text-xs text-destructive">{labels.common.saveFailed}</span>
              ) : null)}
            </div>
          )}
          <FundingSummary kind="budget" requested={grantSize} total={totalBudget} />
        </>
      )}
    </div>
  );
}

