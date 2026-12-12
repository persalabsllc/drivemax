import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Opportunity } from "../../../../../lib/model";
import { canDesk, roleLabel } from "../../../../../lib/permissions";
import { protectionPdfAssets } from "../../../../../lib/protection-pdf-server";
import {
  buildRetailInstallmentContract,
  defaultRetailInstallmentDetails,
  retailInstallmentDetailsSchema,
} from "../../../../../lib/retail-installment";
import { buildRetailInstallmentPdf } from "../../../../../lib/retail-installment-pdf";
import {
  collectionFormsQuote,
  issuedCollectionTerms,
  proposedCollectionTerms,
} from "../../../../../lib/collection-forms";
import { buildCollectionFormsPdf } from "../../../../../lib/collection-forms-pdf";
import { db, session } from "../../../../../lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
type Params = { params: Promise<{ id: string }> };
const noStore = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: noStore });
const unavailable = () =>
  json(
    { error: "Contract records are temporarily unavailable. Try again." },
    503,
  );
const requestSchema = z.object({
  action: z.enum(["save", "preview", "issue"]),
  quoteId: z.uuid(),
  details: retailInstallmentDetailsSchema,
  expectedRevision: z.string().max(64).nullable().optional(),
});
const hash = (value: Buffer | string) =>
  createHash("sha256").update(value).digest("hex");

async function authorized({ params }: Params, allowAssignedForms = false) {
  const actor = await session();
  if (!actor) return json({ error: "Sign in to open this contract." }, 401);
  if (!canDesk(actor.role) && !(allowAssignedForms && actor.role === "sales"))
    return json({ error: "Desking access required." }, 403);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return json({ error: "Opportunity unavailable." }, 404);
  const client = db();
  const { data, error } = await client
    .from("dmcrm_opportunities")
    .select("*")
    .eq("org_id", actor.org_id)
    .eq("id", id)
    .maybeSingle();
  if (error) return unavailable();
  if (!data || (!canDesk(actor.role) && data.assigned_to !== actor.staff_id))
    return json({ error: "Opportunity unavailable." }, 404);
  return { client, actor, opportunity: data as Opportunity };
}

type Context = Exclude<Awaited<ReturnType<typeof authorized>>, Response>;
function scope(ctx: Context) {
  return { org_id: ctx.actor.org_id, opportunity_id: ctx.opportunity.id };
}
function selectedQuoteId(o: Opportunity) {
  if (o.status === "lost") return null;
  return o.status === "sold"
    ? (o.sale_snapshot?.quote?.id ?? null)
    : (o.agreed_quote_id ?? null);
}
function draftScope(ctx: Context, quoteId: string) {
  return {
    org_id: ctx.actor.org_id,
    user_id: ctx.actor.user_id,
    draft_key: "retail-installment:" + quoteId,
  };
}
async function currentDeal(ctx: Context, quoteId: string) {
  const { opportunity: o, client, actor } = ctx;
  const c =
    o.status === "sold"
      ? { data: o.sale_snapshot?.customer, error: null }
      : await client
          .from("dmcrm_customers")
          .select("*")
          .eq("org_id", actor.org_id)
          .eq("id", o.customer_id)
          .maybeSingle();
  const q =
    o.status === "sold"
      ? { data: o.sale_snapshot?.quote, error: null }
      : await client
          .from("dmcrm_quotes")
          .select("*")
          .match(scope(ctx))
          .eq("id", quoteId)
          .eq("customer_id", o.customer_id)
          .maybeSingle();
  if (q.error || c.error) return unavailable();
  if (!c.data || !q.data || q.data.id !== quoteId)
    return json({ error: "The agreed proposal or buyer is unavailable." }, 409);
  if (
    q.data.values.mode !== "finance" ||
    q.data.values.financingSource !== "drive-max"
  )
    return json(
      { error: "This form requires a Drive Max financed proposal." },
      409,
    );
  return { customer: c.data, quote: q.data };
}

function pdf(bytes: Buffer, name: string, reviewHash?: string) {
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...noStore,
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name.replace(/[^\w .-]/g, "_")}"`,
      ...(reviewHash ? { "X-Contract-Revision": reviewHash } : {}),
    },
  });
}

