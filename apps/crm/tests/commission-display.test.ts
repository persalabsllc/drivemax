import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RecapDocument } from "../components/DealRecap";
import { commissionTerms } from "../components/commission-terms";
import { demoWorkspace } from "../lib/demo";
import { demoCommand, defaultQuote } from "../lib/model";
import { vehicleName } from "../lib/vehicles";

test("the recap of a first sale uses the assigned user's recorded terms and retains them after the plan changes", () => {
  let ws = demoWorkspace();
  const rep = ws.staff.find((person) => person.role === "sales")!;
  const vehicle = ws.inventory[0];
  const o = ws.opportunities[0];
  ws = demoCommand(ws, {
    type: "save_staff_commission_plan",
    id: rep.id,
    revision: rep.commission_plan_revision ?? 0,
    plan: {
      sales: { mode: "percent", value: 20 },
      fi: { mode: "flat", value: 85 },
    },
  });
  ws = demoCommand(ws, {
    type: "update_opportunity",
    id: o.id,
    opportunity: {
      ...o,
      status: "working",
      assigned_to: rep.id,
      inventory_id: vehicle.id,
      vehicle_interest: vehicleName(vehicle),
    },
  });
  ws = demoCommand(ws, {
    type: "save_quote",
    customer_id: o.customer_id,
    opportunity_id: o.id,
    vehicle: vehicleName(vehicle),
    values: {
      ...defaultQuote,
      mode: "cash",
      price: 10000,
      taxMode: "auto",
      docFee: 595,
    },
  });
  const proposal = ws.quotes.find((q) => q.opportunity_id === o.id)!;
  ws = demoCommand(ws, {
    type: "accept_deal_quote",
    id: o.id,
    quote_id: proposal.id,
    expected_agreed_quote_id: null,
  });
  ws = demoCommand(ws, {
    type: "close_opportunity",
    id: o.id,
    outcome: "sold",
    accepted_quote_id: proposal.id,
    expected_agreed_quote_id: proposal.id,
  });
  const sale = ws.sales!.find((s) => s.opportunity_id === o.id)!;
  const rows = ws.commissions!.filter((c) => c.sale_id === sale.id);
  assert.equal(rows.length, 2);
  assert(rows.every((c) => c.staff_id === rep.id));
  assert.equal(rows.find((c) => c.category === "sales")?.amount, 1310);
  assert.equal(rows.find((c) => c.category === "fi")?.amount, 85);
  ws = demoCommand(ws, {
    type: "save_staff_commission_plan",
    id: rep.id,
    revision: ws.staff.find((s) => s.id === rep.id)!.commission_plan_revision!,
    plan: { sales: { mode: "flat", value: 123 }, fi: null },
  });
  const output = renderToStaticMarkup(
    createElement(RecapDocument, { sale, ws }),
  );
  assert.match(output, /20% of front gross less doc fee and pack · staff plan/);
  assert.match(output, /\$85\.00 per sale · staff plan/);
  assert.match(output, /\$1,310\.00/);
  assert.doesNotMatch(output, /\$123\.00 per sale/);
});

test("commission sheets label historical defaults and manual amounts without substituting today's plan", () => {
  assert.equal(
    commissionTerms({ category: "sales", calculation: "default" }),
    "25% of front gross less doc fee and pack · original default",
  );
  assert.equal(
    commissionTerms({
      category: "fi",
      calculation: "default",
      plan_snapshot: null,
    }),
    "5% of F&I gross · original default",
  );
  assert.equal(
    commissionTerms({
      category: "sales",
      calculation: "manual",
    }),
    "Manual amount",
  );
  assert.equal(commissionTerms({ category: "bonus" }), "Manual amount");
  assert.equal(
    commissionTerms({
      category: "fi",
      calculation: "default",
      plan_snapshot: { mode: "flat", source: "staff", value: 0 },
    }),
    "$0.00 per sale · staff plan",
  );
});
