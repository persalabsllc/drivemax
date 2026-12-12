import { currentTrade, currentVehicleQuote } from "./deal-jacket";
import { calculateQuote } from "./finance";
import {
  fullMoney,
  type Opportunity,
  type Quote,
  type QuoteValues,
} from "./model";
import { productsTotal } from "./operations";

// Callers pass proposals in the same newest-first order as Proposal history.
export function workingDeskProposal(
  opportunity: Opportunity | undefined,
  proposals: Quote[],
  focusedId?: string | null,
): Quote | undefined {
  if (!opportunity) return undefined;
  if (opportunity.status === "sold" || opportunity.status === "lost")
    return opportunity.sale_snapshot?.quote ?? undefined;

  const forVehicle = proposals.filter((q) =>
    currentVehicleQuote(opportunity, q),
  );
  const forTrade = forVehicle.filter((q) => currentTrade(opportunity, q));
  return (
    forTrade.find((q) => q.id === focusedId) ?? forTrade[0] ?? forVehicle[0]
  );
}

export function proposalLabel(proposals: Quote[], id: string) {
  const index = proposals.findIndex((q) => q.id === id);
  return index < 0 ? "Saved proposal" : `Proposal ${proposals.length - index}`;
}

type Comparison = { label: string; from: string; to: string };

export function changedDeskFigures(
  previous: QuoteValues,
  next: QuoteValues,
): Comparison[] {
  const before = calculateQuote(previous);
  const after = calculateQuote(next);
  const method = (v: QuoteValues) =>
    v.mode === "cash"
      ? "Cash"
      : v.financingSource === "drive-max"
        ? "Drive Max financing"
        : "Finance";
  const terms = (v: QuoteValues) =>
    v.mode === "cash"
      ? "Cash"
      : `${v.months} mo · ${calculateQuote(v).disclosedApr}% APR`;
  const payment = (v: QuoteValues, amount: number) =>
    v.mode === "cash" ? "—" : fullMoney(amount);
  const rows: [string, string, string][] = [
    ["Purchase type", method(previous), method(next)],
    ["Selling price", fullMoney(previous.price), fullMoney(next.price)],
    [
      "Trade allowance",
      fullMoney(previous.tradeAllowance),
      fullMoney(next.tradeAllowance),
    ],
    ["Trade payoff", fullMoney(previous.payoff), fullMoney(next.payoff)],
    ["Cash down", fullMoney(previous.downPayment), fullMoney(next.downPayment)],
    [
      "Optional products",
      fullMoney(productsTotal(previous)),
      fullMoney(productsTotal(next)),
    ],
    [
      "Total after trade and payoff",
      fullMoney(before.total),
      fullMoney(after.total),
    ],
    ["Financing terms", terms(previous), terms(next)],
    [
      "Monthly payment",
      payment(previous, before.payment),
      payment(next, after.payment),
    ],
  ];
  return rows
    .filter(([, from, to]) => from !== to)
    .map(([label, from, to]) => ({ label, from, to }));
}
