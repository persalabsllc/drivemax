import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  canAgree,
  jacketQuote,
  reviewedTax,
  taxBasis,
} from "../lib/deal-jacket";
import { documentContext } from "../lib/documents";
import { PriceQuotePrint } from "../components/PriceQuotePrint";
import { customerQuoteLines } from "../lib/quote-export";
import { defaultQuote, type Quote } from "../lib/model";
import { demoWorkspace } from "../lib/demo";
import { deliveryChecks } from "../lib/sales-work";
import { suggestedMoneyPlan } from "../lib/business";

test("jacket uses the agreed version for the vehicle, sale paperwork and funding, including past purchases", () => {
  const ws = demoWorkspace();
  const o = ws.opportunities[0],
    c = ws.customers.find((c) => c.id === o.customer_id)!;
  const vehicle = {
    ...ws.inventory[0],
    vin: "1GNSKDKD7MR100251",
    price: 12000,
  };
  o.vehicle_details = vehicle;
  o.inventory_id = vehicle.id;
  o.trade = null;
  const q: Quote = {
    id: crypto.randomUUID(),
    customer_id: c.id,
    opportunity_id: o.id,
    org_id: c.org_id,
    vehicle: o.vehicle_interest,
    inventory_id: vehicle.id,
    vehicle_details: vehicle,
    created_at: "2026-12-10T12:01:00Z",
    values: {
      ...defaultQuote,
      taxMode: "auto",
      price: 12000,
      downPayment: 500,
      mode: "finance",
    },
  };
  const second = {
    ...q,
    id: crypto.randomUUID(),
    created_at: "2026-12-10T12:03:00Z",
    values: { ...q.values, price: 15000 },
  };
  ws.quotes = [
    { ...q, id: crypto.randomUUID(), inventory_id: crypto.randomUUID() },
  ];
  assert.equal(
    deliveryChecks(ws, o).find((r) => r.key === "quote")?.ready,
    false,
  );
  ws.quotes.push(q, second);
  assert(canAgree(o, q));
  o.agreed_quote_id = q.id;
  assert.equal(jacketQuote(o, ws.quotes)?.id, q.id);
  assert.equal(documentContext(ws, c, o)["deal.price"], "12000.00");
  o.status = "sold";
  o.sale_snapshot = { customer: c, quote: q, insurance: null };
  assert.equal(jacketQuote(o, [second])?.id, q.id);
  const expected = suggestedMoneyPlan(
    { snapshot: { quote: q }, opportunity_id: o.id } as Parameters<
      typeof suggestedMoneyPlan
    >[0],
    ws,
  );
  assert.equal(expected.expected_customer, 500);
  assert.equal(expected.expected_lender, 12384.97);
  o.sale_snapshot.quote = null;
  assert.equal(documentContext(ws, c, o)["deal.price"], undefined);
});

test("legacy overrides need specific confirmation after a change to the tax basis; new customer-facing documents retain the coverage amount and APR", () => {
  const old = {
    ...defaultQuote,
    price: 15000,
    tax: 0,
    taxMode: "manual" as const,
    taxReason: "Previously saved estimate",
  };
  assert(!reviewedTax(old));
  const current = {
    ...old,
    taxReason: "Verified documented exemption",
    reviewedTaxBasis: taxBasis(old),
  };
  assert(reviewedTax(current));
  assert(!reviewedTax({ ...current, tradeAllowance: 2000 }));
  const ws = demoWorkspace(),
    c = ws.customers[0];
  const q = {
    ...ws.quotes[0],
    values: {
      ...defaultQuote,
      customerPresentation: 2 as const,
      mode: "finance" as const,
      price: 10000,
      showAPR: false,
      showProtectionProducts: false,
      serviceContract: 499,
    },
  };
  assert(
    customerQuoteLines(q, c).some(
      ([label, value]) =>
        label === "Optional coverage total" && value === "$499.00",
    ),
  );
  assert(
    customerQuoteLines(q, c).some(
      ([label, value]) => label === "Financing" && value.includes("25% APR"),
    ),
  );
  const html = renderToStaticMarkup(
    createElement(PriceQuotePrint, {
      quote: q,
      customer: c,
      dealership: "Demo",
    }),
  );
  assert(html.includes("$499.00"));
  assert(html.includes("25% APR"));
  const legacy = {
    ...q,
    values: { ...q.values, customerPresentation: undefined },
  };
  assert(
    !customerQuoteLines(legacy, c).some(
      ([key]) => key === "Optional coverage total",
    ),
  );
});
