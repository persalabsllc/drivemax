"use client";
import { useEffect, useState } from "react";
import type { GapPacketSelection } from "../lib/gap-waiver";
import type { ProtectionQuote } from "../lib/protection-quote";
import type { ProtectionContract } from "../lib/protection";
import { Modal } from "./ui";

export function ProtectionPDFPreview({
  protectionQuote,
  contract,
  contracts,
  gap,
  demo,
  draft = false,
  cancellation = false,
  onClose,
}: {
  protectionQuote?: ProtectionQuote;
  contract?: ProtectionContract;
  contracts?: ProtectionContract[];
  gap?: GapPacketSelection;
  demo: boolean;
  draft?: boolean;
  cancellation?: boolean;
  onClose: () => void;
}) {
  const [url, setUrl] = useState(""),
    [error, setError] = useState("");
  const contractCount = contracts?.length ?? (contract ? 1 : 0);
  const documentName = gap
    ? contractCount
      ? "Drive-Max-Selected-Product-Documents"
      : "Drive-Max-GAP-Waiver"
    : contracts
      ? "Drive-Max-Protection-Packet"
      : (contract?.contract_number ?? "Contract PDF");
  const downloadName = protectionQuote
    ? "Drive-Max-Protection-Quote"
    : draft
      ? (gap ? documentName : "Drive-Max-Protection") + "-draft"
      : documentName + (cancellation ? "-cancellation" : "");
  useEffect(() => {
    let stopped = false,
      objectUrl = "";
    async function load() {
      const packet = contracts ?? (contract ? [contract] : []);
      if (!protectionQuote && !packet.length && !gap)
        throw Error("No contracts selected.");
      let blob: Blob;
      if (protectionQuote || demo || draft) {
        const [
          {
            buildProtectionPdf,
            buildProtectionPacketPdf,
            buildProtectionQuotePdf,
          },
          response,
          regular,
          bold,
        ] = await Promise.all([
          import("../lib/protection-pdf"),
          fetch("/print-materials/drive-max-logo.png"),
          fetch("/pdf-standard-fonts/LiberationSans-Regular.ttf"),
          fetch("/pdf-standard-fonts/LiberationSans-Bold.ttf"),
        ]);
        if (!response.ok || !regular.ok || !bold.ok)
          throw Error(
            "The contract logo could not be loaded. Please try again.",
          );
        const logo = new Uint8Array(await response.arrayBuffer());
        const fonts = {
          regular: new Uint8Array(await regular.arrayBuffer()),
          bold: new Uint8Array(await bold.arrayBuffer()),
        };
        const bytes = protectionQuote
          ? await buildProtectionQuotePdf(protectionQuote, logo, fonts)
          : cancellation
            ? await buildProtectionPdf(packet[0], logo, draft, true, fonts)
            : await buildProtectionPacketPdf(packet, logo, draft, fonts, gap);
        blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
      } else {
        const combined = !!contracts || !!gap;
        const response = await fetch(
          combined
            ? "/api/protection/packet"
            : `/api/protection/${contract!.id}/document${cancellation ? "?cancellation=1" : ""}`,
          combined
            ? {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  ids: packet.map((c) => c.id),
                  ...(gap && {
                    gap: {
                      opportunityId: gap.opportunityId,
                      quoteId: gap.quoteId,
                    },
                  }),
                }),
                cache: "no-store",
              }
            : { cache: "no-store" },
        );
        if (!response.ok)
          throw Error(
            (await response.json()).error ||
              "The contract could not be loaded.",
          );
        blob = await response.blob();
      }
      if (stopped) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }
    setUrl("");
    setError("");
    load().catch((e) => {
      if (!stopped)
        setError(e instanceof Error ? e.message : "Could not prepare the PDF.");
    });
    return () => {
      stopped = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [contract, contracts, protectionQuote, demo, draft, cancellation, gap]);
  return (
    <Modal
      wide
      title={
        protectionQuote
          ? "Protection product quote"
          : draft
            ? gap
              ? "Review selected product documents"
              : "Review contract before issuance"
            : cancellation
              ? "Cancellation statement"
              : gap
                ? contractCount
                  ? `Selected product documents · ${contractCount + 1}`
                  : "GAP election and waiver"
                : contracts
                  ? `Selected contracts · ${contracts.length}`
                  : (contract?.contract_number ?? "Contract PDF")
      }
      subtitle={
        protectionQuote
          ? "Customer prices and coverage only. No contracts have been issued."
          : draft
            ? gap
              ? "Draft for review. This product packet includes the buyer’s separate GAP waiver."
              : "Draft only. Issue the contract to assign its permanent number."
            : "Open the PDF to print, or download a copy."
      }
      onClose={onClose}
    >
      <div className="protection-pdf">
        {error ? (
          <p role="alert" className="form-error">
            {error}
          </p>
        ) : !url ? (
          <p role="status">Preparing PDF…</p>
        ) : (
          <>
            <div className="ops-actions">
              <a
                className="btn primary"
                href={url}
                target="_blank"
                rel="noreferrer"
              >
                Open / print PDF
              </a>
              <a className="btn" href={url} download={downloadName + ".pdf"}>
                Download PDF
              </a>
            </div>
            <iframe
              title={
                protectionQuote
                  ? "Drive Max Protection quote PDF"
                  : gap
                    ? "Drive Max selected product documents PDF"
                    : "Drive Max Protection contract PDF"
              }
              src={url}
            />
          </>
        )}
      </div>
    </Modal>
  );
}
