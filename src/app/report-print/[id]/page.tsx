"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Loader2, Printer } from "lucide-react";
import { formatDate, shortName, formatUsd } from "@/lib/utils";
import { likelihoodLabel, impactLabel, mitigationRequired } from "@/lib/risk";
import { ownerValueOf, type RiskOwnerOption } from "@/components/risk-owner";
import { statusLabel } from "@/lib/indicators";
import { documentTitle } from "@/lib/project-updates";
import labels from "@/lib/labels";
import { quarterRange, quartersAfter, quarterFromDate, groupQuartersByYear, workplanExplanationToShow } from "@/lib/workplan";
import { reportVariant } from "@/lib/report-variant";
import { useReportVariant } from "@/lib/use-report-variant";
import { hiddenSectionsFor } from "@/lib/report-sections";
import { formatIndicatorNumber } from "@/lib/numeric-input";
import { budgetShownToPartner } from "@/lib/budget-visibility";

// ─────────────────────────────────────────────────────────────────────────────
// Report / project update print view. Renders the report sections as a styled A4 document.
// PDF output is via the browser's native print (window.print → "Save as PDF").
// ─────────────────────────────────────────────────────────────────────────────

const BRAND = "#f1b434";
const INK = "#1a1a1a";
const MUTED = "#6b7280";
const LINE = "#e5e7eb";
const SOFT = "#f8f8f6";

const BODY_LINE_HEIGHT = 1.4;

