"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChartNoAxesCombined,
  List,
  RefreshCw,
  Search,
} from "lucide-react";
import { canManage, dayKey, fullMoney, type Workspace } from "../lib/model";
import { serviceAccount, type CollectionBalance } from "../lib/collections";
import type { CollectionFeed, PortfolioAccount } from "../lib/collection-feed";
import { CollectionsChargeButton } from "./collections-card-controls";
import { CollectionAccountPanel } from "./CollectionAccountPanel";
import { CollectionReports } from "./CollectionReports";
import { Empty, SectionTitle } from "./ui";

import { AccountStatus, collectionDate } from "./collection-format";

function Margin({ value }: { value: number | null }) {
  if (value === null) return <span className="col-sub">Incomplete basis</span>;
  return (
    <span className={value < 0 ? "col-negative" : "col-positive"}>
      {value > 0 ? "+" : ""}
      {fullMoney(value)}
    </span>
  );
}

type Page = "portfolio" | "due" | "reports";
type Row = { account: PortfolioAccount; balance: CollectionBalance };
const sections = [
  { id: "portfolio", name: "Portfolio", icon: List },
  { id: "due", name: "Payments due", icon: CalendarDays },
  { id: "reports", name: "Reports", icon: ChartNoAxesCombined },
] as const;

