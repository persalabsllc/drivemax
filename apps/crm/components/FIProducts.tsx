"use client";
import { priceProduct, type ProductPricing } from "../lib/protection-pricing";
import { useState } from "react";
import { ArrowUp, ArrowDown, Plus, Trash2 } from "lucide-react";
import {
  type FIProduct,
  productKinds,
  productSchema,
  sum,
} from "../lib/operations";
import { fullMoney } from "../lib/model";
import type { FinanceValues } from "../lib/finance";
import {
  gapCost,
  gapEligible,
  gapMaximumPrice,
  gapName,
  gapProgram,
  hasDuplicateGap,
  newGapProduct,
  syncGapTerms,
} from "../lib/gap";
import {
  protectionDeductibles,
  protectionPlans,
  protectionIssuer,
} from "../lib/protection";
import { Modal } from "./ui";
import { ProtectionCostSummary } from "./ProtectionCostSummary";
import { ProtectionTermChoices } from "./ProtectionTermChoices";
import {
  isMechanicalPlan,
  protectionKind,
  protectionDescriptions,
  type ProtectionPlan,
} from "../lib/protection-programs";
function programValues(p: FIProduct, plan: ProtectionPlan): Partial<FIProduct> {
  return {
    kind: protectionKind(plan),
    protection_plan: plan,
    gap_program: undefined,
    ...(p.gap_program ? { cost: null, price: 0 } : {}),
    provider: protectionIssuer.name,
    name: `Drive Max Protection ${protectionPlans[plan]}`,
    contract_number: "",
    deductible:
      isMechanicalPlan(plan) &&
      protectionDeductibles.includes(p.deductible as 0)
        ? p.deductible
        : 0,
    term_months: plan === "appearance" ? 96 : p.term_months,
    unlimited_miles: plan === "appearance",
    mileage_limit: plan === "appearance" ? 0 : p.mileage_limit,
    maintenance_visits: undefined,
    claim_limit: undefined,
    description:
      protectionDescriptions[plan] + " See contract for terms and exclusions.",
  };
}
export function FIProducts({
  products,
  legacy,
  onSave,
  onClose,
  readOnly = false,
  temporary = false,
  menuCatalog = false,
  pricing,
  financing,
}: {
  financing: Pick<FinanceValues, "mode" | "financingSource" | "months">;
  products?: FIProduct[];
  pricing?: ProductPricing;
  legacy: number;
  onSave: (p: FIProduct[]) => void;
  onClose: () => void;
  readOnly?: boolean;
  temporary?: boolean;
  menuCatalog?: boolean;
}) {
  const [items, setItems] = useState<FIProduct[]>(
      () =>
        products?.map((p) =>
          readOnly
            ? p
            : priceProduct(syncGapTerms(p, financing.months), pricing),
        ) ??
        (legacy
          ? [
              {
                id: crypto.randomUUID(),
                kind: "service_contract",
                provider: "",
                contract_number: "",
                term_months: 0,
                mileage_limit: 0,
                deductible: 0,
                cost: null,
                price: legacy,
                notes:
                  "Carried forward from service contract amount; verify provider cost.",
              },
            ]
          : []),
    ),
    [error, setError] = useState(""),
    [movedId, setMovedId] = useState<string | null>(null);
  const update = (id: string, p: Partial<FIProduct>) =>
    setItems((current) =>
      current.map((x) =>
        x.id === id ? priceProduct({ ...x, ...p }, pricing) : x,
      ),
    );
  const offersGap =
    gapEligible(financing) &&
    Number.isInteger(financing.months) &&
    financing.months > 0 &&
    financing.months <= 120;
  function selectProduct(product: FIProduct, selected: string) {
    if (selected === gapProgram) {
      if (
        !offersGap ||
        pricing?.issued_costs?.[product.id] ||
        items.some((p) => p.id !== product.id && p.kind === "gap")
      )
        return;
      setItems((current) =>
        current.map((p) =>
          p.id === product.id ? newGapProduct(product.id, financing.months) : p,
        ),
      );
      return;
    }
    update(product.id, programValues(product, selected as ProtectionPlan));
  }
  const movedIndex = items.findIndex((p) => p.id === movedId);
  const productName = (p: FIProduct) => p.name?.trim() || productKinds[p.kind];
  function moveProduct(
    id: string,
    direction: -1 | 1,
    button: HTMLButtonElement,
  ) {
    if (readOnly) return;
    setItems((current) => {
      const from = current.findIndex((p) => p.id === id),
        to = from + direction;
      if (from < 0 || to < 0 || to >= current.length) return current;
      const next = [...current];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
    setMovedId(id);
    // Keep the same product's controls in view after moving its long form.
    requestAnimationFrame(() => {
      const header = button.closest<HTMLElement>(".ops-product-head");
      if (!header?.isConnected) return;
      const nextButton = button.disabled
        ? header.querySelector<HTMLButtonElement>(
            "[data-reorder]:not(:disabled)",
          )
        : button;
      nextButton?.focus({ preventScroll: true });
      header.scrollIntoView({ block: "nearest" });
    });
  }
  const money = (
    p: FIProduct,
    k: "price" | "cost" | "deductible",
    label: string,
  ) => (
    <label>
      {label}
      <input
        type="number"
        aria-label={label}
        aria-describedby={
          p.gap_program && k === "price" ? `retail-range-${p.id}` : undefined
        }
        min={p.gap_program && k === "price" ? gapCost : 0}
        max={p.gap_program && k === "price" ? gapMaximumPrice : 1000000}
        step="0.01"
        required={k !== "cost"}
        disabled={
          readOnly ||
          (k === "cost" &&
            (!!p.gap_program || (!!pricing?.active && !!p.protection_plan)))
        }
        value={p[k] ?? ""}
        placeholder={k === "cost" ? "Cost unknown" : ""}
        onChange={(e) =>
          update(p.id, {
            [k]:
              e.target.value === "" && k === "cost"
                ? null
                : Number(e.target.value),
          })
        }
      />
      {p.gap_program && k === "price" && (
        <small id={`retail-range-${p.id}`}>
          {fullMoney(gapCost)} to {fullMoney(gapMaximumPrice)}
        </small>
      )}
    </label>
  );
  return (
    <Modal
      title={menuCatalog ? "Menu products" : "F&I products"}
      subtitle={
        menuCatalog
          ? "Choose the products and customer prices for each menu option."
          : "Customer prices flow into the quote. Product costs remain internal."
      }
      wide
      onClose={onClose}
    >
      <form
        className="modal-form ops-products"
        onSubmit={(e) => {
          e.preventDefault();
          try {
            if (items.some((p) => !p.protection_plan && !p.gap_program))
              throw Error(
                "Choose an available product for each row or remove it before applying.",
              );
            if (items.some((p) => p.gap_program) && !offersGap)
              throw Error(
                "Review the financing and loan term before adding GAP.",
              );
            if (hasDuplicateGap(items))
              throw Error("Only one GAP waiver can be offered on this deal.");
            const parsed = items.map((p) => productSchema.parse(p));
            if (parsed.length > 30) throw Error("Up to 30 products per menu");
            if (sum(parsed.map((p) => p.price)) > 1000000)
              throw Error("Combined product prices exceed the quote limit");
            onSave(parsed);
            onClose();
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "Review product details and amounts before applying.",
            );
          }
        }}
      >
        {!readOnly && items.length > 1 && (
          <p
            className="ops-help ops-product-order-status"
            role="status"
            aria-live="polite"
          >
            {movedIndex >= 0
              ? `${productName(items[movedIndex])} moved to position ${movedIndex + 1} of ${items.length}.`
              : "Use the up and down arrows to change the product order."}
          </p>
        )}
        {items.map((p, index) => (
          <section className="ops-product" key={p.id}>
            <div className="ops-product-head">
              <label>
                Product
                <select
                  value={p.gap_program ?? p.protection_plan ?? ""}
                  required
                  disabled={readOnly}
                  onChange={(e) => selectProduct(p, e.target.value)}
                >
                  {!p.protection_plan && !p.gap_program && (
                    <option value="" disabled>
                      {readOnly ? productName(p) : "Choose Drive Max coverage"}
                    </option>
                  )}
                  {(offersGap || p.gap_program) && (
                    <option
                      value={gapProgram}
                      disabled={
                        !!pricing?.issued_costs?.[p.id] ||
                        items.some(
                          (other) => other.id !== p.id && other.kind === "gap",
                        )
                      }
                    >
                      {gapName}
                    </option>
                  )}
                  {Object.entries(protectionPlans).map(([id, name]) => (
                    <option key={id} value={id}>
                      Drive Max Protection · {name}
                    </option>
                  ))}
                </select>
              </label>
              {!readOnly && (
                <div className="ops-product-actions">
                  <span
                    className="ops-product-position"
                    aria-label={`Position ${index + 1} of ${items.length}`}
                  >
                    {index + 1} / {items.length}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    data-reorder="up"
                    aria-label={`Move ${productName(p)} up`}
                    title="Move product up"
                    disabled={index === 0}
                    onClick={(e) => moveProduct(p.id, -1, e.currentTarget)}
                  >
                    <ArrowUp size={17} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    data-reorder="down"
                    aria-label={`Move ${productName(p)} down`}
                    title="Move product down"
                    disabled={index === items.length - 1}
                    onClick={(e) => moveProduct(p.id, 1, e.currentTarget)}
                  >
                    <ArrowDown size={17} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove ${productKinds[p.kind]}`}
                    onClick={() =>
                      setItems((current) =>
                        current.filter((x) => x.id !== p.id),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )}
            </div>
            {!readOnly && !p.protection_plan && !p.gap_program && (
              <p className="ops-help">
                Previously saved: {productName(p)}. Choose an available product
                or remove this row before applying the updated quote.
              </p>
            )}
            {!readOnly &&
              p.protection_plan &&
              isMechanicalPlan(p.protection_plan) && (
                <ProtectionTermChoices
                  months={p.term_months}
                  miles={p.mileage_limit}
                  annualMiles={pricing?.active?.annual_miles}
                  onChange={(term_months, mileage_limit) =>
                    update(p.id, { term_months, mileage_limit })
                  }
                />
              )}
            <div className="ops-form-grid">
              <label>
                Product name (customer-facing)
                <input
                  disabled={readOnly || !!p.gap_program}
                  value={p.name ?? ""}
                  placeholder={productKinds[p.kind]}
                  maxLength={80}
                  onChange={(e) => update(p.id, { name: e.target.value })}
                />
              </label>
              <label>
                Provider
                <input disabled value={p.provider} maxLength={250} />
              </label>
              {!p.gap_program && (
                <label>
                  Contract number
                  <input
                    disabled
                    placeholder={
                      p.protection_plan ? "Assigned when issued" : ""
                    }
                    value={p.contract_number}
                    maxLength={250}
                  />
                </label>
              )}
              <label>
                Term (months)
                <input
                  type="number"
                  min={p.protection_plan ? 1 : 0}
                  max={p.protection_plan ? 120 : 240}
                  required={!!p.protection_plan}
                  disabled={
                    readOnly ||
                    !!p.gap_program ||
                    p.protection_plan === "appearance"
                  }
                  value={p.term_months || ""}
                  onChange={(e) =>
                    update(p.id, { term_months: Number(e.target.value) })
                  }
                />
              </label>
              {!p.gap_program && (
                <label>
                  {p.protection_plan
                    ? "Additional covered miles"
                    : "Coverage mileage limit"}
                  <input
                    type="number"
                    min={p.protection_plan && !p.unlimited_miles ? 1 : 0}
                    max="3000000"
                    required={!!p.protection_plan && !p.unlimited_miles}
                    disabled={readOnly || !!p.unlimited_miles}
                    placeholder={p.unlimited_miles ? "Unlimited mileage" : ""}
                    value={p.mileage_limit || ""}
                    onChange={(e) =>
                      update(p.id, { mileage_limit: Number(e.target.value) })
                    }
                  />
                </label>
              )}
              {p.protection_plan ? (
                <label>
                  Deductible
                  <select
                    disabled={readOnly || !isMechanicalPlan(p.protection_plan)}
                    value={p.deductible}
                    onChange={(e) =>
                      update(p.id, { deductible: Number(e.target.value) })
                    }
                  >
                    {(isMechanicalPlan(p.protection_plan)
                      ? protectionDeductibles
                      : [0]
                    ).map((d) => (
                      <option key={d} value={d}>
                        {fullMoney(d)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                !p.gap_program && money(p, "deductible", "Deductible")
              )}
              {p.protection_plan && !isMechanicalPlan(p.protection_plan) && (
                <label>
                  Coverage mileage
                  <select
                    disabled={readOnly || p.protection_plan === "appearance"}
                    value={p.unlimited_miles ? "unlimited" : "limited"}
                    onChange={(e) =>
                      update(p.id, {
                        unlimited_miles: e.target.value === "unlimited",
                        mileage_limit: 0,
                      })
                    }
                  >
                    <option value="limited">Additional mile allowance</option>
                    <option value="unlimited">Unlimited mileage</option>
                  </select>
                </label>
              )}
              {p.protection_plan === "maintenance" && (
                <label>
                  Included maintenance visits
                  <input
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    required
                    disabled={readOnly}
                    value={p.maintenance_visits ?? ""}
                    onChange={(e) =>
                      update(p.id, {
                        maintenance_visits: e.target.value
                          ? Number(e.target.value)
                          : undefined,
                      })
                    }
                  />
                  <small>
                    Up to $125 combined per visit for oil/filter change and tire
                    rotation.
                  </small>
                </label>
              )}
              {p.protection_plan && isMechanicalPlan(p.protection_plan) && (
                <label>
                  Aggregate repair benefit limit
                  <input
                    type="number"
                    min="0.01"
                    max="1000000"
                    step="0.01"
                    disabled={readOnly}
                    placeholder="Set at contracting if blank"
                    value={p.claim_limit ?? ""}
                    onChange={(e) =>
                      update(p.id, {
                        claim_limit: e.target.value
                          ? Number(e.target.value)
                          : undefined,
                      })
                    }
                  />
                </label>
              )}
              {p.protection_plan === "maintenance" &&
                p.mileage_limit > 0 &&
                !readOnly && (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() =>
                      update(p.id, {
                        maintenance_visits: Math.min(
                          100,
                          Math.max(
                            1,
                            Math.floor(
                              p.mileage_limit /
                                (pricing?.active?.maintenance_interval ?? 5000),
                            ),
                          ),
                        ),
                      })
                    }
                  >
                    Use one visit per{" "}
                    {(
                      pricing?.active?.maintenance_interval ?? 5000
                    ).toLocaleString()}{" "}
                    covered miles
                  </button>
                )}
              {!p.pricing_snapshot && money(p, "cost", "Product cost")}
              {money(p, "price", "Customer price")}
              {!p.pricing_snapshot && (
                <div className="ops-product-profit">
                  <small>Product gross</small>
                  <strong>
                    {p.cost === null
                      ? "Cost needed"
                      : fullMoney(p.price - p.cost)}
                  </strong>
                </div>
              )}
            </div>
            {p.pricing_snapshot && (
              <ProtectionCostSummary
                snapshot={p.pricing_snapshot}
                price={p.price}
              />
            )}
            <label>
              Coverage description (customer-facing)
              <textarea
                disabled={readOnly || !!p.protection_plan || !!p.gap_program}
                value={p.description ?? ""}
                maxLength={400}
                placeholder="Coverage is set by the selected Drive Max plan."
                onChange={(e) => update(p.id, { description: e.target.value })}
              />
            </label>
            <label>
              Internal notes · not printed
              <input
                disabled={readOnly}
                value={p.notes}
                maxLength={2000}
                onChange={(e) => update(p.id, { notes: e.target.value })}
              />
            </label>
          </section>
        ))}
        {!items.length && (
          <p className="ops-help">No protection products on this quote.</p>
        )}
        {!readOnly && (
          <button
            type="button"
            className="btn"
            onClick={() =>
              setItems([
                ...items,
                {
                  id: crypto.randomUUID(),
                  kind: "service_contract",
                  protection_plan: "deluxe",
                  provider: protectionIssuer.name,
                  name: `Drive Max Protection ${protectionPlans.deluxe}`,
                  description:
                    protectionDescriptions.deluxe +
                    " See contract for terms and exclusions.",
                  contract_number: "",
                  term_months: 0,
                  mileage_limit: 0,
                  deductible: 0,
                  cost: null,
                  price: 0,
                  notes: "",
                },
              ])
            }
          >
            <Plus size={15} />
            Add product
          </button>
        )}
        <div className="ops-totals">
          <span>
            Customer total{" "}
            <strong>{fullMoney(sum(items.map((p) => p.price)))}</strong>
          </span>
          <span>
            Product gross{" "}
            <strong>
              {items.some((p) => p.cost === null)
                ? "Cost needed"
                : fullMoney(sum(items.map((p) => p.price - p.cost!)))}
            </strong>
          </span>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!readOnly && (
          <button className="btn primary">
            {menuCatalog ? "Update menu products" : "Apply to quote"}
          </button>
        )}
        <p className="ops-help">
          {menuCatalog
            ? "These products stay in the menu until you apply an option to the deal."
            : temporary
              ? "Create a customer from Quick quote to retain these changes."
              : "Save the proposal in Desking to retain these changes."}{" "}
          Drive Max programs print the selected terms. Appearance is eight years
          with unlimited mileage; maintenance requires a visit count.
        </p>
      </form>
    </Modal>
  );
}
