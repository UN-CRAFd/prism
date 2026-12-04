"use client";

import { useEffect, useMemo, useState } from "react";
import { MAX_WORD_LIMIT, defaultWordLimit } from "@/lib/limits";
import { type ReportVariant } from "@/lib/report-variant";
import { useActiveReportVariant } from "@/lib/use-report-variant";

// Word limits for the editors. Fetched once per browser session per report
// variant (annual report / final report / project update — the variant of the
// document open, see lib/use-report-variant.ts) and shared by every mount (reset
// on a full page reload, or by invalidateWordLimits() after Settings saves).
// Until loaded — or if the fetch fails — the registry defaults apply.

const overridesPromises = new Map<ReportVariant, Promise<Record<string, number>>>();

function fetchOverrides(variant: ReportVariant): Promise<Record<string, number>> {
  let p = overridesPromises.get(variant);
  if (!p) {
    p = fetch(`/api/admin/settings/word-limits?variant=${variant}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => (data?.overrides && typeof data.overrides === "object" ? (data.overrides as Record<string, number>) : {}))
      .catch(() => ({} as Record<string, number>));
    overridesPromises.set(variant, p);
  }
  return p;
}

export function invalidateWordLimits() {
  overridesPromises.clear();
}

export interface UseWordLimits {
  limit: (key: string) => number;
  loaded: boolean;
}

export function useWordLimits(): UseWordLimits {
  const variant = useActiveReportVariant();
  const [state, setState] = useState<{ variant: ReportVariant; overrides: Record<string, number> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchOverrides(variant).then((o) => { if (!cancelled) setState({ variant, overrides: o }); });
    return () => { cancelled = true; };
  }, [variant]);
  const overrides = state?.variant === variant ? state.overrides : null;
  // Stable between renders (only changes when the overrides load), so it is safe in
  // hook dependency arrays.
  return useMemo(
    () => ({
      loaded: overrides !== null,
      limit: (key: string) => overrides?.[key] ?? defaultWordLimit(key) ?? MAX_WORD_LIMIT,
    }),
    [overrides]
  );
}
