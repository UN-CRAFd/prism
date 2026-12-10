import { optionValues } from "@/lib/options";
import { spaceThousands } from "@/lib/utils";

// Transfers to implementing partners: the receiving organisation's "type" is a
// free string chosen from an admin-editable list (Settings → Dropdown options),
// stored verbatim with no slug mapping.

export function partnerTypes(): string[] {
  return optionValues("transferPartnerType");
}

export interface ActivityRef {
  id: number;
  activity_num: string | null;
  activity_text: string | null;
}

// "Activity 3.1: Develop and implement…" — mirrors the reference spreadsheet.
export function activityLabel(a: ActivityRef | null | undefined): string {
  if (!a) return "";
  const num = a.activity_num ? `Activity ${a.activity_num}` : "Activity";
  return a.activity_text ? `${num}: ${a.activity_text}` : num;
}

// Format a stored numeric amount for display: always 2 decimal places, thousands
// separated by a space ("20 000.12").
export function formatAmount(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "";
  return spaceThousands(n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
}
