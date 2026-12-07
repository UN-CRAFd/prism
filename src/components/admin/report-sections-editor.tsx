"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  REPORT_SECTIONS, NEVER_HIDDEN_SECTIONS, GROUP_STYLES, setHiddenReportSections,
  type HiddenReportSections, type HideableVariant,
} from "@/lib/report-sections";
import { cn } from "@/lib/utils";

const COLUMNS: { variant: HideableVariant; label: string }[] = [
  { variant: "annual", label: "Annual report" },
  { variant: "final", label: "Final report" },
];

function normalise(h: HiddenReportSections): Record<HideableVariant, string[]> {
  return {
    annual: [...(h.annual ?? [])].sort(),
    final: [...(h.final ?? [])].sort(),
  };
}

// Which report sections annual and final reports show. Project updates pick
// their pages per update type in the update-module matrix instead.
export function ReportSectionsEditor() {
  const [hidden, setHidden] = useState<Record<HideableVariant, string[]>>({ annual: [], final: [] });
  const [saved, setSaved] = useState<Record<HideableVariant, string[]>>({ annual: [], final: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/settings/report-sections");
        if (!res.ok) throw new Error("Failed to load report sections");
        const data = await res.json();
        if (cancelled) return;
        const h = normalise(data.hidden ?? {});
        setHidden(h);
        setSaved(h);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load report sections");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const changed = useMemo(
    () => JSON.stringify(normalise(hidden)) !== JSON.stringify(saved),
    [hidden, saved]
  );

  const toggle = (variant: HideableVariant, section: string, shown: boolean) => {
    setHidden((prev) => {
      const set = new Set(prev[variant]);
      if (shown) set.delete(section); else set.add(section);
      return { ...prev, [variant]: [...set] };
    });
    setSuccess(false);
  };

  async function handleSave() {
    setSaving(true); setError(null); setSuccess(false);
    try {
      const res = await fetch("/api/admin/settings/report-sections", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hidden: normalise(hidden) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data?.error ?? "Failed to save report sections"); return; }
      const h = normalise(data.hidden ?? hidden);
      setHidden(h);
      setSaved(h);
      setHiddenReportSections(h); // client copy used by the sidebar / tabs
      setSuccess(true);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-left">Section</TableHead>
              <TableHead className="text-left">Group</TableHead>
              {COLUMNS.map((c) => (
                <TableHead key={c.variant} className="text-center w-36">{c.label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {REPORT_SECTIONS.map((s) => {
              const locked = NEVER_HIDDEN_SECTIONS.includes(s.value);
              return (
                <TableRow key={s.value}>
                  <TableCell className="text-left">{s.label}</TableCell>
                  <TableCell className={cn("text-left", GROUP_STYLES[s.group].header)}>{s.group}</TableCell>
                  {COLUMNS.map((c) => {
                    const shown = locked || !hidden[c.variant].includes(s.value);
                    return (
                      <TableCell key={c.variant} className="text-center">
                        <input
                          type="checkbox"
                          className="accent-crafd-yellow size-4 align-middle disabled:opacity-60"
                          checked={shown}
                          disabled={locked || saving}
                          onChange={(e) => toggle(c.variant, s.value, e.target.checked)}
                          aria-label={`Show ${s.label} in ${c.label.toLowerCase()}s`}
                          title={locked ? "Always shown: it holds the authorization the report is submitted under." : undefined}
                        />
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={handleSave} disabled={saving || !changed}>
          {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
          Save
        </Button>
        {error && (
          <span className="flex items-center gap-1.5 text-sm text-red-700">
            <AlertCircle className="size-4 shrink-0" />
            {error}
          </span>
        )}
        {success && !error && (
          <span className="flex items-center gap-1.5 text-sm text-green-700">
            <CheckCircle2 className="size-4 shrink-0" />
            Saved.
          </span>
        )}
      </div>
    </div>
  );
}
