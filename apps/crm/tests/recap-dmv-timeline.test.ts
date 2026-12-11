import { test } from "node:test";
import assert from "node:assert/strict";
import { demoWorkspace } from "../lib/demo";
import { seedOperations } from "../lib/operations-demo";
import { seedTitleClerk } from "../lib/title-clerk-demo";
import { emptyPrep } from "../lib/sales-work-schema";
import type { TempTag } from "../lib/title-clerk";
import { inventorySnapshot } from "../lib/vehicles";
import { projectRecapStock, recapQuoteMatchesStock } from "../lib/recap-date-sources";
import {
  formatRecapDate,
  recapDmvTimeline,
  recapStockSource,
} from "../lib/recap-dmv-timeline";

function fixture() {
  const ws = seedTitleClerk(
    seedOperations(demoWorkspace(new Date("2026-10-01T12:00:00Z"))),
  );
  const sale = ws.sales![0];
  const stock = ws.inventory[0];
  const title = ws.title_cases!.find((c) => c.sale_id === sale.id)!;
  stock.acquired_on = "2026-05-02";
  sale.snapshot.opportunity.inventory_id = stock.id;
  sale.snapshot.opportunity.vehicle_details = {
    ...inventorySnapshot(stock),
    acquired_on: "2026-05-01",
  };
  sale.sold_on = "2026-09-04";
  title.submitted_on = "2026-09-10";
  ws.inventory_prep = [
    {
      ...emptyPrep,
      id: stock.id,
      org_id: ws.org.id,
      revision: 1,
      updated_at: "2026-10-01T12:00:00Z",
      title_received: true,
      title_received_on: "2026-05-05",
    },
  ];
  return { ws, sale, stock, title };
}

test("resold unit uses the frozen stock id and exact sale’s case; paperwork edits and voids do not create extra DMV visits", () => {
  const { ws, sale, stock, title } = fixture();
  const replacement = ws.inventory.find((vehicle) => vehicle.id !== stock.id)!;
  ws.opportunities.find((op) => op.id === sale.opportunity_id)!.inventory_id =
    replacement.id;
  const resale = {
    ...title,
    id: "another-case",
    sale_id: "later-sale",
    submitted_on: "2026-12-11",
  };
  ws.title_cases!.unshift(resale, {
    ...title,
    org_id: "another-org",
    id: "another-org-case",
  });
  const tag = (
    id: string,
    number: string,
    issued_on: string,
    status: TempTag["status"],
    closed_on: string | null,
  ): TempTag => ({
    id,
    org_id: ws.org.id,
    case_id: title.id,
    number,
    issued_on,
    status,
    closed_on,
    expires_on: "2026-11-01",
    notes: "",
    revision: 1,
    created_at: "2026-10-01T12:00:00Z",
    updated_at: "2026-10-02T12:00:00Z",
  });
  const first = tag("a", "DM-100", "2026-09-04", "void", "2026-09-04");
  const second = tag("b", "DM-200", "2026-09-05", "replaced", "2026-09-06");
  const third = tag("c", "DM-300", "2026-09-06", "permanent", "2026-09-18");
  ws.temp_tags = [
    third,
    second,
    first,
    { ...first, id: "foreign-tag", org_id: "another-org" },
    { ...first, id: "resale-tag", case_id: resale.id },
  ];
  ws.title_events = ["2026-09-07", "2026-09-12", "2026-09-15"].map(
    (day, i) => ({
      id: String(i),
      org_id: ws.org.id,
      case_id: title.id,
      event: "Paperwork updated",
      actor_name: "Test clerk",
      detail: { after: { submitted_on: "2026-09-08" } },
      created_at: day + "T12:00:00Z",
    }),
  );
  const list = recapDmvTimeline(ws, sale);
  assert.deepEqual(
    list.map((r) => [r.key, r.date]),
    [
      ["purchase", "2026-05-02"],
      ["title-received", "2026-05-05"],
      ["sold", "2026-09-04"],
      ["tag:a", "2026-09-04"],
      ["tag:b", "2026-09-05"],
      ["tag:c", "2026-09-06"],
      ["dmv-submitted", "2026-09-10"],
    ],
  );
  assert.deepEqual(
    list.filter((r) => r.tagNumber).map((r) => [r.tagNumber, r.detail]),
    [
      ["DM-100", "Void · Sep 4, 2026"],
      ["DM-200", "Replaced · Sep 6, 2026"],
      ["DM-300", "Permanent registration received · Sep 18, 2026"],
    ],
  );
  assert.deepEqual(
    recapDmvTimeline({ ...ws, org: { ...ws.org, id: "another-org" } }, sale),
    [],
  );
});

test("archival and corrections preserve recorded dates; missing facts never borrow update, audit or completion dates", () => {
  const { ws, sale, stock, title } = fixture();
  stock.status = "archived";
  assert.equal(recapStockSource(ws, sale).purchaseOn, stock.acquired_on);
  ws.inventory = ws.inventory.filter((v) => v.id !== stock.id);
  title.manual_purchase_on = "2026-08-01";
  title.manual_title_received_on = "2026-08-02";
  assert.equal(recapStockSource(ws, sale).purchaseOn, "2026-05-01");
  assert.equal(recapStockSource(ws, sale).titleReceivedOn, "2026-05-05");
  ws.inventory_prep![0].title_received_on = null;
  title.completed_on = "2026-09-15";
  title.submitted_on = null;
  const timeline = recapDmvTimeline(ws, sale);
  assert.equal(timeline.find((r) => r.key === "title-received")?.date, null);
  assert.match(
    timeline.find((r) => r.key === "title-received")?.detail ?? "",
    /received.*date not recorded/i,
  );
  assert.equal(timeline.find((r) => r.key === "dmv-submitted")?.date, null);
  assert.equal(timeline.find((r) => r.key === "tag")?.date, null);
  assert.deepEqual(
    timeline.map((r) => r.key),
    ["purchase", "sold", "title-received", "tag", "dmv-submitted"],
  );
});

