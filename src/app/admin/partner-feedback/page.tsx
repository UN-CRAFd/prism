"use client";

export const dynamic = "force-dynamic";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, Lightbulb, Trash2 } from "lucide-react";
import { cn, shortName, formatDate, projectSlug } from "@/lib/utils";
import { FEEDBACK_RATING_COLORS } from "@/lib/rating-colors";
import { documentPath } from "@/lib/project-updates";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { PageHeader, LoadingState, ErrorBanner, FilterSelect, ALL } from "@/components/admin/shared";
import labels from "@/lib/labels";

interface FeedbackEntry {
  id: number;
  created_at: string;
  seen_at: string | null;
  ease_rating: number | null;
  satisfaction_rating: number | null;
  comparison_rating: number | null;
  what_was_easy: string | null;
  what_was_hard: string | null;
  suggestions: string | null;
  page_path: string | null;
  report_id: number | null;
  partner_short_name: string | null;
  partner_long_name: string | null;
  report_data_type: "report" | "prodoc" | "update" | null;
  report_type: "annual" | "final" | null;
  report_year: number | null;
  project_title: string | null;
  project_short_name: string | null;
}

// The document the feedback was sent from, or "General feedback".
function documentLabel(f: FeedbackEntry): string {
  const t = labels.adminPagesPartnerFeedback;
  if (f.report_id == null || !f.report_data_type) return t.generalFeedback;
  const title = f.project_title ?? "";
  if (f.report_data_type === "prodoc") return t.documentProdoc.replace("{title}", title);
  if (f.report_data_type === "update") return t.documentUpdate.replace("{year}", String(f.report_year)).replace("{title}", title);
  return (f.report_type === "final" ? t.documentFinalReport : t.documentAnnualReport).replace("{year}", String(f.report_year)).replace("{title}", title);
}

// Where the document opens in the admin editor, or null for general feedback. Slugs and
// the update path come from the same helpers the sidebar uses.
function documentHref(f: FeedbackEntry): string | null {
  if (f.report_id == null || !f.report_data_type || !f.project_title) return null;
  const slug = projectSlug(f.project_short_name, f.project_title);
  if (f.report_data_type === "prodoc") return `/admin/prodoc-editor/${slug}/general`;
  if (f.report_year == null) return null;
  if (f.report_data_type === "update") {
    // Overview is the first section of every update (always unlocked).
    return documentPath("/admin/project-update-editor", { id: f.report_id, data_type: "update", year: f.report_year }, slug, "overview");
  }
  return `/admin/report-editor/${slug}/${f.report_year}/overview`;
}

// One CSV field: always quoted, inner quotes doubled, line breaks kept inside the quotes.
const csvField = (v: string | null | undefined) => `"${(v ?? "").replace(/"/g, '""')}"`;

