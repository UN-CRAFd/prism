"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlignLeft } from "lucide-react";
import { Hint } from "@/components/ui/hint";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

// The Work Plan description icon of an Output or an Activity: grey while empty, CRAF'd yellow
// (#C98C0E) once a description exists. Hover shows "Add a description" (empty) or the text;
// a click opens a small popover with ONE text box (the single description of that row, not a
// thread) and Save / Cancel. When `editable` is false the popover only shows the text — and
// with no text there is nothing to show, so the icon is not rendered at all.
//
// The trigger is a <span role="button">, not a <button>: the ProDoc editor sits inside a
// <fieldset disabled> on a locked document, which would make a real button dead, and the
// description must stay readable there (and in the reports' read-only view).
const PREVIEW_CHARS = 140;
const PANEL_W = 320;

export function WorkplanDescription({
  value,
  editable,
  onSave,
  fullTooltip = false,
  ariaLabel,
  addLabel,
  placeholder,
  saveLabel,
  cancelLabel,
  className,
}: {
  value: string | null | undefined;
  editable: boolean;
  onSave?: (next: string) => void;
  /** Reports: hover shows the whole text. ProDoc: a short preview. */
  fullTooltip?: boolean;
  ariaLabel: string;
  addLabel: string;
  placeholder: string;
  saveLabel: string;
  cancelLabel: string;
  className?: string;
}) {
  const text = (value ?? "").trim();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const panelH = panelRef.current?.offsetHeight ?? 0;
    const below = r.bottom + 6;
    const top = below + panelH > window.innerHeight - 8 && r.top - panelH - 6 > 8 ? r.top - panelH - 6 : below;
    const left = Math.min(Math.max(8, r.right - PANEL_W), window.innerWidth - PANEL_W - 8);
    setPos({ top, left });
  }, []);

  useLayoutEffect(() => { if (open) place(); }, [open, place, draft]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    // The grid scrolls under the popover: close rather than leave it floating loose.
    const onScroll = (e: Event) => { if (!panelRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  if (!editable && !text) return null;

  const toggle = () => {
    if (!open) setDraft(text);
    setOpen((v) => !v);
  };
  // (Radix closes the tooltip on press, so it doesn't sit on top of the open popover.)
  const tooltip = !text
    ? addLabel
    : fullTooltip || text.length <= PREVIEW_CHARS
      ? text
      : `${text.slice(0, PREVIEW_CHARS).trimEnd()}…`;

  return (
    <>
      <Hint label={tooltip} multiline>
        <span
          ref={triggerRef}
          role="button"
          tabIndex={0}
          aria-label={ariaLabel}
          aria-expanded={open}
          onClick={toggle}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}
          className={cn(
            "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crafd-yellow",
            text ? "text-[#C98C0E]" : "text-crafd-grey-400 hover:text-crafd-grey-600",
            className
          )}
        >
          <AlignLeft className="size-4" aria-hidden />
        </span>
      </Hint>
      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={ariaLabel}
          style={{ position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: PANEL_W, zIndex: 60 }}
          className="rounded-lg border bg-card p-3 shadow-lg"
        >
          {editable ? (
            <div className="space-y-2">
              <Textarea
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={placeholder}
                className="min-h-[96px] resize-y text-sm"
              />
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>{cancelLabel}</Button>
                <Button type="button" size="sm" onClick={() => { onSave?.(draft.trim()); setOpen(false); }}>{saveLabel}</Button>
              </div>
            </div>
          ) : (
            <p className="max-h-64 overflow-auto whitespace-pre-wrap text-sm leading-snug">{text}</p>
          )}
        </div>,
        document.body
      )}
    </>
  );
}
