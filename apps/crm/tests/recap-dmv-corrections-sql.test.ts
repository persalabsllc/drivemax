import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import type { Workspace } from "../lib/model";
import type { Sale } from "../lib/operations";
import { recapDmvTimeline } from "../lib/recap-dmv-timeline";
import type { InventoryPrep } from "../lib/sales-work-schema";
import { titleValues, type TempTag, type TitleCase } from "../lib/title-clerk";
import type { InventoryVehicle } from "../lib/vehicles";

const org = "d5a1c100-0000-4000-8000-000000000001";

test("historical jacket dates and registered markers survive corrections and print for the exact sale", async () => {
  const db = new PGlite();
  const owner = randomUUID(),
    stock = randomUUID(),
    customer = randomUUID();
  const rows = async <T>(sql: string, args: unknown[] = []) =>
    (await db.query<T>(sql, args)).rows;
  const command = (value: unknown, actor: string = owner, tenant = org) =>
    db.query("select public.dmcrm_command($1,$2,$3::jsonb)", [
      tenant,
      actor,
      value,
    ]);
  // JSON uses the same date-only wire format returned by the workspace API.
  const records = async <T>(table: string): Promise<T[]> =>
    (
      await rows<{ item: T }>(
        `select to_jsonb(r) item from public.dmcrm_${table} r where org_id=$1`,
        [org],
      )
    ).map((r) => r.item);
  const getCase = async (sale: string) =>
    (await records<TitleCase>("title_cases")).find((c) => c.sale_id === sale)!;
  const timeline = async (saleId: string) => {
    const [inventory, inventory_prep, title_cases, temp_tags, sales] =
      await Promise.all([
        records<InventoryVehicle>("inventory"),
        records<InventoryPrep>("inventory_prep"),
        records<TitleCase>("title_cases"),
        records<TempTag>("temp_tags"),
        records<Sale>("sales"),
      ]);
    const dealer = (
      await rows<{ item: Workspace["org"] }>(
        "select to_jsonb(o) item from dmcrm_orgs o where id=$1",
        [org],
      )
    )[0].item;
    return recapDmvTimeline(
      { org: dealer, inventory, inventory_prep, title_cases, temp_tags },
      sales.find((s) => s.id === saleId)!,
    );
  };
  const snapshotSale = async (
    kind: "linked" | "manual" | "text-only",
    assigned: string,
  ) => {
    const linked = kind === "linked",
      textOnly = kind === "text-only";
    const sale = randomUUID(),
      opportunity = randomUUID();
    const vehicle = { vin: "5TDZZRFH0HS205555", stock_number: "SAMPLE-007" };
    const stockId = linked ? stock : null;
    await db.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,assigned_to,vehicle_interest,inventory_id,vehicle_details) values($1,$2,$3,$4,'Sample Highlander',$5,$6)",
      [
        opportunity,
        org,
        customer,
        assigned,
        stockId,
        textOnly ? null : vehicle,
      ],
    );
    await db.query(
      "insert into dmcrm_sales(id,org_id,opportunity_id,customer_id,sold_on,snapshot) values($1,$2,$3,$4,'2020-09-18',$5)",
      [
        sale,
        org,
        opportunity,
        customer,
        {
          customer: { id: customer, name: "Sample Customer" },
          opportunity: {
            id: opportunity,
            inventory_id: stockId,
            vehicle_interest: "Sample Highlander",
            vehicle_details: textOnly
              ? null
              : {
                  ...vehicle,
                  ...(linked ? { acquired_on: "2020-09-01" } : {}),
                },
          },
          quote: textOnly
            ? {
                inventory_id: stock,
                vehicle: "Unrelated quote",
                vehicle_details: { ...vehicle, acquired_on: "2020-09-01" },
              }
            : null,
        },
      ],
    );
    return sale;
  };
  const dealershipStaff = async (role: "sales" | "finance", name: string) => {
    const user = randomUUID(),
      staff = randomUUID(),
      email = name + "@example.invalid";
    await db.query("insert into auth.users(id,email) values($1,$2)", [
      user,
      email,
    ]);
    await db.query(
      "insert into dmcrm_members(org_id,user_id,name,role) values($1,$2,$3,$4)",
      [org, user, name, role],
    );
    await db.query(
      "insert into dmcrm_staff(id,org_id,user_id,name,email,role) values($1,$2,$3,$4,$5,$6)",
      [staff, org, user, name, email, role],
    );
    return { user, staff };
  };

  try {
    await db.exec(
      "create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb default '{}'); create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[])",
    );
    for (const name of [
      "202609070001_control_room.sql",
      "202610190001_lead_notifications.sql",
    ])
      await db.exec(
        await readFile(
          new URL("../../../supabase/migrations/" + name, import.meta.url),
          "utf8",
        ),
      );
    await db.query(
      "insert into auth.users(id,email) values($1,'owner@example.invalid')",
      [owner],
    );
    await db.query(
      "insert into staff(id,email,name,role) values($1,'owner@example.invalid','Sample Owner','owner')",
      [owner],
    );
    const migrations = (await readdir(new URL("../db/", import.meta.url)))
      .filter((n) => /^\d{3}_.*\.sql$/.test(n))
      .sort();
    const migrate = async (name: string) =>
      db.exec(
        await readFile(new URL("../db/" + name, import.meta.url), "utf8"),
      );
    for (const name of migrations.filter((n) => n < "059_"))
      await migrate(name);

    const finance = await dealershipStaff("finance", "finance"),
      otherFinance = await dealershipStaff("finance", "finance2"),
      sales = await dealershipStaff("sales", "sales");
    await db.query(
      "insert into dmcrm_customers(id,org_id,name) values($1,$2,'Sample Customer')",
      [customer, org],
    );
    await db.query(
      "insert into dmcrm_inventory(id,org_id,vin,stock_number,year,make,model,mileage,cost,price,acquired_on,status) values($1,$2,'5TDZZRFH0HS205555','SAMPLE-007',2017,'Toyota','Highlander',75000,5000,9000,'2020-09-02','sold')",
      [stock, org],
    );
    await db.query(
      "insert into dmcrm_inventory_prep(id,org_id,title_received) values($1,$2,true)",
      [stock, org],
    );
    const linked = await snapshotSale("linked", finance.staff),
      manual = await snapshotSale("manual", finance.staff),
      textOnly = await snapshotSale("text-only", finance.staff);
    for (const name of migrations.filter((n) => n >= "059_"))
      await migrate(name);
    const file = await getCase(linked),
      manualFile = await getCase(manual);
    const receipt = (received_on: string | null, revision: number) => ({
      type: "save_stock_title_receipt",
      id: stock,
      revision,
      received_on,
    });
    const manualDates = (
      id: string,
      revision: number,
      purchase_on: string | null,
      title_received_on: string | null,
    ) => ({
      type: "save_manual_title_dates",
      id,
      revision,
      purchase_on,
      title_received_on,
      reference: "",
    });
    const textFile = await getCase(textOnly);
    assert.equal(
      (await timeline(textOnly)).find((r) => r.key === "purchase")?.date,
      null,
      "A free-text sold vehicle cannot inherit an unrelated quote's stock dates",
    );
    await command(
      manualDates(textFile.id, textFile.revision, "2020-08-20", "2020-08-24"),
      finance.user,
    );
    assert.deepEqual(
      (await timeline(textOnly))
        .filter((r) => ["purchase", "title-received"].includes(r.key))
        .map((r) => r.date),
      ["2020-08-20", "2020-08-24"],
    );
    const initial = await timeline(linked);
    assert.equal(initial.find((r) => r.key === "purchase")?.date, "2020-09-02");
    assert.equal(initial.find((r) => r.key === "title-received")?.date, null);
    assert.match(
      initial.find((r) => r.key === "title-received")?.detail ?? "",
      /received.*date not recorded/i,
    );
    assert.equal(
      (await timeline(manual)).find((r) => r.key === "purchase")?.date,
      null,
      "matching customer and VIN do not imply the same stock record",
    );
    await assert.rejects(command(receipt("2020-09-03", 0), sales.user));
    await assert.rejects(command(receipt("2099-01-01", 0)));
    await command(receipt("2020-09-03", 0));
    await assert.rejects(command(receipt("2020-09-04", 0)), /changed|refresh/i);
    await command(receipt("2020-09-06", 1));

    await assert.rejects(
      command(manualDates(file.id, file.revision, "2020-09-09", null)),
      /linked inventory/i,
    );
    const original = manualDates(
      manualFile.id,
      manualFile.revision,
      "2020-09-08",
      "2020-09-11",
    );
    await assert.rejects(command(original, sales.user));
    await assert.rejects(command(original, otherFinance.user));
    await assert.rejects(command(original, owner, randomUUID()));
    await assert.rejects(
      command({ ...original, purchase_on: "2020-10-01" }, finance.user),
    );
    await command(original, finance.user);
    await assert.rejects(
      command({ ...original, title_received_on: "2020-09-12" }, finance.user),
      /changed|refresh/i,
    );
    const updated = await getCase(manual);
    await command(
      manualDates(updated.id, updated.revision, "2020-09-09", "2020-09-12"),
      finance.user,
    );

    await db.query(
      "select dmcrm_tag_stock_action($1,$2,'receive',$3::text[],'2020-09-01','Sample stock')",
      [org, owner, ["TAG101", "TAG102", "TAG103"]],
    );
    const issue = (
      id: string,
      case_id: string,
      number: string,
      issued_on: string,
      closed_on: string | null,
      revision = 0,
    ) =>
      command({
        type: "save_temp_tag",
        id,
        case_id,
        revision,
        values: {
          number,
          issued_on,
          expires_on: "2020-10-15",
          status: closed_on ? "replaced" : "active",
          closed_on,
          notes: "Documented replacement",
        },
      });
    const first = randomUUID();
    await issue(first, file.id, "TAG101", "2020-09-18", null);
    await issue(first, file.id, "TAG101", "2020-09-18", "2020-09-20");
    await issue(randomUUID(), file.id, "TAG102", "2020-09-20", null);
    await issue(randomUUID(), manualFile.id, "TAG103", "2020-09-19", null);
    const submit = async (date: string) => {
      const c = await getCase(linked);
      await command({
        type: "save_title_case",
        id: c.id,
        revision: c.revision,
        values: { ...titleValues(c), status: "at_dmv", submitted_on: date },
      });
    };
    await submit("2020-09-22");
    await submit("2020-09-24");
    const corrected = await timeline(linked);
    assert.deepEqual(
      corrected.map((r) => [r.label, r.date, r.tagNumber]),
      [
        ["Vehicle purchased", "2020-09-02", undefined],
        ["Title received by dealership", "2020-09-06", undefined],
        ["Vehicle sold", "2020-09-18", undefined],
        ["Temporary tag marker", "2020-09-18", "TAG101"],
        ["Temporary tag marker", "2020-09-20", "TAG102"],
        ["Paperwork taken to DMV", "2020-09-24", undefined],
      ],
    );
    assert.match(
      corrected.find((r) => r.tagNumber === "TAG101")?.detail ?? "",
      /Replaced/,
    );
    const manualResult = await timeline(manual);
    assert.deepEqual(
      manualResult
        .filter((r) => ["purchase", "title-received"].includes(r.key))
        .map((r) => r.date),
      ["2020-09-09", "2020-09-12"],
    );
    assert.deepEqual(
      manualResult.filter((r) => r.tagNumber).map((r) => r.tagNumber),
      ["TAG103"],
    );
    await command(receipt(null, 2));
    assert.equal(
      (await timeline(linked)).find((r) => r.key === "title-received")?.date,
      null,
    );
  } finally {
    await db.close();
  }
});