// DD/MM/YYYY HH:mm — the date part is the shared formatDate (lib/utils).
function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatDate(d)} ${hh}:${mm}`;
}

// Built at render time so admin label overrides apply.
const answers = (): { key: "what_was_easy" | "what_was_hard" | "suggestions"; label: string }[] => [
  { key: "what_was_easy", label: labels.adminPagesPartnerFeedback.answerEasy },
  { key: "what_was_hard", label: labels.adminPagesPartnerFeedback.answerHard },
  { key: "suggestions", label: labels.adminPagesPartnerFeedback.answerSuggestions },
];

export default function PartnerFeedbackPage() {
  const t = labels.adminPagesPartnerFeedback;
  const confirm = useConfirm();
  const [entries, setEntries] = useState<FeedbackEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const loadedRef = useRef(false);
  const [org, setOrg] = useState(ALL);
  // Review filter: ?filter=new (from the Home queue) preselects "New". Otherwise it starts on
  // "New" when there is any new feedback and on "All" when there is none, until the user picks.
  const searchParams = useSearchParams();
  const [reviewFilter, setReviewFilter] = useState<"new" | "reviewed" | "all" | null>(
    searchParams.get("filter") === "new" ? "new" : null
  );

  const orgs = useMemo(
    () => Array.from(new Set(entries.map((e) => e.partner_short_name).filter((n): n is string => !!n)))
      .sort((a, b) => a.localeCompare(b)),
    [entries],
  );
  const anyNew = entries.some((e) => e.seen_at === null);
  const effectiveFilter = reviewFilter ?? (anyNew ? "new" : "all");
  const shown = entries.filter(
    (e) =>
      (org === ALL || e.partner_short_name === org) &&
      (effectiveFilter === "all" || (effectiveFilter === "new" ? e.seen_at === null : e.seen_at !== null))
  );

  // Average of the ratings present in the shown rows.
  const average = (pick: (e: FeedbackEntry) => number | null) => {
    const v = shown.map(pick).filter((n): n is number => n != null);
    return { n: v.length, mean: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, text: v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : "–" };
  };
  const easeAvg = average((e) => e.ease_rating);
  const comparisonAvg = average((e) => e.comparison_rating);
  const satAvg = average((e) => e.satisfaction_rating);

  // Client-side CSV of the rows currently shown. UTF-8 BOM so Excel reads accents correctly.
  function downloadCsv() {
    const header = [t.csvDate, t.csvOrganization, t.csvDocument, t.csvEase, t.csvComparison, t.csvSatisfaction, t.answerEasy, t.answerHard, t.answerSuggestions, t.csvReviewed];
    const lines = [
      header.map(csvField).join(","),
      ...shown.map((f) => [
        formatDateTime(f.created_at), shortName(f.partner_short_name), documentLabel(f),
        f.ease_rating?.toString(), f.comparison_rating?.toString(), f.satisfaction_rating?.toString(), f.what_was_easy, f.what_was_hard, f.suggestions,
        f.seen_at ? formatDate(new Date(f.seen_at)) : "",
      ].map(csvField).join(",")),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `partner-feedback-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    (async () => {
      try {
        const res = await fetch("/api/partner-feedback");
        if (!res.ok) throw new Error(labels.adminPagesPartnerFeedback.loadFailed);
        const rows: FeedbackEntry[] = await res.json();
        setEntries(rows);
        // Opening the page no longer marks anything as seen: reviewing is an explicit click.
      } catch (e) {
        setError(e instanceof Error ? e.message : labels.adminPagesPartnerFeedback.unknownError);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // Mark one entry as reviewed (seen_at = now) or as new again (seen_at = NULL).
  async function setReviewed(f: FeedbackEntry, reviewed: boolean) {
    setBusyId(f.id);
    try {
      const res = await fetch("/api/partner-feedback", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: f.id, reviewed }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || t.updateFailed);
      }
      const updated: { id: number; seen_at: string | null } = await res.json();
      setEntries((prev) => prev.map((x) => (x.id === f.id ? { ...x, seen_at: updated.seen_at } : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : t.updateFailed);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(f: FeedbackEntry) {
    if (!await confirm({ message: t.deleteConfirm })) return;
    setBusyId(f.id);
    try {
      const res = await fetch(`/api/partner-feedback?id=${f.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || t.deleteFailed);
      }
      setEntries((prev) => prev.filter((x) => x.id !== f.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : t.deleteFailed);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={t.title} description={t.description} />

      <div className="flex-1 overflow-auto px-8 py-6">
        {error && <ErrorBanner message={error} />}

        {loading ? (
          <LoadingState />
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
            <Lightbulb className="size-8 opacity-30" />
            <p className="text-sm">{t.empty}</p>
          </div>
        ) : (
          <div>
            {/* Filters (organisation only with several) and CSV download of what is shown */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                {orgs.length > 1 && (
                  <FilterSelect
                    label={t.filterOrganization}
                    value={org}
                    onChange={setOrg}
                    options={orgs.map((n) => ({ value: n, label: shortName(n) }))}
                    allLabel={t.filterAllOrganizations}
                    width={190}
                  />
                )}
                <FilterSelect
                  label={t.filterStatus}
                  value={effectiveFilter}
                  onChange={(v) => setReviewFilter(v as "new" | "reviewed" | "all")}
                  options={[{ value: "new", label: t.statusNew }, { value: "reviewed", label: t.statusReviewed }]}
                  allLabel={t.filterAll}
                  width={130}
                />
              </div>
              <Button variant="outline" size="sm" onClick={downloadCsv} disabled={shown.length === 0} className="gap-1.5">
                <Download className="size-3.5" />{t.downloadCsv}
              </Button>
            </div>
            <div className="mb-4 flex gap-3">
              {[{ label: t.averageEase, avg: easeAvg }, { label: t.averageComparison, avg: comparisonAvg }, { label: t.averageSatisfaction, avg: satAvg }].map(({ label, avg }) => {
                const c = avg.mean !== null ? FEEDBACK_RATING_COLORS[Math.min(5, Math.max(1, Math.round(avg.mean)))] : null;
                return (
                <div key={label} className={cn("w-56 rounded-lg border px-4 py-3", c ? `border-l-4 ${c.bg} ${c.borderLeft}` : "bg-white")}>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
                  <p className="text-2xl font-semibold">
                    {avg.text}
                    {avg.n > 0 && <span className="ml-1 text-sm font-normal text-muted-foreground">{t.outOfFive}</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {avg.n === 0 ? t.noResponses : (avg.n === 1 ? t.responsesOne : t.responsesOther).replace("{count}", String(avg.n))}
                  </p>
                </div>
                );
              })}
            </div>
            <div className="space-y-3">
            {shown.map((f) => (
              <div
                key={f.id}
                className={cn(
                  "rounded-xl border px-5 py-4",
                  f.seen_at === null ? "border-l-4 border-l-crafd-yellow bg-crafd-yellow-100" : "bg-card"
                )}
              >
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0 text-sm">
                    <span className="font-bold">{shortName(f.partner_short_name) || "—"}</span>
                    {f.seen_at === null && (
                      <span className="ml-2 inline-flex items-center rounded-full bg-crafd-yellow-400 px-2 py-0.5 align-middle text-xs font-medium text-crafd-grey-900">
                        {t.badgeNew}
                      </span>
                    )}
                    <span className="text-muted-foreground">
                      {" · "}
                      {documentHref(f)
                        ? <Link href={documentHref(f)!} className="hover:underline">{documentLabel(f)}</Link>
                        : documentLabel(f)}
                      {" · "}{formatDateTime(f.created_at)}
                    </span>
                  </div>
                  {f.seen_at === null ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 shrink-0 text-xs"
                      onClick={() => setReviewed(f, true)}
                      disabled={busyId === f.id}
                    >
                      {t.markReviewed}
                    </Button>
                  ) : (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {t.reviewedOn.replace("{date}", formatDate(new Date(f.seen_at)))}
                      {" · "}
                      <button
                        type="button"
                        className="underline hover:text-foreground cursor-pointer disabled:opacity-50"
                        onClick={() => setReviewed(f, false)}
                        disabled={busyId === f.id}
                      >
                        {t.markNew}
                      </button>
                    </span>
                  )}
                  <Hint label={t.deleteTooltip}>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() => handleDelete(f)}
                      disabled={busyId === f.id}
                      aria-label="Delete feedback"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </Hint>
                </div>

                <div className="mt-3 space-y-3">
                  {([[t.ratingEase, f.ease_rating], [t.ratingComparison, f.comparison_rating], [t.ratingSatisfaction, f.satisfaction_rating]] as const)
                    .filter(([, n]) => n != null)
                    .map(([label, n]) => (
                      <div key={label} className="flex items-baseline gap-1.5">
                        <p className="text-xs text-muted-foreground">{label}</p>
                        <p className="text-sm whitespace-pre-wrap">{n}/5</p>
                      </div>
                    ))}
                  {answers().filter((a) => f[a.key] != null).map((a) => (
                    <div key={a.key}>
                      <p className="text-xs text-muted-foreground">{a.label}</p>
                      <p className="mt-0.5 text-sm whitespace-pre-wrap">{f[a.key]}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
