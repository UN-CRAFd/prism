"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, LoadingState, ErrorBanner } from "@/components/admin/shared";
import { cn } from "@/lib/utils";
import type { Finding, SecurityReport } from "@/lib/security-check";
import labels from "@/lib/labels";

// Admin "Security" tab: the latest monthly package & security check
// (scripts/security-check.mjs → /api/security-checks/report), what needs
// immediate action, and the history of runs.

type Status = "ok" | "attention" | "action";
interface Latest { id: number; runAt: string; source: string; status: Status; report: SecurityReport }
interface HistoryRow {
  id: number; runAt: string; source: string; status: Status;
  counts: { action: number; attention: number; info: number } | null;
}

const STALE_DAYS = 35;

function fmt(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

// Built at render time so admin label overrides apply.
const sourceLabel = (): Record<string, string> => ({
  scheduled: labels.adminPagesSecurity.sourceScheduled,
  manual: labels.adminPagesSecurity.sourceManual,
  script: labels.adminPagesSecurity.sourceScript,
  "manual-platform": labels.adminPagesSecurity.sourceManualPlatform,
});

const statusStyle = (): Record<Status, { box: string; label: string; Icon: typeof CheckCircle2 }> => ({
  action: { box: "border-red-300 bg-red-50 text-red-900", label: labels.adminPagesSecurity.verdictAction, Icon: XCircle },
  attention: { box: "border-crafd-yellow-400 bg-crafd-yellow-100 text-crafd-grey-800", label: labels.adminPagesSecurity.verdictAttention, Icon: AlertTriangle },
  ok: { box: "border-green-300 bg-green-50 text-green-900", label: labels.adminPagesSecurity.verdictOk, Icon: CheckCircle2 },
});

function StatusPill({ status }: { status: Status }) {
  const cls = status === "action" ? "bg-red-100 text-red-800" : status === "attention" ? "bg-crafd-yellow-200 text-crafd-grey-800" : "bg-green-100 text-green-800";
  const t = labels.adminPagesSecurity;
  const text = status === "action" ? t.pillAction : status === "attention" ? t.pillAttention : t.pillOk;
  return <span className={cn("inline-flex rounded px-2 py-0.5 text-xs font-semibold", cls)}>{text}</span>;
}

function FindingList({ findings, tone }: { findings: Finding[]; tone: "action" | "attention" | "info" }) {
  const Icon = tone === "action" ? XCircle : tone === "attention" ? AlertTriangle : Info;
  const color = tone === "action" ? "text-red-600" : tone === "attention" ? "text-crafd-yellow-900" : "text-muted-foreground";
  const t = labels.adminPagesSecurity;
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {findings.map((f, i) => (
        <li key={i} className="flex gap-3 px-4 py-3">
          <Icon className={cn("size-4 mt-0.5 shrink-0", color)} aria-hidden />
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-medium">
              {f.title}
              <span className="ml-2 text-xs font-normal text-muted-foreground">{f.area === "packages" ? t.areaPackages : t.areaPlatform}</span>
            </p>
            {f.detail && <p className="text-sm text-muted-foreground break-words">{f.detail}</p>}
            {f.fix && <p className="text-sm"><span className="font-medium">{t.howToFix}</span> <code className="text-xs">{f.fix}</code></p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="t-heading-section">{title}</h2>
      {children}
    </section>
  );
}

export default function SecurityPage() {
  const t = labels.adminPagesSecurity;
  const SOURCE_LABEL = sourceLabel();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const [latest, setLatest] = useState<Latest | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [rechecking, setRechecking] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/security-checks", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? labels.adminPagesSecurity.loadFailed);
      setAvailable(data.available !== false);
      setLatest(data.latest ?? null);
      setHistory(data.history ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.adminPagesSecurity.loadFailed);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function recheck() {
    setRechecking(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/security-checks", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? t.checkFailed);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t.checkFailed);
    } finally {
      setRechecking(false);
    }
  }

  const report = latest?.report;
  const ageDays = latest ? (Date.now() - new Date(latest.runAt).getTime()) / 86_400_000 : null;
  const vulns = report?.packages?.audit.vulnerabilities ?? [];
  const outdated = report?.packages?.outdated.packages ?? [];
  const byLevel = (l: Finding["level"]) => report?.findings.filter((f) => f.level === l) ?? [];

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={t.title} description={t.description}>
        <Button size="sm" variant="secondary" onClick={recheck} disabled={rechecking || !available}>
          {rechecking ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          {t.recheckButton}
        </Button>
      </PageHeader>

      <div className="flex-1 overflow-auto px-8 py-6 space-y-8 max-w-5xl">
        {error && <ErrorBanner message={error} />}
        {loading ? <LoadingState /> : !available ? (
          <div className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
            {t.notSetUpBefore}{" "}
            <code>node --env-file=.env db/run-sql.mjs db/add-security-checks.sql</code>{" "}{t.notSetUpAfter}
          </div>
        ) : !latest || !report ? (
          <div className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground space-y-2">
            <p className="font-medium text-foreground">{t.noRunTitle}</p>
            <p>
              {t.noRunBefore}{" "}
              <code>node scripts/security-check.mjs</code>{" "}{t.noRunAfter}
            </p>
          </div>
        ) : (
          <>
            {/* Verdict */}
            {(() => {
              const s = statusStyle()[latest.status];
              return (
                <div className={cn("rounded-xl border px-5 py-4 flex items-start gap-3", s.box)} role="status">
                  <s.Icon className="size-6 shrink-0 mt-0.5" aria-hidden />
                  <div className="space-y-1">
                    <p className="text-lg font-semibold">{s.label}</p>
                    <p className="text-sm">
                      {t.lastCheck}{" "}<span className="font-medium">{fmt(latest.runAt)}</span> · {SOURCE_LABEL[latest.source] ?? latest.source}
                      {report.counts && (
                        <> · {t.verdictCounts.replace("{action}", String(report.counts.action)).replace("{attention}", String(report.counts.attention)).replace("{info}", String(report.counts.info))}</>
                      )}
                    </p>
                    {ageDays !== null && ageDays > STALE_DAYS && (
                      <p className="text-sm font-medium">
                        {t.staleWarning.replace("{days}", String(Math.floor(ageDays)))}
                      </p>
                    )}
                    {report.packagesFrom && (
                      <p className="text-xs opacity-80">{t.packagesFrom.replace("{date}", fmt(report.packagesFrom))}</p>
                    )}
                  </div>
                </div>
              );
            })()}

            {byLevel("action").length > 0 && (
              <Section title={t.sectionAction}>
                <FindingList findings={byLevel("action")} tone="action" />
              </Section>
            )}
            {byLevel("attention").length > 0 && (
              <Section title={t.sectionAttention}>
                <FindingList findings={byLevel("attention")} tone="attention" />
              </Section>
            )}

            <Section title={t.sectionPlatform}>
              <ul className="divide-y rounded-lg border bg-card">
                {report.platform.map((c) => (
                  <li key={c.id} className="flex gap-3 px-4 py-2.5">
                    {c.ok
                      ? <CheckCircle2 className="size-4 mt-0.5 shrink-0 text-green-600" aria-label="Passed" />
                      : c.level === "info"
                        ? <Info className="size-4 mt-0.5 shrink-0 text-muted-foreground" aria-label="Note" />
                        : <XCircle className={cn("size-4 mt-0.5 shrink-0", c.level === "action" ? "text-red-600" : "text-crafd-yellow-900")} aria-label="Failed" />}
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{c.label}</p>
                      <p className="text-xs text-muted-foreground">{c.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>

            <Section title={t.sectionPackages}>
              {!report.packages ? (
                <p className="text-sm text-muted-foreground">{t.noPackageResults}</p>
              ) : (
                <div className="space-y-4">
                  <p className="text-xs text-muted-foreground">
                    {t.checkedAt.replace("{date}", fmt(report.packages.generatedAt))}
                    {report.packages.node && <> · {t.nodeVersion.replace("{version}", report.packages.node)}</>}
                    {report.packages.npm && <> · {t.npmVersion.replace("{version}", report.packages.npm)}</>}
                    {report.packages.commit && <> · {t.codeVersion.replace("{commit}", report.packages.commit.slice(0, 7))}</>}
                  </p>
                  <div>
                    <h3 className="text-sm font-semibold mb-2">{t.vulnerabilitiesHeading.replace("{count}", String(vulns.length))}</h3>
                    {vulns.length === 0 ? (
                      <p className="text-sm text-green-700 flex items-center gap-1.5"><CheckCircle2 className="size-4" /> {t.noneFound}</p>
                    ) : (
                      <table className="w-full text-sm border rounded-lg overflow-hidden">
                        <thead className="bg-muted/50 text-left text-xs">
                          <tr><th className="px-3 py-2">{t.colPackage}</th><th className="px-3 py-2">{t.colSeverity}</th><th className="px-3 py-2">{t.colUsedBy}</th><th className="px-3 py-2">{t.colFix}</th></tr>
                        </thead>
                        <tbody className="divide-y">
                          {vulns.map((v) => (
                            <tr key={v.name}>
                              <td className="px-3 py-2 font-medium">{v.name}</td>
                              <td className="px-3 py-2 capitalize">{v.severity}</td>
                              <td className="px-3 py-2">{v.production ? t.usedByLive : t.usedByDev}</td>
                              <td className="px-3 py-2 text-xs text-muted-foreground">{v.fix ?? "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold mb-2">{t.updatesHeading.replace("{count}", String(outdated.length))}</h3>
                    {outdated.length === 0 ? (
                      <p className="text-sm text-green-700 flex items-center gap-1.5"><CheckCircle2 className="size-4" /> {t.upToDate}</p>
                    ) : (
                      <table className="w-full text-sm border rounded-lg overflow-hidden">
                        <thead className="bg-muted/50 text-left text-xs">
                          <tr><th className="px-3 py-2">{t.colPackage}</th><th className="px-3 py-2">{t.colInstalled}</th><th className="px-3 py-2">{t.colSafeUpdate}</th><th className="px-3 py-2">{t.colLatest}</th></tr>
                        </thead>
                        <tbody className="divide-y">
                          {outdated.map((p) => (
                            <tr key={p.name}>
                              <td className="px-3 py-2 font-medium">{p.name}{p.dev && <span className="ml-1 text-xs text-muted-foreground">{t.devTag}</span>}</td>
                              <td className="px-3 py-2 tabular-nums">{p.current}</td>
                              <td className="px-3 py-2 tabular-nums">{p.wanted !== p.current ? p.wanted : "—"}</td>
                              <td className="px-3 py-2 tabular-nums">{p.latest}{p.major && <span className="ml-1 text-xs text-muted-foreground">{t.majorTag}</span>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}
            </Section>

            {byLevel("info").length > 0 && (
              <Section title={t.sectionInfo}>
                <FindingList findings={byLevel("info")} tone="info" />
              </Section>
            )}

            <Section title={t.sectionHistory}>
              <table className="w-full text-sm border rounded-lg overflow-hidden">
                <thead className="bg-muted/50 text-left text-xs">
                  <tr><th className="px-3 py-2">{t.colDate}</th><th className="px-3 py-2">{t.colRun}</th><th className="px-3 py-2">{t.colResult}</th><th className="px-3 py-2">{t.colFindings}</th></tr>
                </thead>
                <tbody className="divide-y">
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td className="px-3 py-2 whitespace-nowrap">{fmt(h.runAt)}</td>
                      <td className="px-3 py-2">{SOURCE_LABEL[h.source] ?? h.source}</td>
                      <td className="px-3 py-2"><StatusPill status={h.status} /></td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {h.counts ? t.historyCounts.replace("{action}", String(h.counts.action)).replace("{attention}", String(h.counts.attention)).replace("{info}", String(h.counts.info)) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          </>
        )}
        {!loading && available && (
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <ShieldAlert className="size-3.5" /> {t.footer}
          </p>
        )}
      </div>
    </div>
  );
}
