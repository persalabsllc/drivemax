import { opportunityOpen, type Workspace } from "./model";
import type { TodayItem } from "./today-queue";

type QueueSource = Pick<
  TodayItem,
  "customer_id" | "opportunity_id" | "kind" | "at" | "alert" | "task_id"
>;

/** Resolve a loss per opportunity. Some older messages and leads only carry
 * a customer ID, and closing an opportunity need not change customer status. */
export function lostQueueFilter(ws: Workspace) {
  const byDeal = new Map<string, number>();
  const byCustomer = new Map<string, number>();
  const active = new Set<string>();
  // The alert feed timestamps messages by their last provider update, which
  // may be much later than the original inbound message.
  const received = new Map(
    (ws.messages ?? []).filter((m) => m.direction === "inbound").map((m) => [m.id, m.created_at]),
  );
  for (const o of ws.opportunities) {
    if (opportunityOpen(o)) active.add(o.customer_id);
    if (o.status !== "lost") continue;
    const closed = Date.parse(o.closed_at ?? o.updated_at);
    byDeal.set(o.id, closed);
    byCustomer.set(
      o.customer_id,
      Math.max(closed, byCustomer.get(o.customer_id) ?? 0),
    );
  }
  for (const c of ws.customers) {
    if (c.status === "lost" && !byCustomer.has(c.id))
      byCustomer.set(c.id, Date.parse(c.updated_at));
  }
  for (const id of active) byCustomer.delete(id);

  return (row: QueueSource) => {
    const closed = row.opportunity_id
      ? byDeal.get(row.opportunity_id)
      : row.customer_id
        ? byCustomer.get(row.customer_id)
        : undefined;
    if (closed === undefined) return true;

    const kind = row.alert?.kind ?? row.kind;
    switch (kind) {
      case "reply":
        return Date.parse((row.alert && received.get(row.alert.id)) ?? row.at) > closed;
      case "chat":
      case "facebook":
      case "website":
        // A new inbound contact can restart a conversation after a loss.
        return Date.parse(row.at) > closed;
      case "failed":
      case "lead":
      case "quote":
      case "next_step":
        return false;
      case "appointment":
        return !row.opportunity_id;
      case "task": {
        if (row.opportunity_id) return false;
        // Preserve general customer reminders, including birthdays.
        const id = row.task_id ?? row.alert?.id;
        const task = ws.tasks.find((t) => t.id === id);
        return task?.kind !== "unsold_followup" && task?.kind !== "appointment";
      }
      default:
        return true;
    }
  };
}
