"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { dayKey, fullMoney, type Workspace } from "../lib/model";
import { calculateQuote } from "../lib/finance";

type Deposit = {
  id: string;
  receipt_id: string | null;
  method: string;
  received_on: string;
  amount_cents: number;
  net_cents: number;
  reference: string;
  status: string;
};
export function DealDeposits({
  ws,
  opportunityId,
  demo,
  compact = false,
  expectedAmount,
}: {
  ws: Workspace;
  opportunityId: string;
  demo: boolean;
  compact?: boolean;
  expectedAmount?: number;
}) {
  const [rows, setRows] = useState<Deposit[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [notice, setNotice] = useState("");
  const request = useRef({ key: "", id: "" }),
    lock = useRef(false);
  const o = ws.opportunities.find((o) => o.id === opportunityId);
  const permitted =
    !!o && (ws.member.role !== "sales" || o.assigned_to === ws.member.staff_id);
  const mayReturn = ws.member.role === "owner" || ws.member.role === "manager";
  const url =
    "/api/deal-deposits?opportunity=" + encodeURIComponent(opportunityId);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (demo || !permitted) {
        setRows([]);
        return;
      }
      const res = await fetch(url, { cache: "no-store", signal });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "Cannot read receipts.");
      if (!signal?.aborted) setRows(data);
    },
    [demo, permitted, url],
  );
  useEffect(() => {
    const c = new AbortController();
    setRows([]);
    setError("");
    setNotice("");
    setLoading(true);
    void load(c.signal)
      .catch((err) => {
        if (!c.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [load]);
  const sale = ws.sales?.find(
    (s) => s.opportunity_id === opportunityId && s.status === "sold",
  );
  const q =
    sale?.snapshot?.quote ?? ws.quotes.find((q) => q.id === o?.agreed_quote_id);
  const plan = sale && ws.money_plans?.find((p) => p.id === sale.id);
  const expected =
    expectedAmount ??
    plan?.expected_customer ??
    (q
      ? q.values.mode === "cash"
        ? calculateQuote(q.values).total
        : q.values.downPayment
      : null);
  const applied =
    rows
      .filter((r) => r.status !== "Held after unwind")
      .reduce((n, r) => n + Number(r.net_cents), 0) / 100;
  async function collect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current || busy || demo || !permitted) return;
    const form = e.currentTarget,
      f = new FormData(form);
    const payload = {
      opportunity_id: opportunityId,
      date: String(f.get("date")),
      ...(f.get("deposit_id")
        ? {
            deposit_id: String(f.get("deposit_id")),
            note: String(f.get("note")),
          }
        : { method: String(f.get("method")) }),
      amount_cents: Math.round(Number(f.get("amount")) * 100),
      reference: String(f.get("reference")).trim(),
    };
    const key = JSON.stringify(payload);
    if (key !== request.current.key)
      request.current = { key, id: crypto.randomUUID() };
    lock.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const res = await fetch("/api/deal-deposits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, id: request.current.id }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "Could not record deposit.");
      setNotice(f.get("deposit_id") ? "Return recorded." : "Deposit recorded.");
      request.current = { key: "", id: "" };
      form.reset();
      try {
        await load();
      } catch {
        setError("Deposit saved. Reopen the deal to refresh its receipts.");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to confirm the deposit.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!permitted) return null;
  return (
    <section className="management-inset">
      <h3>Deal deposits & down payment</h3>
      {loading ? (
        <p>Loading receipts…</p>
      ) : (
        !error && (
          <p>
            Collected <strong>{fullMoney(applied)}</strong> · Expected{" "}
            {expected === null
              ? "Awaiting agreed figures"
              : fullMoney(expected)}{" "}
            · Still due{" "}
            <strong>
              {expected === null
                ? "Awaiting agreed figures"
                : fullMoney(Math.max(0, expected - applied))}
            </strong>
          </p>
        )
      )}
      <div aria-live="polite">
        {notice}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </div>
      {!compact && rows.length > 0 && (
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              {r.received_on} · {r.method} ·{" "}
              {fullMoney(Number(r.net_cents) / 100)} · {r.status} ·{" "}
              {r.reference}
            </li>
          ))}
        </ul>
      )}
      {!compact && o?.status !== "lost" && (
        <details>
          <summary>Record a cash or check receipt</summary>
          <form onSubmit={collect} className="ops-form-grid">
            <label>
              Method
              <select name="method">
                <option>Cash</option>
                <option>Check</option>
              </select>
            </label>
            <label>
              Amount received
              <input
                name="amount"
                type="number"
                step=".01"
                min=".01"
                max="1000000"
                required
              />
            </label>
            <label>
              Received on
              <input
                name="date"
                type="date"
                defaultValue={dayKey()}
                max={dayKey()}
                required
              />
            </label>
            <label>
              Receipt or check reference
              <input name="reference" required maxLength={250} />
            </label>
            <button className="btn" disabled={busy || demo}>
              Record payment received
            </button>
          </form>
        </details>
      )}
      {!compact &&
        mayReturn &&
        rows.some(
          (r) =>
            r.method !== "Card" && r.net_cents > 0 && r.id !== r.receipt_id,
        ) && (
          <details>
            <summary>Record a returned cash or check deposit</summary>
            <form className="ops-form-grid" onSubmit={collect}>
              <label>
                Original deposit
                <select name="deposit_id" required defaultValue="">
                  <option value="">Select deposit</option>
                  {rows
                    .filter(
                      (r) =>
                        r.method !== "Card" &&
                        r.net_cents > 0 &&
                        r.id !== r.receipt_id,
                    )
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.reference} · {fullMoney(r.net_cents / 100)}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Amount returned
                <input
                  name="amount"
                  type="number"
                  min=".01"
                  step=".01"
                  required
                />
              </label>
              <label>
                Returned on
                <input
                  name="date"
                  type="date"
                  defaultValue={dayKey()}
                  max={dayKey()}
                  required
                />
              </label>
              <label>
                Return reference
                <input name="reference" required maxLength={250} />
              </label>
              <label>
                Reason
                <input name="note" required minLength={3} maxLength={500} />
              </label>
              <button className="btn" disabled={busy || demo}>
                Record completed return
              </button>
            </form>
          </details>
        )}
      {!compact && (
        <a
          href={
            "/?view=payments&opportunity=" + encodeURIComponent(opportunityId)
          }
        >
          Collect a card payment
        </a>
      )}
    </section>
  );
}
