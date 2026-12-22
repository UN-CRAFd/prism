import type { Report } from "@/lib/types";
import { dueTone } from "@/lib/due-tone";
import { projectSlug, formatDate } from "@/lib/utils";
import { projectEndISO } from "@/lib/project-dates";
import { documentPath, documentTitle, firstUnlockedSection } from "@/lib/project-updates";
import { isPartnerEditable } from "@/lib/report-status";
import labels from "@/lib/labels";

// ── Types ──────────────────────────────────────────────────────────────────

export interface FeedbackComment {
  id: number;
  report_id?: number;
  project_id: number;
  section: string;
  body: string;
  item_label: string | null;
  resolved: boolean;
  partner_addressed: boolean;
  year: number;
  report_type: "annual" | "final" | null;
  data_type: "report" | "prodoc" | "update";
  project_title: string;
  project_short_name: string | null;
}

export interface ProjectAction {
  type: "report" | "prodoc" | "update";
  label: string;
  href: string;
  // Report actions
  dueDateFormatted: string | null;
  overdue: boolean;
  dueSoon: boolean;       // due within 14 days, not yet overdue
  // Prodoc actions
  prodocStatus: string | null;
  commentCount: number;
  status: string;         // the document's workflow status ("Open" / "Partner Review")
  dueIso: string | null;  // raw due date, for ordering by urgency
}

// One dot on a project's timeline.
//   approved → green with a check     crafd   → blue (with CRAF'd for review)
//   editing  → orange (partner's turn) pending → hollow grey (not started)
//   passed   → grey filled (a milestone date that has gone by, e.g. Project end)
export type TimelineDotState = "approved" | "crafd" | "editing" | "pending" | "passed";

export interface TimelineEvent {
  label: string;
  state: TimelineDotState;
  detail: string;   // line under the label ("Approved 12/03/2026", "Due 30/06/2026", …)
  warn: boolean;    // detail in red: overdue only
  soon?: boolean;   // detail in dark yellow: due within 14 days (not overdue)
  dueDate?: Date;   // set for a document still to be done: colours the dot and detail by dueTone()
  _dateObj: Date;   // sort key for the documents between Project Document and Project end
}

export interface PartnerProject {
  project_id: number;
  slug: string;
  title: string;
  short_name: string | null;
  lead_org: string;
  role: "lead" | "implementing";
  prodoc: Report;
  reports: Report[];
  updates: UpdateDoc[];
  actions: ProjectAction[];
  timeline: TimelineEvent[];
  isPast: boolean;
  hasOverdue: boolean;    // any report action is past its due date
  // Box header / detail tiles
  mptfo_project_number: string | null;
  project_status: string | null;
  grant_size_usd: string | null;
  periodStart: string | null;   // DD/MM/YYYY
  periodEnd: string | null;     // DD/MM/YYYY
  periodMonths: number | null;
  openCommentCount: number;     // open comments across all of the project's documents
  nextDeadlineIso: string | null; // same date, raw (for overdue / due-soon colouring)
  nextDeadline: string | null;  // earliest due date of a document still with the partner, DD/MM/YYYY
  // Names of documents currently with CRAF'd for review (nothing to do for now).
  underReview: string[];
}

// A project update (reports row with data_type = "update").
export type UpdateDoc = Report & { unlocked_sections?: string[] | null; update_types?: string[] | null; update_index?: string | null };

interface SessionUser {
  id: string;
  organization?: string | null;
}

// ── Helpers ────────────────────────────────────────────────────────────────

// Canonical report name used everywhere: timeline, action rows, document rows.
export function reportName(
  year: number,
  reportType: "annual" | "final" | null | undefined
): string {
  return `${year} ${reportType === "final" ? "Final" : "Annual"} Report`;
}

