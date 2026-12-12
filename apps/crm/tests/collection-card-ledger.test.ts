import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("scheduled debit claims once, blocks competing posting, and reconciles replayed captures and partial refunds", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
   create table dmcrm_sales(org_id uuid,id uuid,opportunity_id uuid,customer_id uuid,snapshot jsonb,unique(org_id,id));
   create table dmcrm_retail_installments(file_id uuid primary key,org_id uuid,opportunity_id uuid,quote_id uuid,snapshot jsonb);
   create table dmcrm_deal_files(org_id uuid,id uuid,opportunity_id uuid,customer_id uuid,kind text,document_date date,unique(org_id,id));
   create table dmcrm_collection_receipt_classes(org_id uuid,sale_id uuid);
   create table dmcrm_collection_entries(id uuid primary key default gen_random_uuid(),org_id uuid,sale_id uuid,kind text,amount_cents bigint,effective_on date,method text,reference text,note text,created_by uuid,source text,reverses_id uuid,unique(org_id,reference));
   create function dmcrm_lock_collection(p_org uuid,p_sale uuid,p_revision text) returns void language plpgsql as $$begin if p_revision<>'snapshot' then raise exception 'stale'; end if; perform 1 from public.dmcrm_sales where org_id=p_org and id=p_sale for update;end$$;`);
    await pg.exec(
      await readFile(
        new URL("../db/063_collections_cards.sql", import.meta.url),
        "utf8",
      ),
    );
    const [org, sale, actor, contract, document, quote, opportunity, customer] =
      Array.from({ length: 8 }, () => randomUUID());
    await pg.query("insert into dmcrm_sales values($1,$2,$3,$4,$5)", [
      org,
      sale,
      opportunity,
      customer,
      { quote: { id: quote } },
    ]);
    await pg.query(
      "insert into dmcrm_retail_installments values($1,$2,$3,$4,$5)",
      [contract, org, opportunity, quote, { buyer: { name: "Test Buyer" } }],
    );
    await pg.query(
      "insert into dmcrm_deal_files values($1,$2,$3,$4,'signed', (now() at time zone 'America/New_York')::date)",
      [org, document, opportunity, customer],
    );
    const rpc = async <T = string>(sql: string, args: unknown[] = []) =>
      (await pg.query<{ v: T }>("select " + sql + " v", args)).rows[0].v;
    const create = (file: string) =>
      rpc(
        "dmcrm_create_collection_consent($1,$2,$3,$4,'4242',20000,'acct_fixture',false,'snapshot')",
        [org, sale, actor, file],
      );
    await assert.rejects(create(randomUUID()));
    const card = await create(document);
    await assert.rejects(create(document));
    await pg.query(
      "update dmcrm_collection_cards set status='active' where id=$1",
      [card],
    );
    const due = "(now() at time zone 'America/New_York')::date";
    const reserve = (amount: number, rev: string) =>
      rpc(`dmcrm_reserve_collection_debit($1,$2,$3,$4,${due},$5,$6)`, [
        org,
        sale,
        actor,
        card,
        amount,
        rev,
      ]);
    await assert.rejects(reserve(20001, "snapshot"));
    await assert.rejects(reserve(12500, "stale"));
    const attempt = await reserve(12500, "snapshot");
    await assert.rejects(reserve(12500, "snapshot"));
    await assert.rejects(
      pg.query(
        "insert into dmcrm_collection_entries(org_id,sale_id,source) values($1,$2,'manual')",
        [org, sale],
      ),
    );
    await assert.rejects(
      pg.query("insert into dmcrm_collection_receipt_classes values($1,$2)", [
        org,
        sale,
      ]),
    );
    const submit = () =>
      rpc<boolean>(
        "dmcrm_submit_collection_debit($1,$2,'pi_fixture','snapshot')",
        [org, attempt],
      );
    assert.equal(await submit(), true);
    assert.equal(await submit(), false);
    const finish = (status: string, pi = "pi_fixture") =>
      rpc(`dmcrm_finish_collection_debit($1,$2,$3,$4,${due})`, [
        org,
        attempt,
        pi,
        status,
      ]);
    await assert.rejects(finish("paid", "pi_other"));
    await finish("processing");
    await finish("paid");
    await finish("paid");
    await finish("declined");
    assert.equal(
      await rpc(
        "(select count(*)::int from dmcrm_collection_entries where kind='payment')",
      ),
      1,
    );
    await assert.rejects(
      pg.query(
        "insert into dmcrm_collection_entries(org_id,sale_id,method,source,reference) values($1,$2,'External debit','manual','PI_FIXTURE')",
        [org, sale],
      ),
    );
    const reverse = (id: string, amt: number) =>
      rpc(`dmcrm_post_debit_reversal($1,$2,$3,$4,${due},'Refund')`, [
        org,
        attempt,
        id,
        amt,
      ]);
    await reverse("re_one", 5000);
    await reverse("re_one", 5000);
    await assert.rejects(reverse("re_one", 4999));
    await assert.rejects(reverse("re_tooMuch", 8000));
    await reverse("re_two", 7500);
    assert.equal(
      await rpc(
        "(select sum(amount_cents)::int from dmcrm_collection_entries where kind='reversal')",
      ),
      12500,
    );
    await pg.exec("set role authenticated");
    await assert.rejects(pg.query("select * from dmcrm_collection_cards"));
    await assert.rejects(submit());
  } finally {
    await pg.close();
  }
});
