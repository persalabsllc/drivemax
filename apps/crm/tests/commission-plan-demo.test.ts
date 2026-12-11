import { test } from "node:test";
import assert from "node:assert/strict";
import { demoWorkspace } from "../lib/demo";
import { seedOperations } from "../lib/operations-demo";
import { demoCommand, type Workspace } from "../lib/model";
import { defaultCommission, type Commission } from "../lib/operations";
import { inheritedCommissionPlan, type CommissionPlan } from "../lib/team";

const now = new Date("2026-12-10T15:00:00Z");
const flat = (value: number) => ({ mode: "flat" as const, value });
const percent = (value: number) => ({ mode: "percent" as const, value });
const plan = (
  ws: Workspace,
  id: string,
  revision: number,
  plan: CommissionPlan,
) =>
  demoCommand(
    ws,
    { type: "save_staff_commission_plan", id, revision, plan },
    now,
  );
const staffProfile = {
  first_name: "Riley",
  last_name: "Jones",
  email: "riley@example.invalid",
  phone: "+12525550103",
  address1: "111 Example Lane",
  address2: "",
  city: "New Bern",
  state: "NC",
  zip: "28560",
  role: "sales" as const,
  name: "Riley Jones",
};

test("new staff plan is atomic with demo creation; normal profile edits retain it and stale edits leave the profile intact", () => {
  let ws = demoWorkspace(now);
  const mixed = { sales: flat(175.55), fi: null };
  ws = demoCommand(
    ws,
    { type: "save_staff", staff: { ...staffProfile, commission_plan: mixed } },
    now,
  );
  const employee = ws.staff[0];
  assert.deepEqual(employee.commission_plan, mixed);
  assert.equal(employee.commission_plan_revision, 1);
  ws = demoCommand(
    ws,
    {
      type: "save_staff",
      id: employee.id,
      staff: { ...staffProfile, phone: "+12525550099" },
    },
    now,
  );
  assert.equal(ws.staff[0].commission_plan_revision, 1);
  assert.throws(
    () =>
      demoCommand(
        ws,
        {
          type: "save_staff",
          id: employee.id,
          staff: {
            ...staffProfile,
            commission_plan_revision: 0,
            commission_plan: inheritedCommissionPlan,
          },
        },
        now,
      ),
    /another session/i,
  );
  assert.equal(ws.staff[0].phone, "+12525550099");
  assert.deepEqual(ws.staff[0].commission_plan, mixed);
  assert.equal(
    plan(ws, employee.id, 1, mixed).staff[0].commission_plan_revision,
    1,
  );
  assert.equal(
    plan(ws, employee.id, 1, inheritedCommissionPlan).staff[0]
      .commission_plan_revision,
    2,
  );
});

test("owner can set their own plan; managers can change another salesperson but cannot change management or their own plan", () => {
  let ws = demoWorkspace(now);
  const owner = ws.staff.find((s) => s.role === "owner")!,
    sales = ws.staff.find((s) => s.role === "sales")!,
    manager = ws.staff.find((s) => s.role === "manager")!;
  const mixed = { sales: null, fi: flat(85) };
  ws = plan(ws, owner.id, 0, mixed);
  assert.deepEqual(
    ws.staff.find((s) => s.id === owner.id)?.commission_plan,
    mixed,
  );
  ws.staff.find((s) => s.id === manager.id)!.user_id = "manager-demo";
  ws.member = {
    role: "manager",
    name: manager.name,
    id: "manager-demo",
    staff_id: manager.id,
  };
  assert.equal(
    plan(ws, sales.id, 0, mixed).staff.find((s) => s.id === sales.id)
      ?.commission_plan_revision,
    1,
  );
  assert.throws(() => plan(ws, owner.id, 1, mixed), /cannot change/i);
  assert.throws(() => plan(ws, manager.id, 0, mixed), /cannot change/i);
  for (const role of ["sales", "finance"]) {
    ws.member.role = role;
    assert.throws(() => plan(ws, sales.id, 0, mixed), /Manager access/i);
  }
});

