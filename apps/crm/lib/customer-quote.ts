import type { Customer, PrintableQuote } from "./model";
import { assignedRebate, calculateQuote, deskPayment } from "./finance";
import { productsTotal } from "./operations";
import { fiCoverage, fiProductName } from "./fi-menu";
import { gapDescription, gapProgram } from "./gap";
import { deskingPaymentOptions } from "./desking";
import { vehicleName } from "./vehicles";

export type QuoteRecipient = Pick<Customer, "name" | "email" | "phone">;
type PriceRow = { label: string; amount: number };
export const quoteMoney = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Only fields used on a customer-facing document leave this boundary. */
export function customerQuotePresentation(
  q: PrintableQuote,
  c: QuoteRecipient | null,
) {
  const v = q.values,
    finance = v.mode !== "cash",
    math = calculateQuote(v);
  const showApr = v.customerPresentation === 2 || v.showAPR !== false;
  const coverage = productsTotal(v),
    itemize = v.showProtectionProducts !== false;
  const showCoverage = v.customerPresentation === 2 || itemize;
  const priceRows: PriceRow[] = [{ label: "Vehicle price", amount: v.price }];
  if (v.addOns) priceRows.push({ label: "Taxable add-ons", amount: v.addOns });
  priceRows.push({ label: "Document fee", amount: v.docFee });
  if (showCoverage && coverage !== 0)
    priceRows.push({
      label:
        v.customerPresentation === 2
          ? "Optional coverage total"
          : "Protection products",
      amount: coverage,
    });
  priceRows.push(
    { label: "Highway-use tax", amount: math.tax },
    { label: "Title / registration", amount: v.titleFee },
  );
  if (v.otherTaxes)
    priceRows.push({ label: "Other taxes", amount: v.otherTaxes });
  if (assignedRebate(v))
    priceRows.push({
      label: "Buyer-assigned rebate · " + v.rebateSource,
      amount: -assignedRebate(v),
    });
  const trade = q.trade_snapshot;
  const hasTrade = Boolean(trade || v.tradeAllowance || v.payoff);
  if (hasTrade)
    priceRows.push(
      { label: "Trade allowance", amount: -v.tradeAllowance || 0 },
      { label: "Trade payoff", amount: v.payoff },
    );
  const balance = Math.max(0, math.balance),
    credit = Math.max(0, -math.balance);
  const days = v.daysToFirstPayment ?? 30;
  const { terms, downs } = deskingPaymentOptions(v);
  const options = finance
    ? terms.map((t, i) => ({
        months: t.months,
        apr: showApr && !math.installment ? t.apr : null,
        contractRate: math.installment ? t.apr : null,
        payments: downs.map((down, j) => {
          const result = deskPayment(
            { ...v, ...t, downPayment: down },
            math.total - down,
          );
          return {
            amount: result.payment,
            available: !result.installment?.errors.length,
            credit: Math.max(0, Math.round((down - math.total) * 100) / 100),
            selected:
              i === (v.selectedOption ?? 2) &&
              j === (v.selectedDown ?? 0) &&
              t.months === v.months &&
              t.apr === v.apr &&
              down === v.downPayment,
          };
        }),
      }))
    : [];
  const products = itemize
    ? (v.products ?? []).map((p) => ({
        name: fiProductName(p),
        amount: p.price,
        terms: [
          fiCoverage(p),
          p.gap_program === gapProgram ? gapDescription : "",
          p.gap_program !== gapProgram && Number.isFinite(p.deductible)
            ? quoteMoney(p.deductible) + " deductible"
            : "",
        ]
          .filter(Boolean)
          .join(" · "),
      }))
    : [];
  const prepared = new Date(q.created_at);
  const tradeLabel = trade
    ? [trade.year, trade.make, trade.model].some(Boolean)
      ? vehicleName(trade)
      : trade.description
    : "";
  return {
    finance,
    prepared: Number.isFinite(prepared.getTime())
      ? prepared.toLocaleDateString("en-US", {
          timeZone: "America/New_York",
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "",
    customer: c?.name || "Guest",
    contact: [c?.phone, c?.email].filter(Boolean).join(" · "),
    vehicle: q.vehicle || "Vehicle to be selected",
    stock: q.vehicle_details?.stock_number || "",
    vin: q.vehicle_details?.vin || "",
    trade: hasTrade
      ? {
          label: tradeLabel || "Trade details not recorded",
          vin: trade?.vin || "",
          mileage: trade?.mileage ?? null,
        }
      : null,
    priceRows,
    products,
    coverage,
    coverageOmitted: coverage > 0 && !itemize,
    total: math.total,
    down: v.downPayment,
    balance,
    credit,
    payment: finance ? math.payment : null,
    days,
    months: v.months,
    apr: showApr ? math.disclosedApr : null,
    firstDueDate: math.installment?.schedule?.firstDueDate,
    options,
    downs: finance ? downs : [],
    disclosure: finance
      ? "Estimate only. Financing is subject to lender approval. Final terms appear in the signed agreement."
      : "Estimate only. Final terms appear in the signed purchase agreement.",
  };
}
export type CustomerQuotePresentation = ReturnType<
  typeof customerQuotePresentation
>;
export function customerQuoteLines(
  q: PrintableQuote,
  c: QuoteRecipient | null,
): [string, string][] {
  const p = customerQuotePresentation(q, c);
  const rows: [string, string][] = [
    ["Prepared for", p.customer],
    ["Vehicle", p.vehicle],
  ];
  if (p.stock) rows.push(["Stock", p.stock]);
  if (p.vin) rows.push(["VIN", p.vin]);
  if (p.trade) rows.push(["Trade-in", p.trade.label]);
  rows.push(
    ...p.priceRows.map(({ label, amount }): [string, string] => [
      label,
      quoteMoney(amount),
    ]),
  );
  for (const product of p.products)
    rows.push([
      product.name,
      quoteMoney(product.amount) + " · " + product.terms,
    ]);
  rows.push(
    ["Total after trade and fees", quoteMoney(p.total)],
    ["Proposed down payment", quoteMoney(p.down)],
    [
      p.finance ? "Balance to finance" : "Remaining cash balance",
      quoteMoney(p.balance),
    ],
  );
  if (p.credit) rows.push(["Estimated excess credit", quoteMoney(p.credit)]);
  if (p.finance)
    rows.push(
      ["Estimated payment", quoteMoney(p.payment ?? 0) + " / month"],
      [
        "Financing",
        p.months + " months" + (p.apr !== null ? " at " + p.apr + "% APR" : ""),
      ],
      ["First payment", p.firstDueDate ?? p.days + " days after contract"],
    );
  return rows;
}
