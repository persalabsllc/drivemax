import { z } from "zod";
import { db, session } from "../../../../lib/server";
import { smsConnection } from "../../../../lib/telnyx";
const input = z.object({
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
});
const json = (o: unknown, status = 200) =>
  Response.json(o, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return json({ error: "Invalid request origin." }, 403);
  const s = await session();
  if (!s) return json({ error: "Sign in again." }, 401);
  const connection = smsConnection(s.org_id);
  if (!connection.configured)
    return json(
      { error: "Text delivery is not configured. The draft is saved." },
      503,
    );
  const raw = await request.text();
  if (raw.length > 500) return json({ error: "Request too large." }, 413);
  let data;
  try {
    data = input.safeParse(JSON.parse(raw));
  } catch {
    return json({ error: "Choose a saved text draft." }, 400);
  }
  if (!data.success) return json({ error: "Choose a saved text draft." }, 400);
  const { id, revision } = data.data;
  const database = db();
  const claim = await database.rpc("dmcrm_claim_sms", {
    p_org: s.org_id,
    p_actor: s.user_id,
    p_id: id,
    p_revision: revision,
  });
  if (claim.error)
    return json(
      {
        error:
          claim.error.code === "P0001"
            ? claim.error.message
            : "Text unavailable.",
      },
      claim.error.code === "42501" ? 403 : 409,
    );
  if (!claim.data.claimed) return json({ status: claim.data.status });
  const result = (status: string, provider: string | null, error: string) =>
    database.rpc("dmcrm_record_sms_result", {
      p_org: s.org_id,
      p_id: id,
      p_provider: provider,
      p_recipient: claim.data.to,
      p_status: status,
      p_error: error,
    });
  try {
    const response = await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.TELNYX_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: connection.sender,
        to: claim.data.to,
        messaging_profile_id: process.env.TELNYX_MESSAGING_PROFILE_ID,
        text: claim.data.body,
        tags: ["dmcrm-" + id],
        use_profile_webhooks: true,
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      if (response.status >= 500) throw Error("Unconfirmed");
      await result(
        "failed",
        null,
        "Provider rejected this message (HTTP " + response.status + ").",
      );
      return json(
        {
          error:
            "The messaging provider rejected this text. Open the thread for its status.",
        },
        409,
      );
    }
    const payload = await response.json();
    if (!payload.data?.id) throw Error("Unconfirmed");
    await result("queued", payload.data.id, "");
    return json({ status: "queued" }, 202);
  } catch {
    // A network failure may occur after the provider accepted the message.
    // Keep the unique claim and reconcile via its signed, tagged status webhook.
    await result(
      "queued",
      null,
      "Submission unconfirmed. Check the provider before retrying.",
    );
    return json(
      {
        error:
          "Submission is unconfirmed. Check this text's delivery status before retrying.",
      },
      503,
    );
  }
}
