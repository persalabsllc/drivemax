import { NextRequest } from "next/server";
import { z } from "zod";
import { db, session } from "../../../lib/server";
import { guideRequest } from "../../../lib/buyers-guide";
import { canDesk, canManage } from "../../../lib/permissions";

const reply = (v: unknown, status = 200) =>
  Response.json(v, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function GET(req: NextRequest) {
  const s = await session();
  if (!s) return reply({ error: "Sign in required." }, 401);
  const target = z
    .object({ scope: z.enum(["stock", "deal"]), id: z.uuid() })
    .safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!target.success)
    return reply({ error: "Choose a stock unit or deal." }, 400);
  const { scope, id } = target.data;
  const d = db();
  if (scope === "stock") {
    const { data, error } = await d
      .from("dmcrm_inventory")
      .select("guide_terms,guide_revision")
      .eq("org_id", s.org_id)
      .eq("id", id)
      .maybeSingle();
    return error
      ? reply({ error: "Stock guide unavailable." }, 503)
      : data
        ? reply({ terms: data.guide_terms, revision: data.guide_revision })
        : reply({ error: "Vehicle unavailable." }, 404);
  }
  let query = d
    .from("dmcrm_opportunities")
    .select("guide_terms,guide_revision,inventory_id,status")
    .eq("org_id", s.org_id)
    .eq("id", id);
  if (!canDesk(s.role)) query = query.eq("assigned_to", s.staff_id);
  const { data, error } = await query.maybeSingle();
  if (error || !data)
    return reply({ error: "Deal guide unavailable." }, error ? 503 : 404);
  if (
    data.guide_terms ||
    !data.inventory_id ||
    ["sold", "lost"].includes(data.status)
  )
    return reply({ terms: data.guide_terms, revision: data.guide_revision });
  const stock = await d
    .from("dmcrm_inventory")
    .select("guide_terms")
    .eq("org_id", s.org_id)
    .eq("id", data.inventory_id)
    .maybeSingle();
  return stock.error
    ? reply({ error: "Vehicle guide unavailable." }, 503)
    : reply({
        terms: stock.data?.guide_terms ?? null,
        revision: data.guide_revision,
      });
}
export async function POST(req: NextRequest) {
  if (req.headers.get("origin") !== req.nextUrl.origin)
    return reply({ error: "Invalid origin." }, 403);
  const s = await session();
  if (!s) return reply({ error: "Sign in required." }, 401);
  const body = await req.text();
  if (body.length > 6000) return reply({ error: "Request too large." }, 413);
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return reply({ error: "Invalid request." }, 400);
  }
  const v = guideRequest.safeParse(raw);
  if (!v.success) return reply({ error: v.error.issues[0].message }, 400);
  if (!(v.data.scope === "stock" ? canManage(s.role) : canDesk(s.role)))
    return reply({ error: "A manager must review these terms." }, 403);
  const { error } = await db().rpc("dmcrm_save_guide_terms", {
    p_org: s.org_id,
    p_actor: s.user_id,
    p_values: v.data,
  });
  if (error)
    return reply(
      {
        error:
          error.code === "40001"
            ? "Terms changed. Close and reopen to review the latest version."
            : error.code === "P0001"
              ? "Only an available stock unit or an open deal can be updated."
              : "Unable to save the Guide.",
      },
      error.code === "40001" ? 409 : 400,
    );
  return reply({ ok: true });
}
