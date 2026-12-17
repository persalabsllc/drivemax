import test from "node:test";
import assert from "node:assert/strict";
import { provision } from "../scripts/setup-website-payment-link.mjs";

function fake() {
  const tag = "drive_max_website_payment_v1";
  const price = {
    active: true,
    livemode: true,
    currency: "usd",
    type: "one_time",
    custom_unit_amount: {},
    id: "price_x",
    metadata: { source: tag },
    lookup_key: tag,
  };
  const link = {
    active: true,
    livemode: true,
    after_completion: { type: "hosted_confirmation" },
    payment_method_types: ["card"],
    url: "https://buy.stripe.com/fake",
    id: "plink_xyz",
    metadata: { source: tag },
    custom_fields: [
      {
        optional: false,
        type: "text",
        key: "reference",
        label: { custom: "Drive Max reference number" },
      },
    ],
  };
  const state = { price, link, existing: false, writes: 0 };
  const request = async (url, opts) => {
    assert.ok(url.startsWith("https://api.stripe.com/v1/"));
    const path = new URL(url).pathname;
    const send = (data) => Response.json(data);
    if (opts.method === "POST") {
      assert.ok(opts.headers["Idempotency-Key"]);
      state.writes++;
      if (path === "/v1/prices") {
        assert.equal(opts.body.get("custom_unit_amount[enabled]"), "true");
        assert.equal(opts.body.get("currency"), "usd");
        return send(price);
      }
      assert.equal(path, "/v1/payment_links");
      assert.equal(opts.body.get("custom_fields[0][optional]"), "false");
      assert.equal(opts.body.get("custom_fields[0][key]"), "reference");
      assert.equal(opts.body.get("payment_method_types[0]"), "card");
      assert.equal(opts.body.get("line_items[0][price]"), price.id);
      state.existing = true;
      return send(link);
    }
    if (path === "/v1/payment_links/plink_xyz/line_items")
      return send({ data: [{ price, quantity: 1 }] });
    return send({
      data: state.existing ? [path === "/v1/prices" ? price : link] : [],
    });
  };
  return {
    state,
    opts: {
      key: ["sk", "live", "fiction"].join("_"),
      publishable: ["pk", "live", "fiction"].join("_"),
      request,
      create: true,
    },
  };
}
test("creates a variable USD card link and reuses it, never creating a payment", async () => {
  const { state, opts } = fake();
  assert.equal((await provision(opts)).url, state.link.url);
  assert.equal((await provision(opts)).id, state.link.id);
  assert.equal(state.writes, 2);
});
test("fails closed on missing credentials, non-live mode or an unrequested write", async () => {
  const { state, opts } = fake();
  for (const change of [
    { key: "" },
    { publishable: "" },
    { key: "sk_test_fake" },
    { create: false },
  ])
    await assert.rejects(provision({ ...opts, ...change }));
  assert.equal(state.writes, 0);
});
test("will not duplicate, republish or silently change an invalid link", async () => {
  for (const patch of [
    { active: false },
    { livemode: false },
    { url: "https://other.example" },
    { custom_fields: [] },
    { payment_method_types: ["bank"] },
  ]) {
    const { state, opts } = fake();
    state.existing = true;
    Object.assign(state.link, patch);
    await assert.rejects(provision(opts));
    assert.equal(state.writes, 0);
  }
});
