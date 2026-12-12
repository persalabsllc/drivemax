import "server-only";
import { z } from "zod";
import { db } from "./server";
import {
  collectionToday,
  loadCollectionAccount,
} from "./collection-feed-server";
import { serviceAccount } from "./collections";
import {
  adjustmentsFor,
  cancelUnconfirmed,
  approvedAccount,
  CollectionCardError,
  confirmDebit,
  createDebit,
  eligibleMethod,
  expireSetup,
  inspectDebit,
  loadDebit,
  loadSetup,
  methodFromStripe,
  openSetup,
  pendingApproval,
  processorLive,
  removeMethod,
  verifyProcessor,
  type AttemptIdentity,
  type CardIdentity,
  type CollectionIntent,
} from "./collection-processor";

const orgSale = (org: string, sale: string) => ({ org_id: org, sale_id: sale });
const cards = "dmcrm_collection_cards",
  attempts = "dmcrm_collection_card_attempts";
type Actor = { org_id: string; user_id: string };
type Card = CardIdentity & {
  status: string;
  session_id: string | null;
  customer_ref: string | null;
  method_ref: string | null;
  brand: string | null;
  cap_cents: number;
};
type Attempt = AttemptIdentity & {
  card_id: string;
  intent_id: string | null;
  status: string;
  review_reason: string | null;
  reviewed_at: string | null;
  created_at: string;
  created_by: string;
};
function result<T>(r: { data: T; error: unknown }): T {
  if (r.error)
    throw new CollectionCardError(
      "The account changed or another payment is pending. Refresh the account to verify its status.",
    );
  return r.data;
}
function required<T>(response: { data: T | null; error: unknown }): T {
  const data = result(response);
  if (data === null)
    throw new CollectionCardError("The record is unavailable.");
  return data;
}
async function getCard(org: string, id: string): Promise<Card> {
  return required<Card>(
    await db().from(cards).select("*").match({ org_id: org, id }).single(),
  );
}
async function getAttempt(org: string, id: string): Promise<Attempt> {
  return required<Attempt>(
    await db().from(attempts).select("*").match({ org_id: org, id }).single(),
  );
}
async function activeCard(org: string, sale: string): Promise<Card | null> {
  return result(
    await db()
      .from(cards)
      .select("*")
      .match(orgSale(org, sale))
      .in("status", ["setup", "active"])
      .maybeSingle(),
  );
}
async function checkedAccount(org: string, sale: string) {
  const a = await loadCollectionAccount(org, sale);
  if (!a)
    throw new CollectionCardError("This financed sale is unavailable.", 404);
  return a;
}
async function allowed(org: string, c?: Card) {
  const id = approvedAccount(org);
  if (
    !id ||
    (c && (c.processor_account !== id || c.livemode !== processorLive()))
  )
    throw new CollectionCardError(pendingApproval);
  if (!(await verifyProcessor(id, processorLive())))
    throw new CollectionCardError(
      "Stripe has disabled charges on the approved account.",
    );
  return id;
}
const messageFor = (status: string) =>
  ({
    paid: "Payment confirmed and posted to the installment ledger.",
    declined: "Debit declined. Arrange payment with the buyer.",
    action:
      "The issuer needs the buyer to authenticate. Arrange a new payment with the buyer.",
    canceled:
      "This installment attempt was canceled. Arrange payment with the buyer.",
    reserved:
      "Payment preparation is pending. Check status before accepting another payment.",
    submitted: "Awaiting confirmation from Stripe. Check this attempt again.",
    processing:
      "Stripe is processing this debit. The ledger will update after capture.",
  })[status] || "Check payment status.";
