import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { verifyDealJacket } from "../scripts/verify-deal-jacket.mjs";
import { newAppraisalData } from "../lib/appraisals";
import { commandSchema } from "../lib/model";
test("stock acquisition, reconciled actuals, buyer outcomes and audited disposition", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb default '{}');
   create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
    for (const file of [
      "202609070001_control_room.sql",
      "202610190001_lead_notifications.sql",
    ])
      await db.exec(
        await readFile(
          new URL("../../../supabase/migrations/" + file, import.meta.url),
          "utf8",
        ),
      );
    const owner = randomUUID();
    await db.query(
      "insert into auth.users(id,email) values($1,'lender-owner@example.invalid')",
      [owner],
    );
    await db.query(
      "insert into staff(id,email,name,role) values($1,'lender-owner@example.invalid','Fictional Owner','owner')",
      [owner],
    );
    for (const file of (await readdir(new URL("../db/", import.meta.url)))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f))
      .sort())
      await db.exec(
        await readFile(new URL("../db/" + file, import.meta.url), "utf8"),
      );
    const org = "d5a1c100-0000-4000-8000-000000000001";
    const one = async (sql: string, params: unknown[] = []) =>
      (await db.query<Record<string, any>>(sql, params)).rows[0];
    const cmd = async (p: Record<string, unknown>) =>
      (
        await one("select dmcrm_command($1,$2,$3::jsonb) id", [
          org,
          owner,
          JSON.stringify(commandSchema.parse(p)),
        ])
      ).id;
    const fixture = {
      ...newAppraisalData(),
      proposed_acv: 4000,
      target_value: 7200,
      vehicle: {
        vin: "1HGCM82633A004352",
        year: 2003,
        make: "Honda",
        model: "Accord",
        trim: "EX",
        mileage: 112000,
      },
      recon: [{ id: randomUUID(), label: "tires", amount: 225 }],
    };
    const appraisal = randomUUID();
    await cmd({
      type: "save_appraisal",
      id: appraisal,
      revision: 0,
      opportunity_id: null,
      source: "auction",
      status: "draft",
      data: fixture,
    });
    await cmd({ type: "approve_appraisal", id: appraisal, revision: 1 });
    const acquire = {
      type: "acquire_appraisal",
      request_id: randomUUID(),
      id: appraisal,
      revision: 2,
      seller: "Fixture Auction",
      seller_customer_id: null,
      stock_number: "RECON-QA",
      mileage: 112000,
      purchase: 3900,
      fees: 250,
      price: 7200,
      acquired_on: "2026-01-01",
    };
    const id = await cmd(acquire);
    assert.equal(id, await cmd(acquire));
    await assert.rejects(
      cmd({ ...acquire, request_id: randomUUID() }),
      /already been acquired/,
    );
    const read = () => one("select * from dmcrm_inventory where id=$1", [id]);
    const stock = await read();
    assert.equal(Number(stock.cost), 4150);
    assert.equal(Number(stock.recon), 0);
    assert.equal(
      (await one("select items from dmcrm_inventory_prep where id=$1", [id]))
        .items[0].amount,
      225,
    );
    const vehicle = {
      ...fixture.vehicle,
      stock_number: stock.stock_number,
      acquired_on: "2026-01-01",
      color: "",
      cost: 4150,
      recon: 0,
      price: 7200,
      status: "sold",
    };
    await assert.rejects(
      cmd({ type: "save_inventory", id, vehicle }),
      /Complete the retail sale/,
    );
    const post = {
      type: "post_stock_cost",
      request_id: randomUUID(),
      inventory_id: id,
      order_id: null,
      file_id: null,
      description: "Tires installed",
      vendor: "Vendor",
      reference: "Vendor invoice AC-44",
      amount: 237.55,
    };
    await cmd(post);
    await cmd(post);
    assert.equal(Number((await read()).recon), 237.55);
    await assert.rejects(
      cmd({ ...post, request_id: randomUUID() }),
      /already been posted/,
    );
    await assert.rejects(
      cmd({
        type: "save_inventory",
        id,
        vehicle: { ...vehicle, status: "in_stock", recon: 110 },
      }),
      /actual costs/,
    );
    const remove = {
      type: "reverse_stock_cost",
      request_id: randomUUID(),
      inventory_id: id,
      entry_id: post.request_id,
      reason: "Wrong invoice",
    };
    await cmd(remove);
    await cmd(remove);
    assert.equal(Number((await read()).recon), 0);
    await assert.rejects(
      cmd({ ...remove, request_id: randomUUID() }),
      /Refresh the stock/,
    );
    await cmd({ ...post, amount: 210, request_id: randomUUID() });
    await cmd({
      type: "review_stock_price",
      request_id: randomUUID(),
      inventory_id: id,
      online: 7200,
      asking: 7200,
      expires: "2099-01-01",
      reason: "December review",
    });
    const sale = {
      type: "dispose_stock",
      request_id: randomUUID(),
      inventory_id: id,
      proceeds: 5300,
      buyer: "Fixture auction",
      reason: "Wholesale",
      sold_on: "2026-01-02",
    };
    await cmd(sale);
    await cmd(sale);
    assert.equal((await read()).status, "sold");
    await assert.rejects(
      cmd({ ...post, request_id: randomUUID(), reference: "Other" }),
      /Only costs for active stock/,
    );
    await assert.rejects(
      cmd({
        type: "save_inventory",
        id,
        vehicle: { ...vehicle, status: "in_stock", recon: 210 },
      }),
      /return this vehicle to stock/,
    );
    assert.equal(
      Number(
        (
          await one(
            "select details->>'basis' basis from dmcrm_stock_entries where id=$1",
            [sale.request_id],
          )
        ).basis,
      ),
      4360,
    );
    await cmd({
      type: "reverse_stock_disposition",
      entry_id: sale.request_id,
      request_id: randomUUID(),
      inventory_id: id,
      reason: "Auction sale canceled",
    });
    assert.equal((await read()).status, "in_stock");
    const customer = (
      await one(
        "insert into dmcrm_customers(org_id,name) values($1,'Fixture customer') returning id",
        [org],
      )
    ).id;
    const outcome = {
      type: "set_buyer_match",
      id: customer,
      inventory_id: id,
      revision: 0,
      outcome: "interested",
    };
    await cmd(outcome);
    await assert.rejects(
      cmd({ ...outcome, outcome: "declined" }),
      /Refresh the matching/,
    );
    await cmd({ ...outcome, revision: 1, outcome: "appointment" });
    assert.equal(
      (
        await one(
          "select outcome from dmcrm_match_results where customer_id=$1",
          [customer],
        )
      ).outcome,
      "appointment",
    );
  } finally {
    await db.close();
  }
});
