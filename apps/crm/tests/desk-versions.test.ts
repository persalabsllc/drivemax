import { deskDraftMatch } from "../lib/desk-draft-context";
import assert from "node:assert/strict";
import test from "node:test";
import { jacketQuote } from "../lib/deal-jacket";
import {
  changedDeskFigures,
  proposalLabel,
  workingDeskProposal,
} from "../lib/desk-versions";
import { demoWorkspace } from "../lib/demo";
import { defaultQuote, type Quote } from "../lib/model";

test("a new F&I pencil stays visible while the explicitly agreed proposal keeps controlling the paperwork", () => {
  const ws = demoWorkspace();
  const o = {
    ...ws.opportunities[0],
    trade: null,
    inventory_id: ws.inventory[0].id,
    vehicle_details: ws.inventory[0],
  };
  const agreed: Quote = {
    org_id: o.org_id,
    customer_id: o.customer_id,
    opportunity_id: o.id,
    id: crypto.randomUUID(),
    inventory_id: o.inventory_id,
    vehicle: o.vehicle_interest,
    vehicle_details: o.vehicle_details,
    values: {
      ...defaultQuote,
      mode: "finance",
      price: 18000,
      serviceContract: 0,
      taxMode: "auto",
    },
    created_at: "2026-12-02T10:00:00Z",
  };
  o.agreed_quote_id = agreed.id;
  const newer: Quote = {
    ...agreed,
    id: crypto.randomUUID(),
    created_at: "2026-12-02T10:05:00Z",
    values: { ...agreed.values, serviceContract: 1200 },
  };
  const otherUnit: Quote = {
    ...newer,
    id: crypto.randomUUID(),
    inventory_id: crypto.randomUUID(),
  };
  const otherManager: Quote = {
    ...newer,
    id: crypto.randomUUID(),
    values: { ...newer.values, price: 21000 },
  };
  const history = [otherUnit, otherManager, newer, agreed];
  assert.equal(workingDeskProposal(o, history)?.id, otherManager.id);
  assert.equal(workingDeskProposal(o, history, newer.id)?.id, newer.id);
  assert.equal(
    workingDeskProposal(o, history, otherUnit.id)?.id,
    otherManager.id,
  );
  assert.equal(jacketQuote(o, history)?.id, agreed.id);
  assert.equal(proposalLabel(history, newer.id), "Proposal 2");
  const changes = changedDeskFigures(agreed.values, newer.values);
  assert.ok(
    changes.some(
      (row) =>
        row.label === "Optional products" &&
        row.from === "$0.00" &&
        row.to === "$1,200.00",
    ),
  );
  assert.ok(changes.some((row) => row.label === "Monthly payment"));
  const sold = {
    ...o,
    status: "sold" as const,
    sale_snapshot: {
      customer: ws.customers[0],
      quote: agreed,
      insurance: null,
    },
  };
  assert.equal(workingDeskProposal(sold, history, newer.id)?.id, agreed.id);
  assert.equal(
    workingDeskProposal(
      { ...sold, sale_snapshot: { ...sold.sale_snapshot, quote: null } },
      history,
      newer.id,
    ),
    undefined,
  );
});

test("private drafts from the previous release stay available only for the same vehicle and trade", () => {
  const old = JSON.stringify([
    "stock1",
    "VIN1",
    "Accord",
    { payoff: 3000 },
    "p1",
  ]);
  assert.equal(deskDraftMatch(old, old), "current");
  assert.equal(
    deskDraftMatch(
      old,
      JSON.stringify(["stock1", "VIN1", "Accord", { payoff: 3000 }, "p2"]),
    ),
    "earlier",
  );
  assert.equal(
    deskDraftMatch(
      old,
      JSON.stringify(["stock2", "VIN2", "Civic", { payoff: 3000 }, "p2"]),
    ),
    null,
  );
  assert.equal(
    deskDraftMatch(
      old,
      JSON.stringify(["stock1", "VIN1", "Accord", { payoff: 0 }, "p2"]),
    ),
    null,
  );
  assert.equal(
    deskDraftMatch(
      JSON.stringify([null, null, "Accord", null, "p1"]),
      JSON.stringify([null, null, "Civic", null, "p2"]),
    ),
    null,
  );
  assert.equal(deskDraftMatch("quick", "quick"), "current");
});
