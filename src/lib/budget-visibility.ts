import { reportVariant } from "@/lib/report-variant";

// Whether the budget table on Funding & Expenditure is shown to the partner — the one rule behind the
// admin switches. Final Report: only when show_final_budget is true (default off). Annual Report: unless
// show_annual_budget is false (default on). Project updates are decided by their modules, not by this.
export function budgetShownToPartner(r: {
  data_type?: string | null;
  report_type?: string | null;
  show_final_budget?: boolean | null;
  show_annual_budget?: boolean | null;
}): boolean {
  const variant = reportVariant(r.data_type ?? undefined, r.report_type ?? undefined);
  if (variant === "final") return r.show_final_budget === true;
  if (variant === "annual") return r.show_annual_budget !== false;
  return true;
}
