"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RequiredMark } from "@/components/ui/required-mark";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { wordCount } from "@/lib/word-count";
import { WordCountDisplay } from "@/components/ui/word-counter";
import labels from "@/lib/labels";

// 150 words per question. Uses WordCountDisplay (the shared look of WordCounter); WordCounter
// itself reads its limit from the lib/limits.ts registry, which has no feedback key, so the
// fixed limit is applied here with the same word counting (lib/word-count).
const MAX_WORDS = 150;

function FeedbackWordCount({ value }: { value: string }) {
  return <WordCountDisplay used={wordCount(value)} max={MAX_WORDS} />;
}

// Fixed-size box that scrolls inside: overrides Textarea's auto-grow on these three only.
const BOX = "field-sizing-fixed h-14 max-h-none min-h-0 resize-none overflow-y-auto";

// Five buttons 1–5 in a row with an end label under the first and last. Clicking the
// selected button again clears it.
function RatingControl({ value, onChange, lowLabel, highLabel, labelledBy, buttonLabels }: {
  value: number | null;
  onChange: (v: number | null) => void;
  lowLabel: string;
  highLabel: string;
  labelledBy: string;
  /** Optional name for each of the five buttons (screen readers / hover). */
  buttonLabels?: readonly string[];
}) {
  return (
    <div role="group" aria-labelledby={labelledBy}>
      <div className="grid grid-cols-5 gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={value === n}
            aria-label={buttonLabels?.[n - 1] ? `${n} – ${buttonLabels[n - 1]}` : undefined}
            title={buttonLabels?.[n - 1]}
            onClick={() => onChange(value === n ? null : n)}
            className={cn(
              "h-8 w-full rounded-md border text-sm font-medium text-black transition-colors cursor-pointer",
              value === n
                ? "border-crafd-yellow-400 bg-crafd-yellow-400 hover:brightness-95"
                : "border-[#9F9F9F] bg-white hover:bg-gray-100"
            )}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground whitespace-nowrap">
        <span>{lowLabel}</span>
        <span>{highLabel}</span>
      </div>
    </div>
  );
}

