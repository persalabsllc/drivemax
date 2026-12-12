"use client";
import { unmatchedCardPayments } from "../lib/business-office";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { receiptSign } from "../lib/business";
import { calculateQuote, isDriveMaxFinancing } from "../lib/finance";
import { dayKey, fullMoney, type Workspace } from "../lib/model";
import { protectionFund } from "../lib/protection-pricing";
import {
  cashAtClose,
  emptyOfficeData,
  officeCommand,
  type OfficeData,
  type OfficeCommand,
} from "../lib/business-office";
import { downloadBusinessCsv } from "./MoneyOwed";

const money = (cents: number) => fullMoney(cents / 100);
const val = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const cents = (f: FormData, k: string) => Math.round(Number(val(f, k)) * 100);
type Submit = (
  e: FormEvent<HTMLFormElement>,
  build: (f: FormData, id: string) => OfficeCommand,
) => void;
const amount = (
  name: string,
  label: string,
  opts: { negative?: boolean; zero?: boolean } = {},
) => (
  <label>
    {label}
    <input
      type="number"
      name={name}
      required
      step=".01"
      min={opts.negative ? undefined : opts.zero ? 0 : 0.01}
      defaultValue={opts.zero ? "0" : undefined}
    />
  </label>
);
const today = () => dayKey();
const date = (label: string, required = true) => (
  <label>
    {label}
    <input
      type="date"
      name="date"
      required={required}
      defaultValue={required ? today() : ""}
      max={today()}
    />
  </label>
);
const reference = (label = "Reference") => (
  <label>
    {label}
    <input name="reference" required maxLength={250} />
  </label>
);
const note = (required = false) => (
  <label>
    {required ? "Reason" : "Notes"}
    <input
      name="note"
      required={required}
      minLength={required ? 3 : undefined}
      maxLength={500}
    />
  </label>
);
const section = (title: string, children: ReactNode) => (
  <details className="management-inset">
    <summary>
      <strong>{title}</strong>
    </summary>
    {children}
  </details>
);

export function BusinessOffice({
  ws,
  demo,
  onRefresh,
}: {
  ws: Workspace;
  demo: boolean;
  onRefresh?: () => Promise<void>;
}) {
  const [data, setData] = useState<OfficeData>(emptyOfficeData);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const lock = useRef(false),
    replay = useRef({ body: "", id: "" });
  const load = useCallback(async () => {
    if (demo) {
      setData(emptyOfficeData);
      return;
    }
    const response = await fetch("/api/business-office", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Unable to load records.");
    setData(result);
  }, [demo]);
  useEffect(() => {
    void load()
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false));
  }, [load]);
  const submit: Submit = (e, build) => {
    e.preventDefault();
    if (lock.current || busy || demo) return;
    const form = e.currentTarget,
      values = new FormData(form);
    // Keep the request key when the network response is lost. A successful write
    // is acknowledged before refresh so a display failure never invites double posting.
    const body = JSON.stringify(build(values, ""));
    if (body !== replay.current.body)
      replay.current = { body, id: crypto.randomUUID() };
    const parsed = officeCommand.safeParse(build(values, replay.current.id));
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    void (async () => {
      const res = await fetch("/api/business-office", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const result = await res.json();
      if (!res.ok) throw Error(result.error || "Check the entry.");
      setNotice("Entry recorded.");
      replay.current = { body: "", id: "" };
      form.reset();
      try {
        await load();
        await onRefresh?.();
      } catch {
        setError("Entry saved. Refresh this page to see the updated records.");
      }
    })()
      .catch((e) => setError(e.message))
      .finally(() => {
        lock.current = false;
        setBusy(false);
      });
  };
  return (
    <section className="panel business-page">
      <h2>Business office</h2>
      <div aria-live="polite">
        {notice}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </div>
      {demo && (
        <p>
          Sample workspace. Financial entries are available in the live
          dealership.
        </p>
      )}
      <fieldset
        disabled={busy || demo}
        style={{ border: 0, padding: 0, minWidth: 0 }}
      >
        <LenderSettlement ws={ws} data={data} submit={submit} />
        <CardMatching ws={ws} data={data} submit={submit} />
        {ws.member.role === "owner" && (
          <>
            <CashClose ws={ws} data={data} submit={submit} />
            <Payroll ws={ws} data={data} submit={submit} />
            <OfficeCorrection data={data} submit={submit} />
          </>
        )}
      </fieldset>
    </section>
  );
}

