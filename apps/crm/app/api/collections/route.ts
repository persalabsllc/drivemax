import { loadCollectionFeed } from "../../../lib/collection-feed-server";
import { canManage } from "../../../lib/permissions";
import { session } from "../../../lib/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
export async function GET() {
  try {
    const actor = await session();
    if (!actor)
      return Response.json(
        { error: "Sign in to view Collections." },
        { status: 401, headers },
      );
    if (!canManage(actor.role))
      return Response.json(
        { error: "Collections management access required." },
        { status: 403, headers },
      );
    return Response.json(await loadCollectionFeed(actor.org_id), { headers });
  } catch {
    return Response.json(
      {
        error:
          "Collections records are temporarily unavailable. Refresh to try again.",
      },
      { status: 503, headers },
    );
  }
}
