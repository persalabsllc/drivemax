import test from "node:test";
import assert from "node:assert/strict";
import { calculateRetailInstallment, retailInstallmentApr, type RetailInstallmentInput } from "../lib/retail-installment-math";

const base: RetailInstallmentInput = {
  amountFinanced: 7000, contractRate: 18.9, months: 24,
  purchaseDate: "2026-12-17", daysToFirstPayment: 45, modelYear: 2023,
  disclosedDownPayment: 2500,
};
const run = (changes: Partial<RetailInstallmentInput> = {}) =>
  calculateRetailInstallment({ ...base, ...changes });
const cents = (amount: number) => Math.round(amount * 100);

test("APR matches three published Appendix J benchmarks, including an odd first period and odd final payment", () => {
  // 12 CFR 1026 App. J(c)(1)(i–ii), (c)(3)(i).
  const example = (principal: number, sold: string, first: string, payments: number[]) =>
    retailInstallmentApr(principal, new Date(sold), new Date(first), payments).toFixed(2);
  assert.equal(example(5000, "1978-01-10", "1978-02-10", Array(24).fill(230)), "9.69");
  assert.equal(example(6000, "1978-02-10", "1978-04-01", Array(36).fill(200)), "11.82");
  assert.equal(example(5000, "1978-01-10", "1978-02-10", [...Array(23).fill(230), 280]), "10.50");
});

test("approved daily interest, exact final installment and itemized totals reconcile", () => {
  const { schedule: s, errors } = run();
  assert.deepEqual(errors, []);
  assert.ok(s);
  assert.equal(s.firstDueDate, "2027-01-31");
  assert.equal(s.finalDueDate, "2028-12-31");
  assert.equal(s.payments[1].dueDate, "2027-02-28");
  assert.equal(s.payments[2].dueDate, "2027-03-31");
  assert.equal(s.payments[13].dueDate, "2028-02-29");
  assert.equal(s.apr, 18.86);
  assert.equal(s.regularCount, 23);
  assert.equal(s.regularPayment, 354.96);
  assert.equal(s.finalPayment, 355.11);
  assert.equal(s.totalPayments, 8519.19);
  assert.equal(s.totalSalePrice, 11019.19);
  assert.equal(s.financeCharge, 1519.19);
  assert.equal(s.payments[0].interest, 163.11);
  assert.equal(s.payments.at(-1)?.balance, 0);
  assert.equal(s.payments.reduce((v, x) => v + cents(x.principal), 0), 700000);
  assert.equal(s.payments.reduce((v, x) => v + cents(x.interest), 0), 151919);
});

test("0% and single-installment schedules repay every cent", () => {
  const zero = run({ contractRate: 0 }).schedule!;
  assert.equal(zero.apr, 0);
  assert.equal(zero.financeCharge, 0);
  assert.equal(zero.finalPayment, 291.59);
  const one = run({ months: 1 }).schedule!;
  assert.equal(one.regularCount, 0);
  assert.equal(one.finalPayment, 7163.11);
  assert.equal(one.firstDueDate, one.finalDueDate);
  assert.equal(one.apr, 18.9);
  assert.deepEqual(run({ months: 2 }).errors, []);
});

test("a partial first interest payment never capitalizes the unpaid interest", () => {
  const { schedule: s, errors } = run({ amountFinanced: 13000, contractRate: 25, months: 120, modelYear: 2020 });
  assert.deepEqual(errors, []);
  assert.ok(s);
  let principal = 1_300_000;
  let interest = 0;
  let lastDate = Date.parse(base.purchaseDate);
  for (const p of s.payments) {
    const days = (Date.parse(p.dueDate) - lastDate) / 86_400_000;
    interest += Math.round(principal * 0.25 * days / 365);
    const appliedInterest = Math.min(interest, cents(p.payment));
    assert.equal(cents(p.interest), appliedInterest);
    interest -= appliedInterest;
    principal -= cents(p.payment) - appliedInterest;
    assert.equal(cents(p.balance), principal);
    lastDate = Date.parse(p.dueDate);
  }
  assert.equal(principal, 0);
  assert.equal(interest, 0);
});

test("NC limits use purchase-year model age, actual amount financed, count, and actual maturity", () => {
  assert.equal(run().schedule?.maxRate, 21);
  assert.equal(run({ amountFinanced: 2999.99 }).schedule?.maxRate, 24);
  assert.equal(run({ amountFinanced: 3000 }).schedule?.maxRate, 21);
  assert.equal(run({ modelYear: 2022 }).schedule?.maxRate, 26);
  assert.equal(run({ purchaseDate: "2027-01-01", modelYear: 2021 }).schedule?.maxRate, 30);
  assert.equal(run({ modelYear: 2010, months: 5 }).schedule?.maxRate, 21);
  assert.equal(run({ modelYear: 2010, months: 6 }).schedule?.maxRate, 30);
  assert.match(run({ contractRate: 25 }).errors.join(" "), /21% limit/);
  const almostAtCap = run({ contractRate: 21.049 });
  assert.equal(almostAtCap.schedule?.apr, 21);
  assert.match(almostAtCap.errors.join(" "), /21% limit/);
  assert.match(run({ amountFinanced: 1499.99, months: 42 }).errors.join(" "), /42-month/);
  assert.deepEqual(run({ amountFinanced: 1500, months: 42 }).errors, []);
  assert.match(run({ amountFinanced: 2499.99, months: 64 }).errors.join(" "), /64-month/);
  assert.deepEqual(run({ amountFinanced: 2500, months: 64 }).errors, []);
});

test("eligibility requires real dates, cent-denominated money and a 30–45 day first interval", () => {
  for (const input of [
    { purchaseDate: "" }, { purchaseDate: "2026-02-29" },
    { daysToFirstPayment: 29 }, { daysToFirstPayment: 46 },
    { months: 0 }, { months: 121 }, { months: 7.25 }, { modelYear: Number.NaN },
    { contractRate: -1 }, { contractRate: Infinity }, { disclosedDownPayment: -1 },
    { amountFinanced: 7000.123 }, { amountFinanced: 0 }, { amountFinanced: 75_000.01 },
  ]) {
    const result = run(input);
    assert.equal(result.schedule, null);
    assert.ok(result.errors.length);
  }
  assert.deepEqual(run({ purchaseDate: "2028-02-29", daysToFirstPayment: 30, amountFinanced: 75000 }).errors, []);
  assert.deepEqual(run({ daysToFirstPayment: 45 }).errors, []);
});

test("small balances cannot produce missing installments or an unlawful rounding balloon", () => {
  const small = run({ amountFinanced: 0.17, contractRate: 0, months: 5 });
  assert.deepEqual(small.errors, []);
  assert.equal(small.schedule?.regularPayment, 0.04);
  assert.equal(small.schedule?.finalPayment, 0.01);
  assert.ok(run({ amountFinanced: 0.03, contractRate: 0, months: 4 }).errors.length);
});
