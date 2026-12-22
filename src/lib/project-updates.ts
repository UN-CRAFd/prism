import { updateTypesCode } from "@/lib/update-types";

// Every page a project update can show, in the order they appear as tabs. Each
// one is produced by a module group in the matrix (see lib/update-modules.ts):
// an update unlocks exactly the pages its selected modules map to.
//
// `justification` and `hact` exist only on updates — they are not annual-report
// sections — which is why updates render from UPDATE_SECTIONS (lib/update-sections.ts)
// rather than REPORT_SECTIONS.
// Order follows the annual report's own tab order, with the two update-only
// pages slotted in: Justification leads (it is the "why" of the update) and HACT
// Recommendations sits with Risk Management, which it accompanies on a tranche
// release. `overview` is first and is not optional — see ALWAYS_UPDATE_SECTIONS.
export const PROJECT_UPDATE_SECTIONS = [
  "overview",
  "justification",
  "surveys",
  "achievements",
  "results",
  "partnerships",
  "lessons",
  "external-coverage",
  "testimonials",
  "workplan",
  "indicators",
  "expenditure",
  "hact",
  "risk",
  "complementary",
] as const;

// Pages every project update carries, whatever its modules. Overview holds the
// project details and the authorization checkbox, exactly as on an annual report,
// so an update is never without them.
export const ALWAYS_UPDATE_SECTIONS: readonly ProjectUpdateSection[] = ["overview"];
export type ProjectUpdateSection = (typeof PROJECT_UPDATE_SECTIONS)[number];

// ── Addressing a document ───────────────────────────────────────────────────
//
// A project can carry several updates in the same year, so the path
// {project}/{year}/{section} does NOT identify one — all of 2027 "(2)", "(3)"
// and "(4)" collapse onto the same URL. The document id is appended as `?u=`
// to pin it exactly.
//
// The id is used rather than the index because it is unique by construction:
// no parsing rule, no reserved character and no duplicate index can make it
// ambiguous. `update_index` is free text and would need escaping rules that
// could themselves break.
//
// Reports and prodocs are already unique per (project, year, type), so they get
// no suffix and their URLs are unchanged.

export const DOC_ID_PARAM = "u";

export function documentQuery(r: { id: number; data_type?: string }): string {
  return r.data_type === "update" ? `?${DOC_ID_PARAM}=${r.id}` : "";
}

/** Pick the one document a URL refers to, out of those matching its path.
 *
 *  THE single resolver — every place that needs "which document is open" must
 *  call this. Anything matching by (project, year) on its own silently returns
 *  a sibling once a year holds more than one update.
 *
 *  `pinnedId` is honoured only if it is among `candidates`, which the caller has
 *  already narrowed to the URL's project and year. A pin for another project,
 *  another year, or nothing at all therefore cannot redirect the user — it falls
 *  through to the sorted fallback. That fallback is deterministic (the year's
 *  un-indexed original first, then lowest id), never "whatever the API returned
 *  first". */
export function resolveDocument<
  T extends { id: number; update_index?: string | null },
>(candidates: T[], pinnedId: number | null | undefined): T | undefined {
  const pinned = candidates.find((r) => r.id === pinnedId);
  if (pinned) return pinned;
  return [...candidates].sort(
    (a, b) =>
      Number(Boolean(a.update_index?.trim())) - Number(Boolean(b.update_index?.trim())) ||
      a.id - b.id
  )[0];
}

/** Full editor path for a document, pinned so it can never resolve to a sibling. */
export function documentPath(
  basePath: string,
  r: { id: number; data_type?: string; year: number },
  slug: string,
  section: string
): string {
  return `${basePath}/${slug}/${r.year}/${section}${documentQuery(r)}`;
}

