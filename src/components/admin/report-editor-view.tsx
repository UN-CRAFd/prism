"use client";

import { ReportEditor } from "@/components/report-editor/report-editor";
import type { EditorFirstPaint } from "@/lib/editor-first-paint";

// The admin report editor mirrors the partner report editor across every section
// tab, but is editable and lets admins leave comments on individual items.
export function ReportEditorView({ firstPaint }: { firstPaint?: EditorFirstPaint }) {
  return (
    <ReportEditor
      firstPaint={firstPaint}
      mode="admin"
      basePath="/admin/report-editor"
    />
  );
}
