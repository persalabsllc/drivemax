import assert from "node:assert/strict";
import test from "node:test";
import { selectedDeskingValues } from "../lib/desking";
import {
  cloneFIMenu,
  customerFIProduct,
  fiBillOfSale,
  fiMenuSchema,
  fiOptionValues,
  fiSelectionMatches,
  newFIMenu,
  withoutGapMenu,
} from "../lib/fi-menu";
import { calculateQuote } from "../lib/finance";
import {
  calculateGapBenefit,
  gapCost,
  gapDescription,
  gapProgram,
  newGapProduct,
  type GapLossInputs,
} from "../lib/gap";
import { defaultQuote, quoteSchema } from "../lib/model";
import { productSchema, quoteGross, type FIProduct } from "../lib/operations";
import { priceProduct } from "../lib/protection-pricing";

const values = {
  ...defaultQuote,
  mode: "finance" as const,
  financingSource: "drive-max" as const,
  purchaseDate: "2026-12-12",
  vehicleModelYear: 2018,
  daysToFirstPayment: 45,
  price: 20000,
  apr: 6,
  months: 60,
  downPayment: 3000,
};
const waiver = newGapProduct(crypto.randomUUID(), 60, 999.75);
const legacy: FIProduct = {
  ...waiver,
  gap_program: undefined,
  name: "Existing provider GAP",
  cost: 225,
  price: 250,
  term_months: 12,
};

test("new GAP accepts its entire cent price range with the fixed cost and rejects incompatible protection fields", () => {
  for (const price of [299, 299.01, 555.55, 1499.99, 1500]) {
    assert.equal(productSchema.safeParse({ ...waiver, price }).success, true);
  }
  for (const patch of [
    { price: 298.99 },
    { price: 1500.01 },
    { price: 325.255 },
    { cost: null },
    { cost: 298 },
    { gap_program: "future" },
    { kind: "maintenance" },
    { provider: "Another provider" },
    { protection_plan: "deluxe" },
    { claim_limit: 1500 },
    { maintenance_visits: 8 },
    { deductible: 100 },
    { unlimited_miles: true },
    { mileage_limit: 1000 },
    { term_months: 0 },
  ])
    assert.equal(
      productSchema.safeParse({ ...waiver, ...patch }).success,
      false,
    );
  assert.equal(productSchema.safeParse(legacy).success, true);
});

test("GAP eligibility and one waiver per election apply to quote and individual menu packages", () => {
  const menu = newFIMenu([waiver]);
  const offered = { ...values, fiMenu: menu };
  assert.equal(quoteSchema.safeParse(offered).success, true);
  assert.equal(
    quoteSchema.safeParse({ ...offered, financingSource: "external" }).success,
    false,
  );
  assert.equal(
    quoteSchema.safeParse({
      ...offered,
      mode: "cash",
      financingSource: undefined,
    }).success,
    false,
  );
  assert.equal(
    quoteSchema.safeParse({
      ...values,
      products: [{ ...waiver, term_months: 36 }],
    }).success,
    false,
  );
  const another = { ...legacy, id: crypto.randomUUID() };
  assert.equal(
    fiMenuSchema.safeParse(newFIMenu([waiver, another])).success,
    false,
  );
  assert.equal(
    quoteSchema.safeParse({ ...values, products: [waiver, another] }).success,
    false,
  );
  const alternatives = newFIMenu([waiver, another]);
  alternatives.packages.forEach(
    (option, index) =>
      (option.product_ids = [index === 0 ? waiver.id : another.id]),
  );
  assert.equal(fiMenuSchema.safeParse(alternatives).success, true);
  const cashMenu = withoutGapMenu({ ...alternatives, selected: 0 });
  assert.equal(cashMenu.selected, null);
  assert.equal(cashMenu.products.length, 1);
  assert.deepEqual(cashMenu.packages[0].product_ids, []);
  assert.deepEqual(cashMenu.packages[1].product_ids, [another.id]);
  assert.equal(withoutGapMenu(cashMenu), cashMenu);
  assert.equal(
    quoteSchema.safeParse({
      ...values,
      mode: "cash",
      financingSource: undefined,
      products: [legacy],
    }).success,
    true,
  );
});

test("changing the term or copying a menu keeps the election aligned without altering the issued source", () => {
  const menu = newFIMenu([
    {
      ...waiver,
      contract_number: "PREVIOUS-AGREEMENT",
      notes: "Earlier customer",
    },
  ]);
  const original = fiOptionValues(values, menu, 0);
  const copied = cloneFIMenu(menu);
  assert.notEqual(copied.products[0].id, waiver.id);
  assert.equal(copied.products[0].contract_number, "");
  assert.equal(copied.products[0].notes, "");
  const resized = selectedDeskingValues({
    ...original,
    financeOptions: [36, 48, 60].map((months) => ({ months, apr: 6 })),
    selectedOption: 0,
  });
  assert.equal(resized.products?.[0].term_months, 36);
  assert.equal(resized.fiMenu?.products[0].term_months, 36);
  assert.equal(fiSelectionMatches(resized), true);
  const reapplied = fiOptionValues({ ...values, months: 48 }, copied, 0);
  assert.equal(reapplied.products?.[0].term_months, 48);
  assert.equal(fiSelectionMatches(reapplied), true);
  assert.equal(original.products?.[0].term_months, 60);
});

