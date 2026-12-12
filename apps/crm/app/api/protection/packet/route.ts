import { z } from "zod";
import { db, session } from "../../../../lib/server";
import { canDesk } from "../../../../lib/permissions";
import { protectionPdfAssets } from "../../../../lib/protection-pdf-server";
import { buildProtectionPacketPdf } from "../../../../lib/protection-pdf";
import {
  orderGapPacketContracts,
  selectedGapPacket,
  type GapPacketSelection,
} from "../../../../lib/gap-waiver";
import type { Customer, Opportunity, Quote } from "../../../../lib/model";
import type { ProtectionContract } from "../../../../lib/protection";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const s = await session();
  if (!s)
    return Response.json(
      { error: "Sign in again to view these contracts." },
      { status: 401 },
    );
  if (!canDesk(s.role))
    return Response.json(
      { error: "Manager access required." },
      { status: 403 },
    );
  const parsed = z
    .object({
      ids: z
        .array(z.uuid())
        .max(30)
        .refine((a) => new Set(a).size === a.length),
      gap: z
        .object({ opportunityId: z.uuid(), quoteId: z.uuid() })
        .strict()
        .optional(),
    })
    .strict()
    .refine(
      (p) =>
        p.ids.length + (p.gap ? 1 : 0) >= 1 &&
        p.ids.length + (p.gap ? 1 : 0) <= 30,
    )
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return Response.json(
      { error: "Select up to 30 different contracts." },
      { status: 400 },
    );
  const client = db();
  const { ids, gap: requestedGap } = parsed.data;
  const { data, error } = ids.length
    ? await client
        .from("dmcrm_protection_contracts")
        .select("*")
        .eq("org_id", s.org_id)
        .in("id", ids)
    : { data: [], error: null };
  if (error)
    return Response.json(
      { error: "Unable to load contracts. Please try again." },
      { status: 503 },
    );
  if (!data || data.length !== ids.length)
    return Response.json({ error: "Contract unavailable." }, { status: 404 });
  let contracts = ids.map(
    (id) => data.find((c) => c.id === id) as ProtectionContract,
  );
  let gap: GapPacketSelection | undefined;
  if (requestedGap) {
    const record = await client
      .from("dmcrm_opportunities")
      .select("*")
      .match({ id: requestedGap.opportunityId, org_id: s.org_id })
      .maybeSingle<Opportunity>();
    if (record.error)
      return Response.json(
        { error: "Unable to load the deal." },
        { status: 503 },
      );
    const opportunity = record.data;
    if (!opportunity)
      return Response.json({ error: "Deal unavailable." }, { status: 404 });
    const closed = opportunity.status === "sold";
    const actualQuoteId = closed
      ? opportunity.sale_snapshot?.quote?.id
      : opportunity.agreed_quote_id;
    if (actualQuoteId !== requestedGap.quoteId)
      return Response.json(
        { error: "The agreed proposal has changed. Refresh the deal." },
        { status: 409 },
      );
    const [buyer, proposal] = closed
      ? [
          { data: opportunity.sale_snapshot?.customer, error: null },
          { data: opportunity.sale_snapshot?.quote, error: null },
        ]
      : await Promise.all([
          client
            .from("dmcrm_customers")
            .select("*")
            .match({ id: opportunity.customer_id, org_id: s.org_id })
            .maybeSingle<Customer>(),
          client
            .from("dmcrm_quotes")
            .select("*")
            .match({
              id: requestedGap.quoteId,
              org_id: s.org_id,
              opportunity_id: opportunity.id,
              customer_id: opportunity.customer_id,
            })
            .maybeSingle<Quote>(),
        ]);
    if (buyer.error || proposal.error)
      return Response.json(
        { error: "Unable to load the buyer or proposal." },
        { status: 503 },
      );
    if (!buyer.data || !proposal.data)
      return Response.json(
        { error: "The agreed proposal or buyer is unavailable." },
        { status: 409 },
      );
    try {
      gap = selectedGapPacket(opportunity, buyer.data, proposal.data);
      contracts = orderGapPacketContracts(
        opportunity,
        proposal.data,
        contracts,
        gap,
      );
    } catch (error) {
      return Response.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "Unable to match the GAP election.",
        },
        { status: 409 },
      );
    }
  }
  if (
    contracts.some(
      (c) =>
        c.customer_id !== contracts[0].customer_id ||
        c.vin !== contracts[0].vin,
    )
  )
    return Response.json(
      { error: "Select contracts for the same customer and vehicle." },
      { status: 400 },
    );
  try {
    const { logo, fonts } = await protectionPdfAssets();
    const bytes = await buildProtectionPacketPdf(
      contracts,
      logo,
      false,
      fonts,
      gap,
    );
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'inline; filename="Drive-Max-Protection-Packet.pdf"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json(
      { error: "This packet could not be prepared. Contact your manager." },
      { status: 500 },
    );
  }
}
