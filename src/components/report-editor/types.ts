// Internal state shapes for the parent-managed report-editor sections
// (surveys, overview, risk, indicators). The canonical Report type lives in
// @/lib/types; these are only the editor's per-section working state.

export interface Survey {
  id: number;
  report_id: number;
  question: string;
  assessment: number | null;
  context: string | null;
  category: string | null;
}

export interface RowState {
  assessment: number | null;
  context: string;
  dirty: boolean;
}

export interface OverviewData {
  project_title: string;
  mptfo_project_number: string;
  organization_name: string;
  organization_short_name: string;
  organization_website: string;
  grant_size_usd: string;
  participating_organizations: { id: number; name: string }[];
  implementing_partners: { id: number; name: string }[];
  geographic_scope: string;
  report_submission_date: string;
  project_start_date: string;
  project_duration_months: string;
  end_date: string;
  authorized: boolean;
}

export const EMPTY_OVERVIEW: OverviewData = {
  project_title: "",
  mptfo_project_number: "",
  organization_name: "",
  organization_short_name: "",
  organization_website: "",
  grant_size_usd: "",
  participating_organizations: [],
  implementing_partners: [],
  geographic_scope: "",
  report_submission_date: "",
  project_start_date: "",
  project_duration_months: "",
  end_date: "",
  authorized: false,
};

export type RiskStatus = "unchanged" | "changed" | "happened";

export interface RiskHistoryEntry {
  year: number;
  likelihood: number | null;
  impact: number | null;
  status: RiskStatus | null;
}

export interface Risk {
  id: number;
  report_id: number;
  risk_name: string;
  risk_description: string | null;
  risk_category: string[] | null;
  likelihood: number | null;
  impact: number | null;
  updated_likelihood: number | null;
  updated_impact: number | null;
  approved_mitigation: string | null;
  updated_mitigation: string | null;
  project_revision: boolean;
  /** Carried-over risks only (source_risk_id not null): what happened since the last report. */
  risk_status: RiskStatus | null;
  /** Carried-over risks: the latest previous assessment (computed by GET /api/risk); null for new risks. */
  previous_likelihood?: number | null;
  previous_impact?: number | null;
  /** This risk in every earlier report of the project, oldest first (GET /api/risk). */
  history?: RiskHistoryEntry[];
  source_risk_id: number | null;
  origin_risk_id: number | null;
  origin_year: number | null;
  /** Owner (db/add-risk-owner.sql): participating organization id of the ORIGIN risk; null / absent = the lead organization. */
  effective_owner_org?: number | null;
}

export interface RiskState {
  risk_name: string;
  risk_description: string;
  risk_category: string[];
  updated_likelihood: number | null;
  updated_impact: number | null;
  updated_mitigation: string;
  project_revision: boolean;
  risk_status: RiskStatus | null;
  /** Owner dropdown value: "lead" or a participating organization id. Editable on risks added in this report only. */
  risk_owner: string;
  dirty: boolean;
}

export interface IndicatorYearCell {
  id: number;
  report_id: number;
  achieved_value: string | null;
  status: string | null;
  comment: string | null;
}

// A row from the shared indicator vocabulary (/api/indicators), used to search
// for and reuse an existing indicator. `usage_project_count` = distinct projects
// already referencing it, used to rank recurring customs as suggestions.
export interface LibraryIndicator {
  id: number;
  name: string;
  is_standard: boolean;
  code_number?: number | null;
  usage_project_count?: number;
}

export interface IndicatorMatrixRow {
  indicator_id: number;
  indicator_name: string;
  indicator_description: string | null;
  means_of_verification: string | null;
  category: string | null;
  cycle: string | null;
  // true = standard (admin library) indicator; false = custom, partner-defined.
  is_standard: boolean;
  /** Fixed code of a standard indicator (shown as "IN-n" to admins only). */
  indicator_code_number?: number | null;
  baseline_value: string | null;
  baseline_year: number | null;
  target_value: string | null;
  target_year: number | null;
  linked_results: string[];
  currentLineId: number;
  byYear: Record<number, IndicatorYearCell | undefined>;
  // Earlier documents' cells, keyed by report id (see IndicatorRecord).
  byRecord: Record<number, IndicatorYearCell | undefined>;
}

// An earlier document whose indicator values a report can show alongside its
// own: a previous annual report or a project update with an Indicators page.
// Only reports get these; project updates still page back by year.
export interface IndicatorRecord {
  report_id: number;
  year: number;
  title: string;
}

export interface IndicatorState {
  baseline_value: string;
  baseline_year: string;
  target_value: string;
  target_year: string;
  achieved_value: string;
  status: string | null;
  comment: string;
  dirty: boolean;
}

// Undo/redo is command-based: each edit (and each row delete) pushes a command
// that knows how to reverse and replay itself. Delete commands re-create the row
// on the server, so an undone deletion is fully restored (not just re-typed).
export interface HistoryCommand {
  undo: () => void;
  redo: () => void;
}
