import type { FinanceValues } from "./finance";
import type { FIProduct } from "./operations";

export const gapProgram = "dm_gap_v1";
export const gapName = "Guaranteed Asset Protection (GAP)";
export const gapProvider = "Drive Max Used Cars LLC";
export const gapCost = 299;
export const gapMaximumPrice = 1500;
export const gapDescription =
  "After a covered total loss, GAP waives eligible debt left after the auto insurer’s payment and applicable credits, up to 150% of the vehicle’s J.D. Power Clean Trade-In Value on the date of loss. Any unpaid auto insurance deductible remains your responsibility.";

export type GapLossInputs = {
  /** Payoff as of the loss date, before applying the primary insurer’s payment. */
  eligiblePayoffCents: number;
  /** Actual net amount the primary insurer paid toward the loan. */
  insurancePaidCents: number;
  /** Verified product refunds and other payments or credits not yet reflected in the starting payoff. Exclude the insurer payment entered above. */
  unreconciledRefundCents: number;
  /** Portion of the unpaid deductible still included in the remaining debt. */
  uncoveredDeductibleCents: number;
  /** Documented J.D. Power Clean Trade-In Value as of the loss date. */
  cleanTradeValueCents: number;
  /** Verified loan balance after payments and credits, before the proposed waiver. */
  currentDebtCents: number;
};

export function calculateGapBenefit({
  eligiblePayoffCents,
  insurancePaidCents,
  unreconciledRefundCents,
  uncoveredDeductibleCents,
  cleanTradeValueCents,
  currentDebtCents,
}: GapLossInputs) {
  const inputs = [
    eligiblePayoffCents,
    insurancePaidCents,
    unreconciledRefundCents,
    uncoveredDeductibleCents,
    cleanTradeValueCents,
    currentDebtCents,
  ];
  if (inputs.some((value) => !Number.isSafeInteger(value) || value < 0))
    throw Error(
      "Enter a verified, nonnegative amount in whole cents for every GAP worksheet field.",
    );
  if (cleanTradeValueCents === 0)
    throw Error(
      "A positive J.D. Power Clean Trade-In Value at the date of loss is required.",
    );
  // A half-cent ceiling rounds down so the waiver never exceeds 150%.
  const capCents = cleanTradeValueCents + Math.floor(cleanTradeValueCents / 2);
  if (!Number.isSafeInteger(capCents))
    throw Error(
      "The valuation is too large to calculate a reliable GAP benefit.",
    );
  const afterInsuranceCents = Math.max(
    0,
    eligiblePayoffCents - insurancePaidCents,
  );
  const afterCreditsCents = Math.max(
    0,
    afterInsuranceCents - unreconciledRefundCents,
  );
  const remainingDebtCents = Math.min(afterCreditsCents, currentDebtCents);
  const eligibleShortfallCents = Math.max(
    0,
    remainingDebtCents - uncoveredDeductibleCents,
  );
  const waiverCents = Math.min(eligibleShortfallCents, capCents);
  return {
    remainingDebtCents,
    eligibleShortfallCents,
    capCents,
    waiverCents,
    borrowerBalanceCents: currentDebtCents - waiverCents,
  };
}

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
