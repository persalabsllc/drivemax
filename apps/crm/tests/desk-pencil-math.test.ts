import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeskPaymentOptions } from "../components/DeskPaymentOptions";
import { PriceQuotePrint } from "../components/PriceQuotePrint";
import { demoWorkspace } from "../lib/demo";
import {
  deskingDraft,
  selectedDeskingValues,
  setDeskFinancingSource,
} from "../lib/desking";
import { calculateQuote } from "../lib/finance";
import { customerQuotePresentation } from "../lib/customer-quote";
import { defaultQuote, quoteSchema, type QuoteValues } from "../lib/model";
import { buildCustomerQuotePdf, customerQuoteLines } from "../lib/quote-export";

const privateTerms = {
  lender: "PRIVATE_BANK_SENTINEL",
  buyRate: 4.321,
  payoutPercent: 62.9,
  lenderFees: 811.18,
  reserveOverride: 694.16,
};
const proposal: QuoteValues = {
  ...defaultQuote,
  mode: "finance",
  price: 12635.25,
  docFee: 399,
  titleFee: 114,
  taxMode: "auto",
  otherTaxes: 9.25,
  tradeAllowance: 1500,
  payoff: 2750,
  acv: 4197.33,
  addOns: 350.25,
  serviceContract: 999.99,
  daysToFirstPayment: 45,
  customerPresentation: 2,
  products: [
    {
      id: "00000000-0000-4000-8000-000000000021",
      kind: "service_contract",
      provider: "Test provider",
      contract_number: "",
      notes: "PRIVATE_INTERNAL_NOTE",
      term_months: 36,
      mileage_limit: 36000,
      deductible: 100,
      price: 425.77,
      cost: 137.82,
    },
  ],
  financeOptions: [
    { months: 24, apr: 0 },
    { months: 36, apr: 7.125, lenderFinance: privateTerms },
    { months: 60, apr: 14.99 },
  ],
  downPayments: [750.45, 1250, 2250.25],
  selectedOption: 1,
  selectedDown: 1,
};
const noSecrets =
  /PRIVATE_(BANK_SENTINEL|INTERNAL_NOTE)|4\.321|62\.9%|\$811\.18|\$694\.16|\$4,197\.33|\$137\.82|lender fees|buy rate|product cost|finance reserve|internal markup/i;

test("all nine pencil payments preserve their own APR, term and cash down, with negative trade equity and odd first periods", () => {
  // Golden values computed independently with decimal arithmetic. The itemized
  // protection supersedes the legacy aggregate; note the negative $1,250 equity.
  const fixtures = [
    [
      30,
      [616.23, 595.42, 553.74, 457.51, 442.05, 411.11, 351.77, 339.88, 316.09],
    ],
    [
      45,
      [616.23, 595.42, 553.74, 458.85, 443.35, 412.31, 353.93, 341.98, 318.04],
    ],
    [
      60,
      [616.23, 595.42, 553.74, 460.19, 444.64, 413.52, 356.1, 344.07, 319.99],
    ],
  ] as const;
  const baseline = structuredClone(proposal);
  for (const [days, expected] of fixtures) {
    const draft = deskingDraft({ ...proposal, daysToFirstPayment: days });
    const html = renderToStaticMarkup(
      createElement(DeskPaymentOptions, {
        draft,
        total: 15540.06,
        readOnly: false,
        onChange: () => {},
      }),
    );
    for (const [index, payment] of expected.entries()) {
      const row = Math.floor(index / 3),
        column = index % 3;
      const selected = selectedDeskingValues({
        ...draft,
        selectedOption: row,
        selectedDown: column,
      });
      const q = calculateQuote(selected);
      assert.equal(q.total, 15540.06);
      assert.equal(q.tax, 356.54);
      assert.equal(q.payment, payment);
      assert.equal(selected.downPayment, proposal.downPayments![column]);
      assert.equal(selected.apr, proposal.financeOptions![row].apr);
      assert.equal(selected.months, proposal.financeOptions![row].months);
      assert.ok(
        html.includes("$" + payment.toFixed(2)),
        `Missing monthly option ${row + 1}/${column + 1} for ${days} days`,
      );
    }
    assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 1);
  }
  assert.deepEqual(proposal, baseline);
});

