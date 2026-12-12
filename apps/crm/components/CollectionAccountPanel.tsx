"use client";

import { useRef, useState, type FormEvent } from "react";
import { ExternalLink } from "lucide-react";
import { fullMoney } from "../lib/model";
import { serviceAccount, type CollectionBalance } from "../lib/collections";
import type { PortfolioAccount } from "../lib/collection-feed";
import { CollectionsCardControls } from "./collections-card-controls";
import { collectionNeedsReview } from "../lib/collection-customer-print";
import { CollectionPrintControls } from "./CollectionPrintControls";
import { AccountStatus, collectionDate } from "./collection-format";
import { Modal } from "./ui";

type RecordAction = {
  action: "record";
  kind: "payment" | "extra" | "payoff";
  amount: number;
  date: string;
  method: string;
  reference: string;
  note: string;
};
type EntryAction =
  | RecordAction
  | { action: "hold"; note: string }
  | {
      action: "classify";
      receiptId: string;
      classification: string;
      note: string;
    }
  | { action: "reverse"; entryId: string; date: string; note: string };
type Submit = (action: EntryAction, confirmation: string) => Promise<boolean>;
type PanelProps = {
  account: PortfolioAccount;
  balance: CollectionBalance;
  today: string;
  demo: boolean;
  disabled: boolean;
  onChanged: (message?: string) => Promise<void>;
  onClose: () => void;
};

