import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PDFDocument } from "pdf-lib";
import { buildInventoryPrintPdf } from "../lib/inventory-print-pdf";
import {
  guideDraftFromTerms,
  defaultGuideTerms,
  standardWrittenWarranty,
} from "../lib/buyers-guide";
import { tagNumbers } from "../lib/tag-register";
import { originalArchive } from "../lib/deal-inspection";
import { titleChecks } from "../lib/title-clerk";
import { verifyTitleClerk } from "../scripts/verify-title-clerk.mjs";

test("Spanish Guide renders each warranty option on the official front and reverse", async () => {
  const v = {
    vin: "1HGCM82633A004352",
    year: 2003,
    make: "Honda",
    model: "Accord",
    trim: "",
    stock_number: "D5",
    mileage: 100,
    color: "Red",
  };
  const stock = defaultGuideTerms();
  assert.equal(standardWrittenWarranty(stock), true);
  assert.equal(standardWrittenWarranty({ ...stock, parts: "50" }), false);
  for (const warranty of ["dealer", "as_is", "implied"] as const) {
    const bytes = await buildInventoryPrintPdf(
      v,
      guideDraftFromTerms({ ...stock, guideLanguage: "es", warranty }, 0),
      async (url) => {
        assert.equal(url, "/print-materials/ftc-buyers-guide-es.pdf");
        const bytes = await readFile("public" + url);
        assert.equal(
          createHash("sha256").update(bytes).digest("hex"),
          "04c56ea52392601b9fb594ae838b95e1b3ec2513db9967a5a7d5101ccd0d3aaa",
        );
        return bytes;
      },
    );
    assert.equal((await PDFDocument.load(bytes)).getPageCount(), 2);
  }
});
test("receipt ranges retain leading zeroes and reject gaps across book prefixes", () => {
  assert.deepEqual(tagNumbers("NC-001", "NC003"), ["NC001", "NC002", "NC003"]);
  assert.throws(() => tagNumbers("NC001", "SC004"));
  assert.throws(() => tagNumbers("0000", "0500"));
});
test("inspection ZIP preserves original bytes and includes a central directory", async () => {
  const bytes = new Uint8Array([0, 255, 21]);
  const zip = new Uint8Array(
    await originalArchive([{ name: "scan.pdf", bytes }]).arrayBuffer(),
  );
  const view = new DataView(zip.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  const start = 30 + view.getUint16(26, true);
  assert.deepEqual(zip.slice(start, start + 3), bytes);
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50);
});
test("paperwork migration enforces received serials, frozen Guide and optimistic concurrency", async () => {
  const pg = new PGlite();
  const org = "d5a1c100-0000-4000-8000-000000000001",
    owner = randomUUID();
  try {
    await pg.exec(
      "create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb default '{}');create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);",
    );
    for (const f of [
      "202609070001_control_room.sql",
      "202610190001_lead_notifications.sql",
    ])
      await pg.exec(await readFile("../../supabase/migrations/" + f, "utf8"));
    await pg.query(
      "insert into auth.users(id,email) values($1,'paperwork@example.invalid')",
      [owner],
    );
    await pg.query(
      "insert into staff(id,email,name,role) values($1,'paperwork@example.invalid','Paperwork owner','owner')",
      [owner],
    );
    for (const f of (await readdir("db"))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f) && f < "054_")
      .sort())
      await pg.exec(await readFile("db/" + f, "utf8"));
    const buyer = randomUUID(),
      opp = randomUUID();
    await pg.query(
      "insert into dmcrm_customers(id,org_id,name) values($1,$2,'Fictional customer')",
      [buyer, org],
    );
    await pg.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,vehicle_interest) values($1,$2,$3,'Fictional vehicle')",
      [opp, org, buyer],
    );
    const request = {
      scope: "deal",
      id: opp,
      revision: 0,
      terms: { ...defaultGuideTerms(), warranty: "as_is" },
      reason: "Reviewed by manager",
    };
    const save = () =>
      pg.query("select dmcrm_save_guide_terms($1,$2,$3::jsonb)", [
        org,
        owner,
        JSON.stringify(request),
      ]);
    await save();
    await assert.rejects(save(), /Guide changed/);
    await pg.query("update dmcrm_opportunities set status='sold' where id=$1", [
      opp,
    ]);
    await assert.rejects(save(), /Deal closed/);
    assert.equal(
      (
        await pg.query<{ guide_terms: { warranty: string } }>(
          "select guide_terms from dmcrm_opportunities where id=$1",
          [opp],
        )
      ).rows[0].guide_terms.warranty,
      "as_is",
    );
    const serial = "QA00001";
    await pg.query(
      "select dmcrm_tag_stock_action($1,$2,'receive',$3::text[],current_date,'book')",
      [org, owner, [serial]],
    );
    await assert.rejects(
      pg.query(
        "select dmcrm_tag_stock_action($1,$2,'receive',$3::text[],current_date,'repeat')",
        [org, owner, [serial]],
      ),
    );
    const oid = randomUUID();
    await pg.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,vehicle_interest) values($1,$2,$3,'Another vehicle')",
      [oid, org, buyer],
    );
    const cmd = (value: unknown) =>
      pg.query("select dmcrm_command($1,$2,$3::jsonb)", [
        org,
        owner,
        JSON.stringify(value),
      ]);
    await cmd({ type: "close_opportunity", id: oid, outcome: "sold" });
    const current = (
      await pg.query<{ id: string; revision: number }>(
        "select id,revision from dmcrm_title_cases where opportunity_id=$1",
        [oid],
      )
    ).rows[0];
    const dt = (
      await pg.query<{ today: string }>(
        "select (now() at time zone 'America/New_York')::date::text today",
      )
    ).rows[0].today;
    const values = {
      status: "complete",
      checklist: Object.fromEntries(
        Object.keys(titleChecks).map((k) => [k, "done"]),
      ),
      notes: "",
      pending_reason: "",
      ready_on: null,
      submitted_on: dt,
      completed_on: dt,
      next_action_on: null,
    };
    const store = (v: unknown) =>
      cmd({
        type: "save_title_case",
        id: current.id,
        revision: current.revision,
        values: v,
      });
    await assert.rejects(store(values), /reviewed file or a reason/);
    const missingTag = () =>
      cmd({
        type: "save_temp_tag",
        id: randomUUID(),
        case_id: current.id,
        revision: 0,
        values: {
          number: "NOTRECEIVED",
          issued_on: dt,
          expires_on: dt,
          status: "active",
          closed_on: null,
          notes: "",
        },
      });
    await assert.rejects(missingTag(), /Receive this tag/);
    const evidence = Object.fromEntries(
      ["buyer_signatures", "dmv_receipt", "transfer_verified"].map((k) => [
        k,
        { file_id: null, reason: "Paper original reviewed in test jacket" },
      ]),
    );
    await assert.rejects(
      store({ ...values, evidence, signed_jacket_file_id: randomUUID() }),
      /signed file belonging/,
    );
    await store({ ...values, evidence });
    await pg.exec("begin");
    await verifyTitleClerk(pg);
    await pg.exec("rollback");
  } finally {
    await pg.close();
  }
});
