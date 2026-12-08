import type { ReactNode } from "react";
import { ReportEditorView } from "@/components/admin/report-editor-view";
import { editorFirstPaint } from "@/lib/editor-first-paint";

export const dynamic = "force-dynamic";

export default async function ReportEditorYearLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ project: string; year: string }>;
}) {
  const { project, year } = await params;
  return (
    <>
      <ReportEditorView firstPaint={await editorFirstPaint("report", project, year)} />
      {children}
    </>
  );
}
