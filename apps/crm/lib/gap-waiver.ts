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
