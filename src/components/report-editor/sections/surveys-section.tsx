"use client";

import { useState } from "react";
import { ChevronRight, FileQuestion } from "lucide-react";
import { cn } from "@/lib/utils";
import labels from "@/lib/labels";
import { Textarea } from "@/components/ui/textarea";
import { RequiredMark } from "@/components/ui/required-mark";
import { ItemComments } from "@/components/report-editor/comments-context";
import { ScaleSelect } from "@/components/report-editor/scale-select";
import type { Survey, RowState } from "@/components/report-editor/types";
import { optionItems } from "@/lib/options";
import { HEAD_BG, HEAD_COLOR, HEAD_DIVIDER } from "@/components/report-editor/matrix-table";
import { WordCounter } from "@/components/ui/word-counter";

export interface SurveysSectionProps {
  surveys: Survey[];
  rowStates: Record<number, RowState>;
  updateRow: (id: number, patch: Partial<RowState>) => void;
}

// Read-only is handled entirely by the parent's <fieldset disabled> (native
// textarea) + <ReadOnlyProvider> (Radix ScaleSelect) — no prop needed.
export function SurveysSection({ surveys, rowStates, updateRow }: SurveysSectionProps) {
  // Categories the user has folded away (open by default; page state only, not saved).
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggleGroup = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  if (surveys.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
        <FileQuestion className="size-8 opacity-30" />
        <p className="text-sm">{labels.partnerEditor.emptySurveys}</p>
      </div>
    );
  }

  // Determine whether any row carries a category — if not, render exactly as
  // before with no headings so uncategorised reports are unaffected.
  const hasCategories = surveys.some((s) => s.category !== null);

  if (!hasCategories) {
    return (
      <div className="space-y-4">
        {surveys.map((survey, i) => (
          <SurveyCard key={survey.id} survey={survey} index={i} rowStates={rowStates} updateRow={updateRow} />
        ))}
      </div>
    );
  }

  // Group by category following optionItems order, uncategorised last.
  const categoryItems = optionItems("surveyCategory");
  const byCategory = new Map<string | null, Survey[]>();
  for (const survey of surveys) {
    const k = survey.category ?? null;
    if (!byCategory.has(k)) byCategory.set(k, []);
    byCategory.get(k)!.push(survey);
  }

  // Build ordered groups — only emit a group that actually has questions.
  const groups: Array<{ heading: string | null; items: Survey[] }> = [];
  for (const cat of categoryItems) {
    const items = byCategory.get(cat.value);
    if (items && items.length > 0) groups.push({ heading: cat.label, items });
  }
  const uncategorised = byCategory.get(null);
  if (uncategorised && uncategorised.length > 0) groups.push({ heading: null, items: uncategorised });

  // Continuous numbering across groups.
  let globalIndex = 0;
  return (
    <div className="space-y-6">
      {groups.map((group) => {
        const key = group.heading ?? "__uncategorised__";
        const isCollapsed = group.heading !== null && collapsed.has(key);
        // Numbering continues across categories, folded or not.
        const start = globalIndex;
        globalIndex += group.items.length;
        return (
        // One bordered container per category, like the report tables: the category
        // name is its header row (click to fold), the questions are the rows below,
        // split by thin dividers.
        <div key={key} className="overflow-hidden rounded-xl border bg-card">
          {group.heading && (
            <h3 className="m-0">
              <button
                type="button"
                onClick={() => toggleGroup(key)}
                aria-expanded={!isCollapsed}
                className={cn("flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-left text-lg font-semibold", !isCollapsed && "border-b", HEAD_BG, HEAD_COLOR, HEAD_DIVIDER)}
              >
                <ChevronRight className={cn("size-5 shrink-0 transition-transform", !isCollapsed && "rotate-90")} aria-hidden />
                {group.heading}
              </button>
            </h3>
          )}
          <div className="divide-y" hidden={isCollapsed}>
            {group.items.map((survey, i) => (
              <SurveyCard key={survey.id} survey={survey} index={start + i} rowStates={rowStates} updateRow={updateRow} />
            ))}
          </div>
        </div>
        );
      })}
    </div>
  );
}

interface SurveyCardProps {
  survey: Survey;
  index: number;
  rowStates: Record<number, RowState>;
  updateRow: (id: number, patch: Partial<RowState>) => void;
}

function SurveyCard({ survey, index, rowStates, updateRow }: SurveyCardProps) {
  const state = rowStates[survey.id];
  if (!state) return null;
  return (
    // A row of its category's container (no card of its own). The left edge keeps the
    // "unsaved changes" cue the card border used to give, without shifting the layout.
    <div
      className={cn("border-l-4 border-l-transparent p-5 space-y-4 transition-colors", state.dirty && "border-l-crafd-yellow-400")}
    >
      <div className="flex items-start gap-3">
        <p className="t-heading-question leading-snug flex-1">{index + 1}. {survey.question}</p>
        <ItemComments section="surveys" itemId={survey.id} />
      </div>
      <div className="flex gap-6 items-start">
        <div className="shrink-0 space-y-1.5">
          <p className="text-xs text-muted-foreground">{labels.partnerEditor.assessmentLabel}<RequiredMark /></p>
          <ScaleSelect
            kind="assessment"
            value={state.assessment}
            onValueChange={(v) => updateRow(survey.id, { assessment: v })}
          />
        </div>
        <div className="flex-1 space-y-1.5">
          <p className="text-xs text-muted-foreground">{labels.partnerEditor.contextLabel}<RequiredMark /></p>
          <Textarea
            value={state.context}
            onChange={(e) => updateRow(survey.id, { context: e.target.value })}
            placeholder={labels.placeholders.assessmentContext}
            className="text-sm min-h-[80px] resize-y"
          />
          <WordCounter value={state.context} limitKey="surveys.context" />
        </div>
      </div>
    </div>
  );
}
