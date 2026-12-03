import { formatDate } from "@/lib/utils";

// A report / project update's submission (due) date must fall AFTER the project's start
// date. Used by the admin forms and by the reports API (pure, client- and server-safe).
// Dates are compared as YYYY-MM-DD strings; a longer ISO timestamp is cut to its date part.
const dayOf = (v: string) => v.slice(0, 10);

/** Error message when `date` is on or before `startDate`; null when fine or either is missing. */
export function submissionDateError(date: string | null | undefined, startDate: string | null | undefined): string | null {
  if (!date || !startDate) return null;
  const start = dayOf(startDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(dayOf(date))) return null;
  return dayOf(date) <= start ? `Must be after the project start date (${formatDate(start)})` : null;
}