test("cash deposits and excess equity retain cents; finance estimates never pay a negative monthly installment", () => {
  const cash = selectedDeskingValues({
    ...deskingDraft(proposal),
    mode: "cash",
    downPayment: 16000.15,
  });
  assert.equal(cash.downPayment, 16000.15);
  assert.equal(cash.apr, 0);
  assert.equal(calculateQuote(cash).balance, -460.09);
  assert.equal(calculateQuote(cash).payment, 0);
  const equity = calculateQuote({
    ...cash,
    downPayment: 0,
    tradeAllowance: 20000,
    payoff: 0,
  });
  assert.equal(equity.tax, 0);
  assert.ok(equity.balance < 0);
  assert.equal(equity.payment, 0);
  const legacy = deskingDraft(
    { ...defaultQuote, price: 10000, tax: 250, serviceContract: 500 },
    true,
  );
  assert.equal(legacy.daysToFirstPayment, 30);
  assert.equal(legacy.taxMode, "manual");
  assert.equal(calculateQuote(legacy).total, 11263);
});

test("the printed and emailed customer quote only disclose retail values and never change the saved snapshot", async () => {
  const ws = demoWorkspace(),
    values = selectedDeskingValues(deskingDraft(proposal));
  const q = { ...ws.quotes[0], values };
  const frozen = structuredClone(q);
  const lines = customerQuoteLines(q, ws.customers[0]);
  const html = renderToStaticMarkup(
    createElement(PriceQuotePrint, {
      quote: q,
      customer: ws.customers[0],
      dealership: ws.org.name,
    }),
  );
  const [logo, regular, bold] = await Promise.all([
    readFile(
      new URL("../public/print-materials/drive-max-logo.png", import.meta.url),
    ),
    readFile(
      new URL(
        "../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf",
        import.meta.url,
      ),
    ),
    readFile(
      new URL(
        "../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf",
        import.meta.url,
      ),
    ),
  ]);
  const data = await buildCustomerQuotePdf(q, ws.customers[0], {
    logo,
    fonts: { regular, bold },
  });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const job = getDocument({ data, useSystemFonts: true });
  const doc = await job.promise;
  const pages = [];
  try {
    for (let page = 1; page <= doc.numPages; page++) {
      const content = await (await doc.getPage(page)).getTextContent();
      pages.push(
        content.items.map((item) => ("str" in item ? item.str : "")).join(" "),
      );
    }
  } finally {
    await job.destroy();
  }
  for (const output of [html, JSON.stringify(lines), pages.join(" ")]) {
    assert.doesNotMatch(output, noSecrets);
    for (const amount of ["$425.77", "$15,540.06", "$14,290.06", "$443.35"])
      assert.ok(output.includes(amount), `Missing retail figure ${amount}`);
    assert.match(output, /7\.125% APR/);
  }
  assert.deepEqual(q, frozen);
  const cashLines = customerQuoteLines(
    { ...q, values: { ...q.values, mode: "cash" } },
    ws.customers[0],
  );
  assert.doesNotMatch(
    JSON.stringify(cashLines),
    /months at |APR|\/ month|first payment/i,
  );
});

test("customer presentation shows proposed money separately from overpayment and preserves historical display choices", () => {
  const ws = demoWorkspace(),
    quote = ws.quotes[0],
    recipient = ws.customers[0];
  const cash = {
    ...quote,
    values: { ...proposal, mode: "cash" as const, downPayment: 16000.15 },
  };
  const original = structuredClone(cash);
  const display = customerQuotePresentation(cash, recipient);
  assert.equal(display.credit, 460.09);
  assert.equal(display.balance, 0);
  assert.equal(display.payment, null);
  assert.deepEqual(display.options, []);
  const html = renderToStaticMarkup(
    createElement(PriceQuotePrint, {
      quote: cash,
      customer: recipient,
      dealership: "Drive Max",
    }),
  );
  assert.match(html, /Proposed down/i);
  assert.doesNotMatch(
    html,
    /already paid|estimated monthly payment|[0-9]% APR/i,
  );
  assert.match(html, /460\.09/);
  const old = {
    ...quote,
    values: {
      ...selectedDeskingValues(deskingDraft(proposal)),
      customerPresentation: undefined,
      showProtectionProducts: false,
      showAPR: false,
    },
  };
  const historical = customerQuotePresentation(old, recipient);
  assert.equal(historical.apr, null);
  assert.deepEqual(historical.products, []);
  assert.equal(historical.total, 15540.06);
  assert.deepEqual(cash, original);
});

