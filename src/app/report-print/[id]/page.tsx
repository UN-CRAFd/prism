"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Loader2, Printer } from "lucide-react";
import { formatDate, shortName, formatUsd } from "@/lib/utils";
import { likelihoodLabel, impactLabel } from "@/lib/risk";
import { statusLabel } from "@/lib/indicators";
import { partnerStatusLabel } from "@/lib/report-status";
import { documentTitle } from "@/lib/project-updates";
import labels from "@/lib/labels";
import { reportVariant } from "@/lib/report-variant";
import { useReportVariant } from "@/lib/use-report-variant";
import { hiddenSectionsFor } from "@/lib/report-sections";
import { resultLabel, quarterRange, quartersAfter, quarterFromDate, groupQuartersByYear } from "@/lib/workplan";

// ─────────────────────────────────────────────────────────────────────────────
// Report / project update print view. Renders the report sections as a styled A4 document.
// PDF output is via the browser's native print (window.print → "Save as PDF").
// ─────────────────────────────────────────────────────────────────────────────

const BRAND = "#f1b434";
const INK = "#1a1a1a";
const MUTED = "#6b7280";
const LINE = "#e5e7eb";
const SOFT = "#f8f8f6";

const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 14mm; }
  /* The app's global css makes html/body scroll containers (overflow-y: scroll), which
     pins the print layout to the first page width and clips wider pages. */
  html, body { background: #ffffff !important; overflow: visible !important; height: auto !important; scrollbar-gutter: auto !important; }
  .report-screen { background: #ffffff !important; padding: 0 !important; min-height: 0 !important; }
  .report-doc { width: 100% !important; margin: 0 !important; padding: 0 !important; }
  .no-print { display: none !important; }
  * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  h1, h2 { break-after: avoid-page; }
  thead { display: table-header-group; }
  tr, [data-trow], .avoid-break { break-inside: avoid; }
  /* Long text flows across pages; headings stay with the first lines after them. */
  .rich-html p, .rich-html li { orphans: 3; widows: 3; }
  .keep-with-next { break-after: avoid-page; }
  /* A Work Plan with many quarter columns gets its own landscape page (named page);
     whatever follows returns to portrait. Same rule as the ProDoc print. */
  @page wp-landscape { size: A4 landscape; margin: 14mm; }
  .wp-landscape { page: wp-landscape; break-before: page; }
  /* Nothing may be wider than the page. */
  .report-doc { max-width: 100% !important; }
}
`;

// ── Data types ────────────────────────────────────────────────────────────────

interface ReportMeta {
  id: number; project_id: number; year: number; report_type: string;
  data_type: string; report_submission_date: string | null;
  status: string; project_title: string;
  project_short_name: string | null; partner_short_name: string | null; partner_long_name: string | null;
  // Project updates only (for documentTitle()).
  update_types?: string[] | null; update_index?: string | null;
}

interface Overview {
  project_title: string; mptfo_project_number: string | null;
  grant_size_usd: number | null;
  participating_organizations: { id: number; name: string }[];
  implementing_partners: { id: number; name: string }[];
  geographic_scope: string | null; project_start_date: string | null;
  project_duration_months: number | null;
  organization_name: string | null; organization_website: string | null;
  report_submission_date: string | null;
}

interface SurveyRow {
  id: number; question: string; assessment: number | null; context: string | null; category: string | null;
}

interface Achievement {
  id: number; achievement: string | null; significance: string | null; links: string | null;
}

interface Partnership {
  id: number; partner_organization: string | null; result: string | null; links: string | null;
}

interface ResultRow {
  id: number; context: string | null; data_driven_decision: string | null;
  resulting_impact: string | null; links: string | null;
}

interface Lesson {
  id: number; category: string | null; lesson_learned: string | null; adjustment_informed: string | null;
}

interface WorkplanActivity {
  id: number; outcome: string | null; objective_num: string | null; objective_text: string | null;
  activity_num: string | null; activity_text: string | null; implementing_agent: string | null;
  planned_quarters: string[]; sort_order: number;
  byUpdate: Record<string, { updated_quarters: string[]; status: string | null; comment: string | null }>;
}

interface WorkplanData {
  range: { start: string | null; end: string | null };
  extension?: { months: number | null; quarters: number };
  updates: { id: number; year: number; type_code: string }[];
  activeUpdateId: number | null;
  activities: WorkplanActivity[];
}

interface IndicatorMatrixRow {
  indicator_id: number; indicator_name: string; indicator_description: string | null;
  category: string | null; is_standard: boolean;
  baseline_value: string | null; baseline_year: number | null;
  target_value: string | null; target_year: number | null;
  linked_results: string[];
  byYear: Record<string, { achieved_value: string | null; status: string | null; comment: string | null }>;
}

interface IndicatorData {
  years: number[]; currentYear: number;
  rows: IndicatorMatrixRow[];
}

interface ExpenditureData {
  indirectRate: number; currentYear: number;
  categories: { id: number; name: string; sort_order: number }[];
  years: number[];
  budgets: { category_id: number; year: number; approved_amount: string | null }[];
  expenditure: { category_id: number; year: number; annual_expenditure: string | null; comment: string | null }[];
}

interface RiskRow {
  id: number; risk_name: string; risk_description: string | null; risk_category: string[];
  updated_likelihood: number | null; updated_impact: number | null;
  updated_mitigation: string | null;
  project_revision: boolean | null; source_risk_id: number | null;
  risk_status: "unchanged" | "changed" | "happened" | null;
}

interface TransferPartnerRow {
  transfer_partner_id: number; organization_name: string; partner_type: string | null;
  byYear: Record<string, { amount_transferred: string | null }>;
}

interface TransferData {
  years: number[]; currentYear: number;
  rows: TransferPartnerRow[];
}

interface ComplementaryContributorRow {
  contributor_id: number; contributor_name: string; funding_type: string | null;
  byYear: Record<string, { contribution_amount: string | null }>;
}

interface ComplementaryData {
  years: number[]; currentYear: number;
  rows: ComplementaryContributorRow[];
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function fetchSection<T>(url: string): Promise<{ data: T | null; error: string | null }> {
  try {
    const r = await fetch(url);
    if (!r.ok) return { data: null, error: `HTTP ${r.status}` };
    return { data: await r.json() as T, error: null };
  } catch {
    return { data: null, error: "Failed to load" };
  }
}


function fmtDate(s: string | null | undefined): string {
  if (!s) return "—";
  return formatDate(s);
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const ASSESSMENT_LABEL: Record<number, string> = {
  0: "N/A – Not applicable this period",
  1: "Not at all",
  2: "To a small extent",
  3: "To a moderate extent",
  4: "To a great extent",
  5: "To a very great extent",
};

// ── Component ─────────────────────────────────────────────────────────────────

export default function ReportPrintPage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const auto = search.get("auto") === "1";

  const [report, setReport] = useState<ReportMeta | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [surveys, setSurveys] = useState<SurveyRow[] | null>(null);
  const [achievements, setAchievements] = useState<Achievement[] | null>(null);
  const [partnerships, setPartnerships] = useState<Partnership[] | null>(null);
  const [results, setResults] = useState<ResultRow[] | null>(null);
  const [lessons, setLessons] = useState<Lesson[] | null>(null);
  const [workplan, setWorkplan] = useState<WorkplanData | null>(null);
  const [indicators, setIndicators] = useState<IndicatorData | null>(null);
  const [expenditure, setExpenditure] = useState<ExpenditureData | null>(null);
  const [risks, setRisks] = useState<RiskRow[] | null>(null);
  const [transfers, setTransfers] = useState<TransferData | null>(null);
  const [complementary, setComplementary] = useState<ComplementaryData | null>(null);
  const [sectionErrors, setSectionErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [orgLogo, setOrgLogo] = useState<string | null>(null);
  const [assetsReady, setAssetsReady] = useState(false);
  const [exporting, setExporting] = useState(false);

  const id = params.id;

  useEffect(() => {
    setLoading(true);
    Promise.all([
      fetchSection<ReportMeta>(`/api/reports/${id}`),
      fetchSection<Overview>(`/api/overview?reportId=${id}`),
      fetchSection<SurveyRow[]>(`/api/surveys?reportId=${id}`),
      fetchSection<Achievement[]>(`/api/achievements?reportId=${id}`),
      fetchSection<Partnership[]>(`/api/partnerships?reportId=${id}`),
      fetchSection<ResultRow[]>(`/api/results?reportId=${id}`),
      fetchSection<Lesson[]>(`/api/lessons-learned?reportId=${id}`),
      fetchSection<WorkplanData>(`/api/workplan?reportId=${id}`),
      fetchSection<IndicatorData>(`/api/indicator-data?reportId=${id}&matrix=1`),
      fetchSection<ExpenditureData>(`/api/expenditure?reportId=${id}`),
      fetchSection<RiskRow[]>(`/api/risk?reportId=${id}`),
      fetchSection<TransferData>(`/api/transfer-data?reportId=${id}&matrix=1`),
      fetchSection<ComplementaryData>(`/api/complementary-data?reportId=${id}&matrix=1`),
    ]).then(([
      reportRes, overviewRes, surveysRes, achievementsRes, partnershipsRes,
      resultsRes, lessonsRes, workplanRes,
      indicatorsRes, expenditureRes, risksRes, transfersRes, complementaryRes,
    ]) => {
      setReport(reportRes.data);
      setOverview(overviewRes.data);
      setSurveys(surveysRes.data);
      setAchievements(achievementsRes.data);
      setPartnerships(partnershipsRes.data);
      setResults(resultsRes.data);
      setLessons(lessonsRes.data);
      setWorkplan(workplanRes.data);
      setIndicators(indicatorsRes.data);
      setExpenditure(expenditureRes.data);
      setRisks(risksRes.data);
      setTransfers(transfersRes.data);
      setComplementary(complementaryRes.data);

      const errs: Record<string, string> = {};
      const check = (key: string, res: { error: string | null }) => { if (res.error) errs[key] = res.error; };
      check("report", reportRes); check("overview", overviewRes); check("surveys", surveysRes);
      check("achievements", achievementsRes); check("partnerships", partnershipsRes);
      check("results", resultsRes); check("lessons", lessonsRes); check("workplan", workplanRes);
      check("indicators", indicatorsRes); check("expenditure", expenditureRes);
      check("risk", risksRes); check("transfers", transfersRes); check("complementary", complementaryRes);
      setSectionErrors(errs);
      setLoading(false);
    });
  }, [id]);

  // Annual report, final report or project update: the PDF uses that type's own
  // wording and dropdown labels, and leaves out sections hidden for it in
  // Admin › Settings (lib/report-variant.ts).
  const variant = report ? reportVariant(report.data_type, report.report_type) : null;
  useReportVariant(variant);
  const hiddenSections = hiddenSectionsFor(variant ?? "annual");

  // Preload org logo.
  useEffect(() => {
    if (!report) return;
    const short = report.partner_short_name?.toLowerCase();
    const load = (src: string) =>
      new Promise<string | null>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(src);
        img.onerror = () => resolve(null);
        img.src = src;
      });
    (async () => {
      let logo: string | null = null;
      if (short) {
        logo = (await load(`/logos/${short}.webp`)) || (await load(`/logos/${short}.png`));
      }
      await load("/images/crafd-symbol-black.svg");
      setOrgLogo(logo);
      setAssetsReady(true);
    })();
  }, [report]);

  // Set document title.
  useEffect(() => {
    if (!report) return;
    const slug = (report.project_short_name || report.project_title)
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const prev = document.title;
    const nameSlug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    document.title =
      report.data_type === "update" ? `${slug}_${nameSlug(documentTitle(report))}`
      : report.report_type === "final" ? `${slug}_final-report`
      : `${slug}_annual-report-${report.year}`;
    return () => { document.title = prev; };
  }, [report]);

  const printPdf = useCallback(async () => {
    setExporting(true);
    try {
      await document.fonts.ready;
      window.print();
    } finally {
      setExporting(false);
    }
  }, []);

  // Auto-open print dialog.
  useEffect(() => {
    if (auto && report && assetsReady) {
      document.fonts.ready.then(() => setTimeout(() => window.print(), 350));
    }
  }, [auto, report, assetsReady]);

  // Auto-close after print in auto mode.
  useEffect(() => {
    if (!auto) return;
    const onAfterPrint = () => window.close();
    window.addEventListener("afterprint", onAfterPrint);
    return () => window.removeEventListener("afterprint", onAfterPrint);
  }, [auto]);

  if (loading || (!report && !sectionErrors["report"])) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "60vh", gap: 8, color: MUTED }}>
        <Loader2 className="size-5 animate-spin" /> Loading report…
      </div>
    );
  }

  if (!report) {
    return <div style={{ padding: 40, color: "#b91c1c", fontFamily: "var(--font-roboto)" }}>
      {sectionErrors["report"] || "Report not found"}
    </div>;
  }

  // Title by document type: Annual Report {year}, Final Report, or a project update's own name.
  const docName =
    report.data_type === "update" ? documentTitle(report)
    : report.report_type === "final" ? "Final Report"
    : `Annual Report ${report.year}`;

  // ── Workplan helpers ─────────────────────────────────────────────────────────

  const wpActivities = workplan?.activities ?? [];
  const activeUpdateId = workplan?.activeUpdateId ?? null;
  const wpRange = workplan?.range ?? { start: null, end: null };
  // An update whose work plan carries the "+ extended time frame" module prints
  // the extended version of the table: the project's quarters plus the ones the
  // extension buys. Everything else prints identically (see workplan-grid.tsx).
  const wpBaseQuarters = quarterRange(wpRange.start, wpRange.end);
  const wpQuarters = [
    ...wpBaseQuarters,
    ...quartersAfter(wpBaseQuarters[wpBaseQuarters.length - 1], workplan?.extension?.quarters ?? 0),
  ];
  const wpYearGroups = groupQuartersByYear(wpQuarters);
  // More than 12 quarter columns → the Work Plan goes on its own landscape page. Quarter
  // columns are a share of the table width (so the grid fits portrait preview and the
  // landscape page) and shrink for very long projects instead of being cut off.
  const wpCount = wpQuarters.length;
  const wpLandscape = wpCount > 12;
  const wpColPct = wpLandscape ? Math.min(2.4, 50 / wpCount) : 3.2;
  const wpCompact = wpLandscape && wpColPct < 1.9;
  const wpStatusPct = wpLandscape ? 7 : 9;
  const wpDescPct = wpLandscape ? 18 : 22;

  // Group activities by outcome → objective
  const outcomeGroups = (() => {
    type ObjGroup = { num: string | null; text: string | null; activities: WorkplanActivity[] };
    const result: { outcome: string; objectives: ObjGroup[] }[] = [];
    const outcomeIdx = new Map<string, number>();
    const objIdx = new Map<string, Map<string, number>>();
    for (const a of wpActivities) {
      const outcomeKey = a.outcome || "—";
      let oi = outcomeIdx.get(outcomeKey);
      if (oi == null) {
        oi = result.length;
        outcomeIdx.set(outcomeKey, oi);
        objIdx.set(outcomeKey, new Map());
        result.push({ outcome: outcomeKey, objectives: [] });
      }
      const objKey = `${a.objective_num ?? ""}|||${a.objective_text ?? ""}`;
      const ojMap = objIdx.get(outcomeKey)!;
      let ji = ojMap.get(objKey);
      if (ji == null) {
        ji = result[oi].objectives.length;
        ojMap.set(objKey, ji);
        result[oi].objectives.push({ num: a.objective_num, text: a.objective_text, activities: [] });
      }
      result[oi].objectives[ji].activities.push(a);
    }
    return result;
  })();

  // ── Indicator helpers ────────────────────────────────────────────────────────

  const indRows = indicators?.rows ?? [];
  const indCurrentYear = indicators?.currentYear;
  const indStandard = indRows.filter((r) => r.is_standard);
  const indCustom = indRows.filter((r) => !r.is_standard);

  // Use workplan activities for resultLabel lookups.
  const wpActivitiesForLabels = wpActivities.map((a) => ({
    outcome: a.outcome,
    objective_num: a.objective_num,
    objective_text: a.objective_text,
  }));

  // ── Expenditure helpers ──────────────────────────────────────────────────────

  const expCats = (expenditure?.categories ?? []).slice().sort((a, b) => a.sort_order - b.sort_order);
  const expCurrentYear = expenditure?.currentYear;
  const expRate = num(expenditure?.indirectRate);
  const budgetAt = (catId: number, year: number) =>
    num(expenditure?.budgets.find((b) => b.category_id === catId && b.year === year)?.approved_amount);
  const expAt = (catId: number, year: number) =>
    num(expenditure?.expenditure.find((e) => e.category_id === catId && e.year === year)?.annual_expenditure);

  // ── Final Report: whole project period ─────────────────────────────
  // A Final Report's Budget, Transfers and Complementary Funding cover the whole project, not
  // one year. Every year's figures belong to exactly one report (one 'report' row per project
  // and year), so summing across years counts each amount once. Annual reports and project
  // updates keep the single-year view.
  const isFinalReport = report.data_type !== "update" && report.report_type === "final";
  const allYears = expenditure?.years ?? [];
  const approvedFor = (catId: number) =>
    isFinalReport ? allYears.reduce((sum, y) => sum + budgetAt(catId, y), 0) : budgetAt(catId, expCurrentYear as number);
  const spentFor = (catId: number) =>
    isFinalReport ? allYears.reduce((sum, y) => sum + expAt(catId, y), 0) : expAt(catId, expCurrentYear as number);
  // "2025–2027": from the project start date and duration; falls back to the years that carry a budget.
  const periodLabel = (() => {
    const sd = overview?.project_start_date;
    const dur = overview?.project_duration_months;
    let a: number | null = null, b: number | null = null;
    if (sd && dur) {
      a = Number(sd.slice(0, 4));
      b = a + Math.floor((Number(sd.slice(5, 7)) - 1 + dur - 1) / 12);
    } else {
      const ys = (expenditure?.budgets ?? []).filter((x) => num(x.approved_amount) > 0).map((x) => x.year);
      if (ys.length) { a = Math.min(...ys); b = Math.max(...ys); }
    }
    return a != null && b != null && Number.isFinite(a) && Number.isFinite(b) ? `${a}–${b}` : null;
  })();
  const periodNote = periodLabel ? `Covers the full project period, ${periodLabel}.` : "Covers the full project period.";

  // ── Transfer helpers ─────────────────────────────────────────────────────────

  // Final Report: a partner row with no amount in any year is blank, so it is left out and an
  // empty section shows the empty-state text instead of a table with a row of dashes.
  const hasAmount = (byYear: Record<string, unknown>, key: string) =>
    Object.values(byYear).some((y) => (y as Record<string, unknown> | undefined)?.[key] != null);
  const transferRows = (transfers?.rows ?? []).filter((r) => !isFinalReport || hasAmount(r.byYear, "amount_transferred"));
  const transferCurrentYear = transfers?.currentYear;
  const complementaryRows = (complementary?.rows ?? []).filter((r) => !isFinalReport || hasAmount(r.byYear, "contribution_amount"));
  const complementaryCurrentYear = complementary?.currentYear;

  return (
    <div className="report-screen" style={{ background: "#525659", minHeight: "100vh", padding: "24px 0", fontFamily: "var(--font-roboto)" }}>
      <style>{PRINT_CSS}</style>

      {/* Floating print button (screen only) */}
      {!auto && (
        <div className="no-print" style={{ position: "fixed", top: 20, right: 24, zIndex: 50 }}>
          <button
            onClick={printPdf}
            disabled={exporting}
            style={{
              display: "flex", alignItems: "center", gap: 8, background: BRAND, color: "#1a1a1a",
              fontWeight: 700, border: "none", borderRadius: 8, padding: "10px 18px", cursor: "pointer",
              fontFamily: "var(--font-roboto)", fontSize: 14, boxShadow: "0 2px 8px rgba(0,0,0,0.3)",
            }}
          >
            {exporting ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
            Save as PDF
          </button>
        </div>
      )}

      {/* A4 document */}
      <div
        className="report-doc"
        style={{
          width: 794, margin: "0 auto", background: "#ffffff", color: INK,
          padding: "12px 56px", boxSizing: "border-box", fontSize: 12.5, lineHeight: 1.55,
        }}
      >
        {/* ── Cover header ── */}
        <div className="avoid-break" style={{ position: "relative", borderTop: `6px solid ${BRAND}`, paddingTop: 22, marginBottom: 28, overflow: "hidden" }}>
          <img
            src="/images/crafd-symbol-black.svg"
            alt=""
            aria-hidden
            style={{ position: "absolute", top: -16, right: -12, width: 150, height: "auto", opacity: 0.05, pointerEvents: "none" }}
          />
          <div style={{ position: "relative", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 20 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11, letterSpacing: 2, textTransform: "uppercase", color: MUTED, fontWeight: 600, marginTop: 4 }}>
                Complex Risk Analytics Fund (CRAF'd) · {docName}
              </div>
              <h1 style={{ fontFamily: "var(--font-roboto)", fontWeight: 700, fontSize: 28, lineHeight: 1.1, margin: "10px 0 8px" }}>
                {report.project_title}
              </h1>
              <div style={{ fontSize: 14, color: MUTED, lineHeight: 1.2, margin: "0 0 6px" }}>
                {report.partner_long_name || shortName(report.partner_short_name)}
                {report.partner_short_name && report.partner_long_name ? ` (${shortName(report.partner_short_name)})` : ""}
              </div>
              <div style={{ fontSize: 12, color: MUTED }}>
                <span style={{ marginRight: 16 }}>
                  <LabelText>Status:</LabelText> {partnerStatusLabel(report.status)}
                </span>
                {report.report_submission_date && (
                  <span><LabelText>Due date:</LabelText> {fmtDate(report.report_submission_date)}</span>
                )}
              </div>
            </div>
            {orgLogo && (
              <img
                src={orgLogo}
                alt={shortName(report.partner_short_name) || "Organization logo"}
                style={{ height: 56, width: "auto", maxWidth: 160, objectFit: "contain", flexShrink: 0 }}
              />
            )}
          </div>
        </div>

        {/* ── Overview ── */}
        <Section title={labels.sections.overview} error={sectionErrors["overview"]} hide={hiddenSections.includes("overview")}>
          {overview && (
            <>
              <div style={{ marginBottom: 10 }}>
                <MetaGrid items={[
                  [labels.overviewFields.mptfoProjectNumber, overview.mptfo_project_number || "—"],
                  [labels.overviewFields.grantSizeUsd, formatUsd(overview.grant_size_usd)],
                  [labels.overviewFields.geographicScope, overview.geographic_scope || "—"],
                  [labels.overviewFields.startDate, fmtDate(overview.project_start_date)],
                  [labels.overviewFields.durationMonths, overview.project_duration_months ? String(overview.project_duration_months) : "—"],
                  [labels.overviewFields.reportSubmissionDate, fmtDate(overview.report_submission_date)],
                ]} />
              </div>
              {Array.isArray(overview.participating_organizations) && overview.participating_organizations.length > 0 && (
                <div style={{ fontSize: 12, marginTop: 6 }}>
                  <LabelText>{labels.overviewFields.participatingOrganizations}: </LabelText>
                  {overview.participating_organizations.map((o) => o.name).join(", ")}
                </div>
              )}
              {Array.isArray(overview.implementing_partners) && overview.implementing_partners.length > 0 && (
                <div style={{ fontSize: 12, marginTop: 4 }}>
                  <LabelText>{labels.overviewFields.implementingPartners}: </LabelText>
                  {overview.implementing_partners.map((o) => o.name).join(", ")}
                </div>
              )}
            </>
          )}
        </Section>

        {/* ── Surveys ── */}
        <Section title={labels.sections.surveys} error={sectionErrors["surveys"]} hide={hiddenSections.includes("surveys")}>
          {(() => {
            const rows = (surveys ?? []).filter((x) => x.assessment != null || (x.context ?? "").trim());
            if (!surveys) return null;
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="38%">Question</Th>
                    <Th align="center" width="17%">Rating</Th>
                    <Th align="left" width="45%">Context</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id}>
                      <Td>{x.question || "—"}</Td>
                      <Td align="center">
                        {x.assessment != null ? (
                          <span>
                            <strong>{x.assessment === 0 ? "N/A" : x.assessment}</strong>
                            <span style={{ display: "block", fontSize: 9.5, color: MUTED }}>
                              {x.assessment === 0 ? "Not applicable this period" : (ASSESSMENT_LABEL[x.assessment] ?? "")}
                            </span>
                          </span>
                        ) : "—"}
                      </Td>
                      <Td>{x.context || "—"}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty />;
          })()}
        </Section>

        {/* ── Results ── */}
        <Section title={labels.sections.results} error={sectionErrors["results"]} hide={hiddenSections.includes("results")}>
          {(() => {
            if (!results) return null;
            const rows = results.filter((r) => hasText(r.context, r.data_driven_decision, r.resulting_impact, r.links));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="24%">Context</Th>
                    <Th align="left" width="26%">Data-driven decision</Th>
                    <Th align="left" width="26%">Resulting impact</Th>
                    <Th align="left" width="24%">{labels.common.columns.links}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <Td>{r.context || "—"}</Td>
                      <Td>{r.data_driven_decision || "—"}</Td>
                      <Td>{r.resulting_impact || "—"}</Td>
                      <Td><LinksCell value={r.links} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty />;
          })()}
        </Section>

        {/* ── Key Achievements ── */}
        <Section title={labels.sections.keyAchievements} error={sectionErrors["achievements"]} hide={hiddenSections.includes("achievements")}>
          {(() => {
            if (!achievements) return null;
            const rows = achievements.filter((x) => hasText(x.achievement, x.significance, x.links));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="34%">Achievement</Th>
                    <Th align="left" width="34%">Significance</Th>
                    <Th align="left" width="32%">{labels.common.columns.links}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id}>
                      <Td>{x.achievement || "—"}</Td>
                      <Td>{x.significance || "—"}</Td>
                      <Td><LinksCell value={x.links} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty />;
          })()}
        </Section>

        {/* ── Partnerships ── */}
        <Section title={labels.sections.partnerships} error={sectionErrors["partnerships"]} hide={hiddenSections.includes("partnerships")}>
          {(() => {
            if (!partnerships) return null;
            const rows = partnerships.filter((x) => hasText(x.partner_organization, x.result, x.links));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="24%">Partner organisation</Th>
                    <Th align="left" width="46%">Result</Th>
                    <Th align="left" width="30%">{labels.common.columns.links}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id}>
                      <Td>{x.partner_organization || "—"}</Td>
                      <Td>{x.result || "—"}</Td>
                      <Td><LinksCell value={x.links} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty />;
          })()}
        </Section>

        {/* ── Lessons Learned ── */}
        <Section title={labels.sections.lessons} error={sectionErrors["lessons"]} hide={hiddenSections.includes("lessons")}>
          {(() => {
            if (!lessons) return null;
            const rows = lessons.filter((x) => hasText(x.category, x.lesson_learned, x.adjustment_informed));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="20%">Category</Th>
                    <Th align="left" width="40%">Lesson learned</Th>
                    <Th align="left" width="40%">Adjustment informed</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id}>
                      <Td>{x.category || "—"}</Td>
                      <Td>{x.lesson_learned || "—"}</Td>
                      <Td>{x.adjustment_informed || "—"}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty />;
          })()}
        </Section>

        {/* ── Workplan ── */}
        <div className={wpLandscape ? "wp-landscape" : undefined}>
        <Section title={labels.sections.workplan} error={sectionErrors["workplan"]} hide={hiddenSections.includes("workplan")}>
          {wpActivities.length > 0 ? (
            wpQuarters.length > 0 ? (
              <table style={{ ...TABLE_STYLE, fontSize: wpCompact ? 9.5 : 10.5 }}>
                <colgroup>
                  <col />
                  {wpQuarters.map((q) => <col key={q} style={{ width: `${wpColPct}%` }} />)}
                  <col style={{ width: `${wpStatusPct}%` }} />
                  <col style={{ width: `${wpDescPct}%` }} />
                </colgroup>
                <thead>
                  <tr>
                    <th rowSpan={2} style={{ ...TH_STYLE, textAlign: "left" }}>Activity</th>
                    {wpYearGroups.map((g) => (
                      <th key={g.year} colSpan={g.quarters.length} style={{
                        ...TH_STYLE, textAlign: "center", padding: "6px 2px", borderLeft: `1px solid ${LINE}`,
                      }}>
                        {g.year}
                      </th>
                    ))}
                    <th rowSpan={2} style={{ ...TH_STYLE, textAlign: "center", padding: "6px 4px", borderLeft: `1px solid ${LINE}` }}>Status</th>
                    <th rowSpan={2} style={{ ...TH_STYLE, textAlign: "left", borderLeft: `1px solid ${LINE}` }}>Description</th>
                  </tr>
                  <tr>
                    {wpYearGroups.flatMap((g) =>
                      g.quarters.map((q, qi) => (
                        <th key={q.key} style={{
                          ...TH_STYLE, textAlign: "center", color: MUTED, fontWeight: 600, textTransform: "none", letterSpacing: 0,
                          fontSize: wpCompact ? 7.5 : 9, padding: "3px 0",
                          borderLeft: qi === 0 ? `1px solid ${LINE}` : undefined,
                        }}>
                          {q.q}
                        </th>
                      ))
                    )}
                  </tr>
                </thead>
                <tbody>
                  {outcomeGroups.map(({ outcome, objectives }, outcomeIdx) => (
                    <Fragment key={outcome}>
                      <tr>
                        <td colSpan={3 + wpQuarters.length} style={{
                          fontWeight: 700, fontSize: 11, color: "#374151", background: SOFT,
                          padding: "6px 8px", borderBottom: `1px solid ${LINE}`, borderTop: `1px solid ${LINE}`,
                          whiteSpace: "normal", overflowWrap: "anywhere",
                        }}>
                          {outcomeIdx + 1}. Outcome: {outcome}
                        </td>
                      </tr>
                      {objectives.map((obj, oi) => (
                        <Fragment key={oi}>
                          {(obj.num || obj.text) && (
                            <tr>
                              <td colSpan={3 + wpQuarters.length} style={{
                                fontWeight: 600, fontSize: 10.5, color: "#374151", background: "#f0f0ee",
                                padding: "6px 8px 6px 20px", borderBottom: `1px solid ${LINE}`,
                                whiteSpace: "normal", overflowWrap: "anywhere",
                              }}>
                                {obj.num ? `${obj.num}. Output: ` : ""}{obj.text || ""}
                              </td>
                            </tr>
                          )}
                          {obj.activities.map((a, ai) => {
                            const planned = new Set(a.planned_quarters ?? []);
                            const upd = activeUpdateId != null ? a.byUpdate[String(activeUpdateId)] : null;
                            return (
                              <tr key={ai}>
                                <td style={{ ...TD_STYLE, paddingLeft: 32 }}>
                                  <div style={{ fontWeight: 600 }}>
                                    {a.activity_num ? `${a.activity_num} ` : ""}{a.activity_text || "—"}
                                  </div>
                                  {a.implementing_agent && (
                                    <div style={{ fontSize: 9.5, marginTop: 1 }}>
                                      <LabelText>Project partner: </LabelText>
                                      {a.implementing_agent.replace(/ \| /g, ", ")}
                                    </div>
                                  )}
                                </td>
                                {wpQuarters.map((qk) => (
                                  <td key={qk} style={{ ...TD_STYLE, textAlign: "center", padding: "7px 0 6px" }}>
                                    <QBox on={planned.has(qk)} size={wpCompact ? 9 : 11} />
                                  </td>
                                ))}
                                <td style={{ ...TD_STYLE, textAlign: "center", padding: "6px 4px", borderLeft: `1px solid ${LINE}`, fontSize: 10 }}>
                                  {upd?.status || "—"}
                                </td>
                                <td style={{ ...TD_STYLE, borderLeft: `1px solid ${LINE}`, fontSize: 10, color: "#374151" }}>
                                  {upd?.comment || "—"}
                                </td>
                              </tr>
                            );
                          })}
                        </Fragment>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            ) : (
              // No quarter range — activity list fallback
              outcomeGroups.map(({ outcome, objectives }, outcomeIdx) => (
                <div key={outcome} style={{ marginBottom: 12, overflowWrap: "anywhere" }}>
                  <SubHeading style={{ fontSize: 12.5, marginBottom: 5, color: "#374151" }}>{outcomeIdx + 1}. Outcome: {outcome}</SubHeading>
                  {objectives.map((obj, oi) => (
                    <div key={oi} style={{ marginBottom: 6 }}>
                      {(obj.num || obj.text) && (
                        <div style={{ fontWeight: 600, fontSize: 11.5, color: "#374151", padding: "3px 0 3px 12px" }}>
                          {obj.num ? `${obj.num}. Output: ` : ""}{obj.text || ""}
                        </div>
                      )}
                      {obj.activities.map((a, ai) => {
                        const upd = activeUpdateId != null ? a.byUpdate[String(activeUpdateId)] : null;
                        return (
                          <div key={ai} style={{ paddingLeft: 24, marginBottom: 4 }}>
                            <div style={{ fontWeight: 600 }}>
                              {a.activity_num ? `${a.activity_num} ` : ""}{a.activity_text || "—"}
                            </div>
                            {a.implementing_agent && (
                              <div style={{ fontSize: 10.5 }}>
                                <LabelText>Project partner: </LabelText>
                                {a.implementing_agent.replace(/ \| /g, ", ")}
                              </div>
                            )}
                            {upd && (upd.status || upd.comment) && (
                              <div style={{ fontSize: 10.5, color: MUTED, marginTop: 2 }}>
                                {upd.status || ""}
                                {upd.status && upd.comment ? " · " : ""}
                                {upd.comment || ""}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ))
            )
          ) : (
            workplan && <Empty />
          )}
        </Section>
        </div>

        {/* ── Indicators ── */}
        <Section title={labels.sections.indicators} error={sectionErrors["indicators"]} hide={hiddenSections.includes("indicators")}>
          {indicators ? (
            <>
              {indStandard.length > 0 && (
                <IndicatorTable
                  rows={indStandard}
                  currentYear={indCurrentYear}
                  activities={wpActivitiesForLabels}
                  title={indCustom.length > 0 ? "Standard indicators" : undefined}
                />
              )}
              {indCustom.length > 0 && (
                <IndicatorTable
                  rows={indCustom}
                  currentYear={indCurrentYear}
                  activities={wpActivitiesForLabels}
                  title="Custom project indicators"
                  style={{ marginTop: 16 }}
                />
              )}
              {indRows.length === 0 && <Empty />}
            </>
          ) : null}
        </Section>

        {/* ── Expenditure ── */}
        <Section title={labels.sections.expenditure} error={sectionErrors["expenditure"]} hide={hiddenSections.includes("expenditure")}>
          {expenditure && expCats.length > 0 && expCurrentYear != null ? (() => {
            const totalBudget = expCats.reduce((sum, c) => sum + approvedFor(c.id), 0);
            const totalSpent = expCats.reduce((sum, c) => sum + spentFor(c.id), 0);
            const catRow = (cat: { id: number; name: string }) => {
              const budget = approvedFor(cat.id);
              const spent = spentFor(cat.id);
              return <BudgetRow key={cat.id} kind="category" label={cat.name} budget={budget} spent={spent} />;
            };
            return (
              <>
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="34%">Budget category</Th>
                    <Th align="right" width="22%">{isFinalReport ? "Approved budget (USD)" : `Approved budget ${expCurrentYear} (USD)`}</Th>
                    <Th align="right" width="22%">{isFinalReport ? "Total expenditure (USD)" : "Annual expenditure (USD)"}</Th>
                    <Th align="right" width="22%">Difference (USD)</Th>
                  </tr>
                </thead>
                <tbody>
                  {expCats.slice(0, -1).map(catRow)}
                </tbody>
                {/* The last category and the summary rows stay together, so Total is never alone. */}
                <tbody className="avoid-break">
                  {expCats.slice(-1).map(catRow)}
                  <BudgetRow kind="subtotal" label="Sub-total" budget={totalBudget} spent={totalSpent} />
                  {expRate > 0 && (
                    <BudgetRow kind="category" label={`Indirect support costs (${Math.round(expRate * 100)}%)`}
                      budget={totalBudget * expRate} spent={totalSpent * expRate} />
                  )}
                  <BudgetRow kind="total" label="Total" budget={totalBudget * (1 + expRate)} spent={totalSpent * (1 + expRate)} />
                </tbody>
              </table>
              {isFinalReport && <PeriodNote>{periodNote}</PeriodNote>}
              </>
            );
          })() : (
            expenditure && <Empty />
          )}

          {/* ── Transfers to Implementing Partners (part of Budget) ── */}
          <SubSection title={labels.sections.transfers} error={sectionErrors["transfers"]}>
            {transferRows.length > 0 && transferCurrentYear != null ? (
              <>
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="52%">Organisation</Th>
                    <Th align="left" width="22%">Type</Th>
                    <Th align="right" width="26%">{isFinalReport ? "Total amount transferred (USD)" : `Amount transferred ${transferCurrentYear} (USD)`}</Th>
                  </tr>
                </thead>
                <tbody>
                  {transferRows.map((r) => {
                    const amounts = isFinalReport
                      ? Object.values(r.byYear).map((y) => y.amount_transferred)
                      : [r.byYear[String(transferCurrentYear)]?.amount_transferred];
                    const amount = amounts.some((v) => v != null) ? amounts.reduce((sum, v) => sum + num(v), 0) : null;
                    return (
                      <tr key={r.transfer_partner_id}>
                        <Td>{r.organization_name}</Td>
                        <Td>{r.partner_type || "—"}</Td>
                        <Td align="right">{formatUsd(amount)}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {isFinalReport && <PeriodNote>{periodNote}</PeriodNote>}
              </>
            ) : (
              transfers && <Empty text={labels.transfers.empty} />
            )}
          </SubSection>
        </Section>

        {/* ── Risk ── */}
        <Section title={labels.sections.risk} error={sectionErrors["risk"]} hide={hiddenSections.includes("risk")}>
          {risks && risks.length > 0 ? (
            <table style={TABLE_STYLE}>
              <thead>
                <tr>
                  <Th align="right" width="5%">#</Th>
                  <Th align="left" width="26%">Risk</Th>
                  <Th align="left" width="13%">Updated likelihood</Th>
                  <Th align="left" width="13%">Updated impact</Th>
                  <Th align="left" width="30%">Updated mitigation</Th>
                  <Th align="left" width="13%">{labels.risk.columns.statusShort}</Th>
                </tr>
              </thead>
              <tbody>
                {risks.map((r, idx) => (
                  <tr key={r.id}>
                    <td style={{ ...TD_STYLE, textAlign: "right", color: MUTED, whiteSpace: "nowrap" }}>{idx + 1}</td>
                    <Td>
                      <div style={{ fontWeight: 600 }}>{r.risk_name}</div>
                      {r.risk_description && (
                        <div style={{ color: MUTED, marginTop: 2 }}>{r.risk_description}</div>
                      )}
                      {r.risk_category?.length > 0 && (
                        <div style={{ fontSize: 9.5, color: MUTED, marginTop: 2 }}>
                          {r.risk_category.join(", ")}
                        </div>
                      )}
                      {r.source_risk_id == null && (
                        <div style={{ fontSize: 9.5, color: BRAND, fontWeight: 700, marginTop: 2 }}>
                          New · {report.year}
                        </div>
                      )}
                    </Td>
                    <Td>{likelihoodLabel(r.updated_likelihood) || "—"}</Td>
                    <Td>{impactLabel(r.updated_impact) || "—"}</Td>
                    <Td>{r.updated_mitigation || "—"}</Td>
                    <Td>{r.source_risk_id == null || !r.risk_status ? "—" : labels.risk.status[r.risk_status]}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            risks && <Empty />
          )}
        </Section>

        {/* ── Complementary Funding ── */}
        <Section title={labels.sections.complementary} error={sectionErrors["complementary"]} hide={hiddenSections.includes("complementary")}>
          {complementaryRows.length > 0 && complementaryCurrentYear != null ? (
            <>
            <table style={TABLE_STYLE}>
              <thead>
                <tr>
                  <Th align="left" width="52%">Organisation</Th>
                  <Th align="left" width="22%">Type</Th>
                  <Th align="right" width="26%">{isFinalReport ? "Total contribution (USD)" : `Amount ${complementaryCurrentYear} (USD)`}</Th>
                </tr>
              </thead>
              <tbody>
                {complementaryRows.map((r) => {
                  const amounts = isFinalReport
                    ? Object.values(r.byYear).map((y) => y.contribution_amount)
                    : [r.byYear[String(complementaryCurrentYear)]?.contribution_amount];
                  const amount = amounts.some((v) => v != null) ? amounts.reduce((sum, v) => sum + num(v), 0) : null;
                  return (
                    <tr key={r.contributor_id}>
                      <Td>{r.contributor_name}</Td>
                      <Td>{r.funding_type || "—"}</Td>
                      <Td align="right">{formatUsd(amount)}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {isFinalReport && <PeriodNote>{periodNote}</PeriodNote>}
            </>
          ) : (
            complementary && <Empty text={labels.complementary.empty} />
          )}
        </Section>

        <div style={{ marginTop: 40, paddingTop: 12, borderTop: `1px solid ${LINE}`, fontSize: 10, color: MUTED, textAlign: "center" }}>
          CRAF'd · {docName} · {report.project_title}
        </div>
      </div>
    </div>
  );
}

// ── Presentational helpers ────────────────────────────────────────────────────

function Section({
  title, children, error, hide,
}: {
  title: string; children: React.ReactNode; error?: string;
  /** Hidden for this report type in Admin › Settings. */
  hide?: boolean;
}) {
  if (hide) return null;
  return (
    <div style={{ marginTop: 26 }}>
      <h2
        data-block
        style={{
          fontFamily: "var(--font-roboto)", fontWeight: 700, fontSize: 17, margin: "0 0 10px",
          paddingBottom: 6, borderBottom: `2px solid ${BRAND}`,
        }}
      >
        {title}
      </h2>
      {error ? (
        <div style={{ fontSize: 11, color: "#b91c1c", padding: "6px 0" }}>Failed to load: {error}</div>
      ) : (
        children
      )}
    </div>
  );
}

// A titled block inside a Section (e.g. Transfers within Budget).
function SubSection({
  title, children, error,
}: {
  title: string; children: React.ReactNode; error?: string;
}) {
  return (
    <div style={{ marginTop: 18 }}>
      <SubHeading style={{ margin: "0 0 8px" }}>{title}</SubHeading>
      {error ? (
        <div style={{ fontSize: 11, color: "#b91c1c", padding: "6px 0" }}>Failed to load: {error}</div>
      ) : (
        children
      )}
    </div>
  );
}

// One label style for every field label (meta grid, partner lists): dark and semibold, with
// the value in normal weight. SubHeading is the one style for titled blocks inside a section.
const LABEL_COLOR = "#374151";
function LabelText({ children }: { children: React.ReactNode }) {
  return <span style={{ color: LABEL_COLOR, fontWeight: 600 }}>{children}</span>;
}

function SubHeading({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div className="keep-with-next" style={{ fontWeight: 700, fontSize: 13, color: INK, margin: "0 0 6px", ...style }}>
      {children}
    </div>
  );
}

// Small muted note under a table (e.g. which period a Final Report's figures cover).
function PeriodNote({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 10, color: MUTED, marginTop: 6 }}>{children}</div>;
}

// One short muted line for a section with nothing in it.
function Empty({ text = "Nothing reported." }: { text?: string }) {
  return <div style={{ fontSize: 11, color: MUTED, padding: "6px 0" }}>{text}</div>;
}

function QBox({ on, size = 11 }: { on: boolean; size?: number }) {
  return (
    <div style={{
      width: size, height: size, margin: "0 auto", borderRadius: 2,
      border: `1px solid ${on ? BRAND : "#c9c9c9"}`, background: on ? BRAND : "#ffffff",
    }} />
  );
}

function MetaGrid({ items }: { items: [string, string][] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 1, background: LINE, border: `1px solid ${LINE}` }}>
      {items.map(([label, value]) => (
        <div key={label} style={{ background: SOFT, padding: "8px 10px", minWidth: 0 }}>
          <div style={{ fontSize: 11, color: LABEL_COLOR, fontWeight: 600 }}>{label}</div>
          <div style={{ fontSize: 12.5, marginTop: 2, fontWeight: 400, minWidth: 0, overflowWrap: "anywhere" }}>{value}</div>
        </div>
      ))}
    </div>
  );
}

// One header style and one cell style for every table (same as the ProDoc print): top-aligned,
// same padding. Headers wrap only between words; body cells let a really long unbroken string
// (URL, pasted text) wrap inside the cell, so nothing is ever wider than the page.
const TH_STYLE: React.CSSProperties = {
  background: "#f3f4f6", color: "#374151", fontWeight: 700, fontSize: 10, textTransform: "uppercase",
  letterSpacing: 0.25, padding: "6px 8px", borderBottom: `1px solid ${LINE}`, verticalAlign: "top",
  overflowWrap: "normal", wordBreak: "normal", hyphens: "none",
};
const TD_STYLE: React.CSSProperties = {
  padding: "6px 8px", borderBottom: `1px solid ${LINE}`, verticalAlign: "top", overflowWrap: "anywhere",
};
const TABLE_STYLE: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: 11, tableLayout: "fixed" };
// Total rows: bold, darker grey than a sub-total, stronger top rule.
const TOTAL_ROW_STYLE: React.CSSProperties = { background: "#e5e7eb", fontWeight: 700 };
const TOTAL_CELL_STYLE: React.CSSProperties = { ...TD_STYLE, borderTop: "2px solid #374151" };

function Th({
  children, align = "left", width,
}: {
  children: React.ReactNode; align?: "left" | "center" | "right"; width?: string;
}) {
  return <th style={{ ...TH_STYLE, textAlign: align, width }}>{children}</th>;
}

function Td({
  children, align = "left", style: extraStyle,
}: {
  children: React.ReactNode; align?: "left" | "center" | "right"; style?: React.CSSProperties;
}) {
  return <td style={{ ...TD_STYLE, textAlign: align, ...extraStyle }}>{children}</td>;
}

// Budget rows (approved / expenditure / difference). "subtotal": bold on grey; "category": normal
// row; "total": bold on darker grey with a 2px top border.
function BudgetRow({
  kind, label, budget, spent,
}: {
  kind: "category" | "subtotal" | "total"; label: string; budget: number; spent: number;
}) {
  const diff = budget - spent;
  const rowStyle: React.CSSProperties =
    kind === "total" ? TOTAL_ROW_STYLE : kind === "subtotal" ? { background: "#f3f4f6", fontWeight: 700 } : {};
  const cs = kind === "total" ? TOTAL_CELL_STYLE : TD_STYLE;
  return (
    <tr style={rowStyle}>
      <td style={cs}>{label}</td>
      <td style={{ ...cs, textAlign: "right" }}>{formatUsd(budget)}</td>
      <td style={{ ...cs, textAlign: "right" }}>{formatUsd(spent)}</td>
      <td style={{ ...cs, textAlign: "right", color: diff < 0 ? "#b91c1c" : undefined }}>{formatUsd(diff)}</td>
    </tr>
  );
}

// A row counts only if something was entered (blank seeded rows are left out).
function hasText(...vals: (string | null | undefined)[]): boolean {
  return vals.some((v) => (v ?? "").trim() !== "");
}

// Stored link → absolute http(s) URL, or null (other schemes are never made clickable).
function linkUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) || /^(javascript|data|vbscript|mailto|file):/i.test(v)) return null;
  return `https://${v.replace(/^\/+/, "")}`;
}

