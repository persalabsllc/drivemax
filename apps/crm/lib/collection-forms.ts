import { jacketQuote } from "./deal-jacket";
import { calculateQuote, isDriveMaxFinancing } from "./finance";
import {
  opportunityCustomer,
  type Customer,
  type Opportunity,
  type Quote,
} from "./model";
import { fullName, personFromCustomer } from "./people";
import type { RetailInstallmentContract } from "./retail-installment";
import { vehicleName, vinSchema } from "./vehicles";

export type CollectionFormTerms = Pick<
  RetailInstallmentContract,
  | "dealNumber"
  | "firstDueDate"
  | "finalDueDate"
  | "regularCount"
  | "regularPayment"
  | "finalPayment"
  | "purchaseDate"
> & { buyer: string; coBuyer: string | null; vehicle: string; vin: string };

export function collectionFormsQuote(o: Opportunity, quotes: Quote[]) {
  if (o.status === "lost") return null;
  const q = jacketQuote(o, quotes);
  if (
    !q ||
    q.org_id !== o.org_id ||
    q.opportunity_id !== o.id ||
    q.customer_id !== o.customer_id ||
    !isDriveMaxFinancing(q.values)
  )
    return null;
  return o.status === "sold" || q.id === o.agreed_quote_id ? q : null;
}

export function issuedCollectionTerms(
  c: RetailInstallmentContract,
): CollectionFormTerms {
  if (c.version !== 1) throw new Error("This contract edition is unavailable.");
  return {
    dealNumber: c.dealNumber,
    purchaseDate: c.purchaseDate,
    buyer: c.buyer.name,
    coBuyer: c.coBuyer?.name ?? null,
    vehicle: c.vehicle.description,
    vin: c.vehicle.vin,
    firstDueDate: c.firstDueDate,
    finalDueDate: c.finalDueDate,
    regularCount: c.regularCount,
    regularPayment: c.regularPayment,
    finalPayment: c.finalPayment,
  };
}

export function proposedCollectionTerms(
  o: Opportunity,
  customer: Customer,
  q: Quote,
): CollectionFormTerms {
  const accepted = collectionFormsQuote(o, [q]);
  if (
    !accepted ||
    accepted.id !== q.id ||
    customer.id !== o.customer_id ||
    customer.org_id !== o.org_id
  )
    throw new Error(
      "Open the agreed Drive Max financed proposal for this buyer.",
    );
  const activeCustomer = opportunityCustomer(customer, o);
  const vehicle = accepted.vehicle_details;
  const result = calculateQuote(accepted.values).installment;
  const schedule = result?.schedule;
  if (!schedule || result.errors.length || !accepted.values.purchaseDate)
    throw new Error(
      "Confirm the installment schedule in Desking before preparing the financing forms.",
    );
  const buyer = fullName(personFromCustomer(activeCustomer));
  if (
    !buyer ||
    !vehicle ||
    !vinSchema.safeParse(vehicle.vin).success ||
    (activeCustomer.co_buyer_id && !activeCustomer.co_buyer)
  )
    throw new Error(
      "Complete the registered buyers and agreed vehicle VIN before preparing the financing forms.",
    );
  return {
    dealNumber: o.id.slice(0, 8).toUpperCase(),
    purchaseDate: accepted.values.purchaseDate,
    buyer,
    coBuyer: activeCustomer.co_buyer ? fullName(activeCustomer.co_buyer) : null,
    vehicle: vehicleName(vehicle),
    vin: vehicle.vin,
    firstDueDate: schedule.firstDueDate,
    finalDueDate: schedule.finalDueDate,
    regularCount: schedule.regularCount,
    regularPayment: schedule.regularPayment,
    finalPayment: schedule.finalPayment,
  };
}
