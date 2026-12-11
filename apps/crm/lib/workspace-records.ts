import { canDesk } from "./permissions";
import { projectRecapStock } from "./recap-date-sources";
import {
  canReadWorkspaceTable,
  restrictRecords,
} from "./workspace-permissions";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canManage, type Workspace } from "./model";
export type WorkspaceScope = {
  org_id: string;
  staff_id: string;
  role: Workspace["member"]["role"];
};
export const workspaceTables = [
  "product_pricing",
  "pricing_events",
  "protection_fund_entries",
  "protection_contracts",
  "protection_events",
  "protection_claims",
  "protection_claim_events",
  "service_orders",
  "service_receipts",
  "management_events",
  "saved_reports",
  "report_runs",
  "money_plans",
  "money_entries",
  "ad_spend",
  "business_events",
  "customers",
  "customer_aliases",
  "visits",
  "activities",
  "tasks",
  "quotes",
  "inventory",
  "opportunities",
  "staff",
  "sales",
  "trades",
  "commissions",
  "messages",
  "appointments",
  "email_templates",
  "workflow_rules",
  "workflow_jobs",
  "workflow_pauses",
  "deal_progress",
  "buyer_preferences",
  "inventory_prep",
  "sales_events",
  "deal_files",
  "stock_readiness",
  "stock_entries",
  "match_results",
  "appraisals",
  "facebook_messages",
  "title_cases",
  "temp_tags",
  "title_documents",
  "title_events",
] as const;
export type WorkspaceRecords = Pick<
  Workspace,
  (typeof workspaceTables)[number]
>;
const saleSummaryColumns =
  "id,org_id,opportunity_id,customer_id,sold_on,status,created_at,unwound_at,unwind_reason";
const financeSaleColumns = [
  saleSummaryColumns,
  "op_stock:snapshot->opportunity->>inventory_id",
  "op_vin:snapshot->opportunity->vehicle_details->>vin",
  "op_number:snapshot->opportunity->vehicle_details->>stock_number",
  "op_acquired:snapshot->opportunity->vehicle_details->>acquired_on",
  "quote_stock:snapshot->quote->>inventory_id",
  "quote_vin:snapshot->quote->vehicle_details->>vin",
  "quote_number:snapshot->quote->vehicle_details->>stock_number",
  "quote_acquired:snapshot->quote->vehicle_details->>acquired_on",
].join(",");