type Account = Awaited<ReturnType<typeof checkedAccount>>;
function schedule(a: Account) {
  if (
    a.hold ||
    a.receipts.length ||
    a.cashDownCollected === null ||
    a.cashDownCollected !== a.contractCashDown
  )
    throw new CollectionCardError(
      "Reconcile the account hold, unclassified receipts and contract cash down first.",
    );
  const today = collectionToday(),
    s = serviceAccount(a, today);
  if (s.pastDue > 0 || s.dueToday <= 0)
    throw new CollectionCardError(
      "The authorization covers one scheduled installment on its due date. Arrange other payments directly with the buyer.",
    );
  const scheduled = s.installments.find((i) => i.dueDate === today);
  if (!scheduled)
    throw new CollectionCardError("This is not a scheduled due date.");
  const amount = Math.round(100 * Math.min(s.dueToday, scheduled.scheduled));
  if (amount < 50 || amount > 99999999)
    throw new CollectionCardError(
      "The remaining installment is outside Stripe’s supported debit amount.",
    );
  return { today, amount };
}
export async function cardSummary(org: string, sale: string) {
  const a = await checkedAccount(org, sale);
  const [card, attemptRows, fileRows, cleanupRows] = await Promise.all([
    activeCard(org, sale),
    db()
      .from(attempts)
      .select("id,status,due_on,amount_cents,review_reason,reviewed_at")
      .match(orgSale(org, sale))
      .order("due_on", { ascending: false })
      .limit(5),
    db()
      .from("dmcrm_deal_files")
      .select("id,name,document_date")
      .match({ org_id: org, opportunity_id: a.opportunityId, kind: "signed" })
      .order("document_date", { ascending: false })
      .limit(100),
    db()
      .from(cards)
      .select("id")
      .match({ ...orgSale(org, sale), status: "revoked" })
      .is("detached_at", null)
      .limit(1),
  ]);
  const recent = required(attemptRows);
  const history = recent.map((v) => ({
    id: v.id,
    status: v.status,
    due: v.due_on,
    amountCents: v.amount_cents,
    message:
      v.review_reason && !v.reviewed_at
        ? v.review_reason
        : messageFor(v.status),
  }));
  return {
    approved: !!approvedAccount(org),
    vaultPending: required(cleanupRows).length > 0,
    card: card
      ? { status: card.status, brand: card.brand, last4: card.signed_last4 }
      : null,
    files: required(fileRows),
    history,
  };
}

