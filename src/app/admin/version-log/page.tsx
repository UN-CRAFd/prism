"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Building2, ChevronDown, ChevronRight, Download, FileText, FolderKanban, History, Flag, UserRound } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import {
  PageHeader, LoadingState, ErrorBanner, FilterBar, FilterSelect, ResultCount, ALL,
  SortableHead, sortBy, useTableSort,
} from "@/components/admin/shared";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Hint } from "@/components/ui/hint";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { reportStatusStyle } from "@/lib/reports";
import { documentStatusLabel } from "@/lib/status-label";
import { shortName } from "@/lib/utils";
import labels from "@/lib/labels";

type DocType = "prodoc" | "annual" | "final" | "report" | "update" | "project" | "partner";

interface Entry {
  id: number;
  entity_type: "report" | "prodoc" | "project" | "partner" | "update";
  entity_id: number;
  project_id: number | null;
  /** Id while the project exists, else its stored title: groups a deleted project's rows. */
  project_key: string;
  project_deleted: boolean;
  project_title: string;
  project_short_name: string | null;
  mptfo_project_number: string | null;
  partner_short_name: string | null;
  partner_name: string | null;
  document_label: string;
  doc_type: DocType;
  doc_year: number | null;
  from_status: string | null;
  to_status: string;
  actor_role: "admin" | "partner";
  by_label: string;
  reason: string | null;
  created_at: string;
  days_in_previous_status: number | null;
  first_entry: boolean;
  days_vs_due: number | null;
  flag_no_note: boolean;
  flag_on_behalf: boolean;
  flag_late: number | null;
}

// A function (not a constant) so the labels are read at render time.
const docTypeOptions = () => {
  const T = labels.adminPagesVersionLog.docTypes;
  return [
    { value: "prodoc", label: T.prodoc },
    { value: "annual", label: T.annual },
    { value: "final", label: T.final },
    { value: "update", label: T.update },
    { value: "partner", label: T.partner },
  ];
};

const ROWS_PER_PAGE = 50;
const PROJECTS_PER_PAGE = 10;

const dayCount = (n: number) =>
  (n === 1 ? labels.adminPagesVersionLog.dayOne : labels.adminPagesVersionLog.dayOther).replace("{count}", String(n));
