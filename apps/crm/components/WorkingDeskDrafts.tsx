"use client";
import { useEffect, useState } from "react";
import { opportunityOpen, type Workspace } from "../lib/model";
import { tabDeskDraftKeys } from "./useDeskDraft";

export function WorkingDeskDrafts({
  ws,
  demo,
  onResume,
}: {
  ws: Workspace;
  demo: boolean;
  onResume: (key: string) => void;
}) {
  const scope = ws.org.id + "/" + ws.member.id;
  const [local, setLocal] = useState<string[]>([]);
  const [remote, setRemote] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let sequence = 0;
    async function refresh() {
      const current = ++sequence;
      setLocal(tabDeskDraftKeys(scope, demo));
      if (demo) return;
      try {
        const res = await fetch("/api/desk-drafts", {
          cache: "no-store",
          signal: controller.signal,
          headers: { "x-desk-draft-scope": scope },
        });
        if (current !== sequence || controller.signal.aborted) return;
        if (res.status === 401 || res.status === 403) {
          setLocal([]);
          setRemote([]);
          setError("Sign in with Desking access to see your drafts.");
          return;
        }
        if (!res.ok) throw new Error();
        const { keys } = await res.json();
        if (!Array.isArray(keys) || keys.some((key) => typeof key !== "string"))
          throw new Error();
        if (current === sequence && !controller.signal.aborted) {
          setRemote(keys);
          setError("");
        }
      } catch {
        if (current === sequence && !controller.signal.aborted)
          setError("Could not refresh your saved working drafts.");
      }
    }
    void refresh();
    window.addEventListener("desk-draft-list-change", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("desk-draft-list-change", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [scope, demo, retry]);
  const deals = new Map(
    ws.opportunities.filter(opportunityOpen).map((o) => [o.id, o]),
  );
  const buyers = new Map(ws.customers.map((c) => [c.id, c.name]));
  const drafts = [...new Set([...local, ...remote])].filter(
    (key) => key === "quick" || deals.has(key),
  );
  if (!drafts.length && !error) return null;
  return (
    <section className="panel" aria-label="Your working drafts">
      <div className="section-heading">
        <h2>Your working drafts</h2>
      </div>
      {error && (
        <p role="status">
          {error}{" "}
          <button
            type="button"
            className="text-btn"
            onClick={() => setRetry((n) => n + 1)}
          >
            Retry
          </button>
        </p>
      )}
      {drafts.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Vehicle</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {drafts.map((key) => {
                const deal = deals.get(key);
                const buyer = deal
                  ? buyers.get(deal.customer_id) || "Customer"
                  : "Quick quote";
                return (
                  <tr key={key}>
                    <td>{buyer}</td>
                    <td>{deal?.vehicle_interest || deal?.title || "—"}</td>
                    <td>
                      <button
                        type="button"
                        className="btn small"
                        aria-label={`Resume ${buyer} draft`}
                        onClick={() => onResume(key)}
                      >
                        Resume
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
