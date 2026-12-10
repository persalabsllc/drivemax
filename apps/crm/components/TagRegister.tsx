"use client";
import { useState, useEffect } from "react";
import type { TempTag } from "../lib/title-clerk";
import { dayKey } from "../lib/model";
import {
  tagNumbers,
  demoTagStock as demoStock,
  type StockTag,
} from "../lib/tag-register";
export default function TagRegister({
  demo,
  tags,
}: {
  demo: boolean;
  tags: TempTag[];
}) {
  const [items, setItems] = useState<StockTag[]>([]),
    [action, setAction] = useState("receive"),
    [first, setFirst] = useState(""),
    [last, setLast] = useState(""),
    [date, setDate] = useState(dayKey),
    [note, setNote] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState("");
  async function reload() {
    if (demo) {
      setItems(Array.from(demoStock.values()));
      return;
    }
    const r = await fetch("/api/tag-register", { cache: "no-store" }),
      v = await r.json();
    if (!r.ok) throw Error(v.error);
    setItems(v.items);
  }
  useEffect(() => {
    void reload().catch((e) => setError(e.message));
  }, [demo, tags]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const serials = tagNumbers(first, last);
      if (action === "void" && note.trim().length < 3)
        throw Error("Enter a void reason.");
      if (demo) {
        if (date > dayKey()) throw Error("Choose a date on or before today.");
        if (
          serials.some((n) =>
            action === "receive"
              ? demoStock.has(n)
              : demoStock.get(n)?.state !== "on_hand",
          )
        )
          throw Error("A tag has already been received or is unavailable.");
        serials.forEach((n) => {
          const old = demoStock.get(n);
          demoStock.set(n, {
            id: old?.id ?? crypto.randomUUID(),
            number: n,
            received_on: old?.received_on ?? date,
            state: action === "receive" ? "on_hand" : "void",
            case_id: null,
            note: old?.note ?? note,
            voided_on: action === "void" ? date : null,
            void_reason: action === "void" ? note : "",
          });
        });
      } else {
        const r = await fetch("/api/tag-register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, first, last, date, note }),
          }),
          v = await r.json();
        if (!r.ok) throw Error(v.error);
      }
      await reload();
      setFirst("");
      setLast("");
      setNote("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to update tag stock.");
    } finally {
      setBusy(false);
    }
  }
  const detailed = items.map((i) => ({
    ...i,
    issued: tags.find((t) => t.number.replaceAll("-", "") === i.number),
  }));
  function download() {
    const csv = (v: string) =>
      '"' + v.replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"';
    const rows = [
      [
        "Serial",
        "Received",
        "Status",
        "Issued",
        "Expires",
        "Case",
        "Receipt note",
        "Voided",
        "Void reason",
      ],
      ...detailed.map((t) => [
        t.number,
        t.received_on ?? "",
        t.state,
        t.issued?.issued_on ?? "",
        t.issued?.expires_on ?? "",
        t.case_id ?? "",
        t.note,
        t.voided_on ?? "",
        t.void_reason ?? "",
      ]),
    ];
    const url = URL.createObjectURL(
        new Blob([rows.map((row) => row.map(csv).join(",")).join("\r\n")], {
          type: "text/csv",
        }),
      ),
      a = document.createElement("a");
    a.href = url;
    a.download = "Drive-Max-Tag-Register.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="tc-panel">
      <h3>Temporary tag stock register</h3>
      <p>
        {items.filter((t) => t.state === "on_hand").length} on hand ·{" "}
        {items.filter((t) => t.state === "issued").length} issued ·{" "}
        {items.filter((t) => t.state === "void").length} void
      </p>
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          Action
          <select
            aria-label="Tag register action"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="receive">Receive serials</option>
            <option value="void">Void unused serials</option>
          </select>
        </label>
        <label>
          First serial
          <input
            value={first}
            required
            maxLength={40}
            onChange={(e) => setFirst(e.target.value)}
          />
        </label>
        <label>
          Last serial, for a book
          <input
            value={last}
            maxLength={40}
            onChange={(e) => setLast(e.target.value)}
          />
        </label>
        <label>
          Date
          <input
            type="date"
            required
            value={date}
            max={dayKey()}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label>
          {action === "void" ? "Void reason" : "Receipt reference"}
          <input
            required={action === "void"}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <button className="btn small" disabled={busy}>
          {action === "void" ? "Record void" : "Receive into stock"}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>Inspect stock and issuance</summary>
        <input
          aria-label="Find tag serial"
          placeholder="Find serial"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button type="button" className="btn small" onClick={download}>
          Export complete register
        </button>
        <table>
          <thead>
            <tr>
              <th>Serial</th>
              <th>Received</th>
              <th>Status</th>
              <th>Issued</th>
            </tr>
          </thead>
          <tbody>
            {detailed
              .filter((t) => t.number.includes(filter.trim().toUpperCase()))
              .slice(0, 100)
              .map((t) => (
                <tr key={t.id}>
                  <td>{t.number}</td>
                  <td>{t.received_on ?? "Legacy receipt unrecorded"}</td>
                  <td>{t.state.replace("_", " ")}</td>
                  <td>{t.issued?.issued_on ?? "—"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
