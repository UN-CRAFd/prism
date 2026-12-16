"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { StatusChangeDialog } from "@/components/ui/status-change-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Loader2,
  CalendarDays,
  Building2,
  Plus,
  CircleDot,
  FolderKanban,
  Tags,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { formatDate, projectSlug, timeAgo, shortName } from "@/lib/utils";
import {
  PageHeader, FilterBar, FilterMultiSelect, SearchInput, ResultCount,
  SortableHead, sortBy, useTableSort,
  ArchiveFilter, matchesArchive, type ArchiveView,
} from "@/components/admin/shared";
import {
  ReportRow,
  Project,
  ReportStatusSelect,
  ReportProgressCell,
  ReportRowMenu,
  CreateReportForm,
  useReportCompletion,
} from "@/components/admin/report-components";
import { optionItems } from "@/lib/options";
import { Hint } from "@/components/ui/hint";
import { isPartnerEditable } from "@/lib/report-status";
import { reportStatusLabel } from "@/lib/status-label";
import { Tag } from "@/components/ui/tag";
import labels from "@/lib/labels";

// Workflow order (see lib/report-status.ts).
const STATUS_ORDER = ["Open", "Under Review", "Partner Review", "Closed"];

type SortKey =
  | "partner" | "type" | "year" | "project" | "status" | "due" | "last_edited" | "progress";

