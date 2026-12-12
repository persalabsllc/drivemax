"use client";
import { useRef, useState } from "react";
import {
  dayKey,
  fullMoney,
  opportunityCustomer,
  type Workspace,
  type Quote,
} from "../lib/model";
import type { FIProduct } from "../lib/operations";
import type { GapPacketSelection } from "../lib/gap-waiver";
import type { ManagementRun } from "./ServiceWorkspace";
import { Modal } from "./ui";
import { ProtectionQuoteProducts } from "./ProtectionQuoteProducts";
import {
  protectionQuoteCoverage,
  protectionQuoteProductSchema,
  type ProtectionQuote,
  type ProtectionQuoteItem,
} from "../lib/protection-quote";
import { ProtectionPDFPreview } from "./ProtectionPDFPreview";
import {
  protectionDefaults,
  protectionDraft,
  protectionExpiry,
  protectionInputSchema,
  protectionPlans,
  protectionProductInput,
  protectionTermLabel,
  type ProtectionContract,
  type ProtectionInput,
} from "../lib/protection";
import {
  isMechanicalPlan,
  protectionDescriptions,
} from "../lib/protection-programs";

type Props = {
  ws: Workspace;
  run: ManagementRun;
  busy: boolean;
  demo: boolean;
  quote?: Quote;
  products?: FIProduct[];
  gap?: GapPacketSelection;
  issuedContracts?: ProtectionContract[];
  onClose: () => void;
  onIssued: (ids: string[]) => void;
};
const strings = (d: object) =>
  Object.fromEntries(
    Object.entries(d).map(([k, v]) => [k, v == null ? "" : String(v)]),
  );
