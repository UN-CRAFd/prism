"use client";

export const dynamic = "force-dynamic";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Plus, Target, ArchiveRestore, Layers } from "lucide-react";
import {
  Dash, Field, ViewToggle, LoadingState, ErrorBanner, FormShell, RowActions, PageHeader, HoverActions,
} from "@/components/admin/shared";
import { CYCLE_KEYS, cycleLabel, DEFAULT_CYCLE, formatIndicatorCode } from "@/lib/indicators";
import { optionValues } from "@/lib/options";
import labels from "@/lib/labels";
import { Hint } from "@/components/ui/hint";
import { Tag } from "@/components/ui/tag";
import { SettingsLockProvider, SettingsLockNotice, LockedRegion, useSettingsLocked } from "@/components/admin/settings-lock";

interface IndicatorUsage {
  report_id: number;
  year: number;
  project_short_name: string | null;
  project_title: string;
}

interface Indicator {
  id: number;
  name: string;
  description: string | null;
  means_of_verification: string | null;
  category: string | null;
  cycle: string | null;
  is_standard: boolean;
  code_number?: number | null;
  usage_project_count?: number;
  archived_at: string | null;
  usage: IndicatorUsage[];
}

function UsageBadges({ usage }: { usage: IndicatorUsage[] }) {
  const t = labels.adminPagesIndicators;
  if (usage.length === 0) {
    return <span className="text-xs italic text-muted-foreground">{t.noLongerUsed}</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-xs text-muted-foreground">{t.stillUsedIn}</span>
      {usage.map((u, i) => (
        <Badge key={`${u.report_id ?? i}-${u.project_short_name ?? u.project_title}`} variant="outline" className="text-xs font-normal">
          {(u.project_short_name || u.project_title)} · {u.year}
        </Badge>
      ))}
    </div>
  );
}

const NONE = "none";

