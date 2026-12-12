import { z } from "zod";
import { currentTrade, currentVehicleQuote, reviewedTax } from "./deal-jacket";
import { customerFIProduct, fiSelectionMatches } from "./fi-menu";
import { gapProgram } from "./gap";
import { calculateQuote, isDriveMaxFinancing } from "./finance";
import {
  opportunityCustomer,
  type Customer,
  type Opportunity,
  type Quote,
} from "./model";
import {
  fullName,
  mailingAddress,
  personFromCustomer,
  type Person,
} from "./people";
import { vehicleName, vinSchema } from "./vehicles";

const shortText = z.string().trim().max(250);
const currency = z
  .number()
  .finite()
  .min(0)
  .max(1_000_000)
  .refine(
    (n) => Math.abs(n * 100 - Math.round(n * 100)) < 0.000001,
    "Enter dollar amounts with no more than two decimal places.",
  );
const extraCharge = z.object({
  label: shortText,
  payee: shortText,
  amount: currency,
});
export const retailInstallmentDetailsSchema = z.object({
  garagingAddress: shortText,
  vehicleBodyStyle: shortText,
  tradeBodyStyle: shortText,
  tradeLienholder: shortText,
  liabilityLimits: shortText,
  sellerRepresentative: shortText,
  representativeTitle: shortText,
  titleFee: currency.nullable(),
  registrationFee: currency.nullable(),
  lienFee: currency.nullable(),
  accessoryItems: z.array(extraCharge).max(40),
  otherItems: z.array(extraCharge).max(40),
  rebateSource: shortText,
  rebateAmount: currency,
  termsConfirmed: z.boolean(),
  lossPayeeConfirmed: z.boolean(),
  productsConfirmed: z.boolean(),
});
export type RetailInstallmentDetails = z.infer<
  typeof retailInstallmentDetailsSchema
>;

type Buyer = { name: string; address: string; mailingAddress: string };
type ContractLine = { label: string; amount: number };
export type RetailInstallmentContract = {
  version: 1;
  dealNumber: string;
  purchaseDate: string;
  sellerRepresentative: string;
  representativeTitle: string;
  buyer: Buyer;
  coBuyer: Buyer | null;
  vehicle: {
    description: string;
    bodyStyle: string;
    vin: string;
    stockNumber: string;
    mileage: number;
  };
  trade: {
    description: string;
    bodyStyle: string;
    vin: string;
    lienholder: string;
  } | null;
  garagingAddress: string;
  insurance: {
    company: string;
    policyNumber: string;
    startDate: string;
    endDate: string;
    liabilityLimits: string;
    comprehensiveDeductible: number;
    collisionDeductible: number;
  };
  charges: ContractLine[];
  products: {
    name: string;
    provider: string;
    coverage: string;
    price: number;
  }[];
  productTotal: number;
  cashDown: number;
  disclosedDown: number;
  amountFinanced: number;
  contractRate: number;
  apr: number;
  financeCharge: number;
  totalPayments: number;
  totalSalePrice: number;
  firstDueDate: string;
  firstDueDays: number;
  finalDueDate: string;
  regularCount: number;
  regularPayment: number;
  finalPayment: number;
};

type Address = Pick<Person, "address1" | "address2" | "city" | "state" | "zip">;
const completeAddress = (a: Address) =>
  !!(a.address1?.trim() && a.city?.trim() && a.state?.trim() && a.zip?.trim());
