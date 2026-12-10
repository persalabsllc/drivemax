"use client";
import { useState } from "react";
import type { Activity } from "../lib/model";
export function RepeatInquiryReview({
  activity,
  onReviewed,
}: {
  activity: Activity;
  onReviewed: (id: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function review(split: boolean) {
    setBusy(true);
    try {
      const response = await fetch("/api/repeat-inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: activity.repeat_inquiry_id, split }),
      });
      const r = await response.json();
      if (!response.ok) throw Error(r.error);
      await onReviewed(r.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not review inquiry");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ops-connection">
      <strong>Repeat website inquiry for this vehicle</strong>
      <small>
        {new Date(activity.created_at).toLocaleString("en-US", {
          timeZone: "America/New_York",
        })}{" "}
        · {activity.body.split("\n")[0]}
      </small>
      <div className="ops-actions">
        <button
          className="btn small"
          disabled={busy}
          onClick={() => void review(false)}
        >
          Keep with this deal
        </button>
        <button
          className="btn small"
          disabled={busy}
          onClick={() => void review(true)}
        >
          Open separate opportunity
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
