import test from "node:test";
import assert from "node:assert/strict";
import type { PortfolioAccount } from "../lib/collection-feed";
import {
  customerCollectionDocument,
  collectionNeedsReview,
  printableCollectionReceipts,
} from "../lib/collection-customer-print";

function account(): PortfolioAccount {
  return {
    id: "sale-private",
    customerId: "customer-private",
    contractId: "vault-private",
    contractQuoteId: "quote-private",
    opportunityId: "opp-private",
    revision: "internal-revision",
    buyerName: "Terry Buyer",
    coBuyerName: "Erin Buyer",
    dealNumber: "D12345",
    vehicleName: "2019 Hyundai Sonata",
    stockNumber: "DM54",
    vin: "5NPE34ABC00000000",
    contractCashDown: 300,
    cashDownCollected: 300,
    cashDownEvents: [{ date: "2026-01-01", amount: 300 }],
    vehicleCost: 7878.78,
    hold: null,
    manualHold: null,
    duplicateReceiptIds: [],
    cardPending: false,
    warnings: ["Private management warning"],
    receipts: [],
    classifiedReceipts: [],
    reversibleIds: [],
    contract: {
      purchaseDate: "2026-01-01",
      amountFinanced: 1000,
      contractRate: 0,
      firstDueDate: "2026-01-31",
      regularCount: 3,
      regularPayment: 250,
      finalDueDate: "2026-04-30",
      finalPayment: 250,
      financeCharge: 0,
      totalPayments: 1000,
    },
    entries: [
      {
        id: "posted",
        kind: "payment",
        method: "Cash",
        date: "2026-01-31",
        amount: 200,
        note: "Private staff note",
      },
      {
        id: "adjustment",
        reversesId: "posted",
        kind: "reversal",
        date: "2026-02-01",
        amount: 50,
      },
    ],
  };
}
const today = "2026-02-01";

test("cash receipt names selected obligation and discloses a subsequent partial reversal", () => {
  const a = account();
  a.hold = "case number 34567";
  const print = customerCollectionDocument(a, today, {
    kind: "receipt",
    entryId: "posted",
  });
  assert.equal(print.dealNumber, "D12345");
  assert.equal(print.date, "Jan 31, 2026");
  assert.equal(print.buyers, "Terry Buyer and Erin Buyer");
  assert.ok(print.sections[0].rows.some((row) => row.includes("Cash")));
  assert.ok(print.sections[0].rows.some((row) => row.includes("$200.00")));
  assert.deepEqual(print.sections[1].rows, [
    ["Feb 1, 2026", "Amount reversed", "-$50.00"],
  ]);
  assert.doesNotMatch(
    JSON.stringify(print),
    /case number|Private|7878|sale-private|customer-private|internal-revision/,
  );
  assert.throws(
    () =>
      customerCollectionDocument(a, today, {
        kind: "receipt",
        entryId: "adjustment",
      }),
    /posted payment/,
  );
});

test("original down payment receives a receipt while refund and restore remain signed adjustments", () => {
  const a = account();
  a.cashDownEvents = [
    { id: "down", date: "2026-01-01", amount: 300, method: "Cash" },
    { id: "return", date: "2026-01-10", amount: -50, reversesId: "down" },
    { id: "restore", date: "2026-01-12", amount: 50, reversesId: "down" },
  ];
  const ids = printableCollectionReceipts(a, today).map((e) => e.id);
  assert.deepEqual(ids, ["posted", "down"]);
  const print = customerCollectionDocument(a, today, {
    kind: "receipt",
    entryId: "down",
  });
  assert.deepEqual(print.sections[0].rows[2], [
    "Applied to",
    "Down payment on contract D12345",
  ]);
  assert.deepEqual(print.sections[1].rows, [
    ["Jan 10, 2026", "Amount reversed", "-$50.00"],
    ["Jan 12, 2026", "Amount restored", "$50.00"],
  ]);
});

test("dated statement itemizes receipts, unpaid installments, projected future payments and early settlement expenses", () => {
  const a = account();
  const request = { kind: "statement", date: "2026-01-31" } as const;
  const print = customerCollectionDocument(a, today, request);
  const [cash, due, future] = print.sections;
  assert.deepEqual(
    cash.rows.map((row) => [row[1], row[2]]),
    [
      ["Down payment received", "$300.00"],
      ["Installment payment", "$200.00"],
    ],
  );
  assert.deepEqual(due.rows[0], ["Jan 31, 2026", "Installment", "$50.00"]);
  assert.equal(future.rows.length, 3);
  assert.deepEqual(future.rows.at(-1), ["Apr 30, 2026", "$250.00"]);
  assert.match(future.note!, /3 future installments through Apr 30, 2026/);
  a.entries.push({ id: "extra", kind: "extra", date: today, amount: 500 });
  const shortened = customerCollectionDocument(a, today, {
    kind: "statement",
    date: today,
  });
  assert.deepEqual(shortened.sections[2].rows, [["Feb 28, 2026", "$250.00"]]);
  a.entries.push({
    id: "paid-in-full",
    kind: "payoff",
    date: today,
    amount: 350,
  });
  const closed = customerCollectionDocument(a, today, {
    kind: "statement",
    date: today,
  });
  assert.equal(closed.sections[2].rows.length, 0);
  assert.deepEqual(
    closed.sections[1].rows
      .filter((r) => r[1].includes("expenses"))
      .map((r) => r[1]),
    ["Repossession expenses", "Storage expenses", "Legal expenses"],
  );
  assert.doesNotMatch(
    JSON.stringify(print),
    /Private staff|vehicleCost|breakEven|7878/,
  );
});

test("ordinary payoff reflects net posted payments and withholds unverified balances", () => {
  const a = account(),
    date = "2026-02-03";
  const quote = customerCollectionDocument(a, today, { kind: "payoff", date });
  assert.deepEqual(quote.sections[0].rows.at(-1), [
    "Payoff on Feb 3, 2026",
    "$850.00",
  ]);
  assert.throws(
    () => customerCollectionDocument(a, today, { kind: "statement", date }),
    /valid date/,
  );
  assert.throws(
    () =>
      customerCollectionDocument(a, today, {
        kind: "payoff",
        date: "2026-01-30",
      }),
    /valid date/,
  );
  for (const change of [
    { hold: "Repossession pending" },
    { cardPending: true },
    { cashDownCollected: null },
    { cashDownCollected: 299.99 },
    {
      receipts: [
        {
          id: "office",
          amount: 5,
          date: today,
          method: "Cash",
          reference: "private",
        },
      ],
    },
  ]) {
    const gated = { ...a, ...change };
    assert.ok(collectionNeedsReview(gated));
    assert.throws(
      () => customerCollectionDocument(gated, today, { kind: "payoff", date }),
      /Reconcile/,
    );
    assert.throws(
      () =>
        customerCollectionDocument(gated, today, {
          kind: "statement",
          date: today,
        }),
      /Reconcile/,
    );
  }
  assert.equal(collectionNeedsReview({ ...a, vehicleCost: null }), false);
});
