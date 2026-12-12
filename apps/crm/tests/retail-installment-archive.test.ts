import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const org = "d5a1c100-0000-4000-8000-000000000001";
test("retail installment archive binds the agreed proposal and preserves the first exact PDF across retries and redisclosure", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb default '{}');
      create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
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
    const actor = randomUUID(),
      customer = randomUUID(),
      opportunity = randomUUID();
    await db.query(
      "insert into auth.users(id,email) values($1,'fixture@example.invalid')",
      [actor],
    );
    await db.query(
      "insert into staff(id,email,name,role) values($1,'fixture@example.invalid','Fixture','owner')",
      [actor],
    );
    for (const f of (await readdir(new URL("../db/", import.meta.url)))
      .filter((f) => /^\d{3}_.+\.sql$/.test(f))
      .sort())
      await db.exec(
        await readFile(new URL("../db/" + f, import.meta.url), "utf8"),
      );
    const one = async <T>(sql: string, params: unknown[] = []) =>
      (await db.query<T>(sql, params)).rows[0];
    const vehicle = {
      vin: "5TDZZRFH0HS205555",
      year: 2017,
      make: "Toyota",
      model: "Highlander",
      mileage: 106000,
      stock_number: "ABC-12",
    };
    await db.query(
      "insert into dmcrm_customers(id,org_id,name) values($1,$2,'Fictional Buyer')",
      [customer, org],
    );
    await db.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,vehicle_interest,vehicle_details) values($1,$2,$3,'2017 Toyota Highlander',$4)",
      [opportunity, org, customer, vehicle],
    );
    const makeAgreed = async (source: string) => {
      const id = randomUUID();
      await db.query(
        "insert into dmcrm_quotes(id,org_id,customer_id,opportunity_id,vehicle,values,vehicle_details) values($1,$2,$3,$4,'2017 Toyota Highlander',$5,$6)",
        [
          id,
          org,
          customer,
          opportunity,
          {
            mode: "finance",
            financingSource: source,
            purchaseDate: "2026-12-20",
          },
          vehicle,
        ],
      );
      await db.query(
        "update dmcrm_opportunities set agreed_quote_id=$1 where id=$2",
        [id, opportunity],
      );
      return id;
    };
    const quote = await makeAgreed("drive-max");
    const versions = await one<{ o: string; c: string }>(
      "select o.updated_at::text o,c.updated_at::text c from dmcrm_opportunities o join dmcrm_customers c on c.id=o.customer_id where o.id=$1",
      [opportunity],
    );
    const original = Buffer.from(
      "%PDF-1.7\nfixture of immutable contents\n%%EOF",
    );
    const digest = (bytes: Buffer | string) =>
      createHash("sha256").update(bytes).digest("hex");
    const reviewed = digest("A");
    const issue = async (
      q = quote,
      review = reviewed,
      user = actor,
      customerVersion = versions.c,
      pdf = original,
      checksum = digest(pdf),
    ) =>
      (
        await one<{ id: string }>(
          "select dmcrm_issue_retail_installment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) id",
          [
            org,
            user,
            opportunity,
            q,
            versions.o,
            customerVersion,
            review,
            { version: 1, fixture: "frozen" },
            { termsConfirmed: true },
            pdf.toString("base64"),
            checksum,
          ],
        )
      ).id;
    await assert.rejects(
      issue(quote, reviewed, randomUUID()),
      /Desking access required/,
    );
    await assert.rejects(
      issue(quote, reviewed, actor, "1990-01-01"),
      /Deal changed/,
    );
    await assert.rejects(
      issue(quote, reviewed, actor, versions.c, original, digest("wrong")),
      /Invalid contract archive/,
    );
    const first = await issue();
    assert.equal(await issue(), first);
    await assert.rejects(
      issue(quote, digest("changed")),
      /Another original was issued/,
    );
    const archived = await one<{
      hex: string;
      sha256: string;
      kind: string;
      snapshot: { fixture: string };
      path: string;
    }>(
      `
      select encode(r.pending_pdf,'hex') hex, r.snapshot, f.sha256, f.kind, f.path
      from dmcrm_retail_installments r join dmcrm_deal_files f on f.id=r.file_id where r.file_id=$1`,
      [first],
    );
    assert.deepEqual(Buffer.from(archived.hex, "hex"), original);
    assert.equal(archived.sha256, digest(original));
    assert.equal(archived.snapshot.fixture, "frozen");
    assert.equal(
      archived.path,
      `${org}/${opportunity}/retail-installment/${first}.pdf`,
    );
    assert.equal(archived.kind, "packet");
    const external = await makeAgreed("external");
    await assert.rejects(issue(external), /Drive Max financing required/);
    assert.equal(await issue(), first);
    const second = await makeAgreed("drive-max");
    await assert.rejects(issue(external), /Agreed proposal changed/);
    assert.notEqual(await issue(second, digest("B")), first);
    assert.equal(
      (
        await one<{ n: number }>(
          "select count(*)::int n from dmcrm_retail_installments where opportunity_id=$1",
          [opportunity],
        )
      ).n,
      2,
    );
    await assert.rejects(
      db.query("update dmcrm_deal_files set sha256=$1 where id=$2", [
        digest("replaced"),
        first,
      ]),
      /Archived documents cannot be overwritten/,
    );
    const access = await one<{ can_read: boolean; can_modify: boolean }>(
      "select has_table_privilege('authenticated','dmcrm_retail_installments','select') can_read,has_column_privilege('service_role','dmcrm_retail_installments','snapshot','update') can_modify",
    );
    assert.equal(access.can_read, false);
    assert.equal(access.can_modify, false);
    await db.query(
      "update dmcrm_retail_installments set pending_pdf=null where file_id=$1",
      [first],
    );
    assert.equal(
      (
        await one<{ sha256: string }>(
          "select sha256 from dmcrm_deal_files where id=$1",
          [first],
        )
      ).sha256,
      digest(original),
    );
  } finally {
    await db.close();
  }
});
