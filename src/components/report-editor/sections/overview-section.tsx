"use client";

import { type ReactNode } from "react";
import { FileText, Layers } from "lucide-react";
import { combinedUpdateNote } from "@/lib/update-justifications";
import { formatDate, formatUsd, LINK_CLASS, cn } from "@/lib/utils";
import labels from "@/lib/labels";
import { Notice } from "@/components/ui/notice";
import { ItemComments } from "@/components/report-editor/comments-context";
import type { OverviewData } from "@/components/report-editor/types";

function Label({ children }: { children: string }) {
  return <p className="text-xs text-muted-foreground mb-1.5">{children}</p>;
}

// The project's end: start date + duration in months (the same rule as the partner
// timeline and the reporting-period chip). Null when either is missing.
function projectEndDate(start: string | null, rawMonths: string | number | null, endDate?: string | null): string | null {
  if (endDate) return formatDate(endDate.slice(0, 10)); // the explicit end date, when set
  const months = Number(rawMonths);
  if (!start || !Number.isFinite(months) || months <= 0) return null;
  const [y, m, d] = start.split("-").map(Number);
  if (!y || !m || !d) return null;
  return formatDate(new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10));
}

// "Name (ABBR)": the partner's stored short name in brackets. Nothing is added when there is no
// short name, or when the name already carries it (in brackets or as a word).
function organizationWithAbbreviation(name: string, shortName?: string): string {
  const n = (name ?? "").trim();
  const a = (shortName ?? "").trim();
  if (!n || !a) return n;
  const escaped = a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "iu").test(n)) return n;
  return `${n} (${a})`;
}

// Read-only overview field: label + value (admin-owned project data shown to partners).
function ReadField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <Label>{label}</Label>
      <p className="text-sm">
        {value != null && value !== "" ? value : <span className="text-muted-foreground/50">—</span>}
      </p>
    </div>
  );
}

export interface OverviewSectionProps {
  overview: OverviewData;
  /** What this document is — "Annual Report 2027", "Project Update 2027 (2)". */
  documentName?: string;
  /** Project updates only: the update types this one document covers. */
  updateTypes?: string[] | null;
  /** View-only (status locked): the "You are filling out…" box is hidden. */
  readOnly?: boolean;
  /** Project updates only: Annual and Final Reports never show the box. */
  isUpdate?: boolean;
}

export function OverviewSection({
  overview,
  documentName,
  updateTypes,
  readOnly,
  isUpdate,
}: OverviewSectionProps) {
  const combinedNote = combinedUpdateNote(updateTypes);
  return (
    <div className="space-y-5">
      {/* Say what is being filled out, before anything else on the page. For an
          update that stands in for several submissions, the second line spells
          out that this one document is the whole job. */}
      {isUpdate && !readOnly && (documentName || combinedNote) && (
        <Notice variant="info" icon={<Layers />}>
          <div className="space-y-1">
            {documentName && (
              <p className="font-medium">
                {labels.overviewFields.fillingOut.replace("{documentName}", documentName)}
              </p>
            )}
            {combinedNote && (
              <p>
                {combinedNote}{" "}
                <span className="text-crafd-grey-600">
                  {(updateTypes?.length ?? 0) > 1
                    ? labels.overviewFields.combinedNoteMany
                    : labels.overviewFields.combinedNoteOne}
                </span>
              </p>
            )}
          </div>
        </Notice>
      )}

      <div className="rounded-xl border bg-card p-6 space-y-5">
        <div className="flex items-center gap-2">
          <FileText className="size-4 text-muted-foreground" />
          <h3 className="t-heading-editor">{labels.generalInfo.detailsHeading}</h3>
        </div>
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            {labels.overviewFields.managedNote}
          </p>
          <ItemComments section="overview" itemId={null} />
        </div>

        {/* One 3-column grid, read row by row. The two dividers sit in the middle of the column
            gaps (gap-x-8 = 2rem, so a gap's centre is 1/3 - 1/6 gap and 2/3 + 1/6 gap across). */}
        <div className="relative">
          <div aria-hidden className="pointer-events-none absolute inset-y-0 left-[calc(33.333%-0.333rem)] hidden w-px bg-crafd-grey-100 sm:block" />
          <div aria-hidden className="pointer-events-none absolute inset-y-0 left-[calc(66.667%+0.333rem)] hidden w-px bg-crafd-grey-100 sm:block" />
          <div className="grid grid-cols-1 items-start gap-x-8 gap-y-5 sm:grid-cols-3">
            <ReadField label={labels.overviewFields.projectTitle} value={overview.project_title} />
            <ReadField label={labels.overviewFields.mptfoProjectNumber} value={overview.mptfo_project_number} />
            <ReadField label={labels.overviewFields.grantSizeUsd} value={overview.grant_size_usd != null ? formatUsd(overview.grant_size_usd) : null} />

            <ReadField label={labels.overviewFields.organizationName} value={organizationWithAbbreviation(overview.organization_name, overview.organization_short_name)} />
            <ReadField
              label={labels.overviewFields.organizationWebsite}
              value={overview.organization_website ? (
                <a href={overview.organization_website} target="_blank" rel="noopener noreferrer" className={cn("break-all", LINK_CLASS)}>
                  {overview.organization_website}
                </a>
              ) : null}
            />
            <ReadField label={labels.overviewFields.reportSubmissionDate} value={overview.report_submission_date ? formatDate(overview.report_submission_date) : null} />

            <ReadField label={labels.overviewFields.startDate} value={overview.project_start_date ? formatDate(overview.project_start_date) : null} />
            <ReadField label={labels.overviewFields.endDate} value={projectEndDate(overview.project_start_date, overview.project_duration_months, overview.end_date)} />
            <ReadField label={labels.overviewFields.durationMonths} value={overview.project_duration_months ? labels.overviewFields.durationValue.replace("{months}", String(overview.project_duration_months)) : null} />

            <ReadField label={labels.overviewFields.participatingOrganizations} value={overview.participating_organizations.length ? overview.participating_organizations.map((o) => o.name).join(", ") : null} />
            <ReadField label={labels.overviewFields.implementingPartners} value={overview.implementing_partners.length ? overview.implementing_partners.map((o) => o.name).join(", ") : null} />
            <ReadField label={labels.overviewFields.geographicScope} value={overview.geographic_scope} />
          </div>
        </div>
      </div>

      {/* The authorization (data-use agreement) is ticked on Review & Submit. */}
    </div>
  );
}
