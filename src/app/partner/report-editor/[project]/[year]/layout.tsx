import type { ReactNode } from "react";
import { ReportEditor } from "@/components/report-editor/report-editor";
import { editorFirstPaint } from "@/lib/editor-first-paint";

export const dynamic = "force-dynamic";

export default async function PartnerReportEditorYearLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ project: string; year: string }>;
}) {
  const { project, year } = await params;
  return (
    <>
      <ReportEditor mode="partner" basePath="/partner/report-editor" firstPaint={await editorFirstPaint("report", project, year)} />
      {children}
    </>
  );
}