function IndicatorsPageInner() {
  const t = labels.adminPagesIndicators;
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "grid">("list");
  const [showArchived, setShowArchived] = useState(false);
  const [kindFilter, setKindFilter] = useState<"standard" | "custom" | "all">("standard");

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [cycle, setCycle] = useState<string>(DEFAULT_CYCLE);
  const [description, setDescription] = useState("");
  const [mov, setMov] = useState("");
  const [isStandard, setIsStandard] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (kindFilter !== "all") params.set("kind", kindFilter);
      if (showArchived) params.set("include_archived", "1");
      const res = await fetch(`/api/indicators?${params.toString()}`);
      if (!res.ok) throw new Error(t.fetchFailed);
      setIndicators(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : t.unknownError);
    } finally {
      setLoading(false);
    }
  }, [showArchived, kindFilter, t]);

  useEffect(() => { load(); }, [load]);

  // Group indicators by category, sorted alphabetically.
  const grouped = useMemo(() => {
    const map = new Map<string, Indicator[]>();
    for (const ind of indicators) {
      const cat = ind.category || t.noCategory;
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(ind);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [indicators, t]);

  function resetForm() {
    setName(""); setCategory(""); setCycle(DEFAULT_CYCLE); setDescription(""); setMov("");
    setIsStandard(true);
    setEditId(null); setShowForm(false); setFormError(null);
  }

  function startEdit(ind: Indicator) {
    setName(ind.name);
    setCategory(ind.category || "");
    setCycle(ind.cycle || DEFAULT_CYCLE);
    setDescription(ind.description || "");
    setMov(ind.means_of_verification || "");
    setIsStandard(ind.is_standard);
    setEditId(ind.id); setShowForm(true); setFormError(null);
  }

  async function handleSubmit() {
    if (!name.trim()) { setFormError(t.nameRequired); return; }
    setSaving(true); setFormError(null);
    try {
      const body = {
        name: name.trim(),
        category: category === NONE ? null : category,
        cycle: cycle,
        description: description.trim() || null,
        means_of_verification: mov.trim() || null,
        // For new indicators, always standard (this page is the CRAF'd library).
        // For edits, use the current checkbox value so admins can reclassify.
        is_standard: editId ? isStandard : true,
      };
      const res = await fetch(
        editId ? `/api/indicators/${editId}` : "/api/indicators",
        { method: editId ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      );
      if (!res.ok) { const err = await res.json(); throw new Error(err.error || t.saveFailed); }
      resetForm(); load();
    } catch (e) { setFormError(e instanceof Error ? e.message : t.unknownError); }
    finally { setSaving(false); }
  }

  const confirm = useConfirm();
  const locked = useSettingsLocked();

  async function handleArchive(ind: Indicator) {
    const used = ind.usage.length > 0;
    const message = used
      ? t.archiveConfirm
      : t.deleteConfirm;
    if (!await confirm({ message })) return;
    const res = await fetch(`/api/indicators/${ind.id}`, { method: "DELETE" });
    if (!res.ok) { const err = await res.json(); alert(err.error || t.removeFailed); return; }
    load();
  }

  async function handleRestore(id: number) {
    const res = await fetch(`/api/indicators/${id}?restore=1`, { method: "DELETE" });
    if (!res.ok) { const err = await res.json(); alert(err.error || t.restoreFailed); return; }
    load();
  }

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={t.title} description={t.description}>
        <label className="flex items-center gap-2 text-xs text-muted-foreground mr-2 cursor-pointer">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="size-3.5 rounded" />
          {t.showArchived}
        </label>
        <div className="inline-flex rounded-md border text-xs divide-x overflow-hidden mr-1">
          {(["standard", "custom", "all"] as const).map((k) => (
            <button
              key={k}
              onClick={() => setKindFilter(k)}
              className={`px-2.5 py-1 transition-colors ${kindFilter === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/50"}`}
            >
              {k === "standard" ? t.kindStandard : k === "custom" ? t.kindCustom : t.kindAll}
            </button>
          ))}
        </div>
        <ViewToggle view={view} onChange={setView} />
        {!showForm && (
          <Button size="sm" onClick={() => { resetForm(); setShowForm(true); }} disabled={locked}>
            <Plus className="size-3.5" /> {labels.adminEditor.addIndicator}
          </Button>
        )}
      </PageHeader>

      <div className="flex-1 overflow-auto px-8 py-6">
        <SettingsLockNotice className="mb-4" />
        {error && <ErrorBanner message={error} />}
        <LockedRegion>

        {showForm && (
          <FormShell
            title={editId ? t.editTitle : t.newTitle}
            onClose={resetForm}
            error={formError}
            saving={saving}
            editMode={!!editId}
            onCancel={resetForm}
            onSubmit={handleSubmit}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label={labels.indicators.columns.indicator} required>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={labels.placeholders.indicatorName} />
              </Field>
              <Field label={labels.indicators.columns.category}>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t.selectCategory} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}><span className="text-muted-foreground">—</span></SelectItem>
                    {optionValues("indicatorCategory").map((cat) => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={labels.indicators.columns.cycle}>
                <Select value={cycle} onValueChange={setCycle}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {CYCLE_KEYS.map((k) => (
                      <SelectItem key={k} value={k}>{cycleLabel(k)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={labels.indicators.columns.meansOfVerification}>
                <Input value={mov} onChange={(e) => setMov(e.target.value)} placeholder={labels.placeholders.meansOfVerification} />
              </Field>
              <div className="md:col-span-2">
                <Field label={t.fieldDescription}>
                  <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder={labels.placeholders.indicatorDescription} className="min-h-[80px] resize-y" />
                </Field>
              </div>
              {editId && (
                <div className="md:col-span-2">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={isStandard} onChange={(e) => setIsStandard(e.target.checked)} className="size-3.5 rounded" />
                    {t.crafdStandard}
                  </label>
                </div>
              )}
            </div>
          </FormShell>
        )}

        {loading ? (
          <LoadingState />
        ) : indicators.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
            <Target className="size-8 opacity-30" />
            <p className="text-sm">{t.empty}</p>
          </div>
        ) : view === "list" ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  {kindFilter === "standard" ? labels.indicators.columns.indicator : kindFilter === "custom" ? t.colCustomIndicators : t.colIndicators}
                </TableHead>
                <TableHead className="w-28">{labels.indicators.columns.cycle}</TableHead>
                {/* Wide enough for the means of verification to wrap into a
                    readable block now that it is no longer clipped at 150px. */}
                <TableHead className="w-56">{labels.indicators.columns.meansOfVerification}</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {grouped.map(([category, catIndicators]) => [
                <TableRow key={`cat-${category}`} className="bg-muted/40">
                  <TableCell colSpan={4} className="font-semibold py-2.5">
                    <div className="flex items-center gap-2">
                      <Layers className="size-3.5 text-muted-foreground" />
                      {category}
                      <span className="text-xs text-muted-foreground font-normal">({catIndicators.length})</span>
                    </div>
                  </TableCell>
                </TableRow>,
                ...catIndicators.map((ind) => (
                  <TableRow key={ind.id} className={ind.archived_at ? "opacity-50" : ""}>
                    <TableCell className="font-medium align-top">
                      {ind.is_standard && formatIndicatorCode(ind.code_number) && <Tag className="mr-1.5">{formatIndicatorCode(ind.code_number)}</Tag>}
                      {ind.name}
                      {kindFilter === "all" && (
                        <Tag className="ml-2">{ind.is_standard ? t.kindStandard : t.kindCustom}</Tag>
                      )}
                      {!ind.is_standard && (ind.usage_project_count ?? 0) > 0 && (() => {
                        const n = ind.usage_project_count ?? 0;
                        return <span className="ml-1 text-xs text-muted-foreground">· {(n === 1 ? t.projectCountOne : t.projectCountOther).replace("{n}", String(n))}</span>;
                      })()}
                      {ind.archived_at && <Badge variant="outline" className="ml-2 text-xs">{t.archivedBadge}</Badge>}
                      {/* TableCell defaults to whitespace-nowrap, so the description
                          needs whitespace-normal to wrap onto further lines at all. */}
                      {ind.description && <p className="text-xs text-muted-foreground font-normal mt-0.5 whitespace-normal [overflow-wrap:anywhere]">{ind.description}</p>}
                      {ind.archived_at && <div className="mt-1"><UsageBadges usage={ind.usage} /></div>}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground align-top">{ind.cycle ? cycleLabel(ind.cycle) : <Dash />}</TableCell>
                    <TableCell className="text-xs text-muted-foreground whitespace-normal [overflow-wrap:anywhere] align-top">{ind.means_of_verification || <Dash />}</TableCell>
                    <TableCell className="align-top">
                      {ind.archived_at ? (
                        <Hint label={t.restore}>
                          <Button aria-label="Restore" variant="ghost" size="icon" className="size-7" onClick={() => handleRestore(ind.id)}>
                            <ArchiveRestore className="size-3.5" />
                          </Button>
                        </Hint>
                      ) : (
                        <RowActions
                          onEdit={() => startEdit(ind)}
                          onDelete={() => handleArchive(ind)}
                          deleteTitle={ind.usage.length > 0 ? (ind.usage.length === 1 ? t.archiveUsedOne : t.archiveUsedOther).replace("{n}", String(ind.usage.length)) : t.deletePermanently}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                )),
              ]).flat()}
            </TableBody>
          </Table>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {indicators.map((ind) => (
              <div key={ind.id} className={`group rounded-xl border bg-card p-5 flex flex-col gap-2 transition-colors hover:bg-muted/30 ${ind.archived_at ? "opacity-50" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold leading-snug flex-1">
                    {ind.is_standard && formatIndicatorCode(ind.code_number) && <Tag className="mr-1.5 align-middle">{formatIndicatorCode(ind.code_number)}</Tag>}
                    {ind.name}
                  </p>
                  {ind.archived_at ? (
                    <Hint label={t.restore}>
                      <Button aria-label="Restore" variant="ghost" size="icon" className="size-7" onClick={() => handleRestore(ind.id)}>
                        <ArchiveRestore className="size-3.5" />
                      </Button>
                    </Hint>
                  ) : (
                    <HoverActions
                      onEdit={() => startEdit(ind)}
                      onDelete={() => handleArchive(ind)}
                      deleteTitle={ind.usage.length > 0 ? (ind.usage.length === 1 ? t.archiveUsedOne : t.archiveUsedOther).replace("{n}", String(ind.usage.length)) : t.deletePermanently}
                    />
                  )}
                </div>
                {/* Cards stretch to the tallest in their grid row, so letting the
                    description run full-length costs nothing but height. */}
                {ind.description && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{ind.description}</p>}
                {ind.archived_at && <UsageBadges usage={ind.usage} />}
                <div className="flex flex-wrap gap-1 mt-auto pt-1">
                  {ind.category && <Tag>{ind.category}</Tag>}
                  {ind.cycle && <Tag>{cycleLabel(ind.cycle)}</Tag>}
                  {kindFilter === "all" && (
                    <Tag>{ind.is_standard ? t.kindStandard : t.kindCustom}</Tag>
                  )}
                  {!ind.is_standard && (ind.usage_project_count ?? 0) > 0 && (() => {
                    const n = ind.usage_project_count ?? 0;
                    return <Tag>{(n === 1 ? t.projectCountOne : t.projectCountOther).replace("{n}", String(n))}</Tag>;
                  })()}
                </div>
              </div>
            ))}
          </div>
        )}
        </LockedRegion>
      </div>
    </div>
  );
}

export default function IndicatorsPage() {
  return (
    <SettingsLockProvider scope="indicators">
      <IndicatorsPageInner />
    </SettingsLockProvider>
  );
}