export function ProtectionIssue({
  ws,
  run,
  busy,
  demo,
  quote,
  products,
  gap,
  issuedContracts = [],
  onClose,
  onIssued,
}: Props) {
  const [linkedIds] = useState(() =>
    Array.from({ length: products?.length ?? 0 }, () => crypto.randomUUID()),
  );
  const pricing = ws.product_pricing?.[0];
  const [items, setItems] = useState<ProtectionQuoteItem[]>([]);
  const ids = quote ? linkedIds : items.map((p) => p.id);
  const documentCount = ids.length + issuedContracts.length + (gap ? 1 : 0);
  const [quotePreview, setQuotePreview] = useState<ProtectionQuote | null>(
    null,
  );
  const [batchId] = useState(() => crypto.randomUUID());
  const request = useRef({ payload: "", id: "" });
  const [values, setValues] = useState<Record<string, string>>(() => {
    const customer = ws.customers.find((c) => c.id === quote?.customer_id);
    const deal = ws.opportunities.find((o) => o.id === quote?.opportunity_id);
    const buyer =
      customer && deal ? opportunityCustomer(customer, deal) : customer;
    return {
      ...strings(protectionDefaults(buyer, quote)),
      issued_on: dayKey(),
    };
  });
  const [confirmed, setConfirmed] = useState(false),
    [reviewed, setReviewed] = useState(false),
    [error, setError] = useState(""),
    [preview, setPreview] = useState<ProtectionContract[] | null>(null),
    [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null),
    submitting = useRef(false);
  const linked = !!quote,
    blocked = busy || saving;
  const update = (key: string, value: string) => {
    setValues((v) => ({ ...v, [key]: value }));
    setReviewed(false);
    setError("");
  };
  function printQuote() {
    if (!items.length) return;
    const coverages = [];
    for (const item of items) {
      const parsed = protectionQuoteProductSchema.safeParse(
        protectionQuoteCoverage(item),
      );
      if (!parsed.success) {
        setError(
          `${protectionPlans[item.plan]}: ${parsed.error.issues
            .slice(0, 2)
            .map(
              (x) => `${x.path.join(" ").replaceAll("_", " ")}: ${x.message}`,
            )
            .join(" · ")}`,
        );
        return;
      }
      coverages.push(parsed.data);
    }
    setError("");
    setQuotePreview({
      prepared_on: dayKey(),
      holder_name: values.holder_name || "",
      vehicle: [values.year, values.make, values.model]
        .filter(Boolean)
        .join(" "),
      vin: values.vin || "",
      products: coverages,
    });
  }
  function inputs(): ProtectionInput[] | null {
    if (!ids.length) return null;
    const common = {
      ...values,
      opportunity_id: quote?.opportunity_id ?? null,
      quote_id: quote?.id ?? null,
      product_id: null,
      dealer_sold: confirmed,
      year: values.year?.trim() ? Number(values.year) : undefined,
      start_miles: values.start_miles?.trim()
        ? Number(values.start_miles)
        : undefined,
    };
    const coverages =
      products?.map((p) => {
        const coverage = protectionProductInput(p);
        return {
          ...coverage,
          claim_limit:
            coverage.claim_limit === undefined
              ? Number(values.claim_limit)
              : coverage.claim_limit,
        };
      }) ?? items.map(protectionQuoteCoverage);
    const result: ProtectionInput[] = [];
    for (const coverage of coverages) {
      const parsed = protectionInputSchema.safeParse({
        ...common,
        ...coverage,
      });
      if (!parsed.success) {
        setError(
          `${protectionPlans[coverage.plan]}: ${parsed.error.issues
            .slice(0, 2)
            .map(
              (x) => `${x.path.join(" ").replaceAll("_", " ")}: ${x.message}`,
            )
            .join(" · ")}`,
        );
        return null;
      }
      if (parsed.data.issued_on > dayKey()) {
        setError("Issue date cannot be in the future.");
        return null;
      }
      result.push(parsed.data);
    }
    return result;
  }
  function draft(items: ProtectionInput[]) {
    const pending = items.map((c, i) => ({
      ...protectionDraft(c),
      id: ids[i],
    }));
    if (!issuedContracts.length) return pending;
    const order = (quote?.values.products ?? []).map((p) => p.id);
    return [...issuedContracts, ...pending].sort(
      (a, b) =>
        order.indexOf(a.product_id ?? "") - order.indexOf(b.product_id ?? ""),
    );
  }
  const field = (
    key: string,
    label: string,
    type = "text",
    required = true,
    locked = false,
  ) => (
    <label key={key}>
      {label}
      <input
        type={type}
        value={values[key] ?? ""}
        required={required}
        readOnly={locked}
        maxLength={key === "vin" ? 17 : 250}
        min={
          type === "number"
            ? key === "year"
              ? 1900
              : ["price", "claim_limit"].includes(key)
                ? 0.01
                : ["term_months", "term_miles", "maintenance_visits"].includes(
                      key,
                    )
                  ? 1
                  : 0
            : undefined
        }
        max={
          type === "date"
            ? dayKey()
            : key === "term_months"
              ? 120
              : key === "maintenance_visits"
                ? 100
                : undefined
        }
        step={
          type === "number"
            ? ["price", "claim_limit"].includes(key)
              ? "0.01"
              : "1"
            : undefined
        }
        onChange={(e) =>
          update(
            key,
            key === "vin" ? e.target.value.toUpperCase() : e.target.value,
          )
        }
      />
    </label>
  );
  const expiry = (months: number) => {
    try {
      return /^\d{4}-\d{2}-\d{2}$/.test(values.issued_on) &&
        months > 0 &&
        months <= 120
        ? protectionExpiry(values.issued_on, months)
        : "Enter date and term";
    } catch {
      return "Enter date and term";
    }
  };
  const endMiles = (miles: number | null) =>
    miles === null
      ? "Unlimited mileage"
      : values.start_miles?.trim() && miles > 0
        ? `${(Number(values.start_miles) + miles).toLocaleString()} miles`
        : "Enter starting odometer and miles";
  return (
    <Modal
      wide
      title={
        linked
          ? "Contract selected products"
          : "Quote & issue protection products"
      }
      subtitle={
        linked
          ? "One customer and vehicle review. Coverage and prices come from the selected F&I menu."
          : "Drive Max Protection · North Carolina"
      }
      onClose={() => {
        if (!blocked) onClose();
      }}
    >
      <form
        ref={form}
        className="modal-form protection-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (submitting.current || blocked) return;
          setError("");
          const contracts = inputs();
          if (!contracts || !reviewed) return;
          submitting.current = true;
          setSaving(true);
          try {
            const [{ buildProtectionPacketPdf }, fonts] = await Promise.all([
              import("../lib/protection-pdf"),
              gap
                ? import("../lib/gap-waiver-pdf").then((m) => m.gapWaiverFonts())
                : undefined,
            ]);
            await buildProtectionPacketPdf(
              draft(contracts),
              undefined,
              true,
              fonts,
              gap,
            );
            const payload = {
              type: "issue_protection_batch" as const,
              id: batchId,
              contracts: contracts.map((contract, i) => ({
                id: ids[i],
                contract,
              })),
            };
            const serialized = JSON.stringify(payload);
            if (request.current.payload !== serialized)
              request.current = {
                payload: serialized,
                id: crypto.randomUUID(),
              };
            const result = await run(
              { ...payload, request_id: request.current.id },
              `${contracts.length === 1 ? "Contract" : `${contracts.length} contracts`} issued`,
            );
            if (result.ok) onIssued(ids);
            else setError(result.error ?? "Unable to issue contracts.");
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "Could not prepare the contracts.",
            );
          } finally {
            submitting.current = false;
            setSaving(false);
          }
        }}
      >
        {!linked && (
          <>
            <ProtectionQuoteProducts
              items={items}
              pricing={pricing}
              disabled={blocked}
              issuedOn={values.issued_on}
              startMiles={values.start_miles}
              onChange={(next) => {
                setItems(next);
                setReviewed(false);
                setError("");
              }}
            />
            <div className="ops-actions">
              <button
                className="btn"
                type="button"
                disabled={blocked || !items.length}
                onClick={printQuote}
              >
                Preview / print quote
              </button>
            </div>
          </>
        )}
        {products && (
          <fieldset disabled={blocked}>
            <legend>
              Selected products · {documentCount}{" "}
              {documentCount === 1 ? "document" : "documents"}
            </legend>
            <div className="protection-product-summary">
              {products.map((p) => {
                const c = protectionProductInput(p);
                return (
                  <article key={p.id}>
                    <div>
                      <strong>{protectionPlans[c.plan]}</strong>
                      <b>{fullMoney(p.price)}</b>
                    </div>
                    <p>{protectionDescriptions[c.plan]}</p>
                    <small>
                      {protectionTermLabel(c)} · {fullMoney(c.deductible)}{" "}
                      deductible
                      {c.maintenance_visits
                        ? ` · ${c.maintenance_visits} visits`
                        : ""}
                    </small>
                    {isMechanicalPlan(c.plan) && c.claim_limit != null && (
                      <small>
                        Aggregate repair benefit: {fullMoney(c.claim_limit)}
                      </small>
                    )}
                    <small className="protection-product-expiry">
                      Expires {expiry(c.term_months)}
                      {c.term_miles === null ? " · " : " or "}
                      {endMiles(c.term_miles)}
                    </small>
                  </article>
                );
              })}
              {issuedContracts.map((c) => (
                <article key={c.id}>
                  <div>
                    <strong>{protectionPlans[c.plan]}</strong>
                    <b>{fullMoney(c.price)}</b>
                  </div>
                  <small>
                    Issued contract {c.contract_number} · included in this
                    packet
                  </small>
                </article>
              ))}
              {gap && (
                <article>
                  <div>
                    <strong>Guaranteed Asset Protection (GAP)</strong>
                    <b>{fullMoney(gap.terms.price)}</b>
                  </div>
                  <small>
                    {gap.terms.months}-month loan term · separate waiver for
                    signature
                  </small>
                  <p>
                    {gap.terms.buyer.name} · VIN {gap.terms.vin}
                  </p>
                </article>
              )}
            </div>
            <p className="ops-help">
              To change coverage, price or term, return to the F&I menu and
              apply the updated selection.
            </p>
          </fieldset>
        )}
        <fieldset disabled={blocked}>
          <legend>
            {gap
              ? "Protection contract holder"
              : "Contract holder · shared by all products"}
          </legend>
          <label>
            CRM customer
            <select
              required
              disabled={linked}
              value={values.customer_id ?? ""}
              onChange={(e) => {
                const d = protectionDefaults(
                  ws.customers.find((c) => c.id === e.target.value),
                );
                setValues((v) => ({
                  ...v,
                  ...strings(
                    Object.fromEntries(
                      Object.entries(d).filter(
                        ([k]) =>
                          !["plan", "deductible", "claim_limit"].includes(k),
                      ),
                    ),
                  ),
                }));
                setConfirmed(false);
                setReviewed(false);
              }}
            >
              <option value="">Choose customer</option>
              {ws.customers
                .filter((c) => !c.merged_into)
                .map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name} · {c.phone || c.email}
                  </option>
                ))}
            </select>
          </label>
          <div className="ops-form-grid">
            {field("holder_name", "Contract holder")}
            {field("co_holder", "Co-holder (optional)", "text", false)}
            {field("address", "Street address")}
            {field("city", "City")}
            <label>
              State
              <input value="North Carolina" readOnly />
            </label>
            {field("zip", "ZIP code")}
            {field("phone", "Phone")}
            {field("email", "Email (optional)", "email", false)}
          </div>
        </fieldset>
        <fieldset disabled={blocked}>
          <legend>Vehicle and coverage start · enter once</legend>
          <div className="ops-form-grid">
            {field("vin", "VIN")}
            {field("year", "Year", "number")}
            {field("make", "Make")}
            {field("model", "Model")}
            {field("stock_number", "Stock # (optional)", "text", false)}
            {field("issued_on", "Issue / coverage start date", "date")}
            {field("start_miles", "Starting odometer (miles)", "number")}
            {products?.some(
              (p) =>
                isMechanicalPlan(p.protection_plan!) &&
                p.claim_limit === undefined,
            ) &&
              field(
                "claim_limit",
                "Mechanical contract aggregate repair benefit limit",
                "number",
              )}
          </div>
        </fieldset>
        <fieldset disabled={blocked}>
          <legend>
            {gap
              ? "Protection contract lienholder"
              : "Lienholder · shared by all products"}
          </legend>
          <div className="ops-form-grid">
            {field("lender", "Lender (optional)", "text", false)}
            {field(
              "lender_address",
              "Lender address (optional)",
              "text",
              false,
            )}
          </div>
        </fieldset>
        <label className="protection-check">
          <input
            type="checkbox"
            required
            disabled={blocked}
            checked={confirmed}
            onChange={(e) => {
              setConfirmed(e.target.checked);
              setReviewed(false);
            }}
          />
          This vehicle was sold by Drive Max to this North Carolina customer.
        </label>
        <label className="protection-check">
          <input
            type="checkbox"
            disabled={blocked}
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
          />
          I verified the customer, vehicle, selected products, prices and
          benefit limits. Issued terms cannot be edited.
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="ops-actions">
          <button
            className="btn"
            type="button"
            disabled={blocked || !ids.length}
            onClick={() => {
              if (!form.current?.reportValidity()) return;
              const c = inputs();
              if (c) setPreview(draft(c));
            }}
          >
            {gap
              ? `Preview ${documentCount} product documents`
              : `Preview ${documentCount > 1 ? "all contracts" : "contract"}`}
          </button>
          <button
            className="btn primary"
            disabled={blocked || !ids.length || !reviewed || !confirmed}
          >
            {saving
              ? "Preparing contracts…"
              : !ids.length
                ? "Issue & print"
                : `Issue ${ids.length} ${ids.length === 1 ? "contract" : "contracts"} & print${gap ? ` ${documentCount} documents` : ""}`}
          </button>
        </div>
      </form>
      {quotePreview && (
        <ProtectionPDFPreview
          protectionQuote={quotePreview}
          demo={demo}
          onClose={() => setQuotePreview(null)}
        />
      )}
      {preview && (
        <ProtectionPDFPreview
          contracts={preview}
          gap={gap}
          demo={demo}
          draft
          onClose={() => setPreview(null)}
        />
      )}
    </Modal>
  );
}
