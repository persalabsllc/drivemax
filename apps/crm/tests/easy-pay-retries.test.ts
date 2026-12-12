import assert from "node:assert/strict";
import test from "node:test";
import {
  easyPayOffer,
  easyPayLedgerKey,
  type EasyPayAttempt,
  type EasyPayAuthority,
} from "../lib/easy-pay";
import { serviceAccount, type CollectionEntry } from "../lib/collections";

const contract = {
  purchaseDate: "2026-01-01",
  firstDueDate: "2026-02-01",
  finalDueDate: "2026-03-01",
  regularCount: 1,
  regularPayment: 100,
  finalPayment: 100,
  amountFinanced: 200,
  financeCharge: 0,
  totalPayments: 200,
  contractRate: 0,
};
const active: EasyPayAuthority = {
  id: "signed",
  status: "active",
  authorization_version: "easy_pay_v2",
};
const service = (today: string, entries: CollectionEntry[] = []) =>
  serviceAccount(
    {
      id: "account",
      contract,
      entries,
      vehicleCost: 100,
      cashDownCollected: 0,
    },
    today,
  );
const due = contract.firstDueDate;
const original: EasyPayAttempt = {
  id: "original",
  card_id: "signed",
  due_on: due,
  attempt_on: due,
  status: "declined",
  amount_cents: 10000,
  created_at: due + "T12:00:00Z",
  retry_after: "2026-02-02T12:00:00Z",
  ledger_key: easyPayLedgerKey(service(due)),
  stop_authority: false,
};

test("scheduled debit consent and the EP-2 form authorize distinct payment dates", () => {
  const next = "2026-02-02",
    now = new Date(next + "T12:00:00Z"),
    balance = service(next);
  for (const version of ["scheduled_v1", "easy_pay_v2"] as const) {
    const authority = { ...active, authorization_version: version };
    assert.deepEqual(
      easyPayOffer(service(due), due, authority, [], false, now).offer,
      { dueDate: due, attemptDate: due, amountCents: 10000, retry: false },
    );
    const retry = easyPayOffer(
      balance,
      next,
      authority,
      [original],
      true,
      now,
    ).offer;
    if (version === "scheduled_v1") assert.equal(retry, null);
    else
      assert.deepEqual(retry, {
        dueDate: due,
        attemptDate: next,
        amountCents: 10000,
        retry: true,
      });
    assert.equal(
      easyPayOffer(balance, next, authority, [], true, now).offer,
      null,
    );
  }
  assert.equal(
    easyPayOffer(balance, next, active, [original], false, now).offer,
    null,
  );
  for (const change of [
    { retry_after: "2026-02-02T12:00:01Z" },
    { retry_after: null },
    { card_id: "previous" },
    { stop_authority: true },
    { status: "processing" },
    { status: "paid" },
    { amount_cents: 9000 },
    { attempt_on: next },
    { ledger_key: null },
  ])
    assert.equal(
      easyPayOffer(
        balance,
        next,
        active,
        [{ ...original, ...change }],
        true,
        now,
      ).offer,
      null,
    );
  assert.equal(
    easyPayOffer(
      balance,
      next,
      { ...active, status: "revoked" },
      [original],
      true,
      now,
    ).offer,
    null,
  );
  assert.equal(
    easyPayOffer(
      balance,
      next,
      active,
      [
        original,
        {
          ...original,
          due_on: "2026-01-01",
          attempt_on: "2026-01-01",
          stop_authority: true,
        },
      ],
      true,
      now,
    ).offer,
    null,
  );
});

test("Easy Pay ends at eight retries, before a new installment and thirty days after a final due date", () => {
  const day = (n: number) => "2026-02-" + String(n).padStart(2, "0");
  const attempts = Array.from({ length: 9 }, (_, i) => ({
    ...original,
    id: String(i),
    attempt_on: day(i + 1),
  }));
  for (const n of [8, 9]) {
    const dayOfAttempt = day(n + 1);
    assert.equal(
      !!easyPayOffer(
        service(dayOfAttempt),
        dayOfAttempt,
        active,
        attempts.slice(0, n),
        true,
        new Date(dayOfAttempt + "T14:00Z"),
      ).offer,
      n === 8,
    );
  }
  assert.equal(
    easyPayOffer(
      service(contract.finalDueDate),
      contract.finalDueDate,
      active,
      [original],
      true,
      new Date("2026-03-01T12:00Z"),
    ).offer,
    null,
  );
  const entries: CollectionEntry[] = [
    { id: "first", kind: "payment", date: due, amount: 100 },
  ];
  const final = {
    ...original,
    due_on: contract.finalDueDate,
    attempt_on: contract.finalDueDate,
    retry_after: "2026-03-02T12:00:00Z",
    ledger_key: easyPayLedgerKey(service(contract.finalDueDate, entries)),
  };
  for (const [date, eligible] of [
    ["2026-03-30", true],
    ["2026-03-31", false],
  ] as const) {
    assert.equal(
      !!easyPayOffer(
        service(date, entries),
        date,
        active,
        [final],
        true,
        new Date(date + "T13:00Z"),
      ).offer,
      eligible,
    );
  }
});

test("intervening receipts, including a paid installment later reversed in full, end its retry sequence", () => {
  for (const amount of [25, 100]) {
    const today = "2026-02-03",
      now = new Date(today + "T12:00Z");
    const payment: CollectionEntry = {
      id: "payment",
      kind: "payment",
      amount,
      date: "2026-02-02",
    };
    const reversal: CollectionEntry = {
      id: "reversal",
      kind: "reversal",
      amount,
      reversesId: "payment",
      date: today,
    };
    for (const receipts of [[payment], [payment, reversal]]) {
      const balance = service(today, receipts);
      assert.equal(
        easyPayOffer(balance, today, active, [original], true, now).offer,
        null,
      );
    }
  }
});
