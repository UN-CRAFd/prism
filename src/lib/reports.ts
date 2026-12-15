/**
 * Single source of truth for the report STATUS badge colours
 * (Open / Under Review / Partner Review / Closed; project documents use Open /
 * Under Review / Partner Review / Approved). Open and Partner Review are the
 * partner-editable statuses (see ./report-status.ts). This is REPORT status — distinct from the
 * indicator status colours in ./indicators.ts.
 *
 * Two visual variants exist: the default "light" badge (used on the admin
 * lists + cards and by the shared StatusPill) and the "dark" badge shown on the dark editor header.
 */

import { RATING_RAMP, type RatingColors } from "@/lib/rating-colors";

// Status VALUES are fixed (Settings only lets admins rename the labels), but this
// stays a plain string. Badge styles below are keyed by the status value with a
// neutral fallback for anything unknown.
export type ReportStatus = string;

export type ReportStatusVariant = "light" | "dark";

// The workflow pills reuse the rating ramp of the Risk likelihood pills (lib/rating-colors.ts),
// class for class: Open = "Rare" (1), Under Review = "Possible" (3), Partner Review =
// "Very likely" (5). Closed / Approved stay light green.
const pill = (c: RatingColors) => `${c.bg} ${c.text} ${c.border}`;

export const LIGHT_STATUS_STYLES: Record<string, string> = {
  Open:             pill(RATING_RAMP[1]),
  "Under Review":   pill(RATING_RAMP[3]),
  "Partner Review": pill(RATING_RAMP[5]),
  // Closed and Approved both mean "done": the same light green.
  Closed:           "bg-green-50 text-green-900 border-green-200",
  Approved:         "bg-green-50 text-green-900 border-green-200",
};

// Icon colour per status, shared by the admin report + project-update lists
// (the border step of each pill above).
export const REPORT_STATUS_ICON_COLORS: Record<string, string> = {
  Open:             "text-crafd-yellow-300",
  "Under Review":   "text-crafd-yellow-500",
  "Partner Review": "text-crafd-yellow",
  Closed:           "text-green-600",
  Approved:         "text-green-600",
};

const DARK_STATUS_STYLES: Record<string, string> = {
  Open:           "bg-crafd-yellow-600 text-crafd-grey-900",
  "Under Review": "bg-crafd-grey-100 text-crafd-grey-900",
  "Partner Review": "bg-crafd-yellow-600 text-crafd-grey-900",
  Closed:         "bg-crafd-grey-100 text-crafd-grey-900",
  Approved:       "bg-green-100 text-green-900",
};

export function reportStatusStyle(
  status: ReportStatus,
  variant: ReportStatusVariant = "light",
): string {
  const styles = variant === "dark" ? DARK_STATUS_STYLES : LIGHT_STATUS_STYLES;
  return styles[status] ?? styles.Closed;
}
