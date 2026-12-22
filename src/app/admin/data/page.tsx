"use client";

export const dynamic = "force-dynamic";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuGroup,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, TableIcon, ChevronDown, ChevronUp, Search } from "lucide-react";
import { cn, shortName, PLAIN_LINK_CLASS } from "@/lib/utils";
import { optionLabel } from "@/lib/options";
import labels from "@/lib/labels";
import {
  computeRiskLevelKey,
  reportRiskLevelInputs,
  RISK_LEVEL_COLORS,
  SCALE_COLORS,
  FALLBACK_COLORS,
  likelihoodLabel,
  impactLabel,
  riskLevelLabel,
} from "@/lib/risk";
import { formatAmount } from "@/lib/transfers";
import { statusLabel, STATUS_COLORS, type IndicatorStatus } from "@/lib/indicators";
import { ASSESSMENT_COLORS } from "@/lib/rating-colors";
import { FUNDING_TYPE_COLORS } from "@/lib/complementary";
import type { Report } from "@/lib/types";
import { Tag as TagChip } from "@/components/ui/tag";

// ── Types ──────────────────────────────────────────────────────────────────

type Section =
  | "surveys"
  | "achievements"
  | "partnerships"
  | "results"
  | "lessons"
  | "external-coverage"
  | "testimonials"
  | "risk"
  | "indicators"
  | "workplan"
  | "expenditure"
  | "transfers"
  | "complementary";

// Every section endpoint returns flat rows with the report's year/project/partner
// joined in; the extra columns differ per section (typed loosely here).
type DataRow = {
  id: number;
  year: number;
  report_id?: number;
  project_title: string;
  project_short_name: string | null;
  partner_short_name: string;
} & Record<string, unknown>;

interface CellCtx {
  expanded: (key: string) => boolean;
  toggle: (key: string) => void;
}

interface ColumnDef {
  header: string;
  headClass?: string;
  center?: boolean;
  right?: boolean;
  cell: (row: DataRow, ctx: CellCtx) => ReactNode;
}

interface SectionConfig {
  value: Section;
  label: string;
  endpoint: string;
  reportIdKey: "report_id";
  minWidth: number;
  columns: ColumnDef[];
}

// ── Shared cell helpers ──────────────────────────────────────────────────────

const DASH = <span className="text-muted-foreground">—</span>;

function ValueBadge({ value, colors }: { value: string; colors: { bg: string; text: string; border: string } }) {
  return (
    <span className={cn("inline-flex items-center justify-center rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap", colors.bg, colors.text, colors.border)}>
      {value}
    </span>
  );
}

function Tag({ value }: { value: string | null }) {
  if (!value) return DASH;
  return <TagChip>{value}</TagChip>;
}

function TruncatedCell({ text, id, expanded, onToggle, limit = 120 }: {
  text: string | null;
  id: string;
  expanded: boolean;
  onToggle: () => void;
  limit?: number;
}) {
  if (!text) return DASH;
  const truncatable = text.length > limit;
  return (
    <div>
      <p className="break-words whitespace-pre-wrap text-muted-foreground">
        {expanded || !truncatable ? text : text.slice(0, limit) + "…"}
      </p>
      {truncatable && (
        <button
          onClick={onToggle}
          className="mt-1 flex items-center gap-0.5 text-xs text-muted-foreground/60 hover:text-muted-foreground transition-colors"
        >
          {expanded
            ? <><ChevronUp className="size-3" /> {labels.adminPagesData.collapse}</>
            : <><ChevronDown className="size-3" /> {labels.adminPagesData.expand}</>}
        </button>
      )}
    </div>
  );
}

function LinksList({ raw }: { raw: string | null }) {
  if (!raw) return DASH;
  const urls = raw.split(",").map((l) => l.trim()).filter(Boolean);
  if (!urls.length) return DASH;
  return (
    <ul className="space-y-0.5">
      {urls.map((url, i) => (
        <li key={i}>
          <a href={url} target="_blank" rel="noopener noreferrer" className={cn("text-xs break-all", PLAIN_LINK_CLASS)}>
            {url}
          </a>
        </li>
      ))}
    </ul>
  );
}

const trunc = (text: unknown, key: string, ctx: CellCtx) => (
  <TruncatedCell text={(text as string | null) ?? null} id={key} expanded={ctx.expanded(key)} onToggle={() => ctx.toggle(key)} />
);

