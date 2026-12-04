"use client";

import { useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck, Lightbulb, ListChecks, Loader2, Printer, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RequiredMark } from "@/components/ui/required-mark";
import { PartnerFeedbackDialog } from "@/components/partner-feedback-dialog";
import labels from "@/lib/labels";
import { cn } from "@/lib/utils";

// ─────────────────────────────────────────────────────────────────────────────
// "Review & Submit": the last tab of a partner document. In order:
//   1. Action needed — every incomplete section, with a link back to it, plus
//      any blocker the server reports that isn't tied to one section.
//   2. Data-use agreement — the authorization text and its required checkbox.
//   3. Print — a print-ready copy of everything entered.
//   4. What happens next, and the Submit button.
//   5. Feedback — the partner feedback form, for this document.
// Generic over the document kind: the ProDoc uses it first; reports and project
// updates can pass their own sections, steps and handlers.
// ─────────────────────────────────────────────────────────────────────────────

export interface ReviewSubmitPageProps {
  /** Incomplete sections, in tab order. */
  incomplete: { value: string; label: string }[];
  /** Blockers not tied to a section (e.g. funding totals that don't match). */
  issues?: string[];
  /** Still loading completion — the checklist shows a spinner. */
  checking?: boolean;
  onGoTo: (section: string) => void;

  agreed: boolean;
  onAgreedChange: (agreed: boolean) => void;
  /** Whether the agreement can be ticked (document still open for editing). */
  agreementEditable: boolean;

  onPrint: () => void;
  nextSteps: string[];

  /** Submit controls. The button is always shown; it is enabled only when
   *  `allowed` and nothing blocks it. */
  submit: {
    /** False once the document is submitted (locked): shows the note instead. */
    open: boolean;
    /** This viewer may submit (partners); admins see the button disabled. */
    allowed: boolean;
    /** Why the viewer can't submit, when `allowed` is false. */
    notAllowedNote?: string;
    loading: boolean;
    error: string | null;
    onSubmit: () => void;
  };

  /** Partner feedback, keyed on this document. Omit to hide the card. */
  feedback?: { reportId: number; documentLabel: string };
}

function Card({ icon: Icon, step, title, children, className }: {
  icon: React.ComponentType<{ className?: string }>;
  step?: number;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border bg-card p-6 space-y-4", className)}>
      <div className="flex items-center gap-2">
        {step != null && (
          <span className="flex size-6 items-center justify-center rounded-full bg-crafd-yellow text-xs font-bold text-black">{step}</span>
        )}
        <Icon className="size-4 text-muted-foreground" />
        <h3 className="t-heading-editor">{title}</h3>
      </div>
      {children}
    </section>
  );
}

