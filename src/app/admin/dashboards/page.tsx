"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useState } from "react";
import { PageHeader, LoadingState, ErrorBanner } from "@/components/admin/shared";
import { ProjectGantt, type GanttProject, type GanttReport } from "@/components/admin/project-gantt";
import labels from "@/lib/labels";

export default function DashboardsPage() {
  const [projects, setProjects] = useState<GanttProject[]>([]);
  const [reports, setReports] = useState<GanttReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, rRes] = await Promise.all([
        fetch("/api/projects"),
        fetch("/api/reports?data_type=report"),
      ]);
      if (!pRes.ok) throw new Error(labels.adminPagesDashboards.loadProjectsFailed);
      if (!rRes.ok) throw new Error(labels.adminPagesDashboards.loadReportsFailed);
      setProjects(await pRes.json());
      setReports(await rRes.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.adminPagesDashboards.unknownError);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const t = labels.adminPagesDashboards;

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={t.title} description={t.description} />

      <div className="flex-1 overflow-auto px-8 py-6 space-y-8">
        {error && <ErrorBanner message={error} />}

        {loading ? (
          <LoadingState />
        ) : (
          <section className="space-y-3">
            <div>
              <h2 className="t-heading-section">{t.projectPeriods}</h2>
              <p className="text-xs text-muted-foreground">{t.projectPeriodsHint}</p>
            </div>
            <ProjectGantt projects={projects} reports={reports} />
          </section>
        )}
      </div>
    </div>
  );
}
