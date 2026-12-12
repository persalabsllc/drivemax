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
import { gapCost, gapDescription, gapProgram, newGapProduct } from "../lib/gap";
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