const changeCount = (n: number) =>
  (n === 1 ? labels.adminPagesVersionLog.changeOne : labels.adminPagesVersionLog.changeOther).replace("{count}", String(n));

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatDate(d)} ${hh}:${mm}`;
}

const localDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function flagLabels(e: Entry): { text: string; tone: "red" | "yellow" }[] {
  const out: { text: string; tone: "red" | "yellow" }[] = [];
  const L = labels.adminPagesVersionLog.flags;
  if (e.flag_late != null) out.push({ text: L.late.replace("{days}", dayCount(e.flag_late)), tone: "red" });
  if (e.flag_on_behalf) out.push({ text: L.onBehalf, tone: "yellow" });
  if (e.flag_no_note) out.push({ text: L.noNote, tone: "yellow" });
  return out;
}

function daysText(e: Entry): string | null {
  const d = e.days_in_previous_status;
  if (d == null) return null;
  const L = labels.adminPagesVersionLog.timing;
  if (e.first_entry) return d === 0 ? L.sameDayAsCreation : L.afterCreation.replace("{days}", dayCount(d));
  return d === 0 ? L.sameDayAsPrevious : L.inPreviousStatus.replace("{days}", dayCount(d));
}

function dueText(e: Entry): string | null {
  if (e.days_vs_due == null || e.to_status !== "Under Review") return null;
  const L = labels.adminPagesVersionLog.timing;
  if (e.days_vs_due === 0) return L.onDueDate;
  return e.days_vs_due < 0
    ? L.earlyVsDue.replace("{days}", dayCount(-e.days_vs_due))
    : L.lateVsDue.replace("{days}", dayCount(e.days_vs_due));
}

function StatusPill({ status, kind }: { status: string; kind: Entry["entity_type"] }) {
  const deleted = status === "Deleted";
  return (
    <span className={cn(
      "inline-flex items-center rounded border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
      deleted ? "border-red-200 bg-red-50 text-red-700" : reportStatusStyle(status)
    )}>
      {/* Project status changes (e.g. Ongoing → Closed) are a different list — show raw. */}
      {kind === "project" || kind === "partner" || deleted ? status : documentStatusLabel(kind, status)}
    </span>
  );
}

function Change({ e }: { e: Entry }) {
  return (
    <div className="flex items-center gap-1.5 whitespace-nowrap">
      {e.from_status && (
        <>
          <StatusPill status={e.from_status} kind={e.entity_type} />
          <ArrowRight className="size-3.5 text-muted-foreground shrink-0" />
        </>
      )}
      <StatusPill status={e.to_status} kind={e.entity_type} />
    </div>
  );
}

function FlagChips({ e }: { e: Entry }) {
  const flags = flagLabels(e);
  if (flags.length === 0) return null;
  return (
    <>
      {flags.map((f) => (
        <span
          key={f.text}
          className={cn(
            "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
            f.tone === "red"
              ? "border-red-200 bg-red-50 text-red-700"
              : "border-crafd-yellow-300 bg-crafd-yellow-100 text-crafd-yellow-900"
          )}
        >
          {f.text}
        </span>
      ))}
    </>
  );
}

// Order of a project's documents: ProDoc, then reports by year, then updates, then project status.
const docRank = (e: Entry) => (e.doc_type === "prodoc" ? 0 : e.doc_type === "update" ? 2 : e.doc_type === "project" ? 3 : 1);

interface DocGroup { key: string; label: string; rank: number; year: number; entries: Entry[] }
interface ProjectGroup { id: string; deleted: boolean; title: string; partner: string; mptfo: string | null; latest: number; docs: DocGroup[]; count: number }

function groupByProject(entries: Entry[]): ProjectGroup[] {
  const projects = new Map<string, ProjectGroup>();
  for (const e of entries) {
    let p = projects.get(e.project_key);
    if (!p) {
      p = {
        id: e.project_key,
        deleted: e.project_deleted,
        title: e.project_short_name || e.project_title,
        partner: shortName(e.partner_short_name) || e.partner_name || "",
        mptfo: e.mptfo_project_number,
        latest: 0,
        docs: [],
        count: 0,
      };
      projects.set(e.project_key, p);
    }
    p.latest = Math.max(p.latest, new Date(e.created_at).getTime());
    p.count++;
    const key = `${e.entity_type}-${e.entity_id}`;
    let d = p.docs.find((x) => x.key === key);
    if (!d) {
      d = { key, label: e.document_label, rank: docRank(e), year: e.doc_year ?? 0, entries: [] };
      p.docs.push(d);
    }
    d.entries.push(e);
  }
  const out = [...projects.values()];
  for (const p of out) {
    p.docs.sort((a, b) => a.rank - b.rank || a.year - b.year || a.label.localeCompare(b.label));
    for (const d of p.docs) d.entries.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.id - b.id);
  }
  return out.sort((a, b) => b.latest - a.latest);
}

function statusText(e: Entry, status: string): string {
  return e.entity_type === "project" || e.entity_type === "partner" || status === "Deleted"
    ? status
    : documentStatusLabel(e.entity_type, status);
}

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(rows: Entry[]) {
  const C = labels.adminPagesVersionLog.csv;
  const header = [
    C.when, C.project, C.partner, C.document, C.from, C.to, C.changedBy, C.role, C.reason,
    C.daysInPreviousStatus, C.daysVsDueDate, C.flags,
  ];
  const lines = rows.map((e) =>
    [
      fmtDateTime(e.created_at),
      e.entity_type === "partner" ? (e.partner_name ?? e.partner_short_name ?? "") : e.project_title,
      e.partner_name ?? e.partner_short_name ?? "",
      e.document_label,
      e.from_status ? statusText(e, e.from_status) : "",
      statusText(e, e.to_status),
      e.by_label,
      e.actor_role === "admin" ? C.roleAdmin : C.rolePartner,
      e.reason ?? "",
      e.days_in_previous_status ?? "",
      e.days_vs_due ?? "",
      flagLabels(e).map((f) => f.text).join("; "),
    ].map(csvCell).join(",")
  );
  const blob = new Blob(["﻿" + [header.map(csvCell).join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "version-log.csv";
  a.click();
  URL.revokeObjectURL(url);
}

type SortKey = "when" | "project" | "days";

// 1 … 4 5 [6] 7 8 … 20
function pageList(page: number, total: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set([1, total, page - 1, page, page + 1]);
  const nums = [...set].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
}

function Pagination({
  page, pages, from, to, total, noun, onPage,
}: {
  page: number; pages: number; from: number; to: number; total: number; noun: string; onPage: (p: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
      <p className="text-xs text-muted-foreground tabular-nums">
        {labels.adminPagesVersionLog.showing
          .replace("{from}", from.toLocaleString())
          .replace("{to}", to.toLocaleString())
          .replace("{total}", total.toLocaleString())
          .replace("{noun}", noun)}
      </p>
      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>{labels.adminPagesVersionLog.previous}</Button>
          {pageList(page, pages).map((n, i) =>
            n === "…" ? (
              <span key={`e${i}`} className="px-1 text-xs text-muted-foreground">…</span>
            ) : (
              <Button
                key={n}
                type="button"
                variant="outline"
                size="sm"
                aria-current={n === page ? "page" : undefined}
                onClick={() => onPage(n)}
                className={cn("min-w-8 tabular-nums", n === page && "border-crafd-yellow bg-crafd-yellow-400 font-semibold hover:bg-crafd-yellow-400")}
              >
                {n}
              </Button>
            )
          )}
          <Button type="button" variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>{labels.adminPagesVersionLog.next}</Button>
        </div>
      )}
    </div>
  );
}

export default function VersionLogPage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [view, setView] = useState<"project" | "all">("all");
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [showProject, setShowProject] = useState(false);
  const [filterProject, setFilterProject] = useState(ALL);
  const [filterPartner, setFilterPartner] = useState(ALL);
  const [filterDocType, setFilterDocType] = useState(ALL);
  const [filterTo, setFilterTo] = useState(ALL);
  const [filterBy, setFilterBy] = useState(ALL);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  // Project cards are expanded by default; this holds the ones the user collapsed.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const { sortKey, sortDir, toggle } = useTableSort<SortKey>("when", "desc");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/version-log");
      if (!res.ok) throw new Error(labels.adminPagesVersionLog.loadFailed);
      setEntries(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.adminPagesVersionLog.unknownError);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Automatic project-status changes are hidden (and not counted) unless asked for.
  // Deletions are always shown.
  const base = useMemo(
    () => (showProject ? entries : entries.filter((e) => e.entity_type !== "project" || e.to_status === "Deleted")),
    [entries, showProject]
  );

  const projectOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of base) if (e.entity_type !== "partner") m.set(e.project_key, (e.project_short_name || e.project_title) + (e.project_deleted ? ` ${labels.adminPagesVersionLog.deleted}` : ""));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }));
  }, [base]);
  const partnerOptions = useMemo(
    () => {
      // Partners of deleted projects only have a stored name, so key on short name, else name.
      const m = new Map<string, string>();
      for (const e of base) {
        const key = e.partner_short_name || e.partner_name;
        if (key) m.set(key, e.partner_short_name ? shortName(e.partner_short_name) : key);
      }
      return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }));
    },
    [base]
  );
  // One option per label ("Approved" is both the ProDoc value and the report "Closed" value);
  // picking a label matches every status value that shows it.
  const statusLabel = (e: Entry) => statusText(e, e.to_status);
  const statusOptions = useMemo(
    () => [...new Set(base.map(statusLabel))].sort().map((v) => ({ value: v, label: v })),
    [base]
  );

  const filtered = useMemo(() => {
    return base.filter((e) => {
      if (filterProject !== ALL && e.project_key !== filterProject) return false;
      if (filterPartner !== ALL && (e.partner_short_name || e.partner_name) !== filterPartner) return false;
      if (filterDocType !== ALL && e.doc_type !== filterDocType) return false;
      if (filterTo !== ALL && statusLabel(e) !== filterTo) return false;
      if (filterBy !== ALL && e.actor_role !== filterBy) return false;
      if (dateFrom || dateTo) {
        const day = localDay(e.created_at);
        if (dateFrom && day < dateFrom) return false;
        if (dateTo && day > dateTo) return false;
      }
      if (flaggedOnly && flagLabels(e).length === 0) return false;
      return true;
    });
  }, [base, filterProject, filterPartner, filterDocType, filterTo, filterBy, dateFrom, dateTo, flaggedOnly]);

  const filtersActive =
    flaggedOnly || filterProject !== ALL || filterPartner !== ALL || filterDocType !== ALL ||
    filterTo !== ALL || filterBy !== ALL || !!dateFrom || !!dateTo;
  function clearFilters() {
    setFlaggedOnly(false); setFilterProject(ALL); setFilterPartner(ALL); setFilterDocType(ALL);
    setFilterTo(ALL); setFilterBy(ALL); setDateFrom(""); setDateTo("");
  }

  const sorted = useMemo(
    () =>
      sortBy(
        filtered,
        (e) =>
          sortKey === "when" ? new Date(e.created_at).getTime()
          : sortKey === "project" ? (e.project_short_name || e.project_title)
          : e.days_in_previous_status,
        sortDir
      ),
    [filtered, sortKey, sortDir]
  );
  // Partner-only entries have no project, so the by-project view skips them.
  const projects = useMemo(() => groupByProject(filtered.filter((e) => e.entity_type !== "partner")), [filtered]);

  // Any filter, sort or view change starts again on page 1.
  useEffect(() => { setPage(1); }, [view, sortKey, sortDir, showProject, filterProject, filterPartner, filterDocType, filterTo, filterBy, dateFrom, dateTo, flaggedOnly]);

  // 50 changes per page in the table; 10 whole projects per page in the project view
  // (a project's timeline is never split across pages).
  const perPage = view === "all" ? ROWS_PER_PAGE : PROJECTS_PER_PAGE;
  const totalItems = view === "all" ? sorted.length : projects.length;
  const pages = Math.max(1, Math.ceil(totalItems / perPage));
  const currentPage = Math.min(page, pages);
  const startIdx = (currentPage - 1) * perPage;
  const pagedRows = sorted.slice(startIdx, startIdx + ROWS_PER_PAGE);
  const pagedProjects = projects.slice(startIdx, startIdx + PROJECTS_PER_PAGE);

  function toggleProject(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  const isOpen = (id: string) => !collapsed.has(id);

  const flagsInTable = (e: Entry) => <div className="flex flex-wrap gap-1"><FlagChips e={e} /></div>;

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={labels.adminPagesVersionLog.title} description={labels.adminPagesVersionLog.description} />

      <FilterBar>
        <div className="flex items-center rounded-md border overflow-hidden text-xs">
          {([["all", labels.adminPagesVersionLog.viewAll], ["project", labels.adminPagesVersionLog.viewByProject]] as const).map(([v, label], i) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={cn(
                "px-3 py-1.5 transition-colors cursor-pointer",
                i > 0 && "border-l",
                view === v ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:bg-muted/50"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={flaggedOnly}
          onClick={() => setFlaggedOnly((v) => !v)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors cursor-pointer",
            flaggedOnly ? "border-crafd-yellow bg-crafd-yellow-400 font-semibold text-black" : "text-muted-foreground hover:bg-muted/50"
          )}
        >
          <Flag className="size-3.5" /> {labels.adminPagesVersionLog.flaggedOnly}
        </button>
        <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={showProject}
            onChange={(e) => setShowProject(e.target.checked)}
            className="size-3.5 accent-crafd-yellow cursor-pointer"
          />
          {labels.adminPagesVersionLog.showProjectStatus}
        </label>
        <Button type="button" variant="add" size="sm" className="ml-auto gap-1" disabled={filtered.length === 0} onClick={() => downloadCsv(view === "all" ? sorted : filtered)}>
          <Download className="size-4" /> {labels.adminPagesVersionLog.downloadCsv}
        </Button>
      </FilterBar>

      <FilterBar>
        <FilterSelect icon={FolderKanban} label={labels.adminPagesVersionLog.filters.project} value={filterProject} onChange={setFilterProject} allLabel={labels.adminPagesVersionLog.filters.allProjects} width={200} options={projectOptions} />
        <FilterSelect icon={Building2} label={labels.adminPagesVersionLog.filters.partner} value={filterPartner} onChange={setFilterPartner} allLabel={labels.adminPagesVersionLog.filters.allPartners} width={130} options={partnerOptions} />
        <FilterSelect icon={FileText} label={labels.adminPagesVersionLog.filters.document} value={filterDocType} onChange={setFilterDocType} allLabel={labels.adminPagesVersionLog.filters.allDocuments} width={150} options={docTypeOptions()} />
        <FilterSelect label={labels.adminPagesVersionLog.filters.changedTo} value={filterTo} onChange={setFilterTo} allLabel={labels.adminPagesVersionLog.filters.anyStatus} width={150} options={statusOptions} />
        <FilterSelect icon={UserRound} label={labels.adminPagesVersionLog.filters.changedBy} value={filterBy} onChange={setFilterBy} allLabel={labels.adminPagesVersionLog.filters.anyone} width={120}
          options={[{ value: "admin", label: labels.adminPagesVersionLog.filters.byAdmin }, { value: "partner", label: labels.adminPagesVersionLog.filters.byPartner }]} />
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{labels.adminPagesVersionLog.filters.dateFrom}</span>
          <DateInput className="w-[140px] [&_input]:h-8 [&_input]:text-xs" value={dateFrom} onChange={setDateFrom} />
          <span className="text-xs text-muted-foreground">{labels.adminPagesVersionLog.filters.dateTo}</span>
          <DateInput className="w-[140px] [&_input]:h-8 [&_input]:text-xs" value={dateTo} onChange={setDateTo} />
        </div>
        <ResultCount shown={filtered.length} total={base.length} noun={labels.adminPagesVersionLog.resultNoun} onClear={filtersActive ? clearFilters : undefined} />
      </FilterBar>

      <div className="flex-1 overflow-auto px-8 py-6 space-y-3">
        {error && <ErrorBanner message={error} />}

        {loading ? (
          <LoadingState />
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed py-16 text-center text-sm text-muted-foreground">
            <History className="size-5 mx-auto mb-2 opacity-40" />
            {base.length === 0 ? labels.adminPagesVersionLog.emptyNone : labels.adminPagesVersionLog.emptyFiltered}
          </div>
        ) : view === "project" ? (
          pagedProjects.map((p) => (
            <div key={p.id} className="rounded-xl border bg-card overflow-hidden">
              <button
                type="button"
                onClick={() => toggleProject(p.id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40 transition-colors cursor-pointer"
              >
                {isOpen(p.id) ? <ChevronDown className="size-4 text-muted-foreground shrink-0" /> : <ChevronRight className="size-4 text-muted-foreground shrink-0" />}
                <div className="min-w-0 flex-1">
                  <Hint label={p.title}>
                    <p className="text-sm font-semibold truncate">
                      {p.title}
                      {p.deleted && <span className="ml-1.5 font-normal text-muted-foreground">{labels.adminPagesVersionLog.deleted}</span>}
                    </p>
                  </Hint>
                  <p className="text-xs text-muted-foreground truncate">
                    {[p.partner, p.mptfo ? labels.adminPagesVersionLog.mptfo.replace("{number}", p.mptfo) : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <span className="text-xs text-muted-foreground shrink-0 tabular-nums">
                  {labels.adminPagesVersionLog.projectSummary
                    .replace("{changes}", changeCount(p.count))
                    .replace("{date}", formatDate(new Date(p.latest)))}
                </span>
              </button>

              {isOpen(p.id) && (
                <div className="border-t px-4 py-4 space-y-5">
                  {p.docs.map((d) => (
                    <div key={d.key}>
                      <p className="text-sm font-medium mb-2">{d.label}</p>
                      <ol className="ml-1.5 border-l-2 border-crafd-grey-100 space-y-4">
                        {d.entries.map((e) => {
                          const days = daysText(e);
                          const due = dueText(e);
                          return (
                            <li key={e.id} className="relative pl-5">
                              <span className="absolute -left-[5px] top-1.5 size-2 rounded-full bg-crafd-grey-400" />
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="text-xs text-muted-foreground tabular-nums">{fmtDateTime(e.created_at)}</span>
                                <Change e={e} />
                                <span className="text-xs text-muted-foreground">{labels.adminPagesVersionLog.by.replace("{name}", e.by_label)}</span>
                                <FlagChips e={e} />
                              </div>
                              {e.reason && <p className="mt-1 text-xs italic text-muted-foreground">{e.reason}</p>}
                              {(days || due) && (
                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                  {[days, due].filter(Boolean).join(" · ")}
                                </p>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))
        ) : (
          <div className="rounded-xl border overflow-x-auto">
            <Table className="min-w-[1000px] table-fixed">
              <TableHeader>
                <TableRow>
                  <SortableHead<SortKey> label={labels.adminPagesVersionLog.columns.when} column="when" sortKey={sortKey} sortDir={sortDir} onSort={toggle} className="w-[9.5rem]" />
                  <SortableHead<SortKey> label={labels.adminPagesVersionLog.columns.projectDocument} column="project" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                  <TableHead className="w-[21rem]">{labels.adminPagesVersionLog.columns.change}</TableHead>
                  <TableHead className="w-[10rem]">{labels.adminPagesVersionLog.columns.by}</TableHead>
                  <SortableHead<SortKey> label={labels.adminPagesVersionLog.columns.days} column="days" sortKey={sortKey} sortDir={sortDir} onSort={toggle} info={labels.adminPagesVersionLog.columns.daysInfo} className="w-[5rem] text-right" />
                  <TableHead className="w-[13rem]">{labels.adminPagesVersionLog.columns.flags}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedRows.map((e) => {
                  const isPartner = e.entity_type === "partner";
                  const title = isPartner ? (e.partner_name ?? e.partner_short_name ?? "") : e.project_short_name || e.project_title;
                  return (
                    <TableRow key={e.id}>
                      <TableCell className="py-3 text-xs tabular-nums text-muted-foreground whitespace-nowrap">{fmtDateTime(e.created_at)}</TableCell>
                      <TableCell className="py-3 min-w-0">
                        <Hint label={isPartner ? title : e.project_title}>
                          <p className="truncate text-sm font-medium">
                            {title}
                            {(e.project_deleted || isPartner) && <span className="ml-1.5 font-normal text-muted-foreground">{labels.adminPagesVersionLog.deleted}</span>}
                          </p>
                        </Hint>
                        <p className="truncate text-xs text-muted-foreground">
                          {isPartner ? labels.adminPagesVersionLog.partnerRow : [e.document_label, e.partner_short_name ? shortName(e.partner_short_name) : e.partner_name].filter(Boolean).join(" · ")}
                        </p>
                      </TableCell>
                      <TableCell className="py-3">
                        <Change e={e} />
                        {e.reason && <p className="mt-1 whitespace-normal text-[11px] italic text-muted-foreground">{e.reason}</p>}
                      </TableCell>
                      <TableCell className="py-3 whitespace-normal text-xs">{e.by_label}</TableCell>
                      <TableCell className="py-3 text-right text-xs tabular-nums">{e.days_in_previous_status ?? "—"}</TableCell>
                      <TableCell className="py-3 whitespace-normal">{flagsInTable(e)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {!loading && filtered.length > 0 && (
          <Pagination
            page={currentPage}
            pages={pages}
            from={startIdx + 1}
            to={Math.min(startIdx + perPage, totalItems)}
            total={totalItems}
            noun={
              view === "all"
                ? (totalItems === 1 ? labels.adminPagesVersionLog.nounChange : labels.adminPagesVersionLog.nounChanges)
                : (totalItems === 1 ? labels.adminPagesVersionLog.nounProject : labels.adminPagesVersionLog.nounProjects)
            }
            onPage={setPage}
          />
        )}
      </div>
    </div>
  );
}
