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
    // Upgrade a populated legacy database, preserving the signed scope and old charge dates.
    for (const migration of [
      "064_easy_pay_eligibility.sql",
      "065_easy_pay_retries.sql",
    ])
      await pg.exec(
        await readFile(new URL("../db/" + migration, import.meta.url), "utf8"),
      );
    assert.equal(
      await rpc(
        "(select authorization_version from dmcrm_collection_cards where id=$1)",
        [card],
      ),
      "scheduled_v1",
    );
    assert.equal(
      await rpc(
        "(select attempt_on=due_on from dmcrm_collection_card_attempts where id=$1)",
        [attempt],
      ),
      true,
    );
    const key = "a".repeat(64);
    const easyReserve = (id: string, amount: number, ledgerKey = key) =>
      rpc(
        `dmcrm_reserve_easy_pay($1,$2,$3,$4,${due}-1,${due},$5,'snapshot',$6)`,
        [org, sale, actor, id, amount, ledgerKey],
      );
    await assert.rejects(easyReserve(card, 12500), /Outside the signed/);
    await pg.query(
      "update dmcrm_collection_cards set status='revoked' where id=$1",
      [card],
    );
    const newFile = randomUUID();
    await pg.query(
      `insert into dmcrm_deal_files values($1,$2,$3,$4,'signed',${due})`,
      [org, newFile, opportunity, customer],
    );
    const consent = () =>
      rpc(
        "dmcrm_create_easy_pay_consent($1,$2,$3,$4,'4242',20000,'acct_fixture',false,'snapshot')",
        [org, sale, actor, newFile],
      );
    await assert.rejects(consent(), /Review this contract/);
    await pg.query(
      `update dmcrm_retail_installments set snapshot=snapshot||jsonb_build_object(
     'version',1,'apr',0,'regularCount',5,'regularPayment',125,'finalPayment',125,'totalPayments',750,
     'amountFinanced',750,'financeCharge',0,'purchaseDate',${due}-31,'firstDueDate',${due}-1,
     'finalDueDate',((${due}-1)+interval '5 months')::date) where file_id=$1`,
      [contract],
    );
    const enrolled = await consent();
    assert.equal(
      await rpc(
        "(select authorization_version from dmcrm_collection_cards where id=$1)",
        [enrolled],
      ),
      "easy_pay_v2",
    );
    await pg.query(
      "update dmcrm_collection_cards set status='active' where id=$1",
      [enrolled],
    );
    await assert.rejects(
      rpc(
        `dmcrm_reserve_collection_debit($1,$2,$3,$4,${due},12500,'snapshot')`,
        [org, sale, actor, enrolled],
      ),
      /current signed authorization/,
    );
    // Shift the old completed attempt out of this simulated installment window.
    await pg.query(
      `update dmcrm_collection_card_attempts set due_on=${due}-60,attempt_on=${due}-60 where id=$1`,
      [attempt],
    );
    const first = randomUUID();
    await pg.query(
      `insert into dmcrm_collection_card_attempts(id,org_id,sale_id,card_id,created_by,due_on,attempt_on,amount_cents,status,intent_id,ledger_key)
      values($1,$2,$3,$4,$5,${due}-1,${due}-1,12500,'submitted','pi_original',$6)`,
      [first, org, sale, enrolled, actor, key],
    );
    const finishEasy = (hrs: number | null, stop = false) =>
      rpc(`dmcrm_finish_easy_pay($1,$2,'pi_original','declined',null,$3,$4)`, [
        org,
        first,
        hrs,
        stop,
      ]);
    await finishEasy(24);
    const wait = await rpc(
      "(select retry_after::text from dmcrm_collection_card_attempts where id=$1)",
      [first],
    );
    assert.ok(wait);
    await finishEasy(240);
    assert.equal(
      await rpc(
        "(select retry_after::text from dmcrm_collection_card_attempts where id=$1)",
        [first],
      ),
      wait,
    );
    await assert.rejects(easyReserve(enrolled, 12500), /cannot be retried/);
    await pg.query(
      "update dmcrm_collection_card_attempts set retry_after=now()-interval '1 minute' where id=$1",
      [first],
    );
    await assert.rejects(easyReserve(enrolled, 12499), /cannot be retried/);
    await assert.rejects(
      easyReserve(enrolled, 12500, "b".repeat(64)),
      /cannot be retried/,
    );
    const reattempt = await easyReserve(enrolled, 12500);
    assert.equal(
      await rpc(
        "(select attempt_on>due_on from dmcrm_collection_card_attempts where id=$1)",
        [reattempt],
      ),
      true,
    );
    await assert.rejects(easyReserve(enrolled, 12500));
    // Late-arriving issuer stop overrides a reserved, unconfirmed retry.
    await finishEasy(null, true);
    assert.equal(
      await rpc("dmcrm_submit_collection_debit($1,$2,'pi_second','snapshot')", [
        org,
        reattempt,
      ]),
      false,
    );
    await rpc("dmcrm_abandon_unsubmitted_debit($1,$2)", [org, reattempt]);
    await assert.rejects(easyReserve(enrolled, 12500), /processor instruction/);
    await pg.exec("set role authenticated");
    await assert.rejects(pg.query("select * from dmcrm_collection_cards"));
    await assert.rejects(submit());
  } finally {
    await pg.close();
  }
});
