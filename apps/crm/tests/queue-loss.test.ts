import assert from "node:assert/strict";
import test from "node:test";
import { demoAttention } from "../lib/attention";
import { demoWorkspace } from "../lib/demo";
import { inboxThreads } from "../lib/inbox-threads";
import { lostQueueFilter } from "../lib/queue-loss";
import { todayQueue, visibleQueueAlerts } from "../lib/today-queue";

const now = new Date("2026-09-15T18:00:00Z");
const closed = "2026-09-15T12:00:00-04:00";
const before = "2026-09-15T15:00:00Z";
const after = "2026-09-15T17:00:00Z";

function fixture() {
  const ws = demoWorkspace(now);
  const customer = ws.customers[2], deal = ws.opportunities[2];
  const inbound = {
    id: "inbound",
    org_id: ws.org.id,
    customer_id: customer.id,
    opportunity_id: deal.id,
    task_id: null,
    channel: "email",
    direction: "inbound",
    status: "received",
    recipient: "sales@example.com",
    subject: "",
    body: "Is this available?",
    created_at: before,
    updated_at: before,
    created_by: "demo",
    quote_id: null,
    revision: 0,
  } as const;
  ws.messages = [inbound, {
    ...inbound,
    id: "failed",
    direction: "outbound",
    status: "failed",
    updated_at: after,
  }];
  deal.status = "lost";
  deal.closed_at = closed;
  const rows = (feed = demoAttention(ws)) =>
    todayQueue(ws, feed, "all", now).filter((r) => r.customer_id === customer.id);
  return { ws, customer, deal, inbound, rows };
}

test("a loss clears an outstanding reply, late delivery failure, lead and due follow-up only in the queue", () => {
  const { ws, deal, rows } = fixture();
  deal.status = "working";
  const open = rows();
  assert.ok(open.some((r) => r.kind === "reply"));
  assert.ok(open.some((r) => r.alert?.kind === "failed"));
  assert.ok(open.some((r) => r.kind === "task"));
  assert.ok(open.some((r) => r.alert?.kind === "lead"));
  deal.status = "lost";
  const original = structuredClone(ws);
  assert.deepEqual(rows(), []);
  assert.deepEqual(ws, original);
  assert.ok(inboxThreads(ws).some((t) => t.opportunityId === deal.id && t.waiting));
});

test("a provider update to an old message cannot revive a lost reply in the queue or bell", () => {
  const { ws, customer, rows } = fixture();
  ws.messages![0].updated_at = after;
  const feed = demoAttention(ws);
  const bell = visibleQueueAlerts(ws, feed);
  assert.deepEqual(rows(feed), []);
  assert.ok(!bell.items.some((item) => item.customer_id === customer.id));
  assert.equal(bell.total, bell.items.length);
});

test("a subsequent message reappears even when still linked to the lost deal", () => {
  const { ws, inbound, rows } = fixture();
  ws.messages!.push({ ...inbound, id: "new", created_at: after, updated_at: after });
  assert.deepEqual(rows().map((r) => [r.kind, r.at]), [["reply", after]]);
  const feed = demoAttention(ws);
  ws.messages = []; // The polled feed can be newer than the workspace.
  assert.deepEqual(rows(feed).map((r) => r.alert?.id), ["new"]);
});

test("a lost thread cannot bury an unanswered email on another active deal", () => {
  const { ws, customer, deal, inbound, rows } = fixture();
  ws.opportunities.push({ ...deal, id: "active", status: "working", closed_at: null });
  ws.messages!.push({
    ...inbound, id: "other", opportunity_id: "active", created_at: "2026-09-15T14:00:00Z",
  });
  const queue = rows({ items: [], total: 0 });
  assert.ok(queue.some((r) => r.kind === "reply" && r.opportunity_id === "active"));
  assert.ok(!queue.some((r) => r.opportunity_id === deal.id));
  assert.ok(lostQueueFilter(ws)({
    kind: "reply", customer_id: customer.id, opportunity_id: null, at: before,
  }));
});

test("unlinked alerts observe the latest loss and leave general reminders and admin work intact", () => {
  const { ws, customer, deal, inbound, rows } = fixture();
  for (const message of ws.messages!) message.opportunity_id = null;
  assert.deepEqual(rows(), []);
  ws.tasks.push({ ...ws.tasks[1], id: "birthday", kind: "birthday", opportunity_id: null });
  assert.deepEqual(rows().map((r) => r.task_id), ["birthday"]);
  const keep = lostQueueFilter(ws);
  for (const kind of ["title", "receivable", "service", "funding"] as const)
    assert.ok(keep({ kind, customer_id: customer.id, opportunity_id: deal.id, at: before }));
  customer.status = "lost";
  customer.updated_at = closed;
  ws.opportunities = [];
  ws.messages!.push({ ...inbound, id: "again", opportunity_id: null, created_at: after, updated_at: after });
  assert.deepEqual(rows().filter((r) => r.kind === "reply").map((r) => r.at), [after]);
  assert.ok(!rows().some((r) => r.alert?.kind === "failed"));
});