// A single database transaction creates the immutable record, Vault entry and a
// recoverable copy of the exact bytes before the private bucket is contacted.
async function original(ctx: Context, fileId: string) {
  const { client } = ctx;
  const [record, file] = await Promise.all([
    client
      .from("dmcrm_retail_installments")
      .select("pending_pdf")
      .match(scope(ctx))
      .eq("file_id", fileId)
      .maybeSingle(),
    client
      .from("dmcrm_deal_files")
      .select("path,name,sha256")
      .match(scope(ctx))
      .eq("id", fileId)
      .maybeSingle(),
  ]);
  if (record.error || file.error) return unavailable();
  if (!record.data || !file.data)
    return json({ error: "Contract original unavailable." }, 404);
  const { path, name, sha256 } = file.data;
  const bucket = client.storage.from("dmcrm-deal-files");
  const pending = record.data.pending_pdf;
  if (pending) {
    const bytes = Buffer.from(String(pending).replace(/^\\x/, ""), "hex");
    if (hash(bytes) !== sha256) return unavailable();
    // If storage is offline, the validated staging bytes remain the original.
    try {
      const uploaded = await bucket.upload(path, bytes, {
        upsert: false,
        contentType: "application/pdf",
        cacheControl: "0",
      });
      let verified = !uploaded.error;
      if (!verified) {
        // The first publisher may have uploaded successfully and then disconnected.
        const stored = await bucket.download(path);
        if (stored.data)
          verified =
            hash(Buffer.from(await stored.data.arrayBuffer())) === sha256;
      }
      if (verified)
        await client
          .from("dmcrm_retail_installments")
          .update({ pending_pdf: null })
          .match(scope(ctx))
          .eq("file_id", fileId);
    } catch {
      /* A later read retries publishing the committed bytes. */
    }
    return pdf(bytes, name);
  }
  const stored = await bucket.download(path);
  if (stored.error || !stored.data) return unavailable();
  const bytes = Buffer.from(await stored.data.arrayBuffer());
  if (hash(bytes) !== sha256) return unavailable();
  return pdf(bytes, name);
}

async function collectionForms(ctx: Context, expectedQuote: string | null) {
  const id = selectedQuoteId(ctx.opportunity);
  if (!id || (expectedQuote && id !== expectedQuote))
    return json(
      { error: "The selected proposal changed. Reopen the sold pack." },
      409,
    );
  const deal = await currentDeal(ctx, id);
  if (deal instanceof Response) return deal;
  if (!collectionFormsQuote(ctx.opportunity, [deal.quote]))
    return json(
      { error: "An agreed Drive Max financed proposal is required." },
      409,
    );
  const issued = await ctx.client
    .from("dmcrm_retail_installments")
    .select("snapshot")
    .match(scope(ctx))
    .eq("customer_id", ctx.opportunity.customer_id)
    .eq("quote_id", id)
    .maybeSingle();
  if (issued.error) return unavailable();
  try {
    const terms = issued.data
      ? issuedCollectionTerms(issued.data.snapshot)
      : proposedCollectionTerms(ctx.opportunity, deal.customer, deal.quote);
    const { fonts } = await protectionPdfAssets();
    return pdf(
      Buffer.from(await buildCollectionFormsPdf(terms, fonts)),
      "Drive-Max-Financing-Forms-" + terms.dealNumber + ".pdf",
    );
  } catch (err) {
    return json(
      {
        error:
          err instanceof Error ? err.message : "Financing forms unavailable.",
      },
      422,
    );
  }
}

export async function GET(req: Request, params: Params) {
  try {
    const url = new URL(req.url);
    const forms = url.searchParams.get("collectionForms") === "1";
    const ctx = await authorized(params, forms);
    if (ctx instanceof Response) return ctx;
    if (forms) return collectionForms(ctx, url.searchParams.get("quoteId"));
    const fileId = url.searchParams.get("fileId");
    if (fileId)
      return z.uuid().safeParse(fileId).success
        ? await original(ctx, fileId)
        : json({ error: "Invalid original." }, 404);
    const quoteId = selectedQuoteId(ctx.opportunity);
    const records = await ctx.client
      .from("dmcrm_retail_installments")
      .select("file_id,quote_id,created_at")
      .match(scope(ctx))
      .order("created_at", { ascending: false });
    if (records.error) return unavailable();
    const history = (records.data ?? []).map((r) => ({
      id: r.file_id,
      quoteId: r.quote_id,
      issuedAt: r.created_at,
      name: "Retail installment contract · " + r.quote_id.slice(0, 8),
    }));
    const issued = history.find((r) => r.quoteId === quoteId);
    if (url.searchParams.get("status") !== "1") {
      const file = issued ?? history[0];
      return file
        ? await original(ctx, file.id)
        : json({ error: "No issued original for this deal." }, 404);
    }
    let details = null,
      revision = null;
    if (quoteId) {
      const draft = await ctx.client
        .from("dmcrm_desk_drafts")
        .select("payload,revision")
        .match(draftScope(ctx, quoteId))
        .maybeSingle();
      if (draft.error) return unavailable();
      if (draft.data) {
        details = draft.data.payload;
        revision = draft.data.revision;
      } else if (!issued) {
        const deal = await currentDeal(ctx, quoteId);
        if (!(deal instanceof Response)) {
          details = {
            ...defaultRetailInstallmentDetails(ctx.opportunity, deal.customer),
            sellerRepresentative: ctx.actor.name,
            representativeTitle: roleLabel(ctx.actor.role),
          };
        } else if (deal.status >= 500) return deal;
      }
    }
    return json({ issued: !!issued, quoteId, details, revision, history });
  } catch {
    return unavailable();
  }
}

