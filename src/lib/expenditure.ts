// Expenditure domain helpers: all totals/differences are computed from the two
// stored inputs (approved annual budgets + actual annual expenditure).

export interface ExpenditureCategory {
  id: number;
  name: string;
  sort_order: number;
}

// year → categoryId → amount
export type AmountMatrix = Record<number, Record<number, number | null>>;

export interface ExpenditureData {
  indirectRate: number;
  currentYear: number;
  categories: ExpenditureCategory[];
  years: number[]; // all report years for the project, ascending
  budgets: AmountMatrix; // approved annual budget
  expenditure: AmountMatrix; // actual annual expenditure
  comments: Record<number, Record<number, string | null>>; // year → categoryId → comment
}

// ── Over-budget warnings: ONE rule, used by the Funding & Expenditure page and by Review & Submit ──
// Both amounts are compared with a half-cent tolerance. On annual and final reports the categories only
// warn once the overspend passes CRAF'd's 10% of the project costs; on project updates any overspent
// category is marked (the row triangle). Indirect support costs warn as soon as they exceed the ceiling
// (the rate on the approved project costs).
export const CATEGORY_OVERSPEND_WARN_SHARE = 10;
const OVERSPEND_TOLERANCE = 0.005;

/** `overspendTotal`: Σ per category of how far it runs past its budget (underspend is not netted off);
 *  `overspendShare`: that total as a % of the budget it is measured against. */
export function categoriesOverspendWarning(overspendTotal: number, overspendShare: number, isUpdate: boolean): boolean {
  return overspendTotal > OVERSPEND_TOLERANCE && (isUpdate || overspendShare > CATEGORY_OVERSPEND_WARN_SHARE);
}

/** `iscLeft`: the indirect support cost ceiling less what is spent (negative = over). */
export function iscOverspent(iscLeft: number): boolean {
  return iscLeft < -OVERSPEND_TOLERANCE;
}

export function num(v: number | null | undefined): number {
  return typeof v === "number" && !isNaN(v) ? v : 0;
}

// Σ of a category's amounts across every year in the matrix.
export function categoryTotal(matrix: AmountMatrix, categoryId: number): number {
  let sum = 0;
  for (const year of Object.keys(matrix)) {
    sum += num(matrix[Number(year)]?.[categoryId]);
  }
  return sum;
}

// Σ over the direct categories for one year (or the whole-project total when
// `matrix` is collapsed via categoryTotal upstream).
export function columnSubTotal(
  categories: ExpenditureCategory[],
  amounts: Record<number, number | null> | undefined
): number {
  return categories.reduce((acc, c) => acc + num(amounts?.[c.id]), 0);
}

export function indirect(subTotal: number, rate: number): number {
  return subTotal * rate;
}

export function grandTotal(subTotal: number, rate: number): number {
  return subTotal + indirect(subTotal, rate);
}

// USD formatting: thousands separators, always 2 decimal places.
// Blank for null so empty cells stay empty.
const FMT = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatAmount(v: number | null | undefined, { blankZero = false } = {}): string {
  if (v === null || v === undefined) return "";
  if (blankZero && v === 0) return "";
  return FMT.format(v);
}

// Difference = actual − approved (negative = underspend, as in the sheet).
export function difference(actual: number | null, approved: number | null): number {
  return num(actual) - num(approved);
}
