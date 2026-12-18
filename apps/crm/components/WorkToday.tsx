"use client";
import { useMemo, useState } from "react";
import { ArrowUpRight, Clock, Undo2, X } from "lucide-react";
import {
  canManage,
  myStaffId,
  type Workspace,
  type Customer,
  type Task,
} from "../lib/model";
import type { AttentionFeed, AttentionItem } from "../lib/attention";
import { type Appointment, appointmentTime } from "../lib/appointments";
import { queueItemKey, todayQueueGroups, type TodayItem } from "../lib/today-queue";
import type { ProfileTab, WorkspaceView } from "../lib/workspace-navigation";
import { Avatar, Empty } from "./ui";
const categories = {
  all: "Everything",
  reply: "Replies",
  lead: "New leads",
  appointment: "Appointments",
  task: "Due tasks",
  next_step: "No next step",
  quote: "Proposals",
  funding: "Funding",
  alert: "Alerts",
  title: "Titles and tags",
  service: "Service and We Owes",
  receivable: "Money owed",
  inventory: "Stock preparation",
};
const actions = {
  reply: "Reply",
  lead: "Contact lead",
  appointment: "Open appointment",
  task: "Open task",
  next_step: "Plan next step",
  quote: "Review proposal",
  funding: "Review funding",
  alert: "Open alert",
  title: "Open title case",
  service: "Open order",
  receivable: "Review balance",
  inventory: "Open stock",
};
export function WorkToday({
  ws,
  feed,
  scope,
  filter,
  onFilter,
  onCustomer,
  onTask,
  onAppointment,
  onAlert,
  onReview,
  onRecord,
  busy,
  onDismiss,
}: {
  ws: Workspace;
  feed: AttentionFeed;
  scope: string;
  filter: string;
  onFilter: (filter: string, scope: string) => void;
  onCustomer: (c: Customer, id?: string | null, tab?: ProfileTab) => void;
  onTask: (t: Task) => void;
  onAppointment: (a: Appointment) => void;
  onAlert: (a: AttentionItem) => void;
  onReview: (a: AttentionItem) => void;
  onRecord: (view: WorkspaceView, id: string) => void;
  busy: boolean;
  onDismiss: (key: string, dismissed: boolean) => void;
}) {
  const [limit, setLimit] = useState(35);
  const { active, dismissed } = useMemo(
    () => todayQueueGroups(ws, feed, scope),
    [ws, feed, scope],
  );
  const restoring = filter === "dismissed";
  const hiddenAppointments = new Set(dismissed.map((row) => row.appointment_id));
  const lostDeals = new Set(ws.opportunities.filter((o) => o.status === "lost").map((o) => o.id));
  const nextAppointment = (ws.appointments ?? [])
    .filter(
      (a) =>
        (a.status === "scheduled" || a.status === "confirmed") &&
        !hiddenAppointments.has(a.id) &&
        (!a.opportunity_id || !lostDeals.has(a.opportunity_id)) &&
        Date.parse(a.starts_at) >= Date.now() &&
        (canManage(ws.member.role)
          ? scope === "all" ||
            (scope === "unassigned" ? !a.assigned_to : a.assigned_to === scope)
          : a.assigned_to === myStaffId(ws)),
    )
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  const matches = restoring
    ? dismissed
    : active.filter((r) => filter === "all" || r.kind === filter);
  function action(r: TodayItem) {
    if (r.alert) return onAlert(r.alert);
    if (r.channel === "Website chat" && r.recordId)
      return onRecord("Website chat", r.recordId);
    const view = (
      {
        title: "Title Clerk",
        service: "Service",
        receivable: "Money owed",
        inventory: "Inventory",
      } as const
    )[r.kind as "title" | "service" | "receivable" | "inventory"];
    if (view && r.recordId) return onRecord(view, r.recordId);
    const t = r.task_id && ws.tasks.find((t) => t.id === r.task_id);
    if (t) return onTask(t);
    const a =
      r.appointment_id &&
      ws.appointments?.find((a) => a.id === r.appointment_id);
    if (a) return onAppointment(a);
    const c = ws.customers.find((c) => c.id === r.customer_id);
    if (c)
      onCustomer(
        c,
        r.opportunity_id,
        r.kind === "reply"
          ? r.channel === "facebook"
            ? "Facebook"
            : r.channel === "sms"
              ? "Texts"
              : "Emails"
          : r.kind === "funding"
            ? "Delivery"
            : r.kind === "quote"
              ? "Desking"
              : "Activity",
      );
  }
  return (
    <section className="panel work-today today-queue" aria-label="Today's work">
      <div className="section-heading">
        <div>
          <h2>Priority queue</h2>
          <p aria-live="polite">
            {restoring
              ? "Restore an open item to your queue."
              : `${matches.length} ${matches.length === 1 ? "action" : "actions"}${filter !== "all" ? " in this view" : ""}`}
          </p>
        </div>
        {(restoring || dismissed.length > 0) && (
          <button
            className="btn small"
            onClick={() => {
              setLimit(35);
              onFilter(restoring ? "all" : "dismissed", scope);
            }}
          >
            {restoring ? "Back to queue" : `Dismissed (${dismissed.length})`}
          </button>
        )}
      </div>
      {ws.queue_dismissals === null && (
        <p className="form-error" role="alert">
          Your dismissals could not load. Refresh the workspace to try again.
        </p>
      )}
      <div className="work-toolbar">
        <label>
          Show
          <select
            aria-label="Filter work queue"
            value={filter}
            onChange={(e) => {
              setLimit(35);
              onFilter(e.target.value, scope);
            }}
          >
            {Object.entries(categories)
              .filter(
                ([key]) =>
                  canManage(ws.member.role) ||
                  !["receivable", "service", "inventory"].includes(key),
              )
              .map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            <option value="dismissed">Dismissed ({dismissed.length})</option>
          </select>
        </label>
        {canManage(ws.member.role) && (
          <label>
            Owner
            <select
              aria-label="Work queue owner"
              value={scope}
              onChange={(e) => {
                setLimit(35);
                onFilter(filter, e.target.value);
              }}
            >
              <option value="all">Entire team</option>
              <option value="unassigned">Unassigned</option>
              {ws.staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id === myStaffId(ws) ? "My work" : s.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {!restoring && nextAppointment && (
        <button
          className="next-appointment"
          onClick={() => onAppointment(nextAppointment)}
        >
          <span>Next appointment</span>
          <strong>
            {ws.customers.find((c) => c.id === nextAppointment.customer_id)
              ?.name || nextAppointment.description}
          </strong>
          <span>{appointmentTime(nextAppointment.starts_at)}</span>
          <ArrowUpRight size={15} />
        </button>
      )}
      {!matches.length && (
        <Empty
          title={restoring ? "No dismissed items" : "You're caught up here"}
          body={restoring ? "Return to the queue to see active work." : "There are no outstanding items for these filters."}
        />
      )}
      <div className="work-list">
        {matches.slice(0, limit).map((r) => {
          const c = ws.customers.find((c) => c.id === r.customer_id),
            o = ws.opportunities.find((o) => o.id === r.opportunity_id),
            label = r.label || c?.name || "Team task";
          return (
            <article className={`work-row urgency-${r.priority}`} key={r.key}>
              <Avatar name={label} />
              <div className="work-person">
                <strong>{label}</strong>
                <span>{o?.vehicle_interest}</span>
                <small>
                  {ws.staff.find((s) => s.id === r.assigned_to)?.name ||
                    "Unassigned"}
                </small>
              </div>
              <div className="work-reason">
                <strong>{r.title}</strong>
                <span>{r.detail}</span>
                <small>
                  <Clock size={12} />
                  {r.kind === "appointment"
                    ? appointmentTime(r.at)
                    : new Date(r.at).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        timeZone: "America/New_York",
                      })}
                </small>
              </div>
              <div className="queue-actions">
                <button className="btn small" disabled={busy} onClick={() => action(r)}>
                  {actions[r.kind]}
                  <ArrowUpRight size={14} />
                </button>
                {!restoring && r.alert && !["task", "chat"].includes(r.alert.kind) && (
                  <button
                    className="text-btn"
                    disabled={busy}
                    onClick={() => onReview(r.alert!)}
                  >
                    Mark reviewed
                  </button>
                )}
                <button
                  type="button"
                  className="text-btn queue-dismiss"
                  disabled={busy || ws.queue_dismissals === null}
                  aria-label={`${restoring ? "Restore" : "Dismiss"} ${r.title} for ${label}`}
                  title={restoring ? "Restore to your priority queue" : "Hide from your queue only. The original record stays open."}
                  onClick={() => onDismiss(queueItemKey(r), !restoring)}
                >
                  {restoring ? <Undo2 size={14} /> : <X size={14} />}
                  {restoring ? "Restore" : "Dismiss"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {matches.length > limit && (
        <button className="btn" onClick={() => setLimit((l) => l + 35)}>
          Show more ({matches.length - limit} remaining)
        </button>
      )}
    </section>
  );
}
