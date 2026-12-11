"use client";
import { useSettingsEdits } from "./useSettingsEdits";
import { useState } from "react";
import { canManage, type Workspace } from "../lib/model";
const defaults: ([string, string] | null)[] = [
  null,
  ["09:00", "17:00"],
  ["09:00", "17:00"],
  ["09:00", "17:00"],
  ["09:00", "17:00"],
  ["12:00", "16:00"],
  null,
];
export type HoursSaved = (hours: NonNullable<Workspace["org"]["staffed_hours"]>, revision: number) => void;
export function StaffedHours({ ws, demo, onSaved }: { ws: Workspace; demo: boolean; onSaved?: HoursSaved }) {
  const [hours, setHours] = useState(ws.org.staffed_hours ?? defaults),
    [revision, setRevision] = useState(ws.org.staffed_hours_revision ?? 0),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState("");
  const [savedHours, setSavedHours] = useState(hours);
  useSettingsEdits(JSON.stringify(hours) !== JSON.stringify(savedHours));
  const manager = canManage(ws.member.role);
  function change(day: number, slot: [string, string] | null) {
    setHours((today) => today.map((v, i) => (i === day ? slot : v)));
    setStatus("");
  }
  async function save() {
    setBusy(true);
    try {
      if (
        !hours.some(Boolean) ||
        hours.some((s) => s && (!s[0] || !s[1] || s[0] >= s[1]))
      )
        throw Error("Select staffed days with a closing time after opening.");
      let nextRevision = revision + 1;
      if (!demo) {
        const response = await fetch("/api/staffed-hours", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hours, revision }),
        });
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        nextRevision = result.revision;
      }
      setRevision(nextRevision);
      setSavedHours(hours);
      onSaved?.(hours, nextRevision);
      setStatus(
        demo
          ? "Demo schedule updated for this session."
          : "Staffed hours saved.",
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not save schedule");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>Staffed follow-up hours · Eastern</summary>
      <div className="modal-form">
        {[
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
          "Sunday",
        ].map((day, i) => (
          <div className="ops-actions" key={day}>
            <label>
              <input
                type="checkbox"
                disabled={!manager || busy}
                checked={!!hours[i]}
                onChange={(e) =>
                  change(i, e.target.checked ? ["09:00", "17:00"] : null)
                }
              />{" "}
              {day}
            </label>
            {hours[i] ? (
              <>
                <input
                  aria-label={day + " start"}
                  type="time"
                  disabled={!manager || busy}
                  value={hours[i][0]}
                  onChange={(e) => change(i, [e.target.value, hours[i]![1]])}
                />
                <input
                  aria-label={day + " end"}
                  type="time"
                  disabled={!manager || busy}
                  value={hours[i][1]}
                  onChange={(e) => change(i, [hours[i]![0], e.target.value])}
                />
              </>
            ) : (
              <span>Appointment only / unstaffed</span>
            )}
          </div>
        ))}
        {manager && (
          <button className="btn" onClick={() => void save()} disabled={busy}>
            Save staffed hours
          </button>
        )}
        {status && <p role="status">{status}</p>}
      </div>
    </details>
  );
}
