"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Download, FileText, FolderKanban, History, UserRound } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import {
  PageHeader, LoadingState, ErrorBanner, FilterBar, FilterMultiSelect, ResultCount,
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
  /** Email picked in the status-change dialog; null on older rows. */
  actor_email: string | null;
  reason: string | null;
  created_at: string;
  days_in_previous_status: number | null;
  first_entry: boolean;
  days_vs_due: number | null;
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
    C.when, C.project, C.partner, C.document, C.from, C.to, C.changedBy, C.email, C.role, C.reason,
    C.daysInPreviousStatus, C.daysVsDueDate,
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
      e.actor_email ?? "",
      e.actor_role === "admin" ? C.roleAdmin : C.rolePartner,
      e.reason ?? "",
      e.days_in_previous_status ?? "",
      e.days_vs_due ?? "",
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

  const [showProject, setShowProject] = useState(false);
  // Multi-select filters; an empty list means "all".
  const [filterProject, setFilterProject] = useState<string[]>([]);
  const [filterPartner, setFilterPartner] = useState<string[]>([]);
  const [filterDocType, setFilterDocType] = useState<string[]>([]);
  const [filterTo, setFilterTo] = useState<string[]>([]);
  const [filterBy, setFilterBy] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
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
      if (filterProject.length && !filterProject.includes(e.project_key)) return false;
      if (filterPartner.length && !filterPartner.includes(e.partner_short_name || e.partner_name || "")) return false;
      if (filterDocType.length && !filterDocType.includes(e.doc_type)) return false;
      if (filterTo.length && !filterTo.includes(statusLabel(e))) return false;
      if (filterBy.length && !filterBy.includes(e.actor_role)) return false;
      if (dateFrom || dateTo) {
        const day = localDay(e.created_at);
        if (dateFrom && day < dateFrom) return false;
        if (dateTo && day > dateTo) return false;
      }
      return true;
    });
  }, [base, filterProject, filterPartner, filterDocType, filterTo, filterBy, dateFrom, dateTo]);

  const filtersActive =
    filterProject.length > 0 || filterPartner.length > 0 || filterDocType.length > 0 ||
    filterTo.length > 0 || filterBy.length > 0 || !!dateFrom || !!dateTo;
  function clearFilters() {
    setFilterProject([]); setFilterPartner([]); setFilterDocType([]);
    setFilterTo([]); setFilterBy([]); setDateFrom(""); setDateTo("");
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
  // Any filter, sort or view change starts again on page 1.
  useEffect(() => { setPage(1); }, [sortKey, sortDir, showProject, filterProject, filterPartner, filterDocType, filterTo, filterBy, dateFrom, dateTo]);

  // 50 changes per page.
  const perPage = ROWS_PER_PAGE;
  const totalItems = sorted.length;
  const pages = Math.max(1, Math.ceil(totalItems / perPage));
  const currentPage = Math.min(page, pages);
  const startIdx = (currentPage - 1) * perPage;
  const pagedRows = sorted.slice(startIdx, startIdx + perPage);

  const F = labels.adminPagesVersionLog.filters;
  const C = labels.adminPagesVersionLog.columns;

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={labels.adminPagesVersionLog.title} description={labels.adminPagesVersionLog.description} />

      <FilterBar>
        <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={showProject}
            onChange={(e) => setShowProject(e.target.checked)}
            className="size-3.5 accent-crafd-yellow cursor-pointer"
          />
          {labels.adminPagesVersionLog.showProjectStatus}
        </label>
        <Button type="button" variant="add" size="sm" className="ml-auto gap-1" disabled={filtered.length === 0} onClick={() => downloadCsv(sorted)}>
          <Download className="size-4" /> {labels.adminPagesVersionLog.downloadCsv}
        </Button>
      </FilterBar>

      <FilterBar>
        <FilterMultiSelect icon={FolderKanban} label={F.project} value={filterProject} onChange={setFilterProject} allLabel={F.allProjects} width={200} options={projectOptions} />
        <FilterMultiSelect icon={Building2} label={F.partner} value={filterPartner} onChange={setFilterPartner} allLabel={F.allPartners} width={130} options={partnerOptions} />
        <FilterMultiSelect icon={FileText} label={F.document} value={filterDocType} onChange={setFilterDocType} allLabel={F.allDocuments} width={150} options={docTypeOptions()} />
        <FilterMultiSelect label={F.changedTo} value={filterTo} onChange={setFilterTo} allLabel={F.anyStatus} width={150} options={statusOptions} />
        <FilterMultiSelect icon={UserRound} label={F.changedBy} value={filterBy} onChange={setFilterBy} allLabel={F.anyone} width={120}
          options={[{ value: "admin", label: F.byAdmin }, { value: "partner", label: F.byPartner }]} />
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{F.dateFrom}</span>
          <DateInput className="w-[140px] [&_input]:h-8 [&_input]:text-xs" value={dateFrom} onChange={setDateFrom} />
          <span className="text-xs text-muted-foreground">{F.dateTo}</span>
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
        ) : (
          <div className="rounded-xl border overflow-x-auto">
            <Table className="table-fixed">
              <TableHeader>
                <TableRow>
                  <SortableHead<SortKey> label={C.when} column="when" sortKey={sortKey} sortDir={sortDir} onSort={toggle} className="w-[9rem] whitespace-nowrap" />
                  <SortableHead<SortKey> label={C.projectDocument} column="project" sortKey={sortKey} sortDir={sortDir} onSort={toggle} className="w-[22%] whitespace-nowrap" />
                  <TableHead className="w-[10.5rem] whitespace-nowrap">{C.statusFrom}</TableHead>
                  <TableHead className="w-[10.5rem] whitespace-nowrap">{C.statusTo}</TableHead>
                  <TableHead className="whitespace-nowrap">{C.comment}</TableHead>
                  <TableHead className="w-[11rem] whitespace-nowrap">{C.changedBy}</TableHead>
                  <SortableHead<SortKey> label={C.days} column="days" sortKey={sortKey} sortDir={sortDir} onSort={toggle} info={C.daysInfo} className="w-[4.5rem] whitespace-nowrap text-right" />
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
                      <TableCell className="py-3 whitespace-nowrap">
                        {e.from_status ? <StatusPill status={e.from_status} kind={e.entity_type} /> : <span className="text-xs text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="py-3 whitespace-nowrap"><StatusPill status={e.to_status} kind={e.entity_type} /></TableCell>
                      {/* Only CRAF'd changes carry a comment; partner submissions show nothing. */}
                      <TableCell className="py-3 whitespace-normal break-words text-xs text-muted-foreground">
                        {e.actor_role === "admin" ? e.reason : null}
                      </TableCell>
                      <TableCell className="py-3 text-xs min-w-0">
                        <Hint label={e.actor_email ? `${e.by_label} · ${e.actor_email}` : e.by_label}>
                          <div className="min-w-0">
                            <p className="truncate text-black">{e.by_label}</p>
                            {e.actor_email && <p className="truncate text-muted-foreground">{e.actor_email}</p>}
                          </div>
                        </Hint>
                      </TableCell>
                      <TableCell className="py-3 text-right text-xs tabular-nums">{e.days_in_previous_status ?? "—"}</TableCell>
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
            noun={totalItems === 1 ? labels.adminPagesVersionLog.nounChange : labels.adminPagesVersionLog.nounChanges}
            onPage={setPage}
          />
        )}
      </div>
    </div>
  );
}
