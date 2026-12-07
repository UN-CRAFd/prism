"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { wordCount } from "@/lib/word-count";
import { WordCountDisplay } from "@/components/ui/word-counter";

// 150 words per question. Uses WordCountDisplay (the shared look of WordCounter); WordCounter
// itself reads its limit from the lib/limits.ts registry, which has no feedback key, so the
// fixed limit is applied here with the same word counting (lib/word-count).
const MAX_WORDS = 150;

function FeedbackWordCount({ value }: { value: string }) {
  return <WordCountDisplay used={wordCount(value)} max={MAX_WORDS} />;
}

// Fixed 4-row box that scrolls inside: overrides Textarea's auto-grow on these three only.
const BOX = "field-sizing-fixed h-auto max-h-none min-h-0 resize-none overflow-y-auto";

// The feedback questions and Send, shared by the sidebar pop-up and the inline
// form on a document's Review & Submit page. Three optional questions plus an
// optional name; at least one question must have text before it can be sent.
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
  const [name, setName] = useState("");
  const [easy, setEasy] = useState("");
  const [hard, setHard] = useState("");
  const [suggest, setSuggest] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEmpty = !name.trim() && !easy.trim() && !hard.trim() && !suggest.trim();
  const anyOver = [easy, hard, suggest].some((v) => wordCount(v) > MAX_WORDS);
  const canSend = !disabled && !sending && !anyOver && (easy.trim() !== "" || hard.trim() !== "" || suggest.trim() !== "");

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
          submitterName: name,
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
    setName(""); setEasy(""); setHard(""); setSuggest(""); setSent(false); setError(null);
  }

  const rows = inline ? 2 : 4;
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
    <fieldset disabled={disabled} className={inline ? "space-y-3" : "space-y-4"}>
      {!inline && (
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Feedback on PRISM</h2>
          <p className="text-sm text-muted-foreground">Your feedback helps us improve the platform. All questions are optional.</p>
          <p className="text-xs text-muted-foreground">
            {documentLabel ? `About: ${documentLabel}` : "General feedback"}
          </p>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={id("name")}>Name (optional)</Label>
        <Input id={id("name")} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={id("easy")}>What worked well?</Label>
        {!inline && <p id={id("easy-hint")} className="text-xs text-muted-foreground">For example, features or steps that were clear and easy to use.</p>}
        <Textarea id={id("easy")} aria-describedby={inline ? undefined : id("easy-hint")} rows={rows} className={BOX} value={easy} maxLength={2000} onChange={(e) => setEasy(e.target.value)} />
        <FeedbackWordCount value={easy} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={id("hard")}>What was difficult or unclear?</Label>
        {!inline && <p id={id("hard-hint")} className="text-xs text-muted-foreground">For example, steps that took longer than expected or instructions that were unclear.</p>}
        <Textarea id={id("hard")} aria-describedby={inline ? undefined : id("hard-hint")} rows={rows} className={BOX} value={hard} maxLength={2000} onChange={(e) => setHard(e.target.value)} />
        <FeedbackWordCount value={hard} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={id("suggest")}>What would you improve?</Label>
        {!inline && <p id={id("suggest-hint")} className="text-xs text-muted-foreground">Any changes or additions that would make reporting easier.</p>}
        <Textarea id={id("suggest")} aria-describedby={inline ? undefined : id("suggest-hint")} rows={rows} className={BOX} value={suggest} maxLength={2000} onChange={(e) => setSuggest(e.target.value)} />
        <FeedbackWordCount value={suggest} />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex justify-end gap-2 pt-1">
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
        className="relative z-10 w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-card shadow-2xl p-6"
        role="dialog"
        aria-modal="true"
        aria-label="Feedback on PRISM"
        onClick={(e) => e.stopPropagation()}
      >
        <PartnerFeedbackForm reportId={reportId} documentLabel={documentLabel} onCancel={onClose} onDirtyChange={setState} />
      </div>
    </div>,
    document.body
  );
}
