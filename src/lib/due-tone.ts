// How urgent a due date is, from today (date only). One helper so the Partner Home next-steps
// rows, timeline dots and "Next deadline" tile all agree.
//   overdue   before today                     red
//   soon      today … 30 days                  CRAF'd yellow
//   upcoming  31 … 91 days (1–3 months)        light yellow dot, normal text
//   later     92+ days (more than 3 months)    grey
export type DueTone = "overdue" | "soon" | "upcoming" | "later";

const DAY_MS = 86_400_000;

function dateOnly(d: Date | string): Date {
  if (typeof d === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    d = new Date(d);
  }
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function dueTone(due: Date | string, now: Date = new Date()): DueTone {
  const days = Math.round((dateOnly(due).getTime() - dateOnly(now).getTime()) / DAY_MS);
  if (days < 0) return "overdue";
  if (days <= 30) return "soon";
  if (days <= 91) return "upcoming";
  return "later";
}

/** Text colour of a due-date line. */
export const DUE_TONE_TEXT: Record<DueTone, string> = {
  overdue: "text-red-600",
  soon: "text-crafd-yellow-900",
  upcoming: "text-foreground",
  later: "text-muted-foreground",
};

/** Timeline dot for a document still to be done. */
export const DUE_TONE_DOT: Record<DueTone, string> = {
  overdue: "bg-red-600 ring-2 ring-red-200",
  soon: "bg-crafd-yellow ring-2 ring-crafd-yellow-200",
  // Same tint as the Low risk level (RISK_LEVEL_COLORS.low in lib/risk.ts).
  upcoming: "bg-crafd-yellow-100 border-2 border-crafd-yellow-300",
  later: "bg-muted-foreground/50",
};
