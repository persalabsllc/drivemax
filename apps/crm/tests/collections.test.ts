import test from "node:test";
import assert from "node:assert/strict";
import { collectionReport, remainingSchedule, serviceAccount, type CollectionAccount, type CollectionEntry } from "../lib/collections";
import { calculateRetailInstallment } from "../lib/retail-installment-math";

function account(rate = 10, principal = 12000, months = 12, daysToFirstPayment = 30) {
  const purchaseDate = "2026-01-01";
  const { schedule, errors } = calculateRetailInstallment({
    amountFinanced: principal, contractRate: rate, months, modelYear: 2018, purchaseDate, daysToFirstPayment,
  });
  assert.deepEqual(errors, []);
  assert.ok(schedule);
  const a: CollectionAccount = {
    id: "loan", contract: { ...schedule, purchaseDate }, entries: [], cashDownCollected: 500, vehicleCost: 10000,
  };
  return { a, schedule };
}

const receipt = (id: string, date: string, amount: number, kind: CollectionEntry["kind"] = "payment"): CollectionEntry =>
  ({ id, date, amount, kind });

test("on-time receipts follow the issued simple-interest amortization cent for cent, including month-end and maturity", () => {
  for (const [months, offset] of [[1, 45], [12, 30], [72, 45]]) {
    const { a, schedule } = account(10, 12000, months, offset);
    for (const row of schedule.payments) {
      const due = serviceAccount(a, row.dueDate);
      assert.equal(due.dueToday, row.payment);
      assert.equal(due.pastDue, 0);
      a.entries.push(receipt(row.dueDate, row.dueDate, row.payment));
      const paid = serviceAccount(a, row.dueDate);
      assert.equal(paid.principal, row.balance);
      assert.equal(paid.history.at(-1)?.principal, row.principal);
      assert.equal(paid.history.at(-1)?.interest, row.interest);
    }
    const final = serviceAccount(a, "2036-01-01");
    assert.equal(final.status, "paid");
    assert.equal(final.interestCollected, schedule.financeCharge);
    assert.equal(final.principalCollected, 12000);
    assert.equal(final.payoff, 0);
    assert.equal(final.nextDueDate, null);
    assert.equal(final.breakEven, Math.round((500 + schedule.totalPayments - 10000) * 100)/100);
  }
});

test("due date, ten full grace days and past-due accounts preserve scheduled dates and never create fees", () => {
  const { a } = account(0, 1200);
  assert.equal(serviceAccount(a, "2025-12-31").status, "not_started");
  assert.equal(serviceAccount(a, "2026-01-30").due, 0);
  assert.equal(serviceAccount(a, "2026-01-31").status, "due");
  const tenth = serviceAccount(a, "2026-02-10");
  assert.equal(tenth.status, "grace");
  assert.equal(tenth.daysPastDue, 10);
  assert.equal(serviceAccount(a, "2026-02-11").status, "past_due");
  const feb = serviceAccount(a, "2026-02-28");
  assert.equal(feb.dueToday, 100);
  assert.equal(feb.pastDue, 100);
  assert.equal(feb.due, 200);
  assert.equal(feb.nextDueDate, "2026-01-31");
  a.entries.push(receipt("partial", "2026-02-28", 130));
  assert.equal(serviceAccount(a, "2026-02-28").dueToday, 70);
  assert.equal(serviceAccount(a, "2026-02-28").pastDue, 0);
});

test("partial, early and extra payments keep future installments and separate overpayments from earned cash", () => {
  const { a } = account(0, 1200);
  a.entries.push(receipt("early", "2026-01-23", 170));
  assert.equal(serviceAccount(a, "2026-01-31").due, 0);
  assert.equal(serviceAccount(a, "2026-02-28").due, 100);
  a.entries.push(receipt("extra", "2026-02-10", 50, "extra"));
  assert.equal(serviceAccount(a, "2026-02-28").due, 100);
  a.entries.push(receipt("partial", "2026-02-24", 35));
  assert.equal(serviceAccount(a, "2026-02-28").dueToday, 65);
  a.entries.push(receipt("too-much", "2026-03-31", 1000, "payoff"));
  const b = serviceAccount(a, "2026-04-01");
  assert.equal(b.creditBalance, 55);
  assert.equal(b.principal, 0);
  assert.equal(b.principalCollected, 1200);
  assert.equal(b.paymentsCollected, 1255);
  assert.equal(b.breakEven, -8300);
  assert.equal(b.status, "paid");
  assert.ok(b.installments.every(inst => inst.outstanding === 0));
});