// A text as a quoted CSS string (for the @page margin boxes' `content`).
const cssString = (s: string) =>
  `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
// "Page {page} of {pages}" → CSS content tokens: "Page " counter(page) " of " counter(pages).
const cssPageContent = (template: string) =>
  template
    .split(/(\{page\}|\{pages\})/)
    .filter((part) => part !== "")
    .map((part) => (part === "{page}" ? "counter(page)" : part === "{pages}" ? "counter(pages)" : cssString(part)))
    .join(" ");

// Print rules: strip the on-screen chrome, let the document fill the page, and control where
// page breaks fall. The @page margin boxes replace the browser's own header/footer: no header,
// and a footer with "CRAF'd · {docName}" on the left and "Page X of Y" on the right (none on the
// cover). docName differs per document, so the CSS is built per render. Same approach as the ProDoc print.
// The footer texts come from labels.printCommon (footer, pageOf).
function makePrintCss(docName: string): string {
  const footerText = labels.printCommon.footer.replace("{docName}", docName);
  const footer = `
    @top-left { content: ""; }
    @top-center { content: ""; }
    @top-right { content: ""; }
    @bottom-left { content: ${cssString(footerText)}; font-family: Roboto, sans-serif; font-size: 8.5pt; color: #6b7280; }
    @bottom-center { content: ""; }
    @bottom-right { content: ${cssPageContent(labels.printCommon.pageOf)}; font-family: Roboto, sans-serif; font-size: 8.5pt; color: #6b7280; }`;
  return `
@media print {
  @page {
    size: A4; margin: 14mm 14mm 16mm 14mm;${footer}
  }
  @page :first {
    @top-left { content: ""; }
    @top-center { content: ""; }
    @top-right { content: ""; }
    @bottom-left { content: ""; }
    @bottom-center { content: ""; }
    @bottom-right { content: ""; }
  }
  .cover-page { break-after: page; margin-bottom: 0 !important; }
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
  /* Work Plan activity rows can be long (Description): they may split across pages, while
     the Outcome / Output header rows stay with the row that follows. */
  .wp-row { break-inside: auto; }
  .wp-head-row { break-after: avoid-page; }
  /* Long text flows across pages; headings stay with the first lines after them. */
  .rich-html p, .rich-html li { orphans: 3; widows: 3; }
  .keep-with-next { break-after: avoid-page; }
  /* The Work Plan always gets its own landscape page (named page); whatever follows
     returns to portrait. Same rule as the ProDoc print. */
  @page wp-landscape {
    size: A4 landscape; margin: 14mm 14mm 16mm 14mm;${footer}
  }
  .wp-landscape { page: wp-landscape; break-before: page; }
  /* Every top-level section starts a new page. After the cover (break-after) and inside a
     landscape wrapper (break-before) the breaks must not stack into a blank page. */
  .print-section { break-before: page; }
  .wp-landscape .print-section { break-before: auto; }
  /* Nothing may be wider than the page. */
  .report-doc { max-width: 100% !important; }
}
`;
}

// ── Data types ────────────────────────────────────────────────────────────────

interface ReportMeta {
  id: number; project_id: number; year: number; report_type: string;
  show_final_budget?: boolean;
  show_annual_budget?: boolean;
  data_type: string; report_submission_date: string | null;
  status: string; project_title: string;
  project_short_name: string | null; partner_short_name: string | null; partner_long_name: string | null;
  // Project updates only (for documentTitle()).
  update_types?: string[] | null; update_index?: string | null;
  // Data-use agreement ticked (reports.authorized). No name or date is stored with it.
  authorized?: boolean | null;
}

interface Overview {
  project_title: string; mptfo_project_number: string | null;
  grant_size_usd: number | null;
  participating_organizations: { id: number; name: string }[];
  implementing_partners: { id: number; name: string }[];
  geographic_scope: string | null; project_start_date: string | null;
  project_duration_months: number | null;
  end_date?: string | null;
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

interface CoverageRow {
  id: number; type: string | null; description: string | null; reach_indicator: string | null; links: string | null;
}

interface TestimonialPhoto {
  id: number; photo_link: string | null; photo_file_name: string | null; has_file: boolean;
  photo_label: string | null; photo_credits: string | null;
}

interface TestimonialRow {
  id: number; kind: string; quote: string | null; person_name: string | null; person_title: string | null;
  photos?: TestimonialPhoto[];
}

interface HactRow {
  id: number; finding: string | null; recommendation: string | null; addressed_by: string | null;
  partner_comment: string | null; status: string | null;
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
  /** Owner (db/add-risk-owner.sql): participating organization id of the origin risk; null = the lead organization. */
  effective_owner_org?: number | null;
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
    return { data: null, error: labels.printReport.loadFailedShort };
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

// Title by document type: Annual Report {year}, Final Report, or a project update's own name.
function docNameOf(report: ReportMeta): string {
  return report.data_type === "update" ? documentTitle(report)
    : report.report_type === "final" ? labels.dashboard.finalReport
    : labels.printReport.annualReportYear.replace("{year}", String(report.year));
}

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
  // Lead + participating organizations (risk owners); empty until db/add-risk-owner.sql has run.
  const [ownerOptions, setOwnerOptions] = useState<RiskOwnerOption[]>([]);
  const [coverage, setCoverage] = useState<CoverageRow[] | null>(null);
  const [testimonials, setTestimonials] = useState<TestimonialRow[] | null>(null);
  const [hact, setHact] = useState<HactRow[] | null>(null);
  const [justifications, setJustifications] = useState<{ update_type: string; justification: string }[] | null>(null);

  // Small tag with the risk owner's abbreviation, next to the risk name.
  const ownerTag = (r: RiskRow) => {
    if (ownerOptions.length === 0) return null;
    const o = ownerOptions.find((x) => x.value === ownerValueOf(r.effective_owner_org));
    if (!o) return null;
    return (
      <span style={{ display: "inline-block", marginTop: 2, padding: "0 4px", fontSize: 9, lineHeight: "14px", color: MUTED, border: `1px solid ${LINE}`, borderRadius: 3, whiteSpace: "nowrap" }}>
        {o.abbr}
      </span>
    );
  };
  // Project updates: the pages this update has (HACT and Justification print only when present).
  const [unlockedSections, setUnlockedSections] = useState<string[]>([]);
  const [transfers, setTransfers] = useState<TransferData | null>(null);
  const [complementary, setComplementary] = useState<ComplementaryData | null>(null);
  const [sectionErrors, setSectionErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [orgLogo, setOrgLogo] = useState<string | null>(null);
  const [assetsReady, setAssetsReady] = useState(false);
  const [exporting, setExporting] = useState(false);

  const id = params.id;

  // Footer text depends on the document, so the print CSS is built from it.
  const printCss = useMemo(() => makePrintCss(report ? docNameOf(report) : ""), [report]);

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
      fetchSection<CoverageRow[]>(`/api/external-coverage?reportId=${id}`),
      fetchSection<TestimonialRow[]>(`/api/testimonials?reportId=${id}`),
      fetchSection<HactRow[]>(`/api/hact-recommendations?reportId=${id}`),
      fetchSection<{ update_type: string; justification: string }[]>(`/api/update-justifications?reportId=${id}`),
    ]).then(async ([
      reportRes, overviewRes, surveysRes, achievementsRes, partnershipsRes,
      resultsRes, lessonsRes, workplanRes,
      indicatorsRes, expenditureRes, risksRes, transfersRes, complementaryRes,
      coverageRes, testimonialsRes, hactRes, justificationsRes,
    ]) => {
      if (reportRes.data?.project_id) {
        try {
          const o = await fetch(`/api/risk-owners?project_id=${reportRes.data.project_id}`).then((r) => (r.ok ? r.json() : null));
          if (o?.available) setOwnerOptions(o.options ?? []);
        } catch { /* no owners shown */ }
      }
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
      setCoverage(coverageRes.data);
      setTestimonials(testimonialsRes.data);
      setHact(hactRes.data);
      setJustifications(justificationsRes.data);

      // Project updates only: which pages this update has (the report endpoint doesn't return it).
      let unlocked: string[] = [];
      if (reportRes.data?.data_type === "update") {
        const list = await fetchSection<{ id: number; unlocked_sections?: string[] | null }[]>("/api/reports?data_type=update");
        unlocked = list.data?.find((u) => String(u.id) === String(id))?.unlocked_sections ?? [];
      }
      setUnlockedSections(unlocked);

      const errs: Record<string, string> = {};
      const check = (key: string, res: { error: string | null }) => { if (res.error) errs[key] = res.error; };
      check("report", reportRes); check("overview", overviewRes); check("surveys", surveysRes);
      check("achievements", achievementsRes); check("partnerships", partnershipsRes);
      check("results", resultsRes); check("lessons", lessonsRes); check("workplan", workplanRes);
      check("indicators", indicatorsRes); check("expenditure", expenditureRes);
      check("risk", risksRes); check("transfers", transfersRes); check("complementary", complementaryRes);
      check("external-coverage", coverageRes); check("testimonials", testimonialsRes);
      check("hact", hactRes); check("justification", justificationsRes);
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
      // Also wait for the testimonial photos to load (or fail), but never longer than 5 s.
      const photosSettled = () => {
        const imgs = Array.from(document.querySelectorAll<HTMLImageElement>("img[data-print-photo]"));
        const all = Promise.all(imgs.map((img) => img.complete
          ? null
          : new Promise<void>((res) => {
              img.addEventListener("load", () => res(), { once: true });
              img.addEventListener("error", () => res(), { once: true });
            })));
        return Promise.race([all, new Promise((res) => setTimeout(res, 5000))]);
      };
      document.fonts.ready.then(photosSettled).then(() => setTimeout(() => window.print(), 350));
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
        <Loader2 className="size-5 animate-spin" /> {labels.printReport.loading}
      </div>
    );
  }

  if (!report) {
    return <div style={{ padding: 40, color: "#b91c1c", fontFamily: "var(--font-roboto)" }}>
      {sectionErrors["report"] || labels.printReport.notFound}
    </div>;
  }

  const docName = docNameOf(report);
  const C = labels.printCommon;
  const R = labels.printReport;

  // Top-level section numbers, in render order (every section always renders).
  let sectionNo = 0;
  const nextNo = () => ++sectionNo;
  // Sections hidden for this report type in Admin › Settings take no number and print nothing.
  const isHidden = (key: string) => hiddenSections.includes(key);
  const secNum = (key: string) => (isHidden(key) ? 0 : nextNo());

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
  // The Work Plan always prints on its own landscape page. Column order matches the
  // editor: Activity | Progress update | quarters | Explanation. Explanation 40%, Progress update 7%,
  // the quarter columns share 28% (shrinking for very long projects instead of being cut
  // off), and Activity takes the rest.
  const wpCount = wpQuarters.length;
  const wpColPct = Math.min(1.9, 28 / Math.max(wpCount, 1));
  const wpCompact = wpColPct < 1.6; // same ~18-quarter threshold as before
  const wpDescPct = 40;
  const wpStatusPct = 7;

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
    if (sd && overview?.end_date) {
      // The explicit end date: its year is the last year.
      a = Number(sd.slice(0, 4));
      b = Number(overview.end_date.slice(0, 4));
    } else if (sd && dur) {
      a = Number(sd.slice(0, 4));
      b = a + Math.floor((Number(sd.slice(5, 7)) - 1 + dur - 1) / 12);
    } else {
      const ys = (expenditure?.budgets ?? []).filter((x) => num(x.approved_amount) > 0).map((x) => x.year);
      if (ys.length) { a = Math.min(...ys); b = Math.max(...ys); }
    }
    return a != null && b != null && Number.isFinite(a) && Number.isFinite(b) ? a === b ? String(a) : `${a}–${b}` : null;
  })();
  const periodNote = periodLabel ? R.periodNote.replace("{period}", periodLabel) : R.periodNoteNoDates;

  // MPTFO number links to the MPTF gateway page (same as the ProDoc print).
  const mptfoNumber = (overview?.mptfo_project_number ?? "").trim();
  const mptfoNode: React.ReactNode = mptfoNumber
    ? <a href={`https://mptf.undp.org/project/${encodeURIComponent(mptfoNumber)}`} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "underline" }}>{mptfoNumber}</a>
    : "—";
  const leadOrg = report.partner_long_name
    ? `${report.partner_long_name}${report.partner_short_name ? ` (${shortName(report.partner_short_name)})` : ""}`
    : shortName(report.partner_short_name);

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
      <style>{printCss}</style>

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
            {C.savePdf}
          </button>
        </div>
      )}

      {/* A4 document */}
      <div
        className="report-doc"
        style={{
          width: 794, margin: "0 auto", background: "#ffffff", color: INK,
          padding: "12px 56px", boxSizing: "border-box", fontSize: 12.5, lineHeight: BODY_LINE_HEIGHT,
        }}
      >
        {/* ── Cover page ── (no footer on the first printed page; Overview starts on page 2) */}
        <div className="cover-page" style={{ position: "relative", borderTop: `6px solid ${BRAND}`, paddingTop: 22, marginBottom: 56, overflow: "hidden" }}>
          <div style={{ position: "relative", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <img
                src="/images/crafd-symbol-black.svg"
                alt=""
                aria-hidden
                style={{ height: 22, width: "auto", opacity: 0.45, flexShrink: 0 }}
              />
              <div style={{ fontSize: 11, letterSpacing: 1.5, color: MUTED, fontWeight: 600 }}>
                {C.coverFundName}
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

          {/* Title block, pushed down the page */}
          <div style={{ position: "relative", paddingTop: 110 }}>
            <h1 style={{ fontFamily: "var(--font-roboto)", fontWeight: 700, fontSize: 32, lineHeight: 1.1, margin: "0 0 14px" }}>
              {report.project_title}
            </h1>
            <div style={{ fontSize: 14, color: MUTED, lineHeight: 1.3, margin: "0 0 18px" }}>{leadOrg}</div>
            <div style={{ fontSize: 13, letterSpacing: 1.5, color: MUTED, fontWeight: 600 }}>{docName}</div>
          </div>

          {/* Summary table */}
          <table style={{ position: "relative", width: "100%", borderCollapse: "collapse", fontSize: 12, marginTop: 40, tableLayout: "fixed", border: `1px solid ${LINE}` }}>
            <tbody>
              {([
                [C.summary.fund, C.summary.fundValue],
                [labels.generalInfo.fields.mptfoNumber, mptfoNode],
                [C.summary.leadOrganization, leadOrg],
                [C.summary.requestedFunding, formatUsd(overview?.grant_size_usd ?? null)],
                [labels.generalInfo.fields.geographicScope, overview?.geographic_scope || "—"],
                [C.summary.startDate, fmtDate(overview?.project_start_date)],
                [labels.generalInfo.fields.durationMonths, overview?.project_duration_months ? String(overview.project_duration_months) : "—"],
                [R.summary.reportingPeriod, isFinalReport ? (periodLabel ?? "—") : String(report.year)],
                [R.summary.dueDate, fmtDate(report.report_submission_date)],
              ] as [string, React.ReactNode][]).map(([label, value]) => {
                const bold = label === R.summary.reportingPeriod;
                return (
                <tr key={label}>
                  <td style={{ color: LABEL_COLOR, fontWeight: bold ? 700 : 600, width: "35%", background: SOFT, padding: "8px 10px", border: `1px solid ${LINE}`, verticalAlign: "top" }}>{label}</td>
                  <td style={{ padding: "8px 10px", border: `1px solid ${LINE}`, verticalAlign: "top", overflowWrap: "break-word", fontWeight: bold ? 700 : undefined }}>{value}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* ── Surveys ── */}
        <Section num={secNum("surveys")} title={labels.sections.surveys} error={sectionErrors["surveys"]} hide={isHidden("surveys")}>
          {(() => {
            const rows = (surveys ?? []).filter((x) => x.assessment != null || (x.context ?? "").trim());
            if (!surveys) return null;
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="30%">{R.surveys.question}</Th>
                    <Th align="right" width="14%">{labels.partnerEditor.assessmentLabel}</Th>
                    <Th align="left" width="56%">{labels.partnerEditor.contextLabel}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id}>
                      <Td>{x.question || "—"}</Td>
                      <Td align="right">
                        {x.assessment != null ? (
                          <span>
                            <strong>{x.assessment === 0 ? R.surveys.notApplicableShort : x.assessment}</strong>
                            <span style={{ display: "block", fontSize: 9.5, color: MUTED }}>
                              {(labels.assessment.scale as Record<string, string>)[String(x.assessment)] ?? ""}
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

        {/* ── Key Achievements ── */}
        <Section num={secNum("achievements")} title={labels.sections.keyAchievements} error={sectionErrors["achievements"]} hide={isHidden("achievements")}>
          {(() => {
            if (!achievements) return null;
            const rows = achievements.filter((x) => hasText(x.achievement, x.significance, x.links));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="34%">{labels.keyAchievements.columns.achievement}</Th>
                    <Th align="left" width="34%">{labels.keyAchievements.columns.significance}</Th>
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

        {/* ── Results ── */}
        <Section num={secNum("results")} title={labels.sections.results} error={sectionErrors["results"]} hide={isHidden("results")}>
          {(() => {
            if (!results) return null;
            const rows = results.filter((r) => hasText(r.context, r.data_driven_decision, r.resulting_impact, r.links));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="24%">{labels.results.columns.context}</Th>
                    <Th align="left" width="26%">{labels.results.columns.dataDrivenDecision}</Th>
                    <Th align="left" width="26%">{labels.results.columns.resultingImpact}</Th>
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

        {/* ── Partnerships ── */}
        <Section num={secNum("partnerships")} title={labels.sections.partnerships} error={sectionErrors["partnerships"]} hide={isHidden("partnerships")}>
          {(() => {
            if (!partnerships) return null;
            const rows = partnerships.filter((x) => hasText(x.partner_organization, x.result, x.links));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="24%">{labels.partnerships.columns.partnerOrganization}</Th>
                    <Th align="left" width="46%">{labels.partnerships.columns.result}</Th>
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
        <Section num={secNum("lessons")} title={labels.sections.lessons} error={sectionErrors["lessons"]} hide={isHidden("lessons")}>
          {(() => {
            if (!lessons) return null;
            const rows = lessons.filter((x) => hasText(x.category, x.lesson_learned, x.adjustment_informed));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="20%">{labels.lessons.columns.category}</Th>
                    <Th align="left" width="40%">{labels.lessons.columns.lessonLearned}</Th>
                    <Th align="left" width="40%">{labels.lessons.columns.adjustmentInformed}</Th>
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

        {/* ── Outreach & Visibility ── */}
        <Section num={secNum("external-coverage")} title={labels.sections.externalCoverage} error={sectionErrors["external-coverage"]} hide={isHidden("external-coverage")}>
          {(() => {
            if (!coverage) return null;
            const rows = coverage.filter((x) => hasText(x.type, x.description, x.reach_indicator, x.links));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="16%">{labels.externalCoverage.columns.type}</Th>
                    <Th align="left" width="34%">{labels.externalCoverage.columns.description}</Th>
                    <Th align="left" width="26%">{labels.externalCoverage.columns.reachIndicator}</Th>
                    <Th align="left" width="24%">{labels.common.columns.links}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id}>
                      <Td>{x.type || "—"}</Td>
                      <Td>{x.description || "—"}</Td>
                      <Td>{x.reach_indicator || "—"}</Td>
                      <Td><LinksCell value={x.links} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty />;
          })()}
        </Section>

        {/* ── Testimonials ── */}
        {(() => {
          const secNo = secNum("testimonials");
          return (
        <Section num={secNo} title={labels.sections.testimonials} error={sectionErrors["testimonials"]} hide={isHidden("testimonials")}>
          {(() => {
            if (!testimonials) return null;
            const leadership = testimonials.filter((t) => t.kind === "leadership" && (hasText(t.quote, t.person_name, t.person_title) || (t.photos?.length ?? 0) > 0));
            const ground = testimonials.filter((t) => t.kind === "ground" && (hasText(t.quote) || (t.photos?.length ?? 0) > 0));
            if (leadership.length === 0 && ground.length === 0) return <Empty />;
            // Subsections number only what prints (7.1 / 7.2, or just 7.1).
            let sub = 0;
            const leadershipNo = leadership.length > 0 ? ++sub : 0;
            const groundNo = ground.length > 0 ? ++sub : 0;
            return (
              <>
                {leadership.length > 0 && (
                  <SubSection title={`${secNo}.${leadershipNo} ${labels.testimonials.leadershipHeading}`} first>
                    {leadership.map((t) => (
                      <div key={t.id} className="avoid-break" style={{ marginBottom: 12 }}>
                        <blockquote style={{ margin: 0, padding: "4px 0 4px 12px", borderLeft: `3px solid ${BRAND}`, fontSize: 12, fontStyle: "italic", overflowWrap: "anywhere" }}>
                          {t.quote || "—"}
                        </blockquote>
                        <div style={{ marginTop: 6, fontSize: 11 }}>
                          <LabelText>{labels.testimonials.columns.personName}:</LabelText> {t.person_name || "—"}
                          {" · "}
                          <LabelText>{labels.testimonials.columns.personTitle}:</LabelText> {t.person_title || "—"}
                        </div>
                        <PrintPhotos photos={t.photos ?? []} />
                      </div>
                    ))}
                  </SubSection>
                )}
                {ground.length > 0 && (
                  <SubSection title={`${secNo}.${groundNo} ${labels.testimonials.groundHeading.replace(/\s*\(optional\)\s*$/i, "")}`} first={leadership.length === 0}>
                    {ground.map((t) => (
                      <div key={t.id} className="avoid-break" style={{ marginBottom: 12 }}>
                        <div style={{ fontSize: 11, overflowWrap: "anywhere" }}>{t.quote || "—"}</div>
                        <PrintPhotos photos={t.photos ?? []} />
                      </div>
                    ))}
                  </SubSection>
                )}
              </>
            );
          })()}
        </Section>
          );
        })()}

        {/* ── Workplan ── */}
        <div className={isHidden("workplan") ? undefined : "wp-landscape"}>
        <Section num={secNum("workplan")} title={labels.sections.workplan} error={sectionErrors["workplan"]} hide={isHidden("workplan")}>
          {wpActivities.length > 0 ? (
            wpQuarters.length > 0 ? (
              <table style={{ ...TABLE_STYLE, fontSize: wpCompact ? 9.5 : 10.5 }}>
                <colgroup>
                  {/* Activity: no width, takes the rest */}
                  <col />
                  <col style={{ width: `${wpStatusPct}%` }} />
                  {wpQuarters.map((q) => <col key={q} style={{ width: `${wpColPct}%` }} />)}
                  <col style={{ width: `${wpDescPct}%` }} />
                </colgroup>
                <thead>
                  <tr>
                    <th rowSpan={2} style={{ ...TH_STYLE, textAlign: "left" }}>{C.activity}</th>
                    <th rowSpan={2} style={{ ...TH_STYLE, textAlign: "left", padding: "6px 4px", borderLeft: `1px solid ${LINE}` }}>{R.workplan.progressUpdate}</th>
                    {wpYearGroups.map((g) => (
                      <th key={g.year} colSpan={g.quarters.length} style={{
                        ...TH_STYLE, textAlign: "center", padding: "6px 2px", borderLeft: `1px solid ${LINE}`,
                      }}>
                        {g.year}
                      </th>
                    ))}
                    <th rowSpan={2} style={{ ...TH_STYLE, textAlign: "left", borderLeft: `1px solid ${LINE}` }}>{labels.workplanHelp.explanationHeader}</th>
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
                      <tr className="wp-head-row">
                        <td colSpan={3 + wpQuarters.length} style={{
                          fontWeight: 400, fontSize: 11, color: "#374151", background: SOFT,
                          padding: "6px 8px", borderBottom: `1px solid ${LINE}`, borderTop: `1px solid ${LINE}`,
                          whiteSpace: "normal", overflowWrap: "anywhere",
                        }}>
                          <span style={{ fontWeight: 700 }}>{R.workplan.outcomeLabel.replace("{n}", String(outcomeIdx + 1))}</span> {outcome}
                        </td>
                      </tr>
                      {objectives.map((obj, oi) => (
                        <Fragment key={oi}>
                          {(obj.num || obj.text) && (
                            <tr className="wp-head-row">
                              <td colSpan={3 + wpQuarters.length} style={{
                                fontWeight: 400, fontSize: 10.5, color: "#374151", background: "#f0f0ee",
                                padding: "6px 8px 6px 20px", borderBottom: `1px solid ${LINE}`,
                                whiteSpace: "normal", overflowWrap: "anywhere",
                              }}>
                                {obj.num && <span style={{ fontWeight: 700 }}>{R.workplan.outputLabel.replace("{num}", obj.num)}</span>}{obj.num ? " " : ""}{obj.text || ""}
                              </td>
                            </tr>
                          )}
                          {obj.activities.map((a, ai) => {
                            const planned = new Set(a.planned_quarters ?? []);
                            const upd = activeUpdateId != null ? a.byUpdate[String(activeUpdateId)] : null;
                            return (
                              <tr key={ai} className="wp-row">
                                <td style={{ ...TD_STYLE, paddingLeft: 32 }}>
                                  <div style={{ fontWeight: 400 }}>
                                    <span style={{ fontWeight: 700 }}>{a.activity_num ? `${a.activity_num}. ` : ""}{C.activity}: </span>{a.activity_text || "—"}
                                  </div>
                                  {a.implementing_agent && (
                                    <div style={{ fontSize: 9.5, marginTop: 1 }}>
                                      <LabelText>{C.projectPartner}: </LabelText>
                                      {a.implementing_agent.replace(/ \| /g, ", ")}
                                    </div>
                                  )}
                                </td>
                                <td style={{ ...TD_STYLE, textAlign: "left", padding: "6px 4px", borderLeft: `1px solid ${LINE}`, fontSize: 10 }}>
                                  {upd?.status || "—"}
                                </td>
                                {wpQuarters.map((qk) => (
                                  <td key={qk} style={{ ...TD_STYLE, textAlign: "center", padding: "7px 0 6px" }}>
                                    <QBox on={planned.has(qk)} size={wpCompact ? 9 : 11} />
                                  </td>
                                ))}
                                <td style={{ ...TD_STYLE, borderLeft: `1px solid ${LINE}`, fontSize: 10, color: "#374151" }}>
                                  {workplanExplanationToShow(upd?.status, upd?.comment) || "—"}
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
                  <SubHeading style={{ fontSize: 12.5, marginBottom: 5, color: "#374151", fontWeight: 400 }}><span style={{ fontWeight: 700 }}>{R.workplan.outcomeLabel.replace("{n}", String(outcomeIdx + 1))}</span> {outcome}</SubHeading>
                  {objectives.map((obj, oi) => (
                    <div key={oi} style={{ marginBottom: 6 }}>
                      {(obj.num || obj.text) && (
                        <div style={{ fontWeight: 400, fontSize: 11.5, color: "#374151", padding: "3px 0 3px 12px" }}>
                          {obj.num && <span style={{ fontWeight: 700 }}>{R.workplan.outputLabel.replace("{num}", obj.num)}</span>}{obj.num ? " " : ""}{obj.text || ""}
                        </div>
                      )}
                      {obj.activities.map((a, ai) => {
                        const upd = activeUpdateId != null ? a.byUpdate[String(activeUpdateId)] : null;
                        return (
                          <div key={ai} style={{ paddingLeft: 24, marginBottom: 4 }}>
                            <div style={{ fontWeight: 400 }}>
                              <span style={{ fontWeight: 700 }}>{a.activity_num ? `${a.activity_num}. ` : ""}{C.activity}: </span>{a.activity_text || "—"}
                            </div>
                            {a.implementing_agent && (
                              <div style={{ fontSize: 10.5 }}>
                                <LabelText>{C.projectPartner}: </LabelText>
                                {a.implementing_agent.replace(/ \| /g, ", ")}
                              </div>
                            )}
                            {upd && (upd.status || workplanExplanationToShow(upd.status, upd.comment)) && (
                              <div style={{ fontSize: 10.5, color: MUTED, marginTop: 2 }}>
                                {upd.status || ""}
                                {upd.status && workplanExplanationToShow(upd.status, upd.comment) ? " · " : ""}
                                {workplanExplanationToShow(upd.status, upd.comment) || ""}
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
        {(() => {
          const secNo = secNum("indicators");
          const both = indStandard.length > 0 && indCustom.length > 0;
          return (
        <Section num={secNo} title={labels.sections.indicators} error={sectionErrors["indicators"]} hide={isHidden("indicators")}>
          {indicators ? (
            <>
              {indStandard.length > 0 && (
                <IndicatorTable
                  rows={indStandard}
                  currentYear={indCurrentYear}
                  title={both ? `${secNo}.1 ${R.indicators.standardHeading}` : undefined}
                />
              )}
              {indCustom.length > 0 && (
                <IndicatorTable
                  rows={indCustom}
                  currentYear={indCurrentYear}
                  title={both ? `${secNo}.2 ${labels.indicators.columns.customIndicator}` : undefined}
                  style={{ marginTop: 16 }}
                />
              )}
              {indRows.length === 0 && <Empty />}
            </>
          ) : null}
        </Section>
          );
        })()}

        {/* ── Expenditure (Budget, Transfers, Complementary Funding) ── */}
        {(() => {
          // Budget + Transfers follow the "expenditure" setting, Complementary Funding its own;
          // the section prints while either is shown, and subsections number only what prints.
          const showExp = !isHidden("expenditure");
          const showComp = !isHidden("complementary");
          const secNo = showExp || showComp ? nextNo() : 0;
          let sub = 0;
          // The Budget is left out when its admin switch says so (Final Report: off unless on; Annual
          // Report: on unless off), for every viewer (lib/budget-visibility.ts).
          const showBudgetPart = showExp && budgetShownToPartner(report);
          const budgetNo = showBudgetPart ? ++sub : 0;
          const transferNo = showExp ? ++sub : 0;
          const compNo = showComp ? ++sub : 0;
          return (
        <Section num={secNo} title={labels.sections.fundingExpenditure} hide={!showExp && !showComp}>
          {showExp && (
          <>
          {showBudgetPart && (
          <SubSection title={`${secNo}.${budgetNo} ${labels.sections.expenditure}`} error={sectionErrors["expenditure"]} first>
            {expenditure && expCats.length > 0 && expCurrentYear != null ? (() => {
              const totalBudget = expCats.reduce((sum, c) => sum + approvedFor(c.id), 0);
              const totalSpent = expCats.reduce((sum, c) => sum + spentFor(c.id), 0);
              const catRow = (cat: { id: number; name: string }) => {
                const budget = approvedFor(cat.id);
                const spent = spentFor(cat.id);
                return <BudgetRow key={cat.id} kind="category" strong label={cat.name} budget={budget} spent={spent} />;
              };
              return (
                <>
                <table style={TABLE_STYLE}>
                  <thead>
                    <tr>
                      <Th align="left" width="34%">{C.budgetCategory}</Th>
                      <Th align="right" width="22%">{isFinalReport ? R.budget.approvedTotal : R.budget.approvedYear.replace("{year}", String(expCurrentYear))}</Th>
                      <Th align="right" width="22%">{isFinalReport ? R.budget.spentTotal : R.budget.spentYear}</Th>
                      <Th align="right" width="22%">{R.budget.difference}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {expCats.slice(0, -1).map(catRow)}
                  </tbody>
                  {/* The last category and the summary rows stay together, so Total is never alone. */}
                  <tbody className="avoid-break">
                    {expCats.slice(-1).map(catRow)}
                    <BudgetRow kind="subtotal" label={C.subtotal} budget={totalBudget} spent={totalSpent} />
                    {expRate > 0 && (
                      <BudgetRow kind="category" label={C.indirectCosts.replace("{rate}", String(Math.round(expRate * 100)))}
                        budget={totalBudget * expRate} spent={totalSpent * expRate} />
                    )}
                    <BudgetRow kind="total" label={C.total} budget={totalBudget * (1 + expRate)} spent={totalSpent * (1 + expRate)} />
                  </tbody>
                </table>
                {isFinalReport && <PeriodNote>{periodNote}</PeriodNote>}
                </>
              );
            })() : (
              expenditure && <Empty />
            )}
          </SubSection>
          )}

          {/* ── Transfers to Implementing Partners (part of Budget) ── */}
          <SubSection title={`${secNo}.${transferNo} ${labels.sections.transfers}`} error={sectionErrors["transfers"]} first={!showBudgetPart}>
            {transferRows.length > 0 && transferCurrentYear != null ? (
              <>
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="52%">{labels.transfers.columns.organizationName}</Th>
                    <Th align="left" width="22%">{labels.transfers.columns.partnerType}</Th>
                    <Th align="right" width="26%">{isFinalReport ? R.transfers.amountTotal : R.transfers.amountYear.replace("{year}", String(transferCurrentYear))}</Th>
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

          </>
          )}

          {/* ── Complementary Funding (moved into Expenditure) ── */}
          {showComp && (
          <SubSection title={`${secNo}.${compNo} ${labels.sections.complementary}`} error={sectionErrors["complementary"]} first={!showExp}>
            {complementaryRows.length > 0 && complementaryCurrentYear != null ? (
              <>
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="left" width="52%">{labels.complementary.columns.contributorName}</Th>
                    <Th align="left" width="22%">{labels.complementary.columns.fundingType}</Th>
                    <Th align="right" width="26%">{isFinalReport ? labels.complementary.columns.contributionAmount : R.complementary.amountYear.replace("{year}", String(complementaryCurrentYear))}</Th>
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
          </SubSection>
          )}
        </Section>
          );
        })()}

        {/* ── Risk ── */}
        <Section num={secNum("risk")} title={labels.sections.risk} error={sectionErrors["risk"]} hide={isHidden("risk")}>
          {risks && risks.length > 0 && isFinalReport ? (
            // Final report: no updated likelihood. Whether the risk occurred during the
            // project and, if it did, its impact and what was done about it
            // (risk_status 'happened' = occurred, 'unchanged' = did not occur; risks
            // added in the final report occurred).
            <table style={TABLE_STYLE}>
              <thead>
                <tr>
                  <Th align="right" width="5%">{labels.risk.columns.number}</Th>
                  <Th align="left" width="28%">{labels.risk.columns.risk}</Th>
                  <Th align="left" width="13%">{labels.risk.occurredShort}</Th>
                  <Th align="left" width="12%">{R.risk.updatedImpact}</Th>
                  <Th align="left" width="42%">{labels.risk.columns.mitigation}</Th>
                </tr>
              </thead>
              <tbody>
                {risks.map((r, idx) => {
                  const occurred = r.source_risk_id == null || r.risk_status === "happened";
                  const answered = r.source_risk_id == null || r.risk_status === "happened" || r.risk_status === "unchanged";
                  return (
                    <tr key={r.id}>
                      <td style={{ ...TD_STYLE, textAlign: "right", color: MUTED, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{idx + 1}</td>
                      <Td>
                        <div style={{ fontWeight: 600 }}>{r.risk_name}</div>
                        {ownerTag(r)}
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
                            {R.risk.newInYear.replace("{year}", String(report.year))}
                          </div>
                        )}
                      </Td>
                      <Td>{!answered ? "—" : occurred ? labels.risk.occurredYes : labels.risk.occurredNo}</Td>
                      <Td>{(occurred && impactLabel(r.updated_impact)) || "—"}</Td>
                      <Td>{(occurred && r.updated_mitigation) || "—"}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : risks && risks.length > 0 ? (
            <table style={TABLE_STYLE}>
              <thead>
                <tr>
                  <Th align="right" width="5%">{labels.risk.columns.number}</Th>
                  <Th align="left" width="20%">{labels.risk.columns.risk}</Th>
                  <Th align="left" width="13%">{R.risk.updatedLikelihood}</Th>
                  <Th align="left" width="12%">{R.risk.updatedImpact}</Th>
                  <Th align="left" width="39%">{labels.risk.columns.updatedMitigation}</Th>
                  <Th align="left" width="11%">{labels.risk.columns.statusShort}</Th>
                </tr>
              </thead>
              <tbody>
                {risks.map((r, idx) => (
                  <tr key={r.id}>
                    <td style={{ ...TD_STYLE, textAlign: "right", color: MUTED, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{idx + 1}</td>
                    <Td>
                      <div style={{ fontWeight: 600 }}>{r.risk_name}</div>
                      {ownerTag(r)}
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
                          {R.risk.newInYear.replace("{year}", String(report.year))}
                        </div>
                      )}
                    </Td>
                    <Td>{likelihoodLabel(r.updated_likelihood) || "—"}</Td>
                    <Td>{impactLabel(r.updated_impact) || "—"}</Td>
                    <Td>{(mitigationRequired(r.risk_status, r.updated_likelihood, r.updated_impact, r.source_risk_id == null) && r.updated_mitigation) || "—"}</Td>
                    <Td>{r.source_risk_id == null || !r.risk_status ? "—" : labels.risk.status[r.risk_status]}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            risks && <Empty />
          )}
        </Section>

        {/* ── HACT recommendations (project updates that have the page) ── */}
        {(() => {
          const present = report.data_type === "update" && unlockedSections.includes("hact");
          return (
        <Section num={present ? nextNo() : 0} title={labels.sections.hact} error={sectionErrors["hact"]} hide={!present}>
          {hact && (() => {
            const rows = hact.filter((x) => hasText(x.finding, x.recommendation, x.partner_comment));
            return rows.length > 0 ? (
              <table style={TABLE_STYLE}>
                <thead>
                  <tr>
                    <Th align="right" width="5%">{R.hact.number}</Th>
                    <Th align="left" width="29%">{R.hact.finding}</Th>
                    <Th align="left" width="29%">{R.hact.recommendation}</Th>
                    <Th align="left" width="29%">{R.hact.partnerComment}</Th>
                    <Th align="left" width="8%">{R.hact.status}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x, idx) => (
                    <tr key={x.id}>
                      <td style={{ ...TD_STYLE, textAlign: "right", color: MUTED, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{idx + 1}</td>
                      <Td>{x.finding || "—"}</Td>
                      <Td>{x.recommendation || "—"}</Td>
                      <Td>{x.partner_comment || "—"}</Td>
                      <Td>{x.status || "—"}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty />;
          })()}
        </Section>
          );
        })()}

        {/* ── Justification (project updates that have the page) ── */}
        {(() => {
          const present = report.data_type === "update" && unlockedSections.includes("justification");
          return (
        <Section num={present ? nextNo() : 0} title={labels.sections.justification} error={sectionErrors["justification"]} hide={!present}>
          {justifications && (() => {
            const texts = justifications.filter((j) => hasText(j.justification));
            return texts.length > 0
              ? texts.map((j, i) => <div key={i} style={{ fontSize: 11, whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginBottom: 8 }}>{j.justification}</div>)
              : <Empty />;
          })()}
        </Section>
          );
        })()}

        {/* ── Data-use agreement (annual and final reports) ── */}
        {report.data_type !== "update" && (
          <Section num={nextNo()} title={labels.reviewPage.agreementHeading} sameFlow>
            {/* Same text as on Review & Submit (labels.authorization.messages). */}
            {labels.authorization.messages.map((msg, i) => (
              <p key={i} style={{ fontSize: 10.5, color: MUTED, margin: "0 0 6px" }}>{msg}</p>
            ))}
            <div className="avoid-break" style={{ fontSize: 11, fontWeight: 600, marginTop: 8 }}>
              {report.authorized
                ? R.agreement.agreed.replace("{organization}", report.partner_long_name || report.partner_short_name || overview?.organization_name || R.agreement.theOrganization)
                : R.agreement.notAgreed}
            </div>
          </Section>
        )}

      </div>
    </div>
  );
}

// ── Presentational helpers ────────────────────────────────────────────────────

// One testimonial photo: a small fixed-height image (never wider than the page) with its caption and
// credits underneath. If the image can't be loaded, only the caption and credits (and the link) show.
function PrintPhoto({ photo }: { photo: TestimonialPhoto }) {
  const [failed, setFailed] = useState(false);
  const src = photo.has_file ? `/api/testimonial-photos/${photo.id}/file` : photo.photo_link ? linkUrl(photo.photo_link) : null;
  return (
    <div className="avoid-break" style={{ marginTop: 8, maxWidth: "100%" }}>
      {src && !failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={photo.photo_label ?? photo.photo_file_name ?? "photo"}
          data-print-photo
          onError={() => setFailed(true)}
          style={{ display: "block", maxHeight: 190, maxWidth: "100%", objectFit: "contain" }}
        />
      )}
      <div style={{ fontSize: 11, marginTop: 3, overflowWrap: "anywhere" }}>
        {[
          photo.photo_label?.trim() && <span key="c"><LabelText>{labels.printReport.photoCaption}:</LabelText> {photo.photo_label.trim()}</span>,
          photo.photo_credits?.trim() && <span key="r"><LabelText>{labels.printReport.photoCredits}:</LabelText> {photo.photo_credits.trim()}</span>,
        ].filter(Boolean).flatMap((part, i) => (i === 0 ? [part] : [" · ", part]))}
        {failed && photo.photo_link && <div style={{ color: MUTED, fontSize: 10 }}>{photo.photo_link}</div>}
      </div>
    </div>
  );
}

function PrintPhotos({ photos }: { photos: TestimonialPhoto[] }) {
  if (photos.length === 0) return null;
  return <div>{photos.map((ph) => <PrintPhoto key={ph.id} photo={ph} />)}</div>;
}

function Section({
  num, title, children, error, hide, sameFlow,
}: {
  num: number | string; title: string; children: React.ReactNode; error?: string;
  /** No page break before it: follows the previous section when there is room. */
  sameFlow?: boolean;
  /** Hidden for this report type in Admin › Settings. */
  hide?: boolean;
}) {
  if (hide) return null;
  return (
    <div className={sameFlow ? undefined : "print-section"} style={{ marginTop: 26 }}>
      <h2
        data-block
        style={{
          fontFamily: "var(--font-roboto)", fontWeight: 700, fontSize: 17, margin: "0 0 10px",
          paddingBottom: 6, borderBottom: `2px solid ${BRAND}`,
        }}
      >
        {num}. {title}
      </h2>
      {error ? (
        <div style={{ fontSize: 11, color: "#b91c1c", padding: "6px 0" }}>{labels.printReport.sectionLoadFailed.replace("{error}", error)}</div>
      ) : (
        children
      )}
    </div>
  );
}

// A titled block inside a Section (e.g. Transfers within Budget).
function SubSection({
  title, children, error, first,
}: {
  title: string; children: React.ReactNode; error?: string; first?: boolean;
}) {
  return (
    <div style={{ marginTop: first ? 0 : 18 }}>
      <SubHeading style={{ margin: "0 0 8px" }}>{title}</SubHeading>
      {error ? (
        <div style={{ fontSize: 11, color: "#b91c1c", padding: "6px 0" }}>{labels.printReport.sectionLoadFailed.replace("{error}", error)}</div>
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
    <div className="keep-with-next" style={{ fontWeight: 700, fontSize: 15, color: INK, margin: "0 0 6px", ...style }}>
      {children}
    </div>
  );
}

// Small muted note under a table (e.g. which period a Final Report's figures cover).
function PeriodNote({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 10, color: MUTED, marginTop: 6 }}>{children}</div>;
}

// One short muted line for a section with nothing in it.
function Empty({ text }: { text?: string }) {
  return <div style={{ fontSize: 11, color: MUTED, padding: "6px 0" }}>{text ?? labels.printReport.nothingReported}</div>;
}

function QBox({ on, size = 11 }: { on: boolean; size?: number }) {
  return (
    <div style={{
      width: size, height: size, margin: "0 auto", borderRadius: 2,
      border: `1px solid ${on ? BRAND : "#c9c9c9"}`, background: on ? BRAND : "#ffffff",
    }} />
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
  return <td style={{ ...TD_STYLE, textAlign: align, ...(align === "right" ? { fontVariantNumeric: "tabular-nums" } : {}), ...extraStyle }}>{children}</td>;
}

// Budget rows (approved / expenditure / difference). "subtotal": bold on grey; "category": normal
// row; "total": bold on darker grey with a 2px top border.
function BudgetRow({
  kind, label, budget, spent, strong,
}: {
  kind: "category" | "subtotal" | "total"; label: string; budget: number; spent: number;
  /** Real budget category: bold name (not for "Indirect support costs"). */
  strong?: boolean;
}) {
  const diff = budget - spent;
  const rowStyle: React.CSSProperties =
    kind === "total" ? TOTAL_ROW_STYLE : kind === "subtotal" ? { background: "#f3f4f6", fontWeight: 700 } : {};
  const cs = kind === "total" ? TOTAL_CELL_STYLE : TD_STYLE;
  return (
    <tr style={rowStyle}>
      <td style={strong ? { ...cs, fontWeight: 600 } : cs}>{label}</td>
      <td style={{ ...cs, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatUsd(budget)}</td>
      <td style={{ ...cs, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatUsd(spent)}</td>
      <td style={{ ...cs, textAlign: "right", fontVariantNumeric: "tabular-nums", color: diff < 0 ? "#b91c1c" : undefined }}>{formatUsd(diff)}</td>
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

// "Links to evidence" (labels.common.columns.links): the stored value is a comma-separated list; each link on its own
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

// Indicator table headers: tighter padding so short column headers never run into a neighbour.
const IND_TH: React.CSSProperties = { ...TH_STYLE, textAlign: "left", padding: "6px 5px" };

// Numeric cells wrap only at spaces, never mid-figure ("US$50 million" may still wrap).
const NUM_CELL: React.CSSProperties = { overflowWrap: "normal", wordBreak: "keep-all" };
// A right-aligned value next to a left-aligned year (or status) needs room so they never touch.
const NUM_VALUE_CELL: React.CSSProperties = { ...NUM_CELL, paddingRight: 16 };
const NUM_YEAR_CELL: React.CSSProperties = { ...NUM_CELL, paddingLeft: 16 };

// Linked-result key → short form: "outcome:1" → "Outcome 1", "objective:1.4" → "Output 1.4".
// A key that no longer matches the work plan numbering is shown as stored.
function shortResultLabel(key: string): string {
  const m = /^(outcome|objective):(.+)$/.exec(key);
  if (!m) return key;
  return (m[1] === "outcome" ? labels.printReport.outcomeShort : labels.printReport.outputShort).replace("{n}", m[2]);
}

function IndicatorTable({
  rows, currentYear, title, style: extraStyle,
}: {
  rows: IndicatorMatrixRow[];
  currentYear: number | undefined;
  title?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div style={extraStyle}>
      {title && <SubHeading>{title}</SubHeading>}
      <table style={TABLE_STYLE}>
        <colgroup>
          {["25%", "9%", "7%", "9%", "7%", "11%", "9%", "23%"].map((w, i) => <col key={i} style={{ width: w }} />)}
        </colgroup>
        <thead>
          <tr>
            <th rowSpan={2} style={IND_TH}>{labels.printCommon.indicator}</th>
            <th colSpan={2} style={{ ...IND_TH, textAlign: "center", borderLeft: `1px solid ${LINE}` }}>{labels.indicators.columns.baseline}</th>
            <th colSpan={2} style={{ ...IND_TH, textAlign: "center", borderLeft: `1px solid ${LINE}` }}>{labels.indicators.columns.target}</th>
            <th rowSpan={2} style={{ ...IND_TH, textAlign: "right", borderLeft: `1px solid ${LINE}` }}>{labels.printReport.indicators.achieved}</th>
            <th rowSpan={2} style={IND_TH}>{labels.indicators.columns.status}</th>
            <th rowSpan={2} style={IND_TH}>{labels.printReport.indicators.descriptionLinked}</th>
          </tr>
          <tr>
            <th style={{ ...IND_TH, textAlign: "right", borderLeft: `1px solid ${LINE}` }}>{labels.printReport.indicators.value}</th>
            <th style={IND_TH}>{labels.printReport.indicators.year}</th>
            <th style={{ ...IND_TH, textAlign: "right", borderLeft: `1px solid ${LINE}` }}>{labels.printReport.indicators.value}</th>
            <th style={IND_TH}>{labels.printReport.indicators.year}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const yearData = currentYear != null ? r.byYear[String(currentYear)] : undefined;
            // Numbers only: "outcome:1" / "objective:1.4" → "Outcome 1 · Output 1.4".
            const linkedShort = r.linked_results.map(shortResultLabel).filter(Boolean).join(" · ");
            return (
              <tr key={r.indicator_id} data-trow>
                <Td>
                  <div style={{ fontWeight: 600 }}>{r.indicator_name}</div>
                </Td>
                {/* Value and year in separate columns, empty left blank: copies into Excel as clean numbers. */}
                <Td align="right" style={NUM_VALUE_CELL}>{formatIndicatorNumber(r.baseline_value)}</Td>
                <Td style={NUM_YEAR_CELL}>{r.baseline_year ?? ""}</Td>
                <Td align="right" style={NUM_VALUE_CELL}>{formatIndicatorNumber(r.target_value)}</Td>
                <Td style={NUM_YEAR_CELL}>{r.target_year ?? ""}</Td>
                <Td align="right" style={NUM_VALUE_CELL}>{formatIndicatorNumber(yearData?.achieved_value) || "—"}</Td>
                <Td>{yearData?.status ? statusLabel(yearData.status) : "—"}</Td>
                <Td>
                  {yearData?.comment && (
                    <div style={{ marginBottom: linkedShort ? 4 : 0 }}>{yearData.comment}</div>
                  )}
                  {linkedShort && <div style={{ fontSize: 9.5, color: MUTED }}>{linkedShort}</div>}
                  {!yearData?.comment && !linkedShort && "—"}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
