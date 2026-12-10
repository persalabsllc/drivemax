"use client";
import { useState } from "react";
import {
  addDays,
  canManage,
  dayKey,
  myStaffId,
  type Command,
  type Visit,
  type Workspace,
} from "../lib/model";
import { appointmentInstant } from "../lib/appointments";
import { Modal } from "./ui";
export function VisitCheckout({
  ws,
  visit,
  run,
  busy,
}: {
  ws: Workspace;
  visit: Visit;
  busy: boolean;
  run: (command: Command, message?: string) => Promise<{ ok: boolean }>;
}) {
  const [open, setOpen] = useState(false),
    [error, setError] = useState("");
  const customer = ws.customers.find((c) => c.id === visit.customer_id);
  const deal = ws.opportunities.find((o) => o.id === visit.opportunity_id);
  const ended =
    visit.outcome === "sold" ||
    deal?.status === "sold" ||
    deal?.status === "lost";
  return (
    <>
      <button
        className="btn small end-visit"
        disabled={busy}
        onClick={() =>
          ended
            ? void run({ type: "check_out", id: visit.id }, "Visit ended")
            : setOpen(true)
        }
      >
        End visit
      </button>
      {open && (
        <Modal
          title="End showroom visit"
          subtitle={customer?.name ?? "Visit outcome"}
          onClose={() => setOpen(false)}
        >
          <form
            className="modal-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              let dueAt: string | undefined;
              try {
                if (form.get("time"))
                  dueAt = appointmentInstant(
                    String(form.get("date")),
                    String(form.get("time")),
                  );
              } catch (e) {
                setError(
                  e instanceof Error ? e.message : "Check the follow-up time",
                );
                return;
              }
              const result = await run(
                {
                  type: "check_out",
                  id: visit.id,
                  follow_up: {
                    reason: String(form.get("reason")),
                    action: String(form.get("action")),
                    due_date: String(form.get("date")),
                    due_at: dueAt,
                    assigned_to: String(form.get("owner") || myStaffId(ws)),
                  },
                },
                "Visit ended and follow-up saved",
              );
              if (result.ok) setOpen(false);
              else
                setError(
                  "Could not end this visit. Check the next action and try again.",
                );
            }}
          >
            <label>
              Why did they leave today?
              <input
                name="reason"
                required
                maxLength={200}
                placeholder="Taking the payment options home"
              />
            </label>
            <label>
              Agreed next step
              <input
                name="action"
                required
                minLength={2}
                maxLength={160}
                placeholder="Call after they speak with their lender"
              />
            </label>
            <label>
              Follow up on
              <input
                name="date"
                type="date"
                required
                defaultValue={addDays(dayKey(), 1)}
              />
            </label>
            <label>
              Time agreed (optional, Eastern)
              <input name="time" type="time" />
            </label>
            <label>
              Assigned to
              <select
                name="owner"
                defaultValue={
                  canManage(ws.member.role)
                    ? (deal?.assigned_to ??
                      customer?.assigned_to ??
                      myStaffId(ws) ??
                      "")
                    : (myStaffId(ws) ?? "")
                }
                disabled={!canManage(ws.member.role)}
              >
                {ws.staff
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="btn primary" disabled={busy}>
              End visit &amp; save follow-up
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
