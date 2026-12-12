import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  deskDraftWriteSchema,
  writeDeskDraft,
} from "../../../../lib/desk-draft-write";
import { limitedBody } from "../../../../lib/webhook-security";
import { db, session } from "../../../../lib/server";
import { canDesk } from "../../../../lib/permissions";

type Params = { params: Promise<{ key: string }> };
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
async function context(req: NextRequest, { params }: Params) {
  const s = await session(),
    { key } = await params;
  if (!s || !canDesk(s.role)) return null;
  const requestedScope = req.headers.get("x-desk-draft-scope");
  if (requestedScope !== null && requestedScope !== s.org_id + "/" + s.user_id)
    return null;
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
export async function GET(req: NextRequest, params: Params) {
  const ctx = await context(req, params);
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
  const ctx = await context(req, params);
  if (!ctx) return reply({}, 403);
  let parsed;
  try {
    const body = await limitedBody(req, 200_000);
    parsed = deskDraftWriteSchema.safeParse(JSON.parse(body.toString("utf8")));
  } catch (err) {
    return reply(
      {},
      err instanceof Error && err.message === "too_large" ? 413 : 400,
    );
  }
  if (!parsed.success) return reply({}, 400);
  const status = await writeDeskDraft(ctx.d, ctx.scope, parsed.data);
  return status === 200
    ? reply({ revision: parsed.data.revision })
    : reply({}, status);
}
export async function DELETE(req: NextRequest, params: Params) {
  if (req.headers.get("origin") !== req.nextUrl.origin) return reply({}, 403);
  const ctx = await context(req, params);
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