function FinancedAccounts({
  rows,
  queue,
  onOpen,
  onChanged,
  demo,
  refreshRequired,
  debitApproved,
}: {
  rows: Row[];
  queue: boolean;
  onOpen: (id: string) => void;
  onChanged: (message?: string) => void;
  demo: boolean;
  refreshRequired: boolean;
  debitApproved?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const query = search.trim().toLowerCase();
  const visible = rows.filter(({ account, balance }) => {
    const text = [
      account.buyerName,
      account.vehicleName,
      account.stockNumber,
      account.vin,
    ]
      .join(" ")
      .toLowerCase();
    return (
      text.includes(query) &&
      (filter === "all" ||
        (filter === "past" && balance.daysPastDue > 0 && balance.due > 0) ||
        (filter === "today" && balance.dueToday > 0) ||
        (filter === "current" && balance.status === "current") ||
        (filter === "hold" && account.hold) ||
        (filter === "paid" && balance.status === "paid"))
    );
  });
  const title = queue ? "Payment queue" : "Financed accounts";
  return (
    <section className="col-card">
      <div className="col-section-head">
        <div>
          <h3>{title}</h3>
          <p>
            {queue
              ? "Charge one authorized debit installment on its due date. Open past-due accounts to arrange payment."
              : "Drive Max retail installment accounts, including paid-off contracts."}
          </p>
        </div>
        <span className="col-count">
          {visible.length} {visible.length === 1 ? "account" : "accounts"}
        </span>
      </div>
      <div className="col-filters">
        <label className="col-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search financed accounts"
            placeholder="Buyer, vehicle, stock or VIN"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Show{" "}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">{queue ? "All due" : "All accounts"}</option>
            <option value="today">Due today</option>
            <option value="past">Past due</option>
            <option value="hold">On hold</option>
            {!queue && (
              <>
                <option value="current">Current</option>
                <option value="paid">Paid off</option>
              </>
            )}
          </select>
        </label>
      </div>
      {queue && !demo && debitApproved === false && (
        <p className="col-notice col-warning">
          Stored debit repayments require Stripe approval for this dealership’s
          vehicle financing. Contact Stripe about the account’s repayment
          approval before enrolling cards.
        </p>
      )}
      {visible.length === 0 ? (
        <Empty
          title={
            rows.length
              ? "No matching accounts"
              : queue
                ? "No payments due"
                : "No financed accounts yet"
          }
          body={
            rows.length
              ? "Try a different search or status."
              : queue
                ? "Installments appear here on their due date and stay until settled."
                : "Completed in-house sales appear here once their issued contract and servicing figures are available."
          }
        />
      ) : (
        <div className="col-table-wrap">
          <table className="col-table">
            <thead>
              <tr>
                <th scope="col">Borrower / vehicle</th>
                <th scope="col">Status</th>
                <th scope="col">{queue ? "Oldest due" : "Principal"}</th>
                <th scope="col">Amount due</th>
                <th scope="col">
                  {queue ? "Collect payment" : "± Break-even"}
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ account, balance }) => (
                <tr key={account.id}>
                  <td>
                    <button
                      type="button"
                      className="col-account-link"
                      onClick={() => onOpen(account.id)}
                    >
                      {account.buyerName}
                    </button>
                    <small>
                      {account.vehicleName}
                      {account.stockNumber ? ` · #${account.stockNumber}` : ""}
                    </small>
                  </td>
                  <td data-label="Status">
                    <span>
                      <AccountStatus balance={balance} />
                      {account.hold && <small>Collection hold</small>}
                    </span>
                  </td>
                  <td data-label={queue ? "Oldest due" : "Principal"}>
                    {queue
                      ? collectionDate(
                          balance.installments.find((i) => i.outstanding > 0)
                            ?.dueDate,
                        )
                      : fullMoney(balance.principal)}
                  </td>
                  <td data-label="Amount due">{fullMoney(balance.due)}</td>
                  <td data-label={queue ? "Charge" : "± Break-even"}>
                    {queue ? (
                      <QueueAction
                        account={account}
                        balance={balance}
                        demo={demo}
                        disabled={refreshRequired}
                        approved={debitApproved}
                        onOpen={onOpen}
                        onChanged={onChanged}
                      />
                    ) : (
                      <Margin value={balance.breakEven} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!queue && (
        <p className="col-footnote">
          Break-even is actual cash down plus payments applied to the contract,
          less vehicle cost. A negative amount is the cost still to recover.
        </p>
      )}
    </section>
  );
}

function QueueAction({
  account,
  balance,
  demo,
  disabled,
  approved,
  onOpen,
  onChanged,
}: {
  account: PortfolioAccount;
  balance: CollectionBalance;
  demo: boolean;
  disabled: boolean;
  approved?: boolean;
  onOpen: (id: string) => void;
  onChanged: (message?: string) => void;
}) {
  if (account.hold) return <span className="col-sub">On hold</span>;
  if (account.cardPending)
    return (
      <button className="col-link" onClick={() => onOpen(account.id)}>
        Review pending payment
      </button>
    );
  if (account.receipts.length)
    return (
      <button className="col-link" onClick={() => onOpen(account.id)}>
        Match receipts
      </button>
    );
  if (
    account.cashDownCollected === null ||
    account.cashDownCollected !== account.contractCashDown
  )
    return (
      <button className="col-link" onClick={() => onOpen(account.id)}>
        Review cash down
      </button>
    );
  if (balance.pastDue > 0 || balance.dueToday <= 0)
    return (
      <button className="col-link" onClick={() => onOpen(account.id)}>
        Arrange payment
      </button>
    );
  if (approved === false)
    return <span className="col-sub">Stripe approval pending</span>;
  const scheduled =
    balance.installments.find(
      (installment) => installment.dueDate === balance.asOf,
    )?.scheduled ?? 0;
  const amountCents = Math.round(100 * Math.min(balance.dueToday, scheduled));
  if (amountCents < 50 || amountCents > 99999999)
    return (
      <button className="col-link" onClick={() => onOpen(account.id)}>
        Arrange payment
      </button>
    );
  return (
    <fieldset className="col-charge" disabled={disabled}>
      <CollectionsChargeButton
        accountId={account.id}
        amountCents={amountCents}
        dueDate={balance.asOf}
        revision={account.revision}
        demo={demo}
        onChanged={(message) =>
          onChanged(message ? `${account.buyerName} · ${message}` : undefined)
        }
      />
    </fieldset>
  );
}

export function CollectionsWorkspace({
  ws,
  demo = false,
}: {
  ws: Workspace;
  demo?: boolean;
}) {
  const allowed = canManage(ws.member.role);
  const [feed, setFeed] = useState<CollectionFeed | null>(() =>
    demo
      ? {
          today: dayKey(),
          accounts: [],
          historical: [],
          exceptions: [],
          debitApproved: false,
        }
      : null,
  );
  const [page, setPage] = useState<Page>("portfolio");
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(!demo);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const request = useRef(0);
  const refresh = useCallback(async () => {
    if (!allowed || demo) return;
    const order = ++request.current;
    setLoading(true);
    try {
      const response = await fetch("/api/collections", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) {
        if (
          (response.status === 401 || response.status === 403) &&
          order === request.current
        ) {
          setFeed(null);
          setOpenId(null);
          setMessage("");
        }
        throw new Error(payload.error || "Could not load Collections.");
      }
      if (order !== request.current) return;
      setFeed(payload);
      setError("");
    } catch (cause) {
      if (order === request.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not load Collections.",
        );
    } finally {
      if (order === request.current) setLoading(false);
    }
  }, [allowed, demo]);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      ++request.current;
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);
  const feedDay = feed?.today;
  useEffect(() => {
    if (!feedDay || demo || !allowed) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && dayKey() !== feedDay)
        void refresh();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [feedDay, demo, allowed, refresh]);
  const onChanged = useCallback(
    (notice?: string) => {
      if (notice) setMessage(notice);
      return refresh();
    },
    [refresh],
  );
  const rows = useMemo(
    () =>
      (feed?.accounts ?? [])
        .map((account) => ({
          account,
          balance: serviceAccount(account, feed!.today),
        }))
        .sort(
          (a, b) =>
            b.balance.daysPastDue - a.balance.daysPastDue ||
            a.account.buyerName.localeCompare(b.account.buyerName),
        ),
    [feed],
  );
  if (!allowed) return null;
  const due = rows
    .filter((row) => row.balance.due > 0)
    .sort(
      (a, b) => Number(a.balance.pastDue > 0) - Number(b.balance.pastDue > 0),
    );
  const selected = rows.find((row) => row.account.id === openId);
  const principal = rows.reduce((sum, r) => sum + r.balance.principal, 0);
  const amountDue = due.reduce((sum, r) => sum + r.balance.due, 0);
  return (
    <div className="col-workspace">
      <SectionTitle
        title="Collections"
        subtitle={
          feed
            ? `Drive Max vehicle financing · ${collectionDate(feed.today)}`
            : "Drive Max vehicle financing"
        }
        action={
          !demo && (
            <button
              className="btn small"
              disabled={loading}
              onClick={() => void refresh()}
            >
              <RefreshCw size={15} />
              Refresh
            </button>
          )
        }
      />
      {demo && (
        <p className="col-notice">
          Demo workspace. Sign in to view and service financed accounts.
        </p>
      )}
      {error && (
        <p className="col-notice col-error" role="alert">
          {error}
          {feed ? " Refresh before recording or charging a payment." : ""}
        </p>
      )}
      {message && (
        <div className="col-notice" role="status">
          {message}
          <button
            type="button"
            className="col-link"
            onClick={() => setMessage("")}
          >
            Dismiss
          </button>
        </div>
      )}
      {!feed ? (
        <div className="col-card">
          <p role="status">
            {loading ? "Loading financed accounts…" : "Portfolio unavailable."}
          </p>
        </div>
      ) : (
        <>
          <div className="col-overview">
            <div>
              <span>Portfolio principal</span>
              <strong>{fullMoney(principal)}</strong>
            </div>
            <div>
              <span>Payments due through today</span>
              <strong>{fullMoney(amountDue)}</strong>
            </div>
            <div>
              <span>Accounts with a payment due</span>
              <strong>{due.length}</strong>
            </div>
          </div>
          <nav className="col-nav" aria-label="Collections sections">
            {sections.map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                aria-current={page === id ? "page" : undefined}
                onClick={() => setPage(id)}
              >
                <Icon size={16} />
                {name}
                {id === "due" && <span>{due.length}</span>}
              </button>
            ))}
          </nav>
          {feed.exceptions.length > 0 && (
            <details className="col-notice col-exceptions">
              <summary>
                {feed.exceptions.length} financed{" "}
                {feed.exceptions.length === 1 ? "deal needs" : "deals need"}{" "}
                review before servicing
              </summary>
              <p>
                These deals are excluded from balances, reports, and payment
                actions until the issue is resolved.
              </p>
              <ul>
                {feed.exceptions.map((x) => (
                  <li key={x.id}>
                    <strong>{x.buyerName}</strong> · {x.vehicleName} —{" "}
                    {x.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {page === "reports" ? (
            <CollectionReports
              accounts={[...feed.accounts, ...(feed.historical ?? [])]}
              today={feed.today}
            />
          ) : (
            <FinancedAccounts
              key={page}
              rows={page === "due" ? due : rows}
              queue={page === "due"}
              onOpen={(id) => {
                setOpenId(id);
                setMessage("");
              }}
              demo={demo}
              debitApproved={feed.debitApproved}
              refreshRequired={Boolean(error) || loading}
              onChanged={onChanged}
            />
          )}
          {selected && (
            <CollectionAccountPanel
              key={selected.account.id}
              account={selected.account}
              balance={selected.balance}
              today={feed.today}
              demo={demo}
              disabled={Boolean(error) || loading}
              onChanged={onChanged}
              onClose={() => setOpenId(null)}
            />
          )}
        </>
      )}
    </div>
  );
}