function RecordPayment({
  account,
  today,
  due,
  disabled,
  submit,
}: {
  account: PortfolioAccount;
  today: string;
  due: number;
  disabled: boolean;
  submit: Submit;
}) {
  const [kind, setKind] = useState<RecordAction["kind"]>("payment");
  const [amount, setAmount] = useState(due > 0 ? String(due.toFixed(2)) : "");
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState("Cash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const datedBalance =
    date && date >= account.contract.purchaseDate && date <= today
      ? serviceAccount(account, date)
      : null;
  const payoff = collectionNeedsReview(account)
    ? 0
    : (datedBalance?.payoff ?? 0);
  const value = kind === "payoff" ? payoff : Number(amount);
  async function post(event: FormEvent) {
    event.preventDefault();
    if (disabled || !datedBalance || value <= 0) return;
    const ok = await submit(
      {
        action: "record",
        kind,
        amount: value,
        date,
        method,
        reference: reference.trim(),
        note: note.trim(),
      },
      `${fullMoney(value)} ${kind === "payoff" ? "payoff" : "payment"} recorded.`,
    );
    if (ok) {
      setAmount("");
      setNote("");
      setReference("");
    }
  }
  return (
    <details className="col-disclosure">
      <summary>Record a payment received</summary>
      <p>
        Record a payment received outside Collections. Match an existing posted
        receipt before entering another payment for it.
      </p>
      <form onSubmit={post}>
        <fieldset disabled={disabled}>
          <div className="col-fields">
            <label>
              Payment type
              <select
                value={kind}
                onChange={(e) =>
                  setKind(e.target.value as RecordAction["kind"])
                }
              >
                <option value="payment">Scheduled payment</option>
                <option value="extra">Additional principal payment</option>
                <option
                  value="payoff"
                  disabled={collectionNeedsReview(account)}
                >
                  Full payoff
                </option>
              </select>
            </label>
            <label>
              Received date
              <input
                type="date"
                min={account.contract.purchaseDate}
                max={today}
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label>
              Amount ($)
              {kind === "payoff" ? (
                <input readOnly value={value.toFixed(2)} />
              ) : (
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  max={datedBalance?.payoff}
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              )}
            </label>
            <label>
              Method
              <select
                aria-label="Payment method"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                {[
                  "Cash",
                  "Check",
                  "ACH",
                  "Wire",
                  "External debit",
                  "Other",
                ].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label>
              {method === "External debit"
                ? "External processor receipt reference"
                : "Receipt / reference"}
              <input
                required
                maxLength={250}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={
                  method === "External debit"
                    ? "Processor transaction or receipt ID"
                    : "Receipt or check number"
                }
              />
            </label>
            <label>
              Payment note
              <input
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
          {method === "External debit" && (
            <p>
              Record a debit payment that has already settled through your
              approved external processor. Enter its receipt reference and keep
              all card details in that processor.
            </p>
          )}
          {kind === "extra" && (
            <p>
              Earned interest is applied first. The remainder reduces principal
              without advancing installments.
            </p>
          )}
          {kind === "payoff" && (
            <p>
              The payoff uses the received date. Verify any account hold or
              unmatched receipt before posting.
            </p>
          )}
          <button
            type="submit"
            className="btn primary"
            disabled={
              !reference.trim() ||
              !datedBalance ||
              value <= 0 ||
              (kind === "payoff" && collectionNeedsReview(account))
            }
          >
            Record {kind === "payoff" ? "payoff" : "payment"}
          </button>
        </fieldset>
      </form>
    </details>
  );
}

function ReceiptMatch({
  receipt,
  disabled,
  submit,
  current,
  duplicate,
}: {
  receipt: PortfolioAccount["receipts"][number];
  disabled: boolean;
  submit: Submit;
  current?: string;
  duplicate: boolean;
}) {
  const [classification, setClassification] = useState(current ?? "");
  const [note, setNote] = useState("");
  const ready =
    classification && classification !== current && (!current || note.trim());
  return (
    <form
      className="col-receipt"
      onSubmit={async (e) => {
        e.preventDefault();
        if (ready && !disabled)
          await submit(
            {
              action: "classify",
              receiptId: receipt.id,
              classification,
              note: note.trim(),
            },
            "Receipt classification saved.",
          );
      }}
    >
      <div>
        <strong>
          {fullMoney(receipt.amount)} · {receipt.method}
        </strong>
        <small>
          {collectionDate(receipt.date)}
          {receipt.reference ? ` · ${receipt.reference}` : ""}
        </small>
      </div>
      <label>
        <span className="col-visually-hidden">
          Classify receipt dated {collectionDate(receipt.date)}
        </span>
        <select
          value={classification}
          required
          onChange={(e) => setClassification(e.target.value)}
          disabled={disabled}
        >
          <option value="">Choose purpose</option>
          <option value="down" disabled={duplicate}>
            Cash down
          </option>
          <option value="payment" disabled={duplicate}>
            Installment payment
          </option>
          <option value="other">
            {duplicate ? "Already recorded" : "Other receipt"}
          </option>
        </select>
      </label>
      {current && classification !== current && (
        <label>
          Reason for change
          <input
            required
            maxLength={500}
            disabled={disabled}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      )}
      <button type="submit" className="btn small" disabled={disabled || !ready}>
        Apply
      </button>
    </form>
  );
}

function LedgerHistory({
  account,
  balance,
  today,
  disabled,
  submit,
}: {
  account: PortfolioAccount;
  balance: CollectionBalance;
  today: string;
  disabled: boolean;
  submit: Submit;
}) {
  const [reverseId, setReverseId] = useState("");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(today);
  const pending = balance.history.find(
    (row) => row.id === reverseId && account.reversibleIds.includes(row.id),
  );
  const history = [...balance.history].reverse();
  return (
    <section className="col-detail-section">
      <h3>Payment history</h3>
      {history.length === 0 ? (
        <p>No payments recorded on this contract.</p>
      ) : (
        <div className="col-table-wrap">
          <table className="col-table">
            <thead>
              <tr>
                <th scope="col">Date / entry</th>
                <th scope="col">Receipt amount</th>
                <th scope="col">Principal</th>
                <th scope="col">Interest</th>
                <th scope="col">Credit</th>
                <th scope="col">
                  <span className="col-visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {history.map((row) => (
                <tr key={row.id}>
                  <td>
                    {collectionDate(row.date)}
                    <small>
                      {row.kind === "extra"
                        ? "Additional payment"
                        : row.kind.charAt(0).toUpperCase() + row.kind.slice(1)}
                      {row.method ? ` · ${row.method}` : ""}
                    </small>
                    {row.note && <small>{row.note}</small>}
                  </td>
                  <td data-label="Receipt amount">{fullMoney(row.amount)}</td>
                  <td data-label="Principal">{fullMoney(row.principal)}</td>
                  <td data-label="Interest">{fullMoney(row.interest)}</td>
                  <td data-label="Credit">{fullMoney(row.credit)}</td>
                  <td>
                    {account.reversibleIds.includes(row.id) && (
                      <button
                        className="col-link"
                        disabled={disabled}
                        onClick={() => {
                          setReverseId(row.id);
                          setReason("");
                          setDate(today);
                        }}
                      >
                        Reverse
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pending && (
        <form
          className="col-action-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (disabled || reason.trim().length < 3) return;
            if (
              await submit(
                {
                  action: "reverse",
                  entryId: pending.id,
                  date,
                  note: reason.trim(),
                },
                "Payment reversal recorded.",
              )
            )
              setReverseId("");
          }}
        >
          <h4>
            Reverse {fullMoney(pending.amount)} received{" "}
            {collectionDate(pending.date)}
          </h4>
          <p>
            This posts a reversing ledger entry. Return funds separately when
            appropriate.
          </p>
          <fieldset disabled={disabled}>
            <div className="col-fields">
              <label>
                Reversal date
                <input
                  type="date"
                  required
                  min={pending.date}
                  max={today}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <label>
                Reason
                <input
                  required
                  minLength={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            </div>
            <button
              type="submit"
              className="btn"
              disabled={reason.trim().length < 3}
            >
              Confirm reversal
            </button>{" "}
            <button
              type="button"
              className="col-link"
              onClick={() => setReverseId("")}
            >
              Cancel
            </button>
          </fieldset>
        </form>
      )}
    </section>
  );
}

function HoldForm({
  hold,
  disabled,
  submit,
}: {
  hold: string | null;
  disabled: boolean;
  submit: Submit;
}) {
  const [reason, setReason] = useState(hold ?? "");
  return (
    <details className="col-disclosure">
      <summary>
        {hold ? "Manage collection hold" : "Place a collection hold"}
      </summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!disabled && reason.trim())
            await submit(
              { action: "hold", note: reason.trim() },
              "Collection hold saved.",
            );
        }}
      >
        <fieldset disabled={disabled}>
          <label>
            Hold reason
            <input
              required
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className="col-inline-actions">
            <button
              type="submit"
              className="btn small"
              disabled={!reason.trim()}
            >
              Save hold
            </button>
            {hold && (
              <button
                type="button"
                className="btn small"
                onClick={() =>
                  void submit(
                    { action: "hold", note: "" },
                    "Collection hold released.",
                  )
                }
              >
                Release hold
              </button>
            )}
          </div>
        </fieldset>
      </form>
    </details>
  );
}

export function CollectionAccountPanel({
  account,
  balance,
  today,
  demo,
  disabled,
  onChanged,
  onClose,
}: PanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [quoteDate, setQuoteDate] = useState(today);
  const lock = useRef(false);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const blocked = demo || disabled || busy;
  const needsPayoffReview = collectionNeedsReview(account);
  const quote =
    !needsPayoffReview &&
    quoteDate &&
    quoteDate >= today &&
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(quoteDate)
      ? serviceAccount(account, quoteDate)
      : null;
  const submit: Submit = async (action, confirmation) => {
    if (blocked || lock.current) return false;
    const body = {
      accountId: account.id,
      revision: account.revision,
      ...action,
    };
    const fingerprint = JSON.stringify(body);
    if (attempt.current?.fingerprint !== fingerprint)
      attempt.current = { fingerprint, key: crypto.randomUUID() };
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/collections/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, requestId: attempt.current.key }),
      });
      const payload = await response.json();
      if (!response.ok) {
        if (response.status === 409) await onChanged();
        throw new Error(payload.error || "Could not save the entry.");
      }
      setNotice(confirmation);
      await onChanged(confirmation);
      attempt.current = null;
      return true;
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not confirm the entry. Refresh or retry with the same details.",
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal
      title={account.buyerName}
      subtitle={[
        account.vehicleName,
        account.stockNumber && `Stock #${account.stockNumber}`,
        account.vin,
      ]
        .filter(Boolean)
        .join(" · ")}
      wide
      className="col-dialog"
      onClose={() => {
        if (!lock.current) onClose();
      }}
    >
      <div className="col-account">
        <div className="col-detail-heading">
          <AccountStatus balance={balance} />
          <span>
            Contract dated {collectionDate(account.contract.purchaseDate)}
          </span>
        </div>
        {account.hold && (
          <p className="col-notice col-warning">
            Collection hold · {account.hold}
          </p>
        )}
        {account.cardPending && (
          <p className="col-notice col-warning">
            Card activity is awaiting reconciliation.
          </p>
        )}
        {account.warnings.map((warning) => (
          <p key={warning} className="col-notice col-warning">
            {warning}
          </p>
        ))}
        {disabled && (
          <p className="col-notice">
            Account actions are paused while current balances are verified.
          </p>
        )}
        {error && (
          <p className="col-notice col-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="col-notice" role="status">
            {notice}
          </p>
        )}
        <dl className="col-stats">
          <div>
            <dt>Current principal</dt>
            <dd>{fullMoney(balance.principal)}</dd>
          </div>
          <div>
            <dt>Total due now</dt>
            <dd>{fullMoney(balance.due)}</dd>
          </div>
          <div>
            <dt>Past due</dt>
            <dd>{fullMoney(balance.pastDue)}</dd>
          </div>
          <div>
            <dt>Contract rate</dt>
            <dd>{account.contract.contractRate}%</dd>
          </div>
          <div>
            <dt>Next unpaid installment</dt>
            <dd>{collectionDate(balance.nextDueDate)}</dd>
          </div>
          <div>
            <dt>First due date</dt>
            <dd>{collectionDate(account.contract.firstDueDate)}</dd>
          </div>
          <div>
            <dt>Regular installment</dt>
            <dd>{fullMoney(account.contract.regularPayment)}</dd>
          </div>
        </dl>
        <section className="col-detail-section">
          <h3>Payments and cards</h3>
          {account.receipts.length > 0 && (
            <div className="col-receipts">
              <h4>
                Match {account.receipts.length} posted{" "}
                {account.receipts.length === 1 ? "receipt" : "receipts"}
              </h4>
              <p>
                Identify the purpose of each receipt before posting another
                payment for it.
              </p>
              {account.receipts.map((r) => (
                <ReceiptMatch
                  key={r.id}
                  receipt={r}
                  disabled={blocked || account.cardPending}
                  duplicate={account.duplicateReceiptIds.includes(r.id)}
                  submit={submit}
                />
              ))}
            </div>
          )}
          {account.classifiedReceipts.length > 0 && (
            <details className="col-disclosure">
              <summary>Review matched receipts</summary>
              {account.classifiedReceipts.map((r) => (
                <ReceiptMatch
                  key={r.id + r.classification}
                  receipt={r}
                  current={r.classification}
                  disabled={blocked || account.cardPending}
                  duplicate={account.duplicateReceiptIds.includes(r.id)}
                  submit={submit}
                />
              ))}
            </details>
          )}
          <fieldset disabled={blocked}>
            <CollectionsCardControls
              accountId={account.id}
              demo={demo}
              onChanged={async (msg) => {
                if (msg) setNotice(msg);
                await onChanged(msg);
              }}
            />
          </fieldset>
          <RecordPayment
            account={account}
            today={today}
            due={balance.due}
            disabled={
              blocked || account.cardPending || balance.status === "paid"
            }
            submit={submit}
          />
          <HoldForm
            key={account.manualHold ?? ""}
            hold={account.manualHold}
            disabled={blocked}
            submit={submit}
          />
        </section>
        <section className="col-detail-section">
          <h3>Payoff and break-even</h3>
          <p>
            Collections does not automatically assess the contract’s optional
            $18 late fee. Place the account on hold for a modification,
            separately assessed fee, repossession, judgment, or unapplied refund
            before issuing a payoff.
          </p>
          <label className="col-quote-date">
            Payoff date
            <input
              type="date"
              min={today}
              value={quoteDate}
              onChange={(e) => setQuoteDate(e.target.value)}
            />
          </label>
          {quote ? (
            <p className="col-payoff">
              <strong>{fullMoney(quote.payoff)}</strong> payable on{" "}
              {collectionDate(quoteDate)}
              {quote.rebateCredit > 0 && (
                <small>
                  Includes a {fullMoney(quote.rebateCredit)} early-payoff
                  credit.
                </small>
              )}
            </p>
          ) : (
            !needsPayoffReview && <p>Enter a date on or after today.</p>
          )}
          {needsPayoffReview && (
            <p className="col-warning">
              Resolve the account review items before issuing a payoff.
            </p>
          )}
          <dl className="col-stats">
            <div>
              <dt>Cash down received</dt>
              <dd>
                {balance.cashDownCollected === null
                  ? "Unverified"
                  : fullMoney(balance.cashDownCollected)}
              </dd>
            </div>
            <div>
              <dt>Payments applied</dt>
              <dd>
                {fullMoney(
                  balance.principalCollected + balance.interestCollected,
                )}
              </dd>
            </div>
            <div>
              <dt>Vehicle cost</dt>
              <dd>
                {account.vehicleCost === null
                  ? "Unverified"
                  : fullMoney(account.vehicleCost)}
              </dd>
            </div>
            <div>
              <dt>± Break-even</dt>
              <dd>
                {balance.breakEven === null
                  ? "Incomplete basis"
                  : (balance.breakEven > 0 ? "+" : "") +
                    fullMoney(balance.breakEven)}
              </dd>
            </div>
            {balance.creditBalance > 0 && (
              <div>
                <dt>Unapplied credit</dt>
                <dd>{fullMoney(balance.creditBalance)}</dd>
              </div>
            )}
          </dl>
        </section>
        <LedgerHistory
          account={account}
          balance={balance}
          today={today}
          disabled={blocked || account.cardPending}
          submit={submit}
        />
        <details className="col-disclosure">
          <summary>Installment schedule</summary>
          <div className="col-table-wrap">
            <table className="col-table">
              <thead>
                <tr>
                  <th scope="col">Due date</th>
                  <th scope="col">Scheduled</th>
                  <th scope="col">Applied</th>
                  <th scope="col">Remaining</th>
                </tr>
              </thead>
              <tbody>
                {balance.installments.map((i) => (
                  <tr key={i.dueDate}>
                    <td>{collectionDate(i.dueDate)}</td>
                    <td data-label="Scheduled">{fullMoney(i.scheduled)}</td>
                    <td data-label="Applied">{fullMoney(i.paid)}</td>
                    <td data-label="Remaining">{fullMoney(i.outstanding)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <CollectionPrintControls
          account={account}
          today={today}
          payoffDate={quoteDate}
          disabled={blocked}
        />
        <div className="col-doc-actions">
          <a
            className="btn small"
            target="_blank"
            rel="noopener noreferrer"
            href={`/api/opportunities/${encodeURIComponent(account.opportunityId)}/retail-installment?collectionForms=1&quoteId=${encodeURIComponent(account.contractQuoteId)}`}
          >
            Open authorization forms <ExternalLink size={14} />
          </a>
        </div>
      </div>
    </Modal>
  );
}
