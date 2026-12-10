"use client";
import { useEffect, useMemo, useState } from "react";
import { canManage, dayKey, fullMoney, type Workspace } from "../lib/model";
import type { OfficeData } from "../lib/business-office";
import {
  scoreValue,
  weeklyScorecard,
  type ScoreLink,
} from "../lib/weekly-scorecard";

export function WeeklyScorecard({
  ws,
  demo,
  onOpen,
}: {
  ws: Workspace;
  demo: boolean;
  onOpen: (link: ScoreLink) => void;
}) {
  const [expanded, setExpanded] = useState(false),
    [selected, setSelected] = useState(""),
    [office, setOffice] = useState<OfficeData | null>(null),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const today = dayKey(),
    authorized = canManage(ws.member.role);
  useEffect(() => {
    if (!expanded || demo || !authorized) return;
    const ctrl = new AbortController();
    setOffice(null);
    setError("");
    (async () => {
      try {
        const response = await fetch("/api/business-office", {
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (!response.ok) throw Error();
        const result: OfficeData = await response.json();
        if (!ctrl.signal.aborted) setOffice(result);
      } catch {
        if (!ctrl.signal.aborted)
          setError("Business office data could not be read.");
      }
    })();
    return () => ctrl.abort();
  }, [expanded, demo, authorized, attempt, ws.org.id]);
  const measures = useMemo(
    () => (expanded ? weeklyScorecard(ws, office, today) : []),
    [expanded, ws, office, today],
  );
  const chosen = measures.find((m) => m.id === selected);
  if (!authorized) return null;
  return (
    <details
      className="weekly-scorecard today-extra"
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>Weekly operating scorecard</summary>
      {expanded && (
        <>
          <p>
            Open exceptions as of {today}, Eastern. Recon compares current
            posted costs with estimates on stock acquired, estimated or costed
            in the last seven calendar days.
          </p>
          {demo && (
            <p className="work-note">
              This sample workspace has no bank or card data.
            </p>
          )}
          {!demo && (
            <div className="ops-actions">
              {error && <p role="alert">{error}</p>}
              <button
                className="btn small"
                onClick={() => setAttempt((a) => a + 1)}
              >
                Refresh office figures
              </button>
            </div>
          )}
          <div className="score-measures">
            {measures.map((m) => (
              <button
                key={m.id}
                className="score-measure"
                aria-pressed={selected === m.id}
                onClick={() => setSelected(m.id)}
              >
                <span>{m.title}</span>
                <strong>
                  {!demo &&
                  !office &&
                  !error &&
                  (m.id === "deposits" || m.id === "cash")
                    ? "Loading…"
                    : scoreValue(m)}
                </strong>
                <small>{m.period}</small>
              </button>
            ))}
          </div>
          {chosen && (
            <section className="score-detail" aria-label={chosen.title}>
              <h3>{chosen.title}</h3>
              <p>
                {chosen.period}
                {chosen.rows ? " · " + chosen.rows.length + " records" : ""}
              </p>
              {chosen.note && <p>{chosen.note}</p>}
              {!chosen.rows ? (
                <p>This data source is unavailable.</p>
              ) : !chosen.rows.length ? (
                <p>No matching records.</p>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Record</th>
                        <th>Details</th>
                        <th>Owner</th>
                        <th>Date</th>
                        {chosen.dollars && <th>Amount</th>}
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {chosen.rows.map((r) => (
                        <tr key={r.id}>
                          <td>{r.name}</td>
                          <td>{r.detail}</td>
                          <td>{r.owner}</td>
                          <td>{r.date}</td>
                          {chosen.dollars && (
                            <td>
                              {r.amount == null
                                ? "Needs review"
                                : fullMoney(r.amount)}
                            </td>
                          )}
                          <td>
                            <button
                              className="btn small"
                              onClick={() => onOpen(r.link)}
                            >
                              Open
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </details>
  );
}
