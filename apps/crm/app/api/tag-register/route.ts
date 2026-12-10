import { NextRequest } from "next/server";
import { db, session } from "../../../lib/server";
import { canManage } from "../../../lib/permissions";
import { tagAction, tagNumbers } from "../../../lib/tag-register";
const reply = (v: unknown, status = 200) =>
  Response.json(v, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function GET() {
  const s = await session();
  if (!s || !canManage(s.role))
    return reply({ error: "Manager access required." }, 403);
  const items = [];
  for (let start = 0; ; start += 1000) {
    const { data, error } = await db()
      .from("dmcrm_tag_stock")
      .select("id,number,received_on,state,case_id,note,voided_on,void_reason")
      .eq("org_id", s.org_id)
      .order("number")
      .range(start, start + 999);
    if (error) return reply({ error: "Tag register unavailable." }, 503);
    items.push(...data);
    if (data.length < 1000) break;
  }
  return reply({ items });
}
export async function POST(req: NextRequest) {
  if (req.headers.get("origin") !== req.nextUrl.origin)
    return reply({ error: "Invalid origin." }, 403);
  const s = await session();
  if (!s || !canManage(s.role))
    return reply({ error: "Manager access required." }, 403);
  const raw = await req.text();
  if (raw.length > 2500) return reply({ error: "Request too large." }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply({ error: "Invalid request." }, 400);
  }
  const parsed = tagAction.safeParse(body);
  if (!parsed.success)
    return reply({ error: parsed.error.issues[0].message }, 400);
  try {
    const v = parsed.data,
      numbers = tagNumbers(v.first, v.last);
    const { error } = await db().rpc("dmcrm_tag_stock_action", {
      p_org: s.org_id,
      p_actor: s.user_id,
      p_action: v.action,
      p_numbers: numbers,
      p_date: v.date,
      p_note: v.note,
    });
    if (error)
      return reply(
        {
          error:
            error.code === "23505"
              ? "A serial is already in the register. No tags were changed."
              : "Check the received date, serials, stock status and void reason.",
        },
        409,
      );
    return reply({ ok: true });
  } catch (e) {
    return reply(
      { error: e instanceof Error ? e.message : "Invalid serial range." },
      400,
    );
  }
}
