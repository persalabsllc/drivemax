"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { FileText } from "lucide-react";
import { jacketQuote, recommendedPack } from "../lib/deal-jacket";
import { customerFIProduct, fiSelectionMatches } from "../lib/fi-menu";
import {
  opportunityCustomer,
  opportunityOpen,
  type Customer,
  type Opportunity,
  type Workspace,
} from "../lib/model";
import { canDesk } from "../lib/permissions";
import { gapProgram } from "../lib/gap";
import { protectionPlans, selectedProtectionProducts } from "../lib/protection";
import { RetailInstallmentSigning } from "./RetailInstallmentSigning";
import { FIMenuPrint } from "./FIMenuPrint";
import { PrintDocument } from "./PrintDocument";
import { ProtectionFromQuote } from "./ProtectionWorkspace";
import { ProtectionPDFPreview } from "./ProtectionPDFPreview";
import type { ManagementRun } from "./ServiceWorkspace";
import { Modal } from "./ui";

const SoldPack = dynamic(() => import("./SoldPack").then((m) => m.SoldPack));

type Props = {
  ws: Workspace;
  customer: Customer;
  opportunity: Opportunity;
  demo: boolean;
  busy: boolean;
  run: ManagementRun;
  onClose: () => void;
};

export function DeskSigningDocuments({
  ws,
  customer,
  opportunity,
  demo,
  busy,
  run,
  onClose,
}: Props) {
  const [preview, setPreview] = useState<"selection" | "pack" | null>(null);
  const [reprint, setReprint] = useState<string | null>(null);
  const open = opportunityOpen(opportunity);
  const candidate = jacketQuote(opportunity, ws.quotes);
  const quote =
    !open || candidate?.id === opportunity.agreed_quote_id ? candidate : null;
  const buyer = opportunityCustomer(customer, opportunity);
  const hasSelection = !!quote && fiSelectionMatches(quote.values);
  const menu = hasSelection ? quote.values.fiMenu : null;
  const selection =
    menu?.selected === "declined"
      ? "All optional products declined"
      : menu && menu.selected !== null
        ? menu.packages[menu.selected].name
        : "";
  const pack = recommendedPack(opportunity, quote);
  const driveMax = quote ? selectedProtectionProducts(quote) : [];
  const selectedGap = quote?.values.products?.some(
    (p) => p.gap_program === gapProgram,
  );
  const outside = hasSelection
    ? (quote.values.products ?? []).filter(
        (p) => !p.protection_plan && !p.gap_program,
      )
    : [];
  const showProducts =
    !!quote &&
    opportunity.status !== "lost" &&
    ((open && driveMax.length > 0) || selectedGap);
  const issued = useMemo(
    () =>
      (ws.protection_contracts ?? []).filter(
        (c) =>
          c.org_id === opportunity.org_id &&
          c.opportunity_id === opportunity.id &&
          c.customer_id === customer.id,
      ),
    [ws.protection_contracts, opportunity.org_id, opportunity.id, customer.id],
  );
  const historical = issued.filter(
    (c) => !showProducts || !driveMax.some((p) => p.id === c.product_id),
  );
  const selectedContract = issued.find((c) => c.id === reprint);
  const paper =
    opportunity.sale_snapshot?.paper_exception ?? opportunity.paper_exception;
  if (!canDesk(ws.member.role) || customer.id !== opportunity.customer_id)
    return null;
  return (
    <>
      <Modal
        title="Prepare signing documents"
        subtitle={[buyer.name, quote?.vehicle || opportunity.vehicle_interest]
          .filter(Boolean)
          .join(" · ")}
        onClose={onClose}
      >
        <div className="modal-form protection-product-summary">
          <RetailInstallmentSigning
            key={opportunity.id + ":" + (quote?.id ?? "")}
            opportunity={opportunity}
            customer={customer}
            quote={quote}
            representative={ws.member.name}
            demo={demo}
          />
          {open && !quote ? (
            <p role="status">
              Select an agreed proposal for this vehicle and trade to prepare
              signing documents.
            </p>
          ) : (
            <>
              {paper && (
                <p>
                  <strong>Paper deal exception</strong> · {paper}
                </p>
              )}
              <article>
                <h3>F&I selection sheet</h3>
                {quote && hasSelection ? (
                  <>
                    <p>
                      {selection} ·{" "}
                      {open ? "Agreed proposal" : "Closing snapshot"}
                    </p>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setPreview("selection")}
                    >
                      <FileText size={15} /> Preview / print selection sheet
                    </button>
                  </>
                ) : (
                  <p>
                    {open
                      ? "To print a selection sheet, record the customer’s choice in F&I and agree to that proposal."
                      : "The closing record has no final F&I selection sheet. Check the signed originals in the Sold Pack archive."}
                  </p>
                )}
              </article>
              <article>
                <h3>Product contracts</h3>
                {showProducts && (
                  <ProtectionFromQuote
                    key={quote.id}
                    ws={ws}
                    demo={demo}
                    busy={busy}
                    run={run}
                    quote={quote}
                    opportunity={opportunity}
                    customer={customer}
                    current
                  />
                )}
                {!showProducts && outside.length > 0 && (
                  <p>
                    Use the provider’s contract for{" "}
                    {outside.map((p) => customerFIProduct(p).name).join(", ")}.
                  </p>
                )}
                {!showProducts && !issued.length && !selectedGap && (
                  <p>
                    {open && hasSelection && !driveMax.length && !outside.length
                      ? "No optional product contracts are needed for this selection."
                      : "No issued Drive Max contracts are linked to this deal."}
                  </p>
                )}
                {historical.length > 0 && (
                  <>
                    {showProducts && <p>Previously issued for this deal</p>}
                    <div className="ops-actions">
                      {historical.map((c) => (
                        <button
                          type="button"
                          className="btn small"
                          key={c.id}
                          onClick={() => setReprint(c.id)}
                        >
                          Reprint {protectionPlans[c.plan]} ·{" "}
                          {c.contract_number}
                          {c.status === "canceled" ? " · Canceled" : ""}
                        </button>
                      ))}
                      {!open && issued.length > 1 && (
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setReprint("all")}
                        >
                          {selectedGap ? "Reprint all issued service contracts" : "Reprint all issued contracts"}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </article>
              <article>
                <h3>Sold Pack</h3>
                <p>
                  {open
                    ? pack === "with-trade"
                      ? "Includes trade-in and payoff forms."
                      : "Vehicle sale without a trade-in."
                    : "Open this deal’s archived signed originals and generated packets."}
                </p>
                <button
                  type="button"
                  className="btn primary small"
                  onClick={() => setPreview("pack")}
                >
                  <FileText size={15} />{" "}
                  {open
                    ? `Prepare Sold Pack ${pack === "with-trade" ? "with trade" : "without trade"}`
                    : "Open Sold Pack archive"}
                </button>
              </article>
            </>
          )}
        </div>
      </Modal>
      {preview === "selection" && quote && hasSelection && (
        <PrintDocument onClose={() => setPreview(null)}>
          <FIMenuPrint
            quote={quote}
            customer={buyer}
            dealership={ws.org.name}
            acceptance
          />
        </PrintDocument>
      )}
      {preview === "pack" && (!open || quote) && (
        <SoldPack
          workspace={ws}
          customer={customer}
          opportunity={opportunity}
          mode="pack"
          variant={pack}
          demo={demo}
          busy={busy}
          run={run}
          onClose={() => setPreview(null)}
        />
      )}
      {reprint === "all" && !open && issued.length > 0 && (
        <ProtectionPDFPreview
          contracts={issued}
          demo={demo}
          onClose={() => setReprint(null)}
        />
      )}
      {selectedContract && (
        <ProtectionPDFPreview
          contract={selectedContract}
          demo={demo}
          onClose={() => setReprint(null)}
        />
      )}
    </>
  );
}
