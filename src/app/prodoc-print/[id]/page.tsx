"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Loader2, Printer } from "lucide-react";
import { formatDate, shortName, formatUsd } from "@/lib/utils";
import { likelihoodLabel, impactLabel, computeRiskLevelKey, riskLevelLabel, RISK_LEVEL_COLORS } from "@/lib/risk";
import { cycleLabel } from "@/lib/indicators";
import { TAG_VARIANTS } from "@/components/ui/tag";
import { quarterRange, quarterFromDate, groupQuartersByYear, resultOptions } from "@/lib/workplan";
import { toDisplayHtml } from "@/lib/richtext";
import labels from "@/lib/labels";
import { optionItems } from "@/lib/options";
import { formatIndicatorNumber } from "@/lib/numeric-input";

// ─────────────────────────────────────────────────────────────────────────────
// Project Document print view. Renders the full prodoc as a styled A4 document
// using the real brand fonts (Roboto throughout). PDF output is via
// the browser's native print (window.print → "Save as PDF"), so the text stays
// real/vector — selectable and searchable — and the browser handles pagination
// (page breaks controlled by the @media print rules in PRINT_CSS).
// ─────────────────────────────────────────────────────────────────────────────

const BRAND = "#f1b434";
const INK = "#1a1a1a";
const MUTED = "#6b7280";
const LINE = "#e5e7eb";
const SOFT = "#f8f8f6";
const BODY_LINE_HEIGHT = 1.4;

// A text as a quoted CSS string (for the @page margin boxes' `content`).
const cssString = (s: string) =>
  `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ")}"`;
// "Page {page} of {pages}" → CSS content tokens: "Page " counter(page) " of " counter(pages).
const cssPageContent = (template: string) =>
  template
    .split(/(\{page\}|\{pages\})/)
    .filter((part) => part !== "")
    .map((part) => (part === "{page}" ? "counter(page)" : part === "{pages}" ? "counter(pages)" : cssString(part)))
    .join(" ");

// Print rules: strip the on-screen chrome, let the document fill the page, and
// control where page breaks fall. `print-color-adjust` keeps the brand colours.
// A function (not a constant) so the footer texts are read from the labels at render time.
const printCss = (footer: string, pageOf: string) => `
@media print {
  /* A4 with 14mm side margins. The margin boxes replace the browser's own header/footer
     (date, title, URL, page count): no header, and a footer with "CRAF'd · Project Document"
     on the left and "Page X of Y" on the right. The first page (the cover) has no footer.
     Landscape pages (wp-landscape) repeat the same boxes. */
  @page {
    size: A4; margin: 14mm 14mm 16mm 14mm;
    @top-left { content: ""; }
    @top-center { content: ""; }
    @top-right { content: ""; }
    @bottom-left { content: ${cssString(footer)}; font-family: Roboto, sans-serif; font-size: 8.5pt; color: #6b7280; }
    @bottom-center { content: ""; }
    @bottom-right { content: ${cssPageContent(pageOf)}; font-family: Roboto, sans-serif; font-size: 8.5pt; color: #6b7280; }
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
  /* The app's global css makes html/body scroll containers (overflow-y: scroll). In print
     that pins the layout to the first (portrait) page width, so the landscape Work Plan
     page was laid out narrow and its right-hand columns clipped. Print needs them plain. */
  html, body { background: #ffffff !important; overflow: visible !important; height: auto !important; scrollbar-gutter: auto !important; }
  .prodoc-screen { background: #ffffff !important; padding: 0 !important; min-height: 0 !important; }
  .prodoc-doc {
    width: 100% !important; margin: 0 !important; padding: 0 !important;
  }
  .no-print { display: none !important; }
  * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  h1, h2 { break-after: avoid-page; }
  /* A Work Plan with many quarter columns gets its own landscape page (named page);
     whatever follows it returns to the default portrait page. */
  @page wp-landscape {
    size: A4 landscape; margin: 14mm 14mm 16mm 14mm;
    @top-left { content: ""; }
    @top-center { content: ""; }
    @top-right { content: ""; }
    @bottom-left { content: ${cssString(footer)}; font-family: Roboto, sans-serif; font-size: 8.5pt; color: #6b7280; }
    @bottom-center { content: ""; }
    @bottom-right { content: ${cssPageContent(pageOf)}; font-family: Roboto, sans-serif; font-size: 8.5pt; color: #6b7280; }
  }
  .wp-landscape { page: wp-landscape; break-before: page; }
  /* Every top-level section starts a new page. After the cover (break-after) and inside a
     landscape wrapper (break-before) the breaks must not stack into a blank page. */
  .print-section { break-before: page; }
  .wp-landscape .print-section { break-before: auto; }
  thead { display: table-header-group; }        /* repeat table headers per page */
  tr, [data-trow], .avoid-break { break-inside: avoid; }
  /* Long rich text (narratives, description) flows across pages; only keep a few lines
     together at either end of a page. */
  .rich-html p, .rich-html li { orphans: 3; widows: 3; }
  .keep-with-next { break-after: avoid-page; }
}
`;

interface ProdocData {
  meta: Record<string, unknown>;
  narratives: { narrative_key: string; label: string | null; answer: string }[];
  risks: {
    risk_name: string; risk_description: string | null; likelihood: number | null; impact: number | null;
    approved_mitigation: string | null; categories: string[];
    /** Abbreviation of the risk owner; absent until db/add-risk-owner.sql has run. */
    risk_owner?: string;
  }[];
  indicators: {
    indicator_name: string; indicator_description: string | null; category: string | null;
    baseline_value: string | null; baseline_year: number | null;
    target_value: string | null; target_year: number | null;
    cycle: string | null; is_standard: boolean; linked_results: string[] | null;
  }[];
  activities: {
    outcome: string | null; objective_num: string | null; objective_text: string | null;
    activity_num: string | null; activity_text: string | null;
    objective_description?: string | null; description?: string | null;
    implementing_agent: string | null; planned_quarters: string[] | null;
  }[];
  budgets: { category_name: string; sort_order: number; year: number; approved_amount: string | null }[];
  categoryNotes: { category_name: string; description: string | null }[];
  contacts: {
    name: string;
    organization: string | null;
    job_title: string | null;
    email: string | null;
    roles: string | null;
  }[];
  trancheCells: {
    organization_id: number;
    organization_name: string;
    sort_order: number;
    tranche_number: number | null;
    amount: string | null;
    date_description: string | null;
    release_date: string | null;
  }[];
  signatures: {
    contacts: { name: string; job_title: string | null; organization: string | null; roles: string | null }[];
    standaloneSignatories: { title: string | null; signee_name: string | null; organization: string | null }[];
  };
  sdgTargets: { sdg_goal: number; target_code: string; percentage: string | number; priority?: string }[];
}


