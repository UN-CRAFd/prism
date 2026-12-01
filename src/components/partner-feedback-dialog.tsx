"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import labels from "@/lib/labels";
import { wordCount } from "@/lib/word-count";

// 150 words per question. The counter below copies WordCounter's display exactly
// ("{used}/{max} words", red with the over-limit hint when over); WordCounter itself
// reads its limit from the lib/limits.ts registry, which has no feedback key, so the
// fixed limit is applied here with the same word counting (lib/word-count).
const MAX_WORDS = 150;

function FeedbackWordCount({ value }: { value: string }) {
  const used = wordCount(value);
  const over = used > MAX_WORDS;
  return (
    <div className="text-right select-none">
      <p className={cn("text-xs tabular-nums", over ? "text-destructive font-medium" : "text-muted-foreground")}>
        {used.toLocaleString()}/{MAX_WORDS.toLocaleString()} words
      </p>
      {over && <p className="text-xs text-destructive">{labels.common.overLimitHint}</p>}
    </div>
  );
}

// Fixed 4-row box that scrolls inside: overrides Textarea's auto-grow on these three only.
const BOX = "field-sizing-fixed h-auto max-h-none min-h-0 resize-none overflow-y-auto";

// Partner feedback pop-up (opened from the sidebar's "Give feedback" button).
// Three optional questions plus an optional name; at least one question must have
// text before it can be sent. Posts to /api/partner-feedback, which takes the
// partner from the session. The dimmed background and Escape only close the pop-up
// while every field is empty, so typed text is never lost by a stray click.
export function PartnerFeedbackDialog({
  reportId,
  documentLabel,
  onClose,
}: {
  reportId: number | null;
  documentLabel: string | null;
  onClose: () => void;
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
  const canSend = !sending && !anyOver && (easy.trim() !== "" || hard.trim() !== "" || suggest.trim() !== "");

  // Backdrop click / Escape: close only when nothing would be lost.
  function tryClose() {
    if (sent || isEmpty) onClose();
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") tryClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // tryClose reads the latest field values through the re-created listener.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent, isEmpty]);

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

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={tryClose}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <div
        className="relative z-10 w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-card shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Feedback on PRISM"
        onClick={(e) => e.stopPropagation()}
      >
        {sent ? (
          <div className="p-6 space-y-4">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="size-5 shrink-0 mt-0.5 text-green-600" />
              <p className="text-sm font-medium">Thank you — your feedback has been sent to CRAF&apos;d.</p>
            </div>
            <div className="flex justify-end">
              <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
            </div>
          </div>
        ) : (
          <div className="p-6 space-y-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold">Feedback on PRISM</h2>
              <p className="text-sm text-muted-foreground">Your feedback helps us improve the platform. All questions are optional.</p>
              <p className="text-xs text-muted-foreground">
                {documentLabel ? `About: ${documentLabel}` : "General feedback"}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="feedback-name">Name (optional)</Label>
              <Input id="feedback-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="feedback-easy">What worked well?</Label>
              <p id="feedback-easy-hint" className="text-xs text-muted-foreground">For example, features or steps that were clear and easy to use.</p>
              <Textarea id="feedback-easy" aria-describedby="feedback-easy-hint" rows={4} className={BOX} value={easy} maxLength={2000} onChange={(e) => setEasy(e.target.value)} />
              <FeedbackWordCount value={easy} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="feedback-hard">What was difficult or unclear?</Label>
              <p id="feedback-hard-hint" className="text-xs text-muted-foreground">For example, steps that took longer than expected or instructions that were unclear.</p>
              <Textarea id="feedback-hard" aria-describedby="feedback-hard-hint" rows={4} className={BOX} value={hard} maxLength={2000} onChange={(e) => setHard(e.target.value)} />
              <FeedbackWordCount value={hard} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="feedback-suggest">What would you improve?</Label>
              <p id="feedback-suggest-hint" className="text-xs text-muted-foreground">Any changes or additions that would make reporting easier.</p>
              <Textarea id="feedback-suggest" aria-describedby="feedback-suggest-hint" rows={4} className={BOX} value={suggest} maxLength={2000} onChange={(e) => setSuggest(e.target.value)} />
              <FeedbackWordCount value={suggest} />
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={onClose} disabled={sending}>Cancel</Button>
              <Button size="sm" onClick={send} disabled={!canSend}>
                {sending ? "Sending…" : "Send"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
