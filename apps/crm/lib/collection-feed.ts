import type { DebitOffer } from "./easy-pay";
import type {
  CollectionAccount,
  CollectionEntry,
  CollectionTerms,
} from "./collections";

export type CollectionReceipt = {
  id: string;
  date: string;
  method: string;
  amount: number;
  reference: string;
};
export type ReceiptClassification = "payment" | "down" | "other";
export type PortfolioAccount = CollectionAccount & {
  customerId: string;
  opportunityId: string;
  contractId: string;
  contractQuoteId: string;
  contractCashDown: number;
  dealNumber: string;
  coBuyerName: string | null;
  buyerName: string;
  vehicleName: string;
  stockNumber: string;
  vin: string;
  hold: string | null;
  manualHold: string | null;
  cardPending: boolean;
  debitAction?: DebitOffer | null;
  debitMessage?: string;
  revision: string;
  receipts: CollectionReceipt[];
  classifiedReceipts: (CollectionReceipt & {
    classification: ReceiptClassification;
  })[];
  reversibleIds: string[];
  duplicateReceiptIds: string[];
  warnings: string[];
};
export type HistoricalPortfolioAccount = PortfolioAccount & {
  unwoundOn: string;
};
export type CollectionException = {
  id: string;
  buyerName: string;
  vehicleName: string;
  reason: string;
};
export type CollectionFeed = {
  debitApproved: boolean;
  today: string;
  accounts: PortfolioAccount[];
  historical: HistoricalPortfolioAccount[];
  exceptions: CollectionException[];
};
type SourceEntry = CollectionEntry & {
  source: "stripe" | "manual";
  reference: string;
  created: string;
};
type OfficeReceipt = CollectionReceipt & {
  created: string;
  card: string | null;
  deposit: string | null;
  returnedDeposit: string | null;
  reversed: string | null;
  adjusted: string | null;
  adjustment: "refund" | "dispute" | "dispute_release" | null;
};
type LegacyCard = {
  id: string;
  receipt: string | null;
  date: string;
  created: string;
  amount: number;
  purpose: string;
  ambiguous: boolean;
  intent?: string | null;
};
export type CollectionSource = {
  id: string;
  customerId: string;
  opportunityId: string;
  date: string;
  status: "sold" | "unwound";
  unwoundOn: string | null;
  buyerName: string | null;
  vehicleName: string | null;
  hold: string | null;
  contractId: string | null;
  contractQuoteId: string | null;
  contract:
    | (CollectionTerms & {
        cashDown: number;
        dealNumber: string;
        buyer: { name: string };
        coBuyer: { name: string | null } | null;
        vehicle: { description: string; stockNumber: string; vin: string };
      })
    | null;
  cost: string | null;
  recon: string | null;
  entries: SourceEntry[];
  receipts: OfficeReceipt[];
  cards: LegacyCard[];
  classes: Record<string, ReceiptClassification>;
};

function cardPurpose(
  card: LegacyCard | undefined,
): ReceiptClassification | undefined {
  const purpose = card?.purpose.trim().toLowerCase();
  if (purpose === "financing payment") return "payment";
  if (purpose === "vehicle deposit" || purpose === "down payment")
    return "down";
}

