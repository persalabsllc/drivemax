import type { RetailInstallmentContract } from "./retail-installment";

export type CollectionTerms = Pick<RetailInstallmentContract,
  "purchaseDate" | "amountFinanced" | "contractRate" | "firstDueDate" | "regularCount" |
  "regularPayment" | "finalDueDate" | "finalPayment" | "financeCharge" | "totalPayments"
>;

export type CollectionEntry = {
  id: string;
  date: string;
  kind: "payment" | "payoff" | "extra" | "reversal";
  amount: number; // Positive dollars for both receipts and reversals.
  reversesId?: string | null;
  method?: string;
  note?: string;
};

export type CollectionAccount = {
  id: string;
  contract: CollectionTerms;
  entries: CollectionEntry[];
  cashDownCollected: number | null;
  cashDownDate?: string;
  cashDownEvents?: {
    date: string; amount: number; id?: string; method?: string; reversesId?: string | null;
  }[]; // Signed verified receipts and refunds, linked when source identifiers are available.
  vehicleCost: number | null;
  unwoundOn?: string; // Report-only account; no contract balance from this day.
};

export type CollectionHistoryEntry = CollectionEntry & {
  principal: number;
  interest: number;
  credit: number; // Unapplied cash refundable to the buyer.
  rebate: number; // Noncash additional payoff adjustment.
};

export type CollectionInstallment = {
  dueDate: string;
  scheduled: number;
  paid: number;
  outstanding: number;
};

export type CollectionStatus = "current" | "due" | "grace" | "past_due" | "paid" | "not_started" | "unwound";

export type CollectionBalance = {
  asOf: string;
  status: CollectionStatus;
  principal: number;
  accruedInterest: number;
  payoff: number;
  rebateCredit: number;
  due: number;
  pastDue: number;
  dueToday: number;
  nextDueDate: string | null;
  nextPayment: number;
  daysPastDue: number;
  interestCollected: number;
  principalCollected: number;
  paymentsCollected: number;
  cashDownCollected: number | null;
  breakEven: number | null;
  creditBalance: number;
  closedDate: string | null;
  history: CollectionHistoryEntry[];
  installments: CollectionInstallment[];
};

export type CollectionReport = {
  from: string;
  to: string;
  accounts: number;
  activeAccounts: number;
  paidAccounts: number;
  portfolioBalance: number;
  accruedInterest: number;
  outstandingDue: number;
  pastDue: number;
  dueToday: number;
  scheduledDue: number;
  paymentsCollected: number;
  principalCollected: number;
  interestCollected: number;
  cashDownCollected: number;
  missingCashDownCount: number;
  overdueAccounts: number;
  unwoundInPeriod: number;
  unallocatedAfterUnwind: number;
};

const dayMs = 86_400_000;
const dollars = (cents: number) => cents / 100;

function cents(dollars: number) {
  const value = Math.round(dollars * 100);
  if (!Number.isSafeInteger(value) || Math.abs(dollars * 100 - value) > 0.000001)
    throw new Error("Expected a money amount in whole cents.");
  return value;
}

function parseDay(value: string) {
  const date = new Date(value + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value)
    throw new Error("Expected a valid calendar date.");
  return date;
}

function previousDay(day: string) {
  return new Date(parseDay(day).valueOf() - dayMs).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string) {
  return (parseDay(to).getTime() - parseDay(from).getTime()) / dayMs;
}

type Scheduled = { dueDate: string; amount: number; rebate: number };
function scheduleFor(terms: CollectionTerms): Scheduled[] {
  const anchor = parseDay(terms.firstDueDate);
  parseDay(terms.purchaseDate);
  if (!Number.isInteger(terms.regularCount) || terms.regularCount < 0 || terms.regularCount > 119 ||
      terms.firstDueDate <= terms.purchaseDate || !Number.isFinite(terms.contractRate) || terms.contractRate < 0 ||
      cents(terms.amountFinanced) <= 0)
    throw new Error("Review the issued installment contract terms.");
  const rows: Scheduled[] = Array.from({ length: terms.regularCount + 1 }, (_, index) => {
    const year = anchor.getUTCFullYear(), month = anchor.getUTCMonth() + index;
    const day = Math.min(anchor.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
    const dueDate = new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
    return { dueDate, amount: cents(index < terms.regularCount ? terms.regularPayment : terms.finalPayment), rebate: 0 };
  });
  const total = cents(terms.totalPayments);
  const financeCharge = cents(terms.financeCharge);
  if (rows.at(-1)?.dueDate !== terms.finalDueDate || rows.some(row => row.amount <= 0) ||
      rows.reduce((sum, row) => sum + row.amount, 0) !== total ||
      total - financeCharge !== cents(terms.amountFinanced) || financeCharge < 0)
    throw new Error("The original installment amounts or maturity date do not reconcile.");
  // NC G.S. 25A-32 uses original periodical time balances. The final
  // installment can differ from the regular amount, so use actual cents.
  let timeBalance = 0, sumBalances = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    rows[i].rebate = sumBalances;
    timeBalance += rows[i].amount;
    sumBalances += timeBalance;
  }
  for (const row of rows) {
    // Round any fractional rebate cent up in the buyer's favor.
    const numerator = BigInt(financeCharge) * BigInt(row.rebate);
    row.rebate = Number((numerator + BigInt(sumBalances) - 1n) / BigInt(sumBalances));
  }
  return rows;
}

