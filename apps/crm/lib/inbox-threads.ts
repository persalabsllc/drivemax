import type { Workspace } from "./model";
import { connectedCall, textCommand } from "./contact-outcomes";
export type InboxChannel = "email" | "sms" | "facebook" | "Website chat";
export type InboxThread = {
  key: string;
  name: string;
  owner?: string | null;
  channel: InboxChannel;
  at: string;
  text: string;
  waiting: boolean;
  customerId?: string;
  opportunityId?: string;
  chatId?: string;
  messageId?: string;
};
export function inboxThreads(
  ws: Workspace,
  query = "",
  includeInbound?: (customerId: string, opportunityId: string | null, at: string) => boolean,
): InboxThread[] {
  const rows: InboxThread[] = [];
  for (const customer of ws.customers) {
    if (
      ![customer.name, customer.phone, customer.email]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase())
    )
      continue;
    for (const channel of ["email", "sms", "facebook"] as const) {
      const messages = (ws.messages ?? []).filter(
        (m) =>
          channel === m.channel &&
          customer.id === m.customer_id &&
          m.status !== "canceled",
      );
      const facebook = (ws.facebook_messages ?? []).filter(
        (m) => channel === "facebook" && m.customer_id === customer.id,
      );
      const contacts = [
        ...messages.map((m) => ({
          id: m.id,
          at:
            m.direction === "outbound" &&
            ["sent", "delivered"].includes(m.status)
              ? (m.sent_at ?? m.updated_at)
              : m.created_at,
          text: m.body,
          opportunity: m.opportunity_id,
          inbound:
            m.direction === "inbound" &&
            m.status === "received" &&
            !textCommand(m),
          answered:
            textCommand(m) ||
            (m.direction === "outbound" &&
              ["sent", "delivered"].includes(m.status) &&
              m.created_by !== "00000000-0000-4000-8000-000000000000"),
        })),
        ...facebook.map((m) => ({
          id: m.id,
          at: m.received_at,
          text: m.body,
          opportunity: m.opportunity_id,
          inbound: true,
          answered: false,
        })),
        ...ws.activities
          .filter(
            (a) =>
              a.customer_id === customer.id &&
              ((channel === "facebook" &&
                a.body === "Replied in Meta Business Suite") ||
                a.kind === channel),
          )
          .map((a) => ({
            id: a.id,
            at: a.created_at,
            text: a.body,
            opportunity: a.opportunity_id,
            inbound: false,
            answered: a.body === "Replied in Meta Business Suite",
          })),
      ].sort((a, b) => b.at.localeCompare(a.at));
      const latest = contacts[0];
      if (!latest) continue;
      const unanswered = contacts.find(
        (inbound) =>
          inbound.inbound &&
          (!includeInbound || includeInbound(customer.id, inbound.opportunity ?? null, inbound.at)) &&
          !contacts.some(
            (response) =>
              response.answered &&
              response.at >= inbound.at &&
              (!response.opportunity ||
                !inbound.opportunity ||
                response.opportunity === inbound.opportunity),
          ) &&
          !ws.activities.some(
            (a) =>
              a.customer_id === customer.id &&
              a.kind === "call" &&
              connectedCall(a.body) &&
              a.created_at >= inbound.at &&
              (!inbound.opportunity ||
                a.opportunity_id === inbound.opportunity),
          ),
      );
      const display = unanswered ?? latest;
      const waiting = !!unanswered;
      rows.push({
        key: customer.id + channel,
        name: customer.name,
        owner:
          ws.opportunities.find((o) => o.id === display.opportunity)
            ?.assigned_to ?? customer.assigned_to,
        channel,
        at: display.at,
        text: display.text,
        waiting,
        messageId: unanswered?.id,
        customerId: customer.id,
        opportunityId: display.opportunity ?? undefined,
      });
    }
  }
  for (const chat of ws.attention?.waitingChats ??
    ws.attention?.items.filter((i) => i.kind === "chat") ??
    []) {
    if (
      ![chat.customer_name, chat.detail]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase())
    )
      continue;
    rows.push({
      key: chat.key,
      name: chat.customer_name,
      owner:
        chat.assigned_to ??
        ws.opportunities.find((o) => o.id === chat.opportunity_id)?.assigned_to,
      channel: "Website chat",
      at: chat.created_at,
      text: chat.detail,
      waiting: true,
      chatId: chat.id,
      customerId: chat.customer_id ?? undefined,
      opportunityId: chat.opportunity_id ?? undefined,
    });
  }
  return rows;
}