test("as-of cutoff and partial returns reinstate original principal and interest, recognize reallocations on return date", () => {
  const { a } = account();
  a.entries.push(receipt("jan", "2026-01-31", 1000), receipt("feb", "2026-02-28", 600));
  const feb = serviceAccount(a, "2026-02-28");
  a.entries.push({ ...receipt("return", "2026-03-03", 900, "reversal"), reversesId: "jan" });
  assert.deepEqual(serviceAccount(a, "2026-02-28"), feb);
  const march = serviceAccount(a, "2026-03-03");
  const reduced = { ...a, entries: [receipt("jan", "2026-01-31", 100), receipt("feb", "2026-02-28", 600)] };
  const expected = serviceAccount(reduced, "2026-03-03");
  for (const key of ["principal","accruedInterest","payoff","due","principalCollected","interestCollected"] as const)
    assert.equal(march[key], expected[key]);
  const adjustments = march.history.at(-1)!;
  assert.equal(adjustments.amount, -900);
  assert.ok(adjustments.interest > 0);
  assert.equal(Math.round((adjustments.principal + adjustments.interest) * 100), -90000);
  const report = collectionReport([a], "2026-03-01", "2026-03-03");
  assert.equal(report.principalCollected, adjustments.principal);
  assert.equal(report.interestCollected, adjustments.interest);
  assert.equal(report.paymentsCollected, -900);
  a.entries.push({ ...receipt("return-2", "2026-03-04", 100, "reversal"), reversesId: "jan" });
  assert.equal(serviceAccount(a, "2026-03-04").paymentsCollected, 600);
  a.entries.push({ ...receipt("invalid", "2026-03-04", 1, "reversal"), reversesId: "jan" });
  assert.throws(() => serviceAccount(a, "2026-03-04"), /exceeds/);
});

test("ordinary payoff excludes unearned interest and applies additional NC rebate without booking it as cash", () => {
  const { a } = account();
  const quote = serviceAccount(a, "2026-02-10");
  // Closest installment is Jan 31. Original time balances account for the
  // actual final installment. The disclosed schedule would otherwise collect more.
  const balances = quote.installments.map((_, i) =>
    quote.installments.slice(i).reduce((sum, row) => sum + Math.round(row.scheduled * 100), 0));
  const rebate = Math.ceil(a.contract.financeCharge * 100 * balances.slice(1).reduce((x,y)=>x+y,0) / balances.reduce((x,y)=>x+y,0));
  assert.equal(quote.payoff, (Math.round(a.contract.totalPayments * 100) - rebate)/100);
  assert.ok(quote.rebateCredit > 0);
  a.entries.push(receipt("payoff", "2026-02-10", quote.payoff, "payoff"));
  const b = serviceAccount(a, "2026-02-10");
  assert.equal(b.status, "paid");
  assert.equal(b.principal, 0);
  assert.equal(b.history[0].rebate, quote.rebateCredit);
  assert.equal(b.principalCollected, 12000);
  assert.equal(b.interestCollected, Math.round((quote.payoff - 12000)*100)/100);
  a.entries.push({ ...receipt("returned", "2026-02-14", quote.payoff, "reversal"), reversesId:"payoff" });
  assert.equal(serviceAccount(a, "2026-02-14").principal, 12000);
  assert.equal(serviceAccount(a, "2026-02-14").interestCollected, 0);
});

