// Shared by the Settings editors (labels, dropdown options, word limits).
//
// The Settings page splits each editor in two:
//   • "platform" — the groups / fields NOT kept per report type (admin pages,
//     project document, home pages, statuses…). Always the main ("annual") storage.
//   • "report"   — the report-form groups / fields, for the chosen report type.
//
// Platform and report-annual write to the SAME stored object, so neither may save
// its own half over the other. `mergeScoped` builds what is sent: everything the
// editor does NOT own is kept from what is stored right now, and only the editor's
// own entries are replaced.

export type SettingsScope = "platform" | "report";

/** Stored object (top-level keys = label groups / option groups / limit keys):
 *  keep every key outside this editor's scope, replace the rest with `mine`. */
export function mergeScoped<T>(
  stored: Record<string, T> | null | undefined,
  mine: Record<string, T>,
  inScope: (key: string) => boolean
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(stored ?? {})) {
    if (!inScope(k)) out[k] = v;
  }
  return { ...out, ...mine };
}

/** Label groups the project document (ProDoc) editors and print also read. They sit in
 *  the report-form groups, so the Annual report copy is also what the ProDoc shows. */
export const PRODOC_SHARED_LABEL_GROUPS: ReadonlySet<string> = new Set([
  "sections", "tabInstructions", "risk", "indicators", "workplanHelp",
  "expenditure", "fundingSummary", "placeholders",
]);
