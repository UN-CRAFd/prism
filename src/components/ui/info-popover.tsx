"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";
import { formatInstruction } from "@/lib/format-instruction";

export function InfoPopover({
  description,
  meansOfVerification,
  triggerTitle = "Indicator details",
  descriptionHeading = "What it measures",
  secondaryHeading = "How it's verified",
  children,
}: {
  description?: string | null;
  meansOfVerification?: string | null;
  triggerTitle?: string;
  descriptionHeading?: string;
  secondaryHeading?: string;
  // Text trigger in place of the info icon, underlined (dotted) so it reads
  // as "hover for more".
  children?: ReactNode;
}) {
  const hasContent = !!(description || meansOfVerification);
  // Opens on hover/focus (standard info-icon behaviour). A click pins it open
  // — needed on touch screens — until a second click, Escape or a click outside.
  // Leaving the icon closes after a short delay so the pointer can move into
  // the panel (long text scrolls there).
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = useCallback(() => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
  }, []);
  const showHover = useCallback(() => { cancelClose(); setHovered(true); }, [cancelClose]);
  const hideHover = useCallback(() => {
    cancelClose();
    closeTimer.current = setTimeout(() => setHovered(false), 150);
  }, [cancelClose]);
  const close = useCallback(() => { cancelClose(); setHovered(false); setPinned(false); }, [cancelClose]);
  useEffect(() => cancelClose, [cancelClose]);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const reposition = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const panelHeight = panelRef.current?.offsetHeight ?? 0;
    const margin = 8;

    const spaceBelow = window.innerHeight - r.bottom;
    const spaceAbove = r.top;

    let top: number;
    if (spaceBelow >= panelHeight + margin) {
      top = r.bottom + 4;
    } else if (spaceAbove >= panelHeight + margin) {
      top = r.top - panelHeight - 4;
    } else {
      // Fits neither direction cleanly — pick whichever side has more room and clamp.
      if (spaceBelow >= spaceAbove) {
        top = Math.min(r.bottom + 4, window.innerHeight - panelHeight - margin);
      } else {
        top = Math.max(r.top - panelHeight - 4, margin);
      }
    }
    // Final clamp: keep the whole panel inside the viewport, bottom edge first
    // then top, so a panel taller than the space available still starts on
    // screen (the panel scrolls internally via its max-height).
    top = Math.min(top, window.innerHeight - panelHeight - margin);
    top = Math.max(top, margin);

    // Horizontal: open to the left of the icon (panel's right edge under the icon's);
    // if that would run off the left edge, open to the right instead; then clamp.
    const w = panelRef.current?.offsetWidth ?? 288;
    let left = r.right - w;
    if (left < margin) left = r.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - w - margin));
    setPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    // Panel is already in the DOM (rendered hidden below), so offsetHeight is readable.
    reposition();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, reposition, close]);

  if (!hasContent) return null;

  return (
    <span className={children ? "relative inline" : "relative inline-flex align-middle"}>
        <button
          ref={btnRef}
          type="button"
          aria-label={triggerTitle}
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation();
            if (pinned) close(); else { cancelClose(); setPinned(true); }
          }}
          onMouseEnter={showHover}
          onMouseLeave={hideHover}
          onFocus={showHover}
          onBlur={hideHover}
          className={children
            ? "inline cursor-help underline decoration-dotted decoration-1 underline-offset-[3px] hover:decoration-solid"
            : "inline-flex items-center h-[1lh] text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"}
        >
          {children ?? <Info className="size-4" />}
        </button>

      {open && typeof document !== "undefined" && createPortal(
        <>
          {/* Click-outside backdrop only while pinned: on hover it would cover
              the icon and fire mouseleave straight away. Shown once positioned;
              the panel is rendered hidden first for measurement. */}
          {pos && pinned && <div className="fixed inset-0 z-40" onClick={close} />}
          <div
            ref={panelRef}
            role="tooltip"
            onMouseEnter={showHover}
            onMouseLeave={hideHover}
            // max-h + overflow keep a long description reachable: the panel is
            // position:fixed, so anything spilling past the viewport edge could
            // never be scrolled to. Capping at 70vh means the measured
            // offsetHeight below always fits, and the text scrolls inside.
            className="fixed z-50 w-72 max-h-[70vh] overflow-y-auto overscroll-contain rounded-lg border bg-popover shadow-lg text-popover-foreground p-3 space-y-3"
            style={pos
              ? { top: pos.top, left: pos.left }
              : { top: -9999, left: -9999, visibility: "hidden" }}
          >
            {description && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">{descriptionHeading}</p>
                <p className="text-sm leading-snug whitespace-pre-line">{formatInstruction(description)}</p>
              </div>
            )}
            {meansOfVerification && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">{secondaryHeading}</p>
                <p className="text-sm leading-snug whitespace-pre-line">{formatInstruction(meansOfVerification)}</p>
              </div>
            )}
          </div>
        </>,
        document.body
      )}
    </span>
  );
}
