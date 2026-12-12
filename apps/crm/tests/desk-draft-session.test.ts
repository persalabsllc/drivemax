import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  DeskDraftQueue,
  DeskDraftSession,
  type DeskWorkingData,
} from "../lib/desk-draft-session";
import { defaultQuote } from "../lib/model";

const initial: DeskWorkingData = {
  draft: defaultQuote,
  description: "Test vehicle",
  quickInventory: "",
};
type Remote = { anchor: string; payload: DeskWorkingData; revision: string };
function setup(t: TestContext, key = "deal") {
  let row: Remote | null = null;
  const writes: { body: string; scope: string }[] = [];
  let loseNextReply = false;
  const request = t.mock.method(
    globalThis,
    "fetch",
    async (_: unknown, options: RequestInit = {}) => {
      if (options.method === "DELETE") {
        row = null;
        return Response.json({});
      }
      if (options.method !== "PUT") return Response.json({ draft: row });
      const body = String(options.body);
      const payload = JSON.parse(body);
      writes.push({
        body,
        scope: new Headers(options.headers).get("x-desk-draft-scope")!,
      });
      if (
        row?.revision !== payload.revision &&
        (row?.revision ?? null) !== payload.expected
      ) {
        return Response.json({}, { status: 409 });
      }
      row = {
        revision: payload.revision,
        anchor: payload.anchor,
        payload: payload.payload,
      };
      if (loseNextReply) {
        loseNextReply = false;
        throw new Error("Reply lost");
      }
      return Response.json({ revision: payload.revision });
    },
  );
  const entry = new DeskDraftSession(
    key,
    key === "quick" ? "quick" : "anchor",
    initial,
    true,
    new DeskDraftQueue(),
    () => {},
    "org/employee",
  );
  return {
    request,
    writes,
    entry,
    loseReply() {
      loseNextReply = true;
    },
    setRow(next: Remote | null) {
      row = next;
    },
    row() {
      return row;
    },
  };
}

test("leaving the editor immediately flushes every grid choice and a fresh session recovers it", async (t) => {
  const { entry, row, writes } = setup(t);
  await entry.refresh();
  const draft = { ...defaultQuote, months: 48, apr: 14.375, downPayment: 2183 };
  entry.change({ draft });
  await entry.flush();
  assert.equal(entry.status, "Working draft saved");
  assert.deepEqual(row()?.payload.draft, draft);
  assert.equal(writes[0].scope, "org/employee");
  const reopened = new DeskDraftSession(
    "deal",
    "anchor",
    initial,
    true,
    new DeskDraftQueue(),
    () => {},
    "org/employee",
  );
  await reopened.refresh();
  assert.deepEqual(reopened.data.draft, draft);
  assert.equal(reopened.dirty, false);
});

test("a lost write reply reuses the exact revision and snapshot before later edits are sent", async (t) => {
  const { entry, loseReply, writes, row } = setup(t);
  await entry.refresh();
  loseReply();
  entry.change({ description: "First edit" });
  await entry.flush();
  assert.equal(entry.dirty, true);
  entry.change({ description: "Last edit" });
  await entry.flush();
  assert.equal(writes.length, 3);
  assert.equal(writes[1].body, writes[0].body);
  assert.notEqual(writes[2].body, writes[1].body);
  assert.equal(row()?.payload.description, "Last edit");
  assert.equal(entry.dirty, false);
  assert.equal(entry.retryable, false);
});

test("a clean cached editor sees another tab; concurrent changes require a decision", async (t) => {
  const { entry, setRow, row } = setup(t);
  const other = (description: string) => ({
    revision: crypto.randomUUID(),
    anchor: "anchor",
    payload: { ...initial, description },
  });
  setRow(other("First remote"));
  await entry.refresh();
  setRow(other("Newer remote"));
  await entry.refresh();
  assert.equal(entry.data.description, "Newer remote");
  entry.change({ description: "My change" });
  setRow(other("Their change"));
  await entry.flush();
  assert.equal(entry.conflict, true);
  assert.equal(entry.data.description, "My change");
  assert.equal(row()?.payload.description, "Their change");
  entry.resolve(true);
  await entry.flush();
  assert.equal(row()?.payload.description, "My change");
  entry.change({ description: "Second local change" });
  setRow(null);
  await entry.flush();
  assert.equal(entry.conflict, true);
  entry.resolve(false);
  assert.equal(entry.edited, false);
  assert.equal(entry.data.description, initial.description);
});

test("earlier proposals need deliberate recovery, and legacy quick conversions get a stable ID", async (t) => {
  const { entry, setRow, row } = setup(t, "quick");
  const revision = crypto.randomUUID();
  setRow({ revision, anchor: "quick", payload: initial });
  await entry.refresh();
  assert.equal(entry.data.quickConversionId, revision);

  const older = JSON.stringify(["stock", "VIN", "vehicle", null, "quote-1"]);
  const newer = JSON.stringify(["stock", "VIN", "vehicle", null, "quote-2"]);
  const next = new DeskDraftSession(
    "deal",
    newer,
    initial,
    true,
    new DeskDraftQueue(),
    () => {},
  );
  setRow({
    revision,
    anchor: older,
    payload: { ...initial, description: "Older pencil" },
  });
  await next.refresh();
  assert.equal(next.data.description, initial.description);
  assert.equal(next.earlier?.description, "Older pencil");
  next.change(next.earlier!);
  await next.flush();
  assert.equal(row()?.anchor, newer);
  assert.equal(await next.clear(), true);
  assert.equal(row(), null);
});