export const cardCommand = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("enroll"),
      accountId: z.uuid(),
      fileId: z.uuid(),
      last4: z.string().regex(/^\d{4}$/),
      signedAndCopied: z.literal(true),
    })
    .strict(),
  z
    .object({
      action: z.literal("charge"),
      accountId: z.uuid(),
      dueDate: z.iso.date(),
      amountCents: z.number().int().min(50).max(99999999),
      revision: z.string().min(1).max(160),
    })
    .strict(),
  ...(["continue", "revoke", "check"] as const).map((action) =>
    z.object({ action: z.literal(action), accountId: z.uuid() }).strict(),
  ),
]);
function safeUrl(url: string | null) {
  if (!url || new URL(url).origin !== "https://checkout.stripe.com")
    throw new CollectionCardError("Stripe setup is unavailable.");
  return url;
}
async function refreshSetup(c: Card) {
  if (!c.session_id || !c.customer_ref)
    throw new CollectionCardError("Resume the setup to connect Stripe.");
  await verifyProcessor(c.processor_account, c.livemode);
  const s = await loadSetup(c.session_id);
  if (
    s.metadata.collection_authority !== c.id ||
    s.metadata.organization !== c.org_id ||
    s.metadata.sale !== c.sale_id ||
    s.customer !== c.customer_ref ||
    s.livemode !== c.livemode
  )
    throw new Error("Invalid setup binding");
  if (s.status === "open")
    return {
      message:
        "Have the buyer enter the authorized debit card on Stripe’s secure page.",
      url: safeUrl(s.url),
    };
  if (s.status === "expired") {
    result(
      await db()
        .from(cards)
        .update({ status: "ineligible", ended_at: new Date().toISOString() })
        .match({ id: c.id, status: "setup" }),
    );
    return {
      message:
        "Stripe setup expired. Use a newly signed authorization to enroll again.",
    };
  }
  const si = s.setup_intent;
  if (
    !si ||
    typeof si === "string" ||
    si.status !== "succeeded" ||
    si.usage !== "off_session" ||
    si.customer !== c.customer_ref ||
    !si.payment_method
  )
    throw new Error("Incomplete setup");
  const pm = si.payment_method;
  if (
    c.status === "revoked" ||
    c.status === "ineligible" ||
    approvedAccount(c.org_id) !== c.processor_account ||
    !eligibleMethod(c, s.customer, pm)
  ) {
    await removeMethod(pm.id, s.customer);
    result(
      await db()
        .from(cards)
        .update({ status: "ineligible", ended_at: new Date().toISOString() })
        .match({ id: c.id, status: "setup" }),
    );
    return {
      message:
        "This card is ineligible or its authority ended. Use the contract buyer’s named debit card with a newly signed authorization.",
    };
  }
  const updated = required(
    await db()
      .from(cards)
      .update({ status: "active", method_ref: pm.id, brand: pm.card!.brand })
      .match({ id: c.id, status: "setup" })
      .select("id"),
  );
  if (!updated.length && (await getCard(c.org_id, c.id)).status !== "active") {
    await removeMethod(pm.id, s.customer);
    return { message: "Card authority ended." };
  }
  return { message: "Debit card registered. No payment was taken." };
}
async function cleanupRevoked(c: Card) {
  await verifyProcessor(c.processor_account, c.livemode);
  if (c.session_id && c.customer_ref && !c.method_ref) {
    const s = await loadSetup(c.session_id);
    if (
      s.customer !== c.customer_ref ||
      s.metadata.collection_authority !== c.id ||
      s.livemode !== c.livemode
    )
      throw new Error("Invalid revoked session");
    if (s.status === "open") await expireSetup(s.id);
    if (s.status === "complete") await refreshSetup(c);
  }
  if (c.method_ref && c.customer_ref)
    await removeMethod(c.method_ref, c.customer_ref);
  result(
    await db()
      .from(cards)
      .update({ detached_at: new Date().toISOString() })
      .match({ org_id: c.org_id, id: c.id, status: "revoked" }),
  );
}
async function startSetup(c: Card, origin: string) {
  await allowed(c.org_id, c);
  if (c.session_id) return refreshSetup(c);
  const s = await openSetup(c, origin);
  if (s.metadata.collection_authority !== c.id || s.livemode !== c.livemode)
    throw new Error("Invalid setup response");
  result(
    await db()
      .from(cards)
      .update({ session_id: s.id, customer_ref: s.customer })
      .match({ id: c.id, status: "setup" })
      .select("id")
      .single(),
  );
  return {
    url: safeUrl(s.url),
    message: "Have the buyer enter the debit card on Stripe’s secure page.",
  };
}
async function applyIntent(a: Attempt, c: Card, p: CollectionIntent) {
  if (a.intent_id !== p.id || !c.method_ref || !c.customer_ref)
    throw new Error("Unknown attempt reference");
  const state = inspectDebit(
    a,
    { ...c, method_ref: c.method_ref, customer_ref: c.customer_ref },
    p,
  );
  if (state.status === "unconfirmed") return { message: messageFor(a.status) };
  const effective = state.status === "paid" ? easternDate(state.paidAt) : null;
  result(
    await db().rpc("dmcrm_finish_collection_debit", {
      p_org: a.org_id,
      p_attempt: a.id,
      p_intent: p.id,
      p_status: state.status,
      p_effective: effective,
    }),
  );
  return { message: messageFor(state.status) };
}
async function settle(a: Attempt) {
  const c = await getCard(a.org_id, a.card_id);
  await verifyProcessor(c.processor_account, c.livemode);
  if (!a.intent_id) return { message: messageFor(a.status) };
  let intent = await loadDebit(a.intent_id);
  // Recover a crash between the submission claim and Stripe confirmation. Never reconfirm on refresh.
  if (
    intent.status === "requires_confirmation" &&
    a.status === "submitted" &&
    Date.now() - Date.parse(a.created_at) > 120000
  ) {
    try {
      intent = await cancelUnconfirmed(intent.id);
    } catch {
      intent = await loadDebit(intent.id);
    }
  }
  return applyIntent(a, c, intent);
}
async function cancelReservation(a: Attempt) {
  // Only the unsubmitted state is eligible. A concurrent submission wins atomically.
  result(
    await db().rpc("dmcrm_abandon_unsubmitted_debit", {
      p_org: a.org_id,
      p_attempt: a.id,
    }),
  );
}
async function charge(
  actor: Actor,
  acct: Account,
  shown: { dueDate: string; amountCents: number; revision: string },
) {
  const scope = orgSale(actor.org_id, acct.id),
    { today, amount } = schedule(acct);
  if (
    shown.dueDate !== today ||
    shown.amountCents !== amount ||
    shown.revision !== acct.revision
  )
    throw new CollectionCardError(
      "The installment has changed. Refresh and review the current amount before charging.",
    );
  const prev: Attempt | null = result(
    await db()
      .from(attempts)
      .select("*")
      .match({ ...scope, due_on: today })
      .maybeSingle(),
  );
  if (prev && prev.status !== "reserved") return settle(prev);
  if (!prev && acct.cardPending)
    throw new CollectionCardError(
      "A previous debit or adjustment needs reconciliation.",
    );
  const c = await activeCard(actor.org_id, acct.id);
  if (!c || c.status !== "active" || !c.method_ref || !c.customer_ref)
    throw new CollectionCardError(
      "Enroll the buyer’s authorized debit card first.",
    );
  await allowed(actor.org_id, c);
  if (prev && (c.id !== prev.card_id || amount !== prev.amount_cents)) {
    await cancelReservation(prev);
    throw new CollectionCardError(
      "The original installment or authorization changed. Arrange payment with the buyer.",
    );
  }
  if (
    amount > c.cap_cents ||
    !eligibleMethod(c, c.customer_ref, await methodFromStripe(c.method_ref))
  )
    throw new CollectionCardError(
      "The card or amount does not match the signed authorization.",
    );
  const id =
    prev?.id ||
    result(
      await db().rpc("dmcrm_reserve_collection_debit", {
        p_org: actor.org_id,
        p_sale: acct.id,
        p_actor: actor.user_id,
        p_card: c.id,
        p_due: today,
        p_amount: amount,
        p_revision: acct.revision,
      }),
    );
  const a = prev || (await getAttempt(actor.org_id, id));
  const p = await createDebit(a, c.customer_ref, c.method_ref, c.brand!);
  if (
    inspectDebit(
      a,
      { ...c, method_ref: c.method_ref, customer_ref: c.customer_ref },
      p,
    ).status !== "unconfirmed"
  )
    throw new Error("Unexpected prepared intent");
  const claimed = result(
    await db().rpc("dmcrm_submit_collection_debit", {
      p_org: actor.org_id,
      p_attempt: a.id,
      p_intent: p.id,
      p_revision: acct.revision,
    }),
  );
  if (!claimed) return settle(await getAttempt(actor.org_id, id));
  return applyIntent(
    { ...a, intent_id: p.id, status: "submitted" },
    c,
    await confirmDebit(p.id, a.id),
  );
}