const money = (v: unknown): ReactNode => {
  const s = formatAmount(v as string | number | null);
  return s ? <span className="tabular-nums">{s}</span> : DASH;
};

const quarters = (v: unknown): ReactNode => {
  if (!Array.isArray(v) || v.length === 0) return DASH;
  return <span className="text-xs">{(v as string[]).join(", ")}</span>;
};

// A single number-ish value (indicator value or year). Empty stays blank rather
// than "—", so a paste into Excel doesn't turn the column into text.
const plainValue = (value: unknown): ReactNode => {
  if (value == null || value === "") return null;
  return <span className="tabular-nums">{String(value)}</span>;
};

// "Activity 3.1: …" from a num + text pair (either may be null).
const activityText = (num: unknown, text: unknown, withPrefix = true): string | null => {
  const n = num as string | null;
  const t = text as string | null;
  if (!n && !t) return null;
  return [n ? (withPrefix ? labels.adminPagesData.activityPrefix.replace("{num}", n) : n) : null, t].filter(Boolean).join(": ");
};

// Flatten a row's primitive values into one lowercase string for keyword search.
function rowText(row: DataRow): string {
  const parts: string[] = [];
  for (const v of Object.values(row)) {
    if (v == null) continue;
    if (Array.isArray(v)) parts.push(v.join(" "));
    else if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") parts.push(String(v));
  }
  return parts.join(" ").toLowerCase();
}

// ── Section configs ──────────────────────────────────────────────────────────

// Built at render time so the column headers pick up label overrides.
function leadCols(): ColumnDef[] {
  const d = labels.adminPagesData;
  const yearCol: ColumnDef = { header: d.columns.year, headClass: "w-14", cell: (r) => <span className="text-muted-foreground">{r.year}</span> };
  const projectCol: ColumnDef = { header: d.columns.project, headClass: "w-[130px]", cell: (r) => <p className="break-words">{(r.project_short_name as string) || r.project_title}</p> };
  const partnerCol: ColumnDef = { header: d.columns.partner, headClass: "w-[100px]", cell: (r) => <p className="break-words text-muted-foreground">{shortName(r.partner_short_name)}</p> };
  return [yearCol, projectCol, partnerCol];
}

type AdminTestimonialPhoto = {
  id: number;
  photo_link: string | null;
  photo_file_name: string | null;
  has_file: boolean;
  photo_label: string | null;
  photo_credits: string | null;
};

