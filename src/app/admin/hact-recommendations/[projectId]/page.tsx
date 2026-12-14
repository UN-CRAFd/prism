"use client";

export const dynamic = "force-dynamic";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Notice } from "@/components/ui/notice";
import { PageHeader, ErrorBanner } from "@/components/admin/shared";
import { AutosaveIndicator, type SaveState } from "@/components/autosave";
import { HactSection } from "@/components/report-editor/sections/hact-section";
import { shortName } from "@/lib/utils";
import labels from "@/lib/labels";
import { SettingsLockProvider, SettingsLockNotice, LockedRegion } from "@/components/admin/settings-lock";

// One project's HACT recommendations. The same rows (and the same component)
// make up the HACT page of each of the project's updates, so edits here show
// there and vice versa.

interface Project {
  project_title: string;
  partner_short_name: string;
}

function ProjectHactRecommendationsPageInner() {
  const { projectId } = useParams<{ projectId: string }>();
  const id = Number(projectId);
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/projects/${id}`);
        if (!res.ok) throw new Error(labels.adminPagesHactRecommendations.loadProjectFailed);
        setProject(await res.json());
      } catch (e) {
        setError(e instanceof Error ? e.message : labels.adminPagesHactRecommendations.unknownError);
      }
    })();
  }, [id]);

  const t = labels.adminPagesHactRecommendations;

  return (
    <div className="flex flex-col h-full">
      <PageHeader
        title={project ? project.project_title : t.title}
        description={project ? t.projectDescription.replace("{partner}", shortName(project.partner_short_name)) : ""}
      >
        <AutosaveIndicator state={saveState} tone="dark" />
      </PageHeader>

      <div className="flex-1 overflow-auto px-8 py-6">
        <Link
          href="/admin/hact-recommendations"
          className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" /> {t.allProjects}
        </Link>

        {error && <ErrorBanner message={error} />}

        <Notice variant="info" className="mb-6">
          {t.projectNotice}
        </Notice>

        <SettingsLockNotice className="mb-6" />

        {Number.isInteger(id) && (
          <LockedRegion>
            <HactSection projectId={id} isAdmin onSaveStateChange={setSaveState} />
          </LockedRegion>
        )}
      </div>
    </div>
  );
}

export default function ProjectHactRecommendationsPage() {
  return (
    <SettingsLockProvider scope="hact-recommendations">
      <ProjectHactRecommendationsPageInner />
    </SettingsLockProvider>
  );
}
