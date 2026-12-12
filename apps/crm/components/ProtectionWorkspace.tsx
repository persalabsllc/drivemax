"use client";
import dynamic from "next/dynamic";
import { canDesk } from "../lib/permissions";
import { useMemo, useRef, useState } from "react";
import { ArrowLeft, Plus, ShieldCheck, FileText, Search } from "lucide-react";
import {
  dayKey,
  fullMoney,
  type Workspace,
  type Opportunity,
  type Customer,
  type Quote,
  type Command,
} from "../lib/model";
import {
  protectionLabel,
  protectionPlans,
  protectionRefund,
  selectedProtectionProducts,
  type ProtectionContract,
} from "../lib/protection";
import { Modal, Empty, SectionTitle } from "./ui";
import { gapProgram } from "../lib/gap";
import { selectedGapPacket, type GapPacketSelection } from "../lib/gap-waiver";
import type { FIProduct } from "../lib/operations";
import type { ManagementRun } from "./ServiceWorkspace";
import { ProtectionPDFPreview } from "./ProtectionPDFPreview";
import { ProtectionClaims } from "./ProtectionClaims";
import { ProtectionIssue } from "./ProtectionIssue";
import { GapBenefitWorksheet } from "./GapBenefitWorksheet";
import { protectionDescriptions } from "../lib/protection-programs";
import {
  protectionProductMatches,
  protectionTermLabel,
  protectionUsage,
} from "../lib/protection";

const DeskSigningDocuments = dynamic(() =>
  import("./DeskSigningDocuments").then((m) => m.DeskSigningDocuments),
);

