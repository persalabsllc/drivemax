import test from "node:test";
import assert from "node:assert/strict";
import { demoWorkspace } from "../lib/demo";
import { workspaceSave, getWorkspaceUpdate } from "../lib/workspace-client";
import { workspaceIdentity } from "../lib/workspace-refresh";
import { readWorkspaceRecords } from "../lib/workspace-records";
import type { SupabaseClient } from "@supabase/supabase-js";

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
