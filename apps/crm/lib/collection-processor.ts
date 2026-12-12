import { z } from "zod";

export const pendingApproval =
  "Stored debit payments need Stripe approval for this dealership’s vehicle financing.";
export class CollectionCardError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

const accountId = /^acct_[A-Za-z0-9]+$/;
const methodId = /^pm_[A-Za-z0-9]+$/;
const piId = /^pi_[A-Za-z0-9]+$/;
const processorKey = () => process.env.STRIPE_SECRET_KEY?.trim() || "";
export const processorLive = () => /^(sk|rk)_live_/.test(processorKey());
export const supportsMode = (live: boolean) =>
  (process.env.VERCEL_ENV || process.env.NODE_ENV) !== "production" || live;
const approvedNetworks = () =>
  (process.env.STRIPE_COLLECTIONS_DEBIT_NETWORKS || "")
    .toLowerCase()
    .split(",")
    .map((n) => n.trim())
    .filter((n) => ["visa", "mastercard"].includes(n));
export function approvedAccount(org: string) {
  const id = process.env.STRIPE_COLLECTIONS_DEBIT_ACCOUNT?.trim() || "";
  return supportsMode(processorLive()) &&
    approvedNetworks().length > 0 &&
    accountId.test(id) &&
    process.env.STRIPE_COLLECTIONS_DEBIT_ORG === org &&
    process.env.STRIPE_COLLECTIONS_DEBIT_MODE ===
      (processorLive() ? "live" : "test") &&
    /^(sk|rk)_(live|test)_/.test(processorKey()) &&
    process.env.STRIPE_WEBHOOK_SECRET?.trim()
    ? id
    : null;
}

