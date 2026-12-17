"use client";

import { useEffect, useState } from "react";
import { Tag } from "@/components/ui/tag";
import { RequiredMark } from "@/components/ui/required-mark";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import labels from "@/lib/labels";

// Risk Owner (db/add-risk-owner.sql): the owner of a risk is the project's lead organization
// ("lead", stored as NULL) or one of its participating organizations (the id of its
// project_organizations row, as in the Tranche release schedule). Options come from
// GET /api/risk-owners; before the migration `available` is false and nothing is shown.

export interface RiskOwnerOption { value: string; abbr: string; name: string }

export const LEAD_OWNER = "lead";

/** Stored owner (NULL / undefined = lead) → dropdown value. */
export const ownerValueOf = (org: number | null | undefined): string => (org == null ? LEAD_OWNER : String(org));
/** Dropdown value → what the API stores (lead = null). */
export const ownerToApi = (value: string): number | null => (value === LEAD_OWNER || value === "" ? null : Number(value));

export function useRiskOwners(projectId: number | null | undefined) {
  const [state, setState] = useState<{ available: boolean; options: RiskOwnerOption[] }>({ available: false, options: [] });
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    fetch(`/api/risk-owners?project_id=${projectId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d) setState({ available: d.available === true, options: d.options ?? [] }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [projectId]);
  return state;
}

/** Small tag with the owner's abbreviation; "Owner not listed" when the stored owner is gone. */
export function RiskOwnerTag({ options, value, className }: { options: RiskOwnerOption[]; value: string; className?: string }) {
  const o = options.find((x) => x.value === value);
  if (!o) {
    return <Tag variant="highlight" className={className}>{labels.risk.owner.missing}</Tag>;
  }
  return <Tag className={className} title={o.name}>{o.abbr}</Tag>;
}

/** Required dropdown of the lead + participating organizations. Organizations are never added
 *  here: the hint points to General Information. */
export function RiskOwnerSelect({
  options, value, onChange, invalid = false, compact = false, className,
}: {
  options: RiskOwnerOption[];
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  /** Reports / updates: just the control (no label above, no hint below), so it sits in line with the other fields. */
  compact?: boolean;
  className?: string;
}) {
  const selected = options.find((o) => o.value === value);
  return (
    <div className={cn("space-y-1", className)}>
      {!compact && <div className="text-xs text-muted-foreground">{labels.risk.owner.label}<RequiredMark /></div>}
      <Select value={selected ? value : ""} onValueChange={onChange}>
        <SelectTrigger className={cn("h-8 w-full px-2 text-sm", (invalid || !selected) && "border-destructive")}>
          {selected
            ? <span className="truncate" title={selected.name}>{selected.abbr}</span>
            : <span className="text-muted-foreground">{compact ? labels.risk.owner.selectPlaceholder : labels.risk.owner.placeholder}</span>}
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.abbr}{o.name && o.name !== o.abbr ? <span className="ml-1.5 text-xs text-muted-foreground">{o.name}</span> : null}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!compact && <p className="text-xs text-muted-foreground">{labels.risk.owner.notListed}</p>}
    </div>
  );
}
