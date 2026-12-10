import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { connectedCall, callNote } from "../lib/contact-outcomes";
import { verifySmsEvent, smsDeliveryState } from "../lib/telnyx";
import { demoWorkspace } from "../lib/demo";
import { workToday } from "../lib/sales-work";

test("signed SMS callbacks use the original event, signature and a fresh timestamp", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicRaw = publicKey
    .export({ type: "spki", format: "der" })
    .subarray(-32)
    .toString("base64");
  const body = '{"test":"synthetic"}',
    timestamp = "1800000000";
  const signature = sign(
    null,
    Buffer.from(timestamp + "|" + body),
    privateKey,
  ).toString("base64");
  assert.ok(
    verifySmsEvent(body, signature, timestamp, publicRaw, 1800000000000),
  );
  assert.ok(
    !verifySmsEvent(body + " ", signature, timestamp, publicRaw, 1800000000000),
  );
  assert.ok(
    !verifySmsEvent(body, signature, timestamp, publicRaw, 1800000900000),
  );
  assert.equal(smsDeliveryState("delivery_failed"), "failed");
  assert.equal(smsDeliveryState("delivered"), "delivered");
});
test("an unanswered callback leaves an inbound customer message waiting", () => {
  const ws = demoWorkspace(),
    o = ws.opportunities[0],
    c = ws.customers.find((c) => c.id === o.customer_id)!;
  ws.activities = [];
  ws.messages = [
    {
      id: crypto.randomUUID(),
      org_id: ws.org.id,
      customer_id: c.id,
      opportunity_id: o.id,
      task_id: null,
      channel: "email",
      direction: "inbound",
      status: "received",
      recipient: c.email,
      subject: "Call me?",
      body: "Question",
      created_at: "2026-11-11T15:00:00Z",
      updated_at: "2026-11-11T15:00:00Z",
      created_by: ws.member.id,
      quote_id: null,
      revision: 0,
    },
  ];
  const row = {
    id: crypto.randomUUID(),
    org_id: ws.org.id,
    customer_id: c.id,
    opportunity_id: o.id,
    kind: "call" as const,
    created_at: "2026-11-11T15:15:00Z",
    body: callNote("Left voicemail", "Asked them to call back."),
    created_by: ws.member.name,
  };
  ws.activities = [row];
  const waiting = () =>
    workToday(ws, new Date("2026-11-11T16:00:00Z")).some(
      (r) => r.opportunity_id === o.id && r.kind === "reply",
    );
  assert.ok(waiting());
  assert.ok(!connectedCall(row.body));
  row.body = callNote("Connected", "Discussed the price.");
  assert.ok(!waiting());
  assert.ok(connectedCall(row.body));
});
