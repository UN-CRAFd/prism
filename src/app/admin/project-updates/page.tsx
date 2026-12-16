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
  ArchiveFilter, matchesArchive, type ArchiveView, type MatchMode,
} from "@/components/admin/shared";
import {
  type ReportRow,
  type Project,
  ReportStatusSelect,
  ReportProgressCell,
  ReportRowMenu,
  CreateReportForm,
  useReportCompletion,
} from "@/components/admin/report-components";
import { documentPath, firstUnlockedSection } from "@/lib/project-updates";
import { UPDATE_TYPES, updateTypeLabel, updateTypeShort } from "@/lib/update-modules";
import { updateTypesCode } from "@/lib/update-types";
import { Hint } from "@/components/ui/hint";
import { isPartnerEditable } from "@/lib/report-status";
import { reportStatusLabel } from "@/lib/status-label";
import { Tag } from "@/components/ui/tag";
import labels from "@/lib/labels";

type UpdateRow = ReportRow & { unlocked_sections?: string[] };

// Filter value for updates created before the module matrix existed (no types).
const NO_TYPE = "__none__";

// What the update covers, as the badges a report shows its type in: one per
// category the admin ticked in the module matrix, abbreviated ("BR", "NCE", …)
// with the full name on hover. An update created before the matrix existed has
// no types to show and simply reads "Update".
function typeBadges(r: UpdateRow): { text: string; title?: string }[] {
  if (!r.update_types?.length) return [{ text: labels.adminPagesProjectUpdates.updateBadge }];
  return r.update_types.map((t) => ({ text: updateTypeShort(t), title: updateTypeLabel(t) }));
}

// Type filter: no selection = everything. "any" keeps an update that carries at
// least one ticked type; "all" keeps one that carries every ticked type.
function matchesTypes(r: UpdateRow, selected: string[], match: MatchMode): boolean {
  if (selected.length === 0) return true;
  const has = (t: string) => (t === NO_TYPE ? !r.update_types?.length : (r.update_types ?? []).includes(t));
  return match === "all" ? selected.every(has) : selected.some(has);
}

// Workflow order (see lib/report-status.ts).
const STATUS_ORDER = ["Open", "Under Review", "Partner Review", "Closed"];

type SortKey =
  | "partner" | "type" | "year" | "project" | "status" | "due" | "last_edited" | "progress";

// What follows the year in the Year column. The type codes are already shown as
// badges, so a name-style index ("BR-TR-AR") adds nothing; only its running
// number ("BR-TR-AR (2)" → "(2)") does. An older free-text index is kept in
// brackets as it always was.
function yearSuffix(r: UpdateRow): string {
  const code = updateTypesCode(r.update_types);
  const index = r.update_index?.trim() ?? "";
  if (!index) return "";
  if (code && index === code) return "";
  if (code && index.startsWith(`${code} (`)) return index.slice(code.length).trim();
  return `(${index})`;
}

// Year, then the running number numerically (so "(10)" follows "(2)"), then any
// older free-text index.
function yearSortKey(r: UpdateRow): string {
  const suffix = yearSuffix(r);
  const n = /^\((\d+)\)$/.exec(suffix)?.[1];
  const rank = !suffix ? "0000" : n ? n.padStart(4, "0") : `~${suffix}`;
  return `${r.year}-${rank}`;
}

