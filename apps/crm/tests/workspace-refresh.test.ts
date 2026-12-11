import test from "node:test";
import assert from "node:assert/strict";
import { demoWorkspace } from "../lib/demo";
import { workspaceSave, getWorkspaceUpdate } from "../lib/workspace-client";
import { refreshAfterCommand, refreshGroups, workspaceIdentity } from "../lib/workspace-refresh";
import { readWorkspaceRecords } from "../lib/workspace-records";
import { restrictRecords } from "../lib/workspace-permissions";
import type { SupabaseClient } from "@supabase/supabase-js";

test("team refresh includes plans only for payroll roles and strips private fields from historical attribution", async () => {
  const ws = demoWorkspace();
  const recipient = {
    ...ws.staff[0],
    commission_plan: { sales: { mode: "flat" as const, value: 350 }, fi: null },
    commission_plan_revision: 2,
  };
  const selected: string[] = [];
  const query = {
    select(columns: string) { selected.push(columns); return this; },
    eq() { return this; },
    order() { return this; },
    range() { return { data: [recipient], error: null }; },
  };
  const db = { from: () => query } as unknown as SupabaseClient;
  assert.equal(refreshAfterCommand("save_staff_commission_plan"), "team");
  for (const role of ["owner", "manager", "finance", "sales"] as const) {
    const scope = { org_id: ws.org.id, staff_id: recipient.id, role };
    const records = await readWorkspaceRecords(db, scope, refreshGroups.team);
    if (role === "owner" || role === "manager") {
      assert.deepEqual(records.staff?.[0]?.commission_plan, recipient.commission_plan);
      assert.equal(records.staff?.[0]?.commission_plan_revision, 2);
    } else {
      assert.doesNotMatch(selected.at(-1)!, /\*|commission_plan/);
      assert(!("commission_plan" in records.staff![0]));
      assert(!("commission_plan_revision" in records.staff![0]));
      const opportunity = {
        ...ws.opportunities[0],
        sale_snapshot: {
          customer: ws.customers[0], quote: null, insurance: null, salesperson: recipient,
        },
      };
      const clean = restrictRecords({ opportunities: [opportunity] }, role, recipient.id);
      assert.deepEqual(clean.opportunities[0].sale_snapshot?.salesperson, {
        id: recipient.id,
        name: recipient.name,
      });
    }
  }
});

test("a dropped response reuses the same request ID, and a confirmed new action gets a new ID", async (t) => {
  const ws = demoWorkspace();
  const requests: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_: string, options: RequestInit) => {
      requests.push(new Headers(options.headers).get("Idempotency-Key")!);
      if (requests.length === 1) throw Error("Disconnected");
      return Response.json({
        id: "record-id",
        refresh: "tasks",
        committed: true,
      });
    },
  );
  const command = { type: "complete_task" as const, id: crypto.randomUUID() };
  await assert.rejects(workspaceSave(command, ws), /Disconnected/);
  assert.equal((await workspaceSave(command, ws)).id, "record-id");
  await workspaceSave(command, ws);
  assert.equal(requests[0], requests[1]);
  assert.notEqual(requests[2], requests[1]);
});
test("a changed staff role forces a new full workspace", async (t) => {
  const owner = demoWorkspace(),
    sales = { ...owner, member: { ...owner.member, role: "sales" } };
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string) => {
    paths.push(path);
    return Response.json(
      paths.length === 1
        ? { identity: workspaceIdentity(sales), records: { report_runs: [] } }
        : sales,
    );
  });
  const update = await getWorkspaceUpdate("reports", owner);
  assert.deepEqual(paths, ["/api/workspace?scope=reports", "/api/workspace"]);
  assert.equal(update.full?.member.role, "sales");
});
test("report polling fetches just the requested manager tables and observes role scope", async () => {
  const tables: string[] = [];
  const query = {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    order() {
      return this;
    },
    range() {
      return { data: [], error: null };
    },
  };
  const db = {
    from(table: string) {
      tables.push(table);
      return query;
    },
  } as unknown as SupabaseClient;
  const scope = { org_id: "org", staff_id: "staff", role: "owner" };
  const records = await readWorkspaceRecords(db, scope, [
    "report_runs",
    "saved_reports",
  ]);
  assert.deepEqual(tables, ["dmcrm_report_runs", "dmcrm_saved_reports"]);
  assert.deepEqual(Object.keys(records).sort(), [
    "report_runs",
    "saved_reports",
  ]);
  tables.length = 0;
  const restricted = await readWorkspaceRecords(
    db,
    { ...scope, role: "sales" },
    ["report_runs"],
  );
  assert.deepEqual(tables, []);
  assert.deepEqual(restricted, { report_runs: [] });
});
