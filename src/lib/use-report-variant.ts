"use client";

import { useEffect, useSyncExternalStore } from "react";
import { setLabelVariant } from "@/lib/labels";
import { setOptionVariant } from "@/lib/options";
import { type ReportVariant } from "@/lib/report-variant";

// ─────────────────────────────────────────────────────────────────────────────
// Which report variant's settings the page is showing (see lib/report-variant.ts).
//
// The labels and options are shared singletons, so a page showing a final
// report or a project update switches them to that variant's copy while it is
// mounted, and back to the main ("annual") set when it unmounts. Components that
// render outside that page but still name report sections (the sidebar) — and
// the word-limit hook — subscribe with useActiveReportVariant() so they
// re-render on the switch.
// ─────────────────────────────────────────────────────────────────────────────

let current: ReportVariant = "annual";
const listeners = new Set<() => void>();

function apply(variant: ReportVariant): boolean {
  if (typeof window === "undefined" || variant === current) return false;
  setLabelVariant(variant);
  setOptionVariant(variant);
  current = variant;
  return true;
}

function notify() {
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Show this variant's settings while the calling component is mounted. Pass
 *  null while the document is still loading. Applied during render too, so
 *  the first paint already reads the right copy. */
export function useReportVariant(variant: ReportVariant | null): void {
  if (variant) apply(variant);
  useEffect(() => {
    if (!variant) return;
    apply(variant);
    notify();
    return () => {
      if (apply("annual")) notify();
    };
  }, [variant]);
}

/** The variant currently shown; re-renders the caller when it changes. */
export function useActiveReportVariant(): ReportVariant {
  return useSyncExternalStore(subscribe, () => current, () => "annual");
}
