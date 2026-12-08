import type { ReactNode } from "react";
import { ProjectUpdateEditorView } from "@/components/admin/project-update-editor-view";
import { editorFirstPaint } from "@/lib/editor-first-paint";

export const dynamic = "force-dynamic";

export default async function ProjectUpdateEditorYearLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ project: string; year: string }>;
}) {
  const { project, year } = await params;
  return (
    <>
      <ProjectUpdateEditorView firstPaint={await editorFirstPaint("update", project, year)} />
      {children}
    </>
  );
}