// Second line shown in the Documents box (and mirrors the timeline description).
export function docStatusLine(r: Report, today: Date = new Date()): string {
  const submitted = !isPartnerEditable(r.status);
  if (submitted) {
    return r.submitted_at ? `Submitted ${formatDate(r.submitted_at)}` : "Submitted";
  }
  if (r.data_type === "prodoc") return "Not submitted";
  if (!r.report_submission_date) return "No due date set";
  const dueDate = new Date(r.report_submission_date);
  if (dueDate < today) return `Overdue · due ${formatDate(r.report_submission_date)}`;
  return `Due ${formatDate(r.report_submission_date)}`;
}

// ── Pure builder ────────────────────────────────────────────────────────────

export function buildPartnerProjects(
  reports: Report[],
  prodocs: Report[],
  comments: FeedbackComment[],
  user: SessionUser,
  updates: UpdateDoc[] = []
): PartnerProject[] {
  const isLead = (r: Report) =>
    r.partner_short_name.toLowerCase() === user.id.toLowerCase() ||
    r.partner_short_name === user.organization;

  const reportsByProject = new Map<number, Report[]>();
  for (const r of reports) {
    if (!reportsByProject.has(r.project_id)) reportsByProject.set(r.project_id, []);
    reportsByProject.get(r.project_id)!.push(r);
  }

  const updatesByProject = new Map<number, UpdateDoc[]>();
  for (const u of updates) {
    if (!updatesByProject.has(u.project_id)) updatesByProject.set(u.project_id, []);
    updatesByProject.get(u.project_id)!.push(u);
  }

  const commentsByProject = new Map<number, FeedbackComment[]>();
  for (const c of comments) {
    if (!commentsByProject.has(c.project_id)) commentsByProject.set(c.project_id, []);
    commentsByProject.get(c.project_id)!.push(c);
  }

  const today = new Date();
  const soonLimit = new Date(today.getTime() + 14 * 24 * 60 * 60 * 1000);

  const seenProjectIds = new Set<number>();
  const result: PartnerProject[] = [];

  for (const prodoc of prodocs) {
    if (seenProjectIds.has(prodoc.project_id)) continue;
    seenProjectIds.add(prodoc.project_id);

    const slug = projectSlug(prodoc.project_short_name, prodoc.project_title);
    const projectReports = (reportsByProject.get(prodoc.project_id) ?? [])
      .sort((a, b) => a.year - b.year);
    const projectUpdates = (updatesByProject.get(prodoc.project_id) ?? [])
      .sort((a, b) => a.year - b.year || a.id - b.id);
    const projectComments = commentsByProject.get(prodoc.project_id) ?? [];
    const openComments = projectComments.filter((c) => !c.partner_addressed && !c.resolved);

    // Actions: partner-editable (Open / Partner Review) reports + prodoc
    const actions: ProjectAction[] = [];
    for (const r of projectReports) {
      if (isPartnerEditable(r.status)) {
        const dueDate = r.report_submission_date ? new Date(r.report_submission_date) : null;
        const overdue = r.report_submission_date != null && dueTone(r.report_submission_date, today) === "overdue";
        const dueSoon = dueDate != null && !overdue && dueDate <= soonLimit;
        actions.push({
          type: "report",
          label: `Complete ${reportName(r.year, r.report_type)}`,
          href: `/partner/report-editor/${slug}/${r.year}/overview`,
          dueDateFormatted: r.report_submission_date ? formatDate(r.report_submission_date) : null,
          overdue,
          dueSoon,
          prodocStatus: null,
          commentCount: openComments.filter((c) => c.data_type === "report" && c.year === r.year).length,
          status: r.status,
          dueIso: r.report_submission_date ?? null,
        });
      }
    }
    // Open project updates requested by CRAF'd are to-dos too.
    for (const u of projectUpdates) {
      if (!isPartnerEditable(u.status)) continue;
      const dueDate = u.report_submission_date ? new Date(u.report_submission_date) : null;
      const overdue = u.report_submission_date != null && dueTone(u.report_submission_date, today) === "overdue";
      const dueSoon = dueDate != null && !overdue && dueDate <= soonLimit;
      actions.push({
        type: "update",
        label: `Complete Project Update ${updateName(u)}`,
        href: documentPath("/partner/project-updates", { ...u, data_type: "update" }, slug, firstUnlockedSection(u.unlocked_sections)),
        dueDateFormatted: u.report_submission_date ? formatDate(u.report_submission_date) : null,
        overdue,
        dueSoon,
        prodocStatus: null,
        commentCount: openComments.filter((c) => c.report_id === u.id).length,
        status: u.status,
        dueIso: u.report_submission_date ?? null,
      });
    }
    if (isPartnerEditable(prodoc.status)) {
      actions.push({
        type: "prodoc",
        label: "Complete Project Document",
        href: `/partner/prodoc-editor/${slug}/general`,
        dueDateFormatted: null,
        overdue: false,
        dueSoon: false,
        prodocStatus: prodoc.status,
        commentCount: openComments.filter((c) => c.data_type === "prodoc").length,
        status: prodoc.status,
        dueIso: null,
      });
    }

    const hasOverdue = actions.some((a) => a.overdue);
    const timeline = buildProjectTimeline(prodoc, projectReports, projectUpdates);

    // Detail tiles.
    const endIso = projectEndFor(prodoc);
    const endDate: Date | null = endIso ? new Date(endIso) : null;
    const stillWithPartner = [...projectReports, ...projectUpdates].filter(
      (d) => isPartnerEditable(d.status) && d.report_submission_date
    );
    const nextDue = stillWithPartner
      .map((d) => d.report_submission_date as string)
      .sort()[0] ?? null;
    const underReview = [
      ...(prodoc.status === "Under Review" ? [labels.partnerHome.timeline.projectDocument] : []),
      ...projectReports.filter((r) => r.status === "Under Review").map((r) => reportName(r.year, r.report_type)),
      ...projectUpdates.filter((u) => u.status === "Under Review").map((u) => `Project Update ${updateName(u)}`),
    ];

    // isPast: end date before today AND no actions
    let isPast = false;
    if (endDate) {
      isPast = endDate < today && actions.length === 0;
    }

    result.push({
      project_id: prodoc.project_id,
      slug,
      title: prodoc.project_title,
      short_name: prodoc.project_short_name,
      lead_org: prodoc.partner_short_name,
      role: isLead(prodoc) ? "lead" : "implementing",
      prodoc,
      reports: projectReports,
      updates: projectUpdates,
      actions,
      timeline,
      isPast,
      hasOverdue,
      mptfo_project_number: prodoc.mptfo_project_number ?? null,
      project_status: prodoc.project_status ?? null,
      grant_size_usd: prodoc.grant_size_usd ?? null,
      periodStart: prodoc.project_start_date ? formatDate(prodoc.project_start_date) : null,
      periodEnd: endDate ? formatDate(endDate) : null,
      periodMonths: prodoc.project_duration_months ?? null,
      openCommentCount: openComments.length,
      nextDeadlineIso: nextDue,
      nextDeadline: nextDue ? formatDate(nextDue) : null,
      underReview,
    });
  }

  return result.sort((a, b) => a.title.localeCompare(b.title));
}

