import { db, session } from "../../../lib/server";
import { officeCommand, type OfficeData } from "../../../lib/business-office";
import { canManage } from "../../../lib/permissions";
import { limitedBody } from "../../../lib/webhook-security";

export const dynamic = "force-dynamic";
const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function GET() {
  try {
    const actor = await session();
    if (!actor) return json({ error: "Sign in again." }, 401);
    if (!canManage(actor.role))
      return json({ error: "Manager access required." }, 403);
    const client = db(),
      owner = actor.role === "owner";
    // Stable pagination prevents PostgREST's per-request row cap from understating a close.
    async function rows(
      table: string,
      columns: string,
      sort: string,
      filter?: "paid" | "credits" | "active",
    ) {
      const result: unknown[] = [];
      for (let offset = 0; ; offset += 500) {
        let q = client
          .from("dmcrm_" + table)
          .select(columns)
          .eq("org_id", actor!.org_id);
        if (filter === "paid") q = q.eq("status", "paid").eq("livemode", true);
        if (filter === "active") q = q.is("released_on", null);
        if (filter === "credits") q = q.not("card_payment_id", "is", null);
        const page = await q.order(sort).range(offset, offset + 499);
        if (page.error) throw Error("Office data unavailable");
        result.push(...page.data);
        if (page.data.length < 500) return result;
      }
    }
    const [
      payments,
      matches,
      credits,
      accounts,
      closes,
      checks,
      payroll,
      settlements,
      bankDeposits,
      bankItems,
    ] = await Promise.all([
      rows(
        "card_payments",
        "id,opportunity_id,payer_name,stock_number,amount_cents,paid_at",
        "id",
        "paid",
      ),
      rows("manual_card_matches", "payment_id,receipt_id", "payment_id"),
      rows("money_entries", "id,card_payment_id", "id", "credits"),
      owner ? rows("check_accounts", "id,name", "id") : [],
      owner
        ? rows(
            "cash_closes",
            "id,account_id,as_of,bank_cents,committed_cents,reserve_cents,note,created_at",
            "id",
          )
        : [],
      owner
        ? rows(
            "checks",
            "id,account_id,check_number,payee,amount_cents,check_date,printed_at,voided_at,status,revision,cleared_on,bank_reference,linked_stock,obligation",
            "id",
          )
        : [],
      owner
        ? rows(
            "payroll_entries",
            "id,staff_id,kind,amount_cents,paid_on,reference,reversal_of",
            "id",
          )
        : [],
      rows(
        "funding_settlements",
        "id,sale_id,as_of,principal_cents,reserve_cents,fees_cents,received_cents,reference,note",
        "id",
      ),
      owner
        ? rows(
            "bank_deposits",
            "id,account_id,deposited_on,statement_cents,fees_cents,gross_cents,reference,note,reversed_on",
            "id",
          )
        : [],
      owner
        ? rows(
            "bank_deposit_items",
            "receipt_id,deposit_id",
            "receipt_id",
            "active",
          )
        : [],
    ]);
    return json({
      payments,
      matches,
      credits,
      accounts,
      closes,
      checks,
      payroll,
      settlements,
      bankDeposits,
      bankItems,
    } as OfficeData);
  } catch {
    return json({ error: "Unable to read business office records." }, 503);
  }
}
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return json({ error: "Invalid request origin." }, 403);
  try {
    const actor = await session();
    if (!actor) return json({ error: "Sign in again." }, 401);
    if (!canManage(actor.role))
      return json({ error: "Manager access required." }, 403);
    const raw = await limitedBody(request, 6000);
    const parsed = officeCommand.safeParse(JSON.parse(raw.toString("utf8")));
    if (!parsed.success)
      return json({ error: parsed.error.issues[0].message }, 400);
    if (
      [
        "cash_close",
        "check_match",
        "payroll",
        "bank_deposit",
        "undo_office_entry",
      ].includes(parsed.data.action) &&
      actor.role !== "owner"
    )
      return json({ error: "Owner access required." }, 403);
    const client = db();
    if (parsed.data.action === "funding_settlement") {
      const held = await client.from("dmcrm_sales").select("id")
        .eq("org_id", actor.org_id).eq("id", parsed.data.sale_id)
        .eq("snapshot->quote->values->>mode", "finance")
        .eq("snapshot->quote->values->>financingSource", "drive-max").maybeSingle();
      if (held.error) return json({ error: "Unable to verify the sale’s funding source." }, 503);
      if (held.data) return json({ error: "Drive Max holds this contract. No outside lender settlement is due." }, 409);
    }
    const result = await client.rpc("dmcrm_office_command", {
      p_org: actor.org_id,
      p_actor: actor.user_id,
      p_data: parsed.data,
    });
    if (result.error) {
      const message =
        result.error.code === "P0001"
          ? result.error.message
          : result.error.code === "23505"
            ? "This transaction already has a matching record."
            : "Verify the records and amounts before retrying.";
      return json({ error: message }, 409);
    }
    return json({ ok: true });
  } catch (e) {
    return json(
      {
        error:
          e instanceof SyntaxError
            ? "Invalid request."
            : "Unable to confirm the entry. Reopen it before retrying.",
      },
      e instanceof SyntaxError ? 400 : 503,
    );
  }
}
