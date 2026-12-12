"use client";
import { useEffect, useState } from "react";
import { collectionDate } from "./collection-format";
import type { AuthorizationVersion, DebitOffer } from "../lib/easy-pay";

type Props = {
  accountId: string;
  demo?: boolean;
  onChanged?: (message?: string) => void;
};
type CardView = {
  approved: boolean;
  vaultPending: boolean;
  retryApproved: boolean;
  card: {
    status: string;
    brand: string | null;
    last4: string;
    authorizationVersion: AuthorizationVersion;
  } | null;
  files: { id: string; name: string; document_date: string }[];
  history: {
    id: string;
    status: string;
    due: string;
    attemptedOn: string;
    amountCents: number;
    message: string;
  }[];
};
type ActionResult = { message: string; url?: string };
const endpoint = "/api/collections/cards";
const approvalMessage =
  "Stored debit payments need Stripe approval for this dealership’s vehicle financing.";
async function response<T>(res: Response): Promise<T> {
  const data = await res.json();
  if (!res.ok)
    throw new Error(data.error || "The payment could not be verified.");
  return data;
}
const send = (
  accountId: string,
  action: string,
  fields: Record<string, unknown> = {},
) =>
  fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId, action, ...fields }),
  }).then((res) => response<ActionResult>(res));
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "The request could not be verified.";
export function CollectionsChargeButton({
  accountId,
  demo,
  onChanged,
  amountCents,
  dueDate,
  attemptDate,
  retry,
  revision,
  disabledReason,
}: Props &
  DebitOffer & {
    revision: string;
    disabledReason?: string;
  }) {
  const [working, setWorking] = useState(false),
    [message, setMessage] = useState("");
  async function run() {
    if (working || demo || disabledReason) return;
    setWorking(true);
    setMessage("");
    try {
      const r = await send(accountId, "charge", {
        amountCents,
        dueDate,
        attemptDate,
        revision,
      });
      setMessage(r.message);
      onChanged?.(r.message);
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setWorking(false);
    }
  }
  return (
    <div>
      <button
        type="button"
        disabled={working || demo || !!disabledReason}
        onClick={run}
        title={demo ? "Demo account" : disabledReason}
      >
        {working
          ? "Checking payment…"
          : `${retry ? "Retry stored card" : "Charge stored card"} · ${(amountCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })}`}
      </button>
      {retry && <small>Installment due {collectionDate(dueDate)}</small>}
      {message && <div role="status">{message}</div>}
    </div>
  );
}
export function CollectionsCardControls({ accountId, demo, onChanged }: Props) {
  const [data, setData] = useState<CardView | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [file, setFile] = useState(""),
    [last4, setLast4] = useState(""),
    [version, setVersion] = useState<AuthorizationVersion | "">(""),
    [signed, setSigned] = useState(false),
    [url, setUrl] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    setData(null);
    setFile("");
    setVersion("");
    setLast4("");
    setSigned(false);
    setUrl("");
    setMessage("");
  }, [accountId]);
  useEffect(() => {
    if (demo) return;
    const abort = new AbortController();
    fetch(`${endpoint}?accountId=${encodeURIComponent(accountId)}`, {
      signal: abort.signal,
      cache: "no-store",
    })
      .then((r) => response<CardView>(r))
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setMessage(errorText(e));
      });
    return () => abort.abort();
  }, [accountId, demo, refresh]);
  async function run(action: string, fields: Record<string, unknown> = {}) {
    if (busy || demo) return;
    setBusy(true);
    setUrl("");
    setMessage("");
    try {
      const r = await send(accountId, action, fields);
      setMessage(r.message);
      setUrl(r.url || "");
      setRefresh((n) => n + 1);
      onChanged?.(r.message);
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const pending = data?.card?.status === "setup";
  return (
    <section className="collections-stored-card">
      <h3>Stored debit card</h3>
      {demo ? (
        <p>Card enrollment and charging are disabled in the demo.</p>
      ) : (
        <>
          {!data && !message && <p>Loading debit authorization…</p>}
          {data && (
            <>
              {!data.approved && (
                <div>
                  <p>
                    {approvalMessage}{" "}
                    <a
                      href="https://support.stripe.com/contact"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Contact Stripe Support
                    </a>
                  </p>
                  <details>
                    <summary>Suggested approval request</summary>
                    <p>
                      Drive Max Used Cars LLC finances its own US vehicle retail
                      installment contracts. Please confirm in writing whether
                      our Stripe account can collect these installments using
                      saved, US-issued debit cards and staff-initiated
                      off-session PaymentIntents. Which card networks are
                      approved, and how should the account apply the required
                      merchant category and debt-repayment indicator? Please
                      also confirm which networks permit staff to retry a
                      declined installment and what timing and limits apply.
                    </p>
                  </details>
                </div>
              )}
              {data.vaultPending && (
                <p>
                  Debit authority was revoked. Check status to finish removing
                  the saved card from Stripe.
                </p>
              )}
              {data.card && (
                <p>
                  {pending ? "Setup pending" : data.card.brand || "Debit card"}{" "}
                  ···· {data.card.last4} ·{" "}
                  {data.card.authorizationVersion === "easy_pay_v2"
                    ? "Easy Pay (EP-2)"
                    : "Original authorization · due-date only"}
                </p>
              )}
              {data.card?.authorizationVersion === "scheduled_v1" && (
                <p>
                  To add retries, have the buyer sign the Easy Pay form marked
                  EP-2, then revoke this authorization and enroll the new one.
                </p>
              )}
              {data.approved && !data.retryApproved && (
                <p>
                  Retry processing requires separate approval for the card
                  network. Eligible due-date payments remain available.
                </p>
              )}
              {!data.card && data.approved && (
                <>
                  <label>
                    Signed debit authorization{" "}
                    <select
                      aria-label="Signed debit authorization"
                      value={file}
                      onChange={(e) => {
                        setFile(e.target.value);
                        setVersion("");
                        setSigned(false);
                      }}
                    >
                      <option value="">Select a signed deal document</option>
                      {data.files.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} · {f.document_date}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!data.files.length && (
                    <p>
                      Upload the buyer’s signed authorization to the deal as
                      signed paperwork.
                    </p>
                  )}
                  <label>
                    Form signed by buyer
                    <select
                      aria-label="Form signed by buyer"
                      value={version}
                      disabled={!file}
                      onChange={(e) => {
                        setVersion(e.target.value as AuthorizationVersion | "");
                        setSigned(false);
                      }}
                    >
                      <option value="">
                        Select the version on the signed copy
                      </option>
                      <option value="scheduled_v1">
                        Original optional debit authorization · due-date only
                      </option>
                      <option value="easy_pay_v2">
                        Easy Pay debit card authorization · EP-2
                      </option>
                    </select>
                  </label>
                  <label>
                    Last four digits on the authorization{" "}
                    <input
                      value={last4}
                      onChange={(e) => {
                        setLast4(e.target.value.replace(/\D/g, "").slice(0, 4));
                        setSigned(false);
                      }}
                      inputMode="numeric"
                      maxLength={4}
                      autoComplete="off"
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={signed}
                      disabled={!file || !version || last4.length !== 4}
                      onChange={(e) => setSigned(e.target.checked)}
                    />{" "}
                    {version === "easy_pay_v2"
                      ? "I verified that this signed document is marked EP-2, the buyer chose Easy Pay and authorized the retry terms for this card, and the buyer received a completed copy."
                      : "I verified the buyer enrolled on the signed due-date authorization for this card and received a completed copy."}
                  </label>
                  <button
                    type="button"
                    disabled={
                      busy || !signed || !file || !version || last4.length !== 4
                    }
                    onClick={() =>
                      run("enroll", {
                        fileId: file,
                        last4,
                        signedAndCopied: true,
                        authorizationVersion: version,
                        ...(version === "easy_pay_v2"
                          ? { signedEasyPayRetryTerms: true }
                          : {}),
                      })
                    }
                  >
                    Start secure card setup
                  </button>
                </>
              )}
              {pending && data.approved && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run("continue")}
                >
                  Continue secure setup
                </button>
              )}
              {data.card && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run("revoke")}
                >
                  Revoke debit authorization
                </button>
              )}
              {(data.card || data.history.length > 0 || data.vaultPending) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run("check")}
                >
                  Check status
                </button>
              )}
              {data.history.length > 0 && (
                <ul>
                  {data.history.map((h) => (
                    <li key={h.id}>
                      {collectionDate(h.attemptedOn || h.due)}
                      {h.attemptedOn && h.attemptedOn !== h.due
                        ? ` · retry for ${collectionDate(h.due)}`
                        : ""}{" "}
                      ·{" "}
                      {(h.amountCents / 100).toLocaleString("en-US", {
                        style: "currency",
                        currency: "USD",
                      })}{" "}
                      · {h.message}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {url && (
            <a href={url} target="_blank" rel="noreferrer">
              Open secure card entry on Stripe
            </a>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
