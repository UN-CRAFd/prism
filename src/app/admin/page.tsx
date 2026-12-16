"use client";

export const dynamic = "force-dynamic";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Building2, ChevronRight, ClipboardList, FilePen, FolderKanban, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin/shared";
import { QueueFilterMenu } from "@/components/admin/queue-filter-menu";
import { useAuth } from "@/lib/auth-context";
import { editorTabFor } from "@/lib/report-sections";
import { reportStatusLabel } from "@/lib/status-label";
import { isPartnerEditable } from "@/lib/report-status";
import { documentPath, firstUnlockedSection } from "@/lib/project-updates";
import { useReportCompletion } from "@/components/admin/report-components";
import { cn, formatDate, formatGreetingDate, projectSlug, shortName, timeAgo } from "@/lib/utils";
import type { Report } from "@/lib/types";
import labels from "@/lib/labels";

// Admin-scoped comment (the home page only needs the partner-addressed ones, plus a count of open ones).
interface AdminComment {
  id: number;
  section: string;
  year: number;
  report_type: "annual" | "final" | null;
  data_type: "report" | "prodoc";
  project_title: string;
  project_short_name: string | null;
  partner_short_name: string | null;
  resolved: boolean;
  partner_addressed: boolean;
  archived?: boolean;
  body?: string | null;
  author?: string | null;
  created_at?: string;
}

// An entry of /api/partner-feedback (admin list); the Home queue shows the new (not yet reviewed) ones.
interface FeedbackEntry {
  id: number;
  created_at: string;
  seen_at: string | null;
  what_was_easy: string | null;
  what_was_hard: string | null;
  suggestions: string | null;
  report_id: number | null;
  partner_short_name: string | null;
  partner_long_name: string | null;
  report_data_type: "report" | "prodoc" | "update" | null;
  report_type: "annual" | "final" | null;
  report_year: number | null;
  project_title: string | null;
}

interface Counts {
  partners: number;
  projects: number;
  reports: number;
  updates: number;
}

// One row in the action queue.
interface QueueRow {
  key: string;
  href: string;
  title: string;
  partner: string;
  meta: string;
  overdue?: boolean;
  pill: { label: string; className: string } | null;
  action: "Review" | "Open" | "Read" | "View";
  dot: string;
  /** One-line preview shown under the meta line (feedback answer / comment text). */
  preview?: string;
  /** YYYY-MM-DD the item was last submitted for review (reports.submitted_at). */
  submittedAt?: string;
}

const QUEUE_CLOSED_KEY = "prism.admin.home.closedQueueGroups";
const PILL_BASE = "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold shrink-0";
const DAY_MS = 86_400_000;
const DUE_WINDOW_DAYS = 30;
const RECENT_DAYS = 7;

// One status pill for every queue row: Open · NN% / Under Review / the plain status label.
function statusPill(status: string, pct: number): QueueRow["pill"] {
  if (isPartnerEditable(status)) {
    return { label: labels.adminPagesHome.pillOpen.replace("{pct}", String(pct)), className: `${PILL_BASE} bg-crafd-grey-100 text-crafd-grey-800` };
  }
  if (status === "Under Review") {
    return { label: labels.adminPagesHome.pillUnderReview, className: `${PILL_BASE} bg-crafd-yellow-200 text-black` };
  }
  return { label: reportStatusLabel(status as Report["status"]), className: `${PILL_BASE} border border-crafd-grey-400 bg-white text-crafd-grey-800` };
}

