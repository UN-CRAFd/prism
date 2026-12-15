import { query } from "@/lib/db";
import { isValidEmail, type StatusChangePerson } from "@/lib/status-change-person";

// ─────────────────────────────────────────────────────────────────────────────
// The people an admin can pick as "Your name" in the status-change dialog.
// One shared list for all admins, stored as a JSON array in app_settings under
// `status_change_people` (same key/value mechanism as lib/update-requirements.ts;
// no migration). A stored list REPLACES the built-in starting list.
// ─────────────────────────────────────────────────────────────────────────────

const KEY = "status_change_people";

export const DEFAULT_STATUS_CHANGE_PEOPLE: StatusChangePerson[] = [
  { name: "Niroj Sapkota", email: "niroj.sapkota@un.org" },
  { name: "Antje Lehmann", email: "lehmann@un.org" },
  { name: "Kersten Jauer", email: "jauer@un.org" },
  { name: "Felicitas Hadad", email: "felicitas.hadad@un.org" },
];

function normalise(raw: unknown): StatusChangePerson[] {
  if (!Array.isArray(raw)) return [];
  const out: StatusChangePerson[] = [];
  for (const p of raw) {
    const name = typeof p?.name === "string" ? p.name.trim() : "";
    const email = typeof p?.email === "string" ? p.email.trim() : "";
    if (name && isValidEmail(email) && !out.some((o) => o.email.toLowerCase() === email.toLowerCase())) {
      out.push({ name: name.slice(0, 200), email: email.slice(0, 254) });
    }
  }
  return out;
}

/** The stored list, or the starting list when nothing is stored (or the DB hiccups). */
export async function getStatusChangePeople(): Promise<StatusChangePerson[]> {
  try {
    const rows = await query<{ value: string }>(
      `SELECT value FROM reporting_platform.app_settings WHERE key = $1 LIMIT 1`,
      [KEY]
    );
    const raw = rows[0]?.value;
    if (!raw) return DEFAULT_STATUS_CHANGE_PEOPLE;
    const list = normalise(JSON.parse(raw));
    return list.length ? list : DEFAULT_STATUS_CHANGE_PEOPLE;
  } catch {
    return DEFAULT_STATUS_CHANGE_PEOPLE;
  }
}

/** Append one person (skipped when the email is already listed) and return the list. */
export async function addStatusChangePerson(person: StatusChangePerson): Promise<StatusChangePerson[]> {
  const current = await getStatusChangePeople();
  if (current.some((p) => p.email.toLowerCase() === person.email.toLowerCase())) return current;
  const next = [...current, person];
  await query(
    `INSERT INTO reporting_platform.app_settings (key, value)
     VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [KEY, JSON.stringify(next)]
  );
  return next;
}
