import type { Command, Workspace } from "./model";
import { workspaceIdentity, type RefreshGroup } from "./workspace-refresh";

export async function getWorkspaceUpdate(
  group: RefreshGroup | "all",
  ws: Workspace,
) {
  const path = "/api/workspace" + (group === "all" ? "" : "?scope=" + group);
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw Error("Could not refresh the workspace.");
  if (group === "all") return { full: (await response.json()) as Workspace };
  const update = (await response.json()) as {
    identity: string;
    records: Partial<Workspace>;
  };
  if (update.identity !== workspaceIdentity(ws)) {
    const fresh = await fetch("/api/workspace", { cache: "no-store" });
    if (!fresh.ok) throw Error("Sign in to refresh your workspace.");
    return { full: (await fresh.json()) as Workspace };
  }
  return { patch: update.records };
}

// Remember only a hash and a random request ID. An uncertain network response may be
// retried after a tab refresh without storing deal contents or creating a second record.
const pending = new Map<string, string>();
export async function workspaceSave(command: Command, ws: Workspace) {
  const body = JSON.stringify(command);
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  const key =
    "dmcrm.save." +
    workspaceIdentity(ws) +
    "." +
    Array.from(new Uint8Array(hash), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  let requestId = pending.get(key);
  try {
    requestId ??= sessionStorage.getItem(key) ?? undefined;
  } catch {}
  requestId ??= crypto.randomUUID();
  pending.set(key, requestId);
  try {
    sessionStorage.setItem(key, requestId);
  } catch {}
  const response = await fetch("/api/workspace", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": requestId,
    },
    body,
  });
  const data = await response.json();
  if (response.ok || (response.status >= 400 && response.status < 500)) {
    pending.delete(key);
    try {
      sessionStorage.removeItem(key);
    } catch {}
  }
  if (!response.ok)
    throw Error(
      data.error || "Could not confirm the save. Retry with the same details.",
    );
  return data as { id?: string; opportunityId?: string; refresh: RefreshGroup | "all" };
}
