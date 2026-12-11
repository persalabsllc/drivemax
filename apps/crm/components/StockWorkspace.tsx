"use client";
import { useState, type FormEvent } from "react";
import {
  canManage,
  dayKey,
  fullMoney,
  myStaffId,
  type Workspace,
  type Command,
  type Customer,
} from "../lib/model";
import { canDesk } from "../lib/permissions";
import {
  vehicleName,
  daysOnHand,
  type InventoryVehicle,
} from "../lib/vehicles";
import { prepStages } from "../lib/sales-work";
import {
  openDisposition,
  postedServiceCost,
  approvedPriceReview,
  soldException,
  stockEntries,
  type StockEntry,
} from "../lib/stock-workflow";
import { serviceTotals } from "../lib/service";
import {
  websiteInventoryLabel,
  websiteListingEditorUrl,
} from "../lib/website-inventory";
import { Modal } from "./ui";
import { DealRecap } from "./DealRecap";
import {
  uploadDocument,
  completeDocument,
  PendingDocumentError,
} from "../lib/document-upload";
import { PrepEditor, stockTitleStatus, TitleReceiptDateField } from "./InventoryPreparation";

type Run = (c: Command, msg?: string) => Promise<{ ok: boolean }>;
export function StockWorkspace({
  ws,
  vehicle: v,
  run,
  busy,
  demo,
  onEdit,
  onOpenDeal,
  onClose,
}: {
  ws: Workspace;
  demo: boolean;
  vehicle: InventoryVehicle;
  run: Run;
  busy: boolean;
  onEdit: (v: InventoryVehicle) => void;
  onOpenDeal: (c: Customer, o?: string) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<
    "invoice" | "wholesale" | "reverse" | "price" | "titleDate" | null
  >(null);
  const [source, setSource] = useState<StockEntry | null>(null);
  const [prepOpen, setPrepOpen] = useState(false);
  const [titleReceipt, setTitleReceipt] = useState<{
    date: string | null; original: string | null; revision: number;
  }>({ date: null, original: null, revision: 0 });
  const [error, setError] = useState("");
  const [recapOpen, setRecapOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [receipt, setReceipt] = useState<{
    id: string;
    name: string;
    pending: boolean;
  } | null>(null);
  const retailSale = ws.sales?.find(
    (s) =>
      s.status === "sold" &&
      (s.snapshot?.opportunity?.inventory_id === v.id ||
        ws.opportunities.some(
          (o) => o.id === s.opportunity_id && o.inventory_id === v.id,
        )),
  );
  async function captureReceipt(file?: File) {
    if (!file || demo) return;
    setUploading(true);
    setError("");
    try {
      const filed = await uploadDocument(file, {
        customer_id: null,
        opportunity_id: null,
        inventory_id: v.id,
        kind: "service",
        document_date: dayKey(),
        notes: "Invoice for stock " + v.stock_number,
      });
      setReceipt({ id: filed.id, name: file.name, pending: false });
    } catch (e) {
      if (e instanceof PendingDocumentError)
        setReceipt({ id: e.id, name: file.name, pending: true });
      setError(e instanceof Error ? e.message : "Receipt upload failed.");
    } finally {
      setUploading(false);
    }
  }
  async function finishReceipt() {
    if (!receipt) return;
    setUploading(true);
    try {
      await completeDocument(receipt.id);
      setReceipt({ ...receipt, pending: false });
      setError("");
    } catch {
      setError(
        "Filing is pending. Retry or finish the intake in the Document Vault.",
      );
    } finally {
      setUploading(false);
    }
  }
  const manager = canManage(ws.member.role),
    showCost = canDesk(ws.member.role),
    live = ["in_stock", "pending"].includes(v.status);
  const entries = stockEntries(ws, v.id),
    wholesale = openDisposition(entries);
  const prep = ws.inventory_prep?.find((p) => p.id === v.id && p.org_id === v.org_id),
    link = ws.website_inventory?.find((l) => l.inventory_id === v.id);
  const opportunities = ws.opportunities.filter(
    (o) =>
      o.inventory_id === v.id &&
      (canDesk(ws.member.role) || o.assigned_to === myStaffId(ws)),
  );
  const estimates = prep?.items.reduce((total, i) => total + i.amount, 0) ?? 0;
  const online = link?.website_price;
  const latestPrice = approvedPriceReview(entries, v.price, online, dayKey());
  const reviewed = !!latestPrice;
  const readiness = ws.stock_readiness?.find((r) => r.id === v.id);
  const acquisition = entries.find((e) => e.kind === "acquisition");
  const seller = ws.customers.find(
    (c) => c.id === acquisition?.details.seller_customer_id,
  );
  const completedOrders = (ws.service_orders ?? []).filter(
    (o) =>
      o.inventory_id === v.id &&
      o.status === "completed" &&
      o.kind === "reconditioning" &&
      !postedServiceCost(entries, o.id),
  );
  const [requestId, setRequestId] = useState("");
  function openForm(kind: typeof form, entry?: StockEntry) {
    setForm(kind);
    setReceipt(null);
    setSource(entry ?? null);
    if (kind === "titleDate") {
      const date = prep?.title_received_on ?? null;
      setTitleReceipt({ date, original: date, revision: prep?.revision ?? 0 });
    }
    setRequestId(crypto.randomUUID());
    setError("");
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      str = (k: string) => String(f.get(k) ?? "").trim();
    const base = { inventory_id: v.id, request_id: requestId };
    let command: Command;
    if (form === "titleDate") {
      if (titleReceipt.date && titleReceipt.date > dayKey()) {
        setError("Enter a title receipt date on or before today.");
        return;
      }
      command = {
        type: "save_stock_title_receipt",
        id: v.id,
        revision: titleReceipt.revision,
        received_on: titleReceipt.date,
      };
    } else if (form === "invoice")
      command = {
        type: "post_stock_cost",
        ...base,
        description: str("label"),
        amount: Number(str("amount")),
        vendor: str("vendor"),
        reference: str("ref"),
        file_id: receipt?.id || str("file") || null,
        order_id: null,
      };
    else if (form === "wholesale")
      command = {
        type: "dispose_stock",
        ...base,
        proceeds: Number(str("amount")),
        buyer: str("ref"),
        sold_on: str("date"),
        reason: str("reason"),
      };
    else if (form === "price" && online != null)
      command = {
        type: "review_stock_price",
        ...base,
        online,
        asking: v.price,
        expires: str("date"),
        reason: str("reason"),
      };
    else if (form === "reverse" && source)
      command = {
        type:
          source.kind === "wholesale"
            ? "reverse_stock_disposition"
            : "reverse_stock_cost",
        ...base,
        entry_id: source.id,
        reason: str("reason"),
      };
    else return;
    const r = await run(command, "Stock workspace updated");
    if (r.ok) {
      setForm(null);
      setError("");
    } else
      setError(
        "Unable to save. Check the current stock record and the dealership alert for details.",
      );
  }
  return (
    <Modal
      title={vehicleName(v)}
      subtitle={"Stock " + v.stock_number + " · " + v.vin}
      wide
      onClose={onClose}
    >
      <div className="workflow-editor stock-workspace">
        <div className="stat-grid">
          <div>
            <small>Status</small>
            <strong>{v.status.replaceAll("_", " ")}</strong>
          </div>
          <div>
            <small>Days on hand</small>
            <strong>{daysOnHand(v.acquired_on, dayKey())}</strong>
          </div>
          <div>
            <small>Asking price</small>
            <strong>{fullMoney(v.price)}</strong>
          </div>
          <div>
            <small>Mileage</small>
            <strong>{v.mileage.toLocaleString()}</strong>
          </div>
        </div>
        {showCost && (
          <p>
            Purchase basis <strong>{fullMoney(v.cost)}</strong> · Posted recon{" "}
            <strong>{fullMoney(v.recon)}</strong> · Invested{" "}
            <strong>{fullMoney(v.cost + v.recon)}</strong>
          </p>
        )}
        {manager && (
          <div className="stock-actions">
            <button
              className="btn"
              onClick={() => {
                onClose();
                onEdit(v);
              }}
            >
              Edit vehicle / print materials
            </button>
            {live && (
              <button className="btn" onClick={() => setPrepOpen(true)}>
                Manage preparation
              </button>
            )}
          </div>
        )}
        {!manager && readiness && (
          <section>
            <h3>Lot readiness</h3>
            <p>
              {prepStages[readiness.stage]} ·{" "}
              {readiness.title_received
                ? "Title received"
                : "Title needs review"}
              {readiness.due_on && " · Expected ready " + readiness.due_on}
            </p>
            <p>
              Website {readiness.listing_status ?? "unlisted"}
              {readiness.advertised_price != null &&
                " · " + fullMoney(readiness.advertised_price) + " advertised"}
            </p>
          </section>
        )}
        {showCost && (
          <section>
            <h3>Preparation</h3>
            <p>
              {prepStages[prep?.stage ?? "intake"]} ·{" "}
              {stockTitleStatus(prep)} ·{" "}
              {ws.staff.find((s) => s.id === prep?.assigned_to)?.name ??
                "Unassigned"}
              {prep?.due_on && " · Due " + prep.due_on}
            </p>
            {prep?.blocker && (
              <p>
                <strong>Blocked by </strong>
                {prep.blocker}
              </p>
            )}
            {manager && !live && (
              <button className="btn small" onClick={() => openForm("titleDate")}>
                {prep?.title_received_on ? "Correct title receipt date" : "Record title receipt date"}
              </button>
            )}
            {manager && (
              <p>
                Estimated recon {fullMoney(estimates)} · Posted actuals{" "}
                {fullMoney(v.recon)} · Actual minus estimate{" "}
                {fullMoney(v.recon - estimates)}
              </p>
            )}
          </section>
        )}
        {manager && (
          <section>
            <h3>Website listing</h3>
            <p>
              {websiteInventoryLabel(link)}
              {online != null && " · " + fullMoney(online) + " online"}{" "}
              {link?.website_id && (
                <a
                  href={websiteListingEditorUrl(link.website_id)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Edit listing
                </a>
              )}
            </p>
            {online != null && online !== v.price && (
              <p>
                <strong>
                  {reviewed
                    ? "Approved price difference"
                    : "Review price difference"}
                </strong>{" "}
                · {fullMoney(Math.abs(online - v.price))}
                {reviewed &&
                  " · " +
                    latestPrice.description +
                    " through " +
                    latestPrice.details.expires}{" "}
                <button className="btn small" onClick={() => openForm("price")}>
                  Review price
                </button>
              </p>
            )}
          </section>
        )}
        <section>
          <h3>Linked deals</h3>
          {opportunities.length ? (
            opportunities.map((o) => {
              const c = ws.customers.find((c) => c.id === o.customer_id);
              return (
                c && (
                  <p key={o.id}>
                    <button
                      className="btn small"
                      onClick={() => {
                        onClose();
                        onOpenDeal(c, o.id);
                      }}
                    >
                      {c.name} · {o.title} · {o.status.replaceAll("_", " ")}
                    </button>
                  </p>
                )
              );
            })
          ) : (
            <p>
              No linked deals in your view. Select this stock from the
              customer's opportunity to start a retail sale.
            </p>
          )}
        </section>
        {manager && (
          <>
            <section>
              <h3>Costs and acquisition</h3>
              {acquisition && (
                <p>
                  {acquisition.description} ·{" "}
                  {String(acquisition.details.seller ?? "")} · offer{" "}
                  {fullMoney(Number(acquisition.details.approved_offer ?? 0))} ·
                  purchase {fullMoney(Number(acquisition.details.purchase))} ·
                  fees {fullMoney(Number(acquisition.details.fees))}
                </p>
              )}
              {seller && (
                <button
                  className="btn small"
                  onClick={() => {
                    onClose();
                    onOpenDeal(seller);
                  }}
                >
                  Open seller profile · {seller.name}
                </button>
              )}
              {entries
                .filter((e) =>
                  ["invoice", "opening", "service", "reversal"].includes(
                    e.kind,
                  ),
                )
                .map((e) => (
                  <div className="stock-line" key={e.id}>
                    <span>
                      {e.description}
                      {e.details.vendor && " · " + e.details.vendor}
                      {e.reference && " · " + e.reference}
                      {e.file_id &&
                        " · " +
                          (ws.deal_files?.find((f) => f.id === e.file_id)
                            ?.name ?? "Receipt on file")}
                    </span>
                    <strong>{fullMoney(e.amount)}</strong>
                    {live &&
                      e.kind !== "reversal" &&
                      !entries.some(
                        (r) => r.kind === "reversal" && r.source_id === e.id,
                      ) && (
                        <button
                          className="btn small"
                          onClick={() => openForm("reverse", e)}
                        >
                          Reverse
                        </button>
                      )}
                  </div>
                ))}
              {live && (
                <button className="btn" onClick={() => openForm("invoice")}>
                  Post vendor invoice
                </button>
              )}
              {live &&
                completedOrders.map((o) => {
                  const actual = serviceTotals(o).actual ?? 0;
                  return (
                    <p key={o.id}>
                      Completed RO #{o.order_number} · {fullMoney(actual)}{" "}
                      <button
                        className="btn small"
                        disabled={busy || actual <= 0}
                        onClick={() =>
                          void run(
                            {
                              type: "post_stock_cost",
                              request_id: crypto.randomUUID(),
                              inventory_id: v.id,
                              order_id: o.id,
                              file_id: null,
                              amount: actual,
                              description: o.concern.slice(0, 250),
                              vendor: o.vendor,
                              reference: "RO #" + o.order_number,
                            },
                            "Repair order posted to stock",
                          )
                        }
                      >
                        Post actual cost
                      </button>
                    </p>
                  );
                })}
            </section>
            <section>
              <h3>Disposition</h3>
              {soldException(ws, v) && (
                <p role="status">
                  Sold stock has no linked retail sale or wholesale disposition.
                  Review this unit against the original sale documents.
                </p>
              )}
              {retailSale && (
                <p>
                  Late vendor invoice? Record the cost and invoice reference in
                  this sold deal’s accounting notes.{" "}
                  <button
                    className="btn small"
                    onClick={() => setRecapOpen(true)}
                  >
                    Adjust sold-deal costs
                  </button>
                </p>
              )}
              {wholesale && (
                <p>
                  Wholesaled to {wholesale.reference} ·{" "}
                  {String(wholesale.details.sold_on)} · proceeds{" "}
                  {fullMoney(wholesale.amount)} · gross{" "}
                  {fullMoney(
                    wholesale.amount - Number(wholesale.details.basis),
                  )}{" "}
                  <button
                    className="btn small"
                    onClick={() => openForm("reverse", wholesale)}
                  >
                    Reverse wholesale
                  </button>
                </p>
              )}
              {v.status === "in_stock" &&
                !ws.trades?.some(
                  (t) => t.inventory_id === v.id && t.status !== "returned",
                ) && (
                  <button className="btn" onClick={() => openForm("wholesale")}>
                    Record wholesale disposition
                  </button>
                )}
            </section>
          </>
        )}
      </div>
      {recapOpen && retailSale && (
        <DealRecap
          ws={ws}
          saleId={retailSale.id}
          run={run}
          busy={busy}
          onClose={() => setRecapOpen(false)}
        />
      )}
      {form && (
        <Modal
          title={
            {
              invoice: "Post vendor invoice",
              wholesale: "Record wholesale disposition",
              reverse: "Reverse stock entry",
              price: "Review advertised price",
              titleDate: "Dealer title receipt",
            }[form]
          }
          onClose={() => setForm(null)}
        >
          <form className="workflow-editor" onSubmit={submit}>
            {form === "titleDate" && (
              <>
                <TitleReceiptDateField
                  value={titleReceipt.date}
                  onChange={(date) => setTitleReceipt({ ...titleReceipt, date })}
                />
                <p className="work-note">
                  {titleReceipt.original && !titleReceipt.date
                    ? "Saving clears the receipt date on this vehicle’s deal recap."
                    : "A recorded date marks the title as received and appears on the deal recap."}
                </p>
              </>
            )}
            {form === "invoice" && (
              <>
                <label>
                  Description
                  <input name="label" maxLength={250} required />
                </label>
                <label>
                  Vendor
                  <input name="vendor" maxLength={150} required />
                </label>
                <label>
                  Invoice number or unique reference
                  <input name="ref" maxLength={250} required />
                </label>
                <label>
                  Receipt from this vehicle’s Document Vault
                  <select name="file">
                    <option value="">No document selected</option>
                    {ws.deal_files
                      ?.filter((f) => f.inventory_id === v.id)
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                  </select>
                </label>
                {!demo && (
                  <>
                    <label>
                      Attach a receipt
                      <input
                        type="file"
                        accept="application/pdf,image/jpeg,image/png"
                        disabled={uploading}
                        onChange={(e) =>
                          void captureReceipt(e.target.files?.[0])
                        }
                      />
                    </label>
                    <label>
                      Photograph receipt
                      <input
                        type="file"
                        accept="image/jpeg,image/png"
                        capture="environment"
                        disabled={uploading}
                        onChange={(e) =>
                          void captureReceipt(e.target.files?.[0])
                        }
                      />
                    </label>
                    {receipt && (
                      <p role="status">
                        {receipt.name} ·{" "}
                        {receipt.pending
                          ? "Filing pending"
                          : "Filed and selected"}{" "}
                        {receipt.pending && (
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => void finishReceipt()}
                          >
                            Retry filing
                          </button>
                        )}
                      </p>
                    )}
                    {uploading && <p role="status">Filing receipt…</p>}
                  </>
                )}
              </>
            )}
            {form === "wholesale" && (
              <label>
                Purchasing dealer / auction
                <input name="ref" maxLength={250} required />
              </label>
            )}
            {(form === "invoice" || form === "wholesale") && (
              <label>
                {form === "invoice"
                  ? "Actual invoice amount"
                  : "Wholesale proceeds"}
                <input
                  name="amount"
                  type="number"
                  step=".01"
                  min={form === "invoice" ? 0.01 : 0}
                  max={1000000}
                  required
                />
              </label>
            )}
            {(form === "wholesale" || form === "price") && (
              <label>
                {form === "price" ? "Review again after" : "Disposition date"}
                <input
                  name="date"
                  type="date"
                  defaultValue={dayKey()}
                  min={form === "price" ? dayKey() : v.acquired_on}
                  max={form === "wholesale" ? dayKey() : undefined}
                  required
                />
              </label>
            )}
            {form !== "invoice" && form !== "titleDate" && (
              <label>
                Reason
                <input name="reason" maxLength={250} required />
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <button
              className="btn primary"
              disabled={busy || uploading || !!receipt?.pending || (form === "titleDate" && titleReceipt.date === titleReceipt.original)}
            >
              Save
            </button>
          </form>
        </Modal>
      )}
      {prepOpen && (
        <PrepEditor
          ws={ws}
          vehicle={v}
          saved={prep}
          busy={busy}
          run={run}
          close={() => setPrepOpen(false)}
        />
      )}
    </Modal>
  );
}
