/** Fixed-rate, monthly, buyer-arranged insurance; no prepaid finance charges. */
export type RetailInstallmentInput = {
  amountFinanced: number;
  contractRate: number;
  purchaseDate: string;
  modelYear: number;
  months: number;
  daysToFirstPayment: number;
  disclosedDownPayment?: number;
};

export type RetailInstallmentPayment = {
  dueDate: string;
  payment: number;
  principal: number;
  interest: number;
  balance: number; // Remaining principal, excluding any unpaid noncapitalized interest.
};

export type RetailInstallmentSchedule = {
  amountFinanced: number;
  contractRate: number;
  apr: number;
  maxRate: number;
  regularCount: number;
  regularPayment: number;
  finalPayment: number;
  financeCharge: number;
  totalPayments: number;
  totalSalePrice: number;
  firstDueDate: string;
  finalDueDate: string;
  payments: RetailInstallmentPayment[];
};

const dayMs = 86_400_000;
const isoDay = (day: Date) => day.toISOString().slice(0, 10);
const daysBetween = (first: Date, last: Date) =>
  (last.getTime() - first.getTime()) / dayMs;

function parseDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(value + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && isoDay(day) === value ? day : null;
}

// Always shift from the original numbered due day, so Feb 28 does not change a Jan 31 schedule.
function shiftMonths(anchor: Date, delta: number) {
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth() + delta;
  const monthEnd = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(anchor.getUTCDate(), monthEnd)));
}

function cents(value: number) {
  return Math.round((value + Number.EPSILON) * 100);
}

function validMoney(value: number) {
  return Number.isFinite(value) && value >= 0 && Number.isSafeInteger(cents(value)) &&
    Math.abs(value - cents(value) / 100) < 1e-8;
}

// NC G.S. 25A-15. Government security-interest fees are already included in
// the amount financed (and excluded from finance charge) on this form.
function ncMaximumRate(principal: number, vehicleAge: number, months: number) {
  const base = principal < 300_000 ? 24 : 21;
  if (months < 6 || vehicleAge < 4) return base;
  return vehicleAge < 6 ? 26 : 30;
}

function ncMaximumTerm(principal: number) {
  if (principal < 150_000) return 42;
  if (principal < 250_000) return 64;
  if (principal < 500_000) return 122;
  if (principal < 1_000_000) return 182;
  return null;
}

/**
 * Actuarial APR under 12 CFR 1026 Appendix J, for a single advance and
 * monthly payments on the first due date's numbered day. Payment amounts and
 * amount financed must use the same monetary unit. Result is unrounded percent.
 */
export function retailInstallmentApr(amountFinanced: number, purchase: Date, firstDue: Date, amounts: number[]) {
  const firstDays = daysBetween(purchase, firstDue);
  if (amounts.length === 1) {
    // Appendix J (b)(5)(vi)–(vii) permits actual days for either case.
    return (amounts[0] / amountFinanced - 1) * 365 / firstDays * 100;
  }

  // Count whole months backward and remaining days forward from the advance.
  // In the supported 30–45 day window there are zero or one whole months.
  const previousMonth = shiftMonths(firstDue, -1);
  const firstWhole = previousMonth >= purchase ? 1 : 0;
  const firstFraction = daysBetween(purchase, firstWhole ? previousMonth : firstDue) / 30;
  let periodsPerYear = 12;
  let times = amounts.map((_, index) => ({ whole: firstWhole + index, fraction: firstFraction }));

  // With two payments an irregular first period may leave no common period.
  // (b)(4)(i)(B): select the nearest standard interval, breaking ties downward.
  if (amounts.length === 2 && firstFraction !== 0) {
    const lastDue = shiftMonths(firstDue, 1);
    const meanDays = daysBetween(purchase, lastDue) / 2;
    const nearest = [28, 30, 35, 42].reduce((best, candidate) =>
      Math.abs(candidate - meanDays) < Math.abs(best - meanDays) ? candidate : best);
    if (nearest !== 30) {
      periodsPerYear = 52 / (nearest / 7);
      times = [firstDue, lastDue].map(due => {
        const days = daysBetween(purchase, due);
        return { whole: Math.floor(days / nearest), fraction: (days % nearest) / nearest };
      });
    }
  }

  // A fractional period earns simple proportional interest, not (1+i)^fraction.
  const presentValue = (i: number) => amounts.reduce((sum, amount, n) => {
    const { whole, fraction } = times[n];
    return sum + amount / ((1 + i * fraction) * (1 + i) ** whole);
  }, 0);
  if (presentValue(0) <= amountFinanced) return 0;
  let low = 0;
  let high = 1;
  while (presentValue(high) > amountFinanced) high *= 2;
  for (let n = 0; n < 64; n++) {
    const middle = (low + high) / 2;
    if (presentValue(middle) > amountFinanced) low = middle;
    else high = middle;
  }
  return (low + high) / 2 * periodsPerYear * 100;
}

