// Shared by the Settings editors (labels, dropdown options, word limits).
//
// The Settings page splits each editor in two:
//   • "platform" — the groups / fields used by neither the report forms nor the project
//     document (admin pages, home pages, statuses…). Always the main ("annual") storage.
//   • "report"   — the report-form groups / fields, for the chosen report type.
//   • "prodoc"   — what the project document reads (project-document-only groups / keys plus
//     the ones it shares with the report forms). Also the main ("annual") storage.
//
// Platform, report-annual and prodoc write to the SAME stored object, so none may save
// its own part over the others. `mergeScoped` builds what is sent: everything the
// editor does NOT own is kept from what is stored right now, and only the editor's
// own entries are replaced.

export type SettingsScope = "platform" | "report" | "prodoc";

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

/** Like mergeScoped, but decided per LABEL (dot path) instead of per top-level group, for editors
 *  that list only some keys of a group. Stored leaves (strings / string lists) the editor does not
 *  own are kept; the editor's own leaves are replaced by `mine`. */
export function mergeLeaves(
  stored: Record<string, unknown> | null | undefined,
  mine: Record<string, unknown>,
  owns: (path: string) => boolean
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (target: Record<string, unknown>, path: string, value: unknown) => {
    const parts = path.split(".");
    let node = target;
    for (let i = 0; i < parts.length - 1; i++) {
      const next = node[parts[i]];
      node = (next && typeof next === "object" && !Array.isArray(next)
        ? next
        : (node[parts[i]] = {})) as Record<string, unknown>;
    }
    node[parts[parts.length - 1]] = value;
  };
  const walk = (obj: unknown, prefix: string, visit: (path: string, value: unknown) => void) => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === "object" && !Array.isArray(v)) walk(v, path, visit);
      else visit(path, v);
    }
  };
  walk(stored, "", (path, v) => { if (!owns(path)) put(out, path, v); });
  walk(mine, "", (path, v) => put(out, path, v));
  return out;
}

/** Apply label changes to a stored overrides object: `changes` maps a dot path to its new override,
 *  or to `undefined` to drop the override (the value is back to the default). Everything else in
 *  `stored` is kept; objects left empty are removed. Used when several tabs save at once, so a tab
 *  only touches the labels it actually edited. */
export function patchLeaves(
  stored: Record<string, unknown> | null | undefined,
  changes: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = JSON.parse(JSON.stringify(stored ?? {}));
  for (const [path, value] of Object.entries(changes)) {
    const parts = path.split(".");
    if (value === undefined) {
      const chain: Record<string, unknown>[] = [out];
      let node: unknown = out;
      for (let i = 0; i < parts.length - 1 && node && typeof node === "object"; i++) {
        node = (node as Record<string, unknown>)[parts[i]];
        if (node && typeof node === "object") chain.push(node as Record<string, unknown>);
      }
      if (chain.length === parts.length) {
        delete chain[chain.length - 1][parts[parts.length - 1]];
        for (let i = chain.length - 1; i > 0; i--) {
          if (Object.keys(chain[i]).length === 0) delete chain[i - 1][parts[i - 1]];
        }
      }
      continue;
    }
    let node = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const next = node[parts[i]];
      node = (next && typeof next === "object" && !Array.isArray(next)
        ? next
        : (node[parts[i]] = {})) as Record<string, unknown>;
    }
    node[parts[parts.length - 1]] = value;
  }
  return out;
}
