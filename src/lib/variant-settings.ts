import { query } from "@/lib/db";
import { type ReportVariant, variantSettingKey } from "@/lib/report-variant";

// Server-side storage of per-variant settings (see lib/report-variant.ts).
// Each setting is a JSON object in app_settings. The annual copy lives under the
// original key; a final / update copy lives under `<key>:<variant>` and is
// seeded from the annual copy (through `seed`) the first time it is read.

type Obj = Record<string, unknown>;

function asObject(raw: string | undefined | null): Obj | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Obj) : null;
  } catch {
    return null;
  }
}

async function readRaw(key: string): Promise<{ found: boolean; value: Obj | null }> {
  const rows = await query<{ value: string }>(
    `SELECT value FROM reporting_platform.app_settings WHERE key = $1 LIMIT 1`,
    [key]
  );
  return { found: rows.length > 0, value: asObject(rows[0]?.value) };
}

/** A variant's stored object, or `{}`. For final / update, a missing copy is
 *  created from the annual one (`seed` picks what to copy) so the copies are
 *  independent from then on. Never throws — a DB hiccup falls back to `{}`. */
export async function readVariantSetting(
  baseKey: string,
  variant: ReportVariant,
  seed: (annual: Obj) => Obj
): Promise<Obj> {
  try {
    if (variant === "annual") return (await readRaw(baseKey)).value ?? {};
    const key = variantSettingKey(baseKey, variant);
    const own = await readRaw(key);
    if (own.found) return own.value ?? {};
    const initial = seed((await readRaw(baseKey)).value ?? {});
    // ON CONFLICT DO NOTHING: if two requests seed at once, the first wins and
    // both return what is stored.
    await query(
      `INSERT INTO reporting_platform.app_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO NOTHING`,
      [key, JSON.stringify(initial)]
    );
    return (await readRaw(key)).value ?? {};
  } catch {
    return {};
  }
}

/** Replace a variant's stored object. */
export async function writeVariantSetting(baseKey: string, variant: ReportVariant, value: Obj): Promise<void> {
  await query(
    `INSERT INTO reporting_platform.app_settings (key, value)
     VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [variantSettingKey(baseKey, variant), JSON.stringify(value)]
  );
}