export function calculateRetailInstallment(input: RetailInstallmentInput): {
  errors: string[];
  schedule: RetailInstallmentSchedule | null;
} {
  const { amountFinanced, contractRate, months, modelYear, daysToFirstPayment } = input;
  const purchase = parseDate(input.purchaseDate);
  const down = input.disclosedDownPayment ?? 0;
  const errors: string[] = [];
  if (!purchase) errors.push("Enter the actual purchase date.");
  if (!validMoney(amountFinanced) || amountFinanced <= 0 || amountFinanced > 75_000)
    errors.push("This contract requires a positive amount financed of $75,000 or less, in whole cents.");
  if (!validMoney(down)) errors.push("Check the down payment used in the credit disclosures.");
  if (!Number.isFinite(contractRate) || contractRate < 0 || contractRate > 50)
    errors.push("Enter a valid contract interest rate from 0% to 50%.");
  if (!Number.isInteger(months) || months < 1 || months > 120)
    errors.push("Enter a whole-number desking term from 1 to 120 months.");
  if (!Number.isInteger(daysToFirstPayment) || daysToFirstPayment < 30 || daysToFirstPayment > 45)
    errors.push("Select a first payment date 30 to 45 calendar days after purchase.");
  if (!Number.isInteger(modelYear) || modelYear < 1900 || modelYear > 2100)
    errors.push("Enter the vehicle model year to check the North Carolina rate limit.");
  if (!purchase || errors.length) return { errors, schedule: null };

  const principal = cents(amountFinanced);
  const firstDue = new Date(purchase.getTime() + daysToFirstPayment * dayMs);
  const dates = Array.from({ length: months }, (_, i) => shiftMonths(firstDue, i));
  const days = dates.map((date, i) => daysBetween(i ? dates[i - 1] : purchase, date));
  const finalDue = dates[months - 1];
  const maxTerm = ncMaximumTerm(principal);
  if (maxTerm !== null && finalDue > shiftMonths(purchase, maxTerm))
    errors.push(`The final due date exceeds the North Carolina ${maxTerm}-month limit from the purchase date.`);

  // Work in integer cents. Round the accrued interest once per payment period.
  // If a long first period earns more interest than the scheduled payment,
  // carry unpaid interest on its own; it never earns interest itself.
  function amortize(regular: number, rows?: RetailInstallmentPayment[]) {
    let balance = principal;
    let unpaidInterest = 0;
    let lastPayment = 0;
    for (let i = 0; i < months; i++) {
      const interest = balance * contractRate * days[i] / 36_500;
      unpaidInterest += Math.round(interest + Number.EPSILON * interest);
      const payoff = balance + unpaidInterest;
      const payment = i === months - 1 ? payoff : Math.min(regular, payoff);
      const interestPaid = Math.min(unpaidInterest, payment);
      const principalPaid = payment - interestPaid;
      balance -= principalPaid;
      unpaidInterest -= interestPaid;
      lastPayment = payment;
      if (rows) rows.push({
        dueDate: isoDay(dates[i]), payment: payment / 100, principal: principalPaid / 100,
        interest: interestPaid / 100, balance: balance / 100,
      });
    }
    return lastPayment;
  }

  // Find the adjacent cent amounts that bracket a level payment, including
  // the effects of period-by-period interest rounding on the final payoff.
  let low = 0;
  let high = principal + Math.ceil(principal * contractRate * days[0] / 36_500);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (amortize(middle) > middle) low = middle;
    else high = middle;
  }
  const lowFinal = amortize(low);
  const highFinal = amortize(high);
  const lowIsBalloon = lowFinal * 100 > low * 125;
  const useHigherPayment = highFinal > 0 && (lowIsBalloon || high - highFinal < lowFinal - low);
  const regular = useHigherPayment ? high : low;
  const payments: RetailInstallmentPayment[] = [];
  const final = amortize(regular, payments);
  if ((months > 1 && regular === 0) || final === 0)
    return { errors: [...errors, "This balance cannot support the selected number of monthly payments in whole cents."], schedule: null };
  if (months > 1 && final * 100 > regular * 125)
    errors.push("The final payment exceeds 125% of the preceding regular payment. Shorten the term.");

  const amounts = payments.map(row => cents(row.payment));
  const total = amounts.reduce((sum, n) => sum + n, 0);
  const apr = retailInstallmentApr(principal, purchase, firstDue, amounts);
  const maxRate = ncMaximumRate(principal, purchase.getUTCFullYear() - modelYear, months);
  if (apr - maxRate > 1e-8)
    errors.push(`The calculated finance-charge rate (${apr.toFixed(4)}%) exceeds the North Carolina ${maxRate}% limit for this vehicle and deal. Lower the contract rate.`);
  return {
    errors,
    schedule: {
      amountFinanced, contractRate, apr: Math.round(apr * 100) / 100, maxRate,
      regularCount: months - 1, regularPayment: months === 1 ? 0 : regular / 100,
      finalPayment: final / 100, financeCharge: (total - principal) / 100,
      totalPayments: total / 100, totalSalePrice: (total + cents(down)) / 100,
      firstDueDate: isoDay(firstDue), finalDueDate: isoDay(finalDue), payments,
    },
  };
}