test("GAP revenue enters the balance and bill of sale once, fixed cost stays in F&I accounting", () => {
  const menu = newFIMenu([waiver]);
  const elected = fiOptionValues(values, menu, 0);
  const declined = fiOptionValues(values, menu, "declined");
  assert.equal(
    calculateQuote(elected).balance - calculateQuote(declined).balance,
    waiver.price,
  );
  assert.equal(fiBillOfSale(elected).gap, waiver.price);
  assert.equal(fiBillOfSale(elected).optional_products_total, waiver.price);
  const margin = quoteGross(elected, null, {
    product_costs: { [waiver.id]: 0 },
  });
  assert.equal(margin.productCost, gapCost);
  assert.equal(margin.productGross, waiver.price - gapCost);
  assert.equal(
    quoteGross({ ...values, products: [legacy] }, null, {
      product_costs: { [legacy.id]: 51 },
    }).productCost,
    51,
  );
  assert.equal(priceProduct(waiver).cost, gapCost);
  const publicProduct = customerFIProduct({
    ...waiver,
    description: "Altered terms",
    notes: "INTERNAL",
  });
  assert.equal(publicProduct.gap_program, gapProgram);
  assert.equal(publicProduct.description, gapDescription);
  assert.equal(publicProduct.coverage, "60-month loan term");
  assert.equal("cost" in publicProduct, false);
  assert.doesNotMatch(JSON.stringify(publicProduct), /INTERNAL|Altered terms/);
});

const loss: GapLossInputs = {
  eligiblePayoffCents: 500_000,
  insurancePaidCents: 300_000,
  unreconciledRefundCents: 0,
  uncoveredDeductibleCents: 0,
  cleanTradeValueCents: 400_000,
  currentDebtCents: 200_000,
};

test("GAP waives the $2,000 shortfall on a $5,000 payoff after a $3,000 settlement, and leaves an unpaid $500 deductible", () => {
  assert.deepEqual(calculateGapBenefit(loss), {
    remainingDebtCents: 200_000,
    eligibleShortfallCents: 200_000,
    capCents: 600_000,
    waiverCents: 200_000,
    borrowerBalanceCents: 0,
  });
  assert.deepEqual(
    calculateGapBenefit({ ...loss, uncoveredDeductibleCents: 50_000 }),
    {
      remainingDebtCents: 200_000,
      eligibleShortfallCents: 150_000,
      capCents: 600_000,
      waiverCents: 150_000,
      borrowerBalanceCents: 50_000,
    },
  );
});

test("product credits reduce the loss once; a later customer payment preserves only the still-unpaid deductible", () => {
  const separateCredit = calculateGapBenefit({
    ...loss,
    unreconciledRefundCents: 20_000,
    currentDebtCents: 150_000,
    uncoveredDeductibleCents: 50_000,
  });
  const payoffAlreadyNet = calculateGapBenefit({
    ...loss,
    eligiblePayoffCents: 480_000,
    currentDebtCents: 150_000,
    uncoveredDeductibleCents: 50_000,
  });
  assert.deepEqual(separateCredit, payoffAlreadyNet);
  assert.equal(separateCredit.remainingDebtCents, 150_000);
  assert.equal(separateCredit.waiverCents, 100_000);
  assert.equal(separateCredit.borrowerBalanceCents, 50_000);
  assert.equal(
    calculateGapBenefit({ ...loss, currentDebtCents: 150_000 }).waiverCents,
    150_000,
  );
});

test("150% caps the final waiver, subject to actual current debt, and rounds a half-cent ceiling down", () => {
  const election = calculateGapBenefit({
    ...loss,
    eligiblePayoffCents: 1_800_000,
    insurancePaidCents: 900_000,
    cleanTradeValueCents: 1_000_000,
    currentDebtCents: 900_000,
  });
  assert.equal(election.waiverCents, 900_000); // 150% of value does not cap the original payoff.
  const capped = calculateGapBenefit({
    ...loss,
    cleanTradeValueCents: 100_001,
  });
  assert.equal(capped.capCents, 150_001);
  assert.equal(capped.waiverCents, 150_001);
  assert.equal(capped.borrowerBalanceCents, 49_999);
  assert.equal(
    calculateGapBenefit({ ...loss, currentDebtCents: 0 }).waiverCents,
    0,
  );
  assert.equal(
    calculateGapBenefit({ ...loss, insurancePaidCents: 600_000 }).waiverCents,
    0,
  );
  assert.equal(
    calculateGapBenefit({ ...loss, unreconciledRefundCents: 250_000 })
      .waiverCents,
    0,
  );
  assert.equal(
    calculateGapBenefit({ ...loss, uncoveredDeductibleCents: 300_000 })
      .waiverCents,
    0,
  );
  const additionalDebt = calculateGapBenefit({
    ...loss,
    currentDebtCents: 250_000,
  });
  assert.equal(additionalDebt.borrowerBalanceCents, 50_000);
});

test("GAP worksheet rejects incomplete, negative, non-cent and out-of-range figures", () => {
  for (const field of Object.keys(loss)) {
    for (const invalid of [
      null,
      undefined,
      "",
      NaN,
      Infinity,
      -1,
      0.5,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      assert.throws(() => calculateGapBenefit({ ...loss, [field]: invalid }));
    }
  }
  assert.throws(() =>
    calculateGapBenefit({ ...loss, cleanTradeValueCents: 0 }),
  );
  assert.throws(() =>
    calculateGapBenefit({
      ...loss,
      cleanTradeValueCents: Number.MAX_SAFE_INTEGER,
    }),
  );
  assert.equal(
    calculateGapBenefit({ ...loss, insurancePaidCents: 0, currentDebtCents: 0 })
      .waiverCents,
    0,
  );
  assert.match(
    gapDescription,
    /up to 150% of the vehicle’s J.D. Power Clean Trade-In Value on the date of loss/,
  );
  assert.match(
    gapDescription,
    /unpaid auto insurance deductible remains your responsibility/,
  );
});
