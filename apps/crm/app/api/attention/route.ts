import { NextResponse, after } from "next/server";
import { attention, db, session } from "../../../lib/server";
import { queueChange, setQueueDismissed } from "../../../lib/queue-receipts";
import { canAccessView } from "../../../lib/permissions";
import { dispatchEmail } from "../../../lib/messaging";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function GET() {
  try {
    const s = await session();
    if (!s) return json({ error: "Sign in to view alerts." }, 401);
    const feed = await attention(s);
    if (feed.emailQueue?.pending)
      after(async () => {
        await dispatchEmail(s.org_id);
      });
    return json(feed);
  } catch {
    return json({ error: "Alerts could not refresh. Try again." }, 503);
  }
}

// Dismissing a reminder only changes this viewer's queue. The underlying
// records, assignments and alert review status remain untouched.
export async function POST(req: Request) {
  if (req.headers.get("origin") !== new URL(req.url).origin)
    return json({ error: "Invalid request origin." }, 403);
  if (Number(req.headers.get("content-length")) > 1024)
    return json({ error: "Request too large." }, 413);
  try {
    const s = await session();
    if (!s) return json({ error: "Sign in again to update your queue." }, 401);
    if (!canAccessView(s.role, "Overview"))
      return json({ error: "You do not have access to this queue." }, 403);
    const raw = await req.text();
    if (raw.length > 1024) return json({ error: "Request too large." }, 413);
    const parsed = queueChange.safeParse(JSON.parse(raw));
    if (!parsed.success) return json({ error: "Invalid queue item." }, 400);
    await setQueueDismissed(db(), s, parsed.data.key, parsed.data.dismissed);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof SyntaxError) return json({ error: "Invalid request." }, 400);
    return json({ error: "Could not update your queue. Please try again." }, 503);
  }
}
