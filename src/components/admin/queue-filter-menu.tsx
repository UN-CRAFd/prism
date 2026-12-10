"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Hint } from "@/components/ui/hint";
import labels from "@/lib/labels";

export type QueueSort = "oldest" | "newest";

// A function so the labels are read at render time (admin overrides).
const sorts = (): { value: QueueSort; label: string }[] => [
  { value: "oldest", label: labels.adminUiQueue.sortOldest },
  { value: "newest", label: labels.adminUiQueue.sortNewest },
];

// One icon button that opens a popover with the Action queue's filter and sort:
// a searchable organization multi-select (empty = all organizations) and a
// single-choice sort. A yellow count on the icon shows when anything is active.
export function QueueFilterMenu({
  orgOptions,
  orgs,
  sort,
  onOrgsChange,
  onSortChange,
}: {
  orgOptions: string[];
  orgs: string[];
  sort: QueueSort;
  onOrgsChange: (next: string[]) => void;
  onSortChange: (next: QueueSort) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Keep selected values listed even if they have no rows right now.
  const all = useMemo(() => Array.from(new Set([...orgOptions, ...orgs])).sort(), [orgOptions, orgs]);
  const shown = all.filter((o) => o.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (o: string) => onOrgsChange(orgs.includes(o) ? orgs.filter((x) => x !== o) : [...orgs, o]);
  const activeCount = orgs.length + (sort !== "oldest" ? 1 : 0);

  return (
    <div ref={ref} className="relative">
      <Hint label={labels.adminUiQueue.filterAndSort}>
        <button
          type="button"
          aria-label="Filter and sort"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="relative flex h-8 w-8 items-center justify-center rounded-md border border-crafd-grey-400 bg-white text-black cursor-pointer"
        >
          <SlidersHorizontal className="size-4" />
          {activeCount > 0 && (
            <span
              aria-hidden
              className="absolute -right-1.5 -top-1.5 flex min-w-4 items-center justify-center rounded-full bg-crafd-yellow px-1 text-[10px] font-semibold leading-4 text-crafd-grey-900"
            >
              {activeCount}
            </span>
          )}
        </button>
      </Hint>
      {open && (
        <div role="dialog" aria-label="Filter and sort" className="absolute right-0 z-20 mt-1 w-72 rounded-md border border-crafd-grey-200 bg-white shadow-md">
          <div className="flex items-center justify-between px-3 pt-2.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-crafd-grey-600">{labels.adminUiQueue.organization}</span>
            {activeCount > 0 && (
              <button
                type="button"
                onClick={() => { onOrgsChange([]); onSortChange("oldest"); }}
                className="text-sm text-crafd-grey-800 hover:underline cursor-pointer"
              >
                {labels.adminUiQueue.clear}
              </button>
            )}
          </div>
          <div className="p-2">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={labels.adminUiQueue.searchOrganizations}
              className="h-8 w-full rounded border border-crafd-grey-200 px-2 text-sm outline-none focus:border-crafd-grey-400"
            />
          </div>
          <p className="px-3 pb-1 text-xs text-crafd-grey-600">{orgs.length === 0 ? labels.adminUiQueue.allOrganizations : labels.adminUiQueue.nSelected.replace("{count}", String(orgs.length))}</p>
          <ul role="listbox" aria-multiselectable className="max-h-52 overflow-y-auto pb-1">
            {shown.length === 0 && <li className="px-3 py-2 text-sm text-crafd-grey-600">{labels.adminUiQueue.noMatches}</li>}
            {shown.map((o) => {
              const on = orgs.includes(o);
              return (
                <li key={o} role="option" aria-selected={on}>
                  <button
                    type="button"
                    onClick={() => toggle(o)}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-crafd-yellow-50 cursor-pointer"
                  >
                    <span
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded border",
                        on ? "border-crafd-grey-900 bg-crafd-grey-900 text-white" : "border-crafd-grey-400 bg-white"
                      )}
                    >
                      {on && <Check className="size-3" />}
                    </span>
                    <span className="truncate">{o}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="border-t border-crafd-grey-100 px-3 pb-2 pt-2.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-crafd-grey-600">{labels.adminUiQueue.sort}</span>
            <div role="radiogroup" aria-label="Sort" className="mt-1">
              {sorts().map((s) => {
                const on = sort === s.value;
                return (
                  <button
                    key={s.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => onSortChange(s.value)}
                    className="flex w-full items-center gap-2 py-1.5 text-left text-sm cursor-pointer hover:bg-crafd-yellow-50"
                  >
                    <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-full border", on ? "border-crafd-grey-900" : "border-crafd-grey-400")}>
                      {on && <span className="size-2 rounded-full bg-crafd-grey-900" />}
                    </span>
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
