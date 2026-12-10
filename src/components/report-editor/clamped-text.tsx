"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import labels from "@/lib/labels";

const CLAMP_CLASS: Record<number, string> = {
  1: "line-clamp-1",
  2: "line-clamp-2",
  3: "line-clamp-3",
  4: "line-clamp-4",
  5: "line-clamp-5",
  6: "line-clamp-6",
};

interface ClampedTextProps {
  text: string;
  className?: string;
  lines?: number;
  /** Controlled mode (with onToggle): the paragraph always stays clamped and the
   *  full text is shown elsewhere; this only drives the "Show more/less" label. */
  expanded?: boolean;
  onToggle?: () => void;
}

export function ClampedText({ text, className, lines = 3, expanded: expandedProp, onToggle }: ClampedTextProps) {
  const controlled = onToggle !== undefined;
  const [innerExpanded, setExpanded] = useState(false);
  // Controlled: the paragraph itself never expands.
  const expanded = controlled ? false : innerExpanded;
  const toggle = () => (controlled ? onToggle() : setExpanded((prev) => !prev));
  const [isTruncated, setIsTruncated] = useState(false);
  const pRef = useRef<HTMLParagraphElement>(null);

  // Collapse whenever text is replaced so fresh content starts measured.
  useEffect(() => { setExpanded(false); }, [text]);

  // Measure while collapsed; ResizeObserver keeps it correct on column resize.
  useLayoutEffect(() => {
    const el = pRef.current;
    if (!el) return;
    const check = () => {
      if (!expanded) setIsTruncated(el.scrollHeight > el.clientHeight);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, expanded]);

  return (
    <div>
      <p ref={pRef} className={cn(className, !expanded && (CLAMP_CLASS[lines] ?? CLAMP_CLASS[3]))}>
        {text}
      </p>
      {isTruncated && (
        <span
          role="button"
          tabIndex={0}
          aria-expanded={controlled ? !!expandedProp : expanded}
          onClick={toggle}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              if (e.key === " ") e.preventDefault();
              toggle();
            }
          }}
          className="mt-1 text-xs font-medium text-crafd-grey-600 hover:text-crafd-grey-900 transition-colors cursor-pointer"
        >
          {(controlled ? expandedProp : expanded) ? labels.reportUiShared.showLess : labels.reportUiShared.showMore}
        </span>
      )}
    </div>
  );
}
