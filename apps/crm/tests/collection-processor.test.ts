import test from "node:test";
import assert from "node:assert/strict";
import {
  approvedAccount,
  eligibleMethod,
  inspectDebit,
  type CollectionIntent,
  type DebitMethod,
} from "../lib/collection-processor";

const c = {
  id: "auth",
  org_id: "org",
  sale_id: "sale",
  processor_account: "acct_fixture",
  livemode: false,
  holder: "José Test Buyer",
  signed_last4: "1234",
  method_ref: "pm_fixture",
  customer_ref: "cus_fixture",
  brand: "visa",
};
const a = {
  id: "attempt",
  org_id: "org",
  sale_id: "sale",
  due_on: "2026-12-12",
  amount_cents: 12500,
};
const pm: DebitMethod = {
  id: "pm_fixture",
  object: "payment_method",
  type: "card",
  customer: c.customer_ref,
  livemode: false,
  billing_details: { name: "JOSE TEST BUYER" },
  card: {
    last4: "1234",
    funding: "debit",
    brand: "visa",
    country: "US",
    networks: { available: ["visa"] },
  },
};
const p: CollectionIntent = {
  id: "pi_fixture",
  customer: c.customer_ref,
  payment_method: c.method_ref,
  status: "succeeded",
  currency: "usd",
  capture_method: "automatic",
  livemode: false,
  amount: 12500,
  amount_received: 12500,
  metadata: {
    collection_attempt: a.id,
    organization: a.org_id,
    sale: a.sale_id,
  },
  latest_charge: {
    id: "ch_fixture",
    created: 1700000000,
    livemode: false,
    paid: true,
    captured: true,
    amount_captured: 12500,
    currency: "usd",
    payment_intent: "pi_fixture",
    payment_method: c.method_ref,
    payment_method_details: {
      type: "card",
      card: { funding: "debit", network: "visa", last4: "1234" },
    },
  },
};
test("repayment approval binds the dealership, environment, actual credential mode and authorized network", (t) => {
  const old = { ...process.env };
  t.after(() => {
    for (const k of Object.keys(process.env))
      if (!(k in old)) delete process.env[k];
    Object.assign(process.env, old);
  });
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
    STRIPE_COLLECTIONS_DEBIT_ACCOUNT: c.processor_account,
    STRIPE_COLLECTIONS_DEBIT_ORG: "org",
    STRIPE_COLLECTIONS_DEBIT_MODE: "test",
    VERCEL_ENV: "preview",
    STRIPE_COLLECTIONS_DEBIT_NETWORKS: "",
  });
  assert.equal(approvedAccount("org"), null);
  process.env.STRIPE_COLLECTIONS_DEBIT_NETWORKS = "visa";
  assert.equal(approvedAccount("org"), c.processor_account);
  assert.equal(approvedAccount("another-org"), null);
  process.env.VERCEL_ENV = "production";
  assert.equal(approvedAccount("org"), null);
  assert.equal(eligibleMethod(c, c.customer_ref, pm), true);
  for (const bad of [
    { funding: "credit" },
    { funding: "prepaid" },
    { funding: "unknown" },
    { last4: "9999" },
    { brand: "mastercard" },
    { country: "CA" },
    { networks: { available: [] } },
  ]) {
    assert.equal(
      eligibleMethod(c, c.customer_ref, {
        ...pm,
        card: { ...pm.card!, ...bad },
      }),
      false,
    );
  }
  assert.equal(eligibleMethod(c, "other", pm), false);
  assert.equal(
    eligibleMethod(c, c.customer_ref, {
      ...pm,
      billing_details: { name: "Other Borrower" },
    }),
    false,
  );
});
test("only a matched US-dollar captured debit posts; failure and SCA are terminal without retry", () => {
  assert.equal(inspectDebit(a, c, p).status, "paid");
  for (const wrong of [
    { amount: 11000 },
    { currency: "cad" },
    { livemode: true },
    { customer: "other" },
    { payment_method: "pm_other" },
    {
      metadata: {
        collection_attempt: "other",
        organization: "org",
        sale: "sale",
      },
    },
    { latest_charge: { ...p.latest_charge!, captured: false } },
    {
      latest_charge: {
        ...p.latest_charge!,
        payment_method_details: {
          type: "card",
          card: { funding: "credit", network: "visa", last4: "1234" },
        },
      },
    },
    {
      latest_charge: {
        ...p.latest_charge!,
        payment_method_details: {
          type: "card",
          card: { funding: "debit", network: "mastercard", last4: "1234" },
        },
      },
    },
  ]) {
    assert.throws(() => inspectDebit(a, c, { ...p, ...wrong }));
  }
  const unconfirmed = {
    ...p,
    latest_charge: null,
    amount_received: 0,
    status: "requires_payment_method",
    payment_method: null,
  };
  assert.equal(
    inspectDebit(a, c, {
      ...unconfirmed,
      last_payment_error: { code: "card_declined" },
    }).status,
    "declined",
  );
  assert.equal(
    inspectDebit(a, c, {
      ...unconfirmed,
      last_payment_error: { code: "authentication_required" },
    }).status,
    "action",
  );
  assert.equal(
    inspectDebit(a, c, {
      ...unconfirmed,
      status: "processing",
      payment_method: c.method_ref,
    }).status,
    "processing",
  );
});
