"use client";
import { useState } from "react";
import type { Customer, Workspace } from "../lib/model";
import { inboxThreads, type InboxThread } from "../lib/inbox-threads";

type Channel = "sms" | "email" | "facebook";
export function ConversationsInbox({
  ws,
  query,
  onOpen,
  onChat,
}: {
  ws: Workspace;
  query: string;
  onOpen: (
    customer: Customer,
    channel: Channel,
    opportunityId?: string,
  ) => void;
  onChat?: (id: string) => void;
}) {
  const [filter, setFilter] = useState("waiting");
  const rows = inboxThreads(ws, query);
  function openThread(row: InboxThread) {
    if (row.chatId) {
      onChat?.(row.chatId);
      return;
    }
    const customer = ws.customers.find((c) => c.id === row.customerId);
    if (customer && row.channel !== "Website chat")
      onOpen(customer, row.channel, row.opportunityId);
  }
  const filtered = rows
    .filter((r) => filter === "all" || r.waiting)
    .sort((a, b) =>
      filter === "waiting"
        ? a.at.localeCompare(b.at)
        : b.at.localeCompare(a.at),
    );
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>Conversations</h2>
        <label>
          Show{" "}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="waiting">Waiting for us</option>
            <option value="all">All conversations</option>
          </select>
        </label>
      </div>
      {filtered.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Channel</th>
                <th>Message</th>
                <th>Owner</th>
                <th>Received / updated</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.key}>
                  <td>
                    <button
                      className="name-button"
                      onClick={() => openThread(r)}
                    >
                      {r.name}
                    </button>
                  </td>
                  <td>
                    {r.channel === "sms"
                      ? "Text"
                      : r.channel === "email"
                        ? "Email"
                        : r.channel === "facebook"
                          ? "Facebook"
                          : r.channel}
                  </td>
                  <td>{r.text.slice(0, 140)}</td>
                  <td>
                    {ws.staff.find((s) => s.id === r.owner)?.name ??
                      "Unassigned"}
                  </td>
                  <td>
                    {new Date(r.at).toLocaleString("en-US", {
                      timeZone: "America/New_York",
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>
          {filter === "waiting"
            ? "No matching conversations are waiting for your reply."
            : "No matching conversations."}
        </p>
      )}
    </section>
  );
}