type FinanceSaleRow = {
  sold_on: string;
  op_stock: string | null;
  op_vin: string | null;
  op_number: string | null;
  op_acquired: string | null;
  quote_stock: string | null;
  quote_vin: string | null;
  quote_number: string | null;
  quote_acquired: string | null;
};
function financeSaleSummary(row: FinanceSaleRow) {
  const {
    op_stock,
    op_vin,
    op_number,
    op_acquired,
    quote_stock,
    quote_vin,
    quote_number,
    quote_acquired,
    ...summary
  } = row;
  return {
    ...summary,
    recap_stock: projectRecapStock({
      sold_on: row.sold_on,
      snapshot: {
        opportunity: {
          inventory_id: op_stock,
          vehicle_details: {
            vin: op_vin,
            stock_number: op_number,
            acquired_on: op_acquired,
          },
        },
        quote: {
          inventory_id: quote_stock,
          vehicle_details: {
            vin: quote_vin,
            stock_number: quote_number,
            acquired_on: quote_acquired,
          },
        },
      },
    }),
  };
}
export function readWorkspaceRecords(
  d: SupabaseClient,
  s: WorkspaceScope,
  tables: readonly (keyof WorkspaceRecords)[],
): Promise<Partial<WorkspaceRecords>>;
export function readWorkspaceRecords(
  d: SupabaseClient,
  s: WorkspaceScope,
): Promise<WorkspaceRecords>;
export async function readWorkspaceRecords(
  d: SupabaseClient,
  s: WorkspaceScope,
  tables: readonly (keyof WorkspaceRecords)[] = workspaceTables,
): Promise<Partial<WorkspaceRecords>> {
  // Pages are fetched fully in batches; never silently truncate the customer book.
  async function all(table: string) {
    if (!canReadWorkspaceTable(s.role, table)) return [];
    const rows: unknown[] = [];
    const requested = tables.some((name) => name === table);
    const identityColumns =
      !requested && table === "opportunities"
        ? "id,org_id,assigned_to"
        : !requested && table === "title_cases"
          ? "id,org_id,sale_id,opportunity_id"
          : null;
    for (let start = 0; ; start += 1000) {
      let query = d
        .from("dmcrm_" + table)
        .select(
          identityColumns ??
            (table === "report_runs"
              ? "id,org_id,report_id,report_revision,name,definition,scheduled_for,trigger,state,attempts,snapshot,error,created_at,completed_at"
              : table === "facebook_messages"
                ? "id,org_id,customer_id,opportunity_id,body,referral,received_at"
                : table === "sales" && !canManage(s.role)
                  ? s.role === "finance"
                    ? financeSaleColumns
                    : saleSummaryColumns
                  : table === "staff" && !canManage(s.role)
                    ? "id,org_id,user_id,name,email,role,active,created_at"
                    : table === "deal_files"
                      ? "id,org_id,customer_id,opportunity_id,inventory_id,name,kind,size,created_at,created_by,customer_name,stock_number,vin,vehicle_label,document_date,notes,retain_until,sha256"
                      : table === "workflow_jobs"
                        ? "id,org_id,rule_id,customer_id,opportunity_id,appointment_id,event,run_at,state,reason,message_id,task_id,created_at"
                        : "*"),
        )
        .eq("org_id", s.org_id);
      if (table === "inventory" || table === "trades")
        query = query.is("deleted_at", null);
      if (table === "customers") query = query.is("merged_into", null);
      // Never deliver another salesperson's tasks to the browser, exports, or planner.
      if (table === "tasks" && !canManage(s.role))
        query = query.eq("assigned_to", s.staff_id);
      if (table === "commissions" && !canManage(s.role))
        query = query.eq("staff_id", s.staff_id);
      const { data, error } = await query
        .order(table === "workflow_pauses" ? "customer_id" : "id")
        .range(start, start + 999);
      if (error)
        throw new Error(
          `CRM records unavailable (${table}: ${error.code || "unknown"})`,
        );
      if (table === "sales" && s.role === "finance") {
        rows.push(
          ...(data as unknown as FinanceSaleRow[]).map(financeSaleSummary),
        );
      } else rows.push(...data);
      if (data.length < 1000) break;
    }
    return rows;
  }
  const dependencies = new Set(tables);
  if (
    s.role === "finance" &&
    tables.some((table) =>
      ["sales", "title_cases", "title_events"].includes(table),
    )
  ) {
    dependencies.add("opportunities");
    dependencies.add("title_cases");
  }
  if (tables.includes("buyer_preferences") || tables.includes("match_results"))
    dependencies.add("customers");
  if (
    !canDesk(s.role) &&
    tables.some((t) =>
      [
        "title_cases",
        "title_events",
        "title_documents",
        "temp_tags",
        "deal_files",
      ].includes(t),
    )
  ) {
    dependencies.add("opportunities");
    dependencies.add("title_cases");
  }
  const reads = [...dependencies];
  const rows = await Promise.all(reads.map(all));
  const records = Object.fromEntries(
    reads.map((t, i) => [t, rows[i]]),
  ) as WorkspaceRecords;
  const customerIds = new Set((records.customers ?? []).map((c) => c.id));
  records.buyer_preferences = records.buyer_preferences?.filter((p) =>
    customerIds.has(p.id),
  );
  if (!canManage(s.role)) {
    const own = new Set(
      (records.customers ?? [])
        .filter((c) => c.assigned_to === s.staff_id)
        .map((c) => c.id),
    );
    records.match_results = records.match_results?.filter((r) =>
      own.has(r.customer_id),
    );
  }
  // File names and metadata follow the same scope as the private download route.
  if (!canDesk(s.role)) {
    const assigned = new Set(
      (records.opportunities ?? [])
        .filter((o) => o.assigned_to === s.staff_id)
        .map((o) => o.id),
    );
    records.title_cases = records.title_cases?.filter((c) =>
      assigned.has(c.opportunity_id),
    );
    const cases = new Set(records.title_cases?.map((c) => c.id));
    records.temp_tags = records.temp_tags?.filter((t) => cases.has(t.case_id));
    records.title_documents = records.title_documents?.filter((d) =>
      cases.has(d.case_id),
    );
    records.title_events = records.title_events?.filter((e) =>
      cases.has(e.case_id),
    );
    records.deal_files = records.deal_files?.filter(
      (f) => f.opportunity_id && assigned.has(f.opportunity_id),
    );
  }
  const safe = restrictRecords(records, s.role, s.staff_id);
  return Object.fromEntries(tables.map((t) => [t, safe[t]]));
}