const addressText = (a: Address) =>
  [
    [a.address1, a.address2].filter(Boolean).join(" "),
    a.city,
    [a.state, a.zip].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
const cents = (n: number) => Math.round(n * 100);
function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function defaultRetailInstallmentDetails(
  o: Opportunity,
  customer: Customer,
): RetailInstallmentDetails {
  const buyer = personFromCustomer(opportunityCustomer(customer, o));
  const common = o.paperwork?.$common || {};
  const sharedText = (key: string) =>
    typeof common[key] === "string" ? (common[key] as string) : "";
  return {
    garagingAddress: completeAddress(buyer) ? addressText(buyer) : "",
    vehicleBodyStyle: sharedText("vehicle.body"),
    tradeBodyStyle: sharedText("trade.body"),
    tradeLienholder: sharedText("trade.lienholder"),
    sellerRepresentative: sharedText("dealer.representative"),
    representativeTitle: "",
    liabilityLimits: "",
    titleFee: null,
    registrationFee: null,
    lienFee: null,
    accessoryItems: [],
    otherItems: [],
    rebateAmount: 0,
    rebateSource: "",
    termsConfirmed: false,
    lossPayeeConfirmed: false,
    productsConfirmed: false,
  };
}

function contractBuyer(person: Person, label: string): Buyer {
  requireValue(
    person.first_name?.trim() &&
      person.last_name?.trim() &&
      completeAddress(person),
    "Complete the " +
      label +
      "’s legal name and residence address in the customer record.",
  );
  const mail = mailingAddress(person);
  requireValue(
    completeAddress(mail),
    "Complete the " + label + "’s separate mailing address.",
  );
  return {
    name: fullName(person),
    address: addressText(person),
    mailingAddress: person.mailing_different
      ? addressText(mail)
      : "Same as residence",
  };
}

function itemizedCharges(
  items: RetailInstallmentDetails["otherItems"],
  quoted: number,
  label: string,
) {
  const totalCents = items.reduce((acc, i) => acc + cents(i.amount), 0);
  requireValue(
    totalCents === cents(quoted),
    "The " +
      label +
      " itemization must equal the amount on the agreed proposal.",
  );
  return items.map((i) => {
    requireValue(
      i.label && i.payee && i.amount > 0,
      "Enter the purpose, payee and positive amount for each " +
        label +
        " item.",
    );
    return { label: i.label + " paid to " + i.payee, amount: i.amount };
  });
}

export function buildRetailInstallmentContract(input: {
  opportunity: Opportunity;
  customer: Customer;
  quote: Quote | null;
  details: RetailInstallmentDetails;
}): RetailInstallmentContract {
  const { opportunity: o, customer } = input;
  requireValue(
    o.status !== "lost" &&
      o.customer_id === customer.id &&
      o.org_id === customer.org_id,
    "Select the buyer’s active or sold opportunity.",
  );
  const closed = o.status === "sold";
  const q = closed ? o.sale_snapshot?.quote : input.quote;
  requireValue(
    q &&
      q.customer_id === customer.id &&
      q.org_id === customer.org_id &&
      q.opportunity_id === o.id,
    "This contract requires a matching agreed proposal or closing snapshot.",
  );
  requireValue(
    closed
      ? !!o.sale_snapshot?.customer
      : o.agreed_quote_id === q.id &&
          currentVehicleQuote(o, q) &&
          currentTrade(o, q),
    "Select an agreed proposal for the current buyer, vehicle and trade.",
  );
  if (closed)
    requireValue(
      o.sale_snapshot?.customer.id === customer.id &&
        o.sale_snapshot.customer.org_id === customer.org_id,
      "The customer in the closing snapshot does not match this deal.",
    );
  const v = q.values;
  requireValue(
    isDriveMaxFinancing(v),
    "Select Drive Max in-house financing in desking and agree to the updated proposal.",
  );
  requireValue(reviewedTax(v), "Confirm the tax on the agreed proposal.");
  const purchaseDate = v.purchaseDate;
  requireValue(
    purchaseDate && z.iso.date().safeParse(purchaseDate).success,
    "Set the actual purchase date in desking.",
  );
  requireValue(
    !closed || o.sold_on === purchaseDate,
    "The closing date must match the agreed contract purchase date.",
  );
  const d = retailInstallmentDetailsSchema.parse(input.details);
  requireValue(
    d.termsConfirmed,
    "Confirm the North Carolina consumer sale, registered buyers, cash paid and charges.",
  );
  requireValue(
    d.garagingAddress &&
      /\b\d{5}(?:-\d{4})?\b/.test(d.garagingAddress) &&
      !/\bp\.?\s*o\.?\s*box\b/i.test(d.garagingAddress),
    "Enter the vehicle’s physical garaging street address, city, state and ZIP.",
  );
  requireValue(
    d.sellerRepresentative && d.representativeTitle,
    "Enter the signing dealer representative and title.",
  );
  requireValue(
    !d.rebateAmount && !d.rebateSource,
    "Use the cash down payment recorded on the agreed proposal. An additional credit must be agreed in desking.",
  );
  const c = opportunityCustomer(customer, o);
  const person = personFromCustomer(c);
  requireValue(
    person.state?.trim().toUpperCase() === "NC",
    "This North Carolina contract requires a North Carolina resident buyer.",
  );
  requireValue(
    !c.co_buyer_id || c.co_buyer,
    "Complete the registered co-buyer record before printing.",
  );
  const buyer = contractBuyer(person, "buyer");
  const coBuyer = c.co_buyer ? contractBuyer(c.co_buyer, "co-buyer") : null;
  const vehicle = q.vehicle_details;
  requireValue(
    vehicle &&
      vehicle.year &&
      vehicle.make?.trim() &&
      vehicle.model?.trim() &&
      vehicle.stock_number?.trim() &&
      vinSchema.safeParse(vehicle.vin).success &&
      vehicle.mileage != null &&
      Number.isInteger(vehicle.mileage) &&
      vehicle.mileage >= 0 &&
      d.vehicleBodyStyle,
    "Complete the agreed vehicle’s year, make, model, VIN, body style, stock number and mileage.",
  );
  requireValue(
    v.vehicleModelYear === vehicle.year &&
      (closed ||
        !o.vehicle_details?.year ||
        vehicle.year === o.vehicle_details.year),
    "The desking model year must match the agreed vehicle.",
  );
  const trade = q.trade_snapshot;
  if (trade) {
    requireValue(
      trade.year &&
        trade.make?.trim() &&
        trade.model?.trim() &&
        vinSchema.safeParse(trade.vin).success &&
        d.tradeBodyStyle,
      "Complete the trade-in year, make, model, body style and VIN.",
    );
    requireValue(
      cents(trade.allowance) === cents(v.tradeAllowance) &&
        cents(trade.payoff) === cents(v.payoff),
      "The trade allowance and payoff must match the trade on the agreed proposal.",
    );
  } else {
    requireValue(
      !v.tradeAllowance && !v.payoff && !o.trade && !o.trade_vehicle?.trim(),
      "Include the trade vehicle on the agreed proposal before issuing its allowance or payoff.",
    );
  }
  requireValue(
    !v.payoff || d.tradeLienholder,
    "Enter the payee for the trade-in lien payoff.",
  );
  const ins = closed ? o.sale_snapshot?.insurance : c.insurance;
  requireValue(
    ins &&
      ins.company?.trim() &&
      ins.policy_number?.trim() &&
      ins.effective_from &&
      ins.effective_to &&
      z.iso.date().safeParse(ins.effective_from).success &&
      z.iso.date().safeParse(ins.effective_to).success &&
      ins.effective_from <= purchaseDate &&
      purchaseDate < ins.effective_to,
    "Enter the insurer, policy number and dates for a policy in force on the purchase date.",
  );
  const deductibleOK = (amount: number | null): amount is number =>
    typeof amount === "number" &&
    currency.safeParse(amount).success &&
    amount <= 1000;
  requireValue(
    deductibleOK(ins.comprehensive_deductible) &&
      deductibleOK(ins.collision_deductible),
    "Both comprehensive and collision deductibles must be recorded and each must be $1,000 or less.",
  );
  requireValue(
    d.liabilityLimits && d.lossPayeeConfirmed,
    "Enter the liability limits and verify the coverage and Drive Max Used Cars LLC loss-payee endorsement.",
  );
  const rebate = v.rebateAmount ?? 0;
  requireValue(
    !rebate || v.rebateSource?.trim(),
    "Identify the source of the buyer-assigned rebate on the agreed proposal.",
  );
  const amounts = [
    rebate,
    v.price,
    v.docFee,
    v.titleFee,
    v.downPayment,
    v.tradeAllowance,
    v.payoff,
    v.tax,
    v.otherTaxes ?? 0,
    v.addOns ?? 0,
    v.serviceContract ?? 0,
  ];
  requireValue(
    v.price > 0 && amounts.every((n) => currency.safeParse(n).success),
    "Each agreed charge, credit and cash amount must be a nonnegative figure in dollars and cents.",
  );
  const quotedProducts = v.products ?? [];
  if (
    v.fiMenu &&
    (v.fiMenu.selected !== null || quotedProducts.length || v.serviceContract)
  ) {
    requireValue(
      fiSelectionMatches(v),
      "Record an itemized F&I election matching the agreed proposal and its product total.",
    );
  } else if (v.serviceContract) {
    const itemizedCents = quotedProducts.reduce(
      (sum, p) => sum + cents(p.price),
      0,
    );
    requireValue(
      itemizedCents === cents(v.serviceContract),
      "Itemize the optional product total on the agreed proposal before issuing the contract.",
    );
  }
  requireValue(
    !quotedProducts.length || d.productsConfirmed,
    "Confirm the selected products and applicable separate elections and agreements.",
  );
  const products = quotedProducts.map((p) => {
    const row = customerFIProduct(p);
    requireValue(
      row.provider?.trim() && currency.safeParse(row.price).success,
      "Each elected product needs its actual provider/payee and retail price.",
    );
    if (p.kind === "gap")
      requireValue(
        p.term_months > 0,
        "Enter the term of the elected GAP waiver before printing.",
      );
    return {
      name: row.name,
      provider: row.provider,
      coverage: [
        row.description,
        row.coverage,
        p.gap_program === gapProgram ? "" : `Deductible $${row.deductible.toFixed(2)}`,
      ]
        .filter(Boolean)
        .join(" / "),
      price: row.price,
    };
  });
  const productTotal = products.reduce((n, p) => n + cents(p.price), 0) / 100;
  const fees = [d.titleFee, d.registrationFee, d.lienFee];
  requireValue(
    (!v.titleFee || fees.every((f) => f !== null)) &&
      fees.reduce<number>((sum, n) => sum + cents(n ?? 0), 0) ===
        cents(v.titleFee),
    "Itemize title, registration/plate and lien recording fees to match the agreed DMV total.",
  );
  const quote = calculateQuote(v);
  const charges: ContractLine[] = [
    { label: "Vehicle cash sale price", amount: v.price },
    ...itemizedCharges(d.accessoryItems, v.addOns ?? 0, "accessory"),
    { label: "Dealer administrative fee paid to Drive Max", amount: v.docFee },
    { label: "NC highway use tax paid to the State", amount: quote.tax },
    { label: "Certificate of title fee paid to DMV", amount: d.titleFee ?? 0 },
    {
      label: "Registration / plate fee paid to DMV",
      amount: d.registrationFee ?? 0,
    },
    { label: "Lien recording fee paid to DMV", amount: d.lienFee ?? 0 },
    ...itemizedCharges(d.otherItems, v.otherTaxes ?? 0, "other charge"),
    {
      label: "Selected optional products, itemized below",
      amount: productTotal,
    },
    { label: "Subtract cash down payment received", amount: -v.downPayment },
    ...(rebate
      ? [
          {
            label:
              "Subtract buyer-assigned rebate from " + v.rebateSource!.trim(),
            amount: -rebate,
          },
        ]
      : []),
    { label: "Subtract gross trade-in allowance", amount: -v.tradeAllowance },
    {
      label:
        "Trade payoff" +
        (d.tradeLienholder && v.payoff ? " paid to " + d.tradeLienholder : ""),
      amount: v.payoff,
    },
    { label: "Prepaid finance charge", amount: 0 },
  ];
  const amountFinanced =
    charges.reduce((sum, line) => sum + cents(line.amount), 0) / 100;
  requireValue(
    cents(amountFinanced) === cents(quote.balance),
    "The contract itemization does not match the agreed amount financed.",
  );
  // Use cash paid toward the vehicle; carry any negative trade equity as additional credit.
  const disclosedDown =
    (cents(v.downPayment) +
      cents(rebate) +
      Math.max(0, cents(v.tradeAllowance) - cents(v.payoff))) /
    100;
  requireValue(
    v.daysToFirstPayment != null,
    "Select a first payment 30 to 45 days after purchase.",
  );
  const s = quote.installment?.schedule;
  requireValue(
    s && !quote.installment?.errors.length,
    quote.installment?.errors.join(" ") ||
      "Review the contract payment schedule.",
  );
  return {
    version: 1,
    dealNumber: o.id.slice(0, 8).toUpperCase(),
    purchaseDate,
    sellerRepresentative: d.sellerRepresentative,
    representativeTitle: d.representativeTitle,
    buyer,
    coBuyer,
    garagingAddress: d.garagingAddress,
    vehicle: {
      description: vehicleName(vehicle),
      bodyStyle: d.vehicleBodyStyle,
      vin: vehicle.vin,
      stockNumber: vehicle.stock_number,
      mileage: vehicle.mileage,
    },
    trade: trade
      ? {
          description: vehicleName(trade),
          bodyStyle: d.tradeBodyStyle,
          vin: trade.vin,
          lienholder: d.tradeLienholder,
        }
      : null,
    insurance: {
      company: ins.company,
      policyNumber: ins.policy_number,
      startDate: ins.effective_from,
      endDate: ins.effective_to,
      liabilityLimits: d.liabilityLimits,
      comprehensiveDeductible: ins.comprehensive_deductible,
      collisionDeductible: ins.collision_deductible,
    },
    charges,
    products,
    productTotal,
    cashDown: v.downPayment,
    disclosedDown,
    amountFinanced,
    contractRate: s.contractRate,
    apr: s.apr,
    financeCharge: s.financeCharge,
    totalPayments: s.totalPayments,
    totalSalePrice: s.totalSalePrice,
    firstDueDate: s.firstDueDate,
    firstDueDays: v.daysToFirstPayment,
    finalDueDate: s.finalDueDate,
    regularCount: s.regularCount,
    regularPayment: s.regularPayment,
    finalPayment: s.finalPayment,
  };
}