// "2027-BR-TR" style name; the generic fallback already reads "Project Update 2027".
function updateName(u: UpdateDoc): string {
  const t = documentTitle({ ...u, data_type: "update" });
  return t.startsWith("Project Update ") ? t.slice("Project Update ".length) : t;
}

// The project's end: the explicit end date when set, else start + duration months (only when both
// exist, as before). Null when neither is known.
function projectEndFor(p: Report): string | null {
  if (p.end_date) return projectEndISO(null, null, p.end_date);
  return p.project_start_date && p.project_duration_months
    ? projectEndISO(p.project_start_date, p.project_duration_months, null)
    : null;
}

// Timeline order: Project Document → each Annual Report and Project Update (by due
// date; no due date → just before Project end) → Project end → Final Report →
// Closure. Each document dot shows its state: approved, with CRAF'd, or still with the
// partner (editing).
function buildProjectTimeline(prodoc: Report, reports: Report[], updates: UpdateDoc[] = []): TimelineEvent[] {
  const t = labels.partnerHome.timeline;
  const today = new Date();
  const soon = new Date(today.getTime() + 14 * 24 * 60 * 60 * 1000);

  const projectEndIso = projectEndFor(prodoc);
  const projectEnd: Date | null = projectEndIso ? new Date(projectEndIso) : null;
  // Final report is due six months after the project ends.
  const finalDueBy = projectEnd ? new Date(projectEnd) : null;
  if (finalDueBy) finalDueBy.setMonth(finalDueBy.getMonth() + 6);
  const noDueSentinel = projectEnd ? new Date(projectEnd.getTime() - 1) : new Date(8640000000000000 - 1);

  const isApproved = (status: string) => status === "Approved" || status === "Closed";

  // State + detail line for one document.
  function docState(d: Report, fallbackDue: Date | null): Pick<TimelineEvent, "state" | "detail" | "warn" | "soon" | "dueDate"> {
    if (isApproved(d.status)) {
      return {
        state: "approved",
        detail: d.approved_at ? t.approvedOn.replace("{date}", formatDate(d.approved_at)) : t.approved,
        warn: false,
      };
    }
    if (d.status === "Under Review") return { state: "crafd", detail: t.withCrafd, warn: false };
    if (isPartnerEditable(d.status)) {
      if (d.report_submission_date) {
        const due = new Date(d.report_submission_date);
        const overdue = dueTone(d.report_submission_date, today) === "overdue";
        return {
          state: "editing",
          detail: t.due.replace("{date}", formatDate(d.report_submission_date)),
          warn: overdue,
          soon: !overdue && due <= soon,
          dueDate: due,
        };
      }
      if (fallbackDue) return { state: "editing", detail: t.dueBy.replace("{date}", formatDate(fallbackDue)), warn: false, dueDate: fallbackDue };
      return { state: "editing", detail: t.inProgress, warn: false };
    }
    return { state: "pending", detail: "", warn: false };
  }

  // Project Document first, Closure last; everything between is sorted by date (due date
  // for reports / updates, the date itself for Project end). An undated document sits
  // just before Project end, and the sort is stable, so equal dates keep their order.
  const first: TimelineEvent = { label: t.projectDocument, ...docState(prodoc, null), _dateObj: new Date(0) };

  const middle: TimelineEvent[] = [
    ...[
      ...reports.filter((r) => r.report_type !== "final").map((r) => ({ r, label: reportName(r.year, r.report_type) })),
      ...updates.map((u) => ({ r: u as Report, label: `Project Update ${updateName(u)}` })),
    ].map(({ r, label }) => ({
      label,
      ...docState(r, null),
      _dateObj: r.report_submission_date ? new Date(r.report_submission_date) : noDueSentinel,
    })),
  ];

  // Project end.
  if (projectEnd) {
    middle.push({
      label: t.projectEnd,
      state: projectEnd < today ? "passed" : "pending",
      detail: formatDate(projectEnd),
      warn: false,
      _dateObj: projectEnd,
    });
  }

  // Final Report: its own state when it exists; a final report without a due date
  // (or none yet) reads "Due by <end + 6 months>".
  const finalReport = reports.find((r) => r.report_type === "final");
  const dueByText = finalDueBy ? t.dueBy.replace("{date}", formatDate(finalDueBy)) : "";
  if (finalReport) {
    middle.push({ label: t.finalReport, ...docState(finalReport, finalDueBy), _dateObj: finalDueBy ?? noDueSentinel });
  } else {
    middle.push({ label: t.finalReport, state: "pending", detail: dueByText, warn: false, ...(finalDueBy ? { dueDate: finalDueBy } : {}), _dateObj: finalDueBy ?? noDueSentinel });
  }
  middle.sort((a, b) => a._dateObj.getTime() - b._dateObj.getTime());

  // Closure: done once the final report is approved.
  const last: TimelineEvent = {
    label: t.closure,
    state: finalReport && isApproved(finalReport.status) ? "approved" : "pending",
    detail: "",
    warn: false,
    _dateObj: finalDueBy ?? noDueSentinel,
  };

  const events = [first, ...middle, last];

  return events;
}