test("demo sale captures each rule; recap preserves old and paid earnings, resolves a changed recipient, and respects manual amounts", () => {
  let ws = demoWorkspace(now);
  const owner = ws.staff.find((s) => s.role === "owner")!,
    other = ws.staff.find((s) => s.role === "sales")!;
  ws = plan(ws, owner.id, 0, { sales: flat(180), fi: null });
  ws = plan(ws, other.id, 0, { sales: percent(20), fi: percent(7.5) });
  const op = ws.opportunities[0];
  ws = demoCommand(ws, { type: "mark_sold", customer_id: op.customer_id }, now);
  const sale = ws.sales!.find((s) => s.opportunity_id === op.id)!;
  const entries = () => ws.commissions!.filter((c) => c.sale_id === sale.id);
  const row = (category: "sales" | "fi") =>
    entries().find((c) => c.category === category)!;
  assert.equal(row("sales").amount, 180);
  assert.equal(row("sales").pending, false);
  assert.deepEqual(row("sales").plan_snapshot, {
    ...flat(180),
    source: "staff",
  });
  assert.deepEqual(row("fi").plan_snapshot, {
    ...percent(5),
    source: "default",
  });
  assert.deepEqual(Object.keys(sale.snapshot.salesperson!).sort(), [
    "id",
    "name",
  ]);
  ws = plan(ws, owner.id, 1, { sales: flat(450), fi: flat(700) });
  const save = (commissions: Commission[]) =>
    demoCommand(
      ws,
      {
        type: "save_accounting",
        sale_id: sale.id,
        revision: ws.sales!.find((s) => s.id === sale.id)!.revision,
        accounting: { ...sale.accounting, finance_reserve: 1000 },
        commissions,
      },
      now,
    );
  ws = save(entries());
  assert.equal(row("sales").amount, 180);
  assert.equal(row("fi").amount, 50);
  ws = save([
    row("sales"),
    {
      ...row("fi"),
      staff_id: other.id,
      plan_snapshot: { ...flat(999), source: "staff" },
    },
  ]);
  assert.equal(row("fi").amount, 75);
  assert.deepEqual(row("fi").plan_snapshot, {
    ...percent(7.5),
    source: "staff",
  });
  ws = save([
    { ...row("sales"), paid_amount: 80, paid_on: "2026-12-10" },
    row("fi"),
  ]);
  assert.throws(
    () => save([{ ...row("sales"), category: "fi" }, row("fi")]),
    /Paid commission/i,
  );
  assert.throws(
    () => save([{ ...row("sales"), staff_id: other.id }, row("fi")]),
    /paid commissions/i,
  );
  ws = save([
    row("sales"),
    { ...row("fi"), calculation: "manual", amount: 49.95 },
  ]);
  assert.equal(row("fi").plan_snapshot, null);
  assert.equal(row("fi").amount, 49.95);
  ws = plan(ws, other.id, 1, { sales: null, fi: flat(80) });
  ws = save(entries());
  assert.equal(row("fi").amount, 49.95);
  ws = save([row("sales"), { ...row("fi"), calculation: "default" }]);
  assert.equal(row("fi").amount, 80);
  assert.equal(row("sales").paid_amount, 80);
  // Simulate a default row from before plan snapshots were introduced.
  delete row("fi").plan_snapshot;
  ws = save(entries());
  assert.equal(row("fi").amount, 50);
  assert.deepEqual(row("fi").plan_snapshot, {
    ...percent(5),
    source: "default",
  });
});

test("positive percentages require known gross, fixed and zero rules do not, and half-cent awards round once", () => {
  const ws = demoWorkspace(now);
  const closed = demoCommand(
    ws,
    { type: "mark_sold", customer_id: ws.opportunities[0].customer_id },
    now,
  );
  const sale = closed.sales!.find(
    (s) => s.opportunity_id === ws.opportunities[0].id,
  )!;
  const paper = { ...sale, snapshot: { ...sale.snapshot, quote: null } };
  assert.equal(defaultCommission(paper, "fi", percent(5)), null);
  assert.equal(defaultCommission(paper, "sales", percent(0)), 0);
  assert.equal(defaultCommission(paper, "sales", flat(210.2)), 210.2);
  assert.equal(defaultCommission(sale, "sales", percent(20)), null);
  const recorded = {
    ...sale,
    accounting: { ...sale.accounting, vehicle_cost: 0, recon: 0 },
    snapshot: {
      ...sale.snapshot,
      quote: {
        ...sale.snapshot.quote!,
        values: { ...sale.snapshot.quote!.values, price: 78.5, docFee: 500 },
      },
    },
  };
  assert.equal(defaultCommission(recorded, "sales", percent(13)), 10.21);
  assert.equal(
    defaultCommission(
      {
        ...recorded,
        accounting: { ...recorded.accounting, vehicle_cost: 100 },
      },
      "sales",
      percent(13),
    ),
    0,
  );
});

test("reconstructing pre-ledger demo sales uses their historical dealership rules", () => {
  const ws = demoWorkspace(now);
  const old = ws.opportunities.find((op) => op.status === "sold")!;
  const staff = ws.staff.find((person) => person.id === old.assigned_to)!;
  old.sale_snapshot = {
    customer: ws.customers.find(person => person.id === old.customer_id)!,
    quote: null,
    insurance: null,
    salesperson: { id: staff.id, name: staff.name },
  };
  staff.commission_plan = { sales: flat(800), fi: flat(300) };
  const backfill = seedOperations(ws);
  assert.deepEqual(
    backfill.commissions?.map((c) => c.plan_snapshot),
    [
      { ...percent(25), source: "default" },
      { ...percent(5), source: "default" },
    ],
  );
});
