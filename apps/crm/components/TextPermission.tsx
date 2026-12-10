"use client";
import { useEffect, useState } from "react";
import type { Customer } from "../lib/model";
const labels: Record<string, string> = {
  allowed: "Text permission recorded",
  reply: "Reply to the customer’s recent incoming text",
  missing: "Text permission has not been recorded",
  stopped: "Customer opted out of texts",
  no_phone: "Add the customer’s mobile number",
};
async function request(
  customer: string,
  action: string,
  evidence = "",
  signal?: AbortSignal,
) {
  const response = await fetch("/api/messages/sms-preference", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customer, action, evidence }),
    signal,
  });
  const result = await response.json();
  if (!response.ok)
    throw Error(result.error ?? "Could not load text permission");
  return result.state as string;
}
export function TextPermission({
  customer,
  onState,
}: {
  customer: Customer;
  onState?: (state: string) => void;
}) {
  const [state, setState] = useState(""),
    [edit, setEdit] = useState(""),
    [evidence, setEvidence] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    onState?.(state);
  }, [onState, state]);
  useEffect(() => {
    const abort = new AbortController();
    setState("");
    setError("");
    setEdit("");
    void request(customer.id, "status", "", abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setState(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [customer.id, customer.phone]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      setState(await request(customer.id, edit, evidence));
      setEdit("");
      setEvidence("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="email-preference">
      <span>{labels[state] ?? "Checking text permission…"}</span>
      {state && !["stopped", "no_phone"].includes(state) && !edit && (
        <>
          {state !== "allowed" && (
            <button
              type="button"
              className="text-btn"
              onClick={() => setEdit("allow")}
            >
              Record permission
            </button>
          )}
          <button
            type="button"
            className="text-btn"
            onClick={() => setEdit("stop")}
          >
            Stop texting
          </button>
        </>
      )}
      {edit && (
        <div>
          {edit === "allow" ? (
            <label>
              When and how did the customer agree?
              <input
                maxLength={300}
                value={evidence}
                onChange={(e) => setEvidence(e.target.value)}
              />
            </label>
          ) : (
            <p>Stop texts to this number across customer records?</p>
          )}
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => setEdit("")}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || (edit === "allow" && evidence.trim().length < 8)}
            onClick={() => void save()}
          >
            Save preference
          </button>
        </div>
      )}
      {state === "stopped" && (
        <small>The customer can text START to restore this number.</small>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
