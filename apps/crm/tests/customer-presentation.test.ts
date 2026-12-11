import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PDFDocument } from "pdf-lib";
import { demoWorkspace } from "../lib/demo";
import { defaultQuote } from "../lib/model";
import { customerQuotePresentation } from "../lib/customer-quote";
import { buildCustomerQuotePdf } from "../lib/quote-export";
import { CustomerQuoteSheet } from "../components/CustomerQuoteSheet";
import { PriceQuotePrint } from "../components/PriceQuotePrint";
import { quoteMessage } from "../lib/operations";

test("presentation and print share snapshot-only customer fields, including cash credit and proposed down", () => {
  const ws = demoWorkspace(),
    customer = { ...ws.customers[0], trade_vehicle: "TODAY'S DIFFERENT TRADE" };
  const quote = {
    ...ws.quotes[0],
    snapshot_version: 0,
    trade_snapshot: null,
    values: {
      ...defaultQuote,
      mode: "cash" as const,
      price: 2000,
      docFee: 0,
      tax: 0,
      taxMode: "manual" as const,
      titleFee: 0,
      tradeAllowance: 2500,
      payoff: 100,
      downPayment: 50,
      recon: 45729.81,
      acv: 91456.42,
      lenderFinance: {
        lender: "PRIVATE LENDER",
        buyRate: 7.12,
        payoutPercent: 70,
        reserveOverride: 5521,
        lenderFees: 120,
      },
    },
  };
  const props = { customer, quote, dealership: "Drive Max Used Cars" };
  const display = renderToStaticMarkup(
    createElement(CustomerQuoteSheet, props),
  );
  const paper = renderToStaticMarkup(createElement(PriceQuotePrint, props));
  assert(paper.includes(display.slice(display.indexOf("<article"))));
  assert.match(display, /Estimated excess credit/);
  assert.match(display, /\$450\.00/);
  assert.match(display, /-\$400\.00/);
  assert.match(display, /Remaining cash balance/);
  assert.match(display, /\$0\.00/);
  assert.match(display, /Proposed down/);
  assert.doesNotMatch(
    display,
    /TODAY'S DIFFERENT TRADE|45,729\.81|91,456\.42|PRIVATE LENDER|7\.12|commission|reconditioning|gross|already paid|APR|monthly payment/i,
  );
  assert.match(
    quoteMessage(quote, customer),
    /Estimated excess credit: \$450.00/,
  );
});
test("a finance pencil distinguishes an excess-down alternative from a zero-interest monthly promise", async () => {
  const ws = demoWorkspace(),
    c = ws.customers[0],
    q = {
      ...ws.quotes[0],
      values: {
        ...defaultQuote,
        price: 1100,
        docFee: 0,
        titleFee: 0,
        tax: 0,
        taxMode: "manual" as const,
        tradeAllowance: 0,
        payoff: 0,
        downPayment: 100,
        downPayments: [100, 1100, 1400],
        months: 36,
        apr: 0,
        financeOptions: [
          { months: 24, apr: 0 },
          { months: 36, apr: 0 },
          { months: 48, apr: 0 },
        ],
        selectedOption: 1,
        selectedDown: 0,
      },
    };
  const p = customerQuotePresentation(q, c);
  assert.equal(p.options[1].payments[0].selected, true);
  assert.equal(p.options[1].payments[1].credit, 0);
  assert.equal(p.options[1].payments[2].credit, 300);
  const html = renderToStaticMarkup(
    createElement(PriceQuotePrint, {
      customer: c,
      quote: q,
      dealership: "Drive Max",
    }),
  );
  assert.match(html, /down payment exceeds the total/);
  const pdf = await PDFDocument.load(await buildCustomerQuotePdf(q, c));
  assert.deepEqual(pdf.getPages()[0].getSize(), { width: 612, height: 792 });
  assert.equal(pdf.getPageCount(), 1);
});