export async function POST(req: Request, params: Params) {
  if (req.headers.get("origin") !== new URL(req.url).origin)
    return json({ error: "Invalid request origin." }, 403);
  try {
    const ctx = await authorized(params);
    if (ctx instanceof Response) return ctx;
    if (Number(req.headers.get("content-length")) > 100000)
      return json({ error: "Request too large." }, 413);
    const raw = await req.text();
    if (raw.length > 100000) return json({ error: "Request too large." }, 413);
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid request." }, 400);
    }
    const parsed = requestSchema.safeParse(data);
    if (!parsed.success)
      return json(
        {
          error:
            parsed.error.issues[0]?.message || "Review the contract details.",
        },
        400,
      );
    const { action, details, quoteId, expectedRevision } = parsed.data;
    if (action === "issue" && !/^[a-f0-9]{64}$/.test(expectedRevision ?? ""))
      return json(
        { error: "Preview the completed contract before issuing it." },
        409,
      );
    const prior = await ctx.client
      .from("dmcrm_retail_installments")
      .select("file_id,review_hash")
      .match(scope(ctx))
      .eq("quote_id", quoteId)
      .maybeSingle();
    if (prior.error) return unavailable();
    if (prior.data) {
      if (action === "issue" && prior.data.review_hash === expectedRevision)
        return await original(ctx, prior.data.file_id);
      return json(
        {
          error:
            "An original already exists for this proposal. Open it from the issued contracts.",
        },
        409,
      );
    }
    if (quoteId !== selectedQuoteId(ctx.opportunity))
      return json(
        { error: "The agreed proposal changed. Reopen the signing documents." },
        409,
      );
    const deal = await currentDeal(ctx, quoteId);
    if (deal instanceof Response) return deal;
    if (action === "save") {
      if (expectedRevision && !z.uuid().safeParse(expectedRevision).success)
        return json({ error: "Invalid draft revision." }, 400);
      const revision = randomUUID(),
        scope = draftScope(ctx, quoteId);
      const record = {
        anchor: quoteId,
        payload: details,
        revision,
        updated_at: new Date().toISOString(),
      };
      const table = ctx.client.from("dmcrm_desk_drafts");
      const written = expectedRevision
        ? await table
            .update(record)
            .match(scope)
            .eq("revision", expectedRevision)
            .select("revision")
            .maybeSingle()
        : await table
            .insert({ ...scope, ...record })
            .select("revision")
            .single();
      if (written.error?.code === "23505" || (!written.error && !written.data))
        return json(
          {
            error:
              "The saved contract details changed. Reopen the contract to load them.",
          },
          409,
        );
      return written.error ? unavailable() : json({ revision });
    }

    let contract;
    try {
      contract = buildRetailInstallmentContract({
        ...deal,
        opportunity: ctx.opportunity,
        details,
      });
    } catch (e) {
      return json(
        {
          error:
            e instanceof Error
              ? e.message
              : "Review the agreed contract details.",
        },
        422,
      );
    }
    const reviewHash = hash(JSON.stringify({ quoteId, contract, details }));
    if (action === "issue" && expectedRevision !== reviewHash)
      return json(
        {
          error: "The contract changed after preview. Review the updated PDF.",
        },
        409,
      );
    const { fonts } = await protectionPdfAssets();
    const bytes = Buffer.from(
      await buildRetailInstallmentPdf(contract, fonts, action === "preview"),
    );
    if (action === "preview")
      return pdf(bytes, "Drive Max Retail Installment Preview.pdf", reviewHash);
    const issued = await ctx.client.rpc("dmcrm_issue_retail_installment", {
      p_org: ctx.actor.org_id,
      p_actor: ctx.actor.user_id,
      p_opportunity: ctx.opportunity.id,
      p_quote: quoteId,
      p_opportunity_version: ctx.opportunity.updated_at,
      p_customer_version: deal.customer.updated_at,
      p_review_hash: reviewHash,
      p_snapshot: contract,
      p_details: details,
      p_pdf_base64: bytes.toString("base64"),
      p_sha256: hash(bytes),
    });
    if (issued.error?.code === "40001")
      return json(
        {
          error:
            "This deal changed or another original was issued. Reopen and review the signing documents.",
        },
        409,
      );
    if (issued.error?.code === "42501")
      return json({ error: "Desking access required." }, 403);
    if (issued.error || !issued.data) return unavailable();
    return await original(ctx, issued.data);
  } catch {
    return unavailable();
  }
}
