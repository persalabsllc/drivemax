import { canManage, dayKey, fullMoney, type Workspace } from "./model";
import type { AttentionFeed, AttentionItem } from "./attention";
import { workToday, type WorkItem } from "./sales-work";
import { inboxThreads, type InboxChannel } from "./inbox-threads";
import { isActiveTitle, tagTiming } from "./title-clerk";
import { visibleTitle } from "./workspace-navigation";
import { serviceOpen } from "./service";
import { receivableRows } from "./business";
import { vehicleName } from "./vehicles";
import { lostQueueFilter } from "./queue-loss";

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
  messageId?: string;
  leadAlert?: AttentionItem;
  revision?: number;
  label?: string;
};

function alertQueueKey(alert: AttentionItem) {
  if (alert.kind === "reply" || alert.kind === "facebook") return alert.key;
  if (alert.kind === "task") return `task:${alert.id}:${alert.created_at.slice(0, 10)}`;
  return `${alert.key}:${Date.parse(alert.created_at)}`;
}

// Keep the notification badge in sync without marking a conversation read,
// removing an open task, or altering what the next staff member sees.
export function visibleQueueAlerts(ws: Workspace, feed: AttentionFeed): AttentionFeed {
  const keep = lostQueueFilter(ws);
  const receipts = new Set(ws.queue_dismissals);
  const items = feed.items.filter((alert) =>
    !receipts.has(alertQueueKey(alert)) &&
    keep({
      kind: "alert",
      alert,
      customer_id: alert.customer_id,
      opportunity_id: alert.opportunity_id,
      at: alert.created_at,
    }),
  );
  return { ...feed, items, total: Math.max(items.length, feed.total - (feed.items.length - items.length)) };
}

// Use the specific event, never just the customer or the conversation.
// Feed alerts may arrive before the workspace has loaded the same message.
export function queueItemKey(row: TodayItem) {
  const at = Date.parse(row.at);
  if (row.messageId)
    return `${row.channel === "facebook" ? "facebook" : "reply"}:${row.messageId}`;
  if (row.channel === "Website chat") return `chat:${row.recordId}:${at}`;
  const alert = row.alert ?? row.leadAlert;
  if (alert) return alertQueueKey(alert);
  // A late evening appointment with a task may land on the next UTC day.
  if (row.task_id) return `task:${row.task_id}:${dayKey(row.at)}`;
  // Escalations such as an expiring tag becoming expired need fresh attention.
  return `${row.key}:${at}:${row.revision ?? row.priority}`;
}

export function todayQueue(
  ws: Workspace,
  feed: AttentionFeed,
  scope: string,
  now = new Date(),
): TodayItem[] {
  return todayQueueGroups(ws, feed, scope, now).active;
}

export function todayQueueGroups(
  ws: Workspace,
  feed: AttentionFeed,
  scope: string,
  now = new Date(),
) {
  const today = dayKey(now),
    manager = canManage(ws.member.role),
    keep = lostQueueFilter(ws);
  const rows: TodayItem[] = workToday(ws, now, scope).filter(
    (row) => row.kind !== "reply",
  );
  const opportunities = new Map(ws.opportunities.map((o) => [o.id, o]));
  const customers = new Map(ws.customers.map((c) => [c.id, c]));
  const allowed = (owner: string | null | undefined) =>
    !manager ||
    scope === "all" ||
    (scope === "unassigned" ? !owner : owner === scope);
  const waiting = inboxThreads(
    { ...ws, attention: feed },
    "",
    (customer_id, opportunity_id, at) =>
      keep({ kind: "reply", customer_id, opportunity_id, at }),
  ).filter((t) => t.waiting);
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
      messageId: t.messageId,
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
              r.channel === alert.channel &&
              (r.messageId === alert.id ||
                Date.parse(r.at) >= Date.parse(alert.created_at))))),
    );
    if (existing) {
      if (existing.kind === "lead") existing.leadAlert ??= alert;
      continue;
    }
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
        revision: c.revision,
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
          revision: o.revision,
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
        revision: row.plan?.revision,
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
        revision: p.revision,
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
  rows.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.at.localeCompare(b.at) ||
      a.key.localeCompare(b.key),
  );
  const receipts = new Set(ws.queue_dismissals);
  const active: TodayItem[] = [], dismissed: TodayItem[] = [];
  // Partition only after deduplication so a second source cannot bring a
  // dismissed task or thread back as a standalone alert.
  for (const row of rows) {
    if (!keep(row)) continue;
    (receipts.has(queueItemKey(row)) ? dismissed : active).push(row);
  }
  return { active, dismissed };
}
