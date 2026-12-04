"use client";

import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { useMemo } from "react";
import labels from "@/lib/labels";
import { SectionTableEditor, buildTestimonialSpecs } from "@/components/section-table-editor";
import { type SaveState } from "@/components/autosave";
import { useActiveReportVariant } from "@/lib/use-report-variant";

export interface TestimonialsSectionProps {
  reportId: number;
  readOnly: boolean;
  onSaveStateChange: (s: SaveState) => void;
  pushCommand: (cmd: { undo: () => void; redo: () => void }) => void;
}

export function TestimonialsSection({ reportId, readOnly, onSaveStateChange, pushCommand }: TestimonialsSectionProps) {
  // Rebuilt when the report variant switches, so the labels it reads are current.
  const variant = useActiveReportVariant();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const specs = useMemo(() => buildTestimonialSpecs(), [variant]);
  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <h3 className="t-heading-editor">{labels.testimonials.leadershipHeading}<RequiredMark /></h3>
        {!readOnly && (
          <Notice variant="info">
            {labels.testimonials.leadershipInstruction}
          </Notice>
        )}
        <SectionTableEditor
          key="testimonials-leadership"
          reportId={reportId}
          spec={specs.leadership}
          onSaveStateChange={onSaveStateChange}
          commentSection="testimonials"
          pushCommand={pushCommand}
        />
      </div>
      <div className="space-y-3">
        <h3 className="t-heading-editor">{labels.testimonials.groundHeading}</h3>
        {!readOnly && (
          <Notice variant="info">
            {labels.testimonials.groundInstruction}
          </Notice>
        )}
        <SectionTableEditor
          key="testimonials-ground"
          reportId={reportId}
          spec={specs.ground}
          onSaveStateChange={onSaveStateChange}
          commentSection="testimonials"
          pushCommand={pushCommand}
        />
      </div>
    </div>
  );
}