// A project update is named after its year and types: "2027-BR-TR-AR". Only when
// that exact name is already taken for the project does it get a running number,
// "2027-BR-TR-AR (2)". The stored `update_index` is the part after the year
// ("BR-TR-AR", "BR-TR-AR (2)"), which keeps the (project, year, type, index)
// key unique exactly when the names are.
//
// Updates created before this scheme hold an empty or free-text index. They read
// "2027-BR" / "2027-BR (2)" from their types, or "Project Update 2027" if they
// were filed without any.
export function documentTitle(r: {
  data_type?: string;
  report_type?: string | null;
  year: number;
  update_types?: string[] | null;
  update_index?: string | null;
}): string {
  if (r.data_type === "update") {
    const code = updateTypesCode(r.update_types);
    const index = r.update_index?.trim() ?? "";
    if (!code) return index ? `Project Update ${r.year} (${index})` : `Project Update ${r.year}`;
    if (index === code || index.startsWith(`${code} (`)) return `${r.year}-${index}`;
    return index ? `${r.year}-${code} (${index})` : `${r.year}-${code}`;
  }
  if (r.data_type === "prodoc") return "Project Document";
  // Capitalised here rather than left to a CSS `capitalize` at each call site,
  // so the title reads correctly wherever it is used — including as plain text.
  const type = r.report_type ?? "annual";
  return `${type.charAt(0).toUpperCase()}${type.slice(1)} Report ${r.year}`;
}

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Year and month index from a "YYYY-MM..." string; read off the text so no
 *  time-zone shift can move it into the neighbouring month. */
function yearMonth(s: string | null | undefined): { y: number; m: number } | null {
  const match = /^(\d{4})-(\d{2})/.exec(s ?? "");
  return match ? { y: Number(match[1]), m: Number(match[2]) - 1 } : null;
}

function fmtYearMonth({ y, m }: { y: number; m: number }): string {
  return `${MONTH_ABBR[m]} ${y}`;
}

/** The period a document covers, for its header:
 *  - Final report  → whole project, start to end ("Jan 2024 — Jan 2026")
 *  - Annual report → its year, clipped to the project's start/end ("Jun 2024 — Dec 2024")
 *  - Project update → the single month it is due, else created ("May 2026")
 *  The project end is start + duration months, as on the partner timeline.
 *  Returns null for a final report whose project has no start date/duration. */
export function reportingPeriod(r: {
  data_type?: string;
  report_type?: string | null;
  year: number;
  project_start_date?: string | null;
  project_duration_months?: number | null;
  /** Explicit project end date; when set, it is the period's end (its month). */
  end_date?: string | null;
  report_submission_date?: string | null;
  created_at?: string | null;
}): string | null {
  if (r.data_type === "prodoc") return null;
  if (r.data_type === "update") {
    const ym = yearMonth(r.report_submission_date) ?? yearMonth(r.created_at);
    return ym ? fmtYearMonth(ym) : null;
  }
  const start = yearMonth(r.project_start_date);
  const months = r.project_duration_months ?? 0;
  const end = r.end_date
    ? yearMonth(r.end_date)
    : start && months > 0
      ? { y: start.y + Math.floor((start.m + months) / 12), m: (start.m + months) % 12 }
      : null;
  if (r.report_type === "final") {
    return start && end ? `${fmtYearMonth(start)} — ${fmtYearMonth(end)}` : null;
  }
  const key = ({ y, m }: { y: number; m: number }) => y * 12 + m;
  const yearStart = { y: r.year, m: 0 };
  const yearEnd = { y: r.year, m: 11 };
  const from = start && key(start) > key(yearStart) ? start : yearStart;
  const to = end && key(end) < key(yearEnd) ? end : yearEnd;
  return `${fmtYearMonth(from)} — ${fmtYearMonth(to)}`;
}

type UpdateSibling = { year: number; update_types?: string[] | null; update_index?: string | null };

/** The `update_index` a new update of these types gets, given the updates the
 *  project already has in that year: its bare type code, or the code plus the
 *  lowest "(n)" whose name — and stored index — is still free. Shared by the
 *  create form (to preview the name) and the API (which assigns it). */
export function nextUpdateIndex(year: number, types: string[], siblings: UpdateSibling[]): string {
  const code = updateTypesCode(types);
  const takenTitles = new Set(siblings.map((r) => documentTitle({ ...r, data_type: "update" })));
  const takenIndexes = new Set(siblings.map((r) => r.update_index?.trim() ?? ""));
  for (let n = 1; ; n++) {
    const index = n === 1 ? code : `${code} (${n})`;
    const title = documentTitle({ data_type: "update", year, update_types: types, update_index: index });
    if (!takenTitles.has(title) && !takenIndexes.has(index)) return index;
  }
}

export function firstUnlockedSection(unlocked: string[] | null | undefined): string {
  if (unlocked) {
    for (const k of PROJECT_UPDATE_SECTIONS) {
      if (unlocked.includes(k)) return k;
    }
  }
  return "workplan";
}

export function isValidUpdateSections(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") return false;
    if (!(PROJECT_UPDATE_SECTIONS as readonly string[]).includes(item)) return false;
    if (seen.has(item)) return false;
    seen.add(item);
  }
  return true;
}