test("report uses closing balances and dated flows, including real down receipts and negative refunds", () => {
  const { a } = account(0, 1200);
  a.cashDownCollected = 1100;
  a.cashDownEvents = [{ date: "2026-01-01", amount: 1000 }, { date: "2026-02-25", amount: 150 }, { date: "2026-02-27", amount: -50 }];
  a.entries.push(receipt("first", "2026-01-31", 100), receipt("part", "2026-02-28", 50), receipt("after", "2026-03-01", 50));
  const b = serviceAccount(a, "2026-01-31");
  assert.equal(b.cashDownCollected, 1000);
  assert.equal(b.breakEven, -8900);
  assert.equal(collectionReport([a], "2025-09-01", "2025-12-30").accounts, 0);
  const feb = collectionReport([a], "2026-02-01", "2026-02-28");
  assert.equal(feb.cashDownCollected, 100);
  assert.equal(feb.principalCollected, 50);
  assert.equal(feb.portfolioBalance, 1050);
  assert.equal(feb.outstandingDue, 50);
  assert.equal(feb.scheduledDue, 100);
  assert.equal(feb.overdueAccounts, 0);
  a.cashDownCollected = null;
  delete a.cashDownEvents;
  assert.equal(serviceAccount(a, "2026-02-28").breakEven, null);
  assert.equal(collectionReport([a], "2026-02-01", "2026-02-28").missingCashDownCount, 1);
  a.cashDownEvents = [];
  a.vehicleCost = 0;
  assert.equal(serviceAccount(a, "2026-02-28").breakEven, 150);
  a.vehicleCost = null;
  assert.equal(serviceAccount(a, "2026-02-28").breakEven, null);
});

test("late interest remains simple on principal and is due at maturity, including any residual beyond original schedule", () => {
  const { a } = account(10, 12000, 1);
  const late = serviceAccount(a, "2026-03-01");
  assert.equal(late.accruedInterest, 193.97);
  assert.equal(late.pastDue, 12193.97);
  a.entries.push(receipt("interest-only", "2026-03-01", 30));
  const later = serviceAccount(a, "2026-04-01");
  assert.equal(later.principal, 12000);
  assert.equal(later.accruedInterest, 265.89);
  assert.equal(later.pastDue, later.payoff);
});

test("statements shorten remaining schedule after extra principal, preserve arrears and project the last payment", () => {
  const { a } = account(0, 1200);
  a.entries.push(receipt("extra", "2026-01-15", 1050, "extra"));
  const quote = serviceAccount(a, "2026-01-31");
  assert.equal(quote.dueToday, 100);
  assert.deepEqual(remainingSchedule(a, "2026-01-31"), [{ dueDate: "2026-02-28", amount: 50 }]);
  assert.equal(quote.principal, 150);
  assert.equal(quote.history.length, 1);
});

test("an unwound loan's historical balances, cash and returns use their effective dates, with no interest after termination", () => {
  const { a } = account();
  a.unwoundOn = "2026-02-15";
  a.entries.push(receipt("before", "2026-01-31", 1000));
  a.entries.push(receipt("settlement", "2026-02-16", 72));
  a.entries.push({ ...receipt("returned", "2026-03-02", 1000, "reversal"), reversesId: "before" });
  a.cashDownEvents = [{date:"2026-01-01",amount:500}, {date:"2026-02-16",amount:-500}];
  assert.equal(collectionReport([a], "2026-01-01", "2026-02-14").accounts, 1);
  const feb = collectionReport([a], "2026-02-01", "2026-02-28");
  const closed = serviceAccount(a, "2026-02-28");
  assert.equal(closed.status, "unwound");
  assert.equal(closed.payoff, 0);
  assert.equal(closed.nextDueDate, null);
  assert.equal(closed.principal, 0);
  assert.deepEqual(remainingSchedule(a, "2026-02-28"), []);
  assert.equal(feb.unwoundInPeriod, 1);
  assert.equal(feb.accounts, 0);
  assert.equal(feb.portfolioBalance, 0);
  assert.equal(feb.outstandingDue, 0);
  assert.equal(feb.scheduledDue, 0);
  assert.equal(feb.accruedInterest, 0);
  assert.equal(feb.interestCollected, 0);
  assert.equal(feb.paymentsCollected, 72);
  assert.equal(feb.unallocatedAfterUnwind, 72);
  assert.equal(feb.cashDownCollected,-500);
  const march = collectionReport([a], "2026-03-01", "2026-03-02");
  assert.equal(march.paymentsCollected, -1000);
  assert.equal(march.interestCollected, -98.63);
  assert.equal(march.unallocatedAfterUnwind, 0);
  assert.equal(march.unwoundInPeriod, 0);
});
