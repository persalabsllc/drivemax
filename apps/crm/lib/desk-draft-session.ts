import { deskDraftMatch } from "./desk-draft-context";
import type { QuoteValues } from "./model";

export type DeskWorkingData = {
  draft: QuoteValues;
  description: string;
  quickInventory: string;
  quickConversionId?: string;
};
type SavedDraft = {
  anchor: string;
  payload: DeskWorkingData;
  revision: string;
};
type Pending = { version: number; revision: string; body: string };

export class DeskDraftQueue {
  private tail = Promise.resolve();
  run<T>(operation: () => Promise<T>) {
    const result = this.tail.then(operation);
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
}

// A deal has a single sequence of network operations even when the React
// editor unmounts or switches to another proposal while a write is in flight.
export class DeskDraftSession {
  data: DeskWorkingData;
  edited = false;
  loading: boolean;
  status = "";
  earlier: DeskWorkingData | null = null;
  conflict = false;
  retryable = false;
  private revision: string | null | undefined;
  private version = 0;
  private synced = 0;
  private pending: Pending | null = null;
  private remote: SavedDraft | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private failures = 0;
  private listeners = new Set<() => void>();
  private clearing = false;

  constructor(
    readonly key: string,
    readonly anchor: string,
    private initial: DeskWorkingData,
    private live: boolean,
    private queue: DeskDraftQueue,
    private listChanged: () => void,
    private scope = "",
    private trackDirty: (entry: DeskDraftSession) => void = () => {},
  ) {
    this.data = initial;
    this.loading = live;
  }

