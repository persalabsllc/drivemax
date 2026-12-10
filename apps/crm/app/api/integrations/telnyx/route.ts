import { z } from "zod";
import { db } from "../../../../lib/server";
import {
  smsOrg,
  smsConnection,
  smsDeliveryState,
  verifySmsEvent,
} from "../../../../lib/telnyx";

const eventSchema = z.object({
  data: z.object({
    event_type: z.string(),
    occurred_at: z.iso.datetime({ offset: true }),
    payload: z.object({
      id: z.string().min(1).max(180),
      messaging_profile_id: z.string(),
      from: z.object({ phone_number: z.string() }),
      to: z.array(
        z.object({ phone_number: z.string(), status: z.string().optional() }),
      ),
      text: z.string().nullable().optional(),
      tags: z.array(z.string()).optional(),
      errors: z.array(z.object({ code: z.string().optional() })).optional(),
    }),
  }),
});
export async function POST(request: Request) {
  const connection = smsConnection(smsOrg);
  if (!connection.configured) return new Response(null, { status: 503 });
  if (Number(request.headers.get("content-length")) > 100000)
    return new Response(null, { status: 413 });
  const raw = await request.text();
  if (raw.length > 100000) return new Response(null, { status: 413 });
  if (
    !verifySmsEvent(
      raw,
      request.headers.get("telnyx-signature-ed25519"),
      request.headers.get("telnyx-timestamp"),
      process.env.TELNYX_PUBLIC_KEY!,
    )
  )
    return new Response(null, { status: 401 });
  let parsed;
  try {
    parsed = eventSchema.safeParse(JSON.parse(raw));
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!parsed.success) return new Response(null, { status: 400 });
  const { event_type, occurred_at, payload } = parsed.data.data;
  if (payload.messaging_profile_id !== process.env.TELNYX_MESSAGING_PROFILE_ID)
    return new Response(null, { status: 204 });
  let result;
  if (
    event_type === "message.received" &&
    payload.to.some((t) => t.phone_number === connection.sender)
  ) {
    result = await db().rpc("dmcrm_receive_sms", {
      p_org: smsOrg,
      p_provider: payload.id,
      p_from: payload.from.phone_number,
      p_text: payload.text?.trim() || "[Attachment received]",
      p_at: occurred_at,
    });
  } else if (
    ["message.sent", "message.finalized"].includes(event_type) &&
    payload.from.phone_number === connection.sender &&
    payload.to[0]
  ) {
    const reference = payload.tags
      ?.find((t) => t.startsWith("dmcrm-"))
      ?.slice(6);
    const id = z.uuid().safeParse(reference);
    const status = smsDeliveryState(
      payload.to[0].status ??
        (event_type === "message.sent" ? "sent" : "queued"),
    );
    result = await db().rpc("dmcrm_record_sms_result", {
      p_org: smsOrg,
      p_id: id.success ? id.data : null,
      p_provider: payload.id,
      p_recipient: payload.to[0].phone_number,
      p_status: status,
      p_error:
        status === "failed"
          ? "Carrier delivery failed" +
            (payload.errors?.[0]?.code
              ? " (" + payload.errors[0].code + ")"
              : "")
          : "",
    });
  }
  return new Response(null, { status: result?.error ? 503 : 204 });
}
