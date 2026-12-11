import { verifyAccountEmail } from "./verify-account-email.mjs";
import { verifyWebsiteActivity } from "./verify-website-activity.mjs";
import { verifyCompanyChecks } from "./verify-company-checks.mjs";
import { configureCompanyCheckBank } from "./configure-company-check-bank.mjs";
import { verifyCustomerGallery } from "./verify-customer-gallery.mjs";
import { verifyDealJacket } from "./verify-deal-jacket.mjs";
import { verifyLenderFinance } from "./verify-lender-finance.mjs";
import { verifyWebsiteChat } from "./verify-website-chat.mjs";
import { verifyFinancePermissions } from "./verify-finance-permissions.mjs";
import { verifyProtectionClaims } from "./verify-protection-claims.mjs";
import { verifyProtectionPricing } from "./verify-protection-pricing.mjs";
import { verifyProtectionPackets } from "./verify-protection-packets.mjs";
import { verifyManagementService } from "./verify-management-service.mjs";
import { verifyProtection } from "./verify-protection.mjs";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import pg from "pg";
import { verifyWebsiteIntake } from "./verify-website-intake.mjs";
import { verifyInventoryWebsite } from "./verify-inventory-website.mjs";
import { verifyEmail } from "./verify-email.mjs";
import { verifyWorkflows } from "./verify-workflows.mjs";
import { verifyAppraisals } from "./verify-appraisals.mjs";
import { verifyTitleClerk } from "./verify-title-clerk.mjs";
import { verifyFacebook } from "./verify-facebook.mjs";
import { verifyDocumentVault } from "./verify-document-vault.mjs";
import { verifyCustomerLinks } from "./verify-customer-links.mjs";
import { verifyCustomerLicenses } from "./verify-customer-licenses.mjs";
import { verifyBusinessExpansion } from "./verify-business-expansion.mjs";
import { setupWorkflowScheduler } from "./setup-workflow-scheduler.mjs";
if (process.env.VERCEL_ENV === "production") {
  if (!process.env.POSTGRES_URL)
    throw new Error("CRM database configuration is required.");
  const url = new URL(process.env.POSTGRES_URL);
  if (url.hostname.endsWith(".pooler.supabase.com")) {
    url.searchParams.set("sslmode", "verify-full");
    url.searchParams.set(
      "sslrootcert",
      fileURLToPath(
        new URL("../certs/supabase-root-2021.crt", import.meta.url),
      ),
    );
  }
  const client = new pg.Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 15000,
    query_timeout: 20000,
  });
  try {
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout='15s'");
    await client.query("select pg_advisory_xact_lock(76102601)");
    await client.query(
      "create table if not exists public.dmcrm_schema_migrations (version text primary key, checksum text not null, applied_at timestamptz not null default now()); alter table public.dmcrm_schema_migrations enable row level security; revoke all on public.dmcrm_schema_migrations from public,anon,authenticated;",
    );
    const files = (await fs.readdir(new URL("../db/", import.meta.url)))
      .filter((n) => /^\d{3}_.*\.sql$/.test(n))
      .sort();
    for (const name of files) {
      const sql = await fs.readFile(
          new URL("../db/" + name, import.meta.url),
          "utf8",
        ),
        hash = createHash("sha256").update(sql).digest("hex");
      const { rows } = await client.query(
        "select checksum from public.dmcrm_schema_migrations where version=$1",
        [name],
      );
      if (rows.length) {
        if (rows[0].checksum !== hash)
          throw new Error("Applied migration changed");
        continue;
      }
      const baseline =
        name === "001_crm.sql" &&
        (
          await client.query(
            "select to_regclass('public.dmcrm_orgs') as existing",
          )
        ).rows[0].existing;
      if (!baseline) await client.query(sql);
      await client.query(
        "insert into public.dmcrm_schema_migrations(version,checksum) values($1,$2)",
        [name, hash],
      );
      console.log(
        baseline
          ? "Existing CRM foundation recorded."
          : "Applied CRM migration: " + name,
      );
    }
    await verifyAccountEmail(client);
    await configureCompanyCheckBank(client, process.env.DMCRM_CHECK_BANK);
    await configureCompanyCheckBank(client, process.env.DMCRM_CHECK_BANK_PURCHASING, "d5a1c100-0000-4000-8000-000000007677");
    // Legacy fixtures use explicit manual costs. Temporarily isolate them from
    // any approved live schedule; the outer savepoint restores all settings.
    await client.query("savepoint legacy_release_fixtures");
    await client.query(
      "update dmcrm_product_pricing set active=null,active_revision=null",
    );
    await verifyWebsiteIntake(client);
    console.log(
      "Verified website-to-CRM intake with rolled-back fixtures: contact, test drive, sell-your-car, retry deduplication.",
    );
    await verifyInventoryWebsite(client);
    console.log(
      "Verified CRM-to-website inventory with rolled-back fixtures: drafts, preserved merchandising, sold visibility, unwind, no duplicates.",
    );
    await verifyEmail(client);
    console.log(
      "Verified CRM email with rolled-back fixtures: drafts, idempotent sends, delivery events, replies, automatic acknowledgments.",
    );
    await verifyWorkflows(client);
    await verifyAppraisals(client);
    await verifyDocumentVault(client);
    await verifyTitleClerk(client);
    console.log(
      "Verified title clerk: sold queue, audited amount reviews, preserved sale records, tag history, private document links and resale isolation; all fixtures rolled back.",
    );
    await verifyFacebook(client);
    console.log(
      "Verified Facebook intake: retry deduplication and repeat messages, with all fixtures rolled back.",
    );
    await verifyCustomerLinks(client);
    console.log(
      "Verified customer merges and co-buyer profiles: correspondence, sold snapshots, private files, contact aliases, opt-outs and deal-specific co-buyers; all fixtures rolled back.",
    );
    await verifyCustomerLicenses(client);
    console.log(
      "Verified customer licenses: private access, idempotent filing, immutable originals and merge preservation; all fixtures rolled back.",
    );
    await verifyBusinessExpansion(client);
    await verifyManagementService(client);
    await verifyProtection(client);
    await verifyProtectionPackets(client);
    console.log(
      "Verified multi-product contract packets: atomic menu issuance, separate cancellation, unlimited mileage, key and maintenance limits; all fixtures rolled back.",
    );
    console.log(
      "Verified protection contracts: issuance, selected menu, immutable terms, mileage/time refunds, claims, NC fee cap and private access; all fixtures rolled back.",
    );
    console.log(
      "Verified duplicate review, existing-customer quotes, money receipts and corrections, advertising history and private insurance archives; all fixtures rolled back.",
    );
    console.log(
      "Verified document vault with rolled-back fixtures: private storage, historical stock/VIN, idempotent filing and retention protection.",
    );
    console.log(
      "Verified appraisals with rolled-back fixtures: approval, ACV isolation, audit revisions and immutable saved quotes.",
    );
    console.log(
      "Verified workflows with rolled-back fixtures: appointment changes, reminder cancellation, customer responses and no persistent test emails.",
    );
    await client.query("rollback to savepoint legacy_release_fixtures");
    await verifyProtectionPricing(client);
    console.log(
      "Verified draft approval, six-month/deductible costing, menu and standalone contract allocations, frozen historical costs and claims fund transactions; all fixtures rolled back.",
    );
    await verifyProtectionClaims(client);
    await verifyWebsiteChat(client);
    await verifyWebsiteActivity(client);
    console.log(
      "Verified website activity: private reports, assigned customer journeys, visitor deduplication, conversion attribution and retention; all fixtures rolled back.",
    );
    await verifyFinancePermissions(client);
    await verifyLenderFinance(client);
    await verifyDealJacket(client);
    console.log("Verified agreed proposal, tax review, closing snapshot, and funding ownership with rolled-back fixtures.");
    console.log(
      "Verified lender reserve, bank fees, sale snapshots, commission calculations and audited settlement corrections; all fixtures rolled back.",
    );
    console.log(
      "Verified Finance Manager permissions, restricted sales costs, quote and contract access, role downgrades and global settings denial; all fixtures rolled back.",
    );
    console.log(
      "Verified contract-linked open claims, paid history, duplicate prevention, fund reconciliation and private access; all fixtures rolled back.",
    );
    await verifyCustomerGallery(client);
    console.log("Verified customer gallery: private drafts, manager-only storage, and organization isolation; fixtures rolled back.");
    await verifyCompanyChecks(client);
    console.log("Verified owner-only company checks: exact amounts, unique numbering, retry protection, print confirmation and void history; fixtures rolled back.");
    await setupWorkflowScheduler(client);
    console.log(
      "Configured existing database scheduler: five-minute CRM email and device-notification checks.",
    );
    // PostgREST refreshes its table/function cache asynchronously after DDL.
    // Deliver the notification at commit; the REST release check waits for it.
    await client.query("notify pgrst, 'reload schema'");
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => {});
    console.error(
      "CRM migration failed. Code:",
      /^[A-Z0-9_]+$/.test(e?.code || "") ? e.code : "UNKNOWN",
    );
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
