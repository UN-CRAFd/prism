"use client";

import { useState } from "react";
import { ArrowRight, CheckCircle2, ClipboardCheck, ListChecks, Loader2, Printer, Send, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { PartnerFeedbackDialog } from "@/components/partner-feedback-dialog";
import labels from "@/lib/labels";
import { cn } from "@/lib/utils";

// ─────────────────────────────────────────────────────────────────────────────
// "Review & Submit": the last tab of a partner document. In order:
//   1. Action needed — every incomplete section as a link back to it, plus any
//      blocker the server reports once every section is complete.
//   2. Data-use agreement — the authorization text and its required checkbox.
//   3. What happens next, and the Submit button.
//   4. Print and Feedback: two plain buttons side by side, no card.
// Styled like the other editor tabs: an info notice on top, then compact cards
// (icon + t-heading-editor). Generic over the document kind: the ProDoc uses it
// first; reports and project updates can pass their own sections and steps.
// ─────────────────────────────────────────────────────────────────────────────

/** What kind of document the page is for; picks the wording of the Print button. */
export type ReviewDocumentKind = "prodoc" | "annual" | "final" | "update";

export interface ReviewSubmitPageProps {
  /** Defaults to "prodoc" (the only user today). */
  documentKind?: ReviewDocumentKind;
  /** Incomplete sections, in tab order. `count` = how many things still need
   *  work there (shown as "General (5 to complete)"); `overspent` adds "over budget"
   *  inside the same brackets, in red. */
  incomplete: { value: string; label: string; count?: number; overspent?: boolean }[];
  /** A section that is complete but marked "over budget" (the Funding & Expenditure
   *  overspend). Display only: it is not in `incomplete`, so it never blocks Submit. */
  overBudgetItem?: { value: string; label: string };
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

  /** Submit controls. The button is always shown. */
  submit: {
    /** False once the document is submitted (locked): shows the note instead. */
    open: boolean;
    /** This viewer may submit (partners). Others get the button greyed out,
     *  and `notAllowedNote` only when they click it. */
    allowed: boolean;
    notAllowedNote?: string;
    loading: boolean;
    error: string | null;
    onSubmit: () => void;
  };

  /** Partner feedback, keyed on this document. Omit to hide the card. */
  feedback?: {
    reportId: number;
    documentLabel: string;
    /** Admin mirror: the button shows but is disabled (partners only). */
    readOnly?: boolean;
  };
}

function Card({ icon: Icon, title, action, children, className }: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border bg-card p-5 space-y-3", className)}>
      <div className="flex items-center gap-2">
        <Icon className="size-4 text-muted-foreground" />
        <h3 className="t-heading-editor flex-1">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

// "Action needed before submitting" buttons: light red, so what still blocks
// submission stands out from the page's yellow brand accents.
const ACTION_BUTTON = "h-7 px-2.5 text-xs border-red-300 bg-red-50 text-crafd-grey-900 hover:bg-red-100 hover:text-crafd-grey-900 hover:border-red-400";

export function ReviewSubmitPage({
  documentKind = "prodoc", incomplete, overBudgetItem, issues = [], checking = false, onGoTo,
  agreed, onAgreedChange, agreementEditable,
  onPrint, nextSteps, submit, feedback,
}: ReviewSubmitPageProps) {
  const t = labels.reviewPage;
  const printLabel =
    documentKind === "update" ? t.printUpdate
    : documentKind === "annual" || documentKind === "final" ? t.printReport
    : t.printDocument;
  const [showNotAllowed, setShowNotAllowed] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  // The server's own check repeats what an incomplete section already says
  // ("Complete required fields in General: …"), so its messages only show once
  // every section is complete — then they are the only thing left to fix.
  const shownIssues = incomplete.length === 0 ? issues : [];
  const allDone = incomplete.length === 0 && shownIssues.length === 0;
  // Ready to submit: the checklist above already says what's missing, so the
  // button just stays disabled until then — no repeated warning under it.
  const ready = allDone && agreed && !checking;

  // A complete section that is over budget: same button as an incomplete one, with only the red mark.
  const overBudgetButton = overBudgetItem && (
    <Button
      key={overBudgetItem.value}
      variant="outline"
      size="sm"
      className={ACTION_BUTTON}
      onClick={() => onGoTo(overBudgetItem.value)}
      title={`${t.goTo}: ${overBudgetItem.label} (${t.overBudget})`}
    >
      {overBudgetItem.label}
      <span className="ml-1">(<span className="text-red-600">{t.overBudget}</span>)</span>
      <ArrowRight className="size-3 ml-1" />
    </Button>
  );

  function handleSubmitClick() {
    if (!submit.allowed) { setShowNotAllowed(true); return; }
    submit.onSubmit();
  }

  return (
    <div className="space-y-4">
      <Notice variant="info">{t.intro}</Notice>

      {/* Two columns on wide screens: what to do (left, 3/4) and how to finish
          (right, 1/4). The right column is only as tall as its content; the
          checklist card on the left grows to fill the row.
          Stacked on narrow screens, checklist first and Submit last. */}
      <div className="grid gap-4 lg:grid-cols-4">
        <div className="flex flex-col gap-4 lg:col-span-3">
          {/* 1. What still needs doing */}
          <Card icon={ListChecks} title={t.checklistHeading} className="lg:flex-1">
            {checking ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground leading-relaxed">
                <Loader2 className="size-4 animate-spin" /> Checking…
              </p>
            ) : allDone ? (
              <div className="space-y-2">
                <p className="flex items-center gap-2 text-xs text-green-700 leading-relaxed">
                  <CheckCircle2 className="size-4 shrink-0" />{t.checklistDone}
                </p>
                {overBudgetItem && <div className="flex flex-wrap items-center gap-2">{overBudgetButton}</div>}
              </div>
            ) : (
              <div className="space-y-2">
                {(incomplete.length > 0 || overBudgetItem) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {incomplete.length > 0 && <span className="text-xs text-muted-foreground leading-relaxed">{t.checklistIntro}</span>}
                    {incomplete.map((s) => (
                      <Button
                        key={s.value}
                        variant="outline"
                        size="sm"
                        className={ACTION_BUTTON}
                        onClick={() => onGoTo(s.value)}
                        title={`${t.goTo}: ${s.label}${s.count || s.overspent
                          ? ` (${[s.count ? t.toComplete.replace("{count}", String(s.count)) : "", s.overspent ? t.overBudget : ""].filter(Boolean).join(", ")})`
                          : ""}`}
                      >
                        {s.label}
                        {(!!s.count || s.overspent) && (
                          <span className="ml-1">
                            ({s.count ? t.toComplete.replace("{count}", String(s.count)) : null}
                            {s.count && s.overspent ? ", " : null}
                            {s.overspent && <span className="text-red-600">{t.overBudget}</span>})
                          </span>
                        )}
                        <ArrowRight className="size-3 ml-1" />
                      </Button>
                    ))}
                    {overBudgetItem && overBudgetButton}
                  </div>
                )}
                {shownIssues.map((msg) => (
                  <p key={msg} className="text-xs text-muted-foreground leading-relaxed">{msg}</p>
                ))}
              </div>
            )}
          </Card>

          {/* 2. Data-use agreement */}
          <Card icon={ShieldCheck} title={t.agreementHeading}>
            <div className="space-y-1.5">
              {labels.authorization.messages.map((msg, i) => (
                <p key={i} className="text-xs text-muted-foreground leading-relaxed">{msg}</p>
              ))}
            </div>
            <label className={cn("flex items-center gap-2.5", agreementEditable ? "cursor-pointer" : "cursor-default")}>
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
        </div>

        {/* 3. Finish: what happens next, Submit, then Print and Feedback */}
        <div className="flex flex-col gap-4 lg:col-span-1 lg:self-start">
          <Card icon={ClipboardCheck} title={t.nextHeading}>
            <ol className="list-decimal pl-5 space-y-1 text-xs text-muted-foreground leading-relaxed">
              {nextSteps.map((step, i) => <li key={i}>{step}</li>)}
            </ol>
            {submit.open ? (
              <div className="space-y-1.5 border-t pt-3">
                <Button
                  onClick={handleSubmitClick}
                  // Partners: disabled until ready. Non-partners: greyed out but
                  // clickable, so the click can explain why they can't submit.
                  disabled={submit.allowed && (!ready || submit.loading)}
                  aria-disabled={!submit.allowed || undefined}
                  className={cn("w-full", !submit.allowed && "opacity-50")}
                >
                  {submit.loading ? <Loader2 className="size-4 mr-1.5 animate-spin" /> : <Send className="size-4 mr-1.5" />}
                  {t.submitButton}
                </Button>
                {(submit.error || (showNotAllowed && submit.notAllowedNote)) && (
                  <p className="text-xs text-crafd-grey-800 leading-snug">
                    {submit.error ?? submit.notAllowedNote}
                  </p>
                )}
              </div>
            ) : (
              <p className="flex items-start gap-2 border-t pt-3 text-xs text-muted-foreground leading-relaxed">
                <CheckCircle2 className="size-4 shrink-0 mt-0.5 text-green-700" />{t.submittedNote}
              </p>
            )}
          </Card>

          {/* Print and Feedback: plain buttons side by side. Feedback opens the
              same pop-up as the sidebar's "Give feedback", linked to this
              document. Admins see it disabled (partners only). */}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="flex-auto" onClick={onPrint}>
              <Printer className="size-4 mr-1.5" />{printLabel}
            </Button>
            {feedback && (
              <Button
                variant="outline"
                size="sm"
                className="flex-auto"
                onClick={() => setFeedbackOpen(true)}
                disabled={feedback.readOnly}
                title={feedback.readOnly ? "Only partners can give feedback." : undefined}
              >
                <Sparkles className="size-4 mr-1.5" />{t.feedbackButton}
              </Button>
            )}
          </div>
          {feedback && feedbackOpen && (
            <PartnerFeedbackDialog
              reportId={feedback.reportId}
              documentLabel={feedback.documentLabel}
              onClose={() => setFeedbackOpen(false)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
