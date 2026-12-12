"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import {
  canAgree,
  currentTrade,
  currentVehicleQuote,
} from "../lib/deal-jacket";
import { changedDeskFigures, proposalLabel } from "../lib/desk-versions";
import {
  fullMoney,
  quoteMath,
  type Opportunity,
  type Quote,
  type QuoteValues,
} from "../lib/model";
import { Modal } from "./ui";

type AgreementProps = {
  opportunity: Opportunity;
  saved: Quote[];
  proposal?: Quote;
  busy: boolean;
  onAccept?: (quote: Quote) => Promise<{ ok: boolean }>;
};

function FigureChanges({
  before,
  after,
}: {
  before: QuoteValues;
  after: QuoteValues;
}) {
  const rows = changedDeskFigures(before, after);
  if (!rows.length) return null;
  return (
    <dl className="desk-version-deltas">
      {rows.map(({ label, from, to }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <span>{from}</span>
            <span aria-label=" changes to "> → </span>
            <strong>{to}</strong>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SigningProposalButton({
  opportunity,
  saved,
  proposal,
  busy,
  onAccept,
}: AgreementProps) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const agreed = saved.find((q) => q.id === opportunity.agreed_quote_id);
  if (
    !proposal ||
    !onAccept ||
    opportunity.status === "sold" ||
    opportunity.status === "lost"
  )
    return null;
  if (!canAgree(opportunity, proposal)) return null;
  if (agreed?.id === proposal.id)
    return (
      <span className="desk-version-agreed">
        <Check size={14} aria-hidden /> Agreed for signing
      </span>
    );
  const name = proposalLabel(saved, proposal.id);
  const figures = quoteMath(proposal.values);
  return (
    <>
      <button
        type="button"
        className="btn small"
        disabled={busy}
        onClick={() => {
          setError("");
          setConfirm(true);
        }}
      >
        Use {name.toLowerCase()} for signing
      </button>
      {confirm &&
        createPortal(
          <Modal
            title={`Use ${name.toLowerCase()} for signing?`}
            onClose={() => {
              if (!busy) setConfirm(false);
            }}
          >
            <div className="desk-version-confirm">
              <strong>{proposal.vehicle}</strong>
              <p>
                {[
                  proposal.vehicle_details?.stock_number,
                  proposal.vehicle_details?.vin,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <dl className="desk-version-deltas">
                <div>
                  <dt>Total after trade and payoff</dt>
                  <dd>{fullMoney(figures.total)}</dd>
                </div>
                <div>
                  <dt>Cash down</dt>
                  <dd>{fullMoney(proposal.values.downPayment)}</dd>
                </div>
                {proposal.values.mode !== "cash" && (
                  <div>
                    <dt>Payment</dt>
                    <dd>
                      {fullMoney(figures.payment)}/mo · {proposal.values.months}{" "}
                      mo · {figures.disclosedApr}% APR
                    </dd>
                  </div>
                )}
              </dl>
              {agreed && (
                <p>
                  This replaces {proposalLabel(saved, agreed.id)} as the source
                  for signing documents and closing.
                </p>
              )}
              {!agreed && (
                <p>
                  The sale and signing documents will use this saved proposal.
                </p>
              )}
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <div className="ops-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => setConfirm(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={async () => {
                    try {
                      const result = await onAccept(proposal);
                      if (result.ok) {
                        setConfirm(false);
                        return;
                      }
                    } catch {
                      /* The workspace may have changed in another tab. */
                    }
                    setError(
                      "Could not confirm this proposal. Refresh the deal and review its current figures.",
                    );
                  }}
                >
                  Confirm proposal for signing
                </button>
              </div>
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}

export function DeskProposalAgreement(
  props: AgreementProps & { values: QuoteValues; dirty: boolean },
) {
  const { opportunity, saved, proposal, values, dirty } = props;
  const agreed = saved.find((q) => q.id === opportunity.agreed_quote_id);
  if (!proposal && !agreed) return null;
  const currentAgreement =
    agreed && canAgree(opportunity, agreed) ? agreed : undefined;
  const showChanges =
    currentAgreement && (dirty || currentAgreement.id !== proposal?.id);
  const canUse = proposal && canAgree(opportunity, proposal);
  return (
    <section className="desk-version-state" aria-label="Signing proposal">
      {agreed && !currentAgreement && (
        <small>
          The previous agreement needs review for this vehicle and trade.
        </small>
      )}
      {showChanges && (
        <>
          <p>
            <strong>{proposalLabel(saved, currentAgreement.id)}</strong> is
            agreed for signing.
          </p>
          <FigureChanges
            before={currentAgreement.values}
            after={dirty || !proposal ? values : proposal.values}
          />
        </>
      )}
      {dirty ? (
        <small>Save your changes as a proposal to use them for signing.</small>
      ) : (
        <SigningProposalButton {...props} />
      )}
      {!dirty && proposal && !canUse && (
        <small>
          {!currentVehicleQuote(opportunity, proposal) ||
          !currentTrade(opportunity, proposal)
            ? "Save a pencil for the current vehicle and trade before signing."
            : !proposal.vehicle_details?.vin
              ? "Link the vehicle VIN and save a proposal to prepare signing documents."
              : "Review the tax estimate and save a proposal before signing."}
        </small>
      )}
    </section>
  );
}
