"use client";
import { DeleteVehicle } from "./DeleteVehicle";
import { useState } from "react";
import dynamic from "next/dynamic";
import {
  Car,
  Search,
  Plus,
  ArrowUpRight,
  ExternalLink,
  RefreshCw,
  Printer,
} from "lucide-react";
import {
  controlRoomInventoryUrl,
  websiteListingEditorUrl,
  websiteInventoryLabel,
  websiteInventoryIssue,
  type WebsiteInventoryLink,
} from "../lib/website-inventory";
import { StockWorkspace } from "./StockWorkspace";
import { matchesRecapStock, recapDateErrors } from "../lib/recap-date-sources";
import type { Sale } from "../lib/operations";
import {
  soldException,
  stockEntries,
  approvedPriceReview,
} from "../lib/stock-workflow";
import {
  type Command,
  type Workspace,
  type Customer,
  dayKey,
  money,
} from "../lib/model";
import {
  type InventoryVehicle,
  inventorySchema,
  daysOnHand,
  vehicleName,
} from "../lib/vehicles";
import {
  VehicleIdentity,
  VinField,
  vehicleDraft,
  vehicleValues,
  applyDecoded,
  VehicleFacts,
} from "./VehicleFields";
import { Badge, Empty } from "./ui";
const InventoryPrintMaterials = dynamic(
  () => import("./InventoryPrintMaterials"),
);
function WebsiteInventoryCell({
  vehicle,
  link,
  reviewLabel,
}: {
  reviewLabel?: string;
  vehicle: InventoryVehicle;
  link?: WebsiteInventoryLink;
}) {
  const issue = websiteInventoryIssue(link);
  const label =
    !link && ["sold", "archived"].includes(vehicle.status)
      ? "Not listed"
      : websiteInventoryLabel(link);
  return (
    <td className="website-inventory-cell">
      <span className={`website-listing-state ${link?.state ?? "pending"}`}>
        {label}
      </span>
      {reviewLabel && <strong className="subtext">{reviewLabel}</strong>}
      {issue && <small className="website-sync-issue">{issue}</small>}
      {link?.website_id && (
        <a
          href={websiteListingEditorUrl(link.website_id)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Edit website listing for stock ${vehicle.stock_number}`}
        >
          <ExternalLink size={13} /> Edit listing
        </a>
      )}
      {link?.website_price != null && (
        <small className="subtext">
          {link.website_price > 0
            ? `${money(link.website_price)} online`
            : "Set online price before publishing"}
        </small>
      )}
    </td>
  );
}
export function InventoryView({
  inventory,
  ws,
  run,
  onOpenDeal,
  initialInventoryId,
  onSelectStock,
  demo = false,
  onEdit,
  onAdd,
  websiteInventory = [],
  websiteConnected = false,
  onRefresh,
  busy = false,
  canEdit = true,
  showCosts = true,
}: {
  inventory: InventoryVehicle[];
  ws?: Workspace;
  demo?: boolean;
  run?: (c: Command, msg?: string) => Promise<{ ok: boolean }>;
  onOpenDeal?: (c: Customer, o?: string) => void;
  initialInventoryId?: string | null;
  onSelectStock?: (id: string | null) => void;
  onEdit: (v: InventoryVehicle) => void;
  onAdd: () => void;
  websiteInventory?: WebsiteInventoryLink[];
  websiteConnected?: boolean;
  onRefresh?: () => void;
  busy?: boolean;
  canEdit?: boolean;
  showCosts?: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    initialInventoryId ?? null,
  );
  const selectStock = (id: string | null) => {
    setSelectedId(id);
    onSelectStock?.(id);
  };
  const current = inventory.find((v) => v.id === selectedId);
  const exceptions =
    canEdit && ws ? inventory.filter((v) => soldException(ws, v)) : [];
  const [filter, setFilter] = useState("in_stock"),
    [search, setSearch] = useState("");
  const today = dayKey();
  const websiteById = new Map(
    websiteInventory.map((link) => [link.inventory_id, link]),
  );
  const reviewLabel = (v: InventoryVehicle) => {
    const link = websiteById.get(v.id);
    if (
      !ws ||
      !link ||
      !["available", "pending"].includes(link.listing_status ?? "") ||
      link.website_price == null ||
      link.website_price === v.price
    )
      return;
    const review = approvedPriceReview(
      stockEntries(ws, v.id),
      v.price,
      link.website_price,
      today,
    );
    return review
      ? "Promo through " + review.details.expires
      : "Review advertised price";
  };
  const selected = inventory
    .filter(
      (v) =>
        (filter === "all" ||
          v.status === filter ||
          (filter === "price_review" &&
            reviewLabel(v) === "Review advertised price")) &&
        [vehicleName(v), v.vin, v.stock_number]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    .sort((a, b) => a.acquired_on.localeCompare(b.acquired_on));
  const stock = inventory.filter((v) => v.status === "in_stock");

  return (
    <>
      {current && ws && run && onOpenDeal && (
        <StockWorkspace
          demo={demo}
          ws={ws}
          run={run}
          vehicle={current}
          busy={busy}
          onEdit={onEdit}
          onOpenDeal={onOpenDeal}
          onClose={() => selectStock(null)}
        />
      )}
      {!!exceptions.length && (
        <section className="panel">
          <h3>Sold units missing a sale or disposition</h3>
          {exceptions.map((v) => (
            <button
              className="btn small"
              key={v.id}
              onClick={() => selectStock(v.id)}
            >
              Stock {v.stock_number}
            </button>
          ))}
        </section>
      )}
      <div className="inventory-summary">
        <div>
          <span>In stock</span>
          <strong>{stock.length}</strong>
        </div>
        {showCosts && (
          <div>
            <span>Total invested</span>
            <strong>
              {money(stock.reduce((s, v) => s + v.cost + v.recon, 0))}
            </strong>
          </div>
        )}
        <div>
          <span>Retail asking value</span>
          <strong>{money(stock.reduce((s, v) => s + v.price, 0))}</strong>
        </div>
      </div>
      {websiteConnected && canEdit && (
        <section
          className="website-inventory-note"
          aria-label="Website inventory connection"
        >
          <div>
            <strong>Add once. Finish your listing in Control Room.</strong>
            <p>
              New vehicles create website drafts with their details and starting
              price. Add photos, descriptions, and set your online price in
              Control Room before publishing. Later website pricing stays
              separate from CRM asking prices.
            </p>
          </div>
          <div className="website-inventory-actions">
            <a
              className="btn small"
              href={controlRoomInventoryUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={14} /> Control Room
            </a>
            {onRefresh && (
              <button
                type="button"
                className="btn small"
                onClick={onRefresh}
                disabled={busy}
              >
                <RefreshCw size={14} /> Refresh website status
              </button>
            )}
          </div>
        </section>
      )}
      <section className="panel">
        <div className="inventory-toolbar">
          <div className="segmented">
            {[
              "in_stock",
              "pending",
              "sold",
              "archived",
              ...(canEdit && websiteConnected ? ["price_review"] : []),
              "all",
            ].map((s) => (
              <button
                key={s}
                className={filter === s ? "chosen" : ""}
                onClick={() => setFilter(s)}
              >
                {s === "all" ? "All vehicles" : s.replace("_", " ")}
              </button>
            ))}
          </div>
          <label className="inventory-search">
            <Search size={16} />
            <input
              aria-label="Search inventory"
              placeholder="Stock #, VIN, or vehicle…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>
        {selected.length ? (
          <div className="table-scroll">
            <table className="inventory-table">
              <thead>
                <tr>
                  <th>Vehicle / stock</th>
                  <th>Miles</th>
                  <th>Days on hand</th>
                  {showCosts && <th>Cost</th>}
                  <th>Asking price</th>
                  <th>Status</th>
                  {websiteConnected && canEdit && <th>Website</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {selected.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <button
                        className="name-button"
                        onClick={() => (ws ? selectStock(v.id) : onEdit(v))}
                      >
                        {vehicleName(v)}
                      </button>
                      <small className="subtext">
                        #{v.stock_number} · {v.color || "Color not entered"}
                      </small>
                      <small className="subtext vin-text">{v.vin}</small>
                    </td>
                    <td>{v.mileage.toLocaleString()}</td>
                    <td>
                      <span
                        className={`age-badge ${(daysOnHand(v.acquired_on, today) ?? 0) >= 60 ? "aged" : ""}`}
                      >
                        {daysOnHand(v.acquired_on, today)} days
                      </span>
                    </td>
                    {showCosts && (
                      <td>
                        {money(v.cost)}
                        <small className="subtext">
                          {money(v.cost + v.recon)} invested
                        </small>
                      </td>
                    )}
                    <td>
                      <strong>{money(v.price)}</strong>
                    </td>
                    <td>
                      <Badge value={v.status} />
                    </td>
                    {websiteConnected && canEdit && (
                      <WebsiteInventoryCell
                        vehicle={v}
                        reviewLabel={reviewLabel(v)}
                        link={websiteById.get(v.id)}
                      />
                    )}
                    <td>
                      {canEdit && (
                        <button
                          className="icon-btn"
                          aria-label={`Edit stock ${v.stock_number}`}
                          onClick={() => onEdit(v)}
                        >
                          <ArrowUpRight size={18} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title={
              inventory.length
                ? "No vehicles in this view."
                : "Your inventory starts here."
            }
            body={
              inventory.length
                ? "Change the status filter or search."
                : "Add your vehicles once, then select them from any customer profile."
            }
            action={
              canEdit && (
                <button className="btn primary" onClick={onAdd}>
                  <Plus size={16} />
                  Add vehicle
                </button>
              )
            }
          />
        )}
        <div className="panel-foot">
          Inventory cost and investment figures stay internal. Days on hand are
          calculated from the acquisition date.
        </div>
      </section>
    </>
  );
}
export function InventoryForm({
  existing,
  sales = [],
  busy,
  error,
  demo,
  submit,
  onDelete,
  websiteConnected = false,
}: {
  websiteConnected?: boolean;
  onDelete?: (reason: string) => Promise<boolean>;
  existing: InventoryVehicle | null;
  sales?: readonly Sale[];
  busy: boolean;
  error: string;
  demo: boolean;
  submit: (p: Extract<Command, { type: "save_inventory" }>) => Promise<unknown>;
}) {
  const [printing, setPrinting] = useState(false);
  const [originalPurchaseDate] = useState(existing?.acquired_on);
  const [v, setV] = useState(() => ({
      ...vehicleDraft(existing),
      recon: String(existing?.recon ?? 0),
      acquired_on: existing?.acquired_on ?? dayKey(),
    })),
    [status, setStatus] = useState(existing?.status ?? "in_stock"),
    [localError, setLocalError] = useState("");
  const saleDate = existing
    ? sales.filter((sale) => sale.status === "sold" && matchesRecapStock(sale, existing))
        .map((sale) => sale.sold_on).sort()[0]
    : undefined;
  const today = dayKey();
  const unchangedLegacyDate = saleDate && originalPurchaseDate === v.acquired_on && v.acquired_on > saleDate;
  const purchaseLimit = saleDate && saleDate < today && !unchangedLegacyDate ? saleDate : today;
  return (
    <>
      <form
        className="modal-form inventory-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const parsed = inventorySchema.safeParse({
            ...vehicleValues(v),
            status,
          });
          if (!parsed.success) {
            setLocalError(parsed.error.issues[0].message);
            return;
          }
          if (parsed.data.acquired_on > today) {
            setLocalError("Acquisition date cannot be in the future.");
            return;
          }
          if (parsed.data.acquired_on > purchaseLimit) {
            setLocalError(recapDateErrors.purchase);
            return;
          }
          setLocalError("");
          await submit({
            type: "save_inventory",
            ...(existing ? { id: existing.id, expected_acquired_on: originalPurchaseDate } : {}),
            vehicle: parsed.data,
          });
        }}
      >
        {existing && (
          <div className="inventory-print-launch">
            <div>
              <strong>Vehicle print materials</strong>
              <p>Window sticker, Buyers Guide and title-only application.</p>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => setPrinting(true)}
            >
              <Printer size={16} /> Print materials
            </button>
          </div>
        )}
        <VinField
          label="Inventory VIN"
          vin={v.vin}
          onChange={(vin) => setV((p) => ({ ...p, vin }))}
          onDecoded={(d) => setV((p) => applyDecoded(p, d))}
          required
          demo={demo}
        />
        <VehicleIdentity
          value={v}
          onChange={setV}
          required
          prefix="Inventory"
        />
        <div className="form-grid">
          <label>
            Stock number
            <input
              value={v.stock_number}
              onChange={(e) => setV({ ...v, stock_number: e.target.value })}
              required
              maxLength={250}
            />
          </label>
          <label>
            Mileage
            <input
              type="number"
              min={0}
              max={3000000}
              step={1}
              value={v.mileage}
              onChange={(e) => setV({ ...v, mileage: e.target.value })}
              required
            />
          </label>
          <label>
            Exterior color
            <input
              value={v.color}
              onChange={(e) => setV({ ...v, color: e.target.value })}
              maxLength={250}
            />
          </label>
          <label>
            Inventory status
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
            >
              {(existing?.status === "sold"
                ? ["sold"]
                : ["in_stock", "pending", "archived"]
              ).map((s) => (
                <option key={s} value={s}>
                  {s.replace("_", " ")}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="form-section-title">
          <Car size={18} />
          <div>
            <h3>Acquisition & pricing</h3>
            <p>These figures fill the customer’s desking worksheet.</p>
          </div>
        </div>
        <div className="form-grid">
          {(
            [
              ["cost", "Vehicle cost"],
              ["recon", "Reconditioning cost"],
              ["price", "Asking price"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={0}
                max={1000000}
                step=".01"
                required
                readOnly={key === "recon" && !!existing}
                title={
                  key === "recon" && existing
                    ? "Post actual costs from the stock workspace."
                    : undefined
                }
                value={v[key]}
                onChange={(e) => setV({ ...v, [key]: e.target.value })}
              />
            </label>
          ))}
          <label>
            Vehicle purchase date
            <input
              type="date"
              value={v.acquired_on}
              max={purchaseLimit}
              required
              onChange={(e) => setV({ ...v, acquired_on: e.target.value })}
            />
          </label>
        </div>
        <VehicleFacts vehicle={vehicleValues(v)} today={dayKey()} compact />
        {(error || localError) && (
          <p className="form-error" role="alert">
            {localError || error}
          </p>
        )}
        {existing && onDelete && (
          <DeleteVehicle
            label="vehicle"
            busy={busy}
            blocked={
              ["sold", "pending"].includes(existing.status)
                ? "Resolve the active or sold deal before deleting this vehicle."
                : undefined
            }
            onDelete={onDelete}
          />
        )}
        <div className="modal-footer">
          <span>
            {websiteConnected
              ? "New vehicles also create a website draft for photos and pricing in Control Room."
              : "Each vehicle belongs to your dealership."}
          </span>
          <button className="btn primary" disabled={busy}>
            {busy ? "Saving…" : existing ? "Save vehicle" : "Add to inventory"}
          </button>
        </div>
      </form>
      {printing && existing && (
        <InventoryPrintMaterials
          vehicle={existing}
          demo={demo}
          onClose={() => setPrinting(false)}
        />
      )}
    </>
  );
}
