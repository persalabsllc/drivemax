import { canManage } from "../../../../lib/permissions";
import { session } from "../../../../lib/server";
import { limitedBody } from "../../../../lib/webhook-security";
import {
  cardCommand,
  cardSummary,
  runCardCommand,
} from "../../../../lib/collection-card-server";
import { CollectionCardError } from "../../../../lib/collection-processor";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
async function handle(request: Request, write: boolean) {
  try {
    if (write && request.headers.get("origin") !== new URL(request.url).origin)
      return json({ error: "Unexpected request origin." }, 403);
    const s = await session();
    if (!s) return json({ error: "Sign in to access Collections." }, 401);
    if (!canManage(s.role))
      return json({ error: "Collections requires an owner or manager." }, 403);
    if (!write) {
      const id = z
        .uuid()
        .safeParse(new URL(request.url).searchParams.get("accountId"));
      return id.success
        ? json(await cardSummary(s.org_id, id.data))
        : json({ error: "Invalid account." }, 400);
    }
    const raw = await limitedBody(request, 2048);
    const cmd = cardCommand.safeParse(JSON.parse(raw.toString("utf8")));
    if (!cmd.success)
      return json(
        { error: "Check the requested action and signed authorization." },
        400,
      );
    return json(await runCardCommand(s, cmd.data, new URL(request.url).origin));
  } catch (e) {
    if (e instanceof CollectionCardError)
      return json({ error: e.message }, e.status);
    if (e instanceof SyntaxError)
      return json({ error: "Invalid request." }, 400);
    if (e instanceof Error && e.message === "too_large")
      return json({ error: "Request too large." }, 413);
    return json(
      {
        error:
          "This action could not be verified. Check the account status before taking another payment.",
      },
      503,
    );
  }
}
export const GET = (request: Request) => handle(request, false);
export const POST = (request: Request) => handle(request, true);
