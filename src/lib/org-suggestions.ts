import pool, { query } from "@/lib/db";
import { logger } from "@/lib/logger";
import { getOptionOverrides, setOptionOverrides } from "@/lib/option-settings";
import { baseOptions, type OptionItem } from "@/lib/options";
import { readVariantSetting, writeVariantSetting } from "@/lib/variant-settings";
import { hasUpdateIndex } from "@/lib/report-conflict";
import { hasUpdateModuleColumns } from "@/lib/update-columns";
import { documentTitle } from "@/lib/project-updates";
import { normOrg, insertAlphabetical, isPlausibleOrgName } from "@/lib/org-names";

export { normOrg };

// ─────────────────────────────────────────────────────────────────────────────
// Review flow for new organization names.
//
// The Partnerships "Partner organization", Transfers "Organization" and ProDoc
// "Implementing Organizations" fields let people pick from the
// `implementingOrganizations` option list or type a new name. A typed name that is
// not in the list (and not dismissed) is a "suggestion", computed live from the
// stored rows — nothing is stored per suggestion. Admins review them in
// Settings → Implementing organizations: add (optionally with a corrected
// spelling, which is also applied to the rows that stored the original) or dismiss.
//
// Persisted state (app_settings, no schema change):
//   option_overrides                  — the option list (via lib/option-settings.ts)
//   org_suggestions_dismissed         — { names: string[] } dismissed originals
// ─────────────────────────────────────────────────────────────────────────────

export const ORG_OPTION_GROUP = "implementingOrganizations";
export const ORG_NAME_MAX = 300;
const DISMISSED_KEY = "org_suggestions_dismissed";

export interface OrgSuggestion {
  /** Normalised (trimmed, lower-case) name: the identity used by the routes. */
  key: string;
  /** Display name (first spelling seen). */
  name: string;
  /** Every exact spelling stored in rows that falls under this suggestion. */
  variants: string[];
  /** "IDMC · Final Report 2026 · Partnerships" etc., one per distinct use. */
  usages: string[];
}

async function currentList(): Promise<{ overrides: Record<string, unknown>; items: OptionItem[] }> {
  const overrides = await getOptionOverrides();
  const group = overrides[ORG_OPTION_GROUP] as { items?: unknown } | undefined;
  const items = Array.isArray(group?.items)
    ? (group!.items as OptionItem[])
    : baseOptions[ORG_OPTION_GROUP].items;
  return { overrides, items: items.map((i) => ({ value: i.value, label: i.label })) };
}

/** Add a name to the implementingOrganizations list (no-op if already there,
 *  case-insensitive). Returns the list's spelling of the name. */
export async function addImplementingOrganization(rawName: string): Promise<string> {
  const name = rawName.trim();
  const { overrides, items } = await currentList();
  const existing = items.find((i) => normOrg(i.value) === normOrg(name));
  if (existing) return existing.value;
  // Alphabetical position; the rest of the list keeps the admin's order.
  await setOptionOverrides({ ...overrides, [ORG_OPTION_GROUP]: { items: insertAlphabetical(items, { value: name, label: name }) } });
  return name;
}

/** Same, for the admin save paths: never lets a failure break the save. */
export async function autoAddImplementingOrganization(rawName: unknown): Promise<void> {
  if (typeof rawName !== "string" || !isPlausibleOrgName(rawName)) return;
  try {
    await addImplementingOrganization(rawName);
  } catch (err) {
    logger.error("auto-add implementing organization failed", err);
  }
}

async function dismissedSet(): Promise<Set<string>> {
  const stored = await readVariantSetting(DISMISSED_KEY, "annual", () => ({}));
  const names = Array.isArray(stored.names) ? (stored.names as unknown[]) : [];
  return new Set(names.filter((n): n is string => typeof n === "string").map(normOrg));
}

export async function dismissOrgSuggestion(original: string): Promise<void> {
  const stored = await readVariantSetting(DISMISSED_KEY, "annual", () => ({}));
  const names = Array.isArray(stored.names) ? (stored.names as unknown[]).filter((n): n is string => typeof n === "string") : [];
  if (names.some((n) => normOrg(n) === normOrg(original))) return;
  await writeVariantSetting(DISMISSED_KEY, "annual", { names: [...names, original.trim()] });
}

type UseRow = {
  name: string | null;
  partner: string | null;
  section: string;
  data_type: string | null;
  report_type: string | null;
  year: number | null;
  update_types?: string[] | null;
  update_index?: string | null;
};

