"use client";

import { useState } from "react";
import type { PortfolioAccount } from "../lib/collection-feed";
import {
  collectionNeedsReview,
  printableCollectionReceipts,
  receiptLabel,
  type CollectionCustomerDocument,
  type CustomerPrintRequest,
} from "../lib/collection-customer-print";
import { defaultPrintMaterials } from "../lib/inventory-print";
import { PrintDocument } from "./PrintDocument";

const dealership = defaultPrintMaterials({ price: 0 });

export function CollectionPrintControls({
  account,
  today,
  payoffDate = today,
  disabled,
}: {
  account: PortfolioAccount;
  today: string;
  payoffDate?: string;
  disabled: boolean;
}) {
  const [statementDate, setStatementDate] = useState(today);
  const [receipt, setReceipt] = useState("");
  const [preview, setPreview] = useState<
    (CollectionCustomerDocument & { revision: string }) | null
  >(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const posted = printableCollectionReceipts(account, today);
  const selectedReceipt = posted.some((e) => e.id === receipt)
    ? receipt
    : (posted[0]?.id ?? "");
  const review = collectionNeedsReview(account);

  async function open(document: CustomerPrintRequest) {
    if (disabled || loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/collections/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: account.id,
          revision: account.revision,
          document,
        }),
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Could not prepare the document.");
      setPreview({ ...result, revision: account.revision });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not prepare the document.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="col-detail-section">
      <h3>Customer documents</h3>
      {review && (
        <p className="col-warning">
          Review holds, unmatched receipts and pending transactions before
          issuing a statement or payoff. Posted payment receipts remain
          available.
        </p>
      )}
      <div className="col-fields">
        <label>
          Payment receipt
          <select
            value={selectedReceipt}
            disabled={disabled || !posted.length}
            onChange={(e) => setReceipt(e.target.value)}
          >
            {!posted.length && <option value="">No posted payments</option>}
            {posted.map((e) => (
              <option key={e.id} value={e.id}>
                {receiptLabel(e)} · {e.id.slice(-8)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn small"
          disabled={disabled || loading || !selectedReceipt}
          onClick={() => open({ kind: "receipt", entryId: selectedReceipt })}
        >
          Print receipt
        </button>
      </div>
      <div className="col-fields">
        <label>
          Statement as of
          <input
            type="date"
            value={statementDate}
            min={account.contract.purchaseDate}
            max={today}
            onChange={(e) => setStatementDate(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="btn small"
          disabled={
            disabled ||
            loading ||
            review ||
            !statementDate ||
            statementDate < account.contract.purchaseDate ||
            statementDate > today
          }
          onClick={() => open({ kind: "statement", date: statementDate })}
        >
          Print account statement
        </button>
        <button
          type="button"
          className="btn small"
          disabled={
            disabled || loading || review || !payoffDate || payoffDate < today
          }
          onClick={() => open({ kind: "payoff", date: payoffDate })}
        >
          Print dated payoff quote
        </button>
      </div>
      <p className="col-footnote">
        Give the buyer a written receipt for every cash payment. Have a manager
        reconcile modifications, assessed charges, repossessions or judgments
        before issuing a customer balance.
      </p>
      {loading && <p role="status">Verifying the latest account history…</p>}
      {error && (
        <p role="alert" className="col-error">
          {error}
        </p>
      )}
      {preview &&
        preview.revision === account.revision &&
        !disabled &&
        (!review || preview.title === "Payment receipt") && (
          <PrintDocument onClose={() => setPreview(null)}>
            <style>{`@media print {
        body > :not(.ops-print-root) { display: none !important; }
        .ops-print-root { max-height: none !important; }
        .ops-print-document h2 { break-after: avoid; }
      }`}</style>
            <header className="ops-report-heading">
              <strong>{dealership.dealerName}</strong>
              <p>
                {dealership.address} · {dealership.phone}
              </p>
              <h1>{preview.title}</h1>
              <p>
                {preview.dateLabel} {preview.date}
              </p>
            </header>
            <p>
              <strong>{preview.buyers}</strong>
              <br />
              {preview.vehicle} · VIN {preview.vin}
              <br />
              Retail installment contract {preview.dealNumber}
            </p>
            {preview.sections.map((s) => (
              <section key={s.heading}>
                <h2 style={{ fontSize: "1rem", breakAfter: "avoid" }}>
                  {s.heading}
                </h2>
                {s.rows.length > 0 && (
                  <table className="ops-report-print-table">
                    <thead>
                      <tr>
                        {s.columns.map((c) => (
                          <th scope="col" key={c}>
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.rows.map((row, i) => (
                        <tr key={i}>
                          {row.map((v, j) => (
                            <td key={j}>{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {s.note && <p>{s.note}</p>}
              </section>
            ))}
            {preview.footer && <footer>{preview.footer}</footer>}
          </PrintDocument>
        )}
    </section>
  );
}
