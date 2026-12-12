import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RecapDocument } from "../components/DealRecap";
import { suggestedMoneyPlan } from "../lib/business";
import { demoWorkspace } from "../lib/demo";
import { documentContext, formValues, soldForms } from "../lib/documents";
import { defaultQuote, type Quote } from "../lib/model";
import { seedOperations } from "../lib/operations-demo";
import { fillPdfForm } from "../lib/pdf-output";
import { workToday } from "../lib/sales-work";

test("saved in-house rebate flows to Bill of Sale, printed recap and closing funds separately from cash down", async () => {
  const ws = seedOperations(demoWorkspace(new Date("2026-10-01T12:00:00Z")));
  const sale = ws.sales![0];
  const customer = sale.snapshot.customer;
  const o = ws.opportunities.find(op => op.id === sale.opportunity_id)!;
  const q: Quote = {
    ...ws.quotes[0], id: crypto.randomUUID(), org_id: ws.org.id,
    customer_id: customer.id, opportunity_id: o.id, vehicle_details: ws.inventory[0],
    values: {
      ...defaultQuote, mode: "finance", financingSource: "drive-max",
      purchaseDate: "2026-10-01", vehicleModelYear: 2010, daysToFirstPayment: 30,
      price: 12000, docFee: 399, titleFee: 114, tax: 300, taxMode: "manual",
      tradeAllowance: 2000, payoff: 1500, downPayment: 750,
      rebateAmount: 1000, rebateSource: "Test third party",
      apr: 15, months: 36,
    },
  };
  o.sale_snapshot = { customer, quote: q, insurance: null };
  sale.snapshot.quote = q;
  const form = soldForms.find(f => f.id === "bill-of-sale")!;
  const context = documentContext(ws, customer, o);
  const corrections = {
    $common: { "deal.rebates": "BAD" },
    "bill-of-sale": { rebates: "BAD", additional_cash_down: "BAD", other_credit: "3900.00", balance_due: "BAD" },
  };
  const pdf = await PDFDocument.load(await readFile(new URL("../assets/forms/" + form.file, import.meta.url)));
  await fillPdfForm(pdf, form, context, corrections);
  const boxes = pdf.getForm();
  for (const [key, amount] of Object.entries({
    net_sale_total: "10813.00", total_trade_payoff: "1500.00", rebates: "1000.00",
    additional_cash_down: "750.00", balance_due: "10563.00", amount_financed: "10563.00",
  })) assert.equal(boxes.getTextField(key).getText(), amount, key);
  assert.ok(!boxes.getTextField("other_credit").getText());
  assert.equal(suggestedMoneyPlan(sale, ws).expected_lender, 0);
  assert.equal(workToday(ws).some(item => item.key === "funding:" + o.id), false);
  assert.equal(suggestedMoneyPlan(sale, ws).expected_customer, 750);
  const recap = renderToStaticMarkup(createElement(RecapDocument, { ws, sale }));
  assert.match(recap, /Test third party/);
  assert.match(recap, /Buyer installment receivable \(principal\)/);
  assert.match(recap, /10,563.00/);
  assert.match(recap, /750.00/);

  q.values.financingSource = "external";
  const external = documentContext(ws, customer, o);
  assert.equal(formValues(form, external, corrections).rebates, "BAD");
  assert.equal(suggestedMoneyPlan(sale, ws).expected_lender, 11563);
});