export async function runCardCommand(
  actor: Actor,
  cmd: z.infer<typeof cardCommand>,
  origin: string,
) {
  if (cmd.action === "revoke") {
    const rows = required(
      await db()
        .from(cards)
        .update({
          status: "revoked",
          ended_at: new Date().toISOString(),
          revoked_by: actor.user_id,
        })
        .match(orgSale(actor.org_id, cmd.accountId))
        .in("status", ["setup", "active"])
        .select("*")
        .returns<Card[]>(),
    );
    try {
      for (const card of rows) await cleanupRevoked(card);
    } catch {
      return {
        message:
          "Authority revoked. Future debits are blocked. Check status to retry vault removal.",
      };
    }
    return {
      message: "Authorization revoked. Future stored debits are blocked.",
    };
  }
  const a = await checkedAccount(actor.org_id, cmd.accountId);
  if (cmd.action === "charge") return charge(actor, a, cmd);
  const c = await activeCard(actor.org_id, a.id);
  if (cmd.action === "enroll") {
    if (a.hold || a.receipts.length || a.cardPending || !a.contract)
      throw new CollectionCardError(
        "Resolve the account hold before enrollment.",
      );
    const id = await allowed(actor.org_id);
    const consent = result(
      await db().rpc("dmcrm_create_collection_consent", {
        p_org: actor.org_id,
        p_sale: a.id,
        p_actor: actor.user_id,
        p_file: cmd.fileId,
        p_last4: cmd.last4,
        p_cap: Math.round(
          100 * Math.max(a.contract.regularPayment, a.contract.finalPayment),
        ),
        p_processor: id,
        p_live: processorLive(),
        p_revision: a.revision,
      }),
    );
    return startSetup(await getCard(actor.org_id, consent), origin);
  }
  if (cmd.action === "continue") {
    if (!c || c.status !== "setup")
      throw new CollectionCardError("No debit setup is pending.");
    return startSetup(c, origin);
  }
  const revoked = required(
    await db()
      .from(cards)
      .select("*")
      .match({ ...orgSale(actor.org_id, a.id), status: "revoked" })
      .is("detached_at", null)
      .limit(10)
      .returns<Card[]>(),
  );
  for (const card of revoked) await cleanupRevoked(card);
  const unresolved: Attempt[] = required(
    await db()
      .from(attempts)
      .select("*")
      .match(orgSale(actor.org_id, a.id))
      .not("review_reason", "is", null)
      .is("reviewed_at", null)
      .limit(10)
      .returns<Attempt[]>(),
  );
  for (const old of unresolved) await reconcileAdjustment(old);
  const pending: Attempt[] = required(
    await db()
      .from(attempts)
      .select("*")
      .match(orgSale(actor.org_id, a.id))
      .in("status", ["submitted", "reserved", "processing"])
      .limit(2),
  );
  if (pending.length) {
    const t = pending[0];
    if (
      t.status === "reserved" &&
      (t.due_on !== collectionToday() ||
        c?.status !== "active" ||
        a.hold ||
        a.receipts.length > 0 ||
        Date.now() - Date.parse(t.created_at) > 120000)
    ) {
      await cancelReservation(t);
      return {
        message:
          "The unsubmitted installment was closed. No debit was initiated.",
      };
    }
    return settle(t);
  }
  if (c?.status === "setup") return startSetup(c, origin);
  return { message: "Account status refreshed." };
}

