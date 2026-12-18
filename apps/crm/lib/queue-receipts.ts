import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

type Session = { org_id: string; user_id: string };
// Ordinary alert reviews and personal queue dismissals have separate lifetimes.
const prefix = "queue:";
const queueKey = z.string().max(220).regex(
  /^(?:reply|facebook|chat|failed|website|lead|task|next_step|appointment|quote|funding|title|tag|service|money|prep):[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/,
);
export const queueChange = z.strictObject({
  key: queueKey,
  dismissed: z.boolean(),
});

export async function readQueueDismissals(
  client: SupabaseClient,
  session: Session,
): Promise<string[]> {
  const keys: string[] = [];
  const size = 1000;
  for (let start = 0; ; start += size) {
    const { data, error } = await client
      .from("dmcrm_attention_reads")
      .select("alert_key")
      .match({ org_id: session.org_id, actor: session.user_id })
      .like("alert_key", prefix + "%")
      .order("alert_key")
      .range(start, start + size - 1);
    if (error) throw new Error("Queue dismissals unavailable");
    for (const row of data) keys.push(row.alert_key.slice(prefix.length));
    if (data.length < size) return keys;
  }
}

export async function setQueueDismissed(
  client: SupabaseClient,
  session: Session,
  key: string,
  dismissed: boolean,
): Promise<void> {
  const receipt = {
    org_id: session.org_id,
    actor: session.user_id,
    alert_key: prefix + queueKey.parse(key),
  };
  const reads = client.from("dmcrm_attention_reads");
  const { error } = dismissed
    ? await reads.upsert(receipt, { ignoreDuplicates: true })
    : await reads.delete().match(receipt);
  if (error) throw new Error("Could not update your priority queue");
}
