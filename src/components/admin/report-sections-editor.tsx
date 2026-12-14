"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  REPORT_SECTIONS, NEVER_HIDDEN_SECTIONS, GROUP_STYLES, setHiddenReportSections,
  type HiddenReportSections, type HideableVariant,
} from "@/lib/report-sections";
import { cn } from "@/lib/utils";
import type { BlockContext } from "@/components/admin/settings-block";
import labels from "@/lib/labels";
import { LockedRegion } from "@/components/admin/settings-lock";

const API = "/api/admin/settings/report-sections";
// A function so the labels are read at render time (admin overrides).
const columnLabel = (variant: HideableVariant): string =>
  variant === "final" ? labels.adminUiSettings.sectionsColumnFinal : labels.adminUiSettings.sectionsColumnAnnual;

const normaliseList = (list: string[] | undefined) => [...(list ?? [])].sort();

// Headless editor for the "Sections shown" block of the Annual or Final report filter: which report sections
// that report type shows (checked = shown). Only that report type's list is written; the other one is read
// again just before saving and kept exactly as stored. Project updates pick their pages per update type in
// the update-module matrix instead.
export function ReportSectionsEditor({ variant, ctx, editorId }: { variant: HideableVariant; ctx: BlockContext; editorId: string }) {
  const { report, register } = ctx;
  const [hidden, setHidden] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(API);
        if (!res.ok) throw new Error(labels.adminUiSettings.sectionsLoadFailed);
        const data = await res.json();
        if (cancelled) return;
        const list = normaliseList((data.hidden as HiddenReportSections | undefined)?.[variant]);
        setHidden(list);
        setSaved(list);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : labels.adminUiSettings.sectionsLoadFailed);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [variant]);

  const changed = useMemo(() => JSON.stringify(normaliseList(hidden)) !== JSON.stringify(saved), [hidden, saved]);
  const latest = useRef({ hidden });
  latest.current = { hidden };
  useEffect(() => { report(editorId, changed ? 1 : 0, 0); }, [report, editorId, changed]);

  useEffect(() => {
    return register(editorId, {
      save: async () => {
        try {
          const cur = await fetch(API);
          if (!cur.ok) return { error: labels.adminUiSettings.sectionsReadFailed };
          const stored = ((await cur.json()).hidden ?? {}) as HiddenReportSections;
          const body = { annual: normaliseList(stored.annual), final: normaliseList(stored.final), [variant]: normaliseList(latest.current.hidden) };
          const res = await fetch(API, {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ hidden: body }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) return { error: (data as { error?: string })?.error ?? labels.adminUiSettings.sectionsSaveFailed };
          const h = (data.hidden ?? body) as HiddenReportSections;
          setSaved(normaliseList(h[variant]));
          setHiddenReportSections({ annual: normaliseList(h.annual), final: normaliseList(h.final) }); // client copy used by the sidebar / tabs
          return {};
        } catch {
          return { error: labels.adminUiSettings.networkError };
        }
      },
    });
  }, [register, editorId, variant]);

  const toggle = (section: string, shown: boolean) =>
    setHidden((prev) => { const set = new Set(prev); if (shown) set.delete(section); else set.add(section); return [...set]; });

  if (loading) return <div className="flex items-center gap-2 py-6 justify-center text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {labels.common.loading}</div>;

  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-700">{error}</p>}
      <LockedRegion>
      <div className="rounded-lg border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-left">{labels.adminUiSettings.sectionsColSection}</TableHead>
              <TableHead className="text-left">{labels.adminUiSettings.sectionsColGroup}</TableHead>
              <TableHead className="text-center w-36">{columnLabel(variant)}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {REPORT_SECTIONS.map((s) => {
              const locked = NEVER_HIDDEN_SECTIONS.includes(s.value);
              const shown = locked || !hidden.includes(s.value);
              return (
                <TableRow key={s.value}>
                  <TableCell className="text-left">{s.label}</TableCell>
                  <TableCell className={cn("text-left", GROUP_STYLES[s.group].header)}>{s.group}</TableCell>
                  <TableCell className="text-center">
                    <input
                      type="checkbox"
                      className="accent-crafd-yellow size-4 align-middle disabled:opacity-60"
                      checked={shown}
                      disabled={locked}
                      onChange={(e) => toggle(s.value, e.target.checked)}
                      aria-label={`Show ${s.label} in ${columnLabel(variant).toLowerCase()}s`}
                      title={locked ? labels.adminUiSettings.sectionsAlwaysShown : undefined}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      </LockedRegion>
    </div>
  );
}