export default function ProjectUpdatesPage() {
  const t = labels.adminPagesProjectUpdates;
  const router = useRouter();
  const searchParams = useSearchParams();
  const [reports, setReports] = useState<UpdateRow[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [search, setSearch] = useState("");
  const [filterProject, setFilterProject] = useState<string[]>([]);
  const [filterPartner, setFilterPartner] = useState<string[]>([]);
  // Several types can be ticked; `typeMatch` decides whether an update needs
  // any of them (BR or NCE) or all of them (BR and NCE).
  const [filterTypes, setFilterTypes] = useState<string[]>([]);
  const [typeMatch, setTypeMatch] = useState<MatchMode>("any");
  const [filterStatus, setFilterStatus] = useState<string[]>([]);
  const [filterYear, setFilterYear] = useState<string[]>([]);
  // Documents of archived projects are hidden unless asked for (archiving is
  // done per project, on the Projects page).
  const [archiveView, setArchiveView] = useState<ArchiveView>("active");

  // Default: newest year first.
  const { sortKey, sortDir, toggle: toggleSort } = useTableSort<SortKey>("year", "desc");

  useEffect(() => {
    const projectParam = searchParams.get("project");
    if (projectParam) setFilterProject([projectParam]);
  }, [searchParams]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rRes, pRes] = await Promise.all([
        fetch("/api/reports?data_type=update"),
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

  // Completion per update (Progress column).
  const completion = useReportCompletion(reports);

  // Keep the list in step after the submission date is edited from the row menu.
  function handleDateChanged(id: number, date: string) {
    setReports((prev) => prev.map((x) => (x.id === id ? { ...x, report_submission_date: date } : x)));
  }

  // Keep the list in step after a status change from a table row.
  function handleStatusChanged(id: number, status: ReportRow["status"]) {
    setReports((prev) => prev.map((x) => (x.id === id ? { ...x, status } : x)));
  }

  const years = useMemo(
    () => Array.from(new Set(reports.map((r) => r.year))).sort((a, b) => b - a),
    [reports]
  );

  const partnerNames = useMemo(
    () => Array.from(new Set(reports.map((r) => r.partner_short_name).filter(Boolean)))
      .sort((a, b) => shortName(a).localeCompare(shortName(b))),
    [reports]
  );

  // Only offer the update types that actually occur, in matrix order.
  const typeOptions = useMemo(() => {
    const present = new Set(reports.flatMap((r) => r.update_types ?? []));
    const opts = UPDATE_TYPES.filter((t) => present.has(t.value))
      .map((t) => ({ value: t.value, label: `${t.short} · ${t.label}`, short: t.short }));
    if (reports.some((r) => !r.update_types?.length)) opts.push({ value: NO_TYPE, label: t.noTypeOption, short: t.updateBadge });
    return opts;
  }, [reports, t]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = reports.filter(
      (r) =>
        (filterProject.length === 0 || filterProject.includes(String(r.project_id))) &&
        (filterPartner.length === 0 || filterPartner.includes(r.partner_short_name)) &&
        matchesTypes(r, filterTypes, typeMatch) &&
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
          // Ordered by the matrix column order of the first type, then the rest.
          case "type": return r.update_types?.length
            ? r.update_types.map((t) => String(UPDATE_TYPES.findIndex((u) => u.value === t)).padStart(2, "0")).join(",")
            : "99";
          case "year": return yearSortKey(r);
          case "project": return r.project_title;
          case "status": return STATUS_ORDER.indexOf(r.status);
          case "due": return r.report_submission_date ?? null;
          case "last_edited": return r.last_edited ?? null;
          case "progress": return completion[r.id] ?? 0;
        }
      },
      sortDir
    );
  }, [reports, completion, search, filterProject, filterPartner, filterTypes, typeMatch, filterStatus, filterYear, archiveView, sortKey, sortDir]);

  const filtersActive =
    !!search.trim() || filterProject.length > 0 || filterPartner.length > 0 || filterTypes.length > 0 ||
    filterStatus.length > 0 || filterYear.length > 0 ||
    archiveView !== "active";

  function clearFilters() {
    setSearch("");
    setFilterProject([]);
    setFilterPartner([]);
    setFilterTypes([]);
    setFilterStatus([]);
    setFilterYear([]);
    setArchiveView("active");
  }

  const [pendingDelete, setPendingDelete] = useState<{ row: UpdateRow; title: string } | null>(null);

  function handleDelete(r: UpdateRow) {
    setPendingDelete({ row: r, title: t.deleteTitle.replace("{year}", String(r.year)).replace("{partner}", shortName(r.partner_short_name)) });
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

  // This page lists and creates; the editing happens in the editor, exactly as
  // the Reports page hands off to the report editor. Pinned by id, since several
  // updates can share a project and year.
  function updateHref(r: UpdateRow): string {
    return documentPath(
      "/admin/project-update-editor",
      { ...r, data_type: "update" },
      projectSlug(r.project_short_name, r.project_title),
      firstUnlockedSection(r.unlocked_sections)
    );
  }

  const sortProps = { sortKey, sortDir, onSort: toggleSort };

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={t.title} description={t.description}>
        {!showForm && (
          <Button size="sm" onClick={() => setShowForm(true)}>
            <Plus className="size-3.5" /> {t.newButton}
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
          value={filterTypes}
          onChange={setFilterTypes}
          allLabel={t.allTypes}
          width={150}
          options={typeOptions}
          match={typeMatch}
          onMatchChange={setTypeMatch}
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
        <ResultCount shown={filtered.length} total={reports.length} noun="update" onClear={filtersActive ? clearFilters : undefined} />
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
          dataType="update"
          onRefresh={loadData}
          title={t.newButton}
          // Unfiltered: the form matches on project + year itself, and filters
          // here must not hide a clash the database would still reject.
          existing={reports}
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
                  onClick={() => router.push(updateHref(r))}
                >
                  <TableCell className="w-10 min-w-10 max-w-10 text-right text-sm tabular-nums text-crafd-grey-600">{i + 1}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="text-xs font-semibold">
                      {shortName(r.partner_short_name)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {typeBadges(r).map((b) => (
                        <Hint key={b.text} label={b.title}>
                          <Tag>{b.text}</Tag>
                        </Hint>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="font-medium tabular-nums whitespace-nowrap">
                    {r.year}
                    {yearSuffix(r) && (
                      <span className="text-muted-foreground font-normal"> {yearSuffix(r)}</span>
                    )}
                  </TableCell>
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
        deleteItemType="project update"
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
