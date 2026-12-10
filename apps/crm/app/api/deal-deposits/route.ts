import { db, session } from "../../../lib/server";
import { limitedBody } from "../../../lib/webhook-security";
import { z } from "zod";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const receive = z
  .object({
    id: z.uuid(),
    opportunity_id: z.uuid(),
    method: z.enum(["Cash", "Check"]),
    date: z.iso.date(),
    amount_cents: z.number().int().positive().max(100_000_000),
    reference: z.string().trim().min(1).max(250),
  })
  .strict();
const returned = receive
  .omit({ method: true })
  .extend({ deposit_id: z.uuid(), note: z.string().trim().min(3).max(500) })
  .strict();
const schema = z.union([receive, returned]);
export async function GET(request: Request) {
  try {
    const actor = await session();
    if (!actor) return json({ error: "Sign in again." }, 401);
    const oid = new URL(request.url).searchParams.get("opportunity");
    if (!z.uuid().safeParse(oid).success)
      return json({ error: "Select a deal." }, 400);
    const client = db();
    let query = client
      .from("dmcrm_opportunities")
      .select("id")
      .eq("org_id", actor.org_id)
      .eq("id", oid!);
    if (actor.role === "sales") query = query.eq("assigned_to", actor.staff_id);
    const op = await query.maybeSingle();
    if (op.error) throw Error();
    if (!op.data) return json({ error: "Deal unavailable." }, 404);
    const out = await client.rpc("dmcrm_deal_deposit_history", {
      p_org: actor.org_id,
      p_actor: actor.user_id,
      p_opportunity: oid,
    });
    if (out.error) throw Error();
    return json(out.data);
  } catch {
    return json({ error: "Unable to read deposits." }, 503);
  }
}
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return json({ error: "Invalid request origin." }, 403);
  try {
    const actor = await session();
    if (!actor) return json({ error: "Sign in again." }, 401);
    const parsed = schema.safeParse(
      JSON.parse((await limitedBody(request, 5000)).toString("utf8")),
    );
    if (!parsed.success)
      return json({ error: parsed.error.issues[0].message }, 400);
    const result = await db().rpc(
      "deposit_id" in parsed.data
        ? "dmcrm_return_store_deposit"
        : "dmcrm_collect_store_deposit",
      { p_org: actor.org_id, p_actor: actor.user_id, p_data: parsed.data },
    );
    if (result.error)
      return json(
        {
          error:
            result.error.code === "P0001"
              ? result.error.message
              : result.error.code === "23505"
                ? "This receipt reference already exists."
                : "Unable to record this deposit.",
        },
        result.error.code === "42501" ? 403 : 409,
      );
    return json({ ok: true, id: result.data });
  } catch (e) {
    return json(
      {
        error:
          e instanceof SyntaxError
            ? "Invalid request."
            : "Unable to confirm the deposit. Reopen this deal before trying again.",
      },
      e instanceof SyntaxError ? 400 : 503,
    );
  }
}
