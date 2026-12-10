import { z } from "zod";
import { db, session } from "../../../lib/server";
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return Response.json({ error: "Invalid origin" }, { status: 403 });
  const s = await session();
  if (!s) return Response.json({ error: "Sign in again." }, { status: 401 });
  const raw = await request.text();
  if (raw.length > 400)
    return Response.json({ error: "Request too large" }, { status: 413 });
  let parsed;
  try {
    parsed = z
      .object({ id: z.uuid(), split: z.boolean() })
      .safeParse(JSON.parse(raw));
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  if (!parsed.success)
    return Response.json({ error: "Invalid request" }, { status: 400 });
  const r = await db().rpc("dmcrm_review_repeat_inquiry", {
    p_org: s.org_id,
    p_actor: s.user_id,
    p_id: parsed.data.id,
    p_split: parsed.data.split,
  });
  if (r.error)
    return Response.json(
      {
        error: "This inquiry could not be changed. Refresh and check its deal.",
      },
      { status: r.error.code === "42501" ? 403 : 409 },
    );
  return Response.json({ id: r.data });
}