type Ledger = {
  principal: number;
  interest: number;
  lastDate: string;
  principalPaid: number;
  interestPaid: number;
  credit: number;
  rebate: number;
  closedDate: string | null;
  installmentPaid: number[];
};

function emptyLedger(terms: CollectionTerms, rows: Scheduled[]): Ledger {
  return {
    principal: cents(terms.amountFinanced), interest: 0, lastDate: terms.purchaseDate,
    principalPaid: 0, interestPaid: 0, credit: 0, rebate: 0, closedDate: null,
    installmentPaid: rows.map(() => 0),
  };
}

function interestOn(state: Ledger, rate: number, date: string) {
  const accrued = state.principal * rate * daysBetween(state.lastDate, date) / 36500;
  return state.interest + Math.round(accrued + Number.EPSILON * accrued);
}

function payoffOn(state: Ledger, terms: CollectionTerms, rows: Scheduled[], date: string, accrued: number) {
  const earnedBalance = state.principal + accrued;
  if (!earnedBalance || date >= terms.finalDueDate || terms.financeCharge === 0) return earnedBalance;
  const next = rows.findIndex(row => row.dueDate >= date);
  let nearest = rows[next];
  if (next > 0 && daysBetween(rows[next - 1].dueDate, date) <= daysBetween(date, nearest.dueDate)) {
    nearest = rows[next - 1];
  }
  // Purchase-date payoff earns no interest. G.S. 25A-32 provides a
  // minimum early-settlement rebate. The contract waives any prepayment
  // charge and gives the more favorable of that credit and actual simple interest.
  const scheduledCap = cents(terms.totalPayments) - state.principalPaid - state.interestPaid - nearest.rebate;
  return Math.min(earnedBalance, Math.max(0, scheduledCap));
}

function allocateInstallments(state: Ledger, rows: Scheduled[], date: string, receipt: number) {
  // A normal early installment can satisfy the next scheduled payment.
  // Excess cash pays down the loan and never moves all later due dates forward.
  const overdue = rows.some((row, i) => row.dueDate <= date && row.amount > state.installmentPaid[i]);
  const cutoff = overdue ? date : rows.find(row => row.dueDate >= date)?.dueDate ?? date;
  for (let i = 0; i < rows.length && receipt && rows[i].dueDate <= cutoff; i++) {
    const applied = Math.min(receipt, rows[i].amount - state.installmentPaid[i]);
    state.installmentPaid[i] += applied;
    receipt -= applied;
  }
}

function applyReceipt(state: Ledger, terms: CollectionTerms, rows: Scheduled[], entry: Pick<CollectionEntry, "date" | "kind">, amount: number) {
  if (!amount) return;
  if (state.closedDate) { state.credit += amount; return; }
  const accrued = interestOn(state, terms.contractRate, entry.date);
  const payoff = payoffOn(state, terms, rows, entry.date, accrued);
  const settled = amount >= payoff;
  const received = Math.min(amount, payoff);
  const adjustment = settled ? state.principal + accrued - payoff : 0;
  // Give any additional payoff rebate against interest first. A remaining
  // noncash adjustment cannot appear in principal or interest receipts.
  const chargeableInterest = Math.max(0, accrued - adjustment);
  const interestPaid = Math.min(received, chargeableInterest);
  const principalPaid = received - interestPaid;
  state.principal = settled ? 0 : state.principal - principalPaid;
  state.interest = chargeableInterest - interestPaid;
  state.lastDate = entry.date;
  state.interestPaid += interestPaid;
  state.principalPaid += principalPaid;
  state.credit += amount - received;
  state.rebate += adjustment;
  if (entry.kind !== "extra") allocateInstallments(state, rows, entry.date, received);
  if (settled) state.closedDate = entry.date;
}

function downAsOf(account: CollectionAccount, date: string) {
  if (account.cashDownEvents !== undefined) {
    return account.cashDownEvents.reduce((sum, event) => {
      parseDay(event.date);
      return sum + (event.date <= date ? cents(event.amount) : 0);
    }, 0);
  }
  if (account.cashDownCollected === null) return null;
  const receiptDate = account.cashDownDate ?? account.contract.purchaseDate;
  parseDay(receiptDate);
  return receiptDate <= date ? cents(account.cashDownCollected) : 0;
}