async function stripe<T>(
  path: string,
  schema: z.ZodType<T>,
  form?: Record<string, string>,
  key?: string,
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${processorKey()}`,
    "Stripe-Version": "2024-06-20",
  };
  if (key) headers["Idempotency-Key"] = key;
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: form ? "POST" : "GET",
    body: form ? new URLSearchParams(form) : undefined,
    headers,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok)
    throw new CollectionCardError(
      "Stripe could not verify this request. Check its status before taking another payment.",
      503,
    );
  return schema.parse(await response.json());
}
export async function verifyProcessor(id: string, live: boolean) {
  const account = await stripe(
    "account",
    z.object({
      id: z.string(),
      country: z.string(),
      charges_enabled: z.boolean(),
    }),
  );
  if (
    !supportsMode(live) ||
    account.id !== id ||
    live !== processorLive() ||
    account.country !== "US"
  ) {
    throw new CollectionCardError(
      "The connected Stripe account does not match this repayment authorization.",
    );
  }
  return account.charges_enabled;
}

const methodSchema = z.object({
  id: z.string().regex(methodId),
  object: z.literal("payment_method"),
  type: z.string(),
  customer: z.string().nullable(),
  livemode: z.boolean(),
  billing_details: z.object({ name: z.string().nullable() }),
  card: z
    .object({
      funding: z.string(),
      brand: z.string(),
      last4: z.string(),
      country: z.string().nullable(),
      networks: z.object({ available: z.array(z.string()) }).optional(),
    })
    .optional(),
});
export type DebitMethod = z.infer<typeof methodSchema>;
export type CardIdentity = {
  id: string;
  org_id: string;
  sale_id: string;
  holder: string;
  signed_last4: string;
  processor_account: string;
  livemode: boolean;
};
const normalize = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();
export function eligibleMethod(
  c: CardIdentity,
  customer: string,
  pm: DebitMethod,
) {
  return (
    pm.livemode === c.livemode &&
    pm.type === "card" &&
    pm.card?.funding === "debit" &&
    pm.card.country === "US" &&
    approvedNetworks().includes(pm.card.brand) &&
    !!pm.card.networks?.available.includes(pm.card.brand) &&
    pm.card.last4 === c.signed_last4 &&
    pm.customer === customer &&
    !!pm.billing_details.name &&
    normalize(pm.billing_details.name) === normalize(c.holder)
  );
}
export async function methodFromStripe(ref: string) {
  if (!methodId.test(ref)) throw new Error("Invalid payment method reference");
  return stripe(`payment_methods/${ref}`, methodSchema);
}
export async function removeMethod(ref: string, customer: string) {
  const pm = await methodFromStripe(ref);
  if (pm.customer === customer)
    await stripe(
      `payment_methods/${ref}/detach`,
      methodSchema,
      {},
      `dmcr-detach-${ref}`,
    );
}
const checkoutSchema = z.object({
  id: z.string().regex(/^cs_(test|live)_[A-Za-z0-9]+$/),
  livemode: z.boolean(),
  mode: z.literal("setup"),
  url: z.string().nullable(),
  customer: z.string(),
  status: z.enum(["open", "complete", "expired"]),
  metadata: z.record(z.string(), z.string()),
  setup_intent: z
    .union([
      z.string(),
      z.object({
        status: z.string(),
        usage: z.string(),
        customer: z.string(),
        payment_method: methodSchema.nullable(),
      }),
    ])
    .nullable(),
});
export async function openSetup(c: CardIdentity, origin: string) {
  const customer = await stripe(
    "customers",
    z.object({ id: z.string().regex(/^cus_[A-Za-z0-9]+$/) }),
    {
      name: c.holder,
      "metadata[collection_authority]": c.id,
    },
    `dmcr-customer-${c.id}`,
  );
  const url = `${origin}/payments/card-registration`;
  return stripe(
    "checkout/sessions",
    checkoutSchema,
    {
      mode: "setup",
      currency: "usd",
      customer: customer.id,
      "payment_method_types[]": "card",
      billing_address_collection: "required",
      success_url: url,
      cancel_url: url,
      "metadata[collection_authority]": c.id,
      "metadata[organization]": c.org_id,
      "metadata[sale]": c.sale_id,
      "custom_text[submit][message]":
        "Use only the debit card named on your signed Drive Max installment authorization. No payment is collected during setup.",
    },
    `dmcr-checkout-${c.id}`,
  );
}
export async function expireSetup(id: string) {
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id))
    throw new Error("Invalid Checkout session");
  return stripe(
    `checkout/sessions/${id}/expire`,
    checkoutSchema,
    {},
    `dmcr-expire-${id}`,
  );
}
export async function loadSetup(id: string) {
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id))
    throw new Error("Invalid Checkout session");
  return stripe(
    `checkout/sessions/${id}?expand%5B%5D=setup_intent.payment_method`,
    checkoutSchema,
  );
}

const charge = z.object({
  id: z.string(),
  created: z.number().int(),
  payment_intent: z.string(),
  amount_captured: z.number().int(),
  currency: z.string(),
  paid: z.boolean(),
  captured: z.boolean(),
  livemode: z.boolean(),
  payment_method: z.string(),
  payment_method_details: z.object({
    type: z.string(),
    card: z
      .object({
        funding: z.string(),
        last4: z.string(),
        network: z.string().nullable(),
      })
      .optional(),
  }),
});
const intent = z.object({
  id: z.string().regex(piId),
  livemode: z.boolean(),
  status: z.string(),
  customer: z.string(),
  payment_method: z.string().nullable(),
  amount: z.number().int(),
  amount_received: z.number().int(),
  currency: z.string(),
  capture_method: z.string(),
  metadata: z.record(z.string(), z.string()),
  last_payment_error: z
    .object({ code: z.string().nullish(), decline_code: z.string().nullish() })
    .nullish(),
  latest_charge: charge.nullable(),
});
export type CollectionIntent = z.infer<typeof intent>;
export type AttemptIdentity = {
  id: string;
  org_id: string;
  sale_id: string;
  amount_cents: number;
  due_on: string;
};
export async function createDebit(
  a: AttemptIdentity,
  customer: string,
  method: string,
  network: string,
) {
  return stripe(
    "payment_intents",
    intent,
    {
      amount: String(a.amount_cents),
      currency: "usd",
      customer,
      payment_method: method,
      "payment_method_types[]": "card",
      "payment_method_options[card][network]": network,
      capture_method: "automatic",
      confirmation_method: "manual",
      "metadata[collection_attempt]": a.id,
      "metadata[organization]": a.org_id,
      "metadata[sale]": a.sale_id,
      description: "Drive Max vehicle retail installment repayment",
      "expand[]": "latest_charge",
    },
    `dmcr-prepare-${a.id}`,
  );
}
export async function loadDebit(id: string) {
  if (!piId.test(id)) throw new Error("Invalid payment reference");
  return stripe(`payment_intents/${id}?expand%5B%5D=latest_charge`, intent);
}
export async function confirmDebit(id: string, attempt: string) {
  if (!piId.test(id)) throw new Error("Invalid payment reference");
  // Issuer declines can be HTTP 402. Always read the authoritative intent afterward.
  try {
    return await stripe(
      `payment_intents/${id}/confirm`,
      intent,
      {
        off_session: "true",
        error_on_requires_action: "true",
        "expand[]": "latest_charge",
      },
      `dmcr-confirm-${attempt}`,
    );
  } catch {
    return loadDebit(id);
  }
}
export function inspectDebit(
  a: AttemptIdentity,
  c: CardIdentity & {
    customer_ref: string;
    method_ref: string;
    brand: string | null;
  },
  p: CollectionIntent,
) {
  if (
    p.livemode !== c.livemode ||
    p.customer !== c.customer_ref ||
    p.currency !== "usd" ||
    p.capture_method !== "automatic" ||
    p.amount !== a.amount_cents ||
    p.metadata.collection_attempt !== a.id ||
    p.metadata.organization !== a.org_id ||
    p.metadata.sale !== a.sale_id ||
    (p.payment_method !== c.method_ref &&
      !(
        p.status === "requires_payment_method" &&
        !p.payment_method &&
        p.last_payment_error
      ))
  )
    throw new Error("Payment binding mismatch");
  if (p.status === "succeeded") {
    const x = p.latest_charge;
    if (
      p.amount_received !== a.amount_cents ||
      !x ||
      x.payment_intent !== p.id ||
      x.payment_method !== c.method_ref ||
      !x.captured ||
      !x.paid ||
      x.amount_captured !== a.amount_cents ||
      x.currency !== "usd" ||
      x.livemode !== c.livemode ||
      x.payment_method_details.type !== "card" ||
      x.payment_method_details.card?.funding !== "debit" ||
      x.payment_method_details.card.network !== c.brand ||
      x.payment_method_details.card.last4 !== c.signed_last4
    )
      throw new Error("Debit capture verification failed");
    return { status: "paid" as const, paidAt: x.created };
  }
  if (
    p.amount_received !== 0 ||
    p.latest_charge?.paid ||
    p.latest_charge?.amount_captured
  )
    throw new Error("Ambiguous collection charge");
  if (p.status === "processing") return { status: "processing" as const };
  if (p.status === "requires_action") return { status: "action" as const };
  if (p.status === "requires_payment_method" && p.last_payment_error) {
    return {
      status:
        p.last_payment_error.code === "authentication_required" ||
        p.last_payment_error.decline_code === "authentication_required"
          ? ("action" as const)
          : ("declined" as const),
    };
  }
  if (p.status === "canceled") return { status: "canceled" as const };
  return { status: "unconfirmed" as const };
}

export async function cancelUnconfirmed(id: string) {
  if (!piId.test(id)) throw new Error("Invalid payment reference");
  return stripe(
    `payment_intents/${id}/cancel`,
    intent,
    { cancellation_reason: "abandoned", "expand[]": "latest_charge" },
    `dmcr-cancel-${id}`,
  );
}
const change = z.object({
  id: z.string(),
  created: z.number().int(),
  status: z.string(),
  amount: z.number().int().positive(),
  currency: z.string(),
  payment_intent: z.string(),
  charge: z.string(),
});
export async function adjustmentsFor(
  intentId: string,
  kind: "refunds" | "disputes",
) {
  if (!piId.test(intentId)) throw new Error("Invalid payment reference");
  const rows: z.infer<typeof change>[] = [];
  const params = new URLSearchParams({
    payment_intent: intentId,
    limit: "100",
  });
  for (;;) {
    const page = await stripe(
      `${kind}?${params}`,
      z.object({ data: z.array(change), has_more: z.boolean() }),
    );
    rows.push(...page.data);
    if (!page.has_more) return rows;
    if (!page.data.length) throw new Error("Incomplete adjustment results");
    params.set("starting_after", page.data[page.data.length - 1].id);
  }
}
