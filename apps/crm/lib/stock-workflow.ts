import { z } from "zod";
import type { Workspace } from "./model";
import type { InventoryVehicle } from "./vehicles";

const amount = z.number().nonnegative().max(1000000).multipleOf(0.01);
const reference = z.string().trim().min(1).max(250);
const stockAction = { request_id: z.uuid(), inventory_id: z.uuid() };
export const matchOutcomes = {
  new: "New match",
  contacted: "Contacted",
  interested: "Interested",
  appointment: "Appointment set",
  declined: "Passed",
  purchased: "Purchased",
} as const;
export const stockCommands = [
  z.object({
    type: z.literal("acquire_appraisal"),
    request_id: z.uuid(),
    id: z.uuid(),
    revision: z.number().int().positive(),
    seller: reference,
    seller_customer_id: z.uuid().nullable(),
    stock_number: z.string().trim().min(1).max(40),
    acquired_on: z.iso.date(),
    purchase: amount,
    fees: amount,
    price: amount,
    mileage: z.number().int().min(0).max(2000000),
  }),
  z.object({
    type: z.literal("post_stock_cost"),
    ...stockAction,
    description: reference,
    amount: amount.positive(),
    vendor: z.string().trim().max(150).default(""),
    reference,
    file_id: z.uuid().nullable(),
    order_id: z.uuid().nullable(),
  }),
  z.object({
    type: z.literal("reverse_stock_cost"),
    ...stockAction,
    entry_id: z.uuid(),
    reason: reference,
  }),
  z.object({
    type: z.literal("dispose_stock"),
    ...stockAction,
    proceeds: amount,
    buyer: reference,
    reason: reference,
    sold_on: z.iso.date(),
  }),
  z.object({
    type: z.literal("reverse_stock_disposition"),
    ...stockAction,
    entry_id: z.uuid(),
    reason: reference,
  }),
  z.object({
    type: z.literal("review_stock_price"),
    ...stockAction,
    online: amount,
    asking: amount,
    expires: z.iso.date(),
    reason: reference,
  }),
  z.object({
    type: z.literal("set_buyer_match"),
    id: z.uuid(),
    inventory_id: z.uuid(),
    revision: z.number().int().min(0),
    outcome: z.enum([
      "new",
      "contacted",
      "interested",
      "appointment",
      "declined",
      "purchased",
    ]),
  }),
] as const;
export type StockCommand = z.infer<(typeof stockCommands)[number]>;
export type StockEntry = {
  id: string;
  org_id: string;
  inventory_id: string;
  kind:
    | "acquisition"
    | "opening"
    | "invoice"
    | "service"
    | "reversal"
    | "wholesale"
    | "wholesale_reversal"
    | "price_review";
  amount: number;
  description: string;
  reference: string;
  source_id: string | null;
  file_id: string | null;
  request?: StockCommand;
  details: Record<string, string | number>;
  created_at: string;
  created_by: string | null;
};
export type MatchResult = {
  id: string;
  org_id: string;
  customer_id: string;
  inventory_id: string;
  revision: number;
  outcome: keyof typeof matchOutcomes;
  updated_at: string;
};
export function stockEntries(ws: Workspace, stockId: string) {
  return (ws.stock_entries ?? [])
    .filter((e) => e.inventory_id === stockId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}
export function postedServiceCost(entries: StockEntry[], orderId: string) {
  return entries.find(
    (e) =>
      e.kind === "service" &&
      e.source_id === orderId &&
      !entries.some((r) => r.kind === "reversal" && r.source_id === e.id),
  );
}
export function approvedPriceReview(
  entries: StockEntry[],
  asking: number,
  online: number | null | undefined,
  today: string,
) {
  const latest = entries.find((e) => e.kind === "price_review");
  return latest &&
    latest.amount === online &&
    latest.details.asking === asking &&
    String(latest.details.expires) >= today
    ? latest
    : null;
}
export function openDisposition(entries: StockEntry[]) {
  return entries.find(
    (e) =>
      e.kind === "wholesale" &&
      !entries.some(
        (r) => r.kind === "wholesale_reversal" && r.source_id === e.id,
      ),
  );
}
export function soldException(ws: Workspace, v: InventoryVehicle) {
  return (
    v.status === "sold" &&
    !openDisposition(stockEntries(ws, v.id)) &&
    !ws.sales?.some(
      (s) =>
        s.status === "sold" &&
        (s.snapshot?.opportunity?.inventory_id === v.id ||
          ws.opportunities.some(
            (o) => o.id === s.opportunity_id && o.inventory_id === v.id,
          )),
    ) &&
    !ws.trades?.some(
      (t) => t.status === "wholesaled" && t.inventory_id === v.id,
    )
  );
}
export const stockErrors = [
  "Complete the retail sale in its deal, or record a wholesale disposition.",
  "Use the sold deal or wholesale disposition to return this vehicle to stock.",
  "Post actual costs from the stock workspace. Preparation items are estimates.",
  "Refresh the stock workspace and use the current record.",
  "This approved standalone appraisal needs complete vehicle details.",
  "That appraisal has already been acquired.",
  "This invoice or repair order has already been posted. Review its stock cost entry.",
  "An active deal or trade is linked. Resolve it before wholesale disposition.",
  "Only costs for active stock can be posted or reversed.",
  "Select a completed repair order or document linked to this vehicle.",
  "Review the amount, date and stock details.",
  "Refresh the matching customer and vehicle before saving.",
  "Use a new request key for changed details.",
  "That VIN or stock number is already in inventory.",
];
