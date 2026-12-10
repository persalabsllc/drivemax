"use client";
import { useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { type Workspace } from "../lib/model";
import { searchWorkspace, type SearchHit } from "../lib/workspace-navigation";

export function WorkspaceSearch({
  ws,
  onSelect,
}: {
  ws: Workspace;
  onSelect: (hit: SearchHit) => void;
}) {
  const [query, setQuery] = useState(""),
    [limit, setLimit] = useState(12),
    [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => searchWorkspace(ws, query), [ws, query]);
  function select(hit: SearchHit) {
    setOpen(false);
    setQuery("");
    onSelect(hit);
  }
  return (
    <div
      className="workspace-lookup"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setOpen(false);
          input.current?.focus();
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const buttons = Array.from(
            panel.current?.querySelectorAll<HTMLButtonElement>("button") ?? [],
          );
          if (!buttons.length) return;
          const current = buttons.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          e.preventDefault();
          buttons[
            (current + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) %
              buttons.length
          ]?.focus();
        }
      }}
    >
      <label className="global-search">
        <Search size={16} />
        <input
          ref={input}
          type="search"
          aria-label="Search dealership"
          placeholder="Name, phone, VIN or stock…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setLimit(12);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits[0]) {
              e.preventDefault();
              select(hits[0]);
            }
          }}
        />
      </label>
      {open && query.trim() && (
        <div
          ref={panel}
          className="lookup-results"
          aria-label="Dealership search results"
        >
          <span role="status">
            {hits.length} {hits.length === 1 ? "match" : "matches"}
          </span>
          {hits.slice(0, limit).map((hit) => (
            <button type="button" key={hit.key} onClick={() => select(hit)}>
              <small>{hit.kind}</small>
              <span>
                <strong>{hit.label}</strong>
                <small>{hit.detail}</small>
              </span>
            </button>
          ))}
          {hits.length > limit && (
            <button type="button" onClick={() => setLimit((l) => l + 24)}>
              Show more results
            </button>
          )}
        </div>
      )}
    </div>
  );
}
