import { canManage, dayKey, fullMoney, type Workspace } from "./model";
import type { AttentionFeed, AttentionItem } from "./attention";
import { workToday, type WorkItem } from "./sales-work";
import { inboxThreads, type InboxChannel } from "./inbox-threads";
import { isActiveTitle, tagTiming } from "./title-clerk";
import { visibleTitle } from "./workspace-navigation";
import { serviceOpen } from "./service";
import { receivableRows } from "./business";
import { vehicleName } from "./vehicles";

export type TodayItem = Omit<WorkItem, "kind" | "channel"> & {
  kind:
    | WorkItem["kind"]
    | "alert"
    | "title"
    | "service"
    | "receivable"
    | "inventory";
  alert?: AttentionItem;
  channel?: InboxChannel;
  recordId?: string;
  label?: string;
};
export function todayQueue(
  ws: Workspace,
  feed: AttentionFeed,
  scope: string,
  now = new Date(),
): TodayItem[] {
  const today = dayKey(now),
    manager = canManage(ws.member.role);
  const salesRows = workToday(ws, now, scope).filter(
      (row) => row.kind !== "reply",
    ),
    rows: TodayItem[] = [...salesRows];
  const opportunities = new Map(ws.opportunities.map((o) => [o.id, o]));
  const customers = new Map(ws.customers.map((c) => [c.id, c]));
  const allowed = (owner: string | null | undefined) =>
    !manager ||
    scope === "all" ||
    (scope === "unassigned" ? !owner : owner === scope);
  const waiting = inboxThreads({ ...ws, attention: feed }).filter(
    (t) => t.waiting,
  );
  for (const t of waiting) {
    // The shared chat queue is visible to staff; a private customer task follows its owner.
    if (
      !allowed(t.owner) ||
      (!manager &&
        t.channel !== "Website chat" &&
        t.owner !== ws.member.staff_id)
    )
      continue;
    rows.push({
      key: `thread:${t.key}`,
      kind: "reply",
      title: "Waiting for a human reply",
      label: t.name,
      detail: t.text,
      assigned_to: t.owner ?? null,
      at: t.at,
      priority: 0,
      channel: t.channel,
      recordId: t.chatId,
      customer_id: t.customerId ?? null,
      opportunity_id: t.opportunityId ?? null,
    });
  }
  for (const alert of feed.items) {
    const owner =
      (alert.opportunity_id
        ? opportunities.get(alert.opportunity_id)?.assigned_to
        : null) ??
      (alert.customer_id
        ? customers.get(alert.customer_id)?.assigned_to
        : null) ??
      null;
    if (!allowed(owner)) continue;
    if (
      alert.kind === "chat" &&
      rows.some((r) => r.kind === "reply" && r.recordId === alert.id)
    )
      continue;
    const existing = rows.find(
      (r) =>
        (alert.kind === "task" && r.task_id === alert.id) ||
        (r.customer_id === alert.customer_id &&
          (!alert.opportunity_id ||
            r.opportunity_id === alert.opportunity_id) &&
          ((r.kind === "lead" && ["website", "lead"].includes(alert.kind)) ||
            (r.kind === "reply" &&
              (alert.kind === "reply" || alert.kind === "facebook") &&
              r.channel === alert.channel))),
    );
    if (existing) continue;
    rows.push({
      key: `alert:${alert.key}`,
      kind: "alert",
      label: alert.customer_name,
      customer_id: alert.customer_id,
      opportunity_id: alert.opportunity_id,
      title: alert.title,
      detail: alert.detail,
      assigned_to: owner,
      priority: alert.kind === "lead" || alert.kind === "website" ? 2 : 0,
      at: alert.created_at,
      alert,
    });
  }
  for (const c of ws.title_cases ?? []) {
    if (!visibleTitle(ws, c) || !isActiveTitle(ws, c)) continue;
    const owner =
      c.clerk_staff_id ??
      opportunities.get(c.opportunity_id)?.assigned_to ??
      null;
    if (!allowed(owner)) continue;
    const base = {
      kind: "title" as const,
      label: c.customer_name,
      customer_id: c.customer_id,
      opportunity_id: c.opportunity_id,
      recordId: c.id,
      assigned_to: owner,
      detail: c.vehicle_label,
    };
    const dates = [!c.submitted_on && c.filing_due_on, c.next_action_on]
      .filter((d): d is string => !!d)
      .sort();
    if (c.status !== "complete" && dates[0] && dates[0] <= today)
      rows.push({
        ...base,
        key: `title:${c.id}`,
        title:
          dates[0] === c.filing_due_on
            ? "Title filing due"
            : "Title follow-up due",
        at: dates[0] + "T12:00:00Z",
        priority: 1,
      });
    for (const t of (ws.temp_tags ?? []).filter((t) => t.case_id === c.id)) {
      const timing = tagTiming(t, today);
      if (timing.expiring || timing.expired)
        rows.push({
          ...base,
          key: `tag:${t.id}`,
          title: timing.expired
            ? "Temporary tag expired"
            : "Temporary tag expires soon",
          detail: `${t.number} · ${c.vehicle_label}`,
          at: t.expires_on + "T12:00:00Z",
          priority: timing.expired ? 0 : 1,
        });
    }
  }
  if (manager) {
    for (const o of ws.service_orders ?? [])
      if (
        serviceOpen(o) &&
        o.due_on &&
        o.due_on <= today &&
        allowed(o.assigned_to)
      )
        rows.push({
          key: `service:${o.id}`,
          kind: "service",
          recordId: o.id,
          label: o.customer_name || o.vehicle,
          customer_id: o.customer_id,
          opportunity_id: o.opportunity_id,
          assigned_to: o.assigned_to,
          title: `Service order #${o.order_number} due`,
          detail: o.concern,
          priority: 1,
          at: o.due_on + "T12:00:00Z",
        });
    for (const row of receivableRows(ws, today)) {
      const o = opportunities.get(row.sale.opportunity_id),
        owner = o?.assigned_to ?? null;
      if (
        row.sale.status !== "sold" ||
        !allowed(owner) ||
        (row.plan && !row.overdue)
      )
        continue;
      const dates = [
        row.lenderBalance && row.lenderBalance > 0 && row.plan?.lender_due,
        row.customerBalance &&
          row.customerBalance > 0 &&
          row.plan?.customer_due,
      ]
        .filter((d): d is string => typeof d === "string")
        .sort();
      rows.push({
        key: `money:${row.sale.id}`,
        kind: "receivable",
        recordId: row.sale.opportunity_id,
        customer_id: row.sale.customer_id,
        opportunity_id: row.sale.opportunity_id,
        assigned_to: owner,
        title: row.plan
          ? "Outstanding payment overdue"
          : "Review expected funds",
        detail: row.plan
          ? `${fullMoney(row.due ?? 0)} outstanding`
          : "Confirm lender and customer amounts",
        at: (dates[0] ?? row.sale.sold_on) + "T12:00:00Z",
        priority: row.overdue ? 1 : 3,
      });
    }
    for (const p of ws.inventory_prep ?? []) {
      const v = ws.inventory.find((v) => v.id === p.id);
      if (
        !v ||
        !["in_stock", "pending"].includes(v.status) ||
        ["ready", "published"].includes(p.stage) ||
        !allowed(p.assigned_to) ||
        (!p.blocker && (!p.due_on || p.due_on > today))
      )
        continue;
      rows.push({
        key: `prep:${v.id}`,
        kind: "inventory",
        recordId: v.id,
        label: vehicleName(v),
        customer_id: null,
        opportunity_id: null,
        assigned_to: p.assigned_to,
        title: p.blocker
          ? "Stock preparation blocked"
          : "Stock preparation due",
        detail: [v.stock_number, p.blocker].filter(Boolean).join(" · "),
        at: p.due_on ? p.due_on + "T12:00:00Z" : p.updated_at,
        priority: 2,
      });
    }
  }
  return rows.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.at.localeCompare(b.at) ||
      a.key.localeCompare(b.key),
  );
}