export default function ReportsPage() {
  const t = labels.adminPagesReports;
  const router = useRouter();
  const searchParams = useSearchParams();
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  // Filter bar state.
  const [search, setSearch] = useState("");
  const [filterProject, setFilterProject] = useState<string[]>([]);
  const [filterPartner, setFilterPartner] = useState<string[]>([]);
  const [filterType, setFilterType] = useState<string[]>([]);
  const [filterStatus, setFilterStatus] = useState<string[]>([]);
  const [filterYear, setFilterYear] = useState<string[]>([]);
  // Documents of archived projects are hidden unless asked for (archiving is
  // done per project, on the Projects page).
  const [archiveView, setArchiveView] = useState<ArchiveView>("active");

  // Default: newest year first.
  const { sortKey, sortDir, toggle: toggleSort } = useTableSort<SortKey>("year", "desc");

  // Apply project filter from query parameter on mount
  useEffect(() => {
    const projectParam = searchParams.get("project");
    if (projectParam) {
      setFilterProject([projectParam]);
    }
  }, [searchParams]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rRes, pRes] = await Promise.all([
        fetch("/api/reports?data_type=report"),
        fetch("/api/projects"),
      ]);
      if (!rRes.ok) throw new Error(t.loadFailed);
      if (!pRes.ok) throw new Error(t.loadProjectsFailed);
      setReports(await rRes.json());
      setProjects(await pRes.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : t.unknownError);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { loadData(); }, [loadData]);

  // Completion per report (Progress column).
  const completion = useReportCompletion(reports);

  // Keep the list in step after the submission date is edited from the row menu.
  function handleDateChanged(id: number, date: string) {
    setReports((prev) => prev.map((x) => (x.id === id ? { ...x, report_submission_date: date } : x)));
  }

  // Keep the list in step after a status change from a table row.
  function handleStatusChanged(id: number, status: ReportRow["status"]) {
    setReports((prev) => prev.map((x) => (x.id === id ? { ...x, status } : x)));
  }

  // Distinct years present, for the year filter.
  const years = useMemo(
    () => Array.from(new Set(reports.map((r) => r.year))).sort((a, b) => b - a),
    [reports]
  );

  const partnerNames = useMemo(
    () => Array.from(new Set(reports.map((r) => r.partner_short_name).filter(Boolean)))
      .sort((a, b) => shortName(a).localeCompare(shortName(b))),
    [reports]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = reports.filter(
      (r) =>
        (filterProject.length === 0 || filterProject.includes(String(r.project_id))) &&
        (filterPartner.length === 0 || filterPartner.includes(r.partner_short_name)) &&
        (filterType.length === 0 || filterType.includes((r.report_type ?? "annual"))) &&
        (filterStatus.length === 0 || filterStatus.includes(r.status)) &&
        (filterYear.length === 0 || filterYear.includes(String(r.year))) &&
        matchesArchive(r.archived, archiveView) &&
        (!q ||
          [r.project_title, r.project_short_name, r.partner_short_name, r.partner_long_name, String(r.year)]
            .some((v) => v?.toLowerCase().includes(q)))
    );
    return sortBy(
      matched,
      (r) => {
        switch (sortKey) {
          case "partner": return shortName(r.partner_short_name);
          case "type": return r.report_type ?? "annual";
          case "year": return r.year;
          case "project": return r.project_title;
          case "status": return STATUS_ORDER.indexOf(r.status);
          case "due": return r.report_submission_date ?? null;
          case "last_edited": return r.last_edited ?? null;
          case "progress": return completion[r.id] ?? 0;
        }
      },
      sortDir
    );
  }, [reports, completion, search, filterProject, filterPartner, filterType, filterStatus, filterYear, archiveView, sortKey, sortDir]);

  const filtersActive =
    !!search.trim() || filterProject.length > 0 || filterPartner.length > 0 || filterType.length > 0 ||
    filterStatus.length > 0 || filterYear.length > 0 ||
    archiveView !== "active";

  function clearFilters() {
    setSearch("");
    setFilterProject([]);
    setFilterPartner([]);
    setFilterType([]);
    setFilterStatus([]);
    setFilterYear([]);
    setArchiveView("active");
  }

  const [pendingDelete, setPendingDelete] = useState<{ row: ReportRow; title: string } | null>(null);

  function handleDelete(r: ReportRow) {
    setPendingDelete({ row: r, title: t.deleteTitle.replace("{year}", String(r.year)).replace("{type}", r.report_type ?? "annual").replace("{partner}", shortName(r.partner_short_name)) });
  }

  async function applyDelete({ actorName, reason }: { actorName: string; reason: string }) {
    if (!pendingDelete) return;
    const r = pendingDelete.row;
    setPendingDelete(null);
    const res = await fetch(`/api/reports/${r.id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor_name: actorName, reason: reason || null }),
    });
    if (res.ok) loadData();
    else setError(t.deleteFailed);
  }

  function navigateToReport(r: ReportRow) {
    const slug = projectSlug(r.project_short_name, r.project_title);
    router.push(`/admin/report-editor/${slug}/${r.year}/overview`);
  }

  const sortProps = { sortKey, sortDir, onSort: toggleSort };

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={t.title} description={t.description}>
        {!showForm && (
          <Button size="sm" onClick={() => setShowForm(true)}>
            <Plus className="size-3.5" /> {t.addButton}
          </Button>
        )}
      </PageHeader>

      <FilterBar>
        <SearchInput value={search} onChange={setSearch} placeholder={t.searchPlaceholder} className="max-w-[200px]" />
        <FilterMultiSelect
          icon={FolderKanban}
          label={t.filterProject}
          value={filterProject}
          onChange={setFilterProject}
          allLabel={t.allProjects}
          width={220}
          options={projects.map((p) => ({
            value: String(p.id),
            label: p.partner_short_name ? `${shortName(p.partner_short_name)} · ${p.project_title}` : p.project_title,
          }))}
        />
        <FilterMultiSelect
          icon={Building2}
          label={t.filterPartner}
          value={filterPartner}
          onChange={setFilterPartner}
          allLabel={t.allPartners}
          width={130}
          options={partnerNames.map((n) => ({ value: n, label: shortName(n) }))}
        />
        <FilterMultiSelect
          icon={Tags}
          label={t.filterType}
          value={filterType}
          onChange={setFilterType}
          allLabel={t.allTypes}
          width={120}
          options={optionItems("reportType").map((o) => ({ value: o.value, label: o.label }))}
        />
        <FilterMultiSelect
          icon={CircleDot}
          label={t.filterWorkflow}
          value={filterStatus}
          onChange={setFilterStatus}
          allLabel={t.allWorkflows}
          width={190}
          options={STATUS_ORDER.map((s) => ({ value: s, label: reportStatusLabel(s) }))}
        />
        <FilterMultiSelect
          icon={CalendarDays}
          label={t.filterYear}
          value={filterYear}
          onChange={setFilterYear}
          allLabel={t.allYears}
          width={110}
          options={years.map((y) => ({ value: String(y), label: String(y) }))}
        />
        <ArchiveFilter value={archiveView} onChange={setArchiveView} />
        <ResultCount shown={filtered.length} total={reports.length} noun="report" onClear={filtersActive ? clearFilters : undefined} />
      </FilterBar>

      <div className="flex-1 overflow-auto px-8 py-6 space-y-8">
        {error && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        <CreateReportForm
          open={showForm}
          onClose={() => setShowForm(false)}
          projects={projects}
          dataType="report"
          onRefresh={loadData}
          title={t.createTitle}
        />

        {loading ? (
          <div className="flex items-center justify-center py-20 text-muted-foreground gap-2">
            <Loader2 className="size-4 animate-spin" /> {t.loading}
          </div>
        ) : reports.length === 0 ? (
          <div className="rounded-lg border border-dashed py-16 text-center text-sm text-muted-foreground">
            {t.empty}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed py-16 text-center text-sm text-muted-foreground">
            {t.emptyFiltered}
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 min-w-10 max-w-10 text-right">#</TableHead>
                <SortableHead label={t.colPartner} column="partner" {...sortProps} />
                <SortableHead label={t.colType} column="type" {...sortProps} />
                <SortableHead label={t.colYear} column="year" {...sortProps} />
                <SortableHead label={t.colProject} column="project" {...sortProps} />
                <SortableHead label={t.colWorkflow} column="status" {...sortProps} />
                <SortableHead label={t.colProgress} column="progress" {...sortProps} />
                <SortableHead label={t.colDue} column="due" {...sortProps} />
                <SortableHead label={t.colLastEdited} column="last_edited" {...sortProps} />
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r, i) => (
                <TableRow
                  key={r.id}
                  className={`cursor-pointer ${r.archived ? "text-muted-foreground [&_td]:opacity-70" : ""}`}
                  onClick={() => navigateToReport(r)}
                >
                  <TableCell className="w-10 min-w-10 max-w-10 text-right text-sm tabular-nums text-crafd-grey-600">{i + 1}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="text-xs font-semibold">
                      {shortName(r.partner_short_name)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Tag variant={r.report_type === "final" ? "strong" : "neutral"} className="capitalize">{r.report_type ?? "annual"}</Tag>
                  </TableCell>
                  <TableCell className="font-medium tabular-nums">{r.year}</TableCell>
                  <Tooltip delayDuration={0}>
                    <TooltipTrigger asChild>
                      <TableCell className="max-w-[260px] truncate text-sm">
                        {r.archived && (
                          <Hint label={t.archivedHint}>
                            <Badge variant="outline" className="mr-1.5 text-xs font-normal">{t.archivedBadge}</Badge>
                          </Hint>
                        )}
                        {r.project_title}
                      </TableCell>
                    </TooltipTrigger>
                    <TooltipContent>{r.project_title}</TooltipContent>
                  </Tooltip>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <ReportStatusSelect report={r} onStatusChange={handleStatusChanged} />
                  </TableCell>
                  <TableCell>
                    <ReportProgressCell pct={completion[r.id] ?? 0} open={isPartnerEditable(r.status)} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                    {r.report_submission_date ? formatDate(r.report_submission_date) : "—"}
                  </TableCell>
                  <Hint label={r.last_edited ? formatDate(r.last_edited) : undefined}>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                      {r.last_edited ? timeAgo(r.last_edited) : "—"}
                    </TableCell>
                  </Hint>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <ReportRowMenu report={r} onDelete={() => handleDelete(r)} onDateChanged={handleDateChanged} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      <StatusChangeDialog
        open={pendingDelete !== null}
        title={pendingDelete?.title ?? ""}
        confirmLabel={t.deleteConfirm}
        destructive
        deleteItemType="project report"
        requireName
        reasonPlaceholder={t.deleteReasonPlaceholder}
        fromStatus={reportStatusLabel(pendingDelete?.row.status)}
        toStatus="Deleted"
        onCancel={() => setPendingDelete(null)}
        onConfirm={applyDelete}
      />
    </div>
  );
}
