import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { demoWorkspace } from "../lib/demo";
import { defaultQuote, demoCommand, type Quote } from "../lib/model";

test("closing a demo sale the following day preserves the purchase date across title, sale and follow-up", () => {
  const ws = demoWorkspace(new Date("2026-01-31T17:00:00Z"));
  const o = ws.opportunities.find((v) => v.status === "working")!;
  o.trade = null;
  o.trade_vehicle = "";
  const vehicle = ws.inventory[0];
  o.inventory_id = vehicle.id;
  o.vehicle_details = vehicle;
  const q: Quote = {
    id: randomUUID(),
    org_id: o.org_id,
    opportunity_id: o.id,
    customer_id: o.customer_id,
    vehicle: o.vehicle_interest,
    vehicle_details: vehicle,
    inventory_id: vehicle.id,
    created_at: "2026-01-31T17:00:00Z",
    values: {
      ...defaultQuote,
      price: 7000,
      apr: 10,
      months: 24,
      daysToFirstPayment: 30,
      vehicleModelYear: vehicle.year!,
      mode: "finance",
      financingSource: "drive-max",
      purchaseDate: "2026-01-31",
      taxMode: "auto",
    },
    trade_snapshot: null,
    trade_input: null,
  };
  o.agreed_quote_id = q.id;
  ws.quotes.unshift(q);
  const sold = demoCommand(
    ws,
    {
      type: "close_opportunity",
      id: o.id,
      outcome: "sold",
      accepted_quote_id: q.id,
      expected_agreed_quote_id: q.id,
    },
    new Date("2026-02-01T15:00:00Z"),
  );
  const closed = sold.opportunities.find((x) => x.id === o.id)!;
  assert.equal(closed.sold_on, "2026-01-31");
  assert.equal(closed.sale_snapshot!.customer.sold_on, "2026-01-31");
  assert.equal(
    sold.sales!.find((x) => x.opportunity_id === o.id)!.sold_on,
    "2026-01-31",
  );
  assert(
    sold.tasks.some(
      (x) =>
        x.opportunity_id === o.id &&
        x.kind === "sold_followup" &&
        x.due_date === "2026-02-02",
    ),
  );
  assert.throws(
    () =>
      demoCommand(
        ws,
        { type: "mark_sold", customer_id: o.customer_id },
        new Date("2026-01-30T15:00:00Z"),
      ),
    /before its contract purchase date/,
  );
});

test("database close freezes the agreed in-house date before downstream records, preserves ordinary sales and rolls back premature close", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
      create schema auth;create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb default '{}');
      create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
    for (const f of [
      "202609070001_control_room.sql",
      "202610190001_lead_notifications.sql",
    ])
      await db.exec(
        await readFile(
          new URL("../../../supabase/migrations/" + f, import.meta.url),
          "utf8",
        ),
      );
    const actor = randomUUID();
    await db.query(
      "insert into auth.users(id,email) values($1,'synthetic-close@example.invalid')",
      [actor],
    );
    await db.query(
      "insert into staff(id,email,name,role) values($1,'synthetic-close@example.invalid','Sample','owner')",
      [actor],
    );
    for (const f of (await readdir(new URL("../db/", import.meta.url)))
      .filter((f) => /^\d{3}_.+\.sql$/.test(f))
      .sort())
      await db.exec(
        await readFile(new URL("../db/" + f, import.meta.url), "utf8"),
      );
    const org = "d5a1c100-0000-4000-8000-000000000001";
    const one = async <T>(sql: string, params: unknown[] = []) =>
      (await db.query<T>(sql, params)).rows[0];
    const dates = await one<{
      today: string;
      yesterday: string;
      tomorrow: string;
    }>(
      `select d::text today,(d-1)::text yesterday,(d+1)::text tomorrow from (select (now() at time zone 'America/New_York')::date d) a`,
    );
    async function createSale(source: string, date: string) {
      const c = randomUUID(),
        o = randomUUID(),
        q = randomUUID();
      const vehicle = {
        vin: "1GNSKDKD7MR100251",
        year: 2015,
        make: "Test",
        model: "Sedan",
        stock_number: o.slice(0, 8),
        mileage: 90000,
      };
      const values = {
        ...defaultQuote,
        price: 7000,
        apr: 10,
        months: 24,
        daysToFirstPayment: 30,
        vehicleModelYear: 2015,
        mode: "finance",
        financingSource: source,
        purchaseDate: date,
        taxMode: "auto",
      };
      await db.query(
        "insert into dmcrm_customers(id,org_id,name) values($1,$2,'Synthetic buyer')",
        [c, org],
      );
      await db.query(
        "insert into dmcrm_opportunities(id,org_id,customer_id,vehicle_interest,vehicle_details) values($1,$2,$3,'2015 Test Sedan',$4)",
        [o, org, c, vehicle],
      );
      const insert =
        "insert into dmcrm_quotes(id,org_id,customer_id,opportunity_id,vehicle,values,vehicle_details,created_at) values($1,$2,$3,$4,'2015 Test Sedan',$5,$6,$7)";
      await db.query(insert, [
        q,
        org,
        c,
        o,
        values,
        vehicle,
        "2025-03-01T10:00:00Z",
      ]);
      await db.query(insert, [
        randomUUID(),
        org,
        c,
        o,
        { ...values, financingSource: "external" },
        vehicle,
        "2025-03-02T10:00:00Z",
      ]);
      const run = () =>
        db.query("select public.dmcrm_command($1,$2,$3)", [
          org,
          actor,
          {
            type: "close_opportunity",
            id: o,
            outcome: "sold",
            accepted_quote_id: q,
            expected_agreed_quote_id: null,
          },
        ]);
      return { o, q, run };
    }
    const first = await createSale("drive-max", dates.yesterday);
    await first.run();
    const record = await one<{
      sold: string;
      posted: string;
      buyer: string;
      sale: string;
      snapshot: string;
      quote: string;
    }>(
      `select o.sold_on::text sold,(o.closed_at at time zone 'America/New_York')::date::text posted,o.sale_snapshot#>>'{customer,sold_on}' buyer,s.sold_on::text sale,s.snapshot#>>'{opportunity,sold_on}' snapshot,s.snapshot#>>'{quote,id}' quote
      from dmcrm_opportunities o join dmcrm_sales s on s.opportunity_id=o.id where o.id=$1`,
      [first.o],
    );
    assert.deepEqual(record, {
      sold: dates.yesterday,
      posted: dates.today,
      buyer: dates.yesterday,
      sale: dates.yesterday,
      snapshot: dates.yesterday,
      quote: first.q,
    });
    const follow = await one<{ due: string }>(
      "select min(due_date)::text due from dmcrm_tasks where opportunity_id=$1 and kind='sold_followup'",
      [first.o],
    );
    assert.equal(follow.due, dates.tomorrow);
    const bank = await createSale("external", dates.yesterday);
    await bank.run();
    assert.equal(
      (
        await one<{ sold: string }>(
          "select sold_on::text sold from dmcrm_sales where opportunity_id=$1",
          [bank.o],
        )
      ).sold,
      dates.today,
    );
    const future = await createSale("drive-max", dates.tomorrow);
    await assert.rejects(future.run(), /before its contract purchase date/);
    assert.equal(
      (
        await one<{ n: number }>(
          "select count(*)::int n from dmcrm_sales where opportunity_id=$1",
          [future.o],
        )
      ).n,
      0,
    );
  } finally {
    await db.close();
  }
});
