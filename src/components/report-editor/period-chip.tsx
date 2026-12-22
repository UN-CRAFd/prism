"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import labels from "@/lib/labels";

// The reporting-period pill next to the report title. Hover or focus shows the
// tooltip; a click / tap pins it open (touch screens have no hover) until the next
// click, a tap elsewhere or Escape. The text lives in labels.reportUi.reportingPeriodTooltip
// (reports) and reportingPeriodTooltipUpdate (Project Updates).
// `info={false}` (the Project Document's header, where the report wording doesn't fit): the same
// pill without the info icon or tooltip.
export function PeriodChip({ period, isUpdate = false, info = true }: { period: string; isUpdate?: boolean; info?: boolean }) {
  const [open, setOpen] = useState(false);
  const text = (isUpdate ? labels.reportUi.reportingPeriodTooltipUpdate : labels.reportUi.reportingPeriodTooltip).replace("{period}", period.replace(" — ", " – "));
  if (!info) {
    return (
      <span className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-white/25 bg-white/10 text-neutral-100 text-sm font-medium tabular-nums whitespace-nowrap shrink-0">
        {period}
      </span>
    );
  }
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={text}
          className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-white/25 bg-white/10 text-neutral-100 text-sm font-medium tabular-nums whitespace-nowrap shrink-0 cursor-help"
        >
          {period}
          <Info className="size-3.5 shrink-0 text-neutral-300" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-left leading-snug">{text}</TooltipContent>
    </Tooltip>
  );
}