test("conflicting stock identity or post-sale reacquisition cannot overwrite original purchase and title history", () => {
  const { ws, sale, stock } = fixture();
  const vin = stock.vin;
  stock.vin =
    "1HGCM82633A004352" === vin ? "1HGCM82603A004353" : "1HGCM82633A004352";
  let source = recapStockSource(ws, sale);
  assert.equal(source.inventory, null);
  assert.equal(source.purchaseOn, "2026-05-01");
  assert.equal(source.titleReceivedOn, null);
  stock.vin = vin;
  stock.acquired_on = "2026-09-05";
  source = recapStockSource(ws, sale);
  assert.equal(source.inventory, null);
  assert.equal(source.purchaseOn, "2026-05-01");
  assert.equal(source.titleReceivedOn, null);
});

test("manual stock dates come only from this unlinked sale, with recorded snapshot purchase given precedence", () => {
  const { ws, sale, title } = fixture();
  sale.snapshot.opportunity.inventory_id = null;
  sale.snapshot.quote = null;
  title.manual_purchase_on = "2026-04-30";
  title.manual_title_received_on = "2026-05-07";
  assert.equal(recapStockSource(ws, sale).purchaseOn, "2026-05-01");
  sale.snapshot.opportunity.vehicle_details!.acquired_on = null;
  const source = recapStockSource(ws, sale);
  assert.equal(source.manual, true);
  assert.equal(source.purchaseOn, "2026-04-30");
  assert.equal(source.titleReceivedOn, "2026-05-07");
  ws.title_cases = [];
  assert.equal(recapStockSource(ws, sale).purchaseOn, null);
  assert.equal(recapStockSource(ws, sale).titleReceivedOn, null);
});

test("North Carolina calendar dates retain the entered day across DST boundaries and invalid dates remain unknown", () => {
  assert.equal(formatRecapDate("2026-03-08"), "Mar 8, 2026");
  assert.equal(formatRecapDate("2026-11-01"), "Nov 1, 2026");
  assert.equal(formatRecapDate("2024-02-29"), "Feb 29, 2024");
  for (const value of [null, "", "2026-02-30", "2026-01-01T03:00:00Z"])
    assert.equal(formatRecapDate(value), "Not recorded");
});

test("a manual sale with a conflicting legacy quote never reads the archived quote stock’s title receipt", () => {
  const { ws, sale, title, stock } = fixture();
  const otherUnit = ws.inventory.find((unit) => unit.id !== stock.id)!;
  sale.snapshot.opportunity.inventory_id = null;
  sale.snapshot.opportunity.vehicle_details = {
    ...inventorySnapshot(otherUnit),
    acquired_on: "2026-05-15",
  };
  sale.snapshot.quote = {
    ...ws.quotes[0],
    inventory_id: stock.id,
    vehicle_details: inventorySnapshot(stock),
  };
  ws.inventory = ws.inventory.filter((unit) => unit.id !== stock.id);
  title.manual_title_received_on = "2026-06-01";
  const source = recapStockSource(ws, sale);
  assert.equal(source.inventoryId, null);
  assert.equal(source.manual, true);
  assert.equal(source.purchaseOn, "2026-05-15");
  assert.equal(source.titleReceivedOn, "2026-06-01");
  // An old quote that names a stock UUID but supplies no matching VIN/stock number
  // cannot identify an archived vehicle for a manually specified sale.
  sale.snapshot.quote.vehicle_details = null;
  assert.equal(recapStockSource(ws, sale).inventoryId, null);
  assert.equal(recapStockSource(ws, sale).titleReceivedOn, "2026-06-01");
  // Positive frozen identity evidence can recover a correctly linked archived unit.
  sale.snapshot.opportunity.vehicle_details = inventorySnapshot(stock);
  sale.snapshot.quote.vehicle_details = inventorySnapshot(stock);
  assert.equal(recapStockSource(ws, sale).inventoryId, stock.id);
  assert.equal(recapStockSource(ws, sale).titleReceivedOn, "2026-05-05");
});

test("a text-only or missing sold opportunity cannot borrow stock dates from an uncorroborated quote", () => {
  const { ws, sale, stock, title } = fixture();
  sale.snapshot.opportunity.inventory_id = null;
  sale.snapshot.opportunity.vehicle_details = null;
  sale.snapshot.opportunity.vehicle_interest = "Manual paper sale";
  sale.snapshot.quote = {
    ...ws.quotes[0],
    vehicle: "A different vehicle",
    inventory_id: stock.id,
    vehicle_details: inventorySnapshot(stock),
  };
  title.manual_purchase_on = "2026-06-01";
  title.manual_title_received_on = "2026-06-09";
  assert.equal(recapQuoteMatchesStock(sale), false);
  const empty = { inventory_id: null, vin: null, stock_number: null, acquired_on: null };
  assert.deepEqual(projectRecapStock(sale), empty);
  assert.deepEqual(projectRecapStock({sold_on:sale.sold_on, snapshot:{quote:sale.snapshot.quote}}), empty);
  const source = recapStockSource(ws, sale);
  assert.equal(source.manual, true);
  assert.equal(source.inventoryId, null);
  assert.equal(source.purchaseOn, title.manual_purchase_on);
  assert.equal(source.titleReceivedOn, title.manual_title_received_on);
});
