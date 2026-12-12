import { jacketQuote } from "./deal-jacket";
import { fiSelectionMatches } from "./fi-menu";
import { calculateQuote } from "./finance";
import { gapProgram, gapEligible } from "./gap";
import {
  opportunityCustomer,
  type Customer,
  type Opportunity,
  type Quote,
} from "./model";
import { fullName, personFromCustomer, type Person } from "./people";
import {
  protectionProductMatches,
  selectedProtectionProducts,
  type ProtectionContract,
} from "./protection";
import { vehicleName, vinSchema } from "./vehicles";

export function gapWaiverQuote(o: Opportunity, quotes: Quote[]) {
  if (o.status === "lost") return null;
  const q = jacketQuote(o, quotes);
  if (
    !q ||
    !gapEligible(q.values) ||
    q.org_id !== o.org_id ||
    q.customer_id !== o.customer_id ||
    q.opportunity_id !== o.id ||
    (o.status !== "sold" && o.agreed_quote_id !== q.id)
  )
    return null;
  return q.values.products?.some((p) => p.gap_program === gapProgram)
    ? q
    : null;
}

function borrower(person: Person) {
  if (
    !person.first_name.trim() ||
    !person.last_name.trim() ||
    !person.address1.trim() ||
    !person.city.trim() ||
    !person.state.trim() ||
    !person.zip.trim()
  )
    throw Error(
      "Complete each borrower’s legal name and residence address before printing the GAP waiver.",
    );
  return {
    name: fullName(person),
    address: [
      [person.address1, person.address2].filter(Boolean).join(" "),
      person.city,
      [person.state, person.zip].join(" "),
    ].join(", "),
  };
}

export function gapWaiverTerms(o: Opportunity, c: Customer, q: Quote) {
  const agreed = gapWaiverQuote(o, [q]);
  if (
    !agreed ||
    agreed.id !== q.id ||
    c.id !== o.customer_id ||
    c.org_id !== o.org_id
  )
    throw Error("Open the agreed financed deal with Drive Max GAP selected.");
  const v = agreed.values;
  if (v.fiMenu && !fiSelectionMatches(v))
    throw Error(
      "Confirm the GAP election in the agreed F&I menu before printing.",
    );
  const items = v.products?.filter((p) => p.gap_program === gapProgram) ?? [];
  const p = items[0];
  if (items.length !== 1 || !p || p.term_months !== v.months)
    throw Error("Confirm one GAP election covering the agreed finance term.");
  const buyer = opportunityCustomer(c, o),
    car = agreed.vehicle_details;
  if (buyer.co_buyer_id && !buyer.co_buyer)
    throw Error(
      "Complete the co-buyer’s record before printing the GAP waiver.",
    );
  if (!car || !vinSchema.safeParse(car.vin).success)
    throw Error(
      "Complete the agreed vehicle VIN before printing the GAP waiver.",
    );
  const effectiveOn = v.purchaseDate;
  const installment = calculateQuote(v).installment;
  if (!effectiveOn || !installment?.schedule || installment.errors.length)
    throw Error(
      "Confirm the finance agreement date and schedule in Desking before printing the GAP waiver.",
    );
  return {
    dealNumber: o.id.slice(0, 8).toUpperCase(),
    effectiveOn,
    finalDueDate: installment.schedule.finalDueDate,
    buyer: borrower(personFromCustomer(buyer)),
    coBuyer: buyer.co_buyer ? borrower(buyer.co_buyer) : null,
    vin: car.vin,
    vehicle: vehicleName(car),
    price: p.price,
    months: p.term_months,
  };
}
export type GapWaiverTerms = ReturnType<typeof gapWaiverTerms>;

export type GapPacketSelection = {
  opportunityId: string;
  quoteId: string;
  terms: GapWaiverTerms;
  index: number;
};

/** Place the waiver among the agreements in the buyer's elected product order. */
export function selectedGapPacket(
  o: Opportunity,
  buyer: Customer,
  q: Quote,
): GapPacketSelection {
  const agreed = gapWaiverQuote(o, [q]);
  if (!agreed || agreed.id !== q.id)
    throw Error("Open the agreed Drive Max financed deal with GAP selected.");
  const products = agreed.values.products ?? [];
  const position = products.findIndex((p) => p.gap_program === gapProgram);
  const serviceIds = new Set(
    selectedProtectionProducts(agreed).map((p) => p.id),
  );
  return {
    opportunityId: o.id,
    quoteId: agreed.id,
    terms: gapWaiverTerms(o, buyer, agreed),
    index: products.slice(0, position).filter((p) => serviceIds.has(p.id))
      .length,
  };
}

/** Resolve permanent contract IDs against the elected products, in signing order. */
export function orderGapPacketContracts(
  o: Opportunity,
  q: Quote,
  contracts: ProtectionContract[],
  gap: GapPacketSelection,
) {
  // Empty is a request to print just the separate GAP waiver.
  if (!contracts.length) return [];
  const products = selectedProtectionProducts(q);
  if (products.length !== contracts.length)
    throw Error(
      "Prepare all elected service contracts before printing the complete product packet.",
    );
  return products.map((p) => {
    const c = contracts.find((item) => item.product_id === p.id);
    if (
      !c ||
      c.org_id !== o.org_id ||
      c.customer_id !== o.customer_id ||
      c.opportunity_id !== o.id ||
      c.vin !== gap.terms.vin ||
      (o.status !== "sold" && c.status === "canceled") ||
      !protectionProductMatches(p, c)
    )
      throw Error(
        "The issued contracts differ from the agreed products. Refresh the deal and review its coverage.",
      );
    return c;
  });
}
