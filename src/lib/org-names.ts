// Pure helpers for organization names (safe to import from client components).

export const normOrg = (s: string) => s.trim().toLowerCase();

/** Longest name that can be an organization suggestion. Real names are short; this
 *  keeps prose (e.g. text pasted into the wrong cell) out of the suggestion list. */
export const ORG_SUGGESTION_NAME_MAX = 150;

/** A name that can be listed / auto-added: non-empty, one line, not prose-length. */
export function isPlausibleOrgName(raw: string | null | undefined): boolean {
  const name = (raw ?? "").trim();
  return name.length > 0 && name.length <= ORG_SUGGESTION_NAME_MAX && !/[\r\n]/.test(name);
}

/** Insert `item` before the first entry whose label sorts after it (case-insensitive);
 *  the rest of the list keeps its order. Appends when nothing sorts after it. */
export function insertAlphabetical<T extends { label: string }>(items: readonly T[], item: T): T[] {
  const key = item.label.trim().toLowerCase();
  const at = items.findIndex((x) => x.label.trim().toLowerCase().localeCompare(key) > 0);
  const out = [...items];
  out.splice(at === -1 ? out.length : at, 0, item);
  return out;
}

/** A list entry that likely means `name`: first one whose part before ":" equals it
 *  ("UNHCR" → "UNHCR: United Nations …"), else one whose full name contains it, else
 *  one it contains (entries of 3+ characters, so "CU" does not match every "Cu…"). */
export function findLikelyMatch(name: string, entries: readonly string[]): string | null {
  const n = normOrg(name);
  if (!n) return null;
  const byPrefix = entries.find((e) => normOrg(e.split(":")[0]) === n);
  if (byPrefix) return byPrefix;
  const contains = entries.find((e) => normOrg(e).includes(n));
  if (contains) return contains;
  return entries.find((e) => normOrg(e).length >= 3 && n.includes(normOrg(e))) ?? null;
}