function metrics(state: Ledger) {
  return { principal: state.principalPaid, interest: state.interestPaid, credit: state.credit, rebate: state.rebate };
}

// Retain same-day posting order from the ledger (created time, then id).
// A return restores the returned portion at its original value date. Capture
// all resulting allocation corrections in the reversal's reporting period.
function postLedger(terms: CollectionTerms, rows: Scheduled[], entries: CollectionEntry[], asOf: string, unwoundOn?: string) {
  let state = emptyLedger(terms, rows);
  const history: CollectionHistoryEntry[] = [];
  const receipts = new Map<string, { entry: CollectionEntry; net: number }>();
  const processed = new Set<string>();
  const effective = entries.filter(entry => {
    parseDay(entry.date);
    return entry.date <= asOf;
  }).sort((a, b) => a.date.localeCompare(b.date));
  function post(entry: CollectionEntry, amount: number) {
    if (unwoundOn && entry.date >= unwoundOn) {
      // A verified receipt after the contract ended is cash activity. It
      // cannot accrue or collect further interest on the unwound contract.
      state.credit += amount;
    } else {
      applyReceipt(state, terms, rows, entry, amount);
    }
  }
  for (const entry of effective) {
    const amount = cents(entry.amount);
    if (amount <= 0 || !entry.id || processed.has(entry.id) || entry.date < terms.purchaseDate ||
        !["payment", "payoff", "extra", "reversal"].includes(entry.kind))
      throw new Error("Review the dates, amounts and identifiers in the receipt ledger.");
    processed.add(entry.id);
    const before = metrics(state);
    if (entry.kind === "reversal") {
      const original = entry.reversesId && receipts.get(entry.reversesId);
      if (!original || amount > original.net) throw new Error("A payment return exceeds its original net receipt.");
      original.net -= amount;
      state = emptyLedger(terms, rows);
      for (const { entry: retained, net } of receipts.values()) post(retained, net);
    } else {
      receipts.set(entry.id, { entry, net: amount });
      post(entry, amount);
    }
    history.push({
      ...entry, amount: entry.kind === "reversal" ? -entry.amount : entry.amount,
      principal: dollars(state.principalPaid - before.principal), interest: dollars(state.interestPaid - before.interest),
      credit: dollars(state.credit - before.credit), rebate: dollars(state.rebate - before.rebate),
    });
  }
  return { state, history };
}

// The as-of balance and payment history remain unchanged while the remaining
// amounts are projected assuming all arrears are cured today and future
// installments are paid on their due dates. The final row settles actual interest.
function projectFuture(
  state: Ledger, terms: CollectionTerms, rows: Scheduled[],
  installments: CollectionInstallment[], asOf: string, due: number,
) {
  const projected = { ...state, installmentPaid: [...state.installmentPaid] };
  function pay(date: string, amount: number) {
    applyReceipt(projected, terms, rows, { date, kind: "payment" }, amount);
  }
  pay(asOf, due);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.dueDate <= asOf) continue;
    let amount = 0;
    if (!projected.closedDate) {
      const accrued = interestOn(projected, terms.contractRate, row.dueDate);
      const payoff = payoffOn(projected, terms, rows, row.dueDate, accrued);
      amount = i === rows.length - 1 ? payoff : Math.min(payoff, row.amount - projected.installmentPaid[i]);
      pay(row.dueDate, amount);
    }
    installments[i].outstanding = dollars(amount);
  }
}

