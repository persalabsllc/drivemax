import { canAccessView, canDesk, canManage } from "./permissions";
import { dayKey, type Workspace } from "./model";
import { vehicleName } from "./vehicles";
import { titleStatuses, type TitleCase } from "./title-clerk";

export const viewKeys = {
  Overview: "today",
  Customers: "customers",
  Showroom: "showroom",
  Planner: "planner",
  Desking: "desking",
  Conversations: "conversations",
  "Website chat": "website-chat",
  Inventory: "inventory",
  Appraisals: "appraisals",
  "Trade-ins": "trade-ins",
  "Title Clerk": "title-clerk",
  "Document Vault": "document-vault",
  "F&I Products": "protection",
  Payments: "payments",
  Collections: "collections",
  "Money owed": "money-owed",
  Accounting: "accounting",
  Service: "service",
  "Sales reports": "sales-reports",
  "Management reports": "reports",
  "Website activity": "website-activity",
  "Customer gallery": "customer-gallery",
  Workspace: "settings",
} as const;
export type WorkspaceView = keyof typeof viewKeys;
export const profileTabs = [
  "Activity",
  "Deal",
  "Details",
  "Desking",
  "Insurance",
  "Texts",
  "Emails",
  "Facebook",
  "Website",
  "Follow-up",
  "Wish list",
  "Delivery",
  "Service",
] as const;
export type ProfileTab = (typeof profileTabs)[number];
export function readProfileTab(tab: string | null, role: string): ProfileTab {
  const candidate = profileTabs.find(
    (t) => t.toLowerCase() === tab?.toLowerCase(),
  );
  return candidate &&
    (candidate !== "Desking" || canDesk(role)) &&
    (candidate !== "Service" || canManage(role))
    ? candidate
    : "Activity";
}
export function readView(raw: string | null, role: string): WorkspaceView {
  if (!raw || raw === "work" || raw === "overview") return "Overview";
  const view = (Object.keys(viewKeys) as WorkspaceView[]).find(
    (v) => viewKeys[v] === raw,
  );
  return view && canAccessView(role, view) ? view : "Overview";
}
export function visibleTitle(ws: Workspace, c: TitleCase) {
  return (
    canManage(ws.member.role) ||
    ws.opportunities.some(
      (o) => o.id === c.opportunity_id && o.assigned_to === ws.member.staff_id,
    )
  );
}
export function soldThisMonth(ws: Workspace, today = dayKey()) {
  return ws.opportunities
    .filter(
      (o) =>
        o.status === "sold" &&
        (canManage(ws.member.role) || o.assigned_to === ws.member.staff_id) &&
        o.sold_on?.slice(0, 7) === today.slice(0, 7),
    )
    .sort(
      (a, b) =>
        b.sold_on!.localeCompare(a.sold_on!) || a.id.localeCompare(b.id),
    );
}
export type SearchHit = {
  key: string;
  kind: "Customer" | "Deal" | "Vehicle" | "Title";
  label: string;
  detail: string;
  id: string;
  customer?: string;
};
export function searchWorkspace(ws: Workspace, input: string): SearchHit[] {
  const value = input.toLowerCase().trim();
  if (!value) return [];
  const words = value.split(/\s+/),
    digits = value.replace(/\D/g, "");
  const customers = new Map(ws.customers.map((c) => [c.id, c]));
  const results: { hit: SearchHit; rank: number }[] = [];
  function add(hit: SearchHit, keys: string[], phone?: string) {
    const parts = keys.map((k) => k.toLowerCase()),
      haystack = parts.join(" ");
    const phoneMatch =
      /^[-+().\d\s]+$/.test(value) &&
      digits.length >= 3 &&
      phone?.replace(/\D/g, "").includes(digits);
    if (!words.every((w) => haystack.includes(w)) && !phoneMatch) return;
    const rank = parts.includes(value)
      ? 0
      : parts.some((k) => k.startsWith(value)) || phoneMatch
        ? 1
        : 2;
    results.push({ hit, rank });
  }
  for (const c of ws.customers)
    add(
      {
        key: `c:${c.id}`,
        kind: "Customer",
        label: c.name,
        detail: c.phone || c.email || c.source,
        id: c.id,
      },
      [c.name, c.email, c.phone],
      c.phone,
    );
  for (const o of ws.opportunities) {
    const c = customers.get(o.customer_id);
    if (!c) continue;
    const vehicle = o.vehicle_interest || o.title;
    add(
      {
        key: `d:${o.id}`,
        kind: "Deal",
        label: c.name,
        detail: [vehicle, o.status].filter(Boolean).join(" · "),
        id: o.id,
        customer: c.id,
      },
      [
        o.id,
        c.name,
        vehicle,
        o.vehicle_details?.stock_number || "",
        o.vehicle_details?.vin || "",
      ],
    );
  }
  for (const v of ws.inventory)
    add(
      {
        key: `v:${v.id}`,
        kind: "Vehicle",
        label: vehicleName(v),
        detail: `Stock ${v.stock_number} · ${v.status.replaceAll("_", " ")}`,
        id: v.id,
      },
      [v.stock_number, v.vin, vehicleName(v)],
    );
  for (const c of ws.title_cases ?? [])
    if (visibleTitle(ws, c))
      add(
        {
          key: `t:${c.id}`,
          kind: "Title",
          label: c.customer_name,
          detail: `${c.stock_number || c.vehicle_label} · ${titleStatuses[c.status]}`,
          id: c.id,
        },
        [c.id, c.vehicle_label, c.stock_number, c.vin, c.customer_name],
      );
  return results
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.hit.label.localeCompare(b.hit.label) ||
        a.hit.key.localeCompare(b.hit.key),
    )
    .map((r) => r.hit);
}
