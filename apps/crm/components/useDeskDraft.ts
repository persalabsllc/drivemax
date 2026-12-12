"use client";
import { useEffect, useReducer, useState } from "react";
import {
  DeskDraftQueue,
  DeskDraftSession,
  type DeskWorkingData,
} from "../lib/desk-draft-session";

type Slot = {
  queue: DeskDraftQueue;
  entries: Map<string, DeskDraftSession>;
  current?: DeskDraftSession;
};
const slots = new Map<string, Map<string, Slot>>();
const cacheScope = (scope: string, demo: boolean) =>
  (demo ? "demo/" : "live/") + scope;

export function tabDeskDraftKeys(scope: string, demo = false) {
  const deals = slots.get(cacheScope(scope, demo));
  if (!deals) return [];
  return Array.from(deals)
    .filter(
      ([, slot]) =>
        slot.current?.edited ||
        [...slot.entries.values()].some((entry) => entry.dirty),
    )
    .map(([key]) => key);
}

// When the user goes back to a profile, unsynced work still needs connection
// retries and the native close-tab warning until its last write is confirmed.
const unsynced = new Set<DeskDraftSession>();
function retryAll() {
  for (const entry of unsynced) void entry.flush();
}
function warnBeforeUnload(event: BeforeUnloadEvent) {
  if (!unsynced.size) return;
  retryAll();
  event.preventDefault();
  event.returnValue = "";
}
function trackDirty(entry: DeskDraftSession) {
  const wasEmpty = !unsynced.size;
  if (entry.dirty) unsynced.add(entry);
  else unsynced.delete(entry);
  if (wasEmpty && unsynced.size) {
    window.addEventListener("online", retryAll);
    window.addEventListener("beforeunload", warnBeforeUnload);
  } else if (!wasEmpty && !unsynced.size) {
    window.removeEventListener("online", retryAll);
    window.removeEventListener("beforeunload", warnBeforeUnload);
  }
}
function openDraft(
  scope: string,
  key: string,
  anchor: string,
  initial: DeskWorkingData,
  live: boolean,
) {
  const available = !!scope && typeof window !== "undefined";
  const group = cacheScope(scope, !live);
  const deals = available
    ? (slots.get(group) ?? new Map<string, Slot>())
    : new Map<string, Slot>();
  const slot: Slot = deals.get(key) ?? {
    queue: new DeskDraftQueue(),
    entries: new Map<string, DeskDraftSession>(),
  };
  const entry =
    slot.entries.get(anchor) ??
    new DeskDraftSession(
      key,
      anchor,
      initial,
      live,
      slot.queue,
      () => {
        if (available)
          window.dispatchEvent(new Event("desk-draft-list-change"));
      },
      scope,
      trackDirty,
    );
  if (available) {
    if (slot.current && slot.current.anchor !== anchor && !slot.current.dirty)
      slot.entries.delete(slot.current.anchor);
    slot.current = entry;
    slot.entries.set(anchor, entry);
    deals.set(key, slot);
    slots.set(group, deals);
  }
  return { entry, slot };
}

// Keep unsent changes in tab memory; only the signed-in employee's private
// server draft survives a browser restart. Never put deal terms in browser storage.
export function useDeskDraft(
  scope: string,
  key: string,
  anchor: string,
  initial: DeskWorkingData,
  live: boolean,
) {
  const [{ entry, slot }] = useState(() =>
    openDraft(scope, key, anchor, initial, live),
  );
  const [, render] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const unsubscribe = entry.subscribe(render);
    void entry.refresh();
    const retry = () => {
      void entry.refresh();
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") void entry.flush();
      else retry();
    };
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      unsubscribe();
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
      document.removeEventListener("visibilitychange", visibility);
      void entry.flush();
    };
  }, [entry, live]);
  return {
    data: entry.data,
    change: (patch: Partial<DeskWorkingData>) => {
      if (scope && slot.current === entry) slot.entries.set(anchor, entry);
      entry.change(patch);
    },
    clear: async () => {
      const ok = await entry.clear();
      if (ok && !entry.edited && slot.entries.get(anchor) === entry)
        slot.entries.delete(anchor);
      return ok;
    },
    status: entry.status,
    loading: entry.loading,
    edited: entry.edited,
    retry: entry.retryable
      ? () => {
          void entry.refresh();
        }
      : undefined,
    remoteWasCleared: entry.remoteWasCleared,
    resolve: entry.conflict
      ? (keepLocal: boolean) => entry.resolve(keepLocal)
      : undefined,
    recoverEarlier:
      entry.earlier && !entry.edited
        ? () => entry.change(entry.earlier!)
        : undefined,
  };
}