function CardMatching({
  ws,
  data,
  submit,
}: {
  ws: Workspace;
  data: OfficeData;
  submit: Submit;
}) {
  const [paymentId, setPayment] = useState(""),
    [saleId, setSale] = useState("");
  const matched = new Set([
    ...data.credits.map((p) => p.card_payment_id),
    ...data.matches.map((m) => m.payment_id),
  ]);
  const missing = unmatchedCardPayments(data);
  const payment = missing.find((p) => p.id === paymentId);
  const sales = (ws.sales ?? []).filter(
    (s) =>
      s.status === "sold" &&
      (!payment?.opportunity_id || s.opportunity_id === payment.opportunity_id),
  );
  const entries = ws.money_entries ?? [];
  const credited = new Set([
    ...data.credits.map((p) => p.id),
    ...data.matches.map((m) => m.receipt_id),
  ]);
  const manual = entries.filter(
    (e) =>
      e.sale_id === saleId &&
      e.kind === "customer" &&
      e.method === "Card" &&
      e.amount * 100 === payment?.amount_cents &&
      !credited.has(e.id) &&
      !e.reversal_of &&
      !e.card_adjustment_of &&
      !entries.some((x) => x.reversal_of === e.id),
  );
  return (
    <>
      {section(
        `Unapplied card payments (${missing.length})`,
        <>
          <p>
            Match a verified payment to the signed sale. If staff already
            entered the card receipt, select that receipt to attach the payment.
          </p>
          {missing.length === 0 ? (
            <p>Every verified live payment has a matching receipt.</p>
          ) : (
            <form
              className="ops-form-grid"
              onSubmit={(e) =>
                submit(e, (f, id) => ({
                  id,
                  action: "match_card",
                  payment_id: paymentId,
                  sale_id: saleId,
                  existing_receipt_id:
                    val(f, "receipt") === "new"
                      ? null
                      : val(f, "receipt") || null,
                  note: val(f, "note"),
                }))
              }
            >
              <label>
                Payment
                <select
                  required
                  value={payment?.id ?? ""}
                  onChange={(e) => {
                    setPayment(e.target.value);
                    setSale("");
                  }}
                >
                  <option value="">Select a payment</option>
                  {missing.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.payer_name} · {p.stock_number} ·{" "}
                      {money(p.amount_cents)} · {dayKey(p.paid_at)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Sold deal
                <select
                  required
                  value={saleId}
                  onChange={(e) => setSale(e.target.value)}
                >
                  <option value="">Select a sale</option>
                  {sales.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.snapshot.customer.name} ·{" "}
                      {s.snapshot.quote?.vehicle || s.sold_on}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Receipt
                <select
                  key={paymentId + saleId}
                  name="receipt"
                  required
                  defaultValue={manual.length ? "" : "new"}
                >
                  <option value="">Choose how this was received</option>
                  <option value="new">Create a new sale receipt</option>
                  {manual.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.received_on} · {fullMoney(r.amount)} ·{" "}
                      {r.reference || "Manual card receipt"}
                    </option>
                  ))}
                </select>
              </label>
              {note(true)}
              <button className="btn" type="submit">
                Match payment
              </button>
            </form>
          )}
        </>,
      )}
      {section(
        "Record card refund or dispute",
        <form
          className="ops-form-grid"
          onSubmit={(e) =>
            submit(e, (f, id) => ({
              id,
              action: "card_adjustment",
              receipt_id: val(f, "receipt"),
              kind: val(f, "kind") as "refund" | "dispute" | "dispute_release",
              date: val(f, "date"),
              amount_cents: cents(f, "amount"),
              reference: val(f, "reference"),
              note: val(f, "note"),
            }))
          }
        >
          <p>
            Record the refund, dispute withdrawal or returned funds after the
            processor confirms the movement.
          </p>
          <label>
            Original receipt
            <select name="receipt" required defaultValue="">
              <option value="">Select payment</option>
              {data.payments
                .filter((p) => matched.has(p.id))
                .map((p) => (
                  <option
                    key={p.id}
                    value={
                      data.credits.find((c) => c.card_payment_id === p.id)
                        ?.id ??
                      data.matches.find((c) => c.payment_id === p.id)
                        ?.receipt_id
                    }
                  >
                    {p.payer_name} · {p.stock_number} · {money(p.amount_cents)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Movement
            <select name="kind">
              <option value="refund">Refund paid</option>
              <option value="dispute">Dispute withdrawn</option>
              <option value="dispute_release">Disputed funds returned</option>
            </select>
          </label>
          {date("Processor date")}
          {amount("amount", "Amount")}
          {reference("Processor transaction reference")}
          {note(true)}
          <button className="btn">Record adjustment</button>
        </form>,
      )}
    </>
  );
}

function CashClose({
  ws,
  data,
  submit,
}: {
  ws: Workspace;
  data: OfficeData;
  submit: Submit;
}) {
  const [checkId, setCheck] = useState("");
  const check = data.checks.find((c) => c.id === checkId);
  const ordered = [...data.closes].sort(
    (a, b) =>
      b.as_of.localeCompare(a.as_of) ||
      b.created_at.localeCompare(a.created_at),
  );
  const fund = protectionFund(ws);
  const latest = data.accounts.map((a) =>
    ordered.find((c) => c.account_id === a.id),
  );
  const commonDate = latest[0]?.as_of;
  const complete = !!commonDate && latest.every((c) => c?.as_of === commonDate);
  const combined = complete
    ? latest.reduce(
        (total, c) => total + cashAtClose(c!, data.checks).available,
        0,
      )
    : null;
  return (
    <>
      {section(
        "Cash available for inventory",
        <>
          <p>
            <strong>
              {combined === null
                ? "Combined buying cash awaits a same-day close for each account."
                : "Combined cash available for inventory: " +
                  money(combined) +
                  " as of " +
                  commonDate +
                  "."}
            </strong>
          </p>
          <p>
            Start with each account’s statement balance. Deduct outstanding
            printed checks, unissued obligations and cash to hold. Assign each
            obligation or reserve to the account that holds it. The reported
            claims shortfall is shown for reference and never deducted a second
            time. The claims fund currently shows {fullMoney(fund.shortfall)}{" "}
            additional funding needed.
          </p>
          <div className="table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  {[
                    "Account",
                    "Statement as of",
                    "Bank balance",
                    "Outstanding checks",
                    "Other obligations",
                    "Cash to hold",
                    "Available",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.accounts.map((a) => {
                  const close = ordered.find((c) => c.account_id === a.id);
                  const result = close && cashAtClose(close, data.checks);
                  return (
                    <tr key={a.id}>
                      <td>{a.name}</td>
                      {close && result ? (
                        <>
                          <td>{close.as_of}</td>
                          <td>{money(close.bank_cents)}</td>
                          <td>{money(result.outstanding)}</td>
                          <td>{money(close.committed_cents)}</td>
                          <td>{money(close.reserve_cents)}</td>
                          <td>{money(result.available)}</td>
                        </>
                      ) : (
                        <td colSpan={6}>No statement balance recorded</td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <form
            className="ops-form-grid"
            onSubmit={(e) =>
              submit(e, (f, id) => ({
                id,
                action: "cash_close",
                account_id: val(f, "account"),
                date: val(f, "date"),
                bank_cents: cents(f, "bank"),
                committed_cents: cents(f, "committed"),
                reserve_cents: cents(f, "reserve"),
                reference: val(f, "reference"),
              }))
            }
          >
            <label>
              Bank account
              <select name="account" defaultValue="" required>
                <option value="">Select account</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            {date("Statement as of")}
            {amount("bank", "Statement closing balance", { negative: true })}
            {amount("committed", "Upcoming obligations excluding checks", {
              zero: true,
            })}
            {amount("reserve", "Cash to hold in this account", { zero: true })}
            {reference("Statement reference")}
            <button className="btn">Record cash close</button>
          </form>
        </>,
      )}
      {section(
        "Match bank deposits and Stripe payouts",
        <>
          <form
            className="ops-form-grid"
            onSubmit={(e) =>
              submit(e, (f, id) => ({
                id,
                action: "bank_deposit",
                account_id: val(f, "account"),
                date: val(f, "date"),
                statement_cents: cents(f, "statement"),
                fees_cents: cents(f, "fees"),
                receipts: f.getAll("receipts").map(String),
                reference: val(f, "reference"),
                note: val(f, "note"),
              }))
            }
          >
            <label>
              Receiving account
              <select name="account" required defaultValue="">
                <option value="">Select account</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            {date("Statement date")}
            {amount("statement", "Net bank amount", { negative: true })}
            {amount("fees", "Processing fees", { zero: true })}
            {reference("Bank or payout reference")}
            {note()}
            <fieldset>
              <legend>Receipts included in this deposit</legend>
              {(ws.money_entries ?? [])
                .filter(
                  (r) => !data.bankItems.some((x) => x.receipt_id === r.id),
                )
                .map((r) => (
                  <label key={r.id}>
                    <input type="checkbox" name="receipts" value={r.id} />
                    {r.received_on} · {r.method} ·{" "}
                    {fullMoney(receiptSign(r) * r.amount)} ·{" "}
                    {
                      ws.sales?.find((s) => s.id === r.sale_id)?.snapshot
                        .customer.name
                    }{" "}
                    · {r.reference}
                  </label>
                ))}
            </fieldset>
            <button className="btn">Match statement deposit</button>
          </form>
          {data.bankDeposits.map((d) => (
            <p key={d.id}>
              {d.reversed_on && "Reversed · "}
              {d.deposited_on} · {d.reference} · Receipts {money(d.gross_cents)}{" "}
              · Fees {money(d.fees_cents)} · Bank {money(d.statement_cents)} ·
              Difference{" "}
              {money(d.statement_cents - (d.gross_cents - d.fees_cents))}
            </p>
          ))}
        </>,
      )}
      {section(
        "Match company checks to bank statements",
        <>
          <label>
            Company check
            <select value={checkId} onChange={(e) => setCheck(e.target.value)}>
              <option value="">Select check</option>
              {data.checks
                .filter((c) => c.status !== "voided")
                .sort((a, b) => b.check_date.localeCompare(a.check_date))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.check_number} · {c.payee} · {money(c.amount_cents)} ·{" "}
                    {c.cleared_on ? "Cleared " + c.cleared_on : c.status}
                  </option>
                ))}
            </select>
          </label>
          {check && (
            <form
              key={check.id + check.revision}
              className="ops-form-grid"
              onSubmit={(e) =>
                submit(e, (f, id) => ({
                  id,
                  action: "check_match",
                  check_id: check.id,
                  revision: check.revision,
                  date: val(f, "date") || null,
                  reference: val(f, "reference"),
                  inventory_id: val(f, "inventory") || null,
                  note: val(f, "note"),
                }))
              }
            >
              <label>
                Cleared date
                <input
                  type="date"
                  name="date"
                  disabled={check.status !== "printed"}
                  defaultValue={check.cleared_on ?? ""}
                  max={today()}
                  min={check.check_date}
                />
              </label>
              <label>
                Bank statement reference
                <input
                  name="reference"
                  maxLength={250}
                  defaultValue={check.bank_reference ?? ""}
                />
              </label>
              <label>
                Related stock
                <select
                  name="inventory"
                  defaultValue={check.linked_stock ?? ""}
                >
                  <option value="">General expense</option>
                  {ws.inventory.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.stock_number} · {v.make} {v.model}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Invoice, obligation or correction reason
                <input
                  name="note"
                  defaultValue={check.obligation ?? ""}
                  maxLength={500}
                />
              </label>
              <button className="btn">Save check reconciliation</button>
            </form>
          )}
        </>,
      )}
    </>
  );
}
function Payroll({
  ws,
  data,
  submit,
}: {
  ws: Workspace;
  data: OfficeData;
  submit: Submit;
}) {
  const [from, setFrom] = useState(today().slice(0, 7) + "-01"),
    [to, setTo] = useState(today()),
    [staff, setStaff] = useState(""),
    [kind, setKind] = useState<
      "commission" | "draw" | "bonus" | "draw_recovery"
    >("commission");
  const rows = data.payroll
    .filter((r) => r.paid_on >= from && r.paid_on <= to)
    .sort((a, b) => b.paid_on.localeCompare(a.paid_on));
  const label = (id: string) =>
    ws.staff.find((s) => s.id === id)?.name ?? "Former employee";
  const choices = (ws.commissions ?? []).filter(
    (c) =>
      c.staff_id === staff &&
      !c.pending &&
      c.amount > c.paid_amount &&
      ws.sales?.some((s) => s.id === c.sale_id && s.status === "sold"),
  );
  return section(
    "Payroll by payment date",
    <>
      <div className="business-toolbar">
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          Through
          <input
            type="date"
            value={to}
            min={from}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <button
          className="btn"
          onClick={() =>
            downloadBusinessCsv("Drive-Max-Payroll.csv", [
              ["Paid date", "Employee", "Type", "Amount", "Reference"],
              ...rows.map((r) => [
                r.paid_on,
                label(r.staff_id),
                r.kind,
                r.amount_cents / 100,
                r.reference,
              ]),
            ])
          }
        >
          Export payroll
        </button>
      </div>
      <p>
        Paid in period{" "}
        <strong>
          {money(
            rows
              .filter((r) => r.kind !== "opening")
              .reduce((n, r) => n + r.amount_cents, 0),
          )}
        </strong>
        . Legacy cumulative opening balances are shown separately.
      </p>
      <div className="table-wrap">
        <table className="ops-table">
          <thead>
            <tr>
              {["Paid on", "Employee", "Type", "Amount", "Reference"].map(
                (h) => (
                  <th key={h}>{h}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.paid_on}</td>
                <td>{label(r.staff_id)}</td>
                <td>{r.kind}</td>
                <td>{money(r.amount_cents)}</td>
                <td>{r.reference}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form
        className="ops-form-grid"
        onSubmit={(e) =>
          submit(e, (f, id) => ({
            id,
            action: "payroll",
            staff_id: staff,
            kind,
            commission_id: kind === "commission" ? val(f, "commission") : null,
            check_id: val(f, "check") || null,
            date: val(f, "date"),
            amount_cents: cents(f, "amount"),
            reference: val(f, "reference"),
            note: val(f, "note"),
          }))
        }
      >
        <label>
          Employee
          <select
            required
            value={staff}
            onChange={(e) => setStaff(e.target.value)}
          >
            <option value="">Select employee</option>
            {ws.staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="commission">Commission</option>
            <option value="draw">Draw</option>
            <option value="bonus">Volume bonus</option>
            <option value="draw_recovery">Draw recovered</option>
          </select>
        </label>
        {kind === "commission" && (
          <label>
            Earned commission
            <select key={staff} required defaultValue="" name="commission">
              <option value="">Select earned commission</option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {
                    ws.sales?.find((s) => s.id === c.sale_id)?.snapshot.customer
                      .name
                  }{" "}
                  · {c.category} · {fullMoney(c.amount - c.paid_amount)} unpaid
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Company check
          <select name="check" defaultValue="">
            <option value="">Other payroll method</option>
            {data.checks
              .filter((c) => c.status !== "voided")
              .map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.check_number} · {c.payee} · {money(c.amount_cents)}
                </option>
              ))}
          </select>
        </label>
        {date("Paid on")}
        {amount("amount", "Amount")}
        {reference("Payroll reference")}
        {note()}
        <button className="btn">Record payroll entry</button>
      </form>
    </>,
  );
}

function LenderSettlement({
  ws,
  data,
  submit,
}: {
  ws: Workspace;
  data: OfficeData;
  submit: Submit;
}) {
  const [sid, setSid] = useState(""),
    [asOf, setAsOf] = useState(today());
  const sales = (ws.sales ?? []).filter(
    (s) =>
      s.status === "sold" &&
      s.snapshot.quote?.values &&
      s.snapshot.quote.values.mode !== "cash" &&
      !isDriveMaxFinancing(s.snapshot.quote.values),
  );
  const sale = sales.find((s) => s.id === sid),
    q = sale?.snapshot.quote?.values;
  const received = (ws.money_entries ?? [])
    .filter(
      (r) => r.sale_id === sid && r.kind === "lender" && r.received_on <= asOf,
    )
    .reduce(
      (n, r) => n + (r.reversal_of ? -1 : 1) * Math.round(r.amount * 100),
      0,
    );
  return section(
    "Lender settlement reconciliation",
    <>
      <label>
        Financed sale
        <select value={sid} onChange={(e) => setSid(e.target.value)}>
          <option value="">Select sold deal</option>
          {sales.map((s) => (
            <option key={s.id} value={s.id}>
              {s.snapshot.customer.name} · {s.snapshot.quote?.vehicle} ·{" "}
              {s.sold_on}
            </option>
          ))}
        </select>
      </label>
      {sale && q && (
        <form
          key={sid}
          className="ops-form-grid"
          onSubmit={(e) =>
            submit(e, (f, id) => ({
              id,
              action: "funding_settlement",
              sale_id: sale.id,
              revision: sale.revision,
              date: asOf,
              principal_cents: cents(f, "principal"),
              reserve_cents: cents(f, "reserve"),
              fees_cents: cents(f, "fees"),
              reference: val(f, "reference"),
              note: val(f, "note"),
            }))
          }
        >
          <p>
            Enter the lender’s cumulative settlement figures for this deal.
            These update expected lender funds, actual reserve, fees and earned
            commissions. Recorded receipts stay intact.
          </p>
          <label>
            Through
            <input
              type="date"
              required
              min={sale.sold_on}
              max={today()}
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
            />
          </label>
          <label>
            Approved principal
            <input
              type="number"
              name="principal"
              required
              step=".01"
              min="0"
              defaultValue={Math.max(0, calculateQuote(q).balance)}
            />
          </label>
          <label>
            Confirmed reserve
            <input
              type="number"
              name="reserve"
              required
              min="0"
              step=".01"
              defaultValue={sale.accounting.finance_reserve || 0}
            />
          </label>
          <label>
            Lender fees and discounts
            <input
              type="number"
              name="fees"
              required
              min="0"
              step=".01"
              defaultValue={sale.accounting.lender_fees || 0}
            />
          </label>
          {reference("Settlement statement reference")}
          {note()}
          <p>
            Recorded lender receipts through {asOf}:{" "}
            <strong>{money(received)}</strong>.{" "}
            <a
              href={
                "/?view=money-owed&opportunity=" +
                encodeURIComponent(sale.opportunity_id)
              }
            >
              Open deal receipts
            </a>
          </p>
          <button className="btn">Confirm lender settlement</button>
        </form>
      )}
      {data.settlements
        .filter((x) => x.sale_id === sid)
        .map((x) => (
          <p key={x.id}>
            {x.as_of} · {x.reference} · Expected{" "}
            {money(x.principal_cents + x.reserve_cents - x.fees_cents)} ·
            Received {money(x.received_cents)} · Variance{" "}
            {money(
              x.received_cents -
                x.principal_cents -
                x.reserve_cents +
                x.fees_cents,
            )}{" "}
            {x.note}
          </p>
        ))}
    </>,
  );
}

function OfficeCorrection({
  data,
  submit,
}: {
  data: OfficeData;
  submit: Submit;
}) {
  const [kind, setKind] = useState<"bank_deposit" | "payroll">("bank_deposit");
  const choices =
    kind === "bank_deposit"
      ? data.bankDeposits
          .filter((d) => !d.reversed_on)
          .map((d) => ({
            id: d.id,
            label:
              d.deposited_on +
              " · " +
              d.reference +
              " · " +
              money(d.statement_cents),
          }))
      : data.payroll
          .filter(
            (r) =>
              r.kind !== "opening" &&
              r.kind !== "correction" &&
              !data.payroll.some((t) => t.reversal_of === r.id),
          )
          .map((r) => ({
            id: r.id,
            label:
              r.paid_on + " · " + r.reference + " · " + money(r.amount_cents),
          }));
  return section(
    "Correct a bank match or payroll entry",
    <form
      className="ops-form-grid"
      onSubmit={(e) =>
        submit(e, (f, id) => ({
          id,
          action: "undo_office_entry",
          kind,
          original_id: val(f, "original"),
          date: val(f, "date"),
          note: val(f, "note"),
        }))
      }
    >
      <label>
        Type
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          <option value="bank_deposit">Bank deposit match</option>
          <option value="payroll">Payroll entry</option>
        </select>
      </label>
      <label>
        Original entry
        <select key={kind} name="original" required defaultValue="">
          <option value="">Select an entry</option>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      {date("Correction date")}
      {note(true)}
      <button className="btn">Record correction</button>
    </form>,
  );
}
