import type { Workspace } from "./model";
import { projectRecapStock } from "./recap-date-sources";
import { canDesk, canManage, canReadDealFile } from "./permissions";

export const managementTables = [
  "pricing_events",
  "protection_fund_entries",
  "trades",
  "service_orders",
  "service_receipts",
  "management_events",
  "saved_reports",
  "report_runs",
  "money_plans",
  "money_entries",
  "ad_spend",
  "business_events",
  "commissions",
  "sales_events",
  "stock_entries",
  "appraisals",
  "workflow_rules",
  "workflow_jobs",
] as const;
export const deskingTables = [
  "product_pricing",
  "quotes",
  "protection_contracts",
  "protection_events",
  "protection_claims",
  "protection_claim_events",
  "inventory_prep",
] as const;
export function canReadWorkspaceTable(role: string, table: string) {
  if ((managementTables as readonly string[]).includes(table))
    return canManage(role);
  if ((deskingTables as readonly string[]).includes(table))
    return canDesk(role);
  return ["owner", "manager", "finance", "sales"].includes(role);
}

// Covers today's vehicle, customer mirrors and nested historical snapshots.
// Remove values rather than replacing them with misleading zero-dollar costs.
const privateFields = new Set([
  "cost",
  "recon",
  "acv",
  "vehicle_cost",
  "recon_cost",
  "internal_cost",
  "lenderFinance",
  "pricing_snapshot",
  "accounting",
  "quote",
  "paperwork",
]);
function withoutCosts<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutCosts) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !privateFields.has(key))
      .map(([key, v]) => [key, withoutCosts(v)]),
  ) as T;
}
function withoutManualTitleDates<T extends object>(record: T): T {
  const copy: T & {
    manual_purchase_on?: unknown;
    manual_title_received_on?: unknown;
    manual_dates_reference?: unknown;
  } = { ...record };
  delete copy.manual_purchase_on;
  delete copy.manual_title_received_on;
  delete copy.manual_dates_reference;
  return copy;
}

export function restrictRecords<T extends Partial<Workspace>>(
  records: T,
  role: string,
  staffId: string | null,
): T {
  if (canManage(role)) return records;
  const result = { ...records } as Partial<Workspace>;
  for (const table of [...managementTables, ...deskingTables]) {
    if (!canReadWorkspaceTable(role, table) && table in result)
      result[table] = [];
  }
  result.staff = result.staff?.map(
    ({ id, org_id, user_id, name, email, role, active, created_at }) => ({
      id,
      org_id,
      user_id,
      name,
      email,
      role,
      active,
      created_at,
    }),
  );
  // Older snapshots can contain a directory row. Deal attribution uses only its ID and name.
  result.opportunities = result.opportunities?.map((opportunity) => {
    const snapshot = opportunity.sale_snapshot;
    const person = snapshot?.salesperson;
    if (!snapshot || !person) return opportunity;
    return {
      ...opportunity,
      sale_snapshot: { ...snapshot, salesperson: { id: person.id, name: person.name } },
    };
  });
  const ownedCustomers = new Set(result.customers?.filter(c => c.assigned_to === staffId).map(c => c.id));
  result.match_results = result.match_results?.filter(r => ownedCustomers.has(r.customer_id));
  result.tasks = result.tasks?.filter((t) => t.assigned_to === staffId);
  const assignedTitleSales = new Set<string>();
  const assignedTitleCases = new Set<string>();
  if (role === "finance" && staffId) {
    const assignments = new Set(result.opportunities
      ?.filter(op => op.assigned_to === staffId)
      .map(op => op.org_id + "/" + op.id));
    for (const record of result.title_cases ?? []) {
      const assignment = record.org_id + "/" + record.opportunity_id;
      if (!assignments.has(assignment)) continue;
      assignedTitleCases.add(record.org_id + "/" + record.id);
      assignedTitleSales.add(assignment + "/" + record.sale_id);
    }
  }
  result.title_cases = result.title_cases?.map(record =>
    assignedTitleCases.has(record.org_id + "/" + record.id)
      ? record
      : withoutManualTitleDates(record),
  );
  result.title_events = result.title_events?.flatMap(event => {
    if (assignedTitleCases.has(event.org_id + "/" + event.case_id)) return [event];
    if (event.event === "Manual acquisition dates reviewed") return [];
    if (event.event !== "Paperwork updated") return [event];
    // Existing paperwork audit entries can contain a copy of the entire title case.
    const detail = { ...event.detail };
    for (const key of ["before", "after"]) {
      const value = detail[key];
      if (value && typeof value === "object" && !Array.isArray(value)) {
        detail[key] = withoutManualTitleDates(value);
      }
    }
    return [{ ...event, detail }];
  });
  result.sales = result.sales?.map((sale) => {
    const {
      id,
      org_id,
      opportunity_id,
      customer_id,
      sold_on,
      status,
      created_at,
      unwound_at,
      unwind_reason,
    } = sale;
    const visibleStock = assignedTitleSales.has(org_id + "/" + opportunity_id + "/" + id)
      && (sale.snapshot || sale.recap_stock);
    return {
      id,
      org_id,
      opportunity_id,
      customer_id,
      sold_on,
      status,
      created_at,
      unwound_at,
      unwind_reason,
      ...(visibleStock ? { recap_stock: projectRecapStock(sale) } : {}),
    } as typeof sale;
  });
  const assigned = new Set(
    result.opportunities
      ?.filter((o) => o.assigned_to === staffId)
      .map((o) => o.id),
  );
  result.deal_files = result.deal_files?.filter(
    (f) =>
      canReadDealFile(role, f) &&
      (canDesk(role) || (f.opportunity_id && assigned.has(f.opportunity_id))),
  );
  if (!canDesk(role)) {
    result.customers = withoutCosts(result.customers);
    result.inventory = withoutCosts(result.inventory);
    result.opportunities = withoutCosts(result.opportunities);
  }
  return result as T;
}
export function restrictWorkspace(ws: Workspace): Workspace {
  const result = restrictRecords(
    ws,
    ws.member.role,
    ws.member.staff_id ?? null,
  );
  if (!canManage(ws.member.role)) {
    result.email_settings = undefined;
    result.website_inventory = [];
    result.workflow_health = undefined;
  }
  return result;
}
