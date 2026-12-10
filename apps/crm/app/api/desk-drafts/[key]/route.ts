import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { quoteSchema } from "../../../../lib/model";
import { db, session } from "../../../../lib/server";
import { canDesk } from "../../../../lib/permissions";

type Params = { params: Promise<{ key: string }> };
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const bodySchema = z.object({
  anchor: z.string().max(2000),
  expected: z.uuid().nullable(),
  revision: z.uuid(),
  payload: z.object({
    // Working choices may temporarily differ from a saved F&I selection.
    draft: z.object({
      ...quoteSchema.shape,
      financeOptions: quoteSchema.shape.financeOptions.unwrap(),
      downPayments: quoteSchema.shape.downPayments.unwrap(),
    }),
    description: z.string().max(250),
    quickInventory: z.union([z.uuid(), z.literal("")]),
  }),
});
async function context({ params }: Params) {
  const s = await session(),
    { key } = await params;
  if (!s || !canDesk(s.role)) return null;
  const d = db();
  if (key !== "quick") {
    if (!z.uuid().safeParse(key).success) return null;
    const { data, error } = await d
      .from("dmcrm_opportunities")
      .select("status")
      .eq("org_id", s.org_id)
      .eq("id", key)
      .maybeSingle();
    if (error) throw error;
    if (!data || ["sold", "lost"].includes(data.status)) return null;
  }
  const scope = { org_id: s.org_id, user_id: s.user_id, draft_key: key };
  return { d, scope };
}
export async function GET(_: NextRequest, params: Params) {
  const ctx = await context(params);
  if (!ctx) return reply({ error: "Draft unavailable." }, 403);
  const { data, error } = await ctx.d
    .from("dmcrm_desk_drafts")
    .select("anchor,payload,revision")
    .match(ctx.scope)
    .maybeSingle();
  return error
    ? reply({ error: "Could not load draft." }, 503)
    : reply({ draft: data });
}
export async function PUT(req: NextRequest, params: Params) {
  if (req.headers.get("origin") !== req.nextUrl.origin) return reply({}, 403);
  if (Number(req.headers.get("content-length") || 0) > 75000)
    return reply({}, 413);
  const ctx = await context(params);
  if (!ctx) return reply({}, 403);
  const raw = await req.text();
  if (raw.length > 75000) return reply({}, 413);
  let parsed;
  try {
    parsed = bodySchema.safeParse(JSON.parse(raw));
  } catch {
    return reply({}, 400);
  }
  if (!parsed.success) return reply({}, 400);
  const { expected, ...values } = parsed.data;
  const table = ctx.d.from("dmcrm_desk_drafts");
  const result = expected
    ? await table
        .update({ ...values, updated_at: new Date().toISOString() })
        .match(ctx.scope)
        .eq("revision", expected)
        .select("revision")
        .maybeSingle()
    : await table
        .insert({ ...values, ...ctx.scope })
        .select("revision")
        .single();
  if (result.error?.code === "23505" || (!result.error && !result.data))
    return reply({}, 409);
  return result.error ? reply({}, 503) : reply({ revision: values.revision });
}
export async function DELETE(req: NextRequest, params: Params) {
  if (req.headers.get("origin") !== req.nextUrl.origin) return reply({}, 403);
  const ctx = await context(params);
  if (!ctx) return reply({}, 403);
  const revision = req.nextUrl.searchParams.get("revision");
  if (!z.uuid().safeParse(revision).success) return reply({}, 400);
  const { data, error } = await ctx.d
    .from("dmcrm_desk_drafts")
    .delete()
    .match(ctx.scope)
    .eq("revision", revision)
    .select("revision");
  if (error) return reply({}, 503);
  if (data?.length) return reply({});
  const check = await ctx.d
    .from("dmcrm_desk_drafts")
    .select("revision")
    .match(ctx.scope)
    .maybeSingle();
  return reply({}, check.error ? 503 : check.data ? 409 : 200);
}
