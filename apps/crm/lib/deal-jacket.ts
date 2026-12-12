import { calculateQuote, isDriveMaxFinancing } from "./finance";
import type { Opportunity, Quote, QuoteValues } from "./model";
import type { Trade } from "./vehicles";

export const dealJacketErrors = [
  "Select a saved proposal for the current vehicle and trade.",
  "Confirm the VIN and review tax before accepting this proposal.",
  "The agreed proposal changed. Reopen the deal and review it again.",
  "A manager must document the signed paper deal.",
  "Assign funding to an active finance manager or manager.",
  "Only the funding owner or a manager can change these funding details.",
  "Select a deal document for this stipulation.",
  "The deal changed before the proposal was saved. Refresh and review the vehicle and figures.",
];

export function currentVehicleQuote(o: Opportunity, q: Quote) {
  const vin = o.vehicle_details?.vin?.trim().toUpperCase();
  return (
    q.opportunity_id === o.id &&
    q.customer_id === o.customer_id &&
    (q.inventory_id ?? null) === o.inventory_id &&
    (!!o.inventory_id || q.vehicle === o.vehicle_interest) &&
    (!vin ||
      !q.vehicle_details?.vin ||
      q.vehicle_details.vin.toUpperCase() === vin)
  );
}

const tradeKeys: (keyof Trade)[] = [
  "vin",
  "mileage",
  "allowance",
  "acv",
  "payoff",
  "year",
  "make",
  "model",
  "trim",
  "description",
];
export function currentTrade(o: Opportunity, q: Quote) {
  return tradeKeys.every(
    (k) => (o.trade?.[k] ?? null) === (q.trade_input?.[k] ?? null),
  );
}

export function jacketQuote(o: Opportunity, quotes: Quote[]) {
  if (o.status === "sold" || o.status === "lost")
    return o.sale_snapshot?.quote ?? null;
  const candidates = quotes.filter(
    (q) => currentVehicleQuote(o, q) && currentTrade(o, q),
  );
  if (o.agreed_quote_id)
    return candidates.find((q) => q.id === o.agreed_quote_id) ?? null;
  return (
    candidates.sort(
      (a, b) =>
        b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
    )[0] ?? null
  );
}

export function taxBasis(v: QuoteValues) {
  return [v.price, v.docFee, v.addOns ?? 0, v.tradeAllowance]
    .map((n) => Math.round(n * 100))
    .join("/");
}
export function reviewedTax(v: QuoteValues) {
  return (
    v.taxMode === "auto" ||
    (v.taxMode === "manual" &&
      !!v.taxReason?.trim() &&
      v.taxReason.trim() !== "Previously saved estimate" &&
      v.reviewedTaxBasis === taxBasis(v))
  );
}
export function canAgree(o: Opportunity, q: Quote) {
  return (
    currentVehicleQuote(o, q) &&
    currentTrade(o, q) &&
    !!q.vehicle_details?.vin &&
    (!isDriveMaxFinancing(q.values) ||
      (q.vehicle_details.year === q.values.vehicleModelYear &&
       (o.vehicle_details?.year == null || o.vehicle_details.year === q.values.vehicleModelYear) &&
       calculateQuote(q.values).installment?.errors.length === 0)) &&
    reviewedTax(q.values)
  );
}
export function recommendedPack(o: Opportunity, q?: Quote | null) {
  return o.trade ||
    o.trade_vehicle ||
    q?.trade_snapshot ||
    q?.values.tradeAllowance ||
    q?.values.payoff
    ? "with-trade"
    : "without-trade";
}
