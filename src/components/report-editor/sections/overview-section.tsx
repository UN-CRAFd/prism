"use client";

import { type ReactNode } from "react";
import { FileText, Layers, ShieldCheck } from "lucide-react";
import { combinedUpdateNote } from "@/lib/update-justifications";
import { formatDate, formatUsd, LINK_CLASS, cn } from "@/lib/utils";
import labels from "@/lib/labels";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { ItemComments } from "@/components/report-editor/comments-context";
import type { OverviewData } from "@/components/report-editor/types";

const AUTHORIZATION_MESSAGES = labels.authorization.messages;

function Label({ children }: { children: string }) {
  return <p className="text-xs text-muted-foreground mb-1.5">{children}</p>;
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
  updateOverview: (patch: Partial<OverviewData>) => void;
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
  updateOverview,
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
                You are filling out the {documentName}.
              </p>
            )}
            {combinedNote && (
              <p>
                {combinedNote}{" "}
                <span className="text-crafd-grey-600">
                  {(updateTypes?.length ?? 0) > 1
                    ? "Fill it out once — you do not need to submit them separately."
                    : "Everything needed for it is in this one document."}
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
            These project details are managed by the CRAF&apos;d Secretariat.
          </p>
          <ItemComments section="overview" itemId={null} />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ReadField label={labels.overviewFields.projectTitle} value={overview.project_title} />
          <ReadField label={labels.overviewFields.mptfoProjectNumber} value={overview.mptfo_project_number} />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ReadField label={labels.overviewFields.organizationName} value={overview.organization_name} />
          <ReadField
            label={labels.overviewFields.organizationWebsite}
            value={overview.organization_website ? (
              <a href={overview.organization_website} target="_blank" rel="noopener noreferrer" className={cn("break-all", LINK_CLASS)}>
                {overview.organization_website}
              </a>
            ) : null}
          />
        </div>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <ReadField label={labels.overviewFields.grantSizeUsd} value={overview.grant_size_usd != null ? formatUsd(overview.grant_size_usd) : null} />
          <ReadField label={labels.overviewFields.startDate} value={overview.project_start_date ? formatDate(overview.project_start_date) : null} />
          <ReadField label={labels.overviewFields.durationMonths} value={overview.project_duration_months ? `${overview.project_duration_months} months` : null} />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <ReadField label={labels.overviewFields.participatingOrganizations} value={overview.participating_organizations.length ? overview.participating_organizations.map((o) => o.name).join(", ") : null} />
          <ReadField label={labels.overviewFields.implementingPartners} value={overview.implementing_partners.length ? overview.implementing_partners.map((o) => o.name).join(", ") : null} />
          <ReadField label={labels.overviewFields.geographicScope} value={overview.geographic_scope} />
          <ReadField label={labels.overviewFields.reportSubmissionDate} value={overview.report_submission_date ? formatDate(overview.report_submission_date) : null} />
        </div>
      </div>

      {/* Authorization */}
      <div className="rounded-xl border bg-card p-6 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-muted-foreground" />
          <h3 className="t-heading-editor">{labels.authorization.heading}</h3>
        </div>

        <div className="space-y-2">
          {AUTHORIZATION_MESSAGES.map((msg, i) => (
            <p key={i} className="text-sm text-muted-foreground leading-relaxed">{msg}</p>
          ))}
        </div>

        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={overview.authorized}
            onChange={(e) => updateOverview({ authorized: e.target.checked })}
            className="size-4 rounded"
          />
          <span className="text-sm font-medium">{labels.authorization.checkbox}<RequiredMark /></span>
        </label>
      </div>
    </div>
  );
}