// Stored website → absolute http(s) URL, or null. Adds https:// when there is no
// protocol; anything with another scheme (javascript:, data:, mailto: …) is dropped.
function websiteUrl(raw: unknown): string | null {
  const v = typeof raw === "string" ? raw.trim() : "";
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) || /^(javascript|data|vbscript|mailto|file):/i.test(v)) return null;
  return `https://${v.replace(/^\/+/, "")}`;
}

function fmtDate(s: string | null): string {
  if (!s) return "—";
  return formatDate(s);
}
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export default function ProdocPrintPage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const auto = search.get("auto") === "1";

  const [data, setData] = useState<ProdocData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  // Org logo lives at /logos/<short_name>.<webp|png>. Probe both up front and
  // store the loadable URL (or null) so the image is fully loaded before capture.
  const [orgLogo, setOrgLogo] = useState<string | null>(null);
  const [assetsReady, setAssetsReady] = useState(false);
  const docRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch(`/api/reports/${params.id}/prodoc-export`)
      .then((r) => { if (!r.ok) throw new Error(labels.printProdoc.loadFailed); return r.json(); })
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : labels.printProdoc.unknownError));
  }, [params.id]);

  // Probe + preload the org logo (and the CRAF'd watermark) before allowing export.
  useEffect(() => {
    if (!data) return;
    const short = (data.meta.partner_short_name as string | null)?.toLowerCase();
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
  }, [data]);

  // Open the browser print dialog (→ "Save as PDF"). Native print renders real
  // vector text with the actual fonts, so the output is selectable/searchable.
  const printPdf = useCallback(async () => {
    setExporting(true);
    try {
      await document.fonts.ready;
      window.print();
    } finally {
      setExporting(false);
    }
  }, []);

  // Set the document title so the print dialog / saved file uses a sensible name.
  useEffect(() => {
    if (!data) return;
    const short = (data.meta.project_short_name as string) || (data.meta.project_title as string) || "prodoc";
    const slug = short.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const prev = document.title;
    document.title = `${slug}_project-document`;
    return () => { document.title = prev; };
  }, [data]);

  // Auto-open the print dialog once data, fonts and logos are ready. Closing the
  // tab after printing is handled by the afterprint listener below.
  useEffect(() => {
    if (auto && data && assetsReady) {
      document.fonts.ready.then(() => setTimeout(() => window.print(), 350));
    }
  }, [auto, data, assetsReady]);

  // In auto mode, close the tab once the print dialog is dismissed.
  useEffect(() => {
    if (!auto) return;
    const onAfterPrint = () => window.close();
    window.addEventListener("afterprint", onAfterPrint);
    return () => window.removeEventListener("afterprint", onAfterPrint);
  }, [auto]);

  if (error) {
    return <div style={{ padding: 40, color: "#b91c1c", fontFamily: "var(--font-roboto)" }}>{error}</div>;
  }
  if (!data) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "60vh", gap: 8, color: MUTED }}>
        <Loader2 className="size-5 animate-spin" /> {labels.printProdoc.loading}
      </div>
    );
  }

  const P = labels.printProdoc;
  const C = labels.printCommon;
  const m = data.meta;
  const years: number[] = Array.isArray(m.years) ? (m.years as number[]) : [];
  const rate = num(m.indirect_cost_rate);

  // Budget matrix helpers
  const categories = Array.from(
    new Map(data.budgets.map((b) => [b.category_name, b.sort_order])).entries()
  ).sort((a, b) => a[1] - b[1]).map(([name]) => name);
  const budgetAt = (cat: string, year: number) =>
    num(data.budgets.find((b) => b.category_name === cat && b.year === year)?.approved_amount);
  const catTotal = (cat: string) => years.reduce((a, y) => a + budgetAt(cat, y), 0);
  const yearSub = (year: number) => categories.reduce((a, c) => a + budgetAt(c, year), 0);
  const grandSub = categories.reduce((a, c) => a + catTotal(c), 0);
  // Per-category descriptions entered by the admin on the ProDoc Budgets tab.
  const descriptionMap = Object.fromEntries(
    (data.categoryNotes ?? [])
      .filter((n) => n.description && n.description.trim() !== "")
      .map((n) => [n.category_name, n.description as string])
  );

  // Group workplan activities by outcome → objective → activity
  const outcomeGroups = (() => {
    type ObjGroup = { num: string | null; text: string | null; description: string | null; activities: ProdocData["activities"] };
    const result: { outcome: string; objectives: ObjGroup[] }[] = [];
    const outcomeIdx = new Map<string, number>();
    const objIdx = new Map<string, Map<string, number>>();
    for (const a of data.activities) {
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
        result[oi].objectives.push({ num: a.objective_num, text: a.objective_text, description: a.objective_description?.trim() || null, activities: [] });
      }
      result[oi].objectives[ji].activities.push(a);
    }
    return result;
  })();

  // Workplan quarter columns — derived from the project's start → end, like the grid.
  const wpQuarters = quarterRange(
    quarterFromDate(m.project_start_date as string | null),
    quarterFromDate(m.project_end_date as string | null)
  );
  const wpYearGroups = groupQuartersByYear(wpQuarters);
  // More than 8 quarter columns → the Work Plan goes on its own landscape page. Quarter
  // columns are a share of the table width (so the same grid fits the portrait preview
  // and the landscape page); beyond ~22 quarters they shrink, never get cut off.
  const wpCount = wpQuarters.length;
  const wpLandscape = wpCount > 8;
  const wpColPct = wpLandscape ? Math.min(2.6, 56 / wpCount) : 3.8;
  const wpCompact = wpLandscape && wpColPct < 2;
  const wpBox = wpCompact ? 9 : 11;

  // Top-level section numbers, in render order; only sections that render take a number.
  let sectionNo = 0;
  const nextNo = () => ++sectionNo;
  // General Information is the first numbered section; its sub-headings are 1.1, 1.2, …
  const generalNo = nextNo();
  let generalSub = 0;

  // MPTFO number links to the MPTF gateway page (same link style as the lead organisation).
  const mptfoNumber = String(m.mptfo_project_number ?? "").trim();
  const mptfoNode: React.ReactNode = mptfoNumber
    ? <a href={`https://mptf.undp.org/project/${encodeURIComponent(mptfoNumber)}`} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "underline" }}>{mptfoNumber}</a>
    : "—";

  // The lead organization's abbreviation links to its website, when stored.
  const leadOrg = (() => {
    const abbr = shortName(m.partner_short_name as string);
    const url = websiteUrl(m.organization_website);
    const abbrNode = url
      ? <a href={url} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "underline" }}>{abbr}</a>
      : abbr;
    return m.partner_long_name
      ? <>{m.partner_long_name as string}{abbr ? <> ({abbrNode})</> : null}</>
      : abbrNode;
  })();
  // The Risk owner column only exists once db/add-risk-owner.sql has run (the export then sends risk_owner).
  const hasOwner = data.risks.some((r) => r.risk_owner !== undefined);
  const names = (v: unknown) =>
    Array.isArray(v) ? (v as { name: string }[]).map((o) => o.name).join(", ") : "";
  const partnersText = names(m.participating_organizations);
  const implementingText = names(m.implementing_partners);
  // Stored code (e.g. "GEM1") → full option text, read the same way the editor does; unknown → as stored.
  const gemCode = typeof m.gender_equality_marker === "string" ? m.gender_equality_marker.trim() : "";
  const gem = optionItems("genderEqualityMarker").find((it) => it.value === gemCode)?.label ?? gemCode;

  return (
    <div className="prodoc-screen" style={{ background: "#525659", minHeight: "100vh", padding: "24px 0", fontFamily: "var(--font-roboto)" }}>
      <style>{printCss(C.footer.replace("{docName}", P.coverDocType), C.pageOf)}</style>

      {/* Floating print button (screen only; hidden in auto mode and when printing) */}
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

      {/* A4 document (794px ≈ 210mm @ 96dpi on screen; full width when printed) */}
      <div
        ref={docRef}
        className="prodoc-doc"
        style={{
          width: 794, margin: "0 auto", background: "#ffffff", color: INK,
          padding: "12px 56px", boxSizing: "border-box", fontSize: 12.5, lineHeight: BODY_LINE_HEIGHT,
        }}
      >
        {/* ── Cover page ── (no footer on the first printed page; General Information starts on page 2) */}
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
                alt={shortName(m.partner_short_name as string) || "Organization logo"}
                style={{ height: 56, width: "auto", maxWidth: 160, objectFit: "contain", flexShrink: 0 }}
              />
            )}
          </div>

          {/* Title block, pushed down the page */}
          <div style={{ position: "relative", paddingTop: 200 }}>
            <h1 style={{ fontFamily: "var(--font-roboto)", fontWeight: 700, fontSize: 32, lineHeight: 1.1, margin: "0 0 14px" }}>
              {m.project_title as string}
            </h1>
            <div style={{ fontSize: 14, color: MUTED, lineHeight: 1.3, margin: "0 0 18px" }}>{leadOrg}</div>
            <div style={{ fontSize: 13, letterSpacing: 1.5, color: MUTED, fontWeight: 600 }}>{P.coverDocType}</div>
          </div>

          {/* Summary table */}
          <table style={{ position: "relative", width: "100%", borderCollapse: "collapse", fontSize: 12, marginTop: 64, tableLayout: "fixed", border: `1px solid ${LINE}` }}>
            <tbody>
              {([
                [C.summary.fund, C.summary.fundValue],
                [labels.generalInfo.fields.mptfoNumber, mptfoNode],
                [C.summary.leadOrganization, leadOrg],
                [C.summary.startDate, fmtDate(m.project_start_date as string | null)],
                [P.summary.endDate, fmtDate(m.project_end_date as string | null)],
                [C.summary.requestedFunding, formatUsd(m.grant_size_usd != null ? num(m.grant_size_usd) : null)],
              ] as [string, React.ReactNode][]).map(([label, value]) => (
                <tr key={label}>
                  <td style={{ ...labelStyle, width: "35%", background: SOFT, padding: "8px 10px", border: `1px solid ${LINE}`, verticalAlign: "top" }}>{label}</td>
                  <td style={{ padding: "8px 10px", border: `1px solid ${LINE}`, verticalAlign: "top", overflowWrap: "break-word" }}>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ── General Information ── */}
        <Section num={generalNo} title={labels.sections.general}>
          <div data-block className="avoid-break">
            <MetaGrid
              items={[
                [C.summary.startDate, fmtDate(m.project_start_date as string | null)],
                [labels.generalInfo.fields.durationMonths, m.project_duration_months ? String(m.project_duration_months) : "—"],
                [C.summary.requestedFunding, formatUsd(m.grant_size_usd != null ? num(m.grant_size_usd) : null)],
                [labels.generalInfo.fields.geographicScope, (m.geographic_scope as string) || "—"],
                [labels.generalInfo.fields.genderEqualityMarker, gem || "—", 2],
              ]}
            />
          </div>
          {m.description ? (
            <div style={{ marginTop: 16 }}>
              <SubHeading>{generalNo}.{++generalSub} {labels.generalInfo.fields.description}</SubHeading>
              <div
                className="rich-html"
                style={{ fontSize: 12.5, color: "#374151" }}
                dangerouslySetInnerHTML={{ __html: toDisplayHtml(m.description as string) }}
              />
            </div>
          ) : null}
          {partnersText || implementingText ? (
            <div data-block className="avoid-break" style={{ marginTop: 16 }}>
              <MetaGrid
                cols={2}
                items={[
                  [labels.generalInfo.fields.participatingOrganizations, partnersText || "—"],
                  [labels.generalInfo.fields.implementingPartners, implementingText || "—"],
                ]}
              />
            </div>
          ) : null}
            {data.contacts.length > 0 && (
              <div data-block style={{ marginTop: 18 }}>
                <SubHeading>{generalNo}.{++generalSub} {labels.generalInfo.contactsHeading}</SubHeading>
                <Table
                  head={[labels.generalInfo.contactName, labels.generalInfo.columns.organisation, labels.generalInfo.contactRole, labels.generalInfo.contactEmail, labels.generalInfo.columns.roles]}
                  widths={["20%", "20%", "18%", "24%", "18%"]}
                  rows={data.contacts.map((c) => [
                    c.name,
                    c.organization || "—",
                    c.job_title || "—",
                    c.email || "—",
                    c.roles?.split("|").join(", ") || "—",
                  ])}
                />
              </div>
            )}
        </Section>

        {/* ── Narratives ── */}
        {data.narratives.length > 0 && (() => {
          const secNo = nextNo();
          return (
          <Section num={secNo} title={labels.sections.narratives}>
            {data.narratives.map((n, ni) => (
              <div key={n.narrative_key} style={{ marginBottom: 14 }}>
                <div className="keep-with-next" style={{ fontWeight: 700, fontSize: 15, marginBottom: 3 }}>
                  {secNo}.{ni + 1} {n.label || n.narrative_key}
                </div>
                <div
                  className="rich-html"
                  style={{ fontSize: 12, color: "#374151" }}
                  dangerouslySetInnerHTML={{ __html: toDisplayHtml(n.answer) }}
                />
              </div>
            ))}
          </Section>
          );
        })()}

        {/* ── Workplan ── */}
        {data.activities.length > 0 && (
          <div className={wpLandscape ? "wp-landscape" : undefined}>
          <Section num={nextNo()} title={labels.sections.workplan}>
            {wpQuarters.length > 0 ? (
              <table data-block style={{ width: "100%", borderCollapse: "collapse", fontSize: wpCompact ? 9.5 : 10.5, tableLayout: "fixed" }}>
                <colgroup>
                  <col />
                  {wpQuarters.map((q) => <col key={q} style={{ width: `${wpColPct}%` }} />)}
                </colgroup>
                <thead>
                  <tr>
                    <th rowSpan={2} style={{ ...TH_STYLE, textAlign: "left" }}>
                      {C.activity}
                    </th>
                    {wpYearGroups.map((g) => (
                      <th key={g.year} colSpan={g.quarters.length} style={{
                        ...TH_STYLE, textAlign: "center", padding: "6px 2px", borderLeft: `1px solid ${LINE}`,
                      }}>
                        {g.year}
                      </th>
                    ))}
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
                        <td colSpan={1 + wpQuarters.length} style={{
                          fontWeight: 700, fontSize: 11, color: "#374151", background: SOFT,
                          padding: "5px 8px", borderBottom: `1px solid ${LINE}`, borderTop: `1px solid ${LINE}`,
                          whiteSpace: "normal", overflowWrap: "anywhere",
                        }}>
                          {P.workplan.outcomeRow.replace("{n}", String(outcomeIdx + 1)).replace("{outcome}", outcome)}
                        </td>
                      </tr>
                      {objectives.map((obj, oi) => (
                        <Fragment key={oi}>
                          {(obj.num || obj.text) && (
                            <tr>
                              <td colSpan={1 + wpQuarters.length} style={{
                                fontWeight: 600, fontSize: 10.5, color: "#374151",
                                background: "#f0f0ee",
                                padding: "4px 8px 4px 20px",
                                borderBottom: `1px solid ${LINE}`,
                                whiteSpace: "normal", overflowWrap: "anywhere",
                              }}>
                                {obj.num ? P.workplan.outputPrefix.replace("{num}", obj.num) : ""}{obj.text || ""}
                                {obj.description && (
                                  <div style={{ fontWeight: 400, fontSize: 9.5, color: "#6b7280", marginTop: 2, whiteSpace: "pre-wrap" }}>{obj.description}</div>
                                )}
                              </td>
                            </tr>
                          )}
                          {obj.activities.map((a, ai) => {
                            const planned = new Set(a.planned_quarters ?? []);
                            return (
                              <tr key={ai}>
                                <td style={{ ...TD_STYLE, paddingLeft: 32 }}>
                                  <div style={{ fontWeight: 600 }}>
                                    {a.activity_num ? `${a.activity_num} ` : ""}{a.activity_text || "—"}
                                  </div>
                                  {a.description?.trim() && (
                                    <div style={{ fontSize: 9.5, color: "#6b7280", marginTop: 1, whiteSpace: "pre-wrap" }}>{a.description.trim()}</div>
                                  )}
                                  {a.implementing_agent && (
                                    <div style={{ fontSize: 9.5, marginTop: 1 }}>
                                      <LabelText>{C.projectPartner}: </LabelText>
                                      {a.implementing_agent.replace(/ \| /g, ", ")}
                                    </div>
                                  )}
                                </td>
                                {wpQuarters.map((qk) => (
                                  <td key={qk} style={{ ...TD_STYLE, textAlign: "center", padding: "7px 0 6px" }}>
                                    <QBox on={planned.has(qk)} size={wpBox} />
                                  </td>
                                ))}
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
              // No project dates — fall back to a simple activity list.
              outcomeGroups.map(({ outcome, objectives }, outcomeIdx) => (
                <div key={outcome} data-block style={{ marginBottom: 12 }}>
                  <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 5, color: "#374151" }}>{P.workplan.outcomeRow.replace("{n}", String(outcomeIdx + 1)).replace("{outcome}", outcome)}</div>
                  {objectives.map((obj, oi) => (
                    <div key={oi} style={{ marginBottom: 6 }}>
                      {(obj.num || obj.text) && (
                        <div style={{ fontWeight: 600, fontSize: 11.5, color: "#374151", padding: "3px 0 3px 12px", marginBottom: 3 }}>
                          {obj.num ? P.workplan.outputPrefix.replace("{num}", obj.num) : ""}{obj.text || ""}
                          {obj.description && (
                            <div style={{ fontWeight: 400, fontSize: 9.5, color: "#6b7280", marginTop: 2, whiteSpace: "pre-wrap" }}>{obj.description}</div>
                          )}
                        </div>
                      )}
                      <Table
                        head={[P.workplan.number, C.activity, C.projectPartner]}
                        widths={["8%", "62%", "30%"]}
                        rows={obj.activities.map((a) => [
                          a.activity_num || "—",
                          a.description?.trim()
                            ? <>{a.activity_text || "—"}<div style={{ fontSize: 9.5, color: "#6b7280", marginTop: 1, whiteSpace: "pre-wrap" }}>{a.description.trim()}</div></>
                            : a.activity_text || "—",
                          a.implementing_agent ? a.implementing_agent.replace(/ \| /g, ", ") : "—",
                        ])}
                      />
                    </div>
                  ))}
                </div>
              ))
            )}
          </Section>
          </div>
        )}

        {/* ── Indicators ── (same columns as the ProDoc Indicators tab; standard first, then custom) */}
        {data.indicators.length > 0 && (() => {
          const lines = [...data.indicators.filter((i) => i.is_standard), ...data.indicators.filter((i) => !i.is_standard)];
          const options = resultOptions(data.activities);
          const linkLabel = (key: string) => options.find((o) => o.key === key)?.label ?? key;
          const c = labels.indicators.columns;
          return (
            <Section num={nextNo()} title={labels.sections.indicators}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11, tableLayout: "fixed" }}>
                <thead>
                  <tr>
                    <Th align="right" width="6%">{c.number}</Th>
                    <Th align="left" width="28%">{C.indicator}</Th>
                    <Th align="right" width="11%">{c.baselineValue}</Th>
                    <Th align="left" width="11%">{c.baselineYear}</Th>
                    <Th align="right" width="11%">{c.targetValue}</Th>
                    <Th align="left" width="10%">{c.targetYear}</Th>
                    <Th align="left">{P.indicators.linkedResults}</Th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((i, idx) => (
                    <tr key={idx} data-trow>
                      <td style={{ ...TD_STYLE, textAlign: "right", fontVariantNumeric: "tabular-nums", color: MUTED, whiteSpace: "nowrap" }}>{idx + 1}.</td>
                      <td style={TD_STYLE}>
                        <div style={{ fontWeight: 600 }}>{i.indicator_name}</div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 3, marginTop: 3 }}>
                          {i.category && <PrintTag>{i.category}</PrintTag>}
                          {i.cycle && <PrintTag>{cycleLabel(i.cycle)}</PrintTag>}
                          {i.is_standard ? <PrintTag>{P.indicators.standard}</PrintTag> : <PrintTag>{P.indicators.custom}</PrintTag>}
                        </div>
                      </td>
                      <td style={{ ...TD_STYLE, textAlign: "right", fontVariantNumeric: "tabular-nums", paddingRight: 16 }}>{formatIndicatorNumber(i.baseline_value) || "—"}</td>
                      <td style={{ ...TD_STYLE, paddingLeft: 16 }}>{i.baseline_year ?? "—"}</td>
                      <td style={{ ...TD_STYLE, textAlign: "right", fontVariantNumeric: "tabular-nums", paddingRight: 16 }}>{formatIndicatorNumber(i.target_value) || "—"}</td>
                      <td style={{ ...TD_STYLE, paddingLeft: 16 }}>{i.target_year ?? "—"}</td>
                      <td style={TD_STYLE}>
                        {(i.linked_results ?? []).length > 0
                          ? (i.linked_results ?? []).map((k) => <div key={k} style={{ marginBottom: 2 }}>{linkLabel(k)}</div>)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          );
        })()}

        {/* ── Risk register ── */}
        {data.risks.length > 0 && (
          <Section num={nextNo()} title={labels.sections.risk}>
            <table data-block style={{ width: "100%", borderCollapse: "collapse", fontSize: 11, tableLayout: "fixed" }}>
              <thead>
                <tr>
                  <Th align="left" width={hasOwner ? "21%" : "16%"}>{labels.risk.columns.risk}</Th>
                  <Th align="left" width={hasOwner ? "12%" : "13%"}>{P.risk.categories}</Th>
                  {hasOwner && <Th align="left" width="11%">{P.risk.owner}</Th>}
                  <Th align="left" width={hasOwner ? "10%" : "11%"}>{labels.risk.columns.likelihood}</Th>
                  <Th align="left" width={hasOwner ? "11%" : "12%"}>{labels.risk.columns.impact}</Th>
                  <Th align="left" width="10%">{P.risk.level}</Th>
                  <Th align="left" width={hasOwner ? "25%" : "38%"}>{labels.risk.columns.approvedMitigation}</Th>
                </tr>
              </thead>
              <tbody>
                {data.risks.map((r, i) => (
                  <tr key={i}>
                    <Td>
                      <div style={{ fontWeight: 600 }}>{r.risk_name}</div>
                      {r.risk_description && (
                        <div style={{ color: MUTED, marginTop: 2 }}>{r.risk_description}</div>
                      )}
                    </Td>
                    <Td plain>{r.categories.length ? r.categories.join(", ") : "—"}</Td>
                    {hasOwner && <Td plain>{r.risk_owner || "—"}</Td>}
                    <Td plain>{likelihoodLabel(r.likelihood) || "—"}</Td>
                    <Td plain>{impactLabel(r.impact) || "—"}</Td>
                    <Td plain>
                      {(() => {
                        // Calculated, never stored: same matrix and badge colours as the editor.
                        const key = computeRiskLevelKey(r.likelihood, r.impact);
                        if (!key) return "—";
                        const col = RISK_LEVEL_COLORS[key];
                        // Compact badge for the narrow print column; same colours and label as the editor.
                        return (
                          <span className={`inline-block whitespace-nowrap rounded border px-1 text-[10px] font-semibold leading-4 ${col.bg} ${col.text} ${col.border}`}>
                            {riskLevelLabel(key)}
                          </span>
                        );
                      })()}
                    </Td>
                    <Td>{r.approved_mitigation || "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}

        {/* ── Expenditure budget + Tranche release schedule ── */}
        {(() => {
          // Derive the unique set of participating organisations (preserving
          // sort_order) and the set of tranche column numbers present across all
          // cells. Matches the editor's filter: only type='participating' orgs.
          const orgMap = new Map<number, { name: string; sort_order: number }>();
          const trancheNums = new Set<number>();
          for (const row of data.trancheCells) {
            if (!orgMap.has(row.organization_id)) {
              orgMap.set(row.organization_id, { name: row.organization_name, sort_order: row.sort_order });
            }
            if (row.tranche_number != null) trancheNums.add(row.tranche_number);
          }
          const orgs = Array.from(orgMap.entries())
            .sort((a, b) => a[1].sort_order - b[1].sort_order)
            .map(([id, { name }]) => ({ id, name }));
          const tranches = Array.from(trancheNums).sort((a, b) => a - b);

          const cell = (orgId: number, t: number) =>
            data.trancheCells.find((r) => r.organization_id === orgId && r.tranche_number === t);
          const cellAmt = (orgId: number, t: number) => num(cell(orgId, t)?.amount);
          const orgTotal = (orgId: number) => tranches.reduce((s, t) => s + cellAmt(orgId, t), 0);
          const grandTotal = orgs.reduce((s, o) => s + orgTotal(o.id), 0);
          const tl = labels.generalInfo.tranches;
          // Share of the requested funding (not of the tranche sum); "—" without a funding amount.
          const requested = m.grant_size_usd != null ? num(m.grant_size_usd) : 0;
          const pct = (part: number) => (requested > 0 ? `${((part / requested) * 100).toFixed(1)}%` : "—");

          // One group per organisation: a header row (name + org total), then one row per tranche.
          const orgRows = (org: { id: number; name: string }) => (
            <Fragment key={org.id}>
              <tr>
                <td colSpan={3} style={{ ...TD_STYLE, background: "#f3f4f6", fontWeight: 700 }}>{org.name}</td>
                <td style={{ ...TD_STYLE, background: "#f3f4f6", fontWeight: 700, whiteSpace: "nowrap", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatUsd(orgTotal(org.id))}</td>
                <td style={{ ...TD_STYLE, background: "#f3f4f6", fontWeight: 700, whiteSpace: "nowrap", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{pct(orgTotal(org.id))}</td>
              </tr>
              {tranches.map((t) => {
                const c = cell(org.id, t);
                return (
                  <tr key={t}>
                    <td style={{ ...TD_STYLE, whiteSpace: "nowrap" }}>{P.tranches.trancheN.replace("{n}", String(t))}</td>
                    <td style={{ ...TD_STYLE, whiteSpace: "nowrap" }}>{fmtDate(c?.release_date ?? null)}</td>
                    <td style={{ ...TD_STYLE, wordBreak: "break-word", whiteSpace: "pre-wrap" }}>{c?.date_description || "—"}</td>
                    <td style={{ ...TD_STYLE, whiteSpace: "nowrap", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatUsd(cellAmt(org.id, t))}</td>
                    <td style={{ ...TD_STYLE, whiteSpace: "nowrap", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{pct(cellAmt(org.id, t))}</td>
                  </tr>
                );
              })}
            </Fragment>
          );

          const hasBudget = categories.length > 0 && years.length > 0;
          const hasTranche = orgs.length > 0;
          if (!hasBudget && !hasTranche) return null;
          const budgetNo = nextNo();
          let sub = 0;
          // More than 5 year columns: landscape named page, shared with the Work Plan.
          return (
          <div className={hasBudget && years.length > 5 ? "wp-landscape" : undefined}>
          <Section num={budgetNo} title={P.expenditure.title}>
            {hasBudget && (
              <>
                <SubHeading>{budgetNo}.{++sub} {labels.sections.expenditure}</SubHeading>
                <table data-block style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                  <thead>
                    <tr>
                      <Th align="left" width="17%">{C.budgetCategory}</Th>
                      <Th align="left">{P.expenditure.description}</Th>
                      <Th align="right">{P.expenditure.totalUsd}</Th>
                      {years.map((y) => <Th key={y} align="right">{y}</Th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {categories.slice(0, -1).map((c) => (
                      <tr key={c}>
                        <Td><span style={{ fontWeight: 600 }}>{c}</span></Td>
                        <Td>{descriptionMap[c] ?? ""}</Td>
                        <Td align="right">{formatUsd(catTotal(c))}</Td>
                        {years.map((y) => <Td key={y} align="right">{formatUsd(budgetAt(c, y))}</Td>)}
                      </tr>
                    ))}
                  </tbody>
                  {/* The last category plus Sub total, Indirect support costs and Total stay together on
                      one page, so Total is never alone and the three summary rows are never split. */}
                  <tbody className="avoid-break" style={{ breakInside: "avoid" }}>
                    {categories.slice(-1).map((c) => (
                      <tr key={c}>
                        <Td><span style={{ fontWeight: 600 }}>{c}</span></Td>
                        <Td>{descriptionMap[c] ?? ""}</Td>
                        <Td align="right">{formatUsd(catTotal(c))}</Td>
                        {years.map((y) => <Td key={y} align="right">{formatUsd(budgetAt(c, y))}</Td>)}
                      </tr>
                    ))}
                    <SummaryRow kind="subtotal" label={C.subtotal} cells={years.map(yearSub)} total={grandSub} />
                    <SummaryRow kind="normal" label={C.indirectCosts.replace("{rate}", String(Math.round(rate * 100)))}
                      cells={years.map((y) => yearSub(y) * rate)} total={grandSub * rate} />
                    <SummaryRow kind="total" label={C.total}
                      cells={years.map((y) => yearSub(y) * (1 + rate))} total={grandSub * (1 + rate)} />
                  </tbody>
                </table>
              </>
            )}
            {hasTranche && (
              <div style={{ marginTop: hasBudget ? 22 : 0 }}>
                <SubHeading>{budgetNo}.{++sub} {P.tranches.heading}</SubHeading>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                  {/* Auto layout: the two nowrap number columns shrink to their content (1% + nowrap),
                      Tranche / Release date keep their share, Activities covered takes the rest. */}
                  <colgroup>
                    <col style={{ width: "11%" }} />
                    <col style={{ width: "14%" }} />
                    <col />
                    <col style={{ width: "1%" }} />
                    <col style={{ width: "1%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <Th align="left" nowrap>{tl.columns.amount}</Th>
                      <Th align="left" nowrap>{tl.columns.releaseDate}</Th>
                      <Th align="left">{tl.columns.activities}</Th>
                      <Th align="right" nowrap>{P.tranches.amountUsd}</Th>
                      <Th align="right" nowrap>{tl.columns.percent}</Th>
                    </tr>
                  </thead>
                  {orgs.slice(0, -1).map((org) => (
                    <tbody key={org.id} className="avoid-break" style={{ breakInside: "avoid" }}>{orgRows(org)}</tbody>
                  ))}
                  {/* Last organisation + Total stay together, so Total is never alone on a page. */}
                  <tbody className="avoid-break" style={{ breakInside: "avoid" }}>
                    {orgs.slice(-1).map((org) => orgRows(org))}
                    <tr style={TOTAL_ROW_STYLE}>
                      <td colSpan={3} style={TOTAL_CELL_STYLE}>{tl.total}</td>
                      <td style={{ ...TOTAL_CELL_STYLE, whiteSpace: "nowrap", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatUsd(grandTotal)}</td>
                      <td style={{ ...TOTAL_CELL_STYLE, whiteSpace: "nowrap", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{pct(grandTotal)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          </div>
          );
        })()}

        {/* ── Signatures ── */}
        <Section num={nextNo()} title={labels.sections.signatures}>
          <div data-block style={{ display: "flex", flexWrap: "wrap", gap: 28, marginTop: 4 }}>
            {/* Contact signatories */}
            {data.signatures.contacts.map((c, i) => (
              <SignatureBlock
                key={`app-${i}`}
                name={c.name}
                title={c.job_title}
                organisation={c.organization}
              />
            ))}
            {/* Standalone signatories */}
            {data.signatures.standaloneSignatories.map((sa, i) => (
              <SignatureBlock
                key={`sa-${i}`}
                name={sa.signee_name || null}
                title={sa.title}
                organisation={sa.organization}
              />
            ))}
            {/* CRAF'd Secretariat */}
            <SignatureBlock
              key="secretariat"
              name={null}
              title={null}
              organisation={labels.signatures.secretariatHeading}
            />
          </div>
        </Section>

      </div>
    </div>
  );
}

// ── Presentational helpers ────────────────────────────────────────────────────

function Section({ num, title, children }: { num: number; title: string; children: React.ReactNode }) {
  return (
    <div className="print-section" style={{ marginTop: 26 }}>
      <h2
        data-block
        data-keep="1"
        style={{
          fontFamily: "var(--font-roboto)", fontWeight: 700, fontSize: 17, margin: "0 0 10px",
          paddingBottom: 6, borderBottom: `2px solid ${BRAND}`,
        }}
      >
        {num}. {title}
      </h2>
      {children}
    </div>
  );
}

// One label style for every field label in the print (meta grid, partner lists,
// signature blocks): clearly darker than the muted tone and semibold, with the
// value next to it in normal weight. Subheadings ("Description", "Contacts") share
// one style too.
const LABEL_COLOR = "#374151";
const labelStyle: React.CSSProperties = { color: LABEL_COLOR, fontWeight: 600 };

function LabelText({ children }: { children: React.ReactNode }) {
  return <span style={labelStyle}>{children}</span>;
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return (
    <div data-keep="1" className="keep-with-next" style={{ fontWeight: 700, fontSize: 15, color: INK, margin: "0 0 6px" }}>
      {children}
    </div>
  );
}

// One header style and one cell style for every table in the print (Contacts, Work Plan,
// Indicators, Risk, Budget, Tranche): same padding, text aligned to the top.
const TH_STYLE: React.CSSProperties = {
  background: "#f3f4f6", color: "#374151", fontWeight: 700, fontSize: 10, textTransform: "uppercase",
  letterSpacing: 0.25, padding: "6px 8px", borderBottom: `1px solid ${LINE}`, verticalAlign: "top",
  // Headers wrap only between words, never inside one.
  overflowWrap: "normal", wordBreak: "normal", hyphens: "none",
};
const TD_STYLE: React.CSSProperties = {
  padding: "6px 8px", borderBottom: `1px solid ${LINE}`, verticalAlign: "top", overflowWrap: "break-word",
};
// Total rows (Budget and Tranche schedule): bold, darker grey than a sub-total, strong top rule.
const TOTAL_ROW_STYLE: React.CSSProperties = { background: "#e5e7eb", fontWeight: 700 };
const TOTAL_CELL_STYLE: React.CSSProperties = { ...TD_STYLE, borderTop: `2px solid #374151`, borderBottom: `1px solid ${LINE}` };

// Small inline tag for the print (same colours as the editor's Tag, smaller type and padding).
function PrintTag({ variant = "neutral", children }: { variant?: keyof typeof TAG_VARIANTS; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded border px-1 text-[9px] font-normal leading-[14px] text-crafd-grey-600 ${TAG_VARIANTS[variant]}`}>
      {children}
    </span>
  );
}

// Quarter checkbox for the workplan matrix: filled brand square when planned.
function QBox({ on, size = 11 }: { on: boolean; size?: number }) {
  return (
    <div style={{
      width: size, height: size, margin: "0 auto", borderRadius: 2,
      border: `1px solid ${on ? BRAND : "#c9c9c9"}`, background: on ? BRAND : "#ffffff",
    }} />
  );
}

function SignatureBlock({ name, title, organisation }: { name: string | null; title: string | null; organisation: string | null }) {
  const BLANK = "____________________";
  return (
    <div className="avoid-break" style={{ flex: "1 1 220px", minWidth: 220 }}>
      {/* Blank signing space — document is signed offline on the printed copy */}
      <div style={{ height: 46 }} />
      <div style={{ borderTop: `1px solid ${INK}`, paddingTop: 5 }}>
        <LabelLine label={labels.signatures.fieldName} value={name} blank={BLANK} />
        <LabelLine label={labels.signatures.fieldTitle} value={title} blank={BLANK} />
        <LabelLine label={labels.signatures.fieldOrg} value={organisation} blank={BLANK} />
        <LabelLine label={labels.printProdoc.signatureDate} value={null} blank={BLANK} />
      </div>
    </div>
  );
}

function LabelLine({ label, value, blank }: { label: string; value: string | null; blank: string }) {
  return (
    <div style={{ fontSize: 11, marginTop: 5 }}>
      <LabelText>{label}: </LabelText>
      <span style={{ color: INK, fontWeight: 400 }}>{value || blank}</span>
    </div>
  );
}

function MetaGrid({ items, cols = 3 }: { items: [string, React.ReactNode, number?][]; cols?: number }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 1, background: LINE, border: `1px solid ${LINE}` }}>
      {items.map(([label, value, span]) => (
        <div key={label} style={{ background: SOFT, padding: "8px 10px", ...(span ? { gridColumn: `span ${span}` } : {}) }}>
          <div style={{ fontSize: 11, color: LABEL_COLOR, fontWeight: 600 }}>{label}</div>
          <div style={{ fontSize: 12.5, marginTop: 2, fontWeight: 400 }}>{value}</div>
        </div>
      ))}
    </div>
  );
}

// Flexbox-based table. html2canvas ignores vertical-align on <td>, so rows use
// display:flex + alignItems:center to vertically centre every cell — including
// rows where one column wraps to multiple lines.
function Table({
  head, rows, widths, align,
}: {
  head: (string | number)[];
  rows: (React.ReactNode)[][];
  widths?: string[];
  align?: ("left" | "center" | "right")[];
}) {
  const colStyle = (i: number): React.CSSProperties =>
    widths?.[i] ? { flex: `0 0 ${widths[i]}`, maxWidth: widths[i] } : { flex: "1 1 0" };

  return (
    <div style={{ fontSize: 11 }}>
      {/* Header row */}
      <div style={{ display: "flex", alignItems: "stretch", background: "#f3f4f6", borderBottom: `1px solid ${LINE}` }}>
        {head.map((h, i) => (
          <div key={i} style={{
            ...colStyle(i), boxSizing: "border-box", padding: TH_STYLE.padding,
            textAlign: align?.[i] ?? "left", color: TH_STYLE.color, fontWeight: TH_STYLE.fontWeight,
            fontSize: TH_STYLE.fontSize, textTransform: "uppercase", letterSpacing: TH_STYLE.letterSpacing,
            overflowWrap: "normal", wordBreak: "normal",
          }}>
            {h}
          </div>
        ))}
      </div>
      {/* Body rows */}
      {rows.map((row, ri) => (
        <div key={ri} data-trow style={{ display: "flex", alignItems: "flex-start", borderBottom: `1px solid ${LINE}` }}>
          {row.map((cell, ci) => (
            <div key={ci} style={{
              ...colStyle(ci), boxSizing: "border-box", padding: TD_STYLE.padding,
              textAlign: align?.[ci] ?? "left", overflowWrap: "break-word",
            }}>
              {cell ?? "—"}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Th({ children, align = "left", width, nowrap = false }: { children: React.ReactNode; align?: "left" | "center" | "right"; width?: string; nowrap?: boolean }) {
  return <th style={{ ...TH_STYLE, textAlign: align, width, ...(nowrap ? { whiteSpace: "nowrap" } : {}) }}>{children}</th>;
}

// `plain`: short values (likelihood, impact, …) wrap between words only; other body
// cells may break a really long unbroken string (URL, email) so it can't spill over.
function Td({ children, align = "left", plain = false }: { children: React.ReactNode; align?: "left" | "center" | "right"; plain?: boolean }) {
  return <td style={{ ...TD_STYLE, textAlign: align, ...(align === "right" ? { fontVariantNumeric: "tabular-nums" } : {}), ...(plain ? { overflowWrap: "normal", padding: "6px 6px" } : {}) }}>{children}</td>;
}

// Budget summary rows. "subtotal": regular weight on light grey. "normal": looks like a category
// row (Indirect support costs). "total": bold, darker grey, 2px dark top border.
function SummaryRow({
  label, cells, total, kind,
}: {
  label: string; cells: number[]; total: number; kind: "subtotal" | "normal" | "total";
}) {
  const rowStyle: React.CSSProperties =
    kind === "total" ? TOTAL_ROW_STYLE : kind === "subtotal" ? { background: "#f3f4f6" } : {};
  const cs = kind === "total" ? TOTAL_CELL_STYLE : TD_STYLE;
  return (
    <tr style={rowStyle}>
      <td style={cs}>{label}</td>
      <td style={cs} />
      <td style={{ ...cs, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatUsd(total)}</td>
      {cells.map((v, i) => (
        <td key={i} style={{ ...cs, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatUsd(v)}</td>
      ))}
    </tr>
  );
}
