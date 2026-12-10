"use client";
import { useState } from "react";
import type { DealFile } from "../lib/sales-work";
export function InspectionBundle({
  opportunity,
  files,
  demo,
}: {
  opportunity: string;
  files: DealFile[];
  demo: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <div>
      <button
        type="button"
        className="btn small"
        disabled={
          busy || demo || !files.some((f) => f.opportunity_id === opportunity)
        }
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const { inspectionDownload } = await import(
              "../lib/deal-inspection"
            );
            await inspectionDownload(opportunity, files);
          } catch (e) {
            setError(e instanceof Error ? e.message : "Unable to export.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Preparing originals…" : "Download deal inspection bundle"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
