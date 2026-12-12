import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { quoteSchema } from "./model";

// An operator can leave the pencil mid-edit, for example after clearing the
// term input (represented by 0). Proposal and contract validation runs when
// explicitly saving or issuing them, not while backing up the working fields.
const number = z.number().finite();
const term = quoteSchema.shape.financeOptions.unwrap().element.extend({
  apr: number,
  months: number,
});
export const deskDraftWriteSchema = z
  .object({
    anchor: z.string().max(2000),
    expected: z.uuid().nullable(),
    revision: z.uuid(),
    payload: z.object({
      draft: z.object({
        ...quoteSchema.shape,
        financeOptions: z.array(term).length(3),
        downPayments: z.array(number).length(3),
        price: number,
        apr: number,
        months: number,
        downPayment: number,
        daysToFirstPayment: number.optional(),
        rebateAmount: number.optional(),
        docFee: number,
        titleFee: number,
        tradeAllowance: number,
        payoff: number,
        acv: number,
        recon: number,
        tax: number,
        addOns: number.optional(),
        otherTaxes: number.optional(),
      }),
      description: z.string().max(250),
      quickInventory: z.union([z.uuid(), z.literal("")]),
      quickConversionId: z.uuid().optional(),
    }),
  })
  .refine((write) => write.revision !== write.expected);

type Scope = { org_id: string; user_id: string; draft_key: string };
export async function writeDeskDraft(
  client: SupabaseClient,
  scope: Scope,
  { expected, ...record }: z.infer<typeof deskDraftWriteSchema>,
) {
  const drafts = client.from("dmcrm_desk_drafts");
  const result = expected
    ? await drafts
        .update({ ...record, updated_at: new Date().toISOString() })
        .match(scope)
        .eq("revision", expected)
        .select("revision")
        .maybeSingle()
    : await drafts
        .insert({ ...record, ...scope })
        .select("revision")
        .single();
  if (!result.error && result.data) return 200;
  if (result.error?.code === "42501") return 403;
  if (result.error && result.error.code !== "23505") return 503;

  // A lost response is indistinguishable from a concurrent edit until the
  // scoped revision *and* its contents match the request we retried.
  const current = await drafts
    .select("anchor,payload")
    .match(scope)
    .eq("revision", record.revision)
    .maybeSingle();
  if (current.error) return 503;
  return current.data?.anchor === record.anchor &&
    isDeepStrictEqual(current.data.payload, record.payload)
    ? 200
    : 409;
}
