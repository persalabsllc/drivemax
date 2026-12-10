import { createPublicKey, verify } from "node:crypto";
export const smsOrg = "d5a1c100-0000-4000-8000-000000000001";
export function smsConnection(org: string) {
  const number = process.env.TELNYX_PHONE_NUMBER ?? "";
  const configured =
    org === smsOrg &&
    process.env.VERCEL_ENV === "production" &&
    /^\+1\d{10}$/.test(number) &&
    !!process.env.TELNYX_API_KEY &&
    !!process.env.TELNYX_MESSAGING_PROFILE_ID &&
    Buffer.from(process.env.TELNYX_PUBLIC_KEY ?? "", "base64").length === 32;
  return { configured, sender: configured ? number : "" };
}
export function verifySmsEvent(
  body: string,
  signature: string | null,
  timestamp: string | null,
  publicKey: string,
  now = Date.now(),
) {
  if (
    !signature ||
    !timestamp ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(now / 1000 - Number(timestamp)) > 300
  )
    return false;
  try {
    const bytes = Buffer.from(publicKey, "base64"),
      sig = Buffer.from(signature, "base64");
    if (bytes.length !== 32 || sig.length !== 64) return false;
    const key = createPublicKey({
      key: Buffer.concat([
        Buffer.from("302a300506032b6570032100", "hex"),
        bytes,
      ]),
      format: "der",
      type: "spki",
    });
    return verify(null, Buffer.from(timestamp + "|" + body), key, sig);
  } catch {
    return false;
  }
}
export function smsDeliveryState(value: string) {
  if (value === "delivered") return "delivered";
  if (
    [
      "sending_failed",
      "delivery_failed",
      "expired",
      "rejected",
      "failed",
    ].includes(value)
  )
    return "failed";
  if (["sent", "delivery_unconfirmed"].includes(value)) return "sent";
  return "queued";
}