  get remoteWasCleared() {
    return this.conflict && !this.remote;
  }
  get dirty() {
    return this.version !== this.synced;
  }
  get endpoint() {
    return "/api/desk-drafts/" + this.key;
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private announce(status: string) {
    this.status = status;
    if (this.live) this.trackDirty(this);
    for (const listener of this.listeners) listener();
  }
  private schedule(delay: number) {
    clearTimeout(this.timer);
    if (this.live)
      this.timer = setTimeout(() => {
        void this.flush();
      }, delay);
  }
  private unavailable() {
    this.retryable = true;
    this.announce(
      this.dirty
        ? "Changes kept in this tab. Private draft hasn’t synced."
        : "Couldn’t check the private draft.",
    );
    if (this.dirty && this.failures < 3 && !this.conflict) {
      this.schedule(1500 * 2 ** this.failures++);
    }
  }
  change(patch: Partial<DeskWorkingData>) {
    const first = !this.edited;
    this.edited = true;
    this.data = { ...this.data, ...patch };
    this.version++;
    this.earlier = null;
    this.failures = 0;
    if (first) this.listChanged();
    if (this.conflict) return this.announce(this.status);
    this.announce(
      this.live ? "Saving working draft…" : "Working draft · this tab",
    );
    this.schedule(450);
  }
  private async read(): Promise<SavedDraft | null> {
    const response = await fetch(this.endpoint, {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
      headers: { "x-desk-draft-scope": this.scope },
    });
    if (!response.ok) throw Error();
    const { draft } = await response.json();
    if (draft === null) return null;
    if (
      !draft ||
      typeof draft.anchor !== "string" ||
      typeof draft.revision !== "string" ||
      !draft.payload?.draft ||
      typeof draft.payload.description !== "string"
    )
      throw Error();
    if (this.key === "quick" && !draft.payload.quickConversionId)
      draft.payload.quickConversionId = draft.revision;
    return draft;
  }
  private adopt(saved: SavedDraft | null) {
    const hadDraft = this.edited;
    this.revision = saved?.revision ?? null;
    const match = saved && deskDraftMatch(saved.anchor, this.anchor);
    this.edited = match === "current";
    this.data = this.edited ? saved!.payload : this.initial;
    this.earlier = match === "earlier" ? saved!.payload : null;
    this.pending = null;
    this.synced = this.version;
    this.conflict = this.retryable = false;
    this.failures = 0;
    this.announce(
      this.edited
        ? "Recovered working draft"
        : this.earlier
          ? "An earlier working draft is available"
          : "",
    );
    if (hadDraft !== this.edited) this.listChanged();
  }
  private showConflict(saved: SavedDraft | null) {
    this.remote = saved;
    this.conflict = true;
    this.retryable = false;
    this.announce(
      saved
        ? "Another tab changed this draft. Choose which figures to keep."
        : "Another tab cleared this draft. Choose whether to keep your changes.",
    );
  }
  private async send() {
    if (!this.live || !this.dirty || this.conflict || this.clearing) return;
    try {
      // After a failed initial read, never assume the private slot was empty.
      if (this.revision === undefined) {
        const saved = await this.read();
        if (saved) return this.showConflict(saved);
        this.revision = null;
      }
      while (this.dirty && !this.clearing) {
        if (!this.pending) {
          const revision = crypto.randomUUID();
          this.pending = {
            version: this.version,
            revision,
            body: JSON.stringify({
              anchor: this.anchor,
              payload: this.data,
              expected: this.revision,
              revision,
            }),
          };
        }
        const attempt: Pending = this.pending;
        const response = await fetch(this.endpoint, {
          method: "PUT",
          signal: AbortSignal.timeout(10000),
          headers: {
            "Content-Type": "application/json",
            "x-desk-draft-scope": this.scope,
          },
          body: attempt.body,
          keepalive: new Blob([attempt.body]).size < 60000,
        });
        if (response.status === 409) {
          const saved = await this.read();
          this.showConflict(saved);
          return;
        } else if (!response.ok) {
          if (response.status === 400 || response.status === 413) {
            // Corrections must produce a fresh request with the corrected payload.
            this.pending = null;
            this.retryable = true;
            this.announce(
              "Check the working figures. Changes are still in this tab.",
            );
            return;
          }
          throw Error();
        }
        this.revision = attempt.revision;
        this.synced = attempt.version;
        this.pending = null;
        this.failures = 0;
        this.retryable = false;
        this.listChanged();
      }
      if (!this.dirty) this.announce("Working draft saved");
    } catch {
      // The server may already have committed this request. Keep its exact
      // revision and payload for retry before sending any subsequent edits.
      this.unavailable();
    }
  }
  flush() {
    clearTimeout(this.timer);
    return this.queue.run(() => this.send());
  }
  refresh() {
    if (!this.live) return;
    return this.queue.run(async () => {
      try {
        if (this.dirty) {
          await this.send();
        } else {
          const saved = await this.read();
          // A cached editor may accept another keystroke while this read runs.
          if (!this.dirty) this.adopt(saved);
          else if (saved?.revision !== (this.revision ?? undefined))
            this.showConflict(saved);
          else await this.send();
        }
      } catch {
        this.unavailable();
      } finally {
        this.loading = false;
        this.announce(this.status);
      }
    });
  }
  resolve(keepLocal: boolean) {
    if (!this.conflict) return;
    if (!keepLocal) {
      this.adopt(this.remote);
      return;
    }
    // Replacing the other copy requires an explicit choice, still guarded by
    // its observed revision in case another editor has since changed it again.
    this.revision = this.remote?.revision ?? null;
    this.conflict = false;
    this.pending = null;
    this.announce("Saving working draft…");
    void this.flush();
  }
  clear() {
    if (this.loading || this.clearing) return Promise.resolve(false);
    // Saving untouched figures for this vehicle must not discard an earlier
    // draft belonging to a different vehicle or proposal.
    if (!this.edited && !this.dirty) return Promise.resolve(true);
    clearTimeout(this.timer);
    this.clearing = true;
    const version = this.version;
    return this.queue.run(async () => {
      try {
        if (this.live && this.conflict) return false;
        if (this.live && (this.pending || this.revision === undefined)) {
          const saved = await this.read();
          if (saved?.revision === this.pending?.revision && this.pending)
            this.revision = this.pending.revision;
          else if (saved && saved.revision !== this.revision) {
            this.showConflict(saved);
            return false;
          } else if (!saved) this.revision = null;
        }
        if (this.live && this.revision) {
          const res = await fetch(
            this.endpoint + "?revision=" + encodeURIComponent(this.revision),
            {
              method: "DELETE",
              signal: AbortSignal.timeout(10000),
              headers: { "x-desk-draft-scope": this.scope },
            },
          );
          if (res.status === 409) {
            this.showConflict(await this.read());
            return false;
          }
          if (!res.ok) throw Error();
        }
        this.pending = null;
        this.revision = null;
        this.synced = version;
        this.earlier = null;
        this.retryable = false;
        if (!this.dirty) {
          this.edited = false;
          this.data = this.initial;
          this.announce("");
        }
        this.listChanged();
        return true;
      } catch {
        this.retryable = true;
        this.announce(
          "Draft removal wasn’t confirmed. Your working figures are still available.",
        );
        return false;
      } finally {
        this.clearing = false;
        if (this.dirty && version !== this.version) this.schedule(0);
      }
    });
  }
}
