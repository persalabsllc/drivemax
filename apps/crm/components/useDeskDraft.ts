"use client";
import { useEffect, useRef, useState } from "react";
import { deskDraftMatch } from "../lib/desk-draft-context";
import type { QuoteValues } from "../lib/model";

type Data = { draft: QuoteValues; description: string; quickInventory: string };
type Entry = {
  data: Data;
  anchor: string;
  revision: string | null;
  edited: boolean;
  counter: number;
  synced: number;
  queue: Promise<void>;
};
const sessionDrafts = new Map<string, Entry>();

// Full working terms live in tab memory and the employee's private server draft.
// No customer or deal figures are written to browser storage.
export function useDeskDraft(
  scope: string,
  key: string,
  anchor: string,
  initial: Data,
  live: boolean,
) {
  const id = scope + "/" + key;
  const [entry] = useState<Entry>(() => {
    const cached =
      typeof window !== "undefined" ? sessionDrafts.get(id) : undefined;
    if (cached?.anchor === anchor) return cached;
    const fresh: Entry = {
      data: initial,
      anchor,
      revision: null,
      edited: false,
      counter: 0,
      synced: 0,
      queue: Promise.resolve(),
    };
    if (scope && typeof window !== "undefined") sessionDrafts.set(id, fresh);
    return fresh;
  });
  const [data, render] = useState(entry.data),
    [status, setStatus] = useState(entry.edited ? "Working draft" : "");
  const [loading, setLoading] = useState(live);
  const [earlier, setEarlier] = useState<Data | null>(null);
  const mounted = useRef(true);
  const endpoint = "/api/desk-drafts/" + key;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function feedback(s: string) {
    if (mounted.current) setStatus(s);
  }
  function persist() {
    clearTimeout(timer.current);
    if (!live || !entry.edited || entry.synced === entry.counter) return;
    const tick = entry.counter;
    entry.queue = entry.queue.then(async () => {
      if (!entry.edited || tick !== entry.counter || entry.synced === tick)
        return;
      const revision = crypto.randomUUID();
      try {
        async function write(expected: string | null) {
          const body = JSON.stringify({
            anchor,
            payload: entry.data,
            expected,
            revision,
          });
          return fetch(endpoint, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body,
            keepalive: new Blob([body]).size < 60000,
          });
        }
        let response = await write(entry.revision);
        if (response.status === 409 && entry.revision) {
          const current = await fetch(endpoint, { cache: "no-store" });
          if (current.ok && !(await current.json()).draft)
            response = await write(null);
        }
        if (!response.ok) {
          feedback(
            response.status === 409
              ? "Draft changed elsewhere. Save a new proposal or reopen the deal."
              : "Working in this tab · draft backup unavailable",
          );
          return;
        }
        entry.revision = revision;
        entry.synced = tick;
        if (tick === entry.counter) feedback("Working draft saved");
      } catch {
        feedback("Working in this tab · draft backup unavailable");
      }
    });
  }
  useEffect(() => {
    mounted.current = true;
    if (live) {
      void (async () => {
        try {
          await entry.queue;
          const res = await fetch(endpoint, { cache: "no-store" });
          if (!res.ok) throw Error();
          const { draft } = await res.json();
          if (draft && !entry.edited) {
            entry.revision = draft.revision;
            const match =
              draft.payload?.draft &&
              typeof draft.payload.description === "string"
                ? deskDraftMatch(draft.anchor, anchor)
                : null;
            if (match === "earlier" && mounted.current) {
              setEarlier(draft.payload);
              setStatus("An earlier working draft is available");
            } else if (match === "current") {
              entry.data = draft.payload;
              entry.edited = true;
              if (mounted.current) {
                render(entry.data);
                setStatus("Recovered working draft");
              }
            }
          }
        } catch {
          feedback("Working in this tab · draft backup unavailable");
        }
        if (mounted.current) setLoading(false);
      })();
    }
    function visibility() {
      if (document.visibilityState === "hidden") persist();
    }
    function guard(event: BeforeUnloadEvent) {
      if (live && entry.edited && entry.counter !== entry.synced) {
        persist();
        event.preventDefault();
        event.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", guard);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      mounted.current = false;
      window.removeEventListener("beforeunload", guard);
      document.removeEventListener("visibilitychange", visibility);
      persist();
    };
    // The component is keyed on the opportunity, vehicle and original proposal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function change(patch: Partial<Data>) {
    setEarlier(null);
    entry.data = { ...entry.data, ...patch };
    entry.edited = true;
    entry.counter++;
    if (scope) sessionDrafts.set(id, entry);
    render(entry.data);
    setStatus(live ? "Saving working draft…" : "Working draft · this tab");
    clearTimeout(timer.current);
    timer.current = setTimeout(persist, 450);
  }
  async function clear() {
    if (loading) return false;
    clearTimeout(timer.current);
    const hadChanges = entry.edited;
    entry.edited = false;
    entry.counter++;
    let removed = true;
    entry.queue = entry.queue.then(async () => {
      if (!live || !entry.revision) return;
      try {
        const result = await fetch(
          endpoint + "?revision=" + encodeURIComponent(entry.revision),
          { method: "DELETE" },
        );
        removed = result.ok;
      } catch {
        removed = false;
      }
      if (removed) entry.revision = null;
    });
    await entry.queue;
    if (!removed) {
      entry.edited = hadChanges;
      feedback(
        "Draft removal was not confirmed. Your working figures remain available.",
      );
      return false;
    }
    if (sessionDrafts.get(id) === entry) sessionDrafts.delete(id);
    feedback("Proposal saved");
    return true;
  }
  const recoverEarlier =
    earlier && !entry.edited ? () => change(earlier) : undefined;
  return {
    data,
    change,
    clear,
    status,
    loading,
    edited: entry.edited,
    recoverEarlier,
  };
}