export async function collectionWebhook(event: unknown) {
  const e = z
    .object({
      type: z.string(),
      data: z.object({
        object: z.object({
          id: z.string(),
          payment_intent: z.string().nullish(),
          metadata: z.record(z.string(), z.string()).nullish(),
        }),
      }),
    })
    .safeParse(event);
  if (!e.success) return;
  const {
      type,
      data: { object: o },
    } = e.data,
    m = o.metadata;
  if (
    type.startsWith("checkout.session.") &&
    m?.collection_authority &&
    z.uuid().safeParse(m.organization).success
  ) {
    const c = await getCard(m.organization, m.collection_authority);
    if (c.session_id !== o.id) throw new Error("Setup is pending binding");
    await refreshSetup(c);
  }
  if (
    type.startsWith("payment_intent.") &&
    m?.collection_attempt &&
    z.uuid().safeParse(m.organization).success
  ) {
    if (
      ![
        "payment_intent.succeeded",
        "payment_intent.processing",
        "payment_intent.payment_failed",
        "payment_intent.canceled",
        "payment_intent.requires_action",
      ].includes(type)
    )
      return;
    const a = await getAttempt(m.organization, m.collection_attempt);
    if (a.intent_id !== o.id) throw new Error("Debit is pending binding");
    await settle(a);
  }
  if (
    (type.startsWith("refund.") ||
      type.startsWith("charge.dispute.") ||
      type === "charge.refunded" ||
      type === "charge.refund.updated") &&
    o.payment_intent
  ) {
    const a: Attempt | null = result(
      await db()
        .from(attempts)
        .select("*")
        .eq("intent_id", o.payment_intent)
        .maybeSingle(),
    );
    if (a) await reconcileAdjustment(a);
  }
}

async function reconcileAdjustment(a: Attempt) {
  // Freeze quotes/charges first. Failure or a concurrent delivery leaves a visible hold.
  const reviewed = new Date().toISOString();
  const lease = crypto.randomUUID();
  const updates = await db()
    .from(attempts)
    .update({
      review_reason: "A Stripe refund or dispute is being reconciled.",
      reviewed_at: null,
      review_token: lease,
    })
    .match({ id: a.id, org_id: a.org_id });
  result(updates);
  const c = await getCard(a.org_id, a.card_id);
  await verifyProcessor(c.processor_account, c.livemode);
  if (!a.intent_id) throw new Error("Missing intent");
  const p = await loadDebit(a.intent_id);
  await applyIntent(a, c, p);
  if (!p.latest_charge || p.status !== "succeeded")
    throw new Error("Missing original capture");
  const [refunds, disputes] = await Promise.all([
    adjustmentsFor(p.id, "refunds"),
    adjustmentsFor(p.id, "disputes"),
  ]);
  let blocked = false;
  for (const adj of [...refunds, ...disputes]) {
    if (
      adj.payment_intent !== p.id ||
      adj.charge !== p.latest_charge.id ||
      adj.currency !== "usd" ||
      adj.amount > p.amount ||
      !/^(re|dp)_[A-Za-z0-9]+$/.test(adj.id)
    )
      throw new Error("Adjustment binding mismatch");
    const refund = adj.id.startsWith("re_");
    if (refund ? adj.status === "succeeded" : adj.status === "lost") {
      result(
        await db().rpc("dmcrm_post_debit_reversal", {
          p_org: a.org_id,
          p_attempt: a.id,
          p_ref: adj.id,
          p_amount: adj.amount,
          p_effective: easternDate(adj.created),
          p_note: refund ? "Confirmed Stripe refund" : "Stripe dispute lost",
        }),
      );
    } else if (
      !(
        refund ? ["failed", "canceled"] : ["won", "warning_closed", "prevented"]
      ).includes(adj.status)
    )
      blocked = true;
  }
  result(
    await db()
      .from(attempts)
      .update({
        review_reason: blocked
          ? "Stripe has an open refund or dispute. Review the payment in Stripe before quoting a payoff or taking a debit."
          : null,
        reviewed_at: blocked ? null : reviewed,
      })
      .match({ id: a.id, review_token: lease }),
  );
}
const easternDate = (seconds: number) =>
  collectionToday(new Date(seconds * 1000));