test("in-house proposals preserve the dated contract figures, rebate, and eligibility across desking and print", () => {
  const draft = deskingDraft({
    ...proposal,
    financingSource: "drive-max",
    purchaseDate: "2026-04-27",
    vehicleModelYear: 2019,
    rebateAmount: 200,
    rebateSource: "Manufacturer rebate",
    financeOptions: [
      { months: 24, apr: 32 },
      { months: 36, apr: 7.125, lenderFinance: privateTerms },
      { months: 60, apr: 15 },
    ],
  });
  const agreed = selectedDeskingValues(draft);
  const parsed = quoteSchema.parse(agreed);
  const quote = { ...demoWorkspace().quotes[0], values: parsed };
  const figures = calculateQuote(parsed);
  const contract = figures.installment?.schedule;
  assert(contract);
  assert.deepEqual(figures.installment?.errors, []);
  assert.equal(parsed.lenderFinance?.lender, "Drive Max Used Cars LLC");
  assert.equal(parsed.lenderFinance?.lenderFees, 0);
  const beforeRebate = calculateQuote({ ...parsed, rebateAmount: 0 });
  assert.equal(
    Math.round((beforeRebate.balance - figures.balance) * 100),
    20000,
  );
  assert.equal(contract.firstDueDate, "2026-06-11");
  const controls = renderToStaticMarkup(
    createElement(DeskPaymentOptions, {
      draft,
      total: figures.total,
      readOnly: false,
      vehicleModelYear: 2019,
      onChange: () => {},
    }),
  );
  assert.match(controls, /Drive Max in-house financing/);
  assert.match(controls, /First payment 2026-06-11/);
  assert.match(controls, /max="45"/);
  assert.match(controls, /Review terms/);
  const switched = selectedDeskingValues(
    setDeskFinancingSource(agreed, "external"),
  );
  assert.equal(switched.lenderFinance, undefined);
  assert.equal(switched.rebateAmount, undefined);
  assert.equal(calculateQuote(switched).installment, null);
  assert.equal(
    contract.totalSalePrice,
    Math.round((contract.totalPayments + agreed.downPayment + 200) * 100) / 100,
  );
  const presentation = customerQuotePresentation(quote, null);
  assert.equal(presentation.apr, contract.apr);
  assert.equal(presentation.payment, contract.regularPayment);
  assert.equal(presentation.firstDueDate, contract.firstDueDate);
  assert.equal(
    presentation.options[1].payments[1].amount,
    presentation.payment,
  );
  assert.equal(presentation.options[0].payments[0].available, false);
  assert(
    presentation.priceRows.some(
      (r) => r.amount === -200 && r.label.includes("Manufacturer rebate"),
    ),
  );
  assert(!quoteSchema.safeParse({ ...agreed, rebateSource: "" }).success);
  assert(
    !quoteSchema.safeParse({ ...agreed, purchaseDate: undefined }).success,
  );
  assert(!quoteSchema.safeParse({ ...agreed, daysToFirstPayment: 46 }).success);
  assert(
    !quoteSchema.safeParse({ ...agreed, vehicleModelYear: undefined }).success,
  );
  assert(!quoteSchema.safeParse({ ...agreed, downPayment: 0 }).success);
  assert(
    !quoteSchema.safeParse(
      selectedDeskingValues({ ...draft, selectedOption: 0 }),
    ).success,
  );
  const external = selectedDeskingValues(
    deskingDraft({ ...proposal, daysToFirstPayment: 365 }),
  );
  assert(quoteSchema.safeParse(external).success);
  assert.equal(calculateQuote(external).installment, null);
});
