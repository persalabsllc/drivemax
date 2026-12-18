import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import {
  queueChange,
  readQueueDismissals,
  setQueueDismissed,
} from "../lib/queue-receipts";

const scope = { org_id: "dealer", user_id: "user" };
const clientWith = (fetch: typeof globalThis.fetch) =>
  createClient("https://fixture.example.invalid", "synthetic", {
    auth: { persistSession: false },
    global: { fetch },
  });

test("queue changes accept a versioned key and a boolean only", () => {
  const change = { key: "next_step:op-1:1797571600000", dismissed: true };
  assert.ok(queueChange.safeParse(change).success);
  for (const invalid of [
    { actor: "someone" }, { org_id: "elsewhere" }, { dismissed: "false" },
    { key: "queue:reply:1" }, { key: "reply:" }, { key: "task:*" },
    { key: "lead:private detail" }, { key: "task:" + "x".repeat(216) },
  ])
    assert.equal(queueChange.safeParse({ ...change, ...invalid }).success, false);
});

test("dismissals survive reload, isolate users and dealerships, and preserve reviewed alerts", async () => {
  const records = new Set(["dealer/user/reply:1"]);
  const client = clientWith(async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/dmcrm_attention_reads");
    if (init?.method === "POST") {
      const { org_id, actor, alert_key } = JSON.parse(String(init.body));
      assert.match(new Headers(init.headers).get("Prefer")!, /resolution=ignore-duplicates/);
      records.add([org_id, actor, alert_key].join("/"));
      return new Response(null, { status: 201 });
    }
    const params = url.searchParams;
    const value = (name: string) => params.get(name)?.replace(/^eq\./, "");
    const owner = [value("org_id"), value("actor"), ""].join("/");
    if (init?.method === "DELETE") {
      records.delete(owner + value("alert_key"));
      return new Response(null, { status: 204 });
    }
    assert.equal(params.get("alert_key"), "like.queue:%");
    assert.equal(params.get("order"), "alert_key.asc");
    const start = Number(params.get("offset"));
    const rows = [...records].filter(r => r.startsWith(owner + "queue:")).sort()
      .slice(start, start + Number(params.get("limit")));
    return Response.json(rows.map(r => ({ alert_key: r.slice(owner.length) })));
  });
  const other = { ...scope, user_id: "coworker" };
  const elsewhere = { ...scope, org_id: "second" };
  for (const s of [scope, scope, other, elsewhere])
    await setQueueDismissed(client, s, "reply:1", true);
  assert.equal(records.size, 4);
  assert.deepEqual(await readQueueDismissals(client, scope), ["reply:1"]);
  await setQueueDismissed(client, scope, "reply:1", false);
  await setQueueDismissed(client, scope, "reply:1", false);
  assert.deepEqual(await readQueueDismissals(client, scope), []);
  assert.deepEqual(await readQueueDismissals(client, other), ["reply:1"]);
  assert.deepEqual(await readQueueDismissals(client, elsewhere), ["reply:1"]);
  assert.ok(records.has("dealer/user/reply:1"));
  for (let i = 0; i < 1001; i++) records.add("dealer/user/queue:task:" + i);
  const keys = await readQueueDismissals(client, scope);
  assert.equal(new Set(keys).size, 1001);
});

test("receipt errors never appear as successful updates or empty results", async () => {
  const client = clientWith(async () => Response.json({ code: "42501" }, { status: 403 }));
  await assert.rejects(readQueueDismissals(client, scope), /unavailable/);
  for (const dismissed of [true, false])
    await assert.rejects(setQueueDismissed(client, scope, "task:1", dismissed), /Could not update/);
});
