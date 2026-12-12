"use client";

import { useState, type FormEvent } from "react";
import { calculateGapBenefit, type GapLossInputs } from "../lib/gap";
import { fullMoney } from "../lib/model";

const fields: { key: keyof GapLossInputs; label: string; hint: string }[] = [
  {
    key: "eligiblePayoffCents",
    label: "Payoff on the loss date",
    hint: "Use the payoff before the insurer’s payment.",
  },
  {
    key: "unreconciledRefundCents",
    label: "Additional refunds and credits",
    hint: "Enter verified amounts missing from that payoff, including applicable product refunds. Enter each credit once.",
  },
  {
    key: "insurancePaidCents",
    label: "Primary insurance payment",
    hint: "Use the net settlement paid toward this loan.",
  },
  {
    key: "currentDebtCents",
    label: "Current loan balance",
    hint: "Use the balance after all verified payments and credits, before GAP.",
  },
  {
    key: "uncoveredDeductibleCents",
    label: "Deductible still owed",
    hint: "Enter only the unpaid part of the insurance deductible included in the remaining balance.",
  },
  {
    key: "cleanTradeValueCents",
    label: "J.D. Power Clean Trade-In Value",
    hint: "Use the documented value as of the date of loss.",
  },
];

export function GapBenefitWorksheet() {
  const [estimate, setEstimate] = useState<ReturnType<
    typeof calculateGapBenefit
  > | null>(null);
  const [error, setError] = useState("");
  function clearEstimate() {
    setEstimate(null);
    setError("");
  }
  function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    function cents(key: keyof GapLossInputs) {
      const value = String(data.get(key) ?? "").trim();
      if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value))
        throw Error("Enter each verified amount in dollars and cents.");
      return Math.round(Number(value) * 100);
    }
    try {
      setEstimate(
        calculateGapBenefit({
          eligiblePayoffCents: cents("eligiblePayoffCents"),
          unreconciledRefundCents: cents("unreconciledRefundCents"),
          insurancePaidCents: cents("insurancePaidCents"),
          currentDebtCents: cents("currentDebtCents"),
          uncoveredDeductibleCents: cents("uncoveredDeductibleCents"),
          cleanTradeValueCents: cents("cleanTradeValueCents"),
        }),
      );
      setError("");
    } catch (e) {
      setEstimate(null);
      setError(
        e instanceof Error ? e.message : "Review the figures and try again.",
      );
    }
  }
  const dollars = (value: number) => fullMoney(value / 100);
  return (
    <details className="col-disclosure">
      <summary>GAP benefit estimate</summary>
      <p className="ops-help">
        Use the signed Drive Max waiver and the insurer’s settlement. Enter $0
        for a verified zero amount. The estimate leaves the account ledger
        unchanged.
      </p>
      <form
        onSubmit={calculate}
        onChange={clearEstimate}
        onReset={clearEstimate}
      >
        <div className="ops-form-grid">
          {fields.map(({ key, label, hint }) => (
            <label key={key}>
              {label} ($)
              <input
                name={key}
                type="number"
                inputMode="decimal"
                min={key === "cleanTradeValueCents" ? "0.01" : "0"}
                step="0.01"
                required
              />
              <small>{hint}</small>
            </label>
          ))}
        </div>
        <div className="ops-actions">
          <button className="btn primary small" type="submit">
            Calculate benefit
          </button>
          <button className="btn small" type="reset">
            Clear
          </button>
        </div>
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div aria-live="polite">
        {estimate && (
          <dl className="ops-recap-lines">
            <div>
              <dt>Eligible shortfall after deductible</dt>
              <dd>{dollars(estimate.eligibleShortfallCents)}</dd>
            </div>
            <div>
              <dt>150% Clean Trade-In cap</dt>
              <dd>{dollars(estimate.capCents)}</dd>
            </div>
            <div>
              <dt>Estimated GAP waiver</dt>
              <dd>
                <strong>{dollars(estimate.waiverCents)}</strong>
              </dd>
            </div>
            <div>
              <dt>Borrower balance after waiver</dt>
              <dd>
                <strong>{dollars(estimate.borrowerBalanceCents)}</strong>
              </dd>
            </div>
          </dl>
        )}
      </div>
    </details>
  );
}