export function serviceAccount(account: CollectionAccount, asOf: string): CollectionBalance {
  parseDay(asOf);
  const { contract: terms } = account;
  const rows = scheduleFor(terms);
  if (account.unwoundOn) parseDay(account.unwoundOn);
  const unwound = Boolean(account.unwoundOn && asOf >= account.unwoundOn);
  const started = asOf >= terms.purchaseDate;
  const inTerm = started && !unwound;
  const { state, history } = postLedger(terms, rows, account.entries, asOf, account.unwoundOn);
  const cashDown = downAsOf(account, asOf);
  const principal = inTerm ? state.principal : 0;
  const interest = inTerm ? interestOn(state, terms.contractRate, asOf) : 0;
  const payoff = inTerm ? payoffOn(state, terms, rows, asOf, interest) : 0;
  let available = payoff, pastDue = 0, dueToday = 0;
  const installments = rows.map((row, i) => {
    const scheduled = row.amount, paid = state.installmentPaid[i];
    // At maturity the remaining earned balance is due. Early principal
    // reductions or a payoff cap can shrink the last outstanding installment.
    let outstanding = Math.max(0, scheduled - paid);
    if (i === rows.length - 1 && row.dueDate <= asOf) outstanding = available;
    // Future installments may earn more interest than today's payoff.
    if (row.dueDate <= asOf) {
      outstanding = Math.min(outstanding, available);
      available -= outstanding;
      if (row.dueDate < asOf) pastDue += outstanding;
      else dueToday += outstanding;
    }
    if (state.closedDate || unwound) outstanding = 0;
    return { dueDate: row.dueDate, scheduled: dollars(scheduled), paid: dollars(paid), outstanding: dollars(outstanding) };
  });
  if (inTerm && !state.closedDate) projectFuture(state, terms, rows, installments, asOf, pastDue + dueToday);
  const next = installments.find(row => row.outstanding > 0);
  const daysPastDue = next && next.dueDate < asOf ? daysBetween(next.dueDate, asOf) : 0;
  let status: CollectionStatus = "current";
  if (unwound) status = "unwound";
  else if (!started) status = "not_started";
  else if (!principal && !interest) status = "paid";
  else if (daysPastDue > 10) status = "past_due";
  else if (daysPastDue) status = "grace";
  else if (dueToday) status = "due";
  const retained = state.principalPaid + state.interestPaid;
  return {
    asOf, status, principal: dollars(principal), accruedInterest: dollars(interest),
    payoff: dollars(payoff), rebateCredit: dollars(principal + interest - payoff),
    due: dollars(pastDue + dueToday), pastDue: dollars(pastDue), dueToday: dollars(dueToday),
    nextDueDate: started ? next?.dueDate ?? null : null, nextPayment: started ? next?.outstanding ?? 0 : 0, daysPastDue,
    interestCollected: dollars(state.interestPaid), principalCollected: dollars(state.principalPaid),
    paymentsCollected: dollars(retained + state.credit), creditBalance: dollars(state.credit),
    cashDownCollected: cashDown === null ? null : dollars(cashDown),
    breakEven: !inTerm || account.vehicleCost === null || cashDown === null ? null :
      dollars(retained + cashDown - cents(account.vehicleCost)),
    closedDate: state.closedDate, history, installments,
  };
}

export function remainingSchedule(account: CollectionAccount, asOf: string): { dueDate: string; amount: number }[] {
  const balance = serviceAccount(account, asOf);
  if (balance.status === "not_started") return [];
  return balance.installments
    .filter(row => row.dueDate > asOf && row.outstanding > 0)
    .map(row => ({ dueDate: row.dueDate, amount: row.outstanding }));
}

export function collectionReport(accounts: CollectionAccount[], from: string, to: string): CollectionReport {
  parseDay(from); parseDay(to);
  if (to < from) throw new Error("Choose an end date on or after the start date.");
  const priorDay = previousDay(from);
  const totals = {
    portfolioBalance: 0, accruedInterest: 0, outstandingDue: 0, pastDue: 0, dueToday: 0, scheduledDue: 0,
    paymentsCollected: 0, principalCollected: 0, interestCollected: 0, cashDownCollected: 0, unallocatedAfterUnwind: 0,
  };
  let included = 0, paidAccounts = 0, overdueAccounts = 0, missingCashDownCount = 0, unwoundInPeriod = 0;
  for (const account of accounts) {
    if (account.contract.purchaseDate > to) continue;
    const end = account.unwoundOn;
    const b = serviceAccount(account, to);
    if (end && end <= to) {
      if (end >= from) unwoundInPeriod++;
    } else {
      included++;
      if (b.status === "paid") paidAccounts++;
      if (b.pastDue > 0) overdueAccounts++;
      totals.portfolioBalance += cents(b.principal);
      totals.accruedInterest += cents(b.accruedInterest);
      totals.outstandingDue += cents(b.due);
      totals.pastDue += cents(b.pastDue);
      totals.dueToday += cents(b.dueToday);
    }
    for (const row of b.installments) {
      if (row.dueDate >= from && row.dueDate <= to && (!end || row.dueDate < end) &&
          (!b.closedDate || row.dueDate <= b.closedDate))
        totals.scheduledDue += cents(row.scheduled);
    }
    for (const receipt of b.history) {
      if (receipt.date < from) continue;
      totals.paymentsCollected += cents(receipt.amount);
      totals.principalCollected += cents(receipt.principal);
      totals.interestCollected += cents(receipt.interest);
      if (end && receipt.date >= end) totals.unallocatedAfterUnwind += cents(receipt.credit);
    }
    const priorDown = downAsOf(account, priorDay), endingDown = downAsOf(account, to);
    if (priorDown === null || endingDown === null) missingCashDownCount++;
    else totals.cashDownCollected += endingDown - priorDown;
  }
  for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] = dollars(totals[key]);
  return { from, to, accounts: included, activeAccounts: included - paidAccounts, paidAccounts, overdueAccounts, missingCashDownCount, unwoundInPeriod, ...totals };
}
