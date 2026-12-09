"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";

// Searchable multi-select with checkboxes. Empty selection = all organisations.
export function OrgMultiFilter({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string[];
  onChange: (next: string[]) => void;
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
  const all = useMemo(() => Array.from(new Set([...options, ...value])).sort(), [options, value]);
  const shown = all.filter((o) => o.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (o: string) => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-8 items-center gap-2 rounded-md border border-crafd-grey-400 bg-white px-2 text-sm text-black cursor-pointer"
      >
        {value.length > 0 ? `Organizations (${value.length})` : "Organizations"}
        <ChevronsUpDown className="size-4 text-crafd-grey-600" />
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-64 rounded-md border border-crafd-grey-200 bg-white shadow-md">
          <div className="flex items-center gap-2 border-b border-crafd-grey-100 p-2">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search organizations"
              className="h-8 w-full rounded border border-crafd-grey-200 px-2 text-sm outline-none focus:border-crafd-grey-400"
            />
            {value.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="shrink-0 text-sm text-crafd-grey-800 hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <ul role="listbox" aria-multiselectable className="max-h-64 overflow-y-auto py-1">
            {shown.length === 0 && <li className="px-3 py-2 text-sm text-crafd-grey-600">No matches</li>}
            {shown.map((o) => {
              const on = value.includes(o);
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
        </div>
      )}
    </div>
  );
}
