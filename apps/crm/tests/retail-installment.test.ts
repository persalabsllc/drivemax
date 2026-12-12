import { test } from "node:test";
import assert from "node:assert/strict";
import { demoWorkspace } from "../lib/demo";
import { fiOptionValues, newFIMenu } from "../lib/fi-menu";
import { defaultQuote, type Quote } from "../lib/model";
import { blankInsurance, blankPerson } from "../lib/people";
import {
  buildRetailInstallmentContract as build,
  defaultRetailInstallmentDetails,
} from "../lib/retail-installment";

function fixture() {
  const ws = demoWorkspace(new Date("2026-05-01T16:00:00Z"));
  const opportunity = ws.opportunities[0];
  const customer = ws.customers.find((c) => c.id === opportunity.customer_id)!;
  customer.person = {
    ...blankPerson,
    first_name: "Test",
    last_name: "Buyer",
    address1: "20 Test Street",
    city: "New Bern",
    state: "NC",
    zip: "28562",
  };
  customer.insurance = {
    ...blankInsurance,
    company: "Sample Insurance",
    policy_number: "TEST-ONLY",
    effective_from: "2026-01-01",
    effective_to: "2027-01-01",
    comprehensive_deductible: 500,
    collision_deductible: 1000,
  };
  const vehicle = { ...ws.inventory[0], year: 2016 };
  const trade = {
    vin: "1GNSKDKD7MR100251",
    make: "Test",
    model: "Trade",
    trim: "",
    year: 2011,
    mileage: 90000,
    description: "Test Trade",
    allowance: 1000,
    payoff: 2000,
    acv: 900,
  };
  opportunity.inventory_id = vehicle.id;
  opportunity.vehicle_details = vehicle;
  opportunity.trade = trade;
  opportunity.trade_vehicle = "2011 Test Trade";
  const quote: Quote = {
    id: crypto.randomUUID(),
    created_at: "2026-05-01T16:00:00Z",
    org_id: customer.org_id,
    customer_id: customer.id,
    opportunity_id: opportunity.id,
    vehicle: opportunity.vehicle_interest,
    vehicle_details: vehicle,
    inventory_id: vehicle.id,
    trade_snapshot: trade,
    trade_input: trade,
    values: {
      ...defaultQuote,
      price: 5000,
      taxMode: "auto",
      apr: 9,
      downPayment: 500,
      months: 24,
      tradeAllowance: 1000,
      payoff: 2000,
      daysToFirstPayment: 40,
      vehicleModelYear: 2016,
      mode: "finance",
      financingSource: "drive-max",
      purchaseDate: "2026-05-01",
      addOns: 100,
      otherTaxes: 10,
    },
  };
  opportunity.agreed_quote_id = quote.id;
  const details = {
    ...defaultRetailInstallmentDetails(opportunity, customer),
    vehicleBodyStyle: "Sedan",
    tradeBodyStyle: "Sedan",
    tradeLienholder: "Trade bank",
    sellerRepresentative: "Authorized Person",
    representativeTitle: "Manager",
    termsConfirmed: true,
    lossPayeeConfirmed: true,
    liabilityLimits: "100/300/100",
    titleFee: 60,
    registrationFee: 39,
    lienFee: 15,
    accessoryItems: [{ label: "Mats", payee: "Drive Max", amount: 100 }],
    otherItems: [{ label: "Local registration", payee: "DMV", amount: 10 }],
  };
  return { customer, opportunity, quote, details };
}
test("agreed contract reconciles fees, negative equity, a separately elected product and disclosure totals", () => {
  const input = fixture();
  const products = [
    {
      id: crypto.randomUUID(),
      kind: "gap" as const,
      name: "Optional GAP",
      provider: "Test provider",
      term_months: 24,
      mileage_limit: 0,
      contract_number: "PRIVATE",
      deductible: 0,
      cost: 123,
      price: 500,
      notes: "INTERNAL NOTES",
    },
  ];
  input.quote.values = fiOptionValues(
    input.quote.values,
    newFIMenu(products),
    0,
  );
  const signed = build({
    ...input,
    details: { ...input.details, productsConfirmed: true },
  });
  assert.equal(signed.cashDown, 500);
  assert.equal(signed.disclosedDown, 500);
  assert.equal(signed.productTotal, 500);
  assert.equal(signed.products.length, 1);
  assert.equal(
    signed.charges.reduce((n, r) => n + Math.round(r.amount * 100), 0),
    Math.round(signed.amountFinanced * 100),
  );
  assert.equal(signed.amountFinanced, 6757.97);
  assert.equal(
    signed.totalSalePrice,
    Number((signed.totalPayments + 500).toFixed(2)),
  );
  assert.equal(signed.firstDueDate, "2026-06-10");
  assert.doesNotMatch(JSON.stringify(signed), /INTERNAL NOTES|PRIVATE/);
  input.quote.values.products = [];
  assert.throws(() => build(input), /F&I election/);
});
test("supports a positive trade, a zero DMV fee without split and no optional products", () => {
  const input = fixture();
  input.quote.values.payoff = 300;
  input.quote.trade_snapshot!.payoff = 300;
  input.quote.values.titleFee = 0;
  const contract = build({
    ...input,
    details: {
      ...input.details,
      titleFee: null,
      registrationFee: null,
      lienFee: null,
    },
  });
  assert.equal(contract.disclosedDown, 1200);
  assert.deepEqual(contract.products, []);
});
test("counts a named buyer-assigned rebate once and keeps it separate from cash down", () => {
  const input = fixture();
  const before = build(input);
  input.quote.values.rebateAmount = 125;
  input.quote.values.rebateSource = "Sample third-party program";
  const after = build(input);
  assert.equal(
    after.charges.find((r) => r.label.includes("Sample third-party program"))
      ?.amount,
    -125,
  );
  assert.equal(after.cashDown, before.cashDown);
  assert.equal(after.disclosedDown, before.disclosedDown + 125);
  assert.equal(after.amountFinanced, before.amountFinanced - 125);
  assert.equal(
    Math.round(after.totalSalePrice * 100),
    Math.round(after.totalPayments * 100) +
      Math.round(after.disclosedDown * 100),
  );
  input.quote.values.rebateSource = " ";
  assert.throws(() => build(input), /source of the buyer-assigned rebate/);
});
test("blocks invalid designation, disconnected quote, stale scope, fee items, insurance and unagreed credits", () => {
  const invalid = [
    (a: ReturnType<typeof fixture>) => {
      a.quote.values.financingSource = "external";
    },
    (a: ReturnType<typeof fixture>) => {
      a.opportunity.agreed_quote_id = crypto.randomUUID();
    },
    (a: ReturnType<typeof fixture>) => {
      a.quote.values.vehicleModelYear = 2020;
    },
    (a: ReturnType<typeof fixture>) => {
      a.details.titleFee = 59;
    },
    (a: ReturnType<typeof fixture>) => {
      a.details.accessoryItems = [];
    },
    (a: ReturnType<typeof fixture>) => {
      a.customer.insurance!.collision_deductible = 1500;
    },
    (a: ReturnType<typeof fixture>) => {
      a.customer.insurance!.effective_to = "2026-05-01";
    },
    (a: ReturnType<typeof fixture>) => {
      a.details.rebateAmount = 100;
    },
    (a: ReturnType<typeof fixture>) => {
      a.details.garagingAddress = "PO Box 1, Test NC 28562";
    },
    (a: ReturnType<typeof fixture>) => {
      a.quote.values.serviceContract = 1499;
    },
  ];
  for (const change of invalid) {
    const input = fixture();
    change(input);
    assert.throws(() => build(input));
  }
});
test("a sold deal always uses its frozen price, customer and insurance, and rejects a mismatching purchase date", () => {
  const input = fixture();
  input.opportunity.sale_snapshot = structuredClone({
    customer: input.customer,
    quote: input.quote,
    insurance: input.customer.insurance!,
  });
  input.opportunity.status = "sold";
  input.opportunity.sold_on = "2026-05-01";
  input.customer.insurance = null;
  input.customer.person!.address1 = "SUBSEQUENT EDIT";
  input.quote.values.price = 12000;
  assert.equal(build({ ...input, quote: null }).charges[0].amount, 5000);
  assert.doesNotMatch(build(input).buyer.address, /SUBSEQUENT EDIT/);
  input.opportunity.sold_on = "2026-05-03";
  assert.throws(() => build(input), /closing date/);
});

test("directly itemized agreed products can be confirmed without a menu; an unexplained lump sum cannot", () => {
  const input = fixture();
  input.quote.values.products = [
    {
      id: crypto.randomUUID(),
      kind: "maintenance",
      name: "Scheduled maintenance",
      provider: "Sample provider",
      term_months: 24,
      mileage_limit: 30000,
      deductible: 0,
      price: 225,
      cost: 30,
      notes: "",
      contract_number: "",
    },
  ];
  input.quote.values.serviceContract = 225;
  assert.throws(() => build(input), /Confirm the selected products/);
  input.details.productsConfirmed = true;
  assert.equal(build(input).productTotal, 225);
  input.quote.values.products = [];
  assert.throws(() => build(input), /Itemize the optional product total/);
});
