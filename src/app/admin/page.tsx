"use client";

export const dynamic = "force-dynamic";

import { useEffect, useState } from "react";
import { editorTabFor } from "@/lib/report-sections";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import labels from "@/lib/labels";
import {
  ClipboardList,
  Building2,
  FolderKanban,
  CheckCircle2,
  Clock,
  ArrowRight,
  TrendingUp,
  Users,
  Contact,
  MessageSquare,
  FileText,
  Lightbulb,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { reportStatusStyle } from "@/lib/reports";
import { reportStatusLabel } from "@/lib/status-label";
import { projectSlug, timeAgo, shortName } from "@/lib/utils";
import { CommentContextBadges } from "@/components/comment-context-badges";
import { toDisplayHtml } from "@/lib/richtext";
import type { Report } from "@/lib/types";

type ReportRow = Report;

// A report augmented with the most recent partner-edit time (from /api/reports/activity).
type ActivityReport = ReportRow & { last_activity: string };

// A prodoc row as returned by /api/reports?data_type=prodoc (includes updated_at).
interface ProdocRow {
  id: number;
  project_title: string;
  project_short_name: string | null;
  partner_short_name: string;
  status: string;
  updated_at: string;
}

// Admin-scoped comment awaiting CRAF'd review (partner marked it addressed).
interface ReviewComment {
  id: number;
  section: string;
  body: string;
  year: number;
  report_type: "annual" | "final" | null;
  data_type: "report" | "prodoc";
  project_title: string;
  project_short_name: string | null;
  partner_short_name: string | null;
  item_label: string | null;
}

interface StatsData {
  totalReports: number;
  authorizedReports: number;
  pendingReports: number;
  totalPartners: number;
  totalProjects: number;
  totalContacts: number;
  resolvedComments: number;
  totalComments: number;
  recentReports: ReportRow[];
}

const quickLinks = [
  {
    href: "/admin/partners",
    label: "Partners",
    description: "Manage partner organizations",
    icon: Building2,
    countKey: "totalPartners" as const,
  },
  {
    href: "/admin/projects",
    label: "Projects",
    description: "Manage project entries",
    icon: FolderKanban,
    countKey: "totalProjects" as const,
  },
  {
    href: "/admin/reports",
    label: "Reports",
    description: "Manage reporting periods",
    icon: ClipboardList,
    countKey: "totalReports" as const,
  },
  {
    href: "/admin/comments",
    label: "Comments",
    description: "Manage and resolve comments",
    icon: MessageSquare,
    countKey: null,
    // Shows resolved/total rather than a plain count.
    ratioKeys: ["resolvedComments", "totalComments"] as const,
  },
  {
    href: "/admin/contacts",
    label: "Contacts",
    description: "Manage partner contacts",
    icon: Contact,
    countKey: "totalContacts" as const,
  },
];

export default function AdminHomePage() {
  const { user } = useAuth();
  const router = useRouter();
  const [stats, setStats] = useState<StatsData | null>(null);
  const [recentActivity, setRecentActivity] = useState<ActivityReport[]>([]);
  const [reviewComments, setReviewComments] = useState<ReviewComment[]>([]);
  const [underReviewProdocs, setUnderReviewProdocs] = useState<ProdocRow[]>([]);
  const [unseenFeedback, setUnseenFeedback] = useState(0);
  const [loading, setLoading] = useState(true);
  const [greeting, setGreeting] = useState("Good day");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);

    async function loadStats() {
      try {
        const [rRes, pRes, prRes, ctRes, aRes, cRes, pdRes] = await Promise.all([
          fetch("/api/reports?data_type=report"),
          fetch("/api/partners"),
          fetch("/api/projects"),
          fetch("/api/partner-contacts"),
          fetch("/api/reports/activity?limit=6"),
          fetch("/api/comments?scope=admin"),
          fetch("/api/reports?data_type=prodoc"),
        ]);
        const reports: ReportRow[] = rRes.ok ? await rRes.json() : [];
        const partners: unknown[] = pRes.ok ? await pRes.json() : [];
        const projects: unknown[] = prRes.ok ? await prRes.json() : [];
        const contacts: unknown[] = ctRes.ok ? await ctRes.json() : [];
        const activity: ActivityReport[] = aRes.ok ? await aRes.json() : [];
        const allComments: (ReviewComment & { resolved: boolean; partner_addressed: boolean })[] =
          cRes.ok ? await cRes.json() : [];
        const allProdocs: ProdocRow[] = pdRes.ok ? await pdRes.json() : [];

        const authorized = reports.filter((r) => r.authorized).length;
        const recent = [...reports]
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
          .slice(0, 5);

        // Comments the partner has marked addressed but CRAF'd hasn't confirmed yet
        // — mirrors the "Completed by partner" bucket on the Comments tab.
        const toReview = allComments.filter((c) => c.partner_addressed && !c.resolved);

        setStats({
          totalReports: reports.length,
          authorizedReports: authorized,
          pendingReports: reports.length - authorized,
          totalPartners: partners.length,
          totalProjects: projects.length,
          totalContacts: contacts.length,
          resolvedComments: allComments.filter((c) => c.resolved).length,
          totalComments: allComments.length,
          recentReports: recent,
        });
        setRecentActivity(activity);
        setReviewComments(toReview);
        setUnderReviewProdocs(allProdocs.filter((p) => p.status === "Under Review"));
      } catch {
        // silently fail
      } finally {
        setLoading(false);
      }
    }
    loadStats();

    // Unseen partner feedback: its own fetch, so a failure here never touches the others.
    fetch("/api/partner-feedback?count=unseen")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { unseen?: number } | null) => setUnseenFeedback(typeof d?.unseen === "number" ? d.unseen : 0))
      .catch(() => {});

    // Calculate greeting on client only to avoid hydration mismatch
    const hour = new Date().getHours();
    setGreeting(hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");
  }, []);

  const statCards = [
    { label: "Total Reports",  value: stats?.totalReports,       icon: ClipboardList, color: "text-crafd-yellow-900" },
    { label: "Authorized",     value: stats?.authorizedReports,  icon: CheckCircle2,  color: "text-green-600" },
    { label: "Pending",        value: stats?.pendingReports,     icon: Clock,         color: "text-crafd-yellow-900" },
    { label: "Partners",       value: stats?.totalPartners,      icon: Users,         color: "text-crafd-yellow-900" },
    { label: "Projects",       value: stats?.totalProjects,      icon: FolderKanban,  color: "text-green-600" },
  ];

  return (
    <div className="flex flex-col min-h-full bg-background">
      <div className="bg-neutral-950 text-white px-8 h-32 flex flex-col justify-center">
        <h1 className="t-title-banner">
          {mounted ? `${greeting}, ${user?.name ?? "Admin"}` : "Good day, Admin"}
        </h1>
        <p className="text-neutral-400 text-sm mt-2">
          Administrator Dashboard
        </p>
      </div>

      <div className="flex-1 px-8 py-8 space-y-8">

        {/* Stat cards */}
        <div className="grid grid-cols-5 gap-4 hidden">
          {statCards.map(({ label, value, icon: Icon, color }) => (
            <div key={label} className="rounded-xl border bg-card px-4 py-3 flex items-center gap-3">
              <Icon className={`size-5 shrink-0 ${color}`} />
              <div className="min-w-0">
                <p className="text-xl font-bold">
                  {loading
                    ? <span className="inline-block w-8 h-5 bg-muted animate-pulse rounded" />
                    : (value ?? "0")}
                </p>
                <p className="text-xs text-muted-foreground">{label}</p>
              </div>
            </div>
          ))}
        </div>

        {/* New partner feedback (admin alert; nothing when there is none) */}
        {mounted && unseenFeedback > 0 && (
          <Notice
            variant="info"
            icon={<Lightbulb />}
            action={
              <Button variant="outline" size="sm" onClick={() => router.push("/admin/partner-feedback")}>
                View
              </Button>
            }
          >
            {unseenFeedback} new partner feedback
          </Notice>
        )}

        {/* Quick access */}
        <div>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
            {quickLinks.map((link) => {
              const { href, label, description, icon: Icon, countKey } = link;
              const ratioKeys = "ratioKeys" in link ? link.ratioKeys : null;
              const count = countKey && stats ? stats[countKey] : null;
              const ratio = ratioKeys && stats ? `${stats[ratioKeys[0]]}/${stats[ratioKeys[1]]}` : null;
              const display = ratio ?? (count != null ? String(count) : null);
              return (
                <button
                  key={href}
                  onClick={() => router.push(href)}
                  className="group rounded-xl border border-crafd-yellow-400 bg-gradient-to-br from-crafd-yellow-100 to-crafd-yellow-200 p-5 text-left transition-shadow hover:shadow-md cursor-pointer text-neutral-900"
                >
                  <div className="flex items-center gap-2">
                    <Icon className="size-5 shrink-0 text-crafd-yellow-900" />
                    <p className="text-sm font-bold uppercase tracking-wide">{label}</p>
                  </div>
                  {display != null && (
                    <p className="mt-3 text-4xl font-bold leading-none tabular-nums">
                      {loading ? <span className="inline-block w-8 h-8 bg-current opacity-10 animate-pulse rounded" /> : display}
                    </p>
                  )}
                  <p className="mt-2 text-xs text-neutral-600">{description}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Two or three columns: recent activity · submitted prodocs · comments to review */}
        <div className={`grid grid-cols-1 ${underReviewProdocs.length > 0 ? "lg:grid-cols-3" : "lg:grid-cols-2"} gap-6`}>

          {/* ── Left: comments the partner addressed, awaiting CRAF'd review ── */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="t-heading-section flex items-center gap-2">
                <MessageSquare className="size-4 text-muted-foreground" />
                Awaiting Your Review
              </h2>
              <Button variant="ghost" size="sm" className="text-xs" onClick={() => router.push("/admin/comments")}>
                View all <ArrowRight className="size-3 ml-1" />
              </Button>
            </div>

            {loading ? (
              <div className="rounded-xl border bg-card divide-y">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="px-5 py-3.5 space-y-1.5">
                    <div className="h-3.5 w-56 bg-muted animate-pulse rounded" />
                    <div className="h-3 w-40 bg-muted animate-pulse rounded" />
                  </div>
                ))}
              </div>
            ) : reviewComments.length === 0 ? (
              <div className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
                Nothing awaiting your review.
              </div>
            ) : (
              <div className="rounded-xl border bg-card divide-y overflow-hidden">
                {reviewComments.map((c) => {
                  const slug = projectSlug(c.project_short_name, c.project_title);
                  return (
                    <button
                      key={c.id}
                      onClick={() => router.push(
                        c.data_type === "prodoc"
                          ? `/admin/prodoc-editor/${slug}/${c.section}`
                          : `/admin/report-editor/${slug}/${c.year}/${editorTabFor(c.section)}`
                      )}
                      className="group w-full px-5 py-3.5 flex items-start gap-3 text-left transition-colors hover:bg-muted/40 cursor-pointer"
                    >
                      <MessageSquare className="size-4 mt-0.5 shrink-0 text-crafd-yellow-900" />
                      <div className="flex-1 min-w-0">
                        <div className="rich-html text-sm line-clamp-2" dangerouslySetInnerHTML={{ __html: toDisplayHtml(c.body) }} />
                        <CommentContextBadges
                          partner={shortName(c.partner_short_name)}
                          reportType={c.report_type}
                          year={c.year}
                          project={c.project_short_name ?? c.project_title}
                          section={c.section}
                          itemLabel={c.item_label}
                          dataType={c.data_type}
                          className="!gap-1 mt-1.5"
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* ── Middle: project documents submitted by partners (Under Review) ── */}
          {underReviewProdocs.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="t-heading-section flex items-center gap-2">
                  <FileText className="size-4 text-muted-foreground" />
                  Submitted ProDocs
                </h2>
              </div>
              <div className="rounded-xl border bg-card divide-y overflow-hidden">
                {underReviewProdocs.map((p) => {
                  const slug = projectSlug(p.project_short_name, p.project_title);
                  return (
                    <button
                      key={p.id}
                      onClick={() => router.push(`/admin/prodoc-editor/${slug}/general`)}
                      className="group w-full px-5 py-3.5 flex items-center gap-3 text-left transition-colors hover:bg-muted/40 cursor-pointer"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{p.project_title}</p>
                        <p className="text-xs text-muted-foreground mt-0.5 truncate">
                          {shortName(p.partner_short_name)}
                        </p>
                      </div>
                      <span className="text-xs text-muted-foreground shrink-0 tabular-nums">
                        {mounted ? timeAgo(p.updated_at) : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Right: reports by most recent partner edit ── */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="t-heading-section flex items-center gap-2">
                <TrendingUp className="size-4 text-muted-foreground" />
                Recently Edited
              </h2>
              <Button variant="ghost" size="sm" className="text-xs" onClick={() => router.push("/admin/reports")}>
                View all <ArrowRight className="size-3 ml-1" />
              </Button>
            </div>

            {loading ? (
              <div className="rounded-xl border bg-card divide-y">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="px-5 py-3.5 flex items-center gap-4">
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3.5 w-48 bg-muted animate-pulse rounded" />
                      <div className="h-3 w-32 bg-muted animate-pulse rounded" />
                    </div>
                  </div>
                ))}
              </div>
            ) : recentActivity.length === 0 ? (
              <div className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
                No reports yet.
              </div>
            ) : (
              <div className="rounded-xl border bg-card divide-y overflow-hidden">
                {recentActivity.map((r) => {
                  const slug = projectSlug(r.project_short_name, r.project_title);
                  return (
                    <button
                      key={r.id}
                      onClick={() => router.push(`/admin/report-editor/${slug}/${r.year}/overview`)}
                      className="group w-full px-5 py-3.5 flex items-center gap-3 text-left transition-colors hover:bg-muted/40 cursor-pointer"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{r.project_title}</p>
                        <p className="text-xs text-muted-foreground mt-0.5 truncate">
                          {shortName(r.partner_short_name)} &middot; {r.year}
                        </p>
                      </div>
                      <span className="text-xs text-muted-foreground shrink-0 tabular-nums">
                        {mounted ? timeAgo(r.last_activity) : ""}
                      </span>
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold border shrink-0 ${reportStatusStyle(r.status)}`}>
                        {reportStatusLabel(r.status)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

        </div>

      </div>
    </div>
  );
}
