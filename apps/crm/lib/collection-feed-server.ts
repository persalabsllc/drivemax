import "server-only";
import { db } from "./server";
import { approvedAccount, approvedRetries } from "./collection-processor";
import { easyPayOffer, type EasyPayAttempt } from "./easy-pay";
import { serviceAccount, type CollectionBalance } from "./collections";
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

type DebitCandidate = { account: PortfolioAccount; balance: CollectionBalance };

async function populateDebitOffers(
  org: string,
  today: string,
  candidates: DebitCandidate[],
) {
  const client = db();
  // Limit PostgREST URL length and read attempts by stable key. Replacements
  // and earlier mandates can affect whether another attempt is allowed.
  for (let start = 0; start < candidates.length; start += 40) {
    const batch = candidates.slice(start, start + 40);
    try {
      const { data: cards, error } = await client
        .from("dmcrm_collection_cards")
        .select("id,sale_id,contract_id,authorization_version,status,brand")
        .eq("org_id", org)
        .in(
          "sale_id",
          batch.map((row) => row.account.id),
        )
        .in("status", ["setup", "active"]);
      if (error || !cards) throw new Error("Card enrollment unavailable.");
      const bySale = new Map(cards.map((card) => [card.sale_id, card]));
      const attemptsBySale = new Map<string, EasyPayAttempt[]>();
      const ids = cards
        .filter((card) => card.status === "active")
        .map((card) => card.sale_id);
      if (ids.length) {
        let cursor: string | undefined;
        for (;;) {
          let query = client
            .from("dmcrm_collection_card_attempts")
            .select(
              "id,sale_id,card_id,due_on,attempt_on,amount_cents,status,retry_after,ledger_key,stop_authority,created_at",
            )
            .eq("org_id", org)
            .in("sale_id", ids)
            .order("id")
            .limit(500);
          if (cursor) query = query.gt("id", cursor);
          const { data: attempts, error: failed } = await query;
          if (failed || !attempts)
            throw new Error("Debit history unavailable.");
          for (const attempt of attempts) {
            const list = attemptsBySale.get(attempt.sale_id) ?? [];
            list.push(attempt);
            attemptsBySale.set(attempt.sale_id, list);
          }
          if (attempts.length < 500) break;
          cursor = attempts[attempts.length - 1].id;
        }
      }
      for (const { account, balance } of batch) {
        const active = bySale.get(account.id);
        const authorized =
          active?.contract_id === account.contractId ? active : null;
        const outcome = easyPayOffer(
          balance,
          today,
          authorized,
          attemptsBySale.get(account.id) ?? [],
          !!authorized?.brand && approvedRetries(org, authorized.brand),
        );
        account.debitAction = outcome.offer;
        account.debitMessage = outcome.reason;
      }
    } catch {
      for (const { account } of batch) {
        account.debitAction = null;
        account.debitMessage =
          "Could not verify card eligibility. Refresh to check again.";
      }
    }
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
  const candidates: DebitCandidate[] = [];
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
        const balance = serviceAccount(a, today);
        a.cardPending = pending.has(source.id);
        if (
          !sale &&
          feed.debitApproved &&
          balance.due > 0 &&
          !a.cardPending &&
          !a.hold &&
          !a.receipts.length &&
          a.cashDownCollected !== null &&
          a.cashDownCollected === a.contractCashDown
        ) {
          candidates.push({ account: a, balance });
        }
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
  if (candidates.length) await populateDebitOffers(org, today, candidates);
  return feed;
}

export async function loadCollectionAccount(
  org: string,
  sale: string,
): Promise<PortfolioAccount | null> {
  return (await loadCollectionFeed(org, sale)).accounts[0] ?? null;
}
