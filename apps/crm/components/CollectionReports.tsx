"use client";

import { useMemo, useState } from "react";
import { addDays, addMonths, fullMoney } from "../lib/model";
import { collectionReport, type CollectionAccount } from "../lib/collections";

type Period = "today" | "month" | "lastMonth" | "quarter" | "year" | "custom";
const choices: { id: Period; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "month", label: "Month to date" },
  { id: "lastMonth", label: "Last month" },
  { id: "quarter", label: "Quarter to date" },
  { id: "year", label: "Year to date" },
  { id: "custom", label: "Custom" },
];

function periodDates(period: Period, today: string) {
  const monthStart = today.slice(0, 7) + "-01";
  if (period === "today") return { from: today, to: today };
  if (period === "lastMonth")
    return { from: addMonths(monthStart, -1), to: addDays(monthStart, -1) };
  if (period === "year")
    return { from: today.slice(0, 4) + "-01-01", to: today };
  if (period === "quarter")
    return {
      from: addMonths(monthStart, -((Number(today.slice(5, 7)) - 1) % 3)),
      to: today,
    };
  return { from: monthStart, to: today };
}

export function CollectionReports({
  accounts,
  today,
}: {
  accounts: CollectionAccount[];
  today: string;
}) {
  const [period, setPeriod] = useState<Period>("month");
  const [custom, setCustom] = useState(() => periodDates("month", today));
  const range = period === "custom" ? custom : periodDates(period, today);
  const { from, to } = range;
  const valid = Boolean(from && to && from <= to && to <= today);
  const report = useMemo(
    () => (valid ? collectionReport(accounts, from, to) : null),
    [accounts, from, to, valid],
  );
  return (
    <section className="col-card col-reports">
      <div className="col-section-head">
        <div>
          <h3>Portfolio reports</h3>
          <p>
            Choose a period to review cash activity and the closing portfolio
            balance.
          </p>
        </div>
      </div>
      <div className="col-periods" aria-label="Report period">
        {choices.map((choice) => (
          <button
            type="button"
            key={choice.id}
            aria-pressed={choice.id === period}
            onClick={() => {
              if (choice.id === "custom" && period !== "custom")
                setCustom(range);
              setPeriod(choice.id);
            }}
          >
            {choice.label}
          </button>
        ))}
      </div>
      <div className="col-filters col-range">
        <label>
          From{" "}
          <input
            type="date"
            value={from}
            max={to || today}
            onChange={(e) => {
              setCustom({ from: e.target.value, to });
              setPeriod("custom");
            }}
          />
        </label>
        <label>
          Through{" "}
          <input
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(e) => {
              setCustom({ from, to: e.target.value });
              setPeriod("custom");
            }}
          />
        </label>
      </div>
      {!report ? (
        <p className="col-error" role="alert">
          Choose a start date and an end date in order, through today.
        </p>
      ) : (
        <>
          <h4>Activity during the period</h4>
          <dl className="col-stats">
            <div>
              <dt>Original scheduled payments</dt>
              <dd>{fullMoney(report.scheduledDue)}</dd>
            </div>
            <div>
              <dt>Net payments collected</dt>
              <dd>{fullMoney(report.paymentsCollected)}</dd>
            </div>
            <div>
              <dt>Principal collected</dt>
              <dd>{fullMoney(report.principalCollected)}</dd>
            </div>
            <div>
              <dt>Interest collected</dt>
              <dd>{fullMoney(report.interestCollected)}</dd>
            </div>
            <div>
              <dt>Cash down collected</dt>
              <dd>{fullMoney(report.cashDownCollected)}</dd>
              {report.missingCashDownCount > 0 && (
                <small>
                  Excludes {report.missingCashDownCount} with unverified cash
                  down
                </small>
              )}
            </div>
          </dl>
          {(report.unwoundInPeriod > 0 ||
            report.unallocatedAfterUnwind !== 0) && (
            <p className="col-footnote">
              {report.unwoundInPeriod} contract(s) unwound during the period.
              Net receipts and returns dated after unwind totaled{" "}
              {fullMoney(report.unallocatedAfterUnwind)} and are unallocated to
              principal and interest. Only recorded transactions are included.
            </p>
          )}
          <h4>Balances at the end of the period</h4>
          <dl className="col-stats">
            <div>
              <dt>Outstanding principal</dt>
              <dd>{fullMoney(report.portfolioBalance)}</dd>
            </div>
            <div>
              <dt>Outstanding payments due</dt>
              <dd>{fullMoney(report.outstandingDue)}</dd>
            </div>
            <div>
              <dt>Past-due amount</dt>
              <dd>{fullMoney(report.pastDue)}</dd>
            </div>
            <div>
              <dt>Accrued unpaid interest</dt>
              <dd>{fullMoney(report.accruedInterest)}</dd>
            </div>
            <div>
              <dt>Active accounts</dt>
              <dd>{report.activeAccounts}</dd>
            </div>
            <div>
              <dt>Past-due accounts</dt>
              <dd>{report.overdueAccounts}</dd>
            </div>
            <div>
              <dt>Paid-off accounts</dt>
              <dd>{report.paidAccounts}</dd>
            </div>
          </dl>
          <p className="col-footnote">
            Past-due amounts include unpaid installments in their grace period.
            Net payments include dated receipts and reversals. Unwound sales
            contribute to closing balances only while their contracts were
            active.
          </p>
        </>
      )}
    </section>
  );
}
