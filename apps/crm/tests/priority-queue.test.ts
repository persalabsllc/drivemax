import assert from "node:assert/strict";
import test from "node:test";
import { demoAttention, type AttentionItem } from "../lib/attention";
import { demoWorkspace } from "../lib/demo";
import { queueChange } from "../lib/queue-receipts";
import { queueItemKey, todayQueueGroups, visibleQueueAlerts } from "../lib/today-queue";
import type { Message } from "../lib/operations";

const now = new Date("2026-09-15T22:00:00Z");
const before = "2026-09-15T18:10:00Z";
const later = "2026-09-15T19:10:00Z";

test("dismissing a task covers both sources, survives a refresh and can be reversed", () => {
  const ws = demoWorkspace(now);
  const task = ws.tasks[0];
  task.due_date = "2026-09-14";
  task.due_at = "2026-09-15T02:00:00Z"; // 10 p.m. Eastern on the 14th
  const feed = demoAttention(ws);
  const group = () => todayQueueGroups(structuredClone(ws), feed, "all", now);
  const original = group().active;
  const row = original.find((r) => r.task_id === task.id)!;
  assert.ok(feed.items.some((item) => item.id === task.id));
  for (const item of original)
    assert.ok(queueChange.safeParse({ key: queueItemKey(item), dismissed: true }).success);
  ws.queue_dismissals = [queueItemKey(row)];
  assert.equal(visibleQueueAlerts(ws, feed).total, feed.total - 1);
  assert.deepEqual(group().active, original.filter((r) => r.key !== row.key));
  assert.deepEqual(group().dismissed, [row]);
  assert.equal(task.completed_at, null);
  assert.equal(task.canceled_at, null);
  assert.equal(todayQueueGroups(ws, feed, "unassigned", now).dismissed.length, 0);
  ws.queue_dismissals = [];
  assert.deepEqual(group().active, original);
  ws.queue_dismissals = [queueItemKey(row)];
  task.due_date = "2026-09-15";
  task.due_at = null;
  assert.ok(group().active.some((r) => r.task_id === task.id));
});

test("dismissed replies and failures stay gone through polling, while fresh messages surface", () => {
  const ws = demoWorkspace(now);
  const message: Message = {
    id: "first", org_id: ws.org.id, customer_id: ws.customers[0].id,
    opportunity_id: ws.opportunities[0].id, task_id: null, channel: "email",
    direction: "inbound", status: "received", recipient: "sales@example.com",
    subject: "Test inquiry", body: "Is the vehicle available?", created_at: before,
    updated_at: before, created_by: ws.member.id, quote_id: null, revision: 0,
  };
  ws.messages = [message, { ...message, id: "bounce", direction: "outbound", status: "failed" }];
  const feed = demoAttention(ws);
  const group = (f = feed) => todayQueueGroups(ws, f, "all", now);
  const reply = group().active.find((r) => r.kind === "reply")!;
  const failure = group().active.find((r) => r.alert?.kind === "failed")!;
  ws.queue_dismissals = [queueItemKey(reply)];
  assert.deepEqual(group().dismissed, [reply]);
  assert.ok(group().active.some((r) => r.key === failure.key));
  ws.queue_dismissals.push(queueItemKey(failure));
  assert.equal(group().dismissed.length, 2);
  assert.equal(visibleQueueAlerts(ws, feed).total, feed.total - 2);
  const next = { ...message, id: "second", created_at: later, updated_at: later };
  const poll = demoAttention({ ...ws, messages: [...ws.messages, next] });
  assert.ok(group(poll).active.some((r) => r.alert?.id === next.id));
  ws.messages.push(next);
  assert.deepEqual(group(poll).active.filter((r) => r.kind === "reply").map(queueItemKey), ["reply:second"]);
  assert.equal(group(poll).active.some((r) => r.alert?.id === next.id), false);
  ws.queue_dismissals.push("reply:second");
  ws.messages = [];
  assert.ok(!group(poll).active.some((r) => r.alert?.channel === "email"));
});

test("a lead dismissed during a poll stays dismissed when the opportunity loads", () => {
  const ws = demoWorkspace(now);
  const customer = ws.customers[2];
  const feed = demoAttention(ws);
  const first = todayQueueGroups({ ...ws, opportunities: [] }, feed, "all", now);
  const alert = first.active.find((r) => r.customer_id === customer.id && r.alert?.kind === "lead")!;
  ws.queue_dismissals = [queueItemKey(alert)];
  const refreshed = todayQueueGroups(ws, feed, "all", now);
  assert.ok(refreshed.dismissed.some((r) => r.kind === "lead" && r.customer_id === customer.id));
  assert.ok(!visibleQueueAlerts(ws, feed).items.some((a) => a.key === alert.alert?.key));
});

test("a new visitor message on the same website chat brings the reminder back", () => {
  const ws = demoWorkspace(now);
  const chat: AttentionItem = {
    key: "chat:example", kind: "chat", id: "example", customer_id: null,
    customer_name: "Visitor", opportunity_id: null, channel: null, title: "Chat",
    detail: "Hello", created_at: before,
  };
  const group = () => todayQueueGroups(ws, { items: [chat], waitingChats: [chat], total: 1 }, "all", now);
  const row = group().active.find((r) => r.channel === "Website chat")!;
  ws.queue_dismissals = [queueItemKey(row)];
  assert.deepEqual(group().dismissed, [row]);
  assert.ok(!group().active.some((r) => r.alert?.kind === "chat"));
  chat.created_at = later;
  assert.ok(group().active.some((r) => r.channel === "Website chat"));
});
