import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeskSigningDocuments } from "../components/DeskSigningDocuments";
import { demoWorkspace } from "../lib/demo";
import { fiOptionValues, newFIMenu } from "../lib/fi-menu";
import { newGapProduct } from "../lib/gap";
import { defaultQuote, type Quote, type Workspace } from "../lib/model";
import { productSchema } from "../lib/operations";
import type { ProtectionContract } from "../lib/protection";

function sample() {
  const ws = demoWorkspace(new Date("2026-12-10T12:00:00Z"));
  const o = ws.opportunities[0];
  const coverage = productSchema.parse({
    id: crypto.randomUUID(),
    kind: "key_replacement",
    protection_plan: "key_replacement",
    price: 450,
    cost: 22,
    provider: "Drive Max",
    contract_number: "",
    notes: "Staff only",
    term_months: 36,
    mileage_limit: 0,
    unlimited_miles: true,
    deductible: 0,
  });
  const menu = newFIMenu([coverage]);
  menu.packages[0].name = "Recorded coverage";
  const agreed: Quote = {
    ...ws.quotes[0],
    values: fiOptionValues(defaultQuote, menu, 0),
  };
  o.agreed_quote_id = agreed.id;
  const newer = {
    ...agreed,
    id: crypto.randomUUID(),
    created_at: "2026-12-11T12:00:00Z",
    values: fiOptionValues(defaultQuote, menu, "declined"),
  };
  ws.quotes = [newer, agreed];
  return { ws, o, agreed, coverage };
}
function show(ws: Workspace) {
  const opportunity = ws.opportunities[0];
  return renderToStaticMarkup(
    createElement(DeskSigningDocuments, {
      ws,
      opportunity,
      customer: ws.customers[0],
      demo: true,
      busy: false,
      run: async () => ({ ok: true }),
      onClose: () => {},
    }),
  );
}

test("signing uses the agreed selection and applicable trade pack even when a newer pencil exists", () => {
  const { ws, o } = sample();
  const html = show(ws);
  assert.match(html, /Recorded coverage/);
  assert.match(html, /Preview \/ print selection sheet/);
  assert.match(html, /Contract 1 selected product/);
  assert.match(html, /Prepare Sold Pack with trade/);
  assert.doesNotMatch(html, /All optional products declined|Staff only/);
  o.trade_vehicle = "";
  assert.match(show(ws), /Prepare Sold Pack without trade/);
  o.agreed_quote_id = ws.quotes[0].id;
  assert.match(show(ws), /All optional products declined/);
  assert.match(show(ws), /No optional product contracts are needed/);
  assert.doesNotMatch(show(ws), /Contract 1 selected product/);
  o.agreed_quote_id = null;
  assert.match(show(ws), /Select an agreed proposal/);
  assert.doesNotMatch(
    show(ws),
    /Prepare Sold Pack|Preview \/ print selection sheet/,
  );
});

test("closed signing files use the closing snapshot and only contracts linked to this deal", () => {
  const { ws, o, agreed } = sample();
  o.status = "sold";
  o.sale_snapshot = {
    customer: { ...ws.customers[0], name: "Original Buyer" },
    insurance: null,
    quote: agreed,
  };
  o.agreed_quote_id = ws.quotes[0].id;
  const contract = {
    id: crypto.randomUUID(),
    customer_id: o.customer_id,
    opportunity_id: o.id,
    contract_number: "DM-ORIGINAL",
    plan: "key_replacement",
    status: "canceled",
  } as ProtectionContract;
  ws.protection_contracts = [
    contract,
    {
      ...contract,
      id: crypto.randomUUID(),
      opportunity_id: ws.opportunities[1].id,
      contract_number: "UNRELATED",
    },
  ];
  const html = show(ws);
  assert.match(html, /Original Buyer/);
  assert.match(html, /Recorded coverage/);
  assert.match(html, /Closing snapshot/);
  assert.match(html, /DM-ORIGINAL · Canceled/);
  assert.match(html, /Open Sold Pack archive/);
  assert.doesNotMatch(
    html,
    /UNRELATED|Contract 1 selected product|All optional products declined/,
  );
  o.sale_snapshot.quote = null;
  o.sale_snapshot.paper_exception = "Signed original paper jacket.";
  assert.match(show(ws), /Signed original paper jacket/);
  assert.match(show(ws), /Open Sold Pack archive/);
  assert.doesNotMatch(show(ws), /Preview \/ print selection sheet/);
});

test("outside products route to the provider and a mismatched vehicle cannot open final paperwork", () => {
  const { ws, o, agreed, coverage } = sample();
  const outside = productSchema.parse({
    ...coverage,
    kind: "gap",
    protection_plan: undefined,
    name: "Provider GAP",
  });
  agreed.values = fiOptionValues(defaultQuote, newFIMenu([outside]), 0);
  assert.match(show(ws), /Use the provider’s contract for Provider GAP/);
  assert.doesNotMatch(show(ws), /Contract 1 selected product/);
  o.inventory_id = crypto.randomUUID();
  assert.match(show(ws), /Select an agreed proposal/);
  assert.doesNotMatch(show(ws), /Prepare Sold Pack|print selection sheet/);
  ws.member.role = "sales";
  assert.equal(show(ws), "");
});

test("the agreed GAP election routes to the sold pack from both desking entry points", () => {
  const { ws, agreed } = sample();
  const gap = newGapProduct(crypto.randomUUID(), 48, 799);
  const base = { ...agreed.values, mode: "finance" as const, financingSource: "drive-max" as const, months: 48 };
  agreed.values = fiOptionValues(base, newFIMenu([gap]), 0);
  assert.match(show(ws), /separate GAP election and waiver/);
  agreed.values = { ...agreed.values, fiMenu: undefined };
  assert.match(show(ws), /separate GAP election and waiver/);
  agreed.values = fiOptionValues(base, newFIMenu([gap]), "declined");
  assert.doesNotMatch(show(ws), /separate GAP election and waiver/);
});

test("installment printing appears separately for the agreed in-house deal and its closing snapshot", () => {
  const { ws, o, agreed } = sample();
  agreed.values = {
    ...agreed.values,
    mode: "finance",
    lenderFinance: {
      lender: "Drive Max Used Cars LLC",
      buyRate: null,
      reserveOverride: null,
      payoutPercent: 0,
      lenderFees: 0,
    },
  };
  const label = /Drive Max retail installment contract/;
  assert.doesNotMatch(show(ws), label);
  agreed.values.financingSource = "drive-max";
  assert.match(show(ws), label);
  assert.match(show(ws), /Prepare Sold Pack/);
  agreed.values.mode = "cash";
  assert.doesNotMatch(show(ws), label);
  agreed.values.mode = "finance";
  o.agreed_quote_id = null;
  assert.doesNotMatch(show(ws), label);
  o.status = "sold";
  o.sale_snapshot = {
    customer: ws.customers[0],
    quote: agreed,
    insurance: null,
  };
  assert.match(show(ws), label);
  o.status = "lost";
  assert.doesNotMatch(show(ws), label);
});