/** Rewrite every row that stored one of `variants` to `to`, in one transaction. */
export async function renameOrgRows(variants: string[], to: string): Promise<void> {
  const toRename = variants.filter((v) => v !== to);
  if (toRename.length === 0) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE reporting_platform.partnerships SET partner_organization = $1, updated_at = NOW()
        WHERE partner_organization = ANY($2::text[])`,
      [to, toRename]
    );
    await client.query(
      `UPDATE reporting_platform.transfer_partners SET organization_name = $1, updated_at = NOW()
        WHERE organization_name = ANY($2::text[])`,
      [to, toRename]
    );
    await client.query(
      `UPDATE reporting_platform.project_organizations SET name = $1, updated_at = NOW()
        WHERE type = 'implementing' AND name = ANY($2::text[])`,
      [to, toRename]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Current list entries (values), for validating a "same as" target. */
export async function currentOrgValues(): Promise<string[]> {
  return (await currentList()).items.map((i) => i.value);
}

export async function computeOrgSuggestions(): Promise<OrgSuggestion[]> {
  const [{ items }, dismissed, withModules, withIndex] = await Promise.all([
    currentList(), dismissedSet(), hasUpdateModuleColumns(), hasUpdateIndex(),
  ]);
  const inList = new Set(items.map((i) => normOrg(i.value)));
  const extra = [...(withModules ? ["r.update_types"] : []), ...(withIndex ? ["r.update_index"] : [])]
    .map((c) => `, ${c}`).join("");
  const docCols = `r.data_type, r.report_type, r.year${extra}`;
  const noDocCols = `NULL::text AS data_type, NULL::text AS report_type, NULL::int AS year${
    withModules ? ", NULL::text[] AS update_types" : ""}${withIndex ? ", NULL::text AS update_index" : ""}`;

  const [partnerships, transfers, orgs] = await Promise.all([
    query<UseRow>(
      `SELECT p.partner_organization AS name, pt.short_name AS partner, 'Partnerships' AS section, ${docCols}
         FROM reporting_platform.partnerships p
         JOIN reporting_platform.reports r ON r.id = p.report_id
         JOIN reporting_platform.projects pr ON pr.id = r.project_id
         JOIN reporting_platform.partners pt ON pt.id = pr.partner_id`
    ),
    query<UseRow>(
      `SELECT tp.organization_name AS name, pt.short_name AS partner, 'Transfers' AS section, ${docCols}
         FROM reporting_platform.transfer_partners tp
         JOIN reporting_platform.projects pr ON pr.id = tp.project_id
         JOIN reporting_platform.partners pt ON pt.id = pr.partner_id
         JOIN reporting_platform.transfer_data td ON td.transfer_partner_id = tp.id
         JOIN reporting_platform.reports r ON r.id = td.report_id
       UNION ALL
       SELECT tp.organization_name, pt.short_name, 'Transfers', ${noDocCols}
         FROM reporting_platform.transfer_partners tp
         JOIN reporting_platform.projects pr ON pr.id = tp.project_id
         JOIN reporting_platform.partners pt ON pt.id = pr.partner_id
        WHERE NOT EXISTS (SELECT 1 FROM reporting_platform.transfer_data td WHERE td.transfer_partner_id = tp.id)`
    ),
    query<UseRow>(
      `SELECT po.name, pt.short_name AS partner, 'Implementing Organizations' AS section, ${noDocCols}
         FROM reporting_platform.project_organizations po
         JOIN reporting_platform.projects pr ON pr.id = po.project_id
         JOIN reporting_platform.partners pt ON pt.id = pr.partner_id
        WHERE po.type = 'implementing'`
    ),
  ]);

  const map = new Map<string, OrgSuggestion>();
  for (const r of [...partnerships, ...transfers, ...orgs]) {
    const name = r.name?.trim();
    if (!name || !isPlausibleOrgName(name)) continue;
    const key = normOrg(name);
    if (inList.has(key) || dismissed.has(key)) continue;
    let s = map.get(key);
    if (!s) { s = { key, name, variants: [], usages: [] }; map.set(key, s); }
    if (r.name && !s.variants.includes(r.name)) s.variants.push(r.name);
    const doc = r.data_type
      ? documentTitle({ data_type: r.data_type, report_type: r.report_type, year: r.year as number, update_types: r.update_types, update_index: r.update_index })
      : r.section === "Implementing Organizations" ? "Project Document" : null;
    const usage = [r.partner ? r.partner.toUpperCase() : null, doc, r.section === "Implementing Organizations" ? "Implementing organizations" : r.section]
      .filter(Boolean).join(" · ");
    if (!s.usages.includes(usage)) s.usages.push(usage);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
};
