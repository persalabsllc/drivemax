import { z } from "zod";
import {
  collectionToday,
  loadCollectionAccount,
} from "../../../../lib/collection-feed-server";
import { collectionNeedsReview } from "../../../../lib/collection-customer-print";
import { serviceAccount } from "../../../../lib/collections";
import { canManage } from "../../../../lib/permissions";
import { db, session } from "../../../../lib/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers });
const common = {
  accountId: z.uuid(),
  requestId: z.uuid(),
  revision: z.string().regex(/^[a-f0-9]{32}$/),
};
const note = z.string().trim().max(1000);
const command = z.discriminatedUnion("action", [
  z
    .object({
      ...common,
      action: z.literal("record"),
      kind: z.enum(["payment", "extra", "payoff"]),
      amount: z
        .number()
        .positive()
        .max(1000000)
        .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 0.000001),
      date: z.iso.date(),
      method: z.enum([
        "Cash",
        "Check",
        "ACH",
        "Wire",
        "Other",
        "External debit",
      ]),
      reference: z.string().trim().min(1).max(250),
      note: note.default(""),
    })
    .strict(),
  z
    .object({
      ...common,
      action: z.literal("reverse"),
      entryId: z.uuid(),
      date: z.iso.date(),
      note: note.min(3),
    })
    .strict(),
  z
    .object({
      ...common,
      action: z.literal("classify"),
      receiptId: z.uuid(),
      classification: z.enum(["payment", "down", "other"]),
      note: note.default(""),
    })
    .strict(),
  z.object({ ...common, action: z.literal("hold"), note }).strict(),
]);

export async function POST(req: Request) {
  try {
    const actor = await session();
    if (!actor) return json({ error: "Sign in to update Collections." }, 401);
    if (!canManage(actor.role))
      return json({ error: "Collections management access required." }, 403);
    const parsed = command.safeParse(await req.json().catch(() => null));
    if (!parsed.success)
      return json(
        { error: "Review the date, amount, reference and correction details." },
        400,
      );
    const c = parsed.data;
    const client = db();
    const prior = await client
      .from("dmcrm_collection_commands")
      .select("id")
      .match({ org_id: actor.org_id, id: c.requestId })
      .maybeSingle();
    if (prior.error) throw new Error();
    // The RPC revalidates the exact stored command and actor for a retry, even
    // if the prior success changed the balance or a sale has since unwound.
    if (!prior.data) {
      const a = await loadCollectionAccount(actor.org_id, c.accountId);
      if (!a)
        return json(
          {
            error:
              "An active sale with a matching issued contract and reconciled history is required.",
          },
          409,
        );
      if (a.revision !== c.revision)
        return json(
          { error: "Account changed. Refresh and review the figures." },
          409,
        );
      if (c.action === "record" || c.action === "reverse") {
        if (c.date < a.contract.purchaseDate || c.date > collectionToday())
          return json({ error: "Use a date between purchase and today." }, 400);
        if (a.cardPending)
          return json(
            {
              error:
                "Reconcile the pending card activity before posting a payment correction or receipt.",
            },
            409,
          );
      }
      if (c.action === "record") {
        const b = serviceAccount(a, c.date);
        if (
          (c.kind === "payoff" ||
            Math.round(c.amount * 100) >= Math.round(b.payoff * 100)) &&
          (collectionNeedsReview(a) || a.entries.some((e) => e.date > c.date))
        ) {
          return json(
            {
              error:
                "Reconcile all holds, receipts and later activity before posting a payoff.",
            },
            409,
          );
        }
        if (
          b.payoff <= 0 ||
          (c.kind === "payoff"
            ? Math.round(c.amount * 100) !== Math.round(b.payoff * 100)
            : c.amount > b.payoff)
        ) {
          return json(
            {
              error:
                "Review the payment against the payoff for its effective date. Use the exact quoted amount for a payoff.",
            },
            409,
          );
        }
        if (
          c.kind !== "payoff" &&
          a.entries.some(
            (e) =>
              e.kind === "payoff" &&
              e.date >= c.date &&
              !a.entries.some((r) => r.reversesId === e.id),
          )
        ) {
          return json(
            {
              error:
                "Correct the later payoff before changing its payment history.",
            },
            409,
          );
        }
      }
      if (c.action === "classify" && a.cardPending)
        return json(
          {
            error:
              "Reconcile the pending card activity before reallocating a receipt.",
          },
          409,
        );
      if (
        c.action === "classify" &&
        a.duplicateReceiptIds.includes(c.receiptId) &&
        c.classification !== "other"
      ) {
        return json(
          {
            error:
              "Reverse the matching manual payment first, or mark this receipt as already accounted for (other).",
          },
          409,
        );
      }
      if (
        c.action === "classify" &&
        ![...a.receipts, ...a.classifiedReceipts].some(
          (r) => r.id === c.receiptId,
        )
      ) {
        return json(
          { error: "Select an original Business Office receipt on this sale." },
          400,
        );
      }
    }
    const { error } = await client.rpc("dmcrm_collection_command", {
      p_org: actor.org_id,
      p_actor: actor.user_id,
      p_command: c,
    });
    if (error) {
      if (error.code === "42501")
        return json({ error: "Collections management access required." }, 403);
      if (error.code === "23505")
        return json(
          {
            error:
              "That receipt reference is already posted. Refresh the account.",
          },
          409,
        );
      if (error.code === "40001" || error.code === "22023")
        return json({ error: error.message }, 409);
      throw new Error();
    }
    return json({ ok: true, id: c.requestId });
  } catch {
    return json(
      {
        error:
          "Collections could not confirm this request. Refresh the account before retrying.",
      },
      503,
    );
  }
}
