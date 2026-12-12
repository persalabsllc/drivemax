import type { FinanceValues } from "./finance";
import type { FIProduct } from "./operations";

export const gapProgram = "dm_gap_v1";
export const gapName = "Guaranteed Asset Protection (GAP)";
export const gapProvider = "Drive Max Used Cars LLC";
export const gapCost = 299;
export const gapMaximumPrice = 1500;
export const gapDescription =
  "Optional debt waiver for an eligible unpaid loan balance after the primary auto insurer settles a total loss. The signed GAP addendum defines the 150% limit using the vehicle’s J.D. Power trade-in value at the time of loss.";

export function gapEligible(
  values: Pick<FinanceValues, "mode" | "financingSource">,
) {
  return values.mode === "finance" && values.financingSource === "drive-max";
}

export function newGapProduct(
  id: string,
  months: number,
  price = gapCost,
): FIProduct {
  return {
    id,
    gap_program: gapProgram,
    kind: "gap",
    name: gapName,
    description: gapDescription,
    provider: gapProvider,
    contract_number: "",
    term_months: months,
    mileage_limit: 0,
    deductible: 0,
    cost: gapCost,
    price,
    notes: "",
  };
}

export function syncGapTerms(p: FIProduct, months: number): FIProduct {
  return p.gap_program === gapProgram && p.term_months !== months
    ? { ...p, term_months: months }
    : p;
}

// Archived menus can contain other providers' GAP. A new waiver may never
// be charged alongside another GAP election on the same financing agreement.
export function hasDuplicateGap(
  products: ReadonlyArray<Pick<FIProduct, "gap_program" | "kind">>,
) {
  return (
    products.some((p) => p.gap_program === gapProgram) &&
    products.filter((p) => p.kind === "gap").length > 1
  );
}
