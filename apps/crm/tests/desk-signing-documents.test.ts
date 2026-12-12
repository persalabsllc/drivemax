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
import { Desking } from "../components/Desking";
import { FIMenu } from "../components/FIMenu";
import { blankPerson } from "../lib/people";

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
  assert.match(html, /Prepare 1 product document/);
  assert.match(html, /Prepare Sold Pack with trade/);
  assert.doesNotMatch(html, /All optional products declined|Staff only/);
  o.trade_vehicle = "";
  assert.match(show(ws), /Prepare Sold Pack without trade/);
  o.agreed_quote_id = ws.quotes[0].id;
  assert.match(show(ws), /All optional products declined/);
  assert.match(show(ws), /No optional product contracts are needed/);
  assert.doesNotMatch(show(ws), /Prepare 1 product document/);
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
    org_id: o.org_id,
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
    /UNRELATED|Prepare 1 product document|All optional products declined/,
  );
  o.sale_snapshot.quote = null;
  o.sale_snapshot.paper_exception = "Signed original paper jacket.";
  assert.match(show(ws), /Signed original paper jacket/);
  assert.match(show(ws), /Open Sold Pack archive/);
  assert.doesNotMatch(show(ws), /Preview \/ print selection sheet/);
});

test("an open deal without an agreed proposal can reprint its own issued contract under Product contracts", () => {
  const { ws, o } = sample();
  o.agreed_quote_id = null;
  const contract = {
    id: crypto.randomUUID(),
    org_id: o.org_id,
    customer_id: o.customer_id,
    opportunity_id: o.id,
    contract_number: "DM-PRIOR",
    plan: "deluxe",
    status: "active",
  } as ProtectionContract;
  ws.protection_contracts = [
    contract,
    {
      ...contract,
      id: crypto.randomUUID(),
      opportunity_id: crypto.randomUUID(),
      contract_number: "DM-OTHER",
    },
  ];
  const html = show(ws);
  assert.match(html, /Select an agreed proposal/);
  assert.match(
    html,
    /<h3>Product contracts<\/h3>[\s\S]*Reprint Deluxe · DM-PRIOR/,
  );
  assert.doesNotMatch(
    html,
    /DM-OTHER|Prepare Sold Pack|Prepare 1 product document|Print GAP waiver/,
  );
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
  assert.doesNotMatch(show(ws), /Prepare 1 product document/);
  o.inventory_id = crypto.randomUUID();
  assert.match(show(ws), /Select an agreed proposal/);
  assert.doesNotMatch(show(ws), /Prepare Sold Pack|print selection sheet/);
  ws.member.role = "sales";
  assert.equal(show(ws), "");
});

function mixedSample() {
  const { ws, o, agreed, coverage } = sample();
  const car = ws.inventory[0];
  const customer = ws.customers[0];
  customer.person = {
    ...blankPerson,
    first_name: "Test",
    last_name: "Buyer",
    address1: "100 Example St",
    city: "New Bern",
    state: "NC",
    zip: "28562",
  };
  o.co_buyer_id = null;
  o.co_buyer = null;
  o.inventory_id = car.id;
  o.vehicle_details = car;
  o.trade = null;
  agreed.inventory_id = car.id;
  agreed.vehicle_details = car;
  agreed.trade_input = null;
  const gap = newGapProduct(crypto.randomUUID(), 48, 900);
  const deluxe = productSchema.parse({
    ...coverage,
    id: crypto.randomUUID(),
    kind: "service_contract",
    protection_plan: "deluxe",
    name: "Deluxe",
    price: 1738.55,
    term_months: 24,
    mileage_limit: 24000,
    unlimited_miles: false,
    deductible: 250,
  });
  const base = {
    ...agreed.values,
    mode: "finance" as const,
    financingSource: "drive-max" as const,
    purchaseDate: "2026-12-12",
    vehicleModelYear: car.year,
    price: 15000,
    months: 48,
  };
  const menu = newFIMenu([deluxe, gap, coverage]);
  menu.packages[3].product_ids = [deluxe.id, gap.id];
  agreed.values = fiOptionValues(base, menu, 3);
  return { ws, o, agreed, deluxe, gap, base, menu };
}

