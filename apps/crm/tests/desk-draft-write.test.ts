import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { deskingDraft } from "../lib/desking";
import { defaultQuote, quoteSchema } from "../lib/model";
import { deskDraftWriteSchema, writeDeskDraft } from "../lib/desk-draft-write";

function workingCopy() {
  return {
    expected: null,
    revision: randomUUID(),
    anchor: "current pencil",
    payload: {
      draft: deskingDraft(defaultQuote),
      description: "Example vehicle",
      quickInventory: "",
    },
  };
}

test("private backups preserve an unfinished pencil and quick quote identity while proposals retain full validation", () => {
  const input = workingCopy();
  const draft = input.payload.draft;
  draft.daysToFirstPayment = 4;
  draft.financeOptions![0] = { apr: 12.123, months: 0 };
  draft.downPayments![1] = 1950;
  const conversionId = randomUUID();
  const parsed = deskDraftWriteSchema.parse({
    ...input,
    payload: { ...input.payload, quickConversionId: conversionId },
  });
  assert.equal(parsed.payload.draft.daysToFirstPayment, 4);
  assert.deepEqual(
    parsed.payload.draft.financeOptions[0],
    draft.financeOptions![0],
  );
  assert.equal(parsed.payload.draft.downPayments[1], 1950);
  assert.equal(parsed.payload.quickConversionId, conversionId);
  assert.equal(quoteSchema.safeParse(draft).success, false);
  assert.equal(
    deskDraftWriteSchema.safeParse({ ...input, expected: input.revision })
      .success,
    false,
  );
});

test("private draft writes accept exact retries and protect a different head or staff member", async () => {
  const scope = {
    org_id: randomUUID(),
    user_id: randomUUID(),
    draft_key: randomUUID(),
  };
  type Record = { revision: string; anchor: string; payload: unknown };
  const records = new Map<string, Record>();
  const client = createClient("https://fixture.example.invalid", "synthetic", {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        assert.equal(url.pathname, "/rest/v1/dmcrm_desk_drafts");
        const filter = (key: string) =>
          url.searchParams.get(key)?.replace(/^eq\./, "");
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        const insert = init?.method === "POST";
        const key = ["org_id", "user_id", "draft_key"]
          .map((field) => {
            const value = insert ? body[field] : filter(field);
            assert.ok(value, "Missing scope " + field);
            return value;
          })
          .join("/");
        const current = records.get(key);
        if (insert) {
          if (current) return Response.json({ code: "23505" }, { status: 409 });
          records.set(key, body);
          return Response.json({ revision: body.revision }, { status: 201 });
        }
        if (!current || filter("revision") !== current.revision)
          return Response.json([]);
        if (init?.method === "PATCH") {
          records.set(key, body);
          return Response.json([{ revision: body.revision }]);
        }
        return Response.json([
          { anchor: current.anchor, payload: current.payload },
        ]);
      },
    },
  });
  const first = deskDraftWriteSchema.parse(
    JSON.parse(JSON.stringify(workingCopy())),
  );
  const changed = {
    ...first,
    expected: first.revision,
    revision: randomUUID(),
    anchor: "newer pencil",
  };
  assert.equal(await writeDeskDraft(client, scope, first), 200);
  assert.equal(await writeDeskDraft(client, scope, first), 200);
  assert.equal(
    await writeDeskDraft(client, scope, { ...first, anchor: "unrelated" }),
    409,
  );
  assert.equal(await writeDeskDraft(client, scope, changed), 200);
  assert.equal(await writeDeskDraft(client, scope, changed), 200);
  assert.equal(await writeDeskDraft(client, scope, first), 409);
  assert.equal(
    await writeDeskDraft(client, scope, {
      ...changed,
      payload: { ...changed.payload, description: "Different vehicle" },
    }),
    409,
  );
  assert.equal(
    await writeDeskDraft(client, { ...scope, user_id: randomUUID() }, changed),
    409,
  );
  assert.equal(
    await writeDeskDraft(client, { ...scope, org_id: randomUUID() }, first),
    200,
  );
  assert.equal(records.size, 2);
});
