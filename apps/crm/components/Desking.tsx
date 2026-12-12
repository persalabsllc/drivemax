"use client";
import { createPortal } from "react-dom";
import { DeskPaymentOptions } from "./DeskPaymentOptions";
import { DeskCustomerPresentation } from "./DeskCustomerPresentation";
import {
  DeskProposalAgreement,
  SigningProposalButton,
} from "./DeskProposalAgreement";
import type { ProductPricing } from "../lib/protection-pricing";
import { useEffect, useId, useRef, useState } from "react";
import {
  Printer,
  ChevronDown,
  FileText,
  Monitor,
  Save,
  Mail,
  MessageSquare,
  UserPlus,
  LayoutGrid,
  FileCheck2,
  Landmark,
} from "lucide-react";
import {
  deskingDefaults,
  deskingDraft,
  selectedDeskingValues,
  setDeskFinancingSource,
} from "../lib/desking";
import {
  type Customer,
  type Opportunity,
  type Quote,
  type QuoteValues,
  type Command,
  type QuickQuoteInput,
  type PrintableQuote,
  defaultQuote,
  quickQuoteSchema,
  quoteSchema,
  quoteMath,
  dayKey,
  fullMoney,
  opportunityOpen,
} from "../lib/model";
import { useDeskDraft } from "./useDeskDraft";
import { proposalLabel, workingDeskProposal } from "../lib/desk-versions";
import {
  currentVehicleQuote,
  currentTrade,
  reviewedTax,
  taxBasis,
} from "../lib/deal-jacket";
import { highwayUseTax, isDriveMaxFinancing } from "../lib/finance";
import { type InventoryVehicle, vehicleName } from "../lib/vehicles";
import { VehicleFacts } from "./VehicleFields";
import { DeskingProfit } from "./DeskingProfit";
import { LenderFinance } from "./LenderFinance";
import { FIProducts } from "./FIProducts";
import { gapEligible } from "../lib/gap";
import { ProtectionFromQuote } from "./ProtectionWorkspace";
import type { Workspace } from "../lib/model";
import type { ManagementRun } from "./ServiceWorkspace";
import { productsTotal, type DealAccounting } from "../lib/operations";
import { FIMenu } from "./FIMenu";
import { FIMenuPrint } from "./FIMenuPrint";
import { PrintDocument } from "./PrintDocument";
import {
  clearFISelection,
  fiOptionValues,
  fiSelectionMatches,
  fiPresentationKey,
  withoutGapMenu,
} from "../lib/fi-menu";
type DeskingProps = {
  inventory: InventoryVehicle[];
  draftScope?: string;
  workingQuoteId?: string | null;
  persistDraft?: boolean;
  onReview?: () => void;
  onOpenPencil?: (q: Quote) => void;
  onPrepareSigning?: () => void;
  onMenuChange?: (open: boolean) => void;
  actionSlot?: HTMLElement | null;
  openMenuRequest?: number;
  onMenuHandled?: () => void;
  onAccept?: (q: Quote) => Promise<{ ok: boolean }>;
  onDraftReady?: React.MutableRefObject<(() => Promise<boolean>) | null>;
  pricing?: ProductPricing;
  busy: boolean;
  dealership?: string;
  canViewProfit?: boolean;
  accounting?: DealAccounting;
  protection?: { ws: Workspace; run: ManagementRun; demo: boolean };
} & (
  | {
      quick?: undefined;
      customer: Customer;
      opportunity: Opportunity;
      quotes: Quote[];
      onSave: (
        c: Extract<Command, { type: "save_quote" }>,
      ) => Promise<{ ok: boolean }>;
      onPrint: (q: Quote) => void;
      onShare?: (q: Quote, channel: "email" | "sms") => void;
      onEdit: () => void;
    }
  | {
      quick: {
        conversionId: string;
        onPrint: (q: QuickQuoteInput) => void;
        onCreate: (q: QuickQuoteInput, conversionId: string) => void;
      };
      customer?: never;
      opportunity?: never;
      quotes?: never;
      onSave?: never;
      onPrint?: never;
      onShare?: never;
      onEdit?: never;
    }
);
export function Desking({
  customer,
  opportunity,
  draftScope = "",
  workingQuoteId,
  persistDraft = false,
  onReview,
  onOpenPencil,
  onPrepareSigning,
  onMenuChange,
  actionSlot,
  onAccept,
  onDraftReady,
  openMenuRequest = 0,
  onMenuHandled,
  inventory,
  quotes = [],
  busy,
  onSave,
  onPrint,
  onShare,
  onEdit,
  quick,
  dealership = "Drive Max Used Cars",
  canViewProfit = false,
  accounting,
  protection,
  pricing,
}: DeskingProps) {
  const [view, setView] = useState<"pencil" | "history">("pencil");
  const [presentation, setPresentation] = useState<{
    quote: PrintableQuote;
    print: boolean;
  } | null>(null);
  const formId = useId();
  const summaryRef = useRef<HTMLElement>(null);
  const feesRef = useRef<HTMLDetailsElement>(null);
  const [productsOpen, setProductsOpen] = useState(false);
  const [lenderOpen, setLenderOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPrint, setMenuPrint] = useState<{
    quote: PrintableQuote;
    acceptance: boolean;
  } | null>(null);

  const [localError, setLocalError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const saved = quotes
      .filter((q) => q.opportunity_id === opportunity?.id)
      .sort(
        (a, b) =>
          b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
      ),
    readOnly = opportunity ? !opportunityOpen(opportunity) : false,
    latest = workingDeskProposal(opportunity, saved, workingQuoteId);
  const startingVehicle = readOnly
    ? (latest?.vehicle_details ?? opportunity?.vehicle_details)
    : (inventory.find((v) => v.id === opportunity?.inventory_id) ??
      opportunity?.vehicle_details);
  const recovery = useDeskDraft(
    readOnly ? "" : draftScope,
    quick ? "quick" : opportunity!.id,
    quick
      ? "quick"
      : JSON.stringify([
          opportunity!.inventory_id,
          opportunity!.vehicle_details?.vin,
          opportunity!.vehicle_interest,
          opportunity!.trade,
          latest?.id,
        ]),
    {
      draft: deskingDraft(
        quick
          ? { ...defaultQuote }
          : readOnly && latest
            ? latest.values
            : deskingDefaults(customer!, inventory, latest),
        !!latest,
      ),
      description: startingVehicle
        ? vehicleName(startingVehicle) || opportunity?.vehicle_interest || ""
        : opportunity?.vehicle_interest || "",
      quickInventory: "",
      ...(quick ? { quickConversionId: quick.conversionId } : {}),
    },
    !readOnly && persistDraft,
  );
  const { draft, description, quickInventory } = recovery.data;
  function setDraft(next: QuoteValues) {
    // Explicit financing changes can make GAP inapplicable on the deal and its offered menu.
    if (gapEligible(draft) && !gapEligible(next)) {
      const products = next.products ?? [];
      const menu = next.fiMenu;
      if (
        products.some((p) => p.gap_program) ||
        menu?.products.some((p) => p.gap_program)
      ) {
        if (!window.confirm(
          "Changing the financing will remove GAP from this quote and its F&I menu. Continue?",
        )) return;
        if (next.products) {
          const remaining = products.filter((p) => !p.gap_program);
          next = {
            ...next,
            products: remaining,
            serviceContract: productsTotal({ ...next, products: remaining }),
          };
        }
        if (menu)
          next = { ...next, fiMenu: { ...withoutGapMenu(menu), selected: null } };
      }
    }
    recovery.change({ draft: next });
  }
  const setDescription = (description: string) =>
    recovery.change({ description });
  if (onDraftReady) onDraftReady.current = recovery.clear;
  const vehicle = quick
    ? inventory.find((v) => v.id === quickInventory)
    : startingVehicle;
  const taxReady = reviewedTax(draft);
  useEffect(() => {
    if (!readOnly && !taxReady && feesRef.current) feesRef.current.open = true;
  }, [taxReady, readOnly, view, recovery.loading]);
  const taxMessage =
    "Review the saved tax estimate or confirm a current tax override before saving or presenting.";
  useEffect(() => {
    if (!openMenuRequest || recovery.loading) return;
    setView("pencil");
    if (!readOnly && !taxReady) {
      setLocalError(taxMessage);
      onMenuChange?.(false);
    } else if (readOnly && !latest?.values.fiMenu) {
      setLocalError("No saved F&I presentation for this deal.");
      onMenuChange?.(false);
    } else {
      setMenuOpen(true);
      onMenuChange?.(true);
    }
    onMenuHandled?.();
  }, [
    openMenuRequest,
    recovery.loading,
    readOnly,
    taxReady,
    taxMessage,
    latest,
    onMenuHandled,
    onMenuChange,
  ]);
  const terms = draft.financeOptions!,
    downs = draft.downPayments!,
    selectedRow = draft.selectedOption ?? 2,
    selectedCol = draft.selectedDown ?? 0;
  const values: QuoteValues =
    readOnly && latest
      ? latest.values
      : {
          ...selectedDeskingValues(draft),
          ...(isDriveMaxFinancing(draft)
            ? { vehicleModelYear: vehicle?.year ?? undefined }
            : {}),
          customerPresentation: 2,
          showAPR: true,
        };
  const totals = quoteMath(values);
  const installment = totals.installment;
  const paymentDisplay = installment?.errors.length
    ? "Review terms"
    : fullMoney(
        draft.mode === "cash" ? Math.max(0, totals.balance) : totals.payment,
      );
  const currentQuote: PrintableQuote =
    readOnly && latest
      ? latest
      : {
          vehicle: description,
          values: { ...values, tax: totals.tax },
          created_at: new Date().toISOString(),
          vehicle_details: vehicle ?? null,
          snapshot_version: 1,
          trade_snapshot: customer?.trade
            ? {
                ...customer.trade,
                allowance: values.tradeAllowance,
                acv: values.acv,
                payoff: values.payoff,
              }
            : null,
        };
  const figuresCurrent =
    latest &&
    fiPresentationKey(latest.values) === fiPresentationKey(currentQuote.values);
  const acceptanceCurrent = figuresCurrent && fiSelectionMatches(latest.values);
  const canIssueFromPencil =
    !!figuresCurrent &&
    (!latest.values.fiMenu || !!acceptanceCurrent) &&
    (readOnly ||
      !opportunity?.agreed_quote_id ||
      opportunity.agreed_quote_id === latest?.id);
  function quickAction(action: "onPrint" | "onCreate") {
    if (!quick || !form.current?.reportValidity()) return;
    if (!taxReady) {
      setLocalError(taxMessage);
      return;
    }
    if (
      quickInventory &&
      !inventory.some((v) => v.id === quickInventory && v.status === "in_stock")
    ) {
      setLocalError(
        "That vehicle is no longer in stock. Select another vehicle or use a manual price.",
      );
      return;
    }
    const result = quickQuoteSchema.safeParse({
      inventory_id: quickInventory || null,
      vehicle: description,
      values: { ...values, tax: totals.tax },
    });
    if (!result.success) {
      setLocalError(
        result.error.issues[0]?.message || "Check the quote figures.",
      );
      return;
    }
    setLocalError("");
    if (action === "onPrint") {
      quick.onPrint(result.data);
      return;
    }
    // A restored estimate must retry the same conversion after a lost response.
    const conversionId = recovery.data.quickConversionId ?? quick.conversionId;
    if (!recovery.edited || !recovery.data.quickConversionId)
      recovery.change({ quickConversionId: conversionId });
    quick.onCreate(result.data, conversionId);
  }
  function checkFigures() {
    if (!taxReady) {
      if (feesRef.current) feesRef.current.open = true;
      setLocalError(taxMessage);
      return false;
    }
    if (form.current && !form.current.reportValidity()) return false;
    const parsed = quoteSchema.safeParse(currentQuote.values);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setLocalError(
        issue
          ? [issue.path.join(" · "), issue.message].filter(Boolean).join(" — ")
          : "Review the deal figures.",
      );
      return false;
    }
    setLocalError("");
    return true;
  }

  function present(print: boolean) {
    if (readOnly && latest) {
      setPresentation({ quote: latest, print });
      return;
    }
    if (!checkFigures()) return;
    setPresentation({ quote: currentQuote, print });
  }

  function openMenu() {
    if (!readOnly && !checkFigures()) return;
    setMenuOpen(true);
    onMenuChange?.(true);
  }

  const field = (
    key: keyof QuoteValues,
    label: string,
    max = 1000000,
    min = 0,
    step = 0.01,
  ) => (
    <label key={key}>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        inputMode="decimal"
        value={String(draft[key] ?? 0)}
        required
        readOnly={readOnly}
        onChange={(e) =>
          setDraft({
            ...draft,
            [key]: Number(e.target.value),
            ...(key === "tax" ? { reviewedTaxBasis: undefined } : {}),
          })
        }
      />
    </label>
  );
  const presentationActions = (
    <div className="pencil-present-actions">
      <button
        type="button"
        className="btn small"
        disabled={busy || recovery.loading}
        onClick={() => present(false)}
      >
        <Monitor size={15} />
        Present
      </button>
      <button
        type="button"
        className="btn small"
        disabled={busy || recovery.loading}
        onClick={() => present(true)}
      >
        <Printer size={15} />
        Print
      </button>
    </div>
  );
  if (readOnly && !latest && view === "pencil") {
    return (
      <section className="profile-body desking">
        <h3>Closed deal figures</h3>
        <p>
          {opportunity?.status === "sold"
            ? "The sale closed without an electronic signing proposal. Refer to the signed documents for its final figures."
            : "This opportunity closed without a signing proposal."}
        </p>
        {saved.length > 0 && (
          <button
            type="button"
            className="btn"
            onClick={() => setView("history")}
          >
            Proposal history ({saved.length})
          </button>
        )}
        {opportunity?.status === "sold" && onPrepareSigning && (
          <button type="button" className="btn" onClick={onPrepareSigning}>
            Prepare signing documents
          </button>
        )}
      </section>
    );
  }
  return (
    <div className="profile-body desking desk-pencil">
      {presentation && (
        <DeskCustomerPresentation
          customer={customer ?? null}
          quote={presentation.quote}
          dealership={dealership}
          printOnOpen={presentation.print}
          onClose={() => setPresentation(null)}
        />
      )}
      {lenderOpen && canViewProfit && (
        <LenderFinance
          values={values}
          readOnly={readOnly}
          accounting={accounting}
          onClose={() => setLenderOpen(false)}
          onApply={(lenderFinance, apr, months) =>
            setDraft({
              ...draft,
              financeOptions: terms.map((option, index) =>
                index === selectedRow
                  ? { ...option, apr, months, lenderFinance }
                  : option,
              ),
            })
          }
        />
      )}
      {productsOpen && (
        <FIProducts
          financing={values}
          pricing={pricing}
          products={values.products}
          legacy={draft.serviceContract ?? 0}
          readOnly={readOnly}
          temporary={!!quick}
          onClose={() => setProductsOpen(false)}
          onSave={(products) =>
            setDraft(
              clearFISelection({
                ...draft,
                products,
                serviceContract: productsTotal({ ...draft, products }),
              }),
            )
          }
        />
      )}
      {menuOpen && customer && (
        <FIMenu
          pricing={pricing}
          quote={readOnly && latest ? latest : currentQuote}
          customer={customer}
          dealership={dealership}
          quotes={quotes}
          busy={busy}
          readOnly={readOnly}
          contracting={
            protection && latest && opportunity && customer && acceptanceCurrent ? (
              <ProtectionFromQuote
                key={latest.id}
                {...protection}
                opportunity={opportunity}
                customer={customer}
                busy={busy}
                quote={latest}
                current={canIssueFromPencil}
              />
            ) : undefined
          }
          onClose={() => {
            setMenuOpen(false);
            onMenuChange?.(false);
          }}
          onSave={async (menu, choice) => {
            if (!onSave || !opportunity || !taxReady) return { ok: false };
            const next =
              choice === null
                ? {
                    ...currentQuote.values,
                    fiMenu: { ...menu, selected: null },
                  }
                : fiOptionValues(currentQuote.values, menu, choice);
            const result = await onSave({
              type: "save_quote",
              expected_opportunity_updated_at: opportunity.updated_at,
              customer_id: customer.id,
              opportunity_id: opportunity.id,
              vehicle: description,
              values: next,
            });
            if (result.ok) {
              setDraft(next);
              void recovery.clear();
            }
            return result;
          }}
        />
      )}
      {menuPrint && (
        <PrintDocument
          landscape={!menuPrint.acceptance}
          onClose={() => setMenuPrint(null)}
        >
          <FIMenuPrint
            quote={menuPrint.quote}
            customer={customer ?? null}
            dealership={dealership}
            acceptance={menuPrint.acceptance}
          />
        </PrintDocument>
      )}
      {!quick && (
        <nav className="pencil-tabs" aria-label="Deal desk views">
          <button
            type="button"
            aria-pressed={view === "pencil"}
            onClick={() => setView("pencil")}
          >
            Pencil
          </button>
          <button
            type="button"
            aria-pressed={view === "history"}
            onClick={() => setView("history")}
          >
            Proposal history <span>{saved.length}</span>
          </button>
        </nav>
      )}
      {!readOnly && (
        <div className="pencil-draft-status">
          <span className="pencil-save-state" role="status">
            {recovery.loading ? "Loading working draft…" : recovery.status ||
              (latest ? proposalLabel(saved, latest.id) + " saved" : persistDraft ? "Working draft autosaves" : "Working draft · this tab")}
          </span>
          {recovery.retry && <button type="button" className="text-btn" onClick={recovery.retry}>Retry draft sync</button>}
          {recovery.resolve && <>
            <button type="button" className="text-btn" onClick={() => recovery.resolve?.(false)}>{recovery.remoteWasCleared ? "Use starting figures" : "Use other tab’s copy"}</button>
            <button type="button" className="text-btn" onClick={() => recovery.resolve?.(true)}>Keep my figures</button>
          </>}
          {recovery.recoverEarlier && <button type="button" className="text-btn" onClick={recovery.recoverEarlier}>Recover earlier working draft</button>}
        </div>
      )}
      {view === "history" ? (
        <section className="pencil-history" aria-label="Proposal history">
          <h3>Proposal history</h3>
          {!saved.length && (
            <p>Save a proposal from the pencil to start this deal’s history.</p>
          )}
          {opportunity?.agreed_quote_id &&
            saved[0]?.id !== opportunity.agreed_quote_id && (
              <p className="history-notice">
                A newer proposal exists. The agreed proposal still controls
                final paperwork and closing.
              </p>
            )}
          {saved.map((q, index) => (
            <div className="saved-quote" key={q.id}>
              <div>
                <strong>
                  Proposal {saved.length - index} · {q.vehicle}
                </strong>
                <span>
                  {new Date(q.created_at).toLocaleString("en-US", {
                    timeZone: "America/New_York",
                  })}{" "}
                  · {fullMoney(quoteMath(q.values).balance)} balance
                </span>
              </div>
              {onShare && (
                <div className="ops-actions">
                  <button
                    className="btn small"
                    onClick={() => onShare(q, "email")}
                  >
                    <Mail size={14} />
                    Email quote
                  </button>
                  <button
                    className="btn small"
                    onClick={() => onShare(q, "sms")}
                  >
                    <MessageSquare size={14} />
                    Text quote
                  </button>
                </div>
              )}
              {!readOnly &&
                opportunity &&
                onOpenPencil &&
                currentVehicleQuote(opportunity, q) &&
                currentTrade(opportunity, q) && (
                  <button
                    type="button"
                    className="btn small"
                    disabled={busy || recovery.loading}
                    onClick={async () => {
                      if (recovery.edited) {
                        if (
                          !window.confirm(
                            "Replace this private working draft with Proposal " +
                              (saved.length - index) +
                              "?",
                          )
                        )
                          return;
                        if (!(await recovery.clear())) return;
                      }
                      onOpenPencil(q);
                      setView("pencil");
                    }}
                  >
                    Open as pencil
                  </button>
                )}
              {!readOnly && opportunity && (
                <SigningProposalButton
                  opportunity={opportunity}
                  saved={saved}
                  proposal={q}
                  busy={busy}
                  onAccept={onAccept}
                />
              )}
              {!readOnly &&
                opportunity?.agreed_quote_id === q.id &&
                onReview && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={onReview}
                  >
                    Review for sale
                  </button>
                )}
              {(opportunity?.agreed_quote_id === q.id ||
                (readOnly &&
                  latest?.id === q.id &&
                  opportunity?.status === "sold")) &&
                onPrepareSigning && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={onPrepareSigning}
                  >
                    Prepare signing documents
                  </button>
                )}
              <button
                type="button"
                className="btn small"
                onClick={() => setPresentation({ quote: q, print: false })}
              >
                Present
              </button>
              <button className="btn small" onClick={() => onPrint?.(q)}>
                <Printer size={14} />
                Print quote
              </button>
              {q.values.fiMenu && (
                <div className="ops-actions">
                  <button
                    className="btn small"
                    onClick={() =>
                      setMenuPrint({ quote: q, acceptance: false })
                    }
                  >
                    Print F&I menu
                  </button>
                  {fiSelectionMatches(q.values) && (
                    <button
                      className="btn small"
                      onClick={() =>
                        setMenuPrint({ quote: q, acceptance: true })
                      }
                    >
                      Print saved acceptance
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </section>
      ) : (
        <>
          {quick && (
            <header className="pencil-quick-heading">
              <h2>Quick quote</h2>
            </header>
          )}
          {quick && (
            <div className="pencil-vehicle-inputs">
              <label>
                Inventory vehicle (optional)
                <select
                  aria-label="Quick quote inventory vehicle"
                  value={quickInventory}
                  onChange={(e) => {
                    const selected = inventory.find(
                      (v) => v.id === e.target.value,
                    );
                    recovery.change({
                      quickInventory: e.target.value,
                      description: selected ? vehicleName(selected) : "",
                      ...(selected
                        ? { draft: { ...draft, price: selected.price } }
                        : {}),
                    });
                    setLocalError("");
                  }}
                >
                  <option value="">Manual price · no vehicle selected</option>
                  {inventory
                    .filter(
                      (v) => v.status === "in_stock" || v.id === quickInventory,
                    )
                    .map((v) => (
                      <option
                        key={v.id}
                        value={v.id}
                        disabled={v.status !== "in_stock"}
                      >
                        {v.stock_number} · {vehicleName(v)} ·{" "}
                        {fullMoney(v.price)}
                        {v.status !== "in_stock" ? " · unavailable" : ""}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Vehicle description (optional)
                <input
                  aria-label="Vehicle description"
                  value={description}
                  readOnly={!!quickInventory}
                  maxLength={250}
                  placeholder="Price-only estimate"
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
            </div>
          )}
          {readOnly && (
            <p className="history-notice">
              Closed deal · Figures recorded at closing.
            </p>
          )}
          <button
            className="pencil-mobile-total"
            type="button"
            onClick={() => {
              summaryRef.current?.scrollIntoView({ block: "start" });
              summaryRef.current?.focus({ preventScroll: true });
            }}
          >
            <span>
              {draft.mode === "cash" ? "Cash due" : "Selected payment"}
            </span>
            <strong>
              {paymentDisplay}
              {draft.mode !== "cash" && !installment?.errors.length && "/mo"}
            </strong>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          <fieldset className="desk-work-fields" disabled={recovery.loading}>
            <div className="pencil-layout">
              <div className="pencil-stack">
                <form
                  id={formId}
                  className="pencil-stack"
                  ref={form}
                  aria-busy={recovery.loading}
                  onInvalid={(e) => {
                    const details = (e.target as HTMLElement).closest(
                      "details",
                    );
                    if (details) details.open = true;
                  }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (
                      quick ||
                      readOnly ||
                      !customer ||
                      !opportunity ||
                      !onSave ||
                      !checkFigures()
                    )
                      return;
                    const result = await onSave({
                      type: "save_quote",
                      expected_opportunity_updated_at: opportunity.updated_at,
                      customer_id: customer.id,
                      opportunity_id: opportunity.id,
                      vehicle: description,
                      values: currentQuote.values,
                    });
                    if (result.ok) void recovery.clear();
                  }}
                >
                  <section
                    className="pencil-card pencil-figures"
                    aria-label="Deal figures"
                  >
                    <header className="pencil-card-heading">
                      <h3>Deal figures</h3>
                      <div
                        className="pencil-modes"
                        role="group"
                        aria-label="Purchase type"
                      >
                        {(["finance", "cash"] as const).map((mode) => (
                          <button
                            type="button"
                            key={mode}
                            aria-pressed={draft.mode === mode}
                            disabled={readOnly}
                            onClick={() =>
                              setDraft(
                                mode === "cash" && isDriveMaxFinancing(draft)
                                  ? {
                                      ...setDeskFinancingSource(
                                        draft,
                                        "external",
                                      ),
                                      mode,
                                    }
                                  : { ...draft, mode },
                              )
                            }
                          >
                            {mode === "cash" ? "Cash" : "Finance"}
                          </button>
                        ))}
                      </div>
                    </header>
                    <div className="pencil-essentials">
                      {field("price", "Selling price")}
                      <label>
                        {draft.mode === "finance"
                          ? "Cash down"
                          : "Planned deposit"}
                        <input
                          type="number"
                          min={0}
                          max={1000000}
                          step=".01"
                          required
                          readOnly={readOnly}
                          value={values.downPayment}
                          onChange={(e) => {
                            const down = Number(e.target.value);
                            setDraft(
                              draft.mode === "cash"
                                ? { ...draft, downPayment: down }
                                : {
                                    ...draft,
                                    downPayments: downs.map((amount, i) =>
                                      i === selectedCol ? down : amount,
                                    ),
                                  },
                            );
                          }}
                        />
                      </label>
                      {field("tradeAllowance", "Trade allowance")}
                      {field("payoff", "Trade payoff")}
                      {isDriveMaxFinancing(draft) && (
                        <>
                          {field(
                            "rebateAmount",
                            "Buyer-assigned third-party rebate",
                          )}
                          {!!draft.rebateAmount && (
                            <label>
                              Rebate source
                              <input
                                required
                                readOnly={readOnly}
                                maxLength={250}
                                value={draft.rebateSource ?? ""}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    rebateSource: e.target.value,
                                  })
                                }
                              />
                            </label>
                          )}
                        </>
                      )}
                    </div>
                    <details
                      ref={feesRef}
                      className="pencil-disclosure"
                      open={!readOnly && !taxReady ? true : undefined}
                    >
                      <summary>
                        <span>Fees, tax &amp; trade</span>
                        <strong>
                          {!readOnly && !taxReady
                            ? "Review tax"
                            : fullMoney(
                                values.docFee +
                                  values.titleFee +
                                  (values.otherTaxes ?? 0) +
                                  totals.tax,
                              )}
                        </strong>
                      </summary>
                      <div className="pencil-disclosed">
                        <div className="form-grid">
                          {field("docFee", "Document fee")}
                          {field("titleFee", "Title / registration fees")}
                          {field("addOns", "Accessories / taxable add-ons")}
                          {field("otherTaxes", "Other verified taxes")}
                        </div>
                        <div className="tax-summary">
                          <div>
                            <span>NC highway-use tax · 3%</span>
                            <strong>{fullMoney(totals.tax)}</strong>
                          </div>
                          {draft.taxMode === "manual" && !readOnly && (
                            <div className="desk-tax-review">
                              <span>
                                Current automatic estimate{" "}
                                <strong>
                                  {fullMoney(highwayUseTax(values))}
                                </strong>
                              </span>
                              <button
                                className="btn small"
                                type="button"
                                onClick={() => {
                                  setDraft({
                                    ...draft,
                                    taxMode: "auto",
                                    tax: highwayUseTax(values),
                                    taxReason: "",
                                    reviewedTaxBasis: undefined,
                                  });
                                  setLocalError("");
                                }}
                              >
                                Use recalculated tax
                              </button>
                            </div>
                          )}
                          <small>
                            {fullMoney(totals.taxBase)} taxable base after trade
                            allowance. Payoff does not reduce tax.
                          </small>
                        </div>
                        <label className="checkbox-label">
                          <input
                            type="checkbox"
                            checked={draft.taxMode === "manual"}
                            disabled={readOnly}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                taxMode: e.target.checked ? "manual" : "auto",
                                tax: totals.tax,
                                reviewedTaxBasis: undefined,
                              })
                            }
                          />
                          Override highway-use tax
                        </label>
                        {draft.taxMode === "manual" && (
                          <div className="form-grid">
                            {field("tax", "Verified highway-use tax")}
                            {!readOnly && (
                              <button
                                className="btn small"
                                type="button"
                                disabled={
                                  !draft.taxReason?.trim() ||
                                  draft.taxReason ===
                                    "Previously saved estimate"
                                }
                                onClick={() => {
                                  setDraft({
                                    ...draft,
                                    reviewedTaxBasis: taxBasis(draft),
                                  });
                                  setLocalError("");
                                }}
                              >
                                {taxReady
                                  ? "Override verified"
                                  : "Confirm override for these figures"}
                              </button>
                            )}
                            <label>
                              Override reason
                              <input
                                required
                                value={
                                  draft.taxReason ===
                                  "Previously saved estimate"
                                    ? ""
                                    : (draft.taxReason ?? "")
                                }
                                maxLength={500}
                                readOnly={readOnly}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    taxReason: e.target.value,
                                    reviewedTaxBasis: undefined,
                                  })
                                }
                              />
                            </label>
                          </div>
                        )}
                        <p className="fine-print">
                          Automatic calculation is for a standard NC retail
                          vehicle sale. Separately stated service contracts are
                          excluded from highway-use tax; enter any applicable
                          other taxes separately.
                        </p>
                      </div>
                    </details>
                  </section>
                  {draft.mode === "finance" && (
                    <DeskPaymentOptions
                      draft={draft}
                      vehicleModelYear={vehicle?.year ?? undefined}
                      total={totals.total}
                      readOnly={readOnly}
                      onChange={setDraft}
                    />
                  )}
                </form>
                <section
                  className="pencil-card pencil-advanced"
                  aria-label="More deal details"
                >
                  <details className="pencil-disclosure">
                    <summary>
                      <span>F&amp;I products &amp; customer quote</span>
                      <strong>{fullMoney(productsTotal(values))}</strong>
                    </summary>
                    <div className="pencil-disclosed">
                      <div className="ops-product-summary">
                        <small>F&I products</small>
                        <strong>{fullMoney(productsTotal(draft))}</strong>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setProductsOpen(true)}
                        >
                          {readOnly ? "View products" : "Edit product details"}
                        </button>
                        {!quick && (!readOnly || draft.fiMenu) && (
                          <button
                            type="button"
                            className="btn small"
                            disabled={busy}
                            onClick={openMenu}
                          >
                            <LayoutGrid size={14} />
                            {readOnly
                              ? "View F&I menu"
                              : draft.fiMenu
                                ? "Open F&I menu"
                                : "Build F&I menu"}
                          </button>
                        )}
                      </div>

                      {!quick && draft.fiMenu && (
                        <div className="fi-desking-selection">
                          <strong>
                            {draft.fiMenu.selected === "declined"
                              ? "All optional products declined"
                              : draft.fiMenu.selected !== null
                                ? `${draft.fiMenu.packages[draft.fiMenu.selected].name} selected`
                                : "F&I menu saved · selection pending"}
                          </strong>
                          {acceptanceCurrent && latest ? (
                            <button
                              className="btn small"
                              type="button"
                              onClick={() =>
                                setMenuPrint({
                                  quote: latest,
                                  acceptance: true,
                                })
                              }
                            >
                              <FileCheck2 size={14} />
                              Print final acceptance
                            </button>
                          ) : (
                            draft.fiMenu.selected !== null && (
                              <small>
                                Save the current deal figures before printing
                                final acceptance.
                              </small>
                            )
                          )}
                        </div>
                      )}

                      {!menuOpen && protection && latest && opportunity && customer && (
                        <ProtectionFromQuote
                          key={latest.id}
                          {...protection}
                          opportunity={opportunity}
                          customer={customer}
                          busy={busy}
                          quote={latest}
                          current={canIssueFromPencil}
                        />
                      )}

                      <fieldset
                        className="quote-presentation"
                        disabled={readOnly}
                      >
                        <legend>Customer quote display</legend>
                        {readOnly ? (
                          <p>Saved proposal display settings.</p>
                        ) : (
                          <p>
                            Financed payment estimates include the term and APR.
                            Optional coverage is included as a separate dollar
                            amount.
                          </p>
                        )}
                        <label>
                          <input
                            type="checkbox"
                            checked={draft.showProtectionProducts !== false}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                showProtectionProducts: e.target.checked,
                              })
                            }
                          />{" "}
                          Show individual protection product details
                        </label>
                        <p>
                          Totals and payments include all selected products.
                          Final sales paperwork keeps its product details.
                        </p>
                      </fieldset>
                    </div>
                  </details>
                  <details className="pencil-disclosure">
                    <summary>
                      <span>Vehicle &amp; trade details</span>
                    </summary>
                    <div className="pencil-disclosed">
                      <strong>{description || "No vehicle selected"}</strong>
                      {vehicle && (
                        <>
                          <span>
                            {vehicle.vin || "Manual vehicle"} ·{" "}
                            {vehicle.stock_number || "Stock not linked"}
                          </span>
                          <VehicleFacts
                            vehicle={vehicle}
                            today={
                              readOnly
                                ? (opportunity!.sold_on ??
                                  dayKey(opportunity!.closed_at!))
                                : dayKey()
                            }
                            compact
                          />
                        </>
                      )}
                      <span>
                        {customer?.trade?.description ||
                          customer?.trade_vehicle ||
                          "No trade vehicle recorded"}
                        {customer?.trade &&
                          ` · ${customer.trade.vin} · ${customer.trade.mileage.toLocaleString()} miles`}
                      </span>
                      <div className="ops-actions">
                        {!quick && !readOnly && (
                          <button
                            type="button"
                            className="btn small"
                            onClick={onEdit}
                          >
                            Change vehicle / trade
                          </button>
                        )}
                        {!readOnly && vehicle?.price != null && (
                          <button
                            type="button"
                            className="btn small"
                            onClick={() =>
                              setDraft({ ...draft, price: vehicle.price! })
                            }
                          >
                            Use inventory price
                          </button>
                        )}
                      </div>
                    </div>
                  </details>
                  {canViewProfit && (
                    <details className="pencil-disclosure">
                      <summary>
                        <span>Lender, costs &amp; profit</span>
                        <small>Internal</small>
                      </summary>
                      <div className="pencil-disclosed">
                        {draft.mode === "finance" &&
                          !isDriveMaxFinancing(draft) && (
                            <button
                              type="button"
                              className="btn small"
                              onClick={() => setLenderOpen(true)}
                            >
                              <Landmark size={14} />
                              Lender details
                            </button>
                          )}
                        <div className="form-grid">
                          {field("acv", "ACV · internal")}
                          {field("recon", "Trade recon · internal")}
                        </div>
                        <DeskingProfit
                          key={
                            quickInventory ||
                            opportunity?.inventory_id ||
                            "manual"
                          }
                          values={values}
                          vehicle={vehicle}
                          accounting={readOnly ? accounting : undefined}
                          trade={
                            readOnly
                              ? (latest?.trade_snapshot ??
                                opportunity?.trade ??
                                null)
                              : undefined
                          }
                        />
                      </div>
                    </details>
                  )}
                </section>
              </div>
              <aside
                className="pencil-result"
                ref={summaryRef}
                tabIndex={-1}
                aria-label="Pencil summary"
              >
                <header className="pencil-result-head">
                  <h3>
                    {draft.mode === "cash" ? "Cash due" : "Selected payment"}
                  </h3>
                  <strong>
                    {paymentDisplay}
                    {draft.mode !== "cash" && !installment?.errors.length && (
                      <small>/mo</small>
                    )}
                  </strong>
                  <p>
                    {draft.mode === "cash"
                      ? "Cash purchase"
                      : installment
                        ? `Drive Max financing · ${values.months} months at ${values.apr}% contract rate`
                        : `${values.months} months · ${values.apr}% APR · ${values.daysToFirstPayment ?? 30} days to first payment`}
                  </p>
                </header>
                <div className="pencil-result-body">
                  <dl className="pencil-metrics">
                    {isDriveMaxFinancing(values) && !!values.rebateAmount && (
                      <div>
                        <dt>Buyer-assigned rebate · {values.rebateSource}</dt>
                        <dd>{fullMoney(-values.rebateAmount)}</dd>
                      </div>
                    )}
                    {installment?.schedule && !installment.errors.length && (
                      <>
                        <div>
                          <dt>Disclosed APR</dt>
                          <dd>{installment.schedule.apr}%</dd>
                        </div>
                        <div>
                          <dt>First payment due</dt>
                          <dd>{installment.schedule.firstDueDate}</dd>
                        </div>
                        <div>
                          <dt>
                            Final payment · {installment.schedule.finalDueDate}
                          </dt>
                          <dd>
                            {fullMoney(installment.schedule.finalPayment)}
                          </dd>
                        </div>
                        <div>
                          <dt>Finance charge</dt>
                          <dd>
                            {fullMoney(installment.schedule.financeCharge)}
                          </dd>
                        </div>
                      </>
                    )}
                    <div>
                      <dt>Out-the-door after trade/payoff</dt>
                      <dd>{fullMoney(totals.total)}</dd>
                    </div>
                    <div>
                      <dt>
                        {draft.mode === "cash"
                          ? "Planned deposit"
                          : "Cash down"}
                      </dt>
                      <dd>{fullMoney(values.downPayment)}</dd>
                    </div>
                    <div>
                      <dt>
                        {draft.mode === "cash"
                          ? "Balance due"
                          : "Balance to finance"}
                      </dt>
                      <dd>{fullMoney(Math.max(0, totals.balance))}</dd>
                    </div>
                    {totals.balance < 0 && (
                      <div>
                        <dt>Credit to customer</dt>
                        <dd>{fullMoney(-totals.balance)}</dd>
                      </div>
                    )}
                    {(values.tradeAllowance !== 0 || values.payoff !== 0) && (
                      <div>
                        <dt>Net trade equity</dt>
                        <dd>
                          {fullMoney(values.tradeAllowance - values.payoff)}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>Optional products</dt>
                      <dd>{fullMoney(productsTotal(values))}</dd>
                    </div>
                  </dl>
                  {localError && (
                    <p className="form-error" role="alert">
                      {localError}
                    </p>
                  )}
                  {quick ? (
                    <div className="pencil-result-actions">
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy || recovery.loading}
                        onClick={() => quickAction("onPrint")}
                      >
                        <Printer size={16} />
                        Print quick quote
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy || recovery.loading}
                        onClick={() => quickAction("onCreate")}
                      >
                        <UserPlus size={16} />
                        Create customer &amp; save quote
                      </button>
                    </div>
                  ) : (
                    !readOnly && (
                      <button
                        type="submit"
                        form={formId}
                        className="btn primary pencil-save"
                        disabled={busy || recovery.loading}
                      >
                        <Save size={16} />
                        Save proposal
                      </button>
                    )
                  )}
                  {!quick && !readOnly && opportunity && (
                    <DeskProposalAgreement
                      opportunity={opportunity}
                      saved={saved}
                      proposal={latest}
                      values={values}
                      dirty={recovery.edited}
                      busy={busy}
                      onAccept={onAccept}
                    />
                  )}
                  {!quick && !readOnly && latest && (
                    <button
                      type="button"
                      className="btn small"
                      disabled={busy || recovery.loading}
                      onClick={openMenu}
                    >
                      <LayoutGrid size={15} />
                      F&amp;I menu
                    </button>
                  )}
                  {!quick &&
                    (opportunity?.agreed_quote_id ||
                      opportunity?.status === "sold") &&
                    onPrepareSigning && (
                      <button
                        type="button"
                        className="btn pencil-signing"
                        onClick={onPrepareSigning}
                      >
                        <FileText size={15} />
                        Prepare signing documents
                      </button>
                    )}
                  {!readOnly && opportunity?.agreed_quote_id && onReview && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={onReview}
                    >
                      Review for sale
                    </button>
                  )}
                  {!quick &&
                    (actionSlot
                      ? createPortal(presentationActions, actionSlot)
                      : presentationActions)}
                </div>
              </aside>
            </div>
          </fieldset>
        </>
      )}
    </div>
  );
}