// The feedback questions and Send, shared by the sidebar pop-up and the inline
// form on a document's Review & Submit page. A required ease rating, an
// optional satisfaction rating and three optional text answers.
// Posts to /api/partner-feedback, which takes the partner from the session.
// `inline`: smaller boxes, no heading or Cancel, and the form resets after a
// "Send more feedback" so it can be used again in place.
export function PartnerFeedbackForm({
  reportId,
  documentLabel,
  onCancel,
  onDirtyChange,
  inline = false,
  disabled = false,
}: {
  reportId: number | null;
  documentLabel: string | null;
  /** Pop-up only: Cancel / Close. */
  onCancel?: () => void;
  /** Tells the pop-up whether anything is typed or sent (for safe closing). */
  onDirtyChange?: (state: { sent: boolean; isEmpty: boolean }) => void;
  inline?: boolean;
  /** Shown but not fillable (the admin mirror of a partner's page). */
  disabled?: boolean;
}) {
  const [ease, setEase] = useState<number | null>(null);
  const [comparison, setComparison] = useState<number | null>(null);
  const [satisfaction, setSatisfaction] = useState<number | null>(null);
  const [easy, setEasy] = useState("");
  const [hard, setHard] = useState("");
  const [suggest, setSuggest] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEmpty = ease === null && comparison === null && satisfaction === null && !easy.trim() && !hard.trim() && !suggest.trim();
  const anyOver = [easy, hard, suggest].some((v) => wordCount(v) > MAX_WORDS);
  const canSend = !disabled && !sending && !anyOver && ease !== null;

  useEffect(() => { onDirtyChange?.({ sent, isEmpty }); }, [sent, isEmpty, onDirtyChange]);

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/partner-feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId,
          easeRating: ease,
          comparisonRating: comparison,
          satisfactionRating: satisfaction,
          whatWasEasy: easy,
          whatWasHard: hard,
          suggestions: suggest,
          pagePath: window.location.pathname,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || "Failed to send feedback");
      }
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to send feedback");
    } finally {
      setSending(false);
    }
  }

  function reset() {
    setEase(null); setComparison(null); setSatisfaction(null); setEasy(""); setHard(""); setSuggest(""); setSent(false); setError(null);
  }

  const rows = 2;
  const id = (k: string) => `feedback-${inline ? "inline-" : ""}${k}`;

  if (sent) {
    return (
      <div className="space-y-3">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="size-5 shrink-0 mt-0.5 text-green-600" />
          <p className="text-sm font-medium">Thank you — your feedback has been sent to CRAF&apos;d.</p>
        </div>
        <div className="flex justify-end">
          {inline
            ? <Button variant="outline" size="sm" onClick={reset}>Send more feedback</Button>
            : <Button variant="outline" size="sm" onClick={onCancel}>Close</Button>}
        </div>
      </div>
    );
  }

  return (
    <fieldset disabled={disabled} className={inline ? "space-y-4" : "space-y-5"}>
      {!inline && (
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Help us improve PRISM</h2>
          <p className="text-sm text-muted-foreground">Only the first question is required.</p>
        </div>
      )}

      <div className="space-y-1">
        <p id={id("ease-label")} className="text-sm font-medium">How easy was the platform to use?<RequiredMark /></p>
        <RatingControl value={ease} onChange={setEase} lowLabel="Very difficult" highLabel="Very easy" labelledBy={id("ease-label")} />
      </div>
      <div className="space-y-1">
        <p id={id("cmp-label")} className="text-sm font-medium">{labels.reviewPage.feedbackComparisonQuestion}</p>
        <RatingControl
          value={comparison}
          onChange={setComparison}
          lowLabel={labels.reviewPage.feedbackComparisonScale[0]}
          highLabel={labels.reviewPage.feedbackComparisonScale[4]}
          labelledBy={id("cmp-label")}
          buttonLabels={labels.reviewPage.feedbackComparisonScale}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={id("easy")}>What worked well?</Label>
        <p id={id("easy-hint")} className="text-xs text-muted-foreground">For example, features or steps that were clear and easy to use.</p>
        <Textarea id={id("easy")} aria-describedby={id("easy-hint")} rows={rows} className={BOX} value={easy} maxLength={2000} onChange={(e) => setEasy(e.target.value)} />
        {wordCount(easy) > MAX_WORDS && <FeedbackWordCount value={easy} />}
      </div>
      <div className="space-y-1">
        <Label htmlFor={id("hard")}>What was difficult or unclear?</Label>
        <p id={id("hard-hint")} className="text-xs text-muted-foreground">For example, steps that took longer than expected or instructions that were unclear.</p>
        <Textarea id={id("hard")} aria-describedby={id("hard-hint")} rows={rows} className={BOX} value={hard} maxLength={2000} onChange={(e) => setHard(e.target.value)} />
        {wordCount(hard) > MAX_WORDS && <FeedbackWordCount value={hard} />}
      </div>
      <div className="space-y-1">
        <Label htmlFor={id("suggest")}>What would you improve?</Label>
        <p id={id("suggest-hint")} className="text-xs text-muted-foreground">Any changes or additions that would make reporting easier.</p>
        <Textarea id={id("suggest")} aria-describedby={id("suggest-hint")} rows={rows} className={BOX} value={suggest} maxLength={2000} onChange={(e) => setSuggest(e.target.value)} />
        {wordCount(suggest) > MAX_WORDS && <FeedbackWordCount value={suggest} />}
      </div>
      <div className="space-y-1">
        <p id={id("sat-label")} className="text-sm font-medium">Overall, how satisfied are you with the platform?</p>
        <RatingControl value={satisfaction} onChange={setSatisfaction} lowLabel="Very dissatisfied" highLabel="Very satisfied" labelledBy={id("sat-label")} />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex justify-end gap-2 pt-2">
        {onCancel && <Button variant="outline" size="sm" onClick={onCancel} disabled={sending}>Cancel</Button>}
        <Button size="sm" onClick={send} disabled={!canSend}>
          {sending ? "Sending…" : "Send"}
        </Button>
      </div>
    </fieldset>
  );
}

// Partner feedback pop-up (opened from the sidebar's "Give feedback" button).
// The dimmed background and Escape only close the pop-up while every field is
// empty, so typed text is never lost by a stray click.
export function PartnerFeedbackDialog({
  reportId,
  documentLabel,
  onClose,
}: {
  reportId: number | null;
  documentLabel: string | null;
  onClose: () => void;
}) {
  const [state, setState] = useState({ sent: false, isEmpty: true });

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && (state.sent || state.isEmpty)) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={() => { if (state.sent || state.isEmpty) onClose(); }}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <div
        className="relative z-10 w-full max-w-xl mx-4 max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-card shadow-2xl p-5"
        role="dialog"
        aria-modal="true"
        aria-label="Help us improve PRISM"
        onClick={(e) => e.stopPropagation()}
      >
        <PartnerFeedbackForm reportId={reportId} documentLabel={documentLabel} onCancel={onClose} onDirtyChange={setState} />
      </div>
    </div>,
    document.body
  );
}
