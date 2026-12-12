import { connectedCall, textCommand } from "./contact-outcomes";
import { jacketQuote } from "./deal-jacket";
import { isDriveMaxFinancing } from "./finance";
import { fundingStages, type BuyerPreference, type InventoryPrep } from "./sales-work-schema";
export * from "./sales-work-schema";
import {
  canManage,
  dayKey,
  isOpenTask,
  myStaffId,
  opportunityOpen,
  type Workspace,
  type Opportunity,
} from "./model";
import { vehicleName, type InventoryVehicle } from "./vehicles";
export type WorkItem = {
  key: string;
  kind:
    | "reply"
    | "lead"
    | "appointment"
    | "task"
    | "next_step"
    | "quote"
    | "funding";
  customer_id: string | null;
  opportunity_id: string | null;
  assigned_to: string | null;
  title: string;
  detail: string;
  priority: number;
  at: string;
  task_id?: string;
  appointment_id?: string;
  channel?: "email" | "sms";
};
export function workToday(
  ws: Workspace,
  now = new Date(),
  scope = "all",
): WorkItem[] {
  const today = dayKey(now),
    me = myStaffId(ws),
    manager = canManage(ws.member.role);
  const allowed = (id: string | null | undefined) =>
    manager
      ? scope === "all" || (scope === "unassigned" ? !id : id === scope)
      : id === me;
  const out: WorkItem[] = [];
  const opportunities = ws.opportunities.filter((o) => allowed(o.assigned_to));
  for (const o of opportunities) {
    const c = ws.customers.find((c) => c.id === o.customer_id);
    if (!c) continue;
    const primary = ws.opportunities
      .filter((candidate) => candidate.customer_id === c.id)
      .sort(
        (a, b) =>
          Number(opportunityOpen(b)) - Number(opportunityOpen(a)) ||
          b.created_at.localeCompare(a.created_at),
      )[0];
    const messages = (ws.messages ?? [])
      .filter(
        (m) =>
          m.customer_id === c.id &&
          (m.opportunity_id === o.id ||
            (!m.opportunity_id && primary?.id === o.id)),
      )
      .filter((m) => ["received", "sent", "delivered"].includes(m.status))
      .sort((a, b) =>
        (b.direction === "outbound"
          ? (b.sent_at ?? b.updated_at)
          : b.created_at
        ).localeCompare(
          a.direction === "outbound"
            ? (a.sent_at ?? a.updated_at)
            : a.created_at,
        ),
      );
    const inbound = messages.find((m) => m.direction === "inbound");
    const human = messages.find(
      (m) =>
        m.direction === "outbound" &&
        m.created_by !== "00000000-0000-4000-8000-000000000000",
    );
    const calls = ws.activities
      .filter((a) => a.opportunity_id === o.id && a.kind === "call")
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const answeredCall = calls.find((a) => connectedCall(a.body));
    const lastContact = [
      human?.sent_at ?? human?.updated_at,
      answeredCall?.created_at,
    ]
      .filter(Boolean)
      .sort()
      .at(-1);
    const add = (
      item: Omit<
        WorkItem,
        "key" | "customer_id" | "opportunity_id" | "assigned_to"
      >,
    ) =>
      out.push({
        ...item,
        key: `${item.kind}:${o.id}`,
        customer_id: c.id,
        opportunity_id: o.id,
        assigned_to: o.assigned_to ?? null,
      });
    const replyAt = [
      answeredCall?.created_at,
      ...messages
        .filter(
          (m) =>
            m.channel === inbound?.channel &&
            m.direction === "outbound" &&
            m.created_by !== "00000000-0000-4000-8000-000000000000",
        )
        .map((m) => m.sent_at ?? m.updated_at),
    ]
      .filter(Boolean)
      .sort()
      .at(-1);
    if (inbound && !textCommand(inbound) && (!replyAt || inbound.created_at > replyAt))
      add({
        kind: "reply",
        title: "Customer is waiting for a reply",
        detail: inbound.subject || inbound.body.slice(0, 140),
        priority: 0,
        at: inbound.created_at,
        channel: inbound.channel,
      });
    if (!opportunityOpen(o)) continue;
    if (
      !lastContact &&
      !inbound &&
      !ws.sales_events?.some(
        (e) => e.opportunity_id === o.id && e.event === "contacted",
      )
    )
      add({
        kind: "lead",
        title: calls.length ? "Contact attempted · customer not reached" : "No personal contact recorded",
        detail: o.vehicle_interest || o.source,
        priority: 2,
        at: o.created_at,
      });
    const next =
      ws.tasks.some((t) => t.opportunity_id === o.id && isOpenTask(t)) ||
      (ws.appointments ?? []).some(
        (a) =>
          a.opportunity_id === o.id &&
          ["scheduled", "confirmed"].includes(a.status) &&
          Date.parse(a.starts_at) > now.getTime(),
      );
    if (!next)
      add({
        kind: "next_step",
        title: "Choose a next action",
        detail: "No open task or future appointment",
        priority: 4,
        at: o.updated_at,
      });
    const q = ws.quotes
      .filter((q) => q.opportunity_id === o.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (
      q &&
      now.getTime() - Date.parse(q.created_at) > 2 * 86400000 &&
      (!lastContact || lastContact < q.created_at)
    )
      add({
        kind: "quote",
        title: "Follow up on the proposal",
        detail: o.vehicle_interest,
        priority: 3,
        at: q.created_at,
      });
  }
  for (const a of ws.appointments ?? [])
    if (
      allowed(a.assigned_to) &&
      ["scheduled", "confirmed", "arrived"].includes(a.status) &&
      dayKey(a.starts_at) <= today
    )
      out.push({
        key: `appointment:${a.id}`,
        kind: "appointment",
        customer_id: a.customer_id,
        opportunity_id: a.opportunity_id,
        assigned_to: a.assigned_to,
        appointment_id: a.id,
        title:
          dayKey(a.starts_at) < today
            ? "Record appointment outcome"
            : "Appointment today",
        detail: a.description,
        priority: 1,
        at: a.starts_at,
      });
  for (const t of ws.tasks)
    if (allowed(t.assigned_to) && isOpenTask(t) && t.due_date <= today)
      out.push({
        key: `task:${t.id}`,
        kind: "task",
        customer_id: t.customer_id,
        opportunity_id: t.opportunity_id ?? null,
        assigned_to: t.assigned_to ?? null,
        task_id: t.id,
        title: t.title,
        detail: t.due_at
          ? "Due " +
            new Date(t.due_at).toLocaleString("en-US", {
              timeZone: "America/New_York",
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })
          : t.due_date < today
            ? "Past due"
            : "Due today",
        priority: t.due_date < today ? 1 : 3,
        at: t.due_at ?? t.due_date + "T12:00:00Z",
      });
  for (const o of ws.opportunities) {
    if (o.status !== "sold") continue;
    const p = ws.deal_progress?.find((progress) => progress.id === o.id);
    const owner = p?.funding_owner_id ?? o.assigned_to ?? null;
    if (!allowed(owner)) continue;
    const quote = o.sale_snapshot?.quote;
    if (quote && isDriveMaxFinancing(quote.values)) continue;
    const missing =
      quote &&
      quote.values.mode !== "cash" &&
      (!p || p.funding === "not_started");
    const waiting =
      p &&
      ["submitted", "approved", "stipulations", "contracted"].includes(
        p.funding,
      );
    if (!missing && !waiting) continue;
    const outstanding = p?.funding_items
      ?.filter((item) => !item.done)
      .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
    const next = outstanding?.[0];
    out.push({
      key: "funding:" + o.id,
      kind: "funding",
      customer_id: o.customer_id,
      opportunity_id: o.id,
      assigned_to: owner,
      title: missing ? "Set up lender funding" : "Funding needs attention",
      detail: next
        ? next.name + (next.due ? " · due " + next.due : "")
        : p?.stipulations ||
          (missing
            ? "Confirm expected proceeds and funding owner"
            : fundingStages[p!.funding]),
      priority: next?.due && next.due < today ? 1 : 4,
      at: p?.updated_at ?? o.closed_at ?? o.created_at,
    });
  }
  // General messages without an opportunity still need a response.
  for (const c of ws.customers.filter(
    (c) =>
      allowed(c.assigned_to) &&
      !ws.opportunities.some((o) => o.customer_id === c.id),
  )) {
    const messages = (ws.messages ?? [])
      .filter(
        (m) =>
          m.customer_id === c.id &&
          ["received", "sent", "delivered"].includes(m.status),
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const last = messages.find(
      (m) =>
        m.direction === "inbound" ||
        m.created_by !== "00000000-0000-4000-8000-000000000000",
    );
    if (last?.direction === "inbound" && !textCommand(last))
      out.push({
        key: `reply:${c.id}`,
        kind: "reply",
        customer_id: c.id,
        opportunity_id: null,
        assigned_to: c.assigned_to ?? null,
        title: "Customer is waiting for a reply",
        detail: last.subject || last.body.slice(0, 140),
        priority: 0,
        at: last.created_at,
        channel: last.channel,
      });
  }
  return out.sort(
    (a, b) => a.priority - b.priority || a.at.localeCompare(b.at),
  );
}
export function matchInventory(
  p: BuyerPreference,
  inventory: InventoryVehicle[],
  prep: InventoryPrep[] = [],
) {
  const contains = (actual: string, wanted: string) =>
    !wanted || actual.toLowerCase().includes(wanted.toLowerCase());
  return inventory
    .filter(
      (v) =>
        v.status === "in_stock" &&
        (!p.max_price || v.price <= p.max_price) &&
        (!p.max_miles || v.mileage <= p.max_miles) &&
        (!p.min_year || v.year >= p.min_year) &&
        contains(v.make, p.make) &&
        contains(v.model, p.model),
    )
    .map((v) => {
      const info = prep.find((p) => p.id === v.id);
      const checks = [
        p.body && !contains(info?.body ?? "", p.body) ? "body style" : null,
        p.transmission && !contains(info?.transmission ?? "", p.transmission)
          ? "transmission"
          : null,
        p.features ? "requested features" : null,
      ].filter(Boolean);
      return { vehicle: v, verify: checks as string[], label: vehicleName(v) };
    });
}
export function deliveryChecks(ws: Workspace, o: Opportunity) {
  const c = ws.customers.find((c) => c.id === o.customer_id);
  const effective = o.sale_snapshot?.customer ?? c;
  const quote = jacketQuote(o, ws.quotes);
  const vehicle =
    o.vehicle_details ?? ws.inventory.find((v) => v.id === o.inventory_id);
  return [
    {
      key: "buyer",
      label: "Buyer name and mailing address",
      ready: !!(
        effective?.person?.first_name &&
        effective?.person?.last_name &&
        effective?.person?.address1 &&
        effective?.person?.city &&
        effective?.person?.state &&
        effective?.person?.zip
      ),
    },
    {
      key: "vehicle",
      label: "VIN and current odometer",
      ready: !!(vehicle?.vin && vehicle.mileage != null),
    },
    {
      key: "quote",
      label: "Saved deal figures and products",
      ready: !!quote || (ws.member.role === "sales" && !!o.agreed_quote_id),
    },
    {
      key: "insurance",
      label: "Insurance information",
      ready: !!(
        effective?.insurance?.company && effective?.insurance?.policy_number
      ),
    },
    {
      key: "trade",
      label: "Trade identity and payoff reviewed",
      ready: !o.trade_vehicle || !!(o.trade?.vin && o.trade.payoff != null),
    },
  ];
}
