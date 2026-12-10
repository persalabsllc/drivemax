import { z } from "zod";
import { db, session } from "../../../../lib/server";
const schema = z.object({
  customer: z.uuid(),
  action: z.enum(["allow", "stop", "status"]),
  evidence: z.string().max(300).optional(),
});
const json = (v: unknown, status = 200) =>
  Response.json(v, { status, headers: { "Cache-Control": "no-store" } });
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return json({ error: "Invalid origin" }, 403);
  const s = await session();
  if (!s) return json({ error: "Sign in again" }, 401);
  const raw = await request.text();
  if (raw.length > 1200) return json({ error: "Request too large" }, 413);
  let body;
  try {
    body = schema.safeParse(JSON.parse(raw));
  } catch {
    return json({ error: "Invalid request" }, 400);
  }
  if (!body.success) return json({ error: "Invalid preference" }, 400);
  const result = await db().rpc("dmcrm_sms_permission", {
    p_org: s.org_id,
    p_actor: s.user_id,
    p_customer: body.data.customer,
    p_action: body.data.action,
    p_evidence: body.data.evidence ?? "",
  });
  return result.error
    ? json(
        {
          error:
            result.error.code === "P0001"
              ? result.error.message
              : "Customer unavailable",
        },
        result.error.code === "42501" ? 403 : 409,
      )
    : json(result.data);
}
