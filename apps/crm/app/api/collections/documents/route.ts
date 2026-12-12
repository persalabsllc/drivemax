import { z } from "zod";
import { customerCollectionDocument } from "../../../../lib/collection-customer-print";
import { loadCollectionFeed } from "../../../../lib/collection-feed-server";
import { canManage } from "../../../../lib/permissions";
import { session } from "../../../../lib/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers });
const input = z
  .object({
    accountId: z.uuid(),
    revision: z.string().regex(/^[a-f0-9]{32}$/),
    document: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("receipt"), entryId: z.uuid() }).strict(),
      z.object({ kind: z.literal("statement"), date: z.iso.date() }).strict(),
      z.object({ kind: z.literal("payoff"), date: z.iso.date() }).strict(),
    ]),
  })
  .strict();

export async function POST(req: Request) {
  try {
    const actor = await session();
    if (!actor)
      return json({ error: "Sign in to print Collections documents." }, 401);
    if (!canManage(actor.role))
      return json({ error: "Collections management access required." }, 403);
    const parsed = input.safeParse(await req.json().catch(() => null));
    if (!parsed.success)
      return json(
        { error: "Choose a valid document and date or posted receipt." },
        400,
      );
    const { accountId, revision, document } = parsed.data;
    const { accounts, today } = await loadCollectionFeed(
      actor.org_id,
      accountId,
    );
    const account = accounts.find((a) => a.id === accountId);
    if (!account || account.revision !== revision)
      return json(
        {
          error:
            "Account changed or needs review. Refresh Collections before printing.",
        },
        409,
      );
    try {
      return json(customerCollectionDocument(account, today, document));
    } catch (error) {
      return json(
        {
          error:
            error instanceof Error
              ? error.message
              : "Review the account before printing.",
        },
        409,
      );
    }
  } catch {
    return json(
      {
        error:
          "Could not verify the latest account history. Refresh and try again.",
      },
      503,
    );
  }
}