// "Links / materials": the stored value is a comma-separated list; each link on its own
// line, long URLs wrap inside the cell, clickable in the PDF.
function LinksCell({ value }: { value: string | null | undefined }) {
  const links = (value ?? "").split(",").map((l) => l.trim()).filter(Boolean);
  if (links.length === 0) return <>—</>;
  return (
    <>
      {links.map((l, i) => {
        const url = linkUrl(l);
        return (
          <div key={i} style={{ marginBottom: 2, overflowWrap: "anywhere", wordBreak: "break-all", fontSize: 10 }}>
            {url
              ? <a href={url} target="_blank" rel="noopener noreferrer" style={{ color: "#3E3E3E", textDecoration: "underline" }}>{l}</a>
              : l}
          </div>
        );
      })}
    </>
  );
}

function IndicatorTable({
  rows, currentYear, activities, title, style: extraStyle,
}: {
  rows: IndicatorMatrixRow[];
  currentYear: number | undefined;
  activities: { outcome?: string | null; objective_num?: string | null; objective_text?: string | null }[];
  title?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div style={extraStyle}>
      {title && <SubHeading>{title}</SubHeading>}
      <table style={TABLE_STYLE}>
        <thead>
          <tr>
            <Th align="left" width="22%">Indicator</Th>
            <Th align="left" width="8%">Baseline</Th>
            <Th align="left" width="8%">Baseline year</Th>
            <Th align="left" width="8%">Target</Th>
            <Th align="left" width="8%">Target year</Th>
            <Th align="left" width="9%">Achieved</Th>
            <Th align="left" width="9%">Status</Th>
            <Th align="left" width="28%">Description / linked outcome</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const yearData = currentYear != null ? r.byYear[String(currentYear)] : undefined;
            const linkedLabels = r.linked_results.map((k) => resultLabel(k, activities)).filter(Boolean);
            return (
              <tr key={r.indicator_id} data-trow>
                <Td>
                  <div style={{ fontWeight: 600 }}>{r.indicator_name}</div>
                </Td>
                {/* Value and year in separate columns, empty left blank: copies into Excel as clean numbers. */}
                <Td>{r.baseline_value ?? ""}</Td>
                <Td>{r.baseline_year ?? ""}</Td>
                <Td>{r.target_value ?? ""}</Td>
                <Td>{r.target_year ?? ""}</Td>
                <Td>{yearData?.achieved_value || "—"}</Td>
                <Td>{yearData?.status ? statusLabel(yearData.status) : "—"}</Td>
                <Td>
                  {yearData?.comment && (
                    <div style={{ marginBottom: linkedLabels.length > 0 ? 4 : 0 }}>{yearData.comment}</div>
                  )}
                  {linkedLabels.map((l, i) => (
                    <div key={i} style={{ fontSize: 9.5, color: MUTED, marginBottom: 1 }}>{l}</div>
                  ))}
                  {!yearData?.comment && linkedLabels.length === 0 && "—"}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
