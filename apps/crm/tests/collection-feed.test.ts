import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPortfolioAccount,
  type CollectionSource,
} from "../lib/collection-feed";
import { serviceAccount } from "../lib/collections";
import type { RetailInstallmentContract } from "../lib/retail-installment";

function source(): CollectionSource {
  const contract = {
    amountFinanced: 1200,
    contractRate: 0,
    purchaseDate: "2026-01-01",
    firstDueDate: "2026-01-31",
    regularCount: 11,
    regularPayment: 100,
    finalPayment: 100,
    finalDueDate: "2026-12-31",
    financeCharge: 0,
    totalPayments: 1200,
    cashDown: 200,
    dealNumber: "UNITDEAL",
    buyer: { name: "Synthetic Buyer" },
    vehicle: {
      description: "Synthetic unit",
      stockNumber: "100",
      vin: "Fixture VIN",
    },
  } as RetailInstallmentContract;
  return {
    id: "sale",
    customerId: "customer",
    opportunityId: "opportunity",
    date: contract.purchaseDate,
    status: "sold",
    unwoundOn: null,
    buyerName: null,
    vehicleName: null,
    hold: null,
    contractId: "file",
    contractQuoteId: "quote",
    contract,
    cost: "800",
    recon: "25",
    entries: [],
    receipts: [],
    cards: [],
    classes: {},
  };
}
type Receipt = CollectionSource["receipts"][number];
function receipt(id: string, overrides: Partial<Receipt> = {}): Receipt {
  return {
    id,
    date: "2026-02-01",
    created: "2026-02-01T14:00:00Z",
    method: "Cash",
    amount: 100,
    reference: id,
    card: null,
    deposit: null,
    returnedDeposit: null,
    reversed: null,
    adjusted: null,
    adjustment: null,
    ...overrides,
  };
}

test("posted down, deposit returns and verified financing payments use each source once", () => {
  const s = source();
  s.receipts.push(
    receipt("down", { deposit: "ticket", amount: 240 }),
    receipt("returned", { returnedDeposit: "ticket", amount: 40 }),
  );
  s.cards.push({
    id: "card",
    receipt: null,
    date: "2026-02-03",
    created: "2026-02-03T12:00:00Z",
    purpose: "Financing Payment",
    amount: 100,
    ambiguous: false,
  });
  const before = buildPortfolioAccount(s, "1");
  assert.equal(before.cashDownCollected, 200);
  assert.equal(serviceAccount(before, "2026-02-04").breakEven, -525);
  s.cards[0].receipt = "office";
  s.receipts.push(
    receipt("office", {
      card: "card",
      method: "Card",
      date: s.cards[0].date,
      created: s.cards[0].created,
    }),
  );
  const after = buildPortfolioAccount(s, "2");
  assert.deepEqual(
    after.entries.map((e) => [e.id, e.amount]),
    [["card", 100]],
  );
  assert.equal(after.receipts.length, 0);
  assert.equal(after.reversibleIds.length, 0);
  assert.equal(serviceAccount(after, "2026-02-04").principal, 1100);
});

test("ambiguous receipts, matching manual references, and unpaired cards require reconciliation", () => {
  const s = source();
  s.receipts.push(receipt("office", { reference: "counter-1" }));
  s.entries.push({
    id: "manual",
    date: "2026-02-01",
    created: "2026-02-01T13:00:00Z",
    amount: 100,
    kind: "payment",
    method: "Cash",
    reference: "Counter-1",
    source: "manual",
    note: "Actual receipt",
  });
  let a = buildPortfolioAccount(s, "1");
  assert.equal(a.cashDownCollected, null);
  assert.equal(a.entries.length, 1);
  assert.deepEqual(a.duplicateReceiptIds, ["office"]);
  assert.deepEqual(
    a.receipts.map((r) => r.id),
    ["office"],
  );
  s.classes.office = "other";
  a = buildPortfolioAccount(s, "2");
  assert.equal(a.entries.length, 1);
  assert.equal(a.receipts.length, 0);
  assert.deepEqual(a.reversibleIds, ["manual"]);
  s.cards.push({
    id: "wrong-cycle",
    receipt: null,
    date: "2026-01-31",
    created: "2026-01-31T12:00:00Z",
    purpose: "Financing Payment",
    amount: 500,
    ambiguous: true,
  });
  a = buildPortfolioAccount(s, "3");
  assert.match(a.hold!, /Match the card/);
  assert.equal(a.manualHold, null);
  assert.equal(a.entries.length, 1);
});

test("partial dispute, release and later full refund reconcile to zero installment receipts", () => {
  const s = source();
  s.receipts.push(receipt("original", { method: "Card", card: "card" }));
  s.cards.push({
    id: "card",
    receipt: "original",
    date: "2026-02-01",
    created: "2026-02-01T12:00:00Z",
    amount: 100,
    purpose: "Financing payment",
    ambiguous: false,
  });
  for (const [id, date, adjustment, amount] of [
    ["disputed", "2026-02-02", "dispute", 60],
    ["release", "2026-02-04", "dispute_release", 60],
    ["refunded", "2026-02-06", "refund", 100],
  ] as const)
    s.receipts.push(
      receipt(id, {
        date,
        created: date + "T12:00:00Z",
        amount,
        method: "Card",
        adjusted: "original",
        adjustment,
      }),
    );
  const a = buildPortfolioAccount(s, "1");
  assert.equal(serviceAccount(a, "2026-02-03").paymentsCollected, 40);
  assert.equal(serviceAccount(a, "2026-02-05").paymentsCollected, 100);
  assert.equal(serviceAccount(a, "2026-02-06").paymentsCollected, 0);
  assert.equal(serviceAccount(a, "2026-02-06").principal, 1200);
});

test("an external debit and later linked Stripe capture require one reconciled source", () => {
  const s = source();
  s.entries.push({
    id: "external",
    date: "2026-02-01",
    created: "2026-02-01T10:00:00Z",
    amount: 100,
    kind: "payment",
    method: "External debit",
    reference: "pi_fixture",
    source: "manual",
  });
  s.cards.push({
    id: "card",
    receipt: "office",
    date: "2026-02-01",
    created: "2026-02-01T09:00:00Z",
    intent: "pi_fixture",
    amount: 100,
    purpose: "Financing Payment",
    ambiguous: false,
  });
  s.receipts.push(
    receipt("office", { method: "Card", card: "card", reference: "card" }),
  );
  const a = buildPortfolioAccount(s, "1");
  assert.deepEqual(
    a.receipts.map((r) => r.id),
    ["office"],
  );
  assert.deepEqual(a.duplicateReceiptIds, ["office"]);
  assert.equal(serviceAccount(a, "2026-02-02").principal, 1100);
  s.classes.office = "other";
  const reconciled = buildPortfolioAccount(s, "2");
  assert.equal(reconciled.receipts.length, 0);
  assert.equal(serviceAccount(reconciled, "2026-02-02").principal, 1100);
});
