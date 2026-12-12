"use client";
import { useState } from "react";
import {
  canAgree,
  currentVehicleQuote,
  currentTrade,
  recommendedPack,
} from "../lib/deal-jacket";
import {
  quoteMath,
  dayKey,
  fullMoney,
  type Workspace,
  type Opportunity,
  type Command,
} from "../lib/model";
import { canDesk, canManage } from "../lib/permissions";
import { isDriveMaxFinancing } from "../lib/finance";
import { productsTotal } from "../lib/operations";
import { DealDeposits } from "./DealDeposits";
import { Modal } from "./ui";

export function SaleReview({
  ws,
  opportunity: o,
  busy,
  error,
  run,
  onClose,
  demo,
}: {
  ws: Workspace;
  opportunity: Opportunity;
  demo: boolean;
  busy: boolean;
  error: string;
  run: (cmd: Command, message?: string) => Promise<{ ok: boolean }>;
  onClose: () => void;
}) {
  const permitted = canDesk(ws.member.role);
  const quotes = ws.quotes
    .filter((q) => currentVehicleQuote(o, q) && currentTrade(o, q))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const [choice, setChoice] = useState(o.agreed_quote_id ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const [paper, setPaper] = useState(false);
  const [reason, setReason] = useState("");
  const q = quotes.find((q) => q.id === choice);
  const totals = q && quoteMath(q.values);
  const inHouse = !paper && q && isDriveMaxFinancing(q.values);
  const futurePurchase = !!(
    inHouse &&
    q.values.purchaseDate &&
    q.values.purchaseDate > dayKey()
  );
  const ready = paper
    ? canManage(ws.member.role) && reason.trim().length >= 8
    : permitted
      ? !!q && canAgree(o, q)
      : !!o.agreed_quote_id;
  return (
    <Modal title="Review and close sale" subtitle={o.title} onClose={onClose}>
      <form
        className="modal-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ready || !confirmed || futurePurchase) return;
          const result = await run(
            {
              type: "close_opportunity",
              id: o.id,
              outcome: "sold",
              expected_agreed_quote_id: o.agreed_quote_id ?? null,
              ...(paper
                ? { paper_exception: reason.trim() }
                : { accepted_quote_id: choice }),
            },
            "Sale recorded. Title, accounting and follow-up are ready.",
          );
          if (result.ok) onClose();
        }}
      >
        <strong>
          {o.vehicle_interest} ·{" "}
          {o.vehicle_details?.stock_number || "Manual stock"} ·{" "}
          {o.vehicle_details?.vin || "VIN needed"}
        </strong>
        {!paper && permitted && (
          <label>
            Proposal agreed with the buyer
            <select
              value={choice}
              onChange={(e) => {
                setChoice(e.target.value);
                setConfirmed(false);
              }}
            >
              <option value="">Select the agreed proposal</option>
              {quotes.map((q) => (
                <option key={q.id} value={q.id}>
                  {new Date(q.created_at).toLocaleString("en-US", {
                    timeZone: "America/New_York",
                  })}{" "}
                  · {fullMoney(quoteMath(q.values).total)} · {q.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        )}
        {!paper && !permitted && (
          <p>
            {o.agreed_quote_id
              ? "The desk has recorded the agreed proposal for this vehicle."
              : "Ask the desk to record the buyer’s agreed proposal before closing."}
          </p>
        )}
        {!paper && q && totals && (
          <>
            <dl className="desk-review-figures">
              {[
                ...(inHouse
                  ? [
                      [
                        "Contract purchase / recorded sale date",
                        q.values.purchaseDate || "Set in desking",
                      ],
                    ]
                  : []),
                [
                  "Out-the-door after trade and payoff",
                  fullMoney(totals.total),
                ],
                [
                  "Trade allowance / payoff",
                  fullMoney(q.values.tradeAllowance) +
                    " / " +
                    fullMoney(q.values.payoff),
                ],
                ["Planned down / deposit", fullMoney(q.values.downPayment)],
                ["Balance", fullMoney(totals.balance)],
                ["Optional products", fullMoney(productsTotal(q.values))],
                [
                  "Payment",
                  q.values.mode === "cash"
                    ? "Cash deal"
                    : fullMoney(totals.payment) +
                      "/mo · " +
                      q.values.months +
                      " months · " +
                      totals.disclosedApr +
                      "% APR",
                ],
                [
                  "Paperwork",
                  recommendedPack(o, q) === "with-trade"
                    ? "With trade"
                    : "Without trade",
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {futurePurchase && (
              <p className="form-error">
                You can close this in-house sale on or after its contract
                purchase date.
              </p>
            )}
            {!canAgree(o, q) && (
              <p className="form-error">
                Verify the vehicle VIN and tax in Desking and save a reviewed
                proposal.
              </p>
            )}
          </>
        )}
        {!paper && permitted && !quotes.length && (
          <p>
            Save figures for the current vehicle and trade in Desking before
            confirming this sale.
          </p>
        )}
        <DealDeposits
          ws={ws}
          opportunityId={o.id}
          demo={demo}
          compact
          expectedAmount={
            !paper && q && totals
              ? q.values.mode === "cash"
                ? totals.total
                : q.values.downPayment
              : undefined
          }
        />
        {canManage(ws.member.role) && (
          <label className="check-line">
            <input
              type="checkbox"
              checked={paper}
              onChange={(e) => {
                setPaper(e.target.checked);
                setConfirmed(false);
              }}
            />
            Use a signed paper deal without electronic figures
          </label>
        )}
        {paper && (
          <label>
            Signed file reference and reason
            <textarea
              required
              minLength={8}
              maxLength={500}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setConfirmed(false);
              }}
            />
          </label>
        )}
        <label className="check-line">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          I verified the buyer, vehicle and agreed terms. Mark this vehicle sold
          and start the title and accounting handoff.
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button
          className="btn primary"
          disabled={busy || !ready || !confirmed || futurePurchase}
        >
          Confirm sale
        </button>
      </form>
    </Modal>
  );
}
