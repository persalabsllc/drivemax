"use client";
import { useState, type FormEvent } from "react";
import {
  commandSchema,
  dayKey,
  type Command,
  type Workspace,
} from "../lib/model";
import type { Sale } from "../lib/operations";
import { snapshotPurchaseDate } from "../lib/recap-date-sources";
import { formatRecapDate, recapStockSource } from "../lib/recap-dmv-timeline";
import type { TitleCase } from "../lib/title-clerk";
import { Modal } from "./ui";

type Run = (
  command: Command,
  message?: string,
) => Promise<{ ok: boolean; error?: string }>;

export function TitleDealJacketDates({
  ws,
  record,
  sale,
  dirty,
  busy,
  run,
  onSubmission,
  onTags,
}: {
  ws: Workspace;
  record: TitleCase;
  sale: Sale;
  dirty: boolean;
  busy: boolean;
  run: Run;
  onSubmission: () => void;
  onTags: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const source = recapStockSource(ws, sale);
  const editable =
    source.manual &&
    sale.status === "sold" &&
    source.titleCase?.id === record.id;
  return (
    <section className="tc-jacket-dates" aria-label="Deal jacket dates">
      <div className="tc-jacket-date-head">
        <h3>Deal jacket dates</h3>
        {editable && (
          <button
            type="button"
            className="btn small"
            disabled={dirty || busy}
            title={
              dirty
                ? "Save checklist changes before editing deal jacket dates"
                : undefined
            }
            onClick={() => setEditing(true)}
          >
            Edit deal jacket dates
          </button>
        )}
      </div>
      <dl>
        <div>
          <dt>Dealership purchase date</dt>
          <dd>{formatRecapDate(source.purchaseOn)}</dd>
        </div>
        <div>
          <dt>Incoming title received date</dt>
          <dd>
            {!source.titleReceivedOn && source.receiptConfirmed
              ? "Received · date not recorded"
              : formatRecapDate(source.titleReceivedOn)}
          </dd>
        </div>
      </dl>
      {source.manual && record.manual_dates_reference && (
        <p>Deal jacket reference · {record.manual_dates_reference}</p>
      )}
      {!source.manual && source.inventory && (
        <p>
          Purchase and incoming title dates come from the linked stock record.
        </p>
      )}
      <div className="tc-jacket-shortcuts">
        {sale.status === "sold" && (
          <button type="button" className="text-btn" onClick={onSubmission}>
            DMV submission
          </button>
        )}
        <button type="button" className="text-btn" onClick={onTags}>
          Open temporary tags
        </button>
      </div>
      {editing && editable && (
        <ManualDatesEditor
          record={record}
          soldOn={sale.sold_on}
          frozenPurchase={snapshotPurchaseDate(sale)}
          busy={busy}
          run={run}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}

function ManualDatesEditor({
  record,
  soldOn,
  frozenPurchase,
  busy,
  run,
  onClose,
}: {
  record: TitleCase;
  soldOn: string;
  frozenPurchase: string | null;
  busy: boolean;
  run: Run;
  onClose: () => void;
}) {
  const [initial] = useState(() => ({
    revision: record.revision,
    purchase: frozenPurchase ? "" : (record.manual_purchase_on ?? ""),
    receipt: record.manual_title_received_on ?? "",
    reference: record.manual_dates_reference ?? "",
  }));
  const [purchase, setPurchase] = useState(initial.purchase);
  const [receipt, setReceipt] = useState(initial.receipt);
  const [reference, setReference] = useState(initial.reference);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const today = dayKey();
  const changed =
    purchase !== initial.purchase ||
    receipt !== initial.receipt ||
    reference.trim() !== initial.reference;
  const stale = record.revision !== initial.revision;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || busy || stale || !changed) return;
    const parsed = commandSchema.safeParse({
      type: "save_manual_title_dates",
      id: record.id,
      revision: initial.revision,
      purchase_on: frozenPurchase ? null : purchase || null,
      title_received_on: receipt || null,
      reference: reference.trim(),
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message || "Check the dates and reference.",
      );
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await run(parsed.data, "Deal jacket dates saved");
      if (result.ok) onClose();
      else
        setError(
          result.error ||
            "Could not save the dates. Refresh this title file and try again.",
        );
    } catch {
      setError("Could not save the dates. Try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      title="Edit deal jacket dates"
      subtitle={record.customer_name}
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <form className="modal-form tc-jacket-date-form" onSubmit={save}>
        <p>
          Enter the dates shown in the deal jacket. Leave unknown dates blank.
        </p>
        <fieldset disabled={saving || busy || stale}>
          {frozenPurchase ? (
            <div className="tc-frozen-purchase">
              <strong>Dealership purchase date</strong>
              <span>{formatRecapDate(frozenPurchase)} · Recorded at sale</span>
            </div>
          ) : (
            <label>
              Dealership purchase date
              <input
                type="date"
                max={soldOn}
                value={purchase}
                onChange={(e) => setPurchase(e.target.value)}
              />
            </label>
          )}
          <label>
            Incoming title received date
            <input
              type="date"
              max={today}
              value={receipt}
              onChange={(e) => setReceipt(e.target.value)}
            />
          </label>
          <label>
            Deal jacket reference <small>(optional)</small>
            <input
              type="text"
              aria-label="Deal jacket reference"
              maxLength={250}
              value={reference}
              placeholder="e.g., purchase receipt or title log entry"
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
        </fieldset>
        {(error || stale) && (
          <p className="form-error" role="alert">
            {stale
              ? "This title file changed. Reopen the editor to use the latest dates."
              : error}
          </p>
        )}
        <div className="modal-actions">
          <button
            type="button"
            className="btn"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={saving || busy || stale || !changed}
          >
            {saving ? "Saving…" : "Save dates"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