export function buildPortfolioAccount(
  source: CollectionSource,
  revision: string,
): PortfolioAccount {
  const c = source.contract;
  if (!c || !source.contractId || !source.contractQuoteId)
    throw new Error(
      "Issue the retail installment contract for the closed proposal to open servicing.",
    );
  if (c.purchaseDate !== source.date)
    throw new Error(
      "The issued contract purchase date differs from the sale date. Reconcile the original before servicing.",
    );
  const contract: CollectionTerms = {
    amountFinanced: c.amountFinanced,
    contractRate: c.contractRate,
    purchaseDate: c.purchaseDate,
    firstDueDate: c.firstDueDate,
    regularCount: c.regularCount,
    regularPayment: c.regularPayment,
    finalDueDate: c.finalDueDate,
    finalPayment: c.finalPayment,
    financeCharge: c.financeCharge,
    totalPayments: c.totalPayments,
  };
  const entries: (CollectionEntry & { created: string })[] = [
    ...source.entries,
  ];
  const reversed = new Set(
    source.entries.map((e) => e.reversesId).filter(Boolean),
  );
  const receipts: CollectionReceipt[] = [];
  const classifiedReceipts: PortfolioAccount["classifiedReceipts"] = [];
  const cashDownEvents: {
    id: string;
    method: string;
    reversesId?: string;
    date: string;
    amount: number;
  }[] = [];
  const warnings: string[] = [];
  const problems = new Set<string>();
  const originals = new Map(source.receipts.map((r) => [r.id, r]));
  const deposits = new Map(
    source.receipts.filter((r) => r.deposit).map((r) => [r.deposit, r]),
  );
  const cards = new Map(source.cards.map((p) => [p.id, p]));
  const manualCardReceipt = source.receipts.some(
    (r) =>
      r.method === "Card" &&
      !r.card &&
      !r.reversed &&
      !r.adjusted &&
      !source.receipts.some((change) => change.reversed === r.id),
  );
  const manualReferences = new Set(
    source.entries
      .filter(
        (e) =>
          e.source === "manual" && e.kind !== "reversal" && !reversed.has(e.id),
      )
      .map((e) => e.method + "/" + e.reference.trim().toLowerCase()),
  );
  const duplicateReceiptIds: string[] = [];
  function overlapsManualPosting(r: OfficeReceipt) {
    const reference = r.reference.trim().toLowerCase();
    if (manualReferences.has(r.method + "/" + reference)) return true;
    if (r.method !== "Card") return false;
    const intent = r.card ? cards.get(r.card)?.intent?.toLowerCase() : null;
    return (
      manualReferences.has("External debit/" + reference) ||
      !!(intent && manualReferences.has("External debit/" + intent))
    );
  }
  function classify(r: OfficeReceipt) {
    // The same processor receipt can arrive later in the closing ledger.
    // Keep one posting until its original source is explicitly reconciled.
    if (!r.deposit && overlapsManualPosting(r)) {
      if (!duplicateReceiptIds.includes(r.id)) duplicateReceiptIds.push(r.id);
      if (
        source.classes[r.id] === "other" ||
        (r.card && !source.classes[r.id] && source.classes[r.card] === "other")
      )
        return "other";
      return undefined;
    }
    return (
      source.classes[r.id] ??
      (r.card ? source.classes[r.card] : undefined) ??
      (r.deposit ? "down" : r.card ? cardPurpose(cards.get(r.card)) : undefined)
    );
  }
  // An unpaired card is a separate source only if there is no Business Office
  // entry for it. Linking it later preserves the card's original entry identity.
  const originalsAndChanges: OfficeReceipt[] = [...source.receipts];
  for (const card of source.cards.filter((p) => !p.receipt)) {
    if (card.ambiguous || manualCardReceipt) {
      problems.add(
        "Match the card payment to its sale and any manual card receipt in Business Office.",
      );
      continue;
    }
    originalsAndChanges.push({
      id: card.id,
      date: card.date,
      created: card.created,
      method: "Card",
      amount: card.amount,
      reference: card.id,
      card: card.id,
      deposit: null,
      returnedDeposit: null,
      reversed: null,
      adjusted: null,
      adjustment: null,
    });
  }
  const retainedCash = new Map<string, { id: string; cents: number }[]>();
  originalsAndChanges.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.created.localeCompare(b.created) ||
      a.id.localeCompare(b.id),
  );
  for (const r of originalsAndChanges) {
    const parent =
      r.reversed || r.adjusted
        ? originals.get((r.reversed || r.adjusted)!)
        : r.returnedDeposit
          ? deposits.get(r.returnedDeposit)
          : r;
    if (!parent) {
      problems.add(
        "A Business Office correction has no matching original on this sale.",
      );
      continue;
    }
    const classification = classify(parent);
    const originalId = parent.card || parent.id;
    const receiptId = r === parent ? originalId : r.id;
    if (r === parent) {
      const display = {
        id: r.id,
        date: r.date,
        amount: r.amount,
        method: r.method,
        reference: r.reference,
      };
      if (!classification) receipts.push(display);
      else if (!r.deposit)
        classifiedReceipts.push({ ...display, classification });
    }
    if (!classification || classification === "other") continue;
    const decrease = r !== parent && r.adjustment !== "dispute_release";
    if (classification === "down") {
      cashDownEvents.push({
        id: receiptId,
        method: r.method,
        reversesId: r !== parent ? originalId : undefined,
        date: r.date,
        amount: decrease ? -r.amount : r.amount,
      });
    } else {
      if (r.date < c.purchaseDate) {
        problems.add(
          "A receipt classified as an installment predates the contract. Review its classification.",
        );
        continue;
      }
      const entry = {
        id: receiptId,
        date: r.date,
        created: r.created,
        method: r.method,
        amount: r.amount,
        note: r.reference
          ? "Business Office · " + r.reference
          : "Business Office receipt",
      };
      const remaining = retainedCash.get(originalId) ?? [];
      let cents = Math.round(r.amount * 100);
      if (!decrease) {
        entries.push({ ...entry, kind: "payment" });
        remaining.push({ id: receiptId, cents });
        retainedCash.set(originalId, remaining);
      } else {
        // A dispute release is a separately dated incoming receipt. A later
        // refund can consume both that release and the retained original.
        let part = 0;
        for (const deposit of remaining) {
          const applied = Math.min(cents, deposit.cents);
          if (!applied) continue;
          entries.push({
            ...entry,
            id: part ? receiptId + "/" + part : receiptId,
            kind: "reversal",
            amount: applied / 100,
            reversesId: deposit.id,
          });
          part++;
          deposit.cents -= applied;
          cents -= applied;
          if (cents === 0) break;
        }
        if (cents)
          throw new Error(
            "A Business Office return exceeds the retained amount on its matching payment. Review the posted adjustments.",
          );
      }
    }
  }
  const down =
    Math.round(cashDownEvents.reduce((n, v) => n + v.amount, 0) * 100) / 100;
  if (down !== c.cashDown)
    warnings.push(
      "Posted net cash down differs from the cash down on the issued contract. Review the closing receipts.",
    );
  const basis =
    source.cost !== null &&
    source.recon !== null &&
    Number.isFinite(Number(source.cost)) &&
    Number.isFinite(Number(source.recon))
      ? Math.round((Number(source.cost) + Number(source.recon)) * 100) / 100
      : null;
  if (basis === null)
    warnings.push(
      "Vehicle acquisition or reconditioning cost is missing in deal Accounting.",
    );
  if (receipts.length)
    warnings.push(
      "Classify the outstanding customer receipts before taking another card payment.",
    );
  if (receipts.some((r) => duplicateReceiptIds.includes(r.id)))
    warnings.push(
      "A receipt shares its reference with a Collections payment. Mark the receipt as other if it was already posted, or reverse the manual posting before classifying it.",
    );
  const downIncomplete = receipts.length > 0 || problems.size > 0;
  const hold =
    [...(source.hold ? [source.hold] : []), ...problems].join(" ") || null;
  return {
    id: source.id,
    opportunityId: source.opportunityId,
    customerId: source.customerId,
    contractId: source.contractId,
    contractQuoteId: source.contractQuoteId,
    contractCashDown: c.cashDown,
    dealNumber: c.dealNumber || source.opportunityId.slice(0, 8).toUpperCase(),
    coBuyerName: c.coBuyer?.name || null,
    buyerName: c.buyer?.name || source.buyerName || "Buyer",
    vehicleName: c.vehicle?.description || source.vehicleName || "Vehicle",
    stockNumber: c.vehicle?.stockNumber || "",
    vin: c.vehicle?.vin || "",
    contract,
    entries: entries
      .sort(
        (a, b) =>
          a.created.localeCompare(b.created) || a.id.localeCompare(b.id),
      )
      .map(({ id, date, kind, amount, method, note, reversesId }) => ({
        id,
        date,
        kind,
        amount,
        method,
        note,
        reversesId,
      })),
    cashDownCollected: downIncomplete ? null : down,
    cashDownEvents: downIncomplete ? undefined : cashDownEvents,
    vehicleCost: basis,
    hold,
    manualHold: source.hold,
    cardPending: false,
    revision,
    receipts,
    classifiedReceipts,
    warnings,
    duplicateReceiptIds,
    reversibleIds: source.entries
      .filter(
        (e) =>
          e.source === "manual" && e.kind !== "reversal" && !reversed.has(e.id),
      )
      .map((e) => e.id),
  };
}
