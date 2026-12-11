import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { demoWorkspace } from "../lib/demo";
import { seedOperations } from "../lib/operations-demo";
import { seedTitleClerk } from "../lib/title-clerk-demo";
import { inventorySnapshot } from "../lib/vehicles";
import { restrictWorkspace } from "../lib/workspace-permissions";
import { readWorkspaceRecords } from "../lib/workspace-records";
import { recapStockSource } from "../lib/recap-dmv-timeline";
import { snapshotPurchaseDate } from "../lib/recap-date-sources";
import { emptyPrep } from "../lib/sales-work-schema";

function makeFixture() {
  const ws = seedTitleClerk(
    seedOperations(demoWorkspace(new Date("2026-09-01T12:00Z"))),
  );
  const sale = ws.sales![0],
    record = ws.title_cases![0],
    stock = ws.inventory[0];
  const op = ws.opportunities.find((o) => o.id === sale.opportunity_id)!;
  ws.member = {
    id: "test-finance-user",
    role: "finance",
    name: "Finance",
    staff_id: "test-finance-staff",
  };
  op.assigned_to = ws.member.staff_id;
  stock.acquired_on = "2026-04-02";
  sale.snapshot.opportunity.inventory_id = stock.id;
  sale.snapshot.opportunity.vehicle_details = {
    ...inventorySnapshot(stock),
    acquired_on: "2026-04-01",
  };
  sale.accounting.notes = "Private accounting marker";
  ws.inventory_prep = [
    {
      ...emptyPrep,
      id: stock.id,
      org_id: ws.org.id,
      revision: 1,
      updated_at: sale.created_at,
      title_received: true,
      title_received_on: "2026-04-08",
    },
  ];
  record.manual_purchase_on = "2026-03-01";
  record.manual_title_received_on = "2026-03-03";
  record.manual_dates_reference = "Manual reference marker";
  const event = {
    id: "e-1",
    org_id: ws.org.id,
    case_id: record.id,
    event: "Manual acquisition dates reviewed",
    actor_name: "Test",
    created_at: sale.created_at,
    detail: { before: {}, after: { reference: record.manual_dates_reference } },
  };
  ws.title_events = [
    event,
    {
      ...event,
      id: "e-2",
      event: "Paperwork updated",
      detail: { before: { ...record }, after: { status: "ready" } },
    },
  ];
  return { ws, sale, record, stock, op };
}

test("assigned finance gets only frozen vehicle identity and calendar date across repeated redaction; live stock corrections and archived identities still resolve", () => {
  const { ws, sale, stock } = makeFixture();
  const redacted = restrictWorkspace(restrictWorkspace(ws));
  const row = redacted.sales!.find((r) => r.id === sale.id)!;
  assert.deepEqual(row.recap_stock, {
    inventory_id: stock.id,
    vin: stock.vin,
    stock_number: stock.stock_number,
    acquired_on: "2026-04-01",
  });
  assert.equal("snapshot" in row, false);
  assert.equal("accounting" in row, false);
  assert.equal(
    JSON.stringify(row).includes("Private accounting marker"),
    false,
  );
  assert.equal(snapshotPurchaseDate(row), "2026-04-01");
  const linked = recapStockSource(redacted, row);
  assert.equal(linked.manual, false);
  assert.equal(linked.purchaseOn, "2026-04-02");
  assert.equal(linked.titleReceivedOn, "2026-04-08");
  redacted.inventory = [];
  assert.equal(recapStockSource(redacted, row).purchaseOn, "2026-04-01");

  sale.snapshot.opportunity.inventory_id = null;
  sale.snapshot.quote = null;
  const manual = restrictWorkspace(ws);
  assert.equal(recapStockSource(manual, manual.sales![0]).manual, true);
  assert.equal(snapshotPurchaseDate(manual.sales![0]), "2026-04-01");
});

test("sales and unassigned finance have no new sale stock, case dates, or nested manual-date audit evidence", () => {
  for (const actor of ["sales", "finance"]) {
    const { ws, op, record } = makeFixture();
    ws.member.role = actor;
    if (actor === "finance") op.assigned_to = "different-staff";
    const view = restrictWorkspace(ws);
    assert.equal(view.sales![0].recap_stock, undefined);
    assert.equal(view.title_cases![0].manual_purchase_on, undefined);
    assert.equal(view.title_cases![0].manual_title_received_on, undefined);
    assert.equal(view.title_cases![0].manual_dates_reference, undefined);
    assert.equal(
      view.title_events!.some(
        (e) => e.event === "Manual acquisition dates reviewed",
      ),
      false,
    );
    assert.equal(
      JSON.stringify(view.title_events).includes("Manual reference marker"),
      false,
    );
    assert.equal(
      view.title_events!.find((e) => e.id === "e-2")?.detail.after instanceof
        Object,
      true,
    );
    assert.equal(record.manual_dates_reference, "Manual reference marker");
  }
});

test("scoped finance workspace reads use explicit safe stock paths and recheck the title assignment; sales reads request no snapshot fields", async () => {
  const { ws, sale, stock, op, record } = makeFixture();
  const selections = new Map<string, string>();
  const fixture: Record<string, unknown[]> = {
    dmcrm_sales: [
      {
        id: sale.id,
        org_id: sale.org_id,
        opportunity_id: sale.opportunity_id,
        customer_id: sale.customer_id,
        sold_on: sale.sold_on,
        status: sale.status,
        op_stock: stock.id,
        op_vin: stock.vin,
        op_number: stock.stock_number,
        op_acquired: "2026-04-01",
        quote_stock: null,
        quote_vin: null,
        quote_number: null,
        quote_acquired: null,
      },
    ],
    dmcrm_opportunities: [op],
    dmcrm_title_cases: [record],
  };
  const db = {
    from(table: string) {
      return {
        select(columns: string) {
          selections.set(table, columns);
          return this;
        },
        eq() {
          return this;
        },
        order() {
          return this;
        },
        range() {
          return { data: fixture[table], error: null };
        },
      };
    },
  } as unknown as SupabaseClient;
  const scope = {
    org_id: ws.org.id,
    staff_id: ws.member.staff_id!,
    role: "finance",
  };
  const read = await readWorkspaceRecords(db, scope, ["sales"]);
  assert.deepEqual(Object.keys(read), ["sales"]);
  assert.deepEqual(Object.keys(read.sales![0].recap_stock!).sort(), [
    "acquired_on",
    "inventory_id",
    "stock_number",
    "vin",
  ]);
  assert.equal(read.sales![0].recap_stock?.inventory_id, stock.id);
  assert.doesNotMatch(JSON.stringify(read), /quote_vin|op_acquired/);
  for (const column of selections
    .get("dmcrm_sales")!
    .split(",")
    .filter((c) => c.includes("snapshot"))) {
    assert.match(
      column,
      /^\w+:snapshot->(opportunity|quote)->(>inventory_id|vehicle_details->>(vin|stock_number|acquired_on))$/,
    );
  }
  assert.equal(selections.get("dmcrm_opportunities"), "id,org_id,assigned_to");
  assert.equal(
    selections.get("dmcrm_title_cases"),
    "id,org_id,sale_id,opportunity_id",
  );
  op.assigned_to = "another-person";
  assert.equal(
    (await readWorkspaceRecords(db, scope, ["sales"])).sales![0].recap_stock,
    undefined,
  );
  const asSales = await readWorkspaceRecords(db, { ...scope, role: "sales" }, [
    "sales",
  ]);
  assert.equal(asSales.sales![0].recap_stock, undefined);
  assert.doesNotMatch(selections.get("dmcrm_sales")!, /snapshot/);
});
