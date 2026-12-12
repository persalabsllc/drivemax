import { canDesk } from "../../../lib/permissions";
import { db, session } from "../../../lib/server";

export const dynamic = "force-dynamic";

function reply(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(request: Request) {
  try {
    const staff = await session();
    if (!staff)
      return reply({ error: "Sign in to view your working drafts." }, 401);
    const scope = request.headers.get("x-desk-draft-scope");
    if (
      !canDesk(staff.role) ||
      (scope !== null && scope !== staff.org_id + "/" + staff.user_id)
    )
      return reply({ error: "Desking access is required." }, 403);
    const client = db();
    const rows: { draft_key: string; updated_at: string }[] = [];
    let lastKey: string | undefined;
    for (;;) {
      let query = client
        .from("dmcrm_desk_drafts")
        .select("draft_key,updated_at")
        .match({ org_id: staff.org_id, user_id: staff.user_id })
        .order("draft_key")
        .limit(250);
      if (lastKey) query = query.gt("draft_key", lastKey);
      const { data, error } = await query;
      if (error || !data) throw new Error("Drafts unavailable");
      rows.push(...data);
      if (data.length < 250) break;
      lastKey = data[data.length - 1].draft_key;
    }
    rows.sort(
      (a, b) =>
        b.updated_at.localeCompare(a.updated_at) ||
        a.draft_key.localeCompare(b.draft_key),
    );
    return reply({ keys: rows.map((row) => row.draft_key) });
  } catch {
    return reply({ error: "Could not load your saved working drafts." }, 503);
  }
}
