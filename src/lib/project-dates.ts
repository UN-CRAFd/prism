// Project dates. A project has a start date and EITHER an explicit end date (projects.end_date,
// the project's real last day) OR, on older projects, only a duration in months
// (projects.project_duration_months).
//
// When an end date is set, project_duration_months is DERIVED from start → end, rounded up
// (monthsRoundedUp), in the API — a client-sent months value is never trusted then.
// All maths is UTC on "YYYY-MM-DD" strings, so the server's / browser's time zone can't shift a day.

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function parse(iso: string): { y: number; m: number; d: number } | null {
  const x = ISO.exec(iso.slice(0, 10));
  if (!x) return null;
  const y = Number(x[1]), m = Number(x[2]), d = Number(x[3]);
  if (m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return { y, m, d };
}

const toISO = (t: number) => new Date(t).toISOString().slice(0, 10);

/** `start` plus whole months; the day is clamped to the month's length, like Postgres
 *  (2025-01-31 + 1 month = 2025-02-28). Null for an invalid date. */
export function addMonthsISO(startISO: string, months: number): string | null {
  const s = parse(startISO);
  if (!s) return null;
  const total = s.y * 12 + (s.m - 1) + months;
  const y = Math.floor(total / 12), m = total - y * 12; // m: 0-11
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return toISO(Date.UTC(y, m, Math.min(s.d, last)));
}

/** True when the string is a real "YYYY-MM-DD" date. */
export function isValidISODate(iso: unknown): iso is string {
  return typeof iso === "string" && ISO.test(iso) && parse(iso) !== null;
}

/** Whole months from start to end, plus one if any days remain. Minimum 1. Null if a date is invalid.
 *  Examples (start 2024-08-01):
 *    end 2026-07-15 → 24    end 2026-07-31 → 24    end 2026-08-01 → 24    end 2026-08-02 → 25
 *    start 2025-01-31, end 2025-02-28 → 1   start 2025-01-01, end 2025-01-10 → 1 */
export function monthsRoundedUp(startISO: string, endISO: string): number | null {
  const s = parse(startISO), e = parse(endISO);
  if (!s || !e) return null;
  let m = (e.y - s.y) * 12 + (e.m - s.m);
  if (e.d < s.d) m -= 1; // the last month isn't complete
  const reached = addMonthsISO(startISO, Math.max(m, 0)) as string;
  if (reached < endISO.slice(0, 10)) m += 1; // days remain → round up
  return Math.max(1, m);
}

/** The project's end date: the explicit one when set, otherwise start + months (months default
 *  to 12, like reporting_platform.project_end_date). Null without a start date and an end date.
 *  Examples: (2025-01-01, 24, null) → 2027-01-01   (2025-01-01, null, null) → 2026-01-01
 *            (2025-01-01, 24, 2026-07-15) → 2026-07-15   (null, 24, null) → null */
export function projectEndISO(startISO: string | null, months: number | null, endDate: string | null): string | null {
  if (endDate) return endDate.slice(0, 10);
  if (!startISO) return null;
  return addMonthsISO(startISO, Math.max(months ?? 12, 1));
}