type Context = {
  ws: Workspace;
  run: ManagementRun;
  busy: boolean;
  demo: boolean;
};
const stamp = (s: string) =>
  new Date(s).toLocaleString("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  });
const actions: Record<string, string> = {
  issue_protection: "Contract issued",
  issue_protection_batch: "Contract packet issued",
  cancel_protection: "Contract canceled",
  record_protection_claim: "Paid claim recorded",
  record_protection_refund: "Refund payment recorded",
};
function useRequestKey() {
  const ref = useRef({ payload: "", key: "" });
  return (value: unknown) => {
    const payload = JSON.stringify(value);
    if (payload !== ref.current.payload)
      ref.current = { payload, key: crypto.randomUUID() };
    return ref.current.key;
  };
}
export function ProtectionWorkspace(props: Context) {
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [selected, setSelected] = useState(""),
    [issuing, setIssuing] = useState(false),
    [showDealDocuments, setShowDealDocuments] = useState(false),
    [printingIds, setPrintingIds] = useState<string[]>([]);
  const { ws } = props;
  const printingContracts = useMemo(
    () =>
      printingIds.flatMap((id) => {
        const contract = ws.protection_contracts?.find((c) => c.id === id);
        return contract ? [contract] : [];
      }),
    [printingIds, ws.protection_contracts],
  );
  if (!canDesk(ws.member.role)) return null;
  const contracts = ws.protection_contracts ?? [],
    today = dayKey(),
    contract = contracts.find((c) => c.id === selected);
  const deal =
    showDealDocuments && contract
      ? ws.opportunities.find(
          (o) =>
            o.id === contract.opportunity_id &&
            o.org_id === contract.org_id &&
            o.customer_id === contract.customer_id,
        )
      : undefined;
  const buyer =
    deal &&
    ws.customers.find((c) => c.id === deal.customer_id && c.org_id === deal.org_id);
  const due = contracts.filter(
    (c) =>
      c.cancellation && !c.cancellation.paid_on && c.cancellation.refund > 0,
  );
  const rows = contracts
    .filter(
      (c) =>
        [c.contract_number, c.vin, c.holder_name, c.stock_number]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()) &&
        (filter === "all" ||
          (filter === "refund"
            ? due.includes(c)
            : protectionLabel(c, today).toLowerCase() === filter)),
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <section className="management-page protection-workspace">
      {contract ? (
        <ProtectionDetail
          {...props}
          contract={contract}
          onBack={() => setSelected("")}
          onOpenDealDocuments={
            contract.opportunity_id ? () => setShowDealDocuments(true) : undefined
          }
        />
      ) : (
        <>
          <SectionTitle
            title="Drive Max Protection"
            subtitle="Quote and issue protection products, find a contract, or calculate a cancellation."
            action={
              <button className="btn primary" onClick={() => setIssuing(true)}>
                <Plus size={16} />
                Quote / issue products
              </button>
            }
          />
          <div className="protection-stats">
            <button onClick={() => setFilter("all")}>
              <span>Contracts issued</span>
              <strong>{contracts.length}</strong>
            </button>
            <button onClick={() => setFilter("active")}>
              <span>Within date term</span>
              <strong>
                {
                  contracts.filter(
                    (c) => protectionLabel(c, today) === "Active",
                  ).length
                }
              </strong>
            </button>
            <button onClick={() => setFilter("refund")}>
              <span>Refunds to pay</span>
              <strong>
                {fullMoney(
                  due.reduce((sum, c) => sum + c.cancellation!.refund, 0),
                )}
              </strong>
            </button>
          </div>
          <GapBenefitWorksheet />
          <div className="protection-search">
            <label>
              <Search size={16} />
              <input
                aria-label="Find contract by VIN or contract number"
                placeholder="VIN, contract number, customer or stock #"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <select
              aria-label="Contract status"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">All contracts</option>
              <option value="active">Within date term</option>
              <option value="term ended">Term ended</option>
              <option value="canceled">Canceled</option>
              <option value="refund">Refund due</option>
            </select>
          </div>
          {!rows.length ? (
            <Empty
              title={
                contracts.length
                  ? "No matching contracts"
                  : "Your protection book starts here"
              }
              body={
                contracts.length
                  ? "Try a VIN or contract number, or change the status filter."
                  : "For products selected on a deal, open Product contracts in Prepare signing documents."
              }
            />
          ) : (
            <div className="protection-list">
              {rows.map((c) => (
                <button
                  className="protection-list-row"
                  key={c.id}
                  onClick={() => setSelected(c.id)}
                >
                  <span className="protection-symbol">
                    <ShieldCheck size={21} />
                  </span>
                  <span>
                    <strong>{c.holder_name}</strong>
                    <small>
                      {c.contract_number} · {c.vin}
                    </small>
                  </span>
                  <span>
                    <strong>{protectionPlans[c.plan]}</strong>
                    <small>{protectionTermLabel(c)}</small>
                  </span>
                  <span>
                    <strong>{fullMoney(c.price)}</strong>
                    <small>{protectionLabel(c, today)}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
          <ProtectionClaims {...props} onOpenContract={setSelected} />
        </>
      )}
      {issuing && (
        <ProtectionIssue
          {...props}
          onClose={() => setIssuing(false)}
          onIssued={(ids) => {
            setIssuing(false);
            setSelected(ids[0]);
            setPrintingIds(ids);
          }}
        />
      )}
      {printingIds.length > 0 &&
        printingContracts.length === printingIds.length && (
          <ProtectionPDFPreview
            contracts={printingContracts}
            demo={props.demo}
            onClose={() => setPrintingIds([])}
          />
        )}
      {showDealDocuments && (
        deal && buyer ? (
          <DeskSigningDocuments
            {...props}
            customer={buyer}
            opportunity={deal}
            onClose={() => setShowDealDocuments(false)}
          />
        ) : (
          <Modal title="Deal unavailable" onClose={() => setShowDealDocuments(false)}>
            <p>Refresh the CRM to load the deal linked to this contract.</p>
          </Modal>
        )
      )}
    </section>
  );
}

type ProductIssueSelection = {
  pending: FIProduct[];
  issued: ProtectionContract[];
  gap?: GapPacketSelection;
};

export function ProtectionFromQuote({
  quote,
  opportunity,
  customer,
  ...props
}: Context & {
  quote: Quote;
  opportunity: Opportunity;
  customer: Customer;
}) {
  const [issuing, setIssuing] = useState<ProductIssueSelection | null>(null);
  const [printing, setPrinting] = useState<
    "selected" | "contracts" | "gap" | null
  >(null);
  const [viewId, setViewId] = useState("");
  const elected = quote.values.products ?? [];
  const hasGap = elected.some((p) => p.gap_program === gapProgram);
  const sold = opportunity.status === "sold";
  const products = useMemo(() => selectedProtectionProducts(quote), [quote]);
  const contracts = useMemo(
    () =>
      products.flatMap((p) => {
        const contract = props.ws.protection_contracts?.find(
          (c) =>
            c.org_id === quote.org_id &&
            c.customer_id === quote.customer_id &&
            c.opportunity_id === quote.opportunity_id &&
            c.product_id === p.id,
        );
        return contract ? [contract] : [];
      }),
    [products, props.ws.protection_contracts, quote],
  );
  const { gap, gapError } = useMemo(() => {
    if (!hasGap) return {};
    try {
      return { gap: selectedGapPacket(opportunity, customer, quote) };
    } catch (e) {
      return {
        gapError:
          e instanceof Error
            ? e.message
            : "Review the GAP election before printing.",
      };
    }
  }, [hasGap, opportunity, customer, quote]);
  const selected = hasGap
    ? elected.filter((p) => p.gap_program === gapProgram || p.protection_plan)
    : products;
  if (
    !canDesk(props.ws.member.role) ||
    opportunity.status === "lost" ||
    !selected.length
  )
    return null;
  const pending = products.filter(
    (p) => !contracts.some((c) => c.product_id === p.id),
  );
  const changed = contracts.some(
    (c) =>
      !protectionProductMatches(
        products.find((p) => p.id === c.product_id)!,
        c,
      ) ||
      (!!quote.vehicle_details?.vin && c.vin !== quote.vehicle_details.vin) ||
      (!sold && c.status === "canceled"),
  );
  const unconfirmed = selected.some(
    (p) => p.protection_plan && !products.some((x) => x.id === p.id),
  );
  const serviceWarning =
    sold && unconfirmed
      ? "The closing record has no confirmed service contract selection. Check the signed originals in this deal’s file."
      : unconfirmed
        ? "Save the current figures and record the buyer’s choice in the F&I menu before preparing the packet."
        : changed
          ? "An issued contract differs from the selection or was canceled. Check its contract record before preparing the packet."
          : sold && pending.length
            ? "Some selected contracts were not issued before closing. Check the signed originals in this deal’s file."
            : "";
  const issueWarning = serviceWarning || gapError || "";
  const viewed = contracts.find((c) => c.id === viewId);
  const outside = elected.filter((p) => !p.protection_plan && !p.gap_program);
  // A refreshed workspace can arrive before the issue callback or immediately
  // afterwards. Wait for every issued contract before rendering the final packet.
  const showFinal =
    !pending.length &&
    ((printing === "selected" && !issueWarning) ||
      (printing === "contracts" && !serviceWarning && contracts.length > 0));
  const gapOnly = selected.length === 1 && hasGap;
  return (
    <div className="protection-from-quote">
      <div>
        <ShieldCheck size={18} />
        <strong>Selected product documents</strong>
      </div>
      <small>
        {selected.length} selected{" "}
        {selected.length === 1 ? "product" : "products"} ·{" "}
        {selected
          .map((p) =>
            p.gap_program === gapProgram
              ? "GAP waiver"
              : p.name || protectionPlans[p.protection_plan!],
          )
          .join(" + ")}
        {contracts.length > 0 &&
          ` · ${contracts.length} ${contracts.length === 1 ? "contract" : "contracts"} already issued`}
      </small>
      {issueWarning && (
        <p className="form-error" role="status">
          {issueWarning}
        </p>
      )}
      <button
        type="button"
        className="btn primary small"
        disabled={props.busy || !!issueWarning}
        onClick={() =>
          pending.length
            ? setIssuing({ pending, issued: contracts, gap })
            : setPrinting("selected")
        }
      >
        {gapOnly
          ? "Print GAP waiver"
          : `${pending.length ? "Prepare" : "Print"} ${selected.length} product ${selected.length === 1 ? "document" : "documents"}`}
      </button>
      {gap && !gapOnly && issueWarning && (
        <button
          type="button"
          className="btn small"
          onClick={() => setPrinting("gap")}
        >
          Print GAP waiver
        </button>
      )}
      {gapError && !serviceWarning && products.length > 0 && (
        <button
          type="button"
          className="btn small"
          disabled={props.busy}
          onClick={() =>
            pending.length
              ? setIssuing({ pending, issued: contracts })
              : setPrinting("contracts")
          }
        >
          {pending.length ? "Prepare" : "Print"} service{" "}
          {products.length === 1 ? "contract" : "contracts"} separately
        </button>
      )}
      {!!contracts.length && (
        <div className="protection-issued-links">
          {contracts.map((c) => (
            <button
              type="button"
              className="text-btn"
              key={c.id}
              onClick={() => setViewId(c.id)}
            >
              {protectionPlans[c.plan]} · {c.contract_number} ·{" "}
              {protectionLabel(c, dayKey())}
            </button>
          ))}
        </div>
      )}
      {outside.length > 0 && (
        <small>
          Use the provider’s contract for{" "}
          {outside.map((p) => p.name || p.kind.replaceAll("_", " ")).join(", ")}
          .
        </small>
      )}
      {issuing && !serviceWarning && (!issuing.gap || !gapError) && (
        <ProtectionIssue
          {...props}
          quote={quote}
          products={issuing.pending}
          issuedContracts={issuing.issued}
          gap={issuing.gap}
          onClose={() => setIssuing(null)}
          onIssued={() => {
            setIssuing(null);
            setPrinting(issuing.gap || !hasGap ? "selected" : "contracts");
          }}
        />
      )}
      {(printing === "selected" || printing === "contracts") &&
        !serviceWarning &&
        pending.length > 0 && (
          <p role="status">Loading the issued documents…</p>
        )}
      {(showFinal || (printing === "gap" && gap)) && (
        <ProtectionPDFPreview
          contracts={printing === "gap" ? undefined : contracts}
          gap={printing === "contracts" ? undefined : gap}
          demo={props.demo}
          onClose={() => setPrinting(null)}
        />
      )}
      {viewed && (
        <Modal
          wide
          title={viewed.contract_number}
          onClose={() => setViewId("")}
        >
          <ProtectionDetail {...props} contract={viewed} />
        </Modal>
      )}
    </div>
  );
}

function ProtectionDetail({
  contract: c,
  onBack,
  onOpenDealDocuments,
  ...props
}: Context & {
  contract: ProtectionContract;
  onBack?: () => void;
  onOpenDealDocuments?: () => void;
}) {
  const [action, setAction] = useState<"cancel" | "claim" | "refund" | null>(
      null,
    ),
    [pdf, setPdf] = useState<"contract" | "cancellation" | "packet" | null>(
      null,
    );
  const { ws, busy } = props,
    x = c.cancellation;
  const packet = useMemo(
    () =>
      c.batch_id
        ? (ws.protection_contracts ?? [])
            .filter(
              (x) =>
                x.batch_id === c.batch_id &&
                x.customer_id === c.customer_id &&
                x.vin === c.vin,
            )
            .sort((a, b) => a.contract_number.localeCompare(b.contract_number))
        : [c],
    [c, ws.protection_contracts],
  );
  const usage = protectionUsage(c, ws.protection_events ?? []).reduce(
    (n, u) => n + u.units,
    0,
  );
  const events = (ws.protection_events ?? [])
    .filter((e) => e.contract_id === c.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <div className="protection-detail">
      {onBack && (
        <button className="text-btn" onClick={onBack}>
          <ArrowLeft size={16} />
          All contracts
        </button>
      )}
      <SectionTitle
        title={`${protectionPlans[c.plan]} · ${c.contract_number}`}
        subtitle={`${c.holder_name} · ${c.year} ${c.make} ${c.model}`}
        action={
          <button
            className="btn primary"
            type="button"
            onClick={onOpenDealDocuments ?? (() => setPdf("contract"))}
          >
            <FileText size={16} />
            {onOpenDealDocuments ? "Open deal product contracts" : "Print contract"}
          </button>
        }
      />
      <div className="protection-expiry">
        <ShieldCheck size={23} />
        <div>
          <small>
            {protectionLabel(c, dayKey()).toUpperCase()} · VIN {c.vin}
          </small>
          <strong>
            Expires {c.expires_on}{" "}
            {c.expires_miles === null ? (
              <span>· Unlimited mileage</span>
            ) : (
              <>
                <span>or</span> {c.expires_miles.toLocaleString()} miles
              </>
            )}
          </strong>
          <small>
            {c.expires_miles === null
              ? "Time limit only."
              : "Whichever occurs first."}{" "}
            Verify eligibility before authorizing service.
          </small>
        </div>
      </div>
      <dl className="protection-facts">
        <div>
          <dt>Coverage starts</dt>
          <dd>
            {c.issued_on} · {c.start_miles.toLocaleString()} miles
          </dd>
        </div>
        <div>
          <dt>Purchased term</dt>
          <dd>{protectionTermLabel(c)}</dd>
        </div>
        <div>
          <dt>Contract price</dt>
          <dd>{fullMoney(c.price)}</dd>
        </div>
        <div>
          <dt>Deductible per visit</dt>
          <dd>{fullMoney(c.deductible)}</dd>
        </div>
        <div>
          <dt>Benefit limit</dt>
          <dd>
            {c.plan === "key_replacement"
              ? "3 keys total · 2 per rolling 12 months"
              : c.plan === "maintenance"
                ? `${c.maintenance_visits} visits · $125 per visit`
                : c.claim_limit === null
                  ? "No aggregate dollar limit"
                  : fullMoney(c.claim_limit)}
          </dd>
        </div>
        <div>
          <dt>Paid claims / benefit remaining</dt>
          <dd>
            {fullMoney(c.claims_paid)} /{" "}
            {c.plan === "key_replacement"
              ? `${3 - usage} keys remaining (rolling limit also applies)`
              : c.plan === "maintenance"
                ? `${(c.maintenance_visits ?? 0) - usage} visits remaining`
                : c.claim_limit === null
                  ? "No aggregate dollar limit"
                  : fullMoney(c.claim_limit - c.claims_paid)}
          </dd>
        </div>
        <div>
          <dt>Contact</dt>
          <dd>
            {c.phone} · {c.email || "No email"}
          </dd>
        </div>
        <div>
          <dt>Lienholder</dt>
          <dd>{c.lender || "None recorded"}</dd>
        </div>
      </dl>
      <p className="ops-help">{protectionDescriptions[c.plan]}</p>
      {x && (
        <section className="protection-cancellation">
          <h3>
            Canceled {x.canceled_on} · {x.mileage.toLocaleString()} miles
          </h3>
          <RefundBreakdown value={x} unlimited={c.term_miles === null} />
          <p>
            {x.reason} · Payee: {x.payee}
          </p>
          <strong>
            {x.paid_on
              ? `Refund recorded paid ${x.paid_on} · ${x.payment_reference}`
              : x.refund > 0
                ? "Refund due — payment not recorded"
                : "No refund due"}
          </strong>
        </section>
      )}
      <div className="ops-actions">
        {!onOpenDealDocuments && packet.length > 1 && (
          <button
            type="button"
            className="btn"
            onClick={() => setPdf("packet")}
          >
            <FileText size={16} />
            Print all {packet.length} contracts from this packet
          </button>
        )}
        {c.status !== "canceled" ? (
          <>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setAction("claim")}
            >
              Record paid claim
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setAction("cancel")}
            >
              Cancel contract
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setPdf("cancellation")}
            >
              Print cancellation
            </button>
            {x && !x.paid_on && x.refund > 0 && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => setAction("refund")}
              >
                Record refund paid
              </button>
            )}
          </>
        )}
      </div>
      <h3>Contract history</h3>
      <ol className="protection-history">
        {events.map((e) => (
          <li key={e.id}>
            <strong>{actions[e.action] ?? e.action}</strong>
            <small>
              {stamp(e.created_at)} ·{" "}
              {ws.staff.find(
                (s) => s.user_id === e.created_by || s.id === e.created_by,
              )?.name ?? "CRM manager"}
            </small>
            {!!e.command.reference && (
              <span>
                Reference: {String(e.command.reference)}
                {e.command.amount
                  ? ` · ${fullMoney(Number(e.command.amount))}`
                  : ""}
              </span>
            )}
            {!!e.command.service_on && (
              <span>
                Service: {String(e.command.service_on)} ·{" "}
                {Number(e.command.mileage).toLocaleString()} miles ·{" "}
                {String(e.command.units)}{" "}
                {c.plan === "key_replacement" ? "key(s)" : "visit"}
              </span>
            )}
            {!!e.command.description && (
              <span>{String(e.command.description)}</span>
            )}
          </li>
        ))}
      </ol>
      <ProtectionClaims {...props} contractId={c.id} />
      {action && (
        <ProtectionTransaction
          key={`${c.id}-${c.revision}-${action}`}
          {...props}
          contract={c}
          action={action}
          onClose={() => setAction(null)}
        />
      )}
      {pdf && (
        <ProtectionPDFPreview
          contract={pdf === "packet" ? undefined : c}
          contracts={pdf === "packet" ? packet : undefined}
          demo={props.demo}
          cancellation={pdf === "cancellation"}
          onClose={() => setPdf(null)}
        />
      )}
    </div>
  );
}
function RefundBreakdown({
  value: x,
  unlimited = false,
}: {
  unlimited?: boolean;
  value: ReturnType<typeof protectionRefund>;
}) {
  return (
    <dl className="protection-refund">
      <div>
        <dt>Time used</dt>
        <dd>{(x.time_used * 100).toFixed(2)}%</dd>
      </div>
      <div>
        <dt>Mileage used</dt>
        <dd>
          {unlimited
            ? "Unlimited · time only"
            : `${(x.mileage_used * 100).toFixed(2)}%`}
        </dd>
      </div>
      <div>
        <dt>Prorated amount</dt>
        <dd>{fullMoney(x.prorated)}</dd>
      </div>
      <div>
        <dt>Administration fee</dt>
        <dd>− {fullMoney(x.admin_fee)}</dd>
      </div>
      <div>
        <dt>Paid claims</dt>
        <dd>− {fullMoney(x.claims_paid)}</dd>
      </div>
      <div className="protection-refund-total">
        <dt>Customer / lender refund</dt>
        <dd>{fullMoney(x.refund)}</dd>
      </div>
    </dl>
  );
}
function ProtectionTransaction({
  contract: c,
  action,
  run,
  busy,
  onClose,
}: Context & {
  contract: ProtectionContract;
  action: "cancel" | "claim" | "refund";
  onClose: () => void;
}) {
  const [date, setDate] = useState(dayKey()),
    [miles, setMiles] = useState(""),
    [reason, setReason] = useState(""),
    [payee, setPayee] = useState(c.lender || c.holder_name),
    [amount, setAmount] = useState(""),
    [serviceOn, setServiceOn] = useState(dayKey()),
    [units, setUnits] = useState("1"),
    [reference, setReference] = useState(""),
    [paidFromFund, setPaidFromFund] = useState(false),
    [error, setError] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    keyFor = useRequestKey();
  let calculation: ReturnType<typeof protectionRefund> | null = null,
    calculationError = "";
  if (action === "cancel" && date && miles.trim())
    try {
      calculation = protectionRefund(c, date, Number(miles));
    } catch (e) {
      calculationError =
        e instanceof Error ? e.message : "Check date and mileage.";
    }
  return (
    <Modal
      title={
        action === "cancel"
          ? "Cancel protection contract"
          : action === "claim"
            ? "Record a paid claim / service"
            : "Record refund payment"
      }
      subtitle={c.contract_number}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        className="modal-form protection-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          let payload:
            | Omit<
                Extract<Command, { type: "cancel_protection" }>,
                "request_id"
              >
            | Omit<
                Extract<Command, { type: "record_protection_claim" }>,
                "request_id"
              >
            | Omit<
                Extract<Command, { type: "record_protection_refund" }>,
                "request_id"
              >;
          const base = { id: c.id, revision: c.revision };
          if (action === "cancel") {
            if (!calculation || !confirmed) return;
            payload = {
              ...base,
              type: "cancel_protection",
              canceled_on: date,
              mileage: Number(miles),
              reason,
              payee,
            };
          } else if (action === "claim")
            payload = {
              ...base,
              type: "record_protection_claim",
              paid_from_fund: paidFromFund,
              paid_on: date,
              amount: Number(amount),
              reference,
              description: reason,
              service_on: serviceOn,
              mileage: Number(miles),
              units: Number(units),
            };
          else
            payload = {
              ...base,
              type: "record_protection_refund",
              paid_from_fund: paidFromFund,
              paid_on: date,
              reference,
            };
          const result = await run(
            { ...payload, request_id: keyFor(payload) },
            action === "cancel"
              ? "Contract canceled; refund recorded as due"
              : "Payment recorded",
          );
          if (result.ok) onClose();
          else setError(result.error ?? "Unable to save.");
        }}
      >
        <label>
          {action === "cancel" ? "Cancellation effective date" : "Payment date"}
          <input
            type="date"
            required
            min={
              action === "refund" ? c.cancellation!.canceled_on : c.issued_on
            }
            max={dayKey()}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setConfirmed(false);
            }}
          />
        </label>
        {action === "cancel" ? (
          <>
            <label>
              Current odometer (miles)
              <input
                type="number"
                required
                min={c.start_miles}
                max={6000000}
                step="1"
                value={miles}
                onChange={(e) => {
                  setMiles(e.target.value);
                  setConfirmed(false);
                }}
              />
            </label>
            <label>
              Reason for cancellation
              <input
                required
                minLength={3}
                maxLength={250}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label>
              Refund payee
              <input
                required
                maxLength={250}
                value={payee}
                onChange={(e) => setPayee(e.target.value)}
              />
            </label>
            {calculation && (
              <RefundBreakdown
                value={calculation}
                unlimited={c.term_miles === null}
              />
            )}
            <p className="ops-help">
              {c.term_miles === null
                ? "Uses time consumed; mileage is unlimited."
                : "Uses the greater of time or mileage consumed."}{" "}
              Administration fee: $100, capped at 10% of the prorated amount
              under NC rules. Paid claims reduce the refund. Recording
              cancellation does not send payment.
            </p>
            <label className="protection-check">
              <input
                type="checkbox"
                checked={confirmed}
                required
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              The customer requested cancellation, and I verified the date,
              mileage and payee.
            </label>
          </>
        ) : (
          <>
            {action === "claim" ? (
              <>
                <label>
                  Service / replacement date
                  <input
                    type="date"
                    required
                    min={c.issued_on}
                    max={
                      date < c.expires_on
                        ? date
                        : new Date(
                            Date.parse(c.expires_on + "T12:00:00Z") - 86400000,
                          )
                            .toISOString()
                            .slice(0, 10)
                    }
                    value={serviceOn}
                    onChange={(e) => setServiceOn(e.target.value)}
                  />
                </label>
                <label>
                  Odometer at service
                  <input
                    type="number"
                    required
                    min={c.start_miles}
                    max={
                      c.expires_miles === null ? 6000000 : c.expires_miles - 1
                    }
                    step="1"
                    value={miles}
                    onChange={(e) => setMiles(e.target.value)}
                  />
                </label>
                {c.plan === "key_replacement" && (
                  <label>
                    Keys replaced
                    <select
                      value={units}
                      onChange={(e) => setUnits(e.target.value)}
                    >
                      <option value="1">1 key</option>
                      <option value="2">2 keys</option>
                    </select>
                    <small>
                      3 total; no more than 2 in any rolling 12 months.
                    </small>
                  </label>
                )}
                {c.plan === "maintenance" && (
                  <p className="ops-help">
                    One visit includes oil/filter change and tire rotation, up
                    to $125 combined. Recording a claim uses one included visit.
                  </p>
                )}
                <label>
                  Amount actually paid
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    max={
                      c.plan === "maintenance"
                        ? 125
                        : c.claim_limit === null
                          ? 1000000
                          : c.claim_limit - c.claims_paid
                    }
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </label>
                <label>
                  Repair / claim description
                  <textarea
                    required
                    minLength={3}
                    maxLength={2000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <p className="ops-help">
                  Record a completed payment. This amount reduces the remaining
                  repair benefit and any later cancellation refund.
                </p>
              </>
            ) : (
              <p>
                Record <strong>{fullMoney(c.cancellation!.refund)}</strong> paid
                to <strong>{c.cancellation!.payee}</strong>. This records a
                payment made outside the CRM.
              </p>
            )}
            <label className="protection-check">
              <input
                type="checkbox"
                checked={paidFromFund}
                onChange={(e) => setPaidFromFund(e.target.checked)}
              />
              Paid from the protection claims fund. Record this withdrawal in
              Accounting.
            </label>
            <label>
              Check, transaction or claim reference
              <input
                required
                maxLength={250}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
          </>
        )}
        {(error || calculationError) && (
          <p role="alert" className="form-error">
            {error || calculationError}
          </p>
        )}
        <button
          className="btn primary"
          disabled={
            busy || (action === "cancel" && (!calculation || !confirmed))
          }
        >
          {action === "cancel"
            ? "Confirm cancellation"
            : action === "claim"
              ? "Record paid claim"
              : "Record refund paid"}
        </button>
      </form>
    </Modal>
  );
}
