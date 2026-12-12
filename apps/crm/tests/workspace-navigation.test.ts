import { test } from "node:test";
import assert from "node:assert/strict";
import { demoWorkspace } from "../lib/demo";
import { seedTitleClerk } from "../lib/title-clerk-demo";
import { seedSalesWorkspace } from "../lib/sales-work-demo";
import { seedOperations } from "../lib/operations-demo";
import { demoAttention } from "../lib/attention";
import {
  readView,
  readProfileTab,
  searchWorkspace,
  soldThisMonth,
} from "../lib/workspace-navigation";
import { todayQueue } from "../lib/today-queue";

test("workspace routes accept old links and enforce staff access", () => {
  assert.equal(readView("work", "sales"), "Overview");
  assert.equal(readView("money-owed", "owner"), "Money owed");
  assert.equal(readView("money-owed", "finance"), "Overview");
  for (const role of ["owner", "manager"]) assert.equal(readView("collections", role), "Collections");
  for (const role of ["finance", "sales", ""]) assert.equal(readView("collections", role), "Overview");
  assert.equal(readProfileTab("desking", "finance"), "Desking");
  assert.equal(readProfileTab("desking", "sales"), "Activity");
  assert.equal(readProfileTab("service", "sales"), "Activity");
  assert.equal(readProfileTab("deal", "sales"), "Deal");
  assert.equal(readProfileTab("delivery", "sales"), "Delivery");
});
test("lookup resolves formatted phone numbers, exact VINs and authorized title cases", () => {
  const ws = seedTitleClerk(
    seedSalesWorkspace(seedOperations(demoWorkspace())),
  );
  const c = ws.customers[0],
    v = ws.inventory[0],
    title = ws.title_cases![0];
  assert.equal(searchWorkspace(ws, c.phone.replace(/\D/g, ""))[0].id, c.id);
  assert.ok(
    searchWorkspace(ws, v.vin).some(
      (h) => h.kind === "Vehicle" && h.id === v.id,
    ),
  );
  assert.ok(
    searchWorkspace(
      ws,
      title.stock_number || title.vin || title.customer_name,
    ).some((h) => h.kind === "Title" && h.id === title.id),
  );
  ws.member.role = "sales";
  ws.member.staff_id = "unassigned-staff";
  assert.ok(
    !searchWorkspace(ws, title.customer_name).some((h) => h.kind === "Title"),
  );
});
test("sold card counts every unit and excludes unwound or out-of-month sales", () => {
  const ws = demoWorkspace(),
    o = ws.opportunities[0];
  ws.opportunities = [
    { ...o, id: "a", status: "sold", sold_on: "2026-12-03" },
    { ...o, id: "b", status: "sold", sold_on: "2026-12-09" },
    { ...o, id: "c", status: "working", sold_on: "2026-12-01" },
    { ...o, id: "d", status: "sold", sold_on: "2026-11-30" },
  ];
  assert.deepEqual(
    soldThisMonth(ws, "2026-12-10").map((o) => o.id),
    ["b", "a"],
  );
});
test("today deduplicates due tasks across feeds and links due title work to its case", () => {
  const now = new Date("2026-12-10T16:00:00Z"),
    ws = seedTitleClerk(seedSalesWorkspace(seedOperations(demoWorkspace(now))));
  const c = ws.title_cases!.find((t) =>
    ws.sales?.some((s) => s.id === t.sale_id && s.status === "sold"),
  )!;
  c.status = "pending";
  c.next_action_on = "2026-12-09";
  const task = ws.tasks[0];
  task.completed_at = null;
  task.canceled_at = null;
  task.due_date = "2026-12-09";
  const rows = todayQueue(ws, demoAttention(ws), "all", now);
  assert.equal(
    rows.filter((r) => r.task_id === task.id || r.alert?.id === task.id).length,
    1,
  );
  assert.ok(rows.some((r) => r.kind === "title" && r.recordId === c.id));
  ws.member.role = "sales";
  ws.member.staff_id = "other";
  assert.ok(
    !todayQueue(ws, { items: [], total: 0 }, "all", now).some(
      (r) => r.recordId === c.id,
    ),
  );
});

import { weeklyScorecard, scoreValue } from "../lib/weekly-scorecard";
import { emptyOfficeData, type OfficeData } from "../lib/business-office";
test("weekly scorecard uses underlying records for unmatched deposits, file evidence and unavailable data", () => {
  const ws = seedTitleClerk(
    seedSalesWorkspace(seedOperations(demoWorkspace())),
  );
  const office: OfficeData = {
    ...emptyOfficeData,
    payments: [
      {
        id: "unmatched",
        opportunity_id: null,
        payer_name: "Sample",
        stock_number: "A1",
        amount_cents: 10025,
        paid_at: "2026-12-09T16:00:00Z",
      },
      {
        id: "applied",
        opportunity_id: null,
        payer_name: "Other",
        stock_number: "B2",
        amount_cents: 30000,
        paid_at: "2026-12-09T16:00:00Z",
      },
    ],
    matches: [{ payment_id: "applied", receipt_id: "old-entry" }],
  };
  const get = (id: string, data: OfficeData | null = office) =>
    weeklyScorecard(ws, data, "2026-12-10").find((m) => m.id === id)!;
  assert.equal(get("deposits").rows?.length, 1);
  assert.equal(get("deposits").rows?.[0].amount, 100.25);
  assert.equal(scoreValue(get("deposits", null)), "Unavailable");
  assert.equal(scoreValue(get("cash")), "See accounts");
  const sale = ws.sales!.find((s) => s.status === "sold")!,
    title = ws.title_cases!.find((c) => c.sale_id === sale.id)!;
  ws.deal_files = [
    {
      id: "signed",
      org_id: ws.org.id,
      name: "Signed jacket",
      size: 12,
      kind: "signed",
      created_by: ws.member.id,
      created_at: sale.created_at,
      customer_id: sale.customer_id,
      opportunity_id: sale.opportunity_id,
    },
  ];
  assert.ok(get("documents").rows?.some((r) => r.id === sale.id));
  title.signed_jacket_file_id = "signed";
  assert.ok(!get("documents").rows?.some((r) => r.id === sale.id));
  ws.member.role = "manager";
  assert.equal(get("cash"), undefined);
  ws.member.role = "sales";
  assert.deepEqual(weeklyScorecard(ws, office, "2026-12-10"), []);
});
