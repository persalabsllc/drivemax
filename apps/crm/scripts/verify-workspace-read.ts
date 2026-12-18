import { managementTables, deskingTables } from "../lib/workspace-permissions";
import { createClient } from "@supabase/supabase-js";
import { readQueueDismissals } from "../lib/queue-receipts";
import { readFile } from "node:fs/promises";
import { configuredCheckBank } from "../lib/company-check-bank-config";
import { buildCompanyCheckPdf, sampleCheck } from "../lib/company-check-pdf";
import { pricingConfigSchema, protectionCost } from "../lib/protection-pricing";
import {
  readWorkspaceRecords,
  workspaceTables,
} from "../lib/workspace-records";

// Exercise the same REST queries as the signed-in page after migrations. SQL-only
// checks cannot catch query/schema mismatches in the application loader.
async function main() {
  if (process.env.VERCEL_ENV !== "production") return;
  try {
    const d = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data: staff, error } = await d
      .from("dmcrm_staff")
      .select("id,org_id,user_id,name,first_name,last_name")
      .eq("org_id", "d5a1c100-0000-4000-8000-000000000001")
      .eq("role", "owner")
      .eq("active", true)
      .limit(1)
      .single();
    if (error || !staff)
      throw new Error("Workspace verification owner unavailable");
    await readQueueDismissals(d, staff);
    console.log("Verified personal priority queue access.");
    const { data: member, error: memberError } = await d
      .from("dmcrm_members")
      .select("name")
      .eq("org_id", staff.org_id)
      .eq("user_id", staff.user_id)
      .single();
    if (
      memberError ||
      member?.name !== staff.name ||
      (staff.first_name &&
        staff.last_name &&
        staff.name !== `${staff.first_name} ${staff.last_name}`)
    )
      throw new Error("Workspace owner name is inconsistent");
    console.log(
      "Verified production owner name agrees across staff and membership.",
    );
    // Company checks use a dedicated API rather than the general workspace.
    // Verify the same scoped reads after PostgREST receives the migration.
    for (const table of ["dmcrm_check_accounts", "dmcrm_checks"]) {
      for (let attempt = 0; attempt < 11; attempt++) {
        const result = await d.from(table).select(table === "dmcrm_checks" ? "id,reference,category,payment_details" : "id,layout,next_number,bank_ready", { head: true, count: "exact" }).eq("org_id", staff.org_id).limit(1);
        if (!result.error) break;
        if (!["PGRST205", "PGRST204"].includes(result.error.code) || attempt === 10) throw new Error("Company check register REST verification failed");
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    for (let attempt = 0; attempt < 11; attempt++) {
      const commandProbe = await d.rpc("dmcrm_check_command", { p_org: staff.org_id, p_actor: staff.user_id, p_data: { action: "release_probe", id: "d5a1c100-0000-4000-8000-000000004444" } });
      if (commandProbe.error?.message.includes("check_invalid")) break;
      // Function metadata can become available after table metadata during DDL refresh.
      if (commandProbe.error?.code === "PGRST202" && attempt < 10) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        continue;
      }
      throw new Error("Company check command REST verification failed: " + (commandProbe.error?.code ?? "no error") + " / " + (commandProbe.error?.message ?? "unexpected response"));
    }
    console.log("Verified company check register and command API readiness without issuing checks.");
    const checkAccountIds = ["d5a1c100-0000-4000-8000-000000000230", "d5a1c100-0000-4000-8000-000000007677"];
    const { data: checkAccounts, error: checkAccountsError } = await d.from("dmcrm_check_accounts")
      .select("id,name,last4,next_number,layout,revision,bank_ready")
      .eq("org_id", staff.org_id).in("id", checkAccountIds);
    if (checkAccountsError || checkAccounts?.length !== checkAccountIds.length) throw Error("A company check account is unavailable.");
    const [logo, font] = await Promise.all([readFile("public/print-materials/drive-max-logo.png"), readFile("assets/checks/micr.ttf")]);
    for (const account of checkAccounts) {
      const bank = configuredCheckBank(process.env.DMCRM_CHECK_BANK, staff.org_id, account, process.env.DMCRM_CHECK_BANK_PURCHASING);
      if (!bank) throw Error("Company check bank configuration does not match the selected account.");
      await buildCompanyCheckPdf({ ...sampleCheck, check_number: account.next_number, account_name: account.name, account_last4: account.last4 },
        account.layout, true, logo, { ...bank, font });
    }
    console.log("Verified both company check accounts and rendered their check previews without issuing a payment or advancing either sequence.");
    for (const role of ["owner", "finance", "sales"] as const) {
      let records: Awaited<ReturnType<typeof readWorkspaceRecords>> | undefined;
      for (let attempt = 0; attempt < 11; attempt++) {
        try {
          records = await readWorkspaceRecords(d, {
            org_id: staff.org_id,
            staff_id: staff.id,
            role,
          });
          break;
        } catch (error) {
          // Only a missing table in the API schema cache is transient after a
          // migration. Column/permission/query errors must still fail release.
          if (
            !(error instanceof Error) ||
            !error.message.includes("PGRST205") ||
            attempt === 10
          )
            throw error;
          console.log("Waiting for database API schema refresh.");
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
      if (!records) throw new Error("Workspace read result incomplete");
      if (workspaceTables.some((table) => !Array.isArray(records[table])))
        throw new Error("Workspace read result incomplete");
      if (
        role === "sales" &&
        (records.protection_claims?.length ||
          records.protection_claim_events?.length)
      )
        throw new Error("Claim records escaped manager-only access");
      if (role === "owner") {
        const totals = new Map<string, number>();
        for (const claim of records.protection_claims ?? [])
          if (claim.status === "paid")
            totals.set(
              claim.contract_id,
              (totals.get(claim.contract_id) ?? 0) +
                Math.round(Number(claim.amount) * 100),
            );
        for (const contract of records.protection_contracts ?? [])
          if (
            (totals.get(contract.id) ?? 0) !==
            Math.round(Number(contract.claims_paid) * 100)
          )
            throw new Error(
              "Claim tracking does not reconcile to contract payments",
            );
        console.log(
          "Verified paid-claim tracking reconciles to contract payments.",
        );
      }
      if (
        role !== "owner" &&
        managementTables.some((table) => records![table]?.length)
      )
        throw new Error("Management data escaped role restrictions");
      if (
        role === "sales" &&
        (deskingTables.some((table) => records![table]?.length) ||
          records.inventory.some((v) => "cost" in v || "recon" in v))
      )
        throw new Error(
          "Desking data or vehicle costs escaped salesperson restrictions",
        );
      const pricing = records.product_pricing?.[0];
      if (role === "owner" && pricing?.active && pricing.active_revision) {
        const config = pricingConfigSchema.parse(pricing.active);
        const example = {
          protection_plan: "deluxe" as const,
          term_months: 6,
          mileage_limit: 6000,
          price: 399.5,
        };
        const zero = protectionCost(
          { ...example, deductible: 0 },
          config,
          pricing.active_revision,
        );
        const fiveHundred = protectionCost(
          { ...example, deductible: 500 },
          config,
          pricing.active_revision,
        );
        if (!zero || !fiveHundred)
          throw new Error("Live protection pricing is incomplete");
        console.log(
          `Verified live protection pricing revision ${pricing.active_revision}: six-month Deluxe calculated cost $${zero.scheduled_cost.toFixed(2)} at $0 deductible; $${fiveHundred.scheduled_cost.toFixed(2)} at $500 deductible.`,
        );
      }
    }
    console.log(
      `Verified production workspace REST reads: ${workspaceTables.length} tables with owner, Finance Manager and salesperson filters.`,
    );
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Workspace verification failed",
    );
    process.exitCode = 1;
  }
}
void main();