function TestimonialPhotosCell({ photos }: { photos: AdminTestimonialPhoto[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!photos.length) return <span className="text-muted-foreground">—</span>;
  const first = photos[0];
  const firstEl = first.photo_link
    ? <LinksList raw={first.photo_link} />
    : first.has_file
      ? <a href={`/api/testimonial-photos/${first.id}/file`} target="_blank" rel="noreferrer" className={cn("break-all", PLAIN_LINK_CLASS)}>{first.photo_file_name || labels.adminPagesData.fileFallback}</a>
      : <span className="text-muted-foreground">{first.photo_label || "—"}</span>;
  if (!expanded) {
    return (
      <div>
        {firstEl}
        {photos.length > 1 && (
          <button type="button" onClick={() => setExpanded(true)} className="text-xs text-muted-foreground hover:text-foreground block">
            {labels.adminPagesData.morePhotos.replace("{n}", String(photos.length - 1))}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {photos.map((photo) => {
        const linkEl = photo.photo_link
          ? <a href={photo.photo_link} target="_blank" rel="noreferrer" className={cn("break-all", PLAIN_LINK_CLASS)}>{photo.photo_link}</a>
          : photo.has_file
            ? <a href={`/api/testimonial-photos/${photo.id}/file`} target="_blank" rel="noreferrer" className={cn("break-all", PLAIN_LINK_CLASS)}>{photo.photo_file_name || labels.adminPagesData.fileFallback}</a>
            : <span className="text-muted-foreground">—</span>;
        const meta = [photo.photo_label, photo.photo_credits].filter(Boolean).join(" · ");
        return (
          <div key={photo.id}>
            {linkEl}
            {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
          </div>
        );
      })}
      <button type="button" onClick={() => setExpanded(false)} className="text-xs text-muted-foreground hover:text-foreground">
        {labels.adminPagesData.showLess}
      </button>
    </div>
  );
}

function sectionConfigs(): SectionConfig[] {
  const d = labels.adminPagesData;
  return [
  {
    value: "surveys", label: d.sections.surveys, endpoint: "/api/surveys", reportIdKey: "report_id", minWidth: 1000,
    columns: [
      ...leadCols(),
      { header: d.columns.category, headClass: "w-[130px]", cell: (r) => { const v = r.category as string | null; return v ? <Tag value={optionLabel("surveyCategory", v)} /> : DASH; } },
      { header: d.columns.question, headClass: "w-[260px]", cell: (r) => <p className="break-words">{r.question as string}</p> },
      {
        header: d.columns.rating, headClass: "w-[100px]", right: true, cell: (r) => {
          const a = r.assessment as number | null;
          return <div className="flex justify-end pt-0.5">{a != null ? <ValueBadge value={a === 0 ? d.notApplicable : String(a)} colors={ASSESSMENT_COLORS[a] ?? FALLBACK_COLORS} /> : DASH}</div>;
        },
      },
      { header: d.columns.context, cell: (r, ctx) => trunc(r.context, `ctx-${r.id}`, ctx) },
    ],
  },
  {
    value: "achievements", label: d.sections.achievements, endpoint: "/api/achievements", reportIdKey: "report_id", minWidth: 1100,
    columns: [
      ...leadCols(),
      { header: d.columns.achievement, headClass: "w-[30%]", cell: (r, ctx) => trunc(r.achievement, `ach-${r.id}`, ctx) },
      { header: d.columns.significance, headClass: "w-[30%]", cell: (r, ctx) => trunc(r.significance, `sig-${r.id}`, ctx) },
      { header: labels.common.columns.links, cell: (r) => <LinksList raw={r.links as string | null} /> },
    ],
  },
  {
    value: "partnerships", label: d.sections.partnerships, endpoint: "/api/partnerships", reportIdKey: "report_id", minWidth: 1000,
    columns: [
      ...leadCols(),
      { header: d.columns.partnerOrganization, headClass: "w-[160px]", cell: (r) => <p className="break-words font-medium">{(r.partner_organization as string) ?? "—"}</p> },
      { header: d.columns.resultOfPartnership, headClass: "w-[40%]", cell: (r, ctx) => trunc(r.result, `pres-${r.id}`, ctx) },
      { header: labels.common.columns.links, cell: (r) => <LinksList raw={r.links as string | null} /> },
    ],
  },
  {
    value: "results", label: d.sections.results, endpoint: "/api/results", reportIdKey: "report_id", minWidth: 1300,
    columns: [
      ...leadCols(),
      { header: d.columns.context, headClass: "w-[24%]", cell: (r, ctx) => trunc(r.context, `rctx-${r.id}`, ctx) },
      { header: d.columns.dataDrivenDecision, headClass: "w-[24%]", cell: (r, ctx) => trunc(r.data_driven_decision, `ddd-${r.id}`, ctx) },
      { header: d.columns.resultingImpact, headClass: "w-[24%]", cell: (r, ctx) => trunc(r.resulting_impact, `ri-${r.id}`, ctx) },
      { header: labels.common.columns.links, cell: (r) => <LinksList raw={r.links as string | null} /> },
    ],
  },
  {
    value: "lessons", label: d.sections.lessons, endpoint: "/api/lessons-learned", reportIdKey: "report_id", minWidth: 1000,
    columns: [
      ...leadCols(),
      { header: d.columns.category, headClass: "w-[130px]", cell: (r) => <Tag value={r.category as string | null} /> },
      { header: d.columns.lessonLearned, headClass: "w-[35%]", cell: (r, ctx) => trunc(r.lesson_learned, `ll-${r.id}`, ctx) },
      { header: d.columns.adjustmentInformed, cell: (r, ctx) => trunc(r.adjustment_informed, `ai-${r.id}`, ctx) },
    ],
  },
  {
    value: "external-coverage", label: d.sections.externalCoverage, endpoint: "/api/external-coverage", reportIdKey: "report_id", minWidth: 1200,
    columns: [
      ...leadCols(),
      { header: d.columns.type, headClass: "w-[140px]", cell: (r) => <Tag value={r.type as string | null} /> },
      { header: d.columns.description, headClass: "w-[28%]", cell: (r, ctx) => trunc(r.description, `cdesc-${r.id}`, ctx) },
      { header: d.columns.reachIndicator, headClass: "w-[20%]", cell: (r, ctx) => trunc(r.reach_indicator, `creach-${r.id}`, ctx) },
      { header: labels.common.columns.links, cell: (r) => <LinksList raw={r.links as string | null} /> },
    ],
  },
  {
    value: "testimonials", label: d.sections.testimonials, endpoint: "/api/testimonials", reportIdKey: "report_id", minWidth: 1200,
    columns: [
      ...leadCols(),
      { header: d.columns.kind, headClass: "w-[110px]", cell: (r) => <Tag value={r.kind as string | null} /> },
      { header: d.columns.quote, headClass: "w-[32%]", cell: (r, ctx) => trunc(r.quote, `quote-${r.id}`, ctx) },
      { header: d.columns.person, headClass: "w-[140px]", cell: (r) => <p className="break-words font-medium">{(r.person_name as string) || "—"}</p> },
      { header: d.columns.title, headClass: "w-[160px]", cell: (r) => <p className="break-words text-muted-foreground">{(r.person_title as string) || "—"}</p> },
      { header: d.columns.photo, cell: (r) => <TestimonialPhotosCell photos={(r.photos as AdminTestimonialPhoto[]) ?? []} /> },
    ],
  },
  {
    value: "risk", label: d.sections.risk, endpoint: "/api/risk", reportIdKey: "report_id", minWidth: 1450,
    columns: [
      ...leadCols(),
      { header: d.columns.risk, headClass: "w-[160px]", cell: (r) => <p className="break-words font-medium">{r.risk_name as string}</p> },
      {
        header: d.columns.categories, headClass: "w-[120px]", cell: (r) => {
          const c = r.risk_category as string[] | null;
          return c?.length ? <p className="break-words text-muted-foreground">{c.join(", ")}</p> : DASH;
        },
      },
      {
        header: d.columns.apprLikelihood, headClass: "w-[8.5rem] min-w-[8.5rem]", cell: (r) => {
          const v = r.likelihood as number | null;
          return <div className="flex pt-0.5">{v != null ? <ValueBadge value={likelihoodLabel(v)} colors={SCALE_COLORS[v] ?? FALLBACK_COLORS} /> : DASH}</div>;
        },
      },
      {
        header: d.columns.updLikelihood, headClass: "w-[8.5rem] min-w-[8.5rem]", cell: (r) => {
          const v = r.updated_likelihood as number | null;
          return <div className="flex pt-0.5">{v != null ? <ValueBadge value={likelihoodLabel(v)} colors={SCALE_COLORS[v] ?? FALLBACK_COLORS} /> : DASH}</div>;
        },
      },
      {
        header: d.columns.apprImpact, headClass: "w-[8.5rem] min-w-[8.5rem]", cell: (r) => {
          const v = r.impact as number | null;
          return <div className="flex pt-0.5">{v != null ? <ValueBadge value={impactLabel(v)} colors={SCALE_COLORS[v] ?? FALLBACK_COLORS} /> : DASH}</div>;
        },
      },
      {
        header: d.columns.updImpact, headClass: "w-[8.5rem] min-w-[8.5rem]", cell: (r) => {
          const v = r.updated_impact as number | null;
          return <div className="flex pt-0.5">{v != null ? <ValueBadge value={impactLabel(v)} colors={SCALE_COLORS[v] ?? FALLBACK_COLORS} /> : DASH}</div>;
        },
      },
      {
        header: d.columns.apprLevel, headClass: "w-[8.5rem] min-w-[8.5rem]", cell: (r) => {
          const key = computeRiskLevelKey(r.likelihood as number | null, r.impact as number | null);
          return <div className="flex pt-0.5">{key ? <ValueBadge value={riskLevelLabel(key)} colors={RISK_LEVEL_COLORS[key]} /> : DASH}</div>;
        },
      },
      {
        header: d.columns.updLevel, headClass: "w-[8.5rem] min-w-[8.5rem]", cell: (r) => {
          // "happened" → top of the likelihood scale × updated impact; otherwise updated × updated.
          const ul = r.updated_likelihood as number | null;
          const ui = r.updated_impact as number | null;
          const status = r.risk_status === "happened" ? "happened" : "changed";
          const { likelihood, impact } = reportRiskLevelInputs(status, ul, ui, ul, ui);
          const key = computeRiskLevelKey(likelihood, impact);
          return <div className="flex pt-0.5">{key ? <ValueBadge value={riskLevelLabel(key)} colors={RISK_LEVEL_COLORS[key]} /> : DASH}</div>;
        },
      },
      { header: d.columns.approvedMitigation, headClass: "w-[190px]", cell: (r, ctx) => trunc(r.approved_mitigation, `am-${r.id}`, ctx) },
      { header: d.columns.updatedMitigation, headClass: "w-[190px]", cell: (r, ctx) => trunc(r.updated_mitigation, `um-${r.id}`, ctx) },
      {
        header: d.columns.revision, headClass: "w-[68px]", center: true, cell: (r) => {
          const v = r.project_revision as boolean | null;
          return <div className="text-center">{v == null ? DASH : v ? <span className="text-green-600 font-medium">{d.yes}</span> : <span className="text-muted-foreground">{d.no}</span>}</div>;
        },
      },
      {
        header: d.columns.sinceLastReport, headClass: "w-[150px]", cell: (r) => {
          const v = r.risk_status as keyof typeof labels.risk.status | null;
          return v ? <span className="text-xs">{labels.risk.status[v] ?? v}</span> : DASH;
        },
      },
    ],
  },
  {
    value: "indicators", label: d.sections.indicators, endpoint: "/api/indicator-data", reportIdKey: "report_id", minWidth: 1560,
    columns: [
      ...leadCols(),
      { header: d.columns.code, headClass: "w-[70px]", cell: (r) => (r.indicator_code ? (r.indicator_code as string) : DASH) },
      { header: d.columns.indicator, headClass: "w-[200px]", cell: (r) => <p className="break-words font-medium">{r.indicator_name as string}</p> },
      { header: d.columns.category, headClass: "w-[120px]", cell: (r) => <Tag value={r.category as string | null} /> },
      // Value and year in separate columns (not "12 (2024)") so a copy into
      // Excel gives clean number columns to analyse.
      { header: labels.common.baseline, headClass: "w-[90px]", right: true, cell: (r) => plainValue(r.baseline_value) },
      { header: d.columns.baselineYear, headClass: "w-[80px]", cell: (r) => plainValue(r.baseline_year) },
      { header: d.columns.target, headClass: "w-[90px]", right: true, cell: (r) => plainValue(r.target_value) },
      { header: d.columns.targetYear, headClass: "w-[80px]", cell: (r) => plainValue(r.target_year) },
      { header: d.columns.achieved, headClass: "w-[90px]", right: true, cell: (r) => plainValue(r.achieved_value) },
      {
        header: d.columns.status, headClass: "w-[130px]", cell: (r) => {
          const s = r.status as string | null;
          return s ? <ValueBadge value={statusLabel(s)} colors={STATUS_COLORS[s as IndicatorStatus] ?? FALLBACK_COLORS} /> : DASH;
        },
      },
      { header: d.columns.description, cell: (r, ctx) => trunc(r.comment, `icom-${r.id}`, ctx) },
    ],
  },
  {
    value: "workplan", label: d.sections.workplan, endpoint: "/api/workplan", reportIdKey: "report_id", minWidth: 1400,
    columns: [
      ...leadCols(),
      { header: d.columns.objective, headClass: "w-[150px]", cell: (r) => { const t = activityText(r.objective_num, r.objective_text, false); return t ? <p className="break-words text-xs">{t}</p> : DASH; } },
      { header: d.columns.activity, headClass: "w-[24%]", cell: (r, ctx) => trunc(activityText(r.activity_num, r.activity_text), `wact-${r.id}`, ctx) },
      { header: d.columns.planned, headClass: "w-[150px]", cell: (r) => quarters(r.planned_quarters) },
      { header: d.columns.updated, headClass: "w-[150px]", cell: (r) => quarters(r.updated_quarters) },
      { header: d.columns.status, headClass: "w-[130px]", cell: (r) => <Tag value={r.status as string | null} /> },
      { header: d.columns.description, cell: (r, ctx) => trunc(r.comment, `wcom-${r.id}`, ctx) },
    ],
  },
  {
    value: "expenditure", label: d.sections.expenditure, endpoint: "/api/expenditure", reportIdKey: "report_id", minWidth: 1000,
    columns: [
      ...leadCols(),
      { header: d.columns.category, headClass: "w-[220px]", cell: (r) => <p className="break-words font-medium">{r.category_name as string}</p> },
      { header: d.columns.approvedBudget, headClass: "w-[150px]", right: true, cell: (r) => money(r.approved_amount) },
      { header: d.columns.expenditure, headClass: "w-[150px]", right: true, cell: (r) => money(r.annual_expenditure) },
      { header: d.columns.description, cell: (r, ctx) => trunc(r.comment, `ecom-${r.id}`, ctx) },
    ],
  },
  {
    value: "transfers", label: d.sections.transfers, endpoint: "/api/transfer-data", reportIdKey: "report_id", minWidth: 1100,
    columns: [
      ...leadCols(),
      { header: d.columns.organization, headClass: "w-[180px]", cell: (r) => <p className="break-words font-medium">{(r.organization_name as string) || "—"}</p> },
      { header: d.columns.type, headClass: "w-[150px]", cell: (r) => <Tag value={r.partner_type as string | null} /> },
      { header: d.columns.website, headClass: "w-[160px]", cell: (r) => <LinksList raw={r.website as string | null} /> },
      { header: d.columns.amount, headClass: "w-[120px]", right: true, cell: (r) => money(r.amount_transferred) },
      { header: d.columns.linkedActivities, cell: (r, ctx) => trunc(r.linked_activities, `tact-${r.id}`, ctx) },
    ],
  },
  {
    value: "complementary", label: d.sections.complementary, endpoint: "/api/complementary-data", reportIdKey: "report_id", minWidth: 1100,
    columns: [
      ...leadCols(),
      { header: d.columns.contributor, headClass: "w-[180px]", cell: (r) => <p className="break-words font-medium">{(r.contributor_name as string) || "—"}</p> },
      {
        header: d.columns.fundingType, headClass: "w-[130px]", cell: (r) => {
          const t = r.funding_type as string | null;
          return t ? <ValueBadge value={t} colors={FUNDING_TYPE_COLORS[t] ?? FALLBACK_COLORS} /> : DASH;
        },
      },
      { header: d.columns.website, headClass: "w-[160px]", cell: (r) => <LinksList raw={r.website as string | null} /> },
      { header: d.columns.amount, headClass: "w-[120px]", right: true, cell: (r) => money(r.contribution_amount) },
      { header: d.columns.linkedActivities, cell: (r, ctx) => trunc(r.linked_activities, `cact-${r.id}`, ctx) },
    ],
  },
  ];
}

// ── Page ───────────────────────────────────────────────────────────────────

export default function AdminFullDataPage() {
  const [section, setSection] = useState<Section>("surveys");
  const [reports, setReports] = useState<Report[]>([]);
  // Report filter: an empty selection means "all reports"; otherwise the set of
  // report ids to include. Multiple reports can be picked at once.
  const [selectedReportIds, setSelectedReportIds] = useState<string[]>([]);
  const [search, setSearch] = useState("");

  const [rows, setRows] = useState<DataRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedCells, setExpandedCells] = useState<Set<string>>(new Set());

  const d = labels.adminPagesData;
  // Built once per mount (after label overrides are applied) so memo deps stay stable.
  const configs = useMemo(() => sectionConfigs(), []);
  const config = configs.find((c) => c.value === section)!;

  function toggleCell(key: string) {
    setExpandedCells((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  useEffect(() => {
    fetch("/api/reports?data_type=report")
      .then((r) => r.json())
      .then((d) => setReports(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, []);

  // Load the selected section's rows (one fetch per section; all endpoints return
  // the full cross-report listing which we then filter client-side).
  useEffect(() => {
    const cfg = sectionConfigs().find((c) => c.value === section)!;
    setLoading(true);
    setError(null);
    setExpandedCells(new Set());
    fetch(cfg.endpoint)
      .then((r) => {
        if (!r.ok) throw new Error(labels.adminPagesData.loadFailed.replace("{section}", cfg.label));
        return r.json();
      })
      .then((d) => setRows(Array.isArray(d) ? d : []))
      .catch((e) => setError(e instanceof Error ? e.message : labels.adminPagesData.unknownError))
      .finally(() => setLoading(false));
  }, [section]);

  // Reports grouped by their project for the filter dropdown.
  const groupedReports = useMemo(() => {
    const map = new Map<number, { label: string; reports: Report[] }>();
    for (const r of reports) {
      const g = map.get(r.project_id);
      if (g) g.reports.push(r);
      else map.set(r.project_id, { label: r.project_short_name || r.project_title, reports: [r] });
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [reports]);

  function toggleReport(id: string) {
    setSelectedReportIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  // Trigger label: none → "All reports"; one → that report; many → a count.
  const reportFilterLabel = (() => {
    if (selectedReportIds.length === 0) return d.allReports;
    if (selectedReportIds.length === 1) {
      const r = reports.find((x) => String(x.id) === selectedReportIds[0]);
      return r
        ? d.reportFilterSingle.replace("{type}", r.report_type ?? "annual").replace("{year}", String(r.year)).replace("{project}", r.project_short_name || r.project_title)
        : d.oneReport;
    }
    return d.reportsSelected.replace("{n}", String(selectedReportIds.length));
  })();

  const filtered = useMemo(() => {
    let rs = rows;
    if (selectedReportIds.length > 0) {
      const reportIdKey = configs.find((c) => c.value === section)!.reportIdKey;
      const set = new Set(selectedReportIds);
      rs = rs.filter((r) => set.has(String(r[reportIdKey] ?? "")));
    }
    const q = search.trim().toLowerCase();
    if (q) rs = rs.filter((r) => rowText(r).includes(q));
    return rs;
  }, [rows, selectedReportIds, search, configs, section]);

  const ctx: CellCtx = { expanded: (k) => expandedCells.has(k), toggle: toggleCell };

  return (
    <div className="flex flex-col h-full">

      {/* Header */}
      <div className="on-dark bg-neutral-950 text-white px-8 h-32 flex items-center shrink-0">
        <div>
          <h1 className="t-title-banner">{d.title}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {d.description}
          </p>
        </div>
      </div>

      {/* Filter bar */}
      <div className="border-b px-8 py-4 flex flex-wrap items-center gap-3 shrink-0">
        {/* Section */}
        <Select value={section} onValueChange={(v) => setSection(v as Section)}>
          <SelectTrigger className="w-[220px] h-9">
            <span className="truncate">{config.label}</span>
          </SelectTrigger>
          <SelectContent>
            {configs.map((c) => (
              <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Report — multi-select, grouped by project. No selection = all reports. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="w-[280px] h-9 justify-between font-normal">
              <span className={cn("truncate", selectedReportIds.length === 0 && "text-muted-foreground")}>
                {reportFilterLabel}
              </span>
              <ChevronDown className="size-4 shrink-0 opacity-50" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-[300px] max-h-[420px] overflow-y-auto">
            <DropdownMenuCheckboxItem
              checked={selectedReportIds.length === 0}
              onCheckedChange={() => setSelectedReportIds([])}
              onSelect={(e) => e.preventDefault()}
            >
              {d.allReports}
            </DropdownMenuCheckboxItem>
            {groupedReports.map((g) => (
              <DropdownMenuGroup key={g.label}>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs text-muted-foreground font-medium">{g.label}</DropdownMenuLabel>
                {g.reports.map((r) => (
                  <DropdownMenuCheckboxItem
                    key={r.id}
                    checked={selectedReportIds.includes(String(r.id))}
                    onCheckedChange={() => toggleReport(String(r.id))}
                    onSelect={(e) => e.preventDefault()}
                    className="capitalize"
                  >
                    {d.reportOption.replace("{type}", r.report_type ?? "annual").replace("{year}", String(r.year))}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Keyword search */}
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={d.searchPlaceholder}
            className="h-9 pl-8"
          />
        </div>

        {!loading && (
          <span className="text-xs text-muted-foreground ml-auto">
            {(filtered.length === 1 ? d.entryOne : d.entryOther).replace("{n}", String(filtered.length))}
          </span>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto px-8 py-6">
        {error && (
          <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-20 text-muted-foreground gap-2">
            <Loader2 className="size-4 animate-spin" /> {d.fetching}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
            <TableIcon className="size-8 opacity-30" />
            <p className="text-sm">
              {search.trim() || selectedReportIds.length > 0 ? d.noMatches : d.noData}
            </p>
          </div>
        ) : (
          <div className="rounded-lg border overflow-hidden">
            <Table className="table-fixed" style={{ minWidth: config.minWidth }}>
              <TableHeader>
                <TableRow>
                  {config.columns.map((col, i) => (
                    <TableHead key={i} className={cn(col.headClass, col.center && "text-center", col.right && "text-right")}>
                      {col.header}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((row) => (
                  <TableRow key={row.id}>
                    {config.columns.map((col, i) => (
                      <TableCell key={i} className={cn("text-sm align-top overflow-hidden whitespace-normal", col.center && "text-center", col.right && "text-right")}>
                        {col.cell(row, ctx)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
