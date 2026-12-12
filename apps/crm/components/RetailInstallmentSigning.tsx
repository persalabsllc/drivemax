"use client";

import { FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Customer, Opportunity, Quote } from "../lib/model";
import {
  buildRetailInstallmentContract,
  defaultRetailInstallmentDetails,
  type RetailInstallmentDetails,
} from "../lib/retail-installment";
import { RetailInstallmentDetailsForm } from "./RetailInstallmentDetailsForm";
import { Modal } from "./ui";

type ArchiveEntry = {
  id: string;
  quoteId: string;
  issuedAt: string;
  name: string;
};
type Status = {
  issued: boolean;
  quoteId: string | null;
  details: RetailInstallmentDetails | null;
  revision: string | null;
  history: ArchiveEntry[];
};
type Props = {
  opportunity: Opportunity;
  customer: Customer;
  quote: Quote | null;
  representative: string;
  demo: boolean;
  compact?: boolean;
};
const emptyStatus: Status = {
  issued: false,
  quoteId: null,
  details: null,
  revision: null,
  history: [],
};

async function check(response: Response) {
  if (response.ok) return;
  const problem = await response.json().catch(() => null);
  throw Error(
    problem?.error || "The contract could not be loaded. Please try again.",
  );
}

export function RetailInstallmentSigning({
  opportunity,
  customer,
  quote,
  representative,
  demo,
  compact = false,
}: Props) {
  const endpoint = `/api/opportunities/${opportunity.id}/retail-installment`;
  const eligible =
    opportunity.status !== "lost" &&
    quote?.values.mode === "finance" &&
    quote.values.financingSource === "drive-max";
  const [status, setStatus] = useState<Status | null>(
    demo ? emptyStatus : null,
  );
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState("");
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loadCount, setLoadCount] = useState(0);
  const [details, setDetails] = useState<RetailInstallmentDetails | null>(null);
  const [document, setDocument] = useState<{
    url: string;
    issued: boolean;
    revision: string;
  } | null>(null);
  const alive = useRef(true);
  const operationInProgress = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    setLoadError("");
    async function readStatus() {
      const response = await fetch(endpoint + "?status=1", {
        cache: "no-store",
        signal: controller.signal,
      });
      await check(response);
      const next: Status = await response.json();
      if (!controller.signal.aborted) setStatus(next);
    }
    readStatus().catch((e) => {
      if (!controller.signal.aborted) setLoadError(e.message);
    });
    return () => controller.abort();
  }, [demo, endpoint, loadCount]);

  useEffect(() => {
    const url = document?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [document?.url]);

  function openDetails() {
    if (!quote || !status) return;
    if (status.quoteId === quote.id && status.details) {
      setDetails(status.details);
    } else {
      const initial = defaultRetailInstallmentDetails(opportunity, customer);
      setDetails({
        ...initial,
        sellerRepresentative: initial.sellerRepresentative || representative,
      });
    }
    setDocument(null);
    setError("");
    setNotice("");
    setEditing(true);
  }

  function close() {
    if (operationInProgress.current) return;
    setEditing(false);
    setDocument(null);
  }

  async function prepare(action: "save" | "preview" | "issue") {
    if (!quote || !details || !eligible || operationInProgress.current) return;
    operationInProgress.current = true;
    setPending(action);
    setError("");
    setNotice("");
    try {
      let blob: Blob;
      let revision = "";
      if (demo) {
        if (action !== "preview") return;
        const contract = buildRetailInstallmentContract({
          opportunity,
          customer,
          quote,
          details,
        });
        const { buildRetailInstallmentPdf } = await import(
          "../lib/retail-installment-pdf"
        );
        const bytes = await buildRetailInstallmentPdf(
          contract,
          undefined,
          true,
        );
        blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
      } else {
        const expectedRevision =
          action === "issue" ? document?.revision : status?.revision;
        const response = await fetch(endpoint, {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            quoteId: quote.id,
            details,
            expectedRevision: expectedRevision ?? null,
          }),
        });
        if (response.status === 409 && alive.current) {
          setDocument(null);
          setStatus(null);
          setLoadCount((n) => n + 1);
          if (action === "save") setEditing(false);
        }
        await check(response);
        if (action === "save") {
          const saved: { revision: string } = await response.json();
          if (alive.current) {
            setStatus((s) => ({
              ...(s ?? emptyStatus),
              quoteId: quote.id,
              details,
              revision: saved.revision,
            }));
            setNotice("Contract details saved.");
          }
          return;
        }
        revision = response.headers.get("X-Contract-Revision") || "";
        if (action === "preview" && !revision)
          throw Error(
            "The preview could not be verified. Prepare a new preview.",
          );
        blob = await response.blob();
      }
      if (alive.current) {
        setDocument({
          url: URL.createObjectURL(blob),
          issued: action === "issue",
          revision,
        });
        if (action === "issue") {
          setStatus((s) => ({
            ...(s ?? emptyStatus),
            issued: true,
            quoteId: quote.id,
          }));
          setLoadCount((n) => n + 1);
        }
      }
    } catch (cause) {
      if (alive.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not prepare the contract.",
        );
    } finally {
      operationInProgress.current = false;
      if (alive.current) setPending("");
    }
  }

  const currentIssued =
    !!quote && status?.issued && status.quoteId === quote.id;
  const history = status?.history ?? [];
  if (!eligible && !history.length && !loadError) return null;
  return (
    <>
      <article
        aria-label={
          compact ? "Drive Max retail installment contract" : undefined
        }
      >
        {!compact && <h3>Drive Max retail installment contract</h3>}
        {eligible && !currentIssued && (
          <button
            className="btn small"
            type="button"
            onClick={openDetails}
            disabled={!status || !!loadError}
          >
            <FileText size={15} />{" "}
            {compact
              ? "Prepare retail installment contract"
              : "Prepare contract"}
          </button>
        )}
        {currentIssued &&
          !history.some((file) => file.quoteId === quote.id) && (
            <a
              className="btn small"
              href={endpoint}
              target="_blank"
              rel="noreferrer"
            >
              {compact
                ? "Reprint issued retail installment contract"
                : "Reprint issued contract"}
            </a>
          )}
        {history.map((file) => (
          <p key={file.id}>
            <a
              className="btn small"
              href={endpoint + "?fileId=" + encodeURIComponent(file.id)}
              target="_blank"
              rel="noreferrer"
            >
              <FileText size={15} /> Reprint{" "}
              {file.quoteId === quote?.id ? "issued" : "earlier"}{" "}
              {compact ? "retail installment contract" : "contract"} ·{" "}
              {new Date(file.issuedAt).toLocaleDateString("en-US", {
                timeZone: "America/New_York",
              })}{" "}
              · {file.quoteId.slice(0, 8)}
            </a>
          </p>
        ))}
        {!editing && error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {loadError && (
          <p role="alert">
            {loadError}{" "}
            <button
              type="button"
              className="text-btn"
              onClick={() => setLoadCount((n) => n + 1)}
            >
              Retry
            </button>
          </p>
        )}
      </article>
      {editing && details && quote && eligible && (
        <Modal
          title={
            document?.issued
              ? "Issued retail installment contract"
              : "Drive Max retail installment contract"
          }
          wide
          subtitle={[customer.name, quote.vehicle].filter(Boolean).join(" · ")}
          onClose={close}
        >
          {document ? (
            <div className="protection-pdf">
              <div className="ops-actions">
                {document.issued ? (
                  <>
                    <a
                      className="btn primary"
                      href={document.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open / print contract
                    </a>
                    <a
                      className="btn"
                      href={document.url}
                      download="Drive-Max-Retail-Installment-Contract.pdf"
                    >
                      Download PDF
                    </a>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn"
                      disabled={!!pending}
                      onClick={() => setDocument(null)}
                    >
                      Edit details
                    </button>
                    <a
                      className="btn"
                      href={document.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open preview
                    </a>
                    {!demo && (
                      <button
                        type="button"
                        className="btn primary"
                        disabled={!!pending}
                        onClick={() => prepare("issue")}
                      >
                        {pending === "issue"
                          ? "Issuing…"
                          : "Issue contract for signing"}
                      </button>
                    )}
                  </>
                )}
              </div>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <iframe
                title={
                  document.issued
                    ? "Retail installment contract for signing"
                    : "Retail installment contract preview"
                }
                src={document.url}
              />
            </div>
          ) : (
            <div className="modal-form">
              <fieldset className="installment-details" disabled={!!pending}>
                <RetailInstallmentDetailsForm
                  details={details}
                  onChange={(next) => {
                    setDetails(next);
                    setNotice("");
                    setError("");
                  }}
                  quote={quote}
                  opportunity={opportunity}
                  customer={customer}
                />
              </fieldset>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              {notice && <p role="status">{notice}</p>}
              <div className="ops-actions">
                {!demo && (
                  <button
                    type="button"
                    className="btn"
                    disabled={!!pending}
                    onClick={() => prepare("save")}
                  >
                    {pending === "save" ? "Saving…" : "Save details"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn primary"
                  disabled={!!pending || currentIssued}
                  onClick={() => prepare("preview")}
                >
                  {pending === "preview" ? "Preparing…" : "Preview contract"}
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
