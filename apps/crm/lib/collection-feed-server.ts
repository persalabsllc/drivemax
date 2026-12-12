import "server-only";
import { db } from "./server";
import { approvedAccount } from "./collection-processor";
import { serviceAccount } from "./collections";
import {
  buildPortfolioAccount,
  type CollectionException,
  type CollectionFeed,
  type CollectionSource,
  type PortfolioAccount,
} from "./collection-feed";

export function collectionToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return [part("year"), part("month"), part("day")].join("-");
}

async function pendingSales(org: string, sale?: string) {
  const client = db();
  const pending = new Set<string>();
  const size = 500;
  for (let start = 0; ; start += size) {
    let query = client
      .from("dmcrm_collection_card_attempts")
      .select("id,sale_id")
      .eq("org_id", org)
      .or(
        "status.in.(reserved,submitted,processing),and(review_reason.not.is.null,reviewed_at.is.null)",
      )
      .order("id")
      .range(start, start + size - 1);
    if (sale) query = query.eq("sale_id", sale);
    const { data, error } = await query;
    if (error || !data) throw new Error("Card activity is unavailable.");
    for (const attempt of data) pending.add(attempt.sale_id as string);
    if (data.length < size) return pending;
  }
}

export async function loadCollectionFeed(
  org: string,
  sale?: string,
): Promise<CollectionFeed> {
  const [{ data, error }, pending] = await Promise.all([
    db().rpc("dmcrm_collection_feed", { p_org: org, p_sale: sale ?? null }),
    pendingSales(org, sale),
  ]);
  if (error || !data) throw new Error("Collections records are unavailable.");
  const raw = data as {
    rows: { revision: string; source: CollectionSource }[];
    unmatched: CollectionException[];
  };
  const today = collectionToday();
  const feed: CollectionFeed = {
    today,
    debitApproved: !!approvedAccount(org),
    accounts: [],
    historical: [],
    exceptions: [...raw.unmatched],
  };
  for (const { revision, source } of raw.rows) {
    try {
      const a = buildPortfolioAccount(source, revision);
      // Fail closed per sale if historical records cannot produce a reliable
      // balance. Other deals still appear, and the excluded sale is named.
      if (source.status === "unwound") {
        if (!source.unwoundOn)
          throw new Error("Review the effective date of this sale unwind.");
        const historical = { ...a, unwoundOn: source.unwoundOn };
        serviceAccount(historical, today);
        feed.historical.push(historical);
      } else {
        serviceAccount(a, today);
        a.cardPending = pending.has(source.id);
        feed.accounts.push(a);
      }
    } catch (e) {
      feed.exceptions.push({
        id: source.id,
        buyerName: source.buyerName || "Buyer",
        vehicleName: source.vehicleName || "Vehicle",
        reason:
          e instanceof Error
            ? e.message
            : "Review the issued contract and posted history.",
      });
    }
  }
  return feed;
}

export async function loadCollectionAccount(
  org: string,
  sale: string,
): Promise<PortfolioAccount | null> {
  return (await loadCollectionFeed(org, sale)).accounts[0] ?? null;
}