test("the pencil and F&I menu lead to signing, where the elected product packet can be prepared", () => {
  const { ws, o, agreed } = mixedSample();
  const customer = ws.customers[0];
  const pencil = renderToStaticMarkup(
    createElement(Desking, {
      opportunity: o,
      customer,
      inventory: ws.inventory,
      quotes: [agreed],
      busy: false,
      onEdit: () => {},
      onPrint: () => {},
      onSave: async () => ({ ok: true }),
      onPrepareSigning: () => {},
    }),
  );
  const menu = renderToStaticMarkup(
    createElement(FIMenu, {
      quote: agreed,
      customer,
      dealership: ws.org.name,
      quotes: [agreed],
      busy: false,
      readOnly: false,
      onClose: () => {},
      onSave: async () => ({ ok: true }),
    }),
  );
  for (const page of [pencil, menu]) {
    assert.match(page, /Prepare signing documents/);
    assert.doesNotMatch(
      page,
      /Selected product documents|Prepare 2 product documents|Print GAP waiver/,
    );
  }
  assert.match(menu, /Preview customer menu/);
  assert.match(menu, /Product contracts/);
  const productSection = show(ws).match(
    /<article><h3>Product contracts<\/h3>([\s\S]*?)<\/article>/,
  )?.[1];
  assert.match(productSection ?? "", /Prepare 2 product documents/);
});

test("the mixed selection counts and prepares both elected documents, regardless of whether the warranty has already issued", () => {
  const { ws, o, agreed, deluxe } = mixedSample();
  const initial = show(ws);
  assert.match(initial, /2 selected products · Deluxe \+ GAP waiver/);
  assert.match(initial, /Prepare 2 product documents/);
  assert.doesNotMatch(
    initial,
    /Confirm one GAP|before printing|Use the provider’s contract for GAP|Prepare 1 product document|Key replacement/,
  );
  assert.equal(agreed.values.serviceContract, 2638.55);

  const contract = {
    org_id: o.org_id,
    customer_id: o.customer_id,
    opportunity_id: o.id,
    quote_id: agreed.id,
    id: crypto.randomUUID(),
    product_id: deluxe.id,
    plan: "deluxe",
    price: 1738.55,
    term_months: 24,
    term_miles: 24000,
    deductible: 250,
    vin: agreed.vehicle_details!.vin,
    contract_number: "DM-TEST",
    status: "active",
  } as ProtectionContract;
  ws.protection_contracts = [contract];
  assert.match(show(ws), /Print 2 product documents/);
  assert.match(show(ws), /1 contract already issued/);
  assert.doesNotMatch(show(ws), /Prepare 2 product documents/);
  o.status = "sold";
  o.sale_snapshot = {
    quote: agreed,
    customer: ws.customers[0],
    insurance: null,
  };
  ws.quotes = [];
  assert.match(show(ws), /Print 2 product documents/);
  ws.protection_contracts = [];
  assert.match(show(ws), /not issued before closing/);
  assert.match(show(ws), /Print GAP waiver/);
  assert.doesNotMatch(show(ws), /Issue 1 contract/);
});

test("GAP-only prints without a warranty issue step; direct mixed and unagreed selections give the appropriate next action", () => {
  const { ws, o, agreed, gap, base, menu } = mixedSample();
  o.agreed_quote_id = null;
  const unagreed = show(ws);
  assert.match(unagreed, /Select an agreed proposal/);
  assert.doesNotMatch(
    unagreed,
    /Prepare 2 product documents|Prepare service contract separately|Print GAP waiver/,
  );
  o.agreed_quote_id = agreed.id;

  agreed.values = { ...agreed.values, fiMenu: undefined };
  assert.match(show(ws), /2 selected products/);
  assert.match(show(ws), /record the buyer’s choice in the F&amp;I menu/);
  assert.match(show(ws), /Print GAP waiver/);
  agreed.values = fiOptionValues(base, newFIMenu([gap]), 0);
  assert.match(show(ws), /1 selected product · GAP waiver/);
  assert.match(show(ws), /Print GAP waiver/);
  assert.doesNotMatch(show(ws), /Prepare 1 product document/);
  agreed.values = { ...agreed.values, fiMenu: undefined };
  assert.match(show(ws), /Print GAP waiver/);
  agreed.values = fiOptionValues(base, menu, "declined");
  assert.doesNotMatch(show(ws), /Print GAP waiver|Prepare 2 product documents/);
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
