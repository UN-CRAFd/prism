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
    /** Shown to a partner who clicks / hovers Submit while sections are incomplete. */
    incompleteNote?: string;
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

// "Action needed before submitting" buttons: grey (colour test).
const ACTION_BUTTON = "h-7 px-2.5 text-xs border-[#CFCFCF] bg-[#E7E7E7] text-[#3E3E3E] hover:bg-[#DADADA] hover:text-[#2A2A2A] hover:border-[#B5B5B5]";

// The checklist is split into two rows, Qualitative and Quantitative, matching
// the report sidebar's groups (lib/report-sections.ts). The project document has
// no groups of its own, so its sections are placed by the same rule: the
// numbers-and-tables tabs are Quantitative, everything else Qualitative.
type ChecklistGroup = "Qualitative" | "Quantitative";
const QUANTITATIVE_SECTIONS = new Set(["workplan", "indicators", "risk", "expenditure", "transfers", "complementary"]);
const groupOf = (section: string): ChecklistGroup => (QUANTITATIVE_SECTIONS.has(section) ? "Quantitative" : "Qualitative");

interface ChecklistItem { value: string; label: string; count?: number; overspent?: boolean }

// One checklist entry: a button to the page, and next to it what is left there.
function ChecklistEntry({ item, onGoTo }: { item: ChecklistItem; onGoTo: (section: string) => void }) {
  const t = labels.reviewPage;
  const notes = [
    item.count ? t.toComplete.replace("{count}", String(item.count)) : "",
    item.overspent ? t.overBudget : "",
  ].filter(Boolean);
  return (
    // The note sits right after its button.
    <span className="flex items-center gap-4">
      <Button
        variant="outline"
        size="sm"
        className={ACTION_BUTTON}
        onClick={() => onGoTo(item.value)}
        title={`${t.goTo}: ${item.label}${notes.length ? ` (${notes.join(", ")})` : ""}`}
      >
        {item.label}
        <ArrowRight className="size-3 ml-1" />
      </Button>
      {notes.length > 0 && (
        <>
          <span aria-hidden className="text-crafd-grey-400">|</span>
          <span className="text-xs font-medium text-red-600 tabular-nums">{notes.join(" · ")}</span>
        </>
      )}
    </span>
  );
}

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

  // Everything to point at, in tab order: the incomplete sections, plus a
  // complete section that is over budget (shown, but it never blocks Submit).
  const items: ChecklistItem[] = [
    ...incomplete,
    ...(overBudgetItem ? [{ ...overBudgetItem, overspent: true }] : []),
  ];
  const groups: { label: ChecklistGroup; items: ChecklistItem[] }[] = (["Qualitative", "Quantitative"] as const).map((g) => ({
    label: g,
    items: items.filter((i) => groupOf(i.value) === g),
  }));

  // Partner with incomplete sections: Submit looks disabled but stays clickable
  // so the click can say why. A locked status (allowed = false) wins.
  const incompleteBlocked = submit.allowed && incomplete.length > 0;
  const blockNote = !submit.allowed ? submit.notAllowedNote : incompleteBlocked ? submit.incompleteNote : undefined;

  function handleSubmitClick() {
    if (!submit.allowed || incompleteBlocked) { setShowNotAllowed(true); return; }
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
                <Loader2 className="size-4 animate-spin" /> {t.checking}
              </p>
            ) : allDone && !overBudgetItem ? (
              <p className="flex items-center gap-2 text-xs text-green-700 leading-relaxed">
                <CheckCircle2 className="size-4 shrink-0" />{t.checklistDone}
              </p>
            ) : (
              <div className="space-y-3">
                {incomplete.length > 0 && <p className="text-xs text-muted-foreground leading-relaxed">{t.checklistIntro}</p>}
                {/* Two columns — Qualitative, Quantitative — each a heading over
                    its sections, one per line: a button to the page with what
                    is left there beside it. A group with nothing left says so
                    in green. Stacked on narrow screens. */}
                <div className="grid rounded-lg border sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x">
                  {groups.map((g) => (
                    <div key={g.label} className="space-y-2.5 px-4 py-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-crafd-grey-700">{g.label === "Quantitative" ? t.groupQuantitative : t.groupQualitative}</p>
                      {g.items.length > 0 ? (
                        <div className="space-y-2">
                          {g.items.map((item) => <ChecklistEntry key={item.value} item={item} onGoTo={onGoTo} />)}
                        </div>
                      ) : (
                        <p className="flex items-center gap-1.5 text-xs text-green-700">
                          <CheckCircle2 className="size-3.5 shrink-0" />{t.groupDone}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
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
            <div className="space-y-1.5 border-t pt-3">
              <Button
                onClick={handleSubmitClick}
                // Partners: disabled until ready. Non-partners: greyed out but
                // clickable, so the click can explain why they can't submit.
                disabled={submit.allowed && !incompleteBlocked && (!ready || submit.loading)}
                aria-disabled={!submit.allowed || incompleteBlocked || undefined}
                title={!submit.open || incompleteBlocked ? blockNote : undefined}
                className={cn("w-full", (!submit.allowed || incompleteBlocked) && "opacity-50")}
              >
                {submit.loading ? <Loader2 className="size-4 mr-1.5 animate-spin" /> : <Send className="size-4 mr-1.5" />}
                {t.submitButton}
              </Button>
              {(submit.error || (showNotAllowed && blockNote)) && (
                <p className="text-xs text-crafd-grey-800 leading-snug">
                  {submit.error ?? blockNote}
                </p>
              )}
            </div>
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
                title={feedback.readOnly ? t.feedbackPartnersOnly : undefined}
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