// "3 Dec 2026" from a plain YYYY-MM-DD.
function formatSubmitted(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

const notArchived = (r: { archived?: boolean }) => r.archived !== true;

// Plain YYYY-MM-DD dates are parsed as local midnight to avoid UTC shifts.
function parseDue(date: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00`) : new Date(date);
}

function documentLabel(r: Report): string {
  const L = labels.adminPagesHome;
  if (r.data_type === "prodoc") return L.documentProjectDocument;
  if (r.data_type === "update") return L.documentProjectUpdate.replace("{year}", String(r.year));
  return (r.report_type === "final" ? L.documentFinalReport : L.documentAnnualReport).replace("{year}", String(r.year));
}

function documentHref(r: Report): string {
  const slug = projectSlug(r.project_short_name, r.project_title);
  if (r.data_type === "prodoc") return `/admin/prodoc-editor/${slug}/general`;
  if (r.data_type === "update") {
    return documentPath(
      "/admin/project-update-editor",
      { ...r, data_type: "update" },
      slug,
      firstUnlockedSection(r.unlocked_sections)
    );
  }
  return `/admin/report-editor/${slug}/${r.year}/overview`;
}

// A Portfolio card: icon in a circle on the left, number on top and label underneath.
function StatCard({
  icon: Icon,
  label,
  value,
  href,
}: {
  icon: LucideIcon;
  label: string;
  /** undefined while loading */
  value: number | undefined;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-lg border border-crafd-grey-100 bg-white p-4 cursor-pointer transition-colors hover:border-crafd-grey-200"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-crafd-yellow-100">
        <Icon className="size-5 text-crafd-grey-800" />
      </span>
      <span className="flex flex-col min-w-0">
        <span className="text-2xl font-bold leading-tight tabular-nums">
          {value ?? <span className="inline-block w-6 h-6 align-middle bg-crafd-grey-100 animate-pulse rounded" />}
        </span>
        <span className="text-sm text-crafd-grey-800">{label}</span>
      </span>
    </Link>
  );
}

export default function AdminHomePage() {
  const { user } = useAuth();
  const router = useRouter();
  const [counts, setCounts] = useState<Counts | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [updates, setUpdates] = useState<Report[]>([]);
  const [prodocs, setProdocs] = useState<Report[]>([]);
  const [comments, setComments] = useState<AdminComment[]>([]);
  const [feedback, setFeedback] = useState<FeedbackEntry[]>([]);
  const [orgSuggestionCount, setOrgSuggestionCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [greeting, setGreeting] = useState<"day" | "morning" | "afternoon" | "evening">("day");
  const [today, setToday] = useState<Date | null>(null);
  // Organisation filter and sort live in the URL (?org=A&org=B&sort=newest) so a refresh keeps them.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const orgSel = useMemo(() => searchParams.getAll("org"), [searchParams]);
  const sortDir: "oldest" | "newest" = searchParams.get("sort") === "newest" ? "newest" : "oldest";
  function updateUrl(next: { org?: string[]; sort?: "oldest" | "newest" }) {
    const p = new URLSearchParams(searchParams.toString());
    if (next.org) {
      p.delete("org");
      next.org.forEach((o) => p.append("org", o));
    }
    if (next.sort) {
      if (next.sort === "oldest") p.delete("sort");
      else p.set("sort", next.sort);
    }
    const q = p.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  }
  // Pill filter for the Action queue (component state only; reload shows the normal view).
  const [filter, setFilter] = useState<"review" | "due" | "feedback" | "comments" | "organizations" | null>(null);
  // Queue groups the admin has folded, remembered per browser. Storage can fail (private mode,
  // blocked): then everything simply stays open.
  const [closedGroups, setClosedGroups] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(QUEUE_CLOSED_KEY);
      const v = raw ? JSON.parse(raw) : [];
      if (Array.isArray(v)) setClosedGroups(v.filter((x): x is string => typeof x === "string"));
    } catch { /* default: all open */ }
  }, []);
  function toggleGroup(id: string) {
    setClosedGroups((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { localStorage.setItem(QUEUE_CLOSED_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }

  useEffect(() => {
    // Client-only, to avoid a hydration mismatch.
    const now = new Date();
    setToday(now);
    const hour = now.getHours();
    setGreeting(hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening");

    async function load() {
      try {
        const [rRes, pRes, prRes, cRes, pdRes, uRes] = await Promise.all([
          fetch("/api/reports?data_type=report"),
          fetch("/api/partners"),
          fetch("/api/projects"),
          fetch("/api/comments?scope=admin"),
          fetch("/api/reports?data_type=prodoc"),
          fetch("/api/reports?data_type=update"),
        ]);
        const rs: Report[] = rRes.ok ? await rRes.json() : [];
        const partners: { archived?: boolean }[] = pRes.ok ? await pRes.json() : [];
        const projects: { archived?: boolean }[] = prRes.ok ? await prRes.json() : [];
        const cs: AdminComment[] = cRes.ok ? await cRes.json() : [];
        const pds: Report[] = pdRes.ok ? await pdRes.json() : [];
        const us: Report[] = uRes.ok ? await uRes.json() : [];

        const liveReports = rs.filter(notArchived);
        setReports(liveReports);
        setUpdates(us.filter(notArchived));
        setProdocs(pds.filter(notArchived));
        setComments(cs.filter(notArchived));
        setCounts({
          partners: partners.filter(notArchived).length,
          projects: projects.filter(notArchived).length,
          reports: liveReports.length,
          updates: us.filter(notArchived).length,
        });
      } catch {
        // silently fail
      } finally {
        setLoading(false);
      }
    }
    load();

    // New partner feedback (seen_at is null, i.e. not yet reviewed): its own fetch, so a failure here never touches the others.
    fetch("/api/partner-feedback")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: FeedbackEntry[] | null) => setFeedback(Array.isArray(d) ? d.filter((f) => f.seen_at === null) : []))
      .catch(() => {});

    // New organization names awaiting review (Settings › Implementing organizations); own fetch too.
    fetch("/api/admin/org-suggestions")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { suggestions?: unknown[] } | null) => setOrgSuggestionCount(Array.isArray(d?.suggestions) ? d.suggestions.length : 0))
      .catch(() => {});
  }, []);

  // ── Awaiting review: everything Under Review + comments the partner addressed ──
  const reviewRows = useMemo(() => {
    const docs: { sort: number; row: QueueRow }[] = [...prodocs, ...reports, ...updates]
      .filter((r) => r.status === "Under Review")
      .map((r) => {
        const when = r.submitted_at ?? r.last_edited ?? (r as { updated_at?: string }).updated_at ?? r.created_at;
        return {
          sort: new Date(when).getTime() || 0,
          row: {
            key: `doc-${r.data_type}-${r.id}`,
            href: documentHref(r),
            title: `${r.project_title} — ${documentLabel(r)}`,
            partner: shortName(r.partner_short_name),
            meta: r.submitted_at ?? r.under_review_at ? "" : labels.adminPagesHome.lastEdited.replace("{time}", today ? timeAgo(when) : "").trim(),
            submittedAt: r.submitted_at ?? r.under_review_at ?? undefined,
            pill: statusPill(r.status, 0),
            action: "Review",
            dot: "bg-crafd-yellow",
          },
        };
      });
    const addressed = comments
      .filter((c) => c.partner_addressed && !c.resolved)
      .map((c) => {
        const slug = projectSlug(c.project_short_name, c.project_title);
        return {
          sort: 0,
          row: {
            key: `comment-${c.id}`,
            href:
              c.data_type === "prodoc"
                ? `/admin/prodoc-editor/${slug}/${c.section}`
                : `/admin/report-editor/${slug}/${c.year}/${editorTabFor(c.section)}`,
            title: labels.adminPagesHome.commentAddressedTitle.replace("{section}", c.section),
            partner: shortName(c.partner_short_name),
            meta: `${c.project_short_name ?? c.project_title} · ${c.year}`,
            pill: { label: labels.adminPagesHome.pillAddressed, className: `${PILL_BASE} bg-crafd-yellow-200 text-black` },
            action: "Review" as const,
            dot: "bg-crafd-yellow",
          } satisfies QueueRow,
        };
      });
    // Current order (newest activity first); the submitted-date sort is applied on top of it below.
    return [...docs, ...addressed].sort((a, b) => b.sort - a.sort).map((x): QueueRow => x.row);
  }, [prodocs, reports, updates, comments, today]);

  // ── Due soon: open reports/updates due within 30 days or already past ──
  const dueDocs = useMemo(() => {
    if (!today) return [];
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const limit = start + DUE_WINDOW_DAYS * DAY_MS;
    return [...reports, ...updates]
      .filter((r) => isPartnerEditable(r.status) && r.report_submission_date)
      .map((r) => ({ r, due: parseDue(r.report_submission_date as string), start }))
      .filter(({ due }) => !Number.isNaN(due.getTime()) && due.getTime() <= limit)
      .sort((a, b) => a.due.getTime() - b.due.getTime());
  }, [reports, updates, today]);

  // Documents (ProDocs, reports, updates) edited in the last 7 days, newest first.
  const recentEdits = useMemo(() => {
    if (!today) return [];
    const cutoff = today.getTime() - RECENT_DAYS * DAY_MS;
    return [...prodocs, ...reports, ...updates]
      .filter((r) => r.last_edited && new Date(r.last_edited).getTime() >= cutoff)
      .sort((a, b) => new Date(b.last_edited as string).getTime() - new Date(a.last_edited as string).getTime());
  }, [prodocs, reports, updates, today]);

  const completion = useReportCompletion(
    useMemo(() => {
      const byId = new Map<number, Report>();
      for (const { r } of dueDocs) byId.set(r.id, r);
      for (const r of recentEdits) if (!byId.has(r.id)) byId.set(r.id, r);
      return [...byId.values()];
    }, [dueDocs, recentEdits])
  );

  const dueRows: QueueRow[] = dueDocs.map(({ r, due, start }) => {
    const overdue = due.getTime() < start;
    const dueText = formatDate(r.report_submission_date as string);
    return {
      key: `due-${r.data_type}-${r.id}`,
      href: documentHref(r),
      title: `${r.project_title} — ${documentLabel(r)}`,
      partner: shortName(r.partner_short_name),
      meta: [
        overdue ? labels.adminPagesHome.overdueSince.replace("{date}", dueText) : labels.adminPagesHome.due.replace("{date}", dueText),
        r.last_edited ? labels.adminPagesHome.edited.replace("{time}", timeAgo(r.last_edited)) : "",
      ]
        .filter(Boolean)
        .join(" · "),
      overdue,
      pill: statusPill(r.status, completion[r.id] ?? 0),
      action: "Open",
      dot: overdue ? "bg-red-600" : "bg-crafd-grey-400",
    };
  });

  // ── Recent edits ──
  const activityRows: QueueRow[] = [
    ...recentEdits.map(
      (r): QueueRow => ({
        key: `activity-${r.data_type}-${r.id}`,
        href: documentHref(r),
        title: `${r.project_title} — ${documentLabel(r)}`,
        partner: shortName(r.partner_short_name),
        meta: labels.adminPagesHome.edited.replace("{time}", today ? timeAgo(r.last_edited as string) : "").trim(),
        pill: statusPill(r.status, completion[r.id] ?? 0),
        action: "Open",
        dot: "bg-crafd-grey-400",
      })
    ),
  ];

  // ── New partner feedback: one row per entry not yet reviewed ──
  const plainText = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const feedbackRows: QueueRow[] = feedback.map((f) => {
    const answer = ([
      [labels.adminPagesHome.feedbackQuestions.easy, f.what_was_easy],
      [labels.adminPagesHome.feedbackQuestions.hard, f.what_was_hard],
      [labels.adminPagesHome.feedbackQuestions.suggestions, f.suggestions],
    ] as const).find(([, v]) => v && v.trim());
    const doc =
      f.report_id == null || !f.report_data_type
        ? labels.adminPagesHome.generalFeedback
        : `${documentLabel({ data_type: f.report_data_type, report_type: f.report_type, year: f.report_year } as Report)}${f.project_title ? ` – ${f.project_title}` : ""}`;
    return {
      key: `feedback-${f.id}`,
      href: "/admin/partner-feedback?filter=new",
      title: f.partner_long_name || shortName(f.partner_short_name) || labels.adminPagesHome.partnerFallback,
      partner: shortName(f.partner_short_name),
      meta: `${doc}${today ? ` · ${timeAgo(f.created_at)}` : ""}`,
      preview: answer ? `${answer[0]} ${plainText(answer[1] as string)}` : undefined,
      pill: null,
      action: "View",
      dot: "bg-crafd-yellow",
    };
  });

  // ── Open comments: the same set the pill counts (not resolved, not yet addressed) ──
  const openCommentRows: QueueRow[] = comments
    .filter((c) => !c.resolved && !c.partner_addressed)
    .map((c) => {
      const label = documentLabel({ data_type: c.data_type, report_type: c.report_type, year: c.year } as Report);
      return {
        key: `open-comment-${c.id}`,
        href: "/admin/comments",
        title: `${c.project_title} — ${label}`,
        partner: shortName(c.partner_short_name),
        meta: [shortName(c.partner_short_name), c.section, c.author, c.created_at && today ? timeAgo(c.created_at) : ""]
          .filter(Boolean)
          .join(" · "),
        preview: c.body ? plainText(c.body) : undefined,
        pill: null,
        action: "View",
        dot: "bg-crafd-grey-400",
      };
    });

  // ── New organization names to review: one row, shown when there is at least one ──
  const orgSuggestionRows: QueueRow[] =
    orgSuggestionCount > 0
      ? [{
          key: "org-suggestions",
          href: "/admin/settings?tab=general&open=implementingOrganizations",
          title: labels.adminPagesHome.reviewOrgsTitle.replace("{count}", String(orgSuggestionCount)),
          partner: "",
          meta: labels.adminPagesHome.reviewOrgsMeta,
          pill: { label: labels.adminPagesHome.pillNew.replace("{count}", String(orgSuggestionCount)), className: `${PILL_BASE} bg-crafd-yellow-200 text-black` },
          action: "Review",
          dot: "bg-crafd-yellow",
        }]
      : [];

  // Organisation filter applies to the queue rows only.
  const orgs = Array.from(
    new Set([...reviewRows, ...dueRows, ...activityRows, ...feedbackRows, ...openCommentRows].map((r) => r.partner).filter(Boolean))
  ).sort();
  const inOrg = (r: QueueRow) => orgSel.length === 0 || orgSel.includes(r.partner);
  // Rows with a submitted date sort by it; rows without one stay at the bottom in their current order.
  const sortedReview = (() => {
    const dated = reviewRows.filter((r) => r.submittedAt);
    const undated = reviewRows.filter((r) => !r.submittedAt);
    dated.sort((a, b) => (sortDir === "oldest" ? 1 : -1) * (a.submittedAt as string).localeCompare(b.submittedAt as string));
    return [...dated, ...undated];
  })();
  const groups = [
    { id: "review" as const, title: labels.adminPagesHome.groups.awaitingReview, rows: sortedReview.filter(inOrg) },
    { id: "due" as const, title: labels.adminPagesHome.groups.dueSoon, rows: dueRows.filter(inOrg) },
  ].filter((g) => !filter || g.id === filter);
  // The pill filters show one group only, so Recent edits is hidden while one is active.
  const visibleActivity = filter ? [] : activityRows.filter(inOrg);
  // Shown after Recent edits in the normal view, or alone when their pill is active.
  const extraGroups = [
    { id: "feedback" as const, title: labels.adminPagesHome.groups.newFeedback, rows: feedbackRows.filter(inOrg) },
    { id: "comments" as const, title: labels.adminPagesHome.groups.openComments, rows: openCommentRows.filter(inOrg) },
    { id: "organizations" as const, title: labels.adminPagesHome.groups.newOrganizationNames, rows: orgSuggestionRows },
  ].filter((g) => !filter || g.id === filter);
  const allEmpty =
    groups.every((g) => g.rows.length === 0) && visibleActivity.length === 0 && extraGroups.every((g) => g.rows.length === 0);

  const toReview = reviewRows.length;
  const dueSoon = dueRows.length;
  const openComments = openCommentRows.length;
  const newFeedback = feedbackRows.length;

  const pills: { label: string; value: number; red?: boolean; filter: "review" | "due" | "feedback" | "comments" | "organizations" }[] = [
    { label: labels.adminPagesHome.pills.toReview, value: toReview, filter: "review" },
    { label: labels.adminPagesHome.pills.dueOrOverdue, value: dueSoon, red: dueRows.some((r) => r.overdue), filter: "due" },
    { label: labels.adminPagesHome.pills.newFeedback, value: newFeedback, filter: "feedback" },
    { label: labels.adminPagesHome.pills.openComments, value: openComments, filter: "comments" },
    { label: labels.adminPagesHome.pills.newOrganizationNames, value: orgSuggestionCount, filter: "organizations" },
  ];

  const portfolio = [
    { label: labels.adminPagesHome.portfolio.partners, value: counts?.partners, href: "/admin/partners", icon: Building2 },
    { label: labels.adminPagesHome.portfolio.projects, value: counts?.projects, href: "/admin/projects", icon: FolderKanban },
    { label: labels.adminPagesHome.portfolio.projectReports, value: counts?.reports, href: "/admin/reports", icon: ClipboardList },
    { label: labels.adminPagesHome.portfolio.projectUpdates, value: counts?.updates, href: "/admin/project-updates", icon: FilePen },
  ];

  function renderRow(r: QueueRow) {
    return (
      <div
        key={r.key}
        role="link"
        tabIndex={0}
        onClick={() => router.push(r.href)}
        onKeyDown={(e) => {
          if (e.key === "Enter") router.push(r.href);
        }}
        className={cn("flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors", r.overdue ? "bg-red-50 hover:bg-red-100/60" : "hover:bg-crafd-yellow-50")}
      >
        <span className={`size-2 rounded-full shrink-0 ${r.dot}`} />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate" title={r.title}>{r.title}</p>
          <p
            className="text-xs text-crafd-grey-600 mt-0.5 truncate"
            title={[r.partner, r.meta].filter(Boolean).join(" · ")}
          >
            {r.partner}
            {r.partner && r.meta ? " · " : ""}
            {r.overdue ? (
              <>
                <span className="text-red-600">{r.meta.split(" · ")[0]}</span>
                {r.meta.includes(" · ") ? ` · ${r.meta.split(" · ").slice(1).join(" · ")}` : ""}
              </>
            ) : (
              r.meta
            )}
          </p>
          {r.preview && (
            <p className="text-xs text-crafd-grey-800 mt-0.5 truncate" title={r.preview}>{r.preview}</p>
          )}
        </div>
        {r.submittedAt && (
          <span className="text-xs text-crafd-grey-600 shrink-0 hidden sm:inline">{labels.adminPagesHome.submitted.replace("{date}", formatSubmitted(r.submittedAt))}</span>
        )}
        {r.pill && <span className={`${r.pill.className} hidden sm:inline-flex`}>{r.pill.label}</span>}
        <Button
          size="sm"
          variant={r.action === "Review" ? "brand" : "add"}
          className="cursor-pointer shrink-0"
          onClick={(e) => {
            e.stopPropagation();
            router.push(r.href);
          }}
        >
          {labels.adminPagesHome.actions[r.action]}
        </Button>
      </div>
    );
  }

  const header = "px-4 py-2 bg-crafd-grey-100/50 text-xs font-semibold uppercase tracking-wide text-crafd-grey-600";

  // A collapsible queue group: chevron + title · count; clicking the header folds it. While a
  // pill filter is active its group is forced open (the saved state is left alone).
  function renderGroup(id: string, title: string, rows: QueueRow[]) {
    const open = !!filter || !closedGroups.includes(id);
    return (
      <div key={id}>
        <button
          type="button"
          onClick={() => { if (!filter) toggleGroup(id); }}
          aria-expanded={open}
          className={cn(header, "flex w-full items-center gap-2 text-left", filter ? "cursor-default" : "cursor-pointer hover:bg-crafd-grey-100")}
        >
          <ChevronRight className={cn("size-4 shrink-0 transition-transform", open && "rotate-90")} aria-hidden />
          {title} · {rows.length}
        </button>
        <div className="divide-y divide-crafd-grey-100" hidden={!open}>{rows.map(renderRow)}</div>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-white">
      <PageHeader
        title={
          today
            ? labels.adminPagesHome.greeting
                .replace("{greeting}", labels.adminPagesHome.greetings[greeting])
                .replace("{name}", user?.name ?? labels.adminPagesHome.adminFallbackName)
            : labels.adminPagesHome.greetingFallback
        }
        description={today ? formatGreetingDate(today) : ""}
      />
      <div className="mx-auto max-w-[1100px] px-8 py-10 space-y-10">
        {/* Portfolio */}
        <section>
          <div className="flex items-center min-h-8 mb-3">
            <h2 className="text-xl font-semibold">{labels.adminPagesHome.portfolioHeading}</h2>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {portfolio.map((p) => (
              <StatCard key={p.href} icon={p.icon} label={p.label} value={p.value} href={p.href} />
            ))}
          </div>
        </section>

        {/* Action queue */}
        <section>
          <div className="flex items-center justify-between gap-4 mb-3">
            <h2 className="text-xl font-semibold">{labels.adminPagesHome.actionQueueHeading}</h2>
            <QueueFilterMenu
              orgOptions={orgs}
              orgs={orgSel}
              sort={sortDir}
              onOrgsChange={(org) => updateUrl({ org })}
              onSortChange={(sort) => updateUrl({ sort })}
            />
          </div>

          {/* Filter pills: counts of what needs attention; each links to its page or jumps to the queue. */}
          <div className="flex flex-wrap gap-[10px] mb-4">
            {pills.map((t) => {
              const active = filter === t.filter;
              const cls = cn(
                "inline-flex items-center gap-[10px] rounded-md border px-[18px] py-[10px] text-[15px] font-semibold text-black cursor-pointer transition-colors",
                active
                  ? "border-crafd-yellow bg-crafd-yellow-400"
                  : "border-crafd-grey-200 bg-white hover:border-crafd-grey-400"
              );
              const body = (
                <>
                  {t.label}
                  <span
                    className={cn(
                      "inline-flex min-w-[26px] items-center justify-center rounded-full px-[9px] py-[2px] text-[13px] font-semibold tabular-nums",
                      active
                        ? "bg-crafd-grey-900 text-white"
                        : t.red && !loading && t.value > 0
                          ? "bg-[#C62828] text-white"
                          : !loading && t.value > 0 ? "bg-[#F1B434] text-crafd-grey-900" : "bg-crafd-grey-100 text-crafd-grey-800"
                    )}
                  >
                    {loading ? "–" : t.value}
                  </span>
                </>
              );
              return (
                <button
                  key={t.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(active ? null : t.filter)}
                  className={cls}
                >
                  {body}
                </button>
              );
            })}
            {filter && (
              <button
                type="button"
                onClick={() => setFilter(null)}
                className="inline-flex items-center gap-1 px-2 text-sm text-crafd-grey-800 hover:underline cursor-pointer"
              >
                <X className="size-3.5" /> {labels.adminPagesHome.clearFilter}
              </button>
            )}
          </div>

          {loading ? (
            <div className="rounded-lg border border-crafd-grey-100 divide-y divide-crafd-grey-100">
              {[0, 1, 2].map((i) => (
                <div key={i} className="px-4 py-3.5 space-y-1.5">
                  <div className="h-3.5 w-56 bg-muted animate-pulse rounded" />
                  <div className="h-3 w-40 bg-muted animate-pulse rounded" />
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-crafd-grey-100 overflow-hidden divide-y divide-crafd-grey-100">
              {allEmpty && (
                <p className="px-4 py-10 text-center text-sm text-crafd-grey-600">
                  {filter ? labels.adminPagesHome.emptyFiltered : labels.adminPagesHome.emptyQueue}
                </p>
              )}
              {groups.map((g) => g.rows.length > 0 && renderGroup(g.id, g.title, g.rows))}
              {visibleActivity.length > 0 && renderGroup("activity", labels.adminPagesHome.recentEdits, visibleActivity)}
              {extraGroups.map((g) => g.rows.length > 0 && renderGroup(g.id, g.title, g.rows))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