export function ReviewSubmitPage({
  incomplete, issues = [], checking = false, onGoTo,
  agreed, onAgreedChange, agreementEditable,
  onPrint, nextSteps, submit, feedback,
}: ReviewSubmitPageProps) {
  const t = labels.reviewPage;
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // The server's own check repeats what an incomplete section already says
  // ("Complete required fields in General: …"), so its messages only show once
  // every section is complete — then they are the only thing left to fix.
  const shownIssues = incomplete.length === 0 ? issues : [];
  const allDone = incomplete.length === 0 && shownIssues.length === 0;
  const blockers = [
    ...(!submit.allowed && submit.notAllowedNote ? [submit.notAllowedNote] : []),
    ...(incomplete.length > 0 ? [`${t.checklistIntro} ${incomplete.map((s) => s.label).join(", ")}.`] : []),
    ...shownIssues,
    ...(!agreed ? [t.agreementMissing] : []),
  ];
  const canSubmit = submit.allowed && !submit.loading && blockers.length === 0;

  return (
    <div className="space-y-6 max-w-4xl">
      <p className="text-sm text-muted-foreground">{t.intro}</p>

      {/* 1. What still needs doing */}
      <Card icon={ListChecks} step={1} title={t.checklistHeading}>
        {checking ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Checking…
          </div>
        ) : allDone ? (
          <p className="flex items-center gap-2 text-sm text-green-700">
            <CheckCircle2 className="size-4 shrink-0" />{t.checklistDone}
          </p>
        ) : (
          <div className="space-y-3">
            {incomplete.length > 0 && (
              <>
                <p className="text-sm text-crafd-grey-800">{t.checklistIntro}</p>
                <ul className="divide-y rounded-lg border">
                  {incomplete.map((s) => (
                    <li key={s.value} className="flex items-center gap-3 px-4 py-2.5">
                      <AlertTriangle className="size-4 shrink-0 text-crafd-yellow-900" />
                      <span className="flex-1 text-sm font-medium">{s.label}</span>
                      <Button variant="outline" size="sm" className="h-8" onClick={() => onGoTo(s.value)}>
                        {t.goTo}<ArrowRight className="size-3.5 ml-1.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {shownIssues.map((msg) => (
              <p key={msg} className="flex items-start gap-2 text-sm text-crafd-grey-800">
                <AlertTriangle className="size-4 shrink-0 mt-0.5 text-crafd-yellow-900" />{msg}
              </p>
            ))}
          </div>
        )}
      </Card>

      {/* 2. Data-use agreement */}
      <Card icon={ShieldCheck} step={2} title={t.agreementHeading}>
        <div className="space-y-2">
          {labels.authorization.messages.map((msg, i) => (
            <p key={i} className="text-sm text-muted-foreground leading-relaxed">{msg}</p>
          ))}
        </div>
        <label className={cn("flex items-center gap-3", agreementEditable ? "cursor-pointer" : "cursor-default")}>
          <input
            type="checkbox"
            checked={agreed}
            disabled={!agreementEditable}
            onChange={(e) => onAgreedChange(e.target.checked)}
            className="size-4 rounded"
          />
          <span className="text-sm font-medium">{t.agreementCheckbox}<RequiredMark /></span>
        </label>
      </Card>

      {/* 3. Print a copy */}
      <Card icon={Printer} step={3} title={t.printHeading}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground flex-1 min-w-[240px]">{t.printText}</p>
          <Button variant="outline" onClick={onPrint}>
            <Printer className="size-4 mr-1.5" />{t.printButton}
          </Button>
        </div>
      </Card>

      {/* 4. What happens next + Submit */}
      <Card icon={ClipboardCheck} step={4} title={t.nextHeading}>
        <ol className="list-decimal pl-5 space-y-1.5 text-sm text-crafd-grey-800">
          {nextSteps.map((step, i) => <li key={i}>{step}</li>)}
        </ol>
        {submit.open ? (
            <div className="flex flex-col items-end gap-2 border-t pt-4">
              <Button onClick={submit.onSubmit} disabled={!canSubmit}>
                {submit.loading ? <Loader2 className="size-4 mr-1.5 animate-spin" /> : <Send className="size-4 mr-1.5" />}
                {t.submitButton}
              </Button>
              {(submit.error || blockers.length > 0) && (
                <p className="text-xs text-crafd-grey-800 max-w-[480px] text-right leading-snug">
                  {submit.error ?? blockers.join(" ")}
                </p>
              )}
            </div>
          ) : (
            <p className="flex items-center gap-2 border-t pt-4 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 shrink-0 text-green-700" />{t.submittedNote}
            </p>
          )}
      </Card>

      {/* 5. Feedback */}
      {feedback && (
        <Card icon={Lightbulb} title={t.feedbackHeading}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground flex-1 min-w-[240px]">{t.feedbackText}</p>
            <Button variant="outline" onClick={() => setFeedbackOpen(true)}>
              <Lightbulb className="size-4 mr-1.5" />{t.feedbackButton}
            </Button>
          </div>
          {feedbackOpen && (
            <PartnerFeedbackDialog
              reportId={feedback.reportId}
              documentLabel={feedback.documentLabel}
              onClose={() => setFeedbackOpen(false)}
            />
          )}
        </Card>
      )}
    </div>
  );
}
