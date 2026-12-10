import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { cashAtClose, type OfficeCheck } from "../lib/business-office";
import { receiptSign, type MoneyEntry } from "../lib/business";

test("statement cash uses printed checks outstanding on the statement date", () => {
  const close = {
    id: "a",
    account_id: "checking",
    bank_cents: 1000000,
    committed_cents: 50000,
    reserve_cents: 100000,
    as_of: "2026-11-20",
    note: "Nov 20",
    created_at: "2026-11-20",
  };
  const check = {
    account_id: "checking",
    amount_cents: 50000,
    check_date: "2026-11-01",
    printed_at: "2026-11-05T13:00Z",
    voided_at: null,
    cleared_on: null,
  } as OfficeCheck;
  assert.deepEqual(
    cashAtClose(close, [
      check,
      { ...check, cleared_on: "2026-11-21" },
      { ...check, cleared_on: "2026-11-19" },
      { ...check, printed_at: null },
      { ...check, account_id: "purchasing" },
    ]),
    { outstanding: 100000, available: 750000 },
  );
  assert.equal(
    receiptSign({ card_adjustment_type: "refund" } as MoneyEntry),
    -1,
  );
  assert.equal(
    receiptSign({ card_adjustment_type: "dispute_release" } as MoneyEntry),
    1,
  );
});
test("office postings are tenant-scoped, reversible and idempotent on the actual schema", async () => {
  const pg = new PGlite();
  const id = randomUUID,
    org = "d5a1c100-0000-4000-8000-000000000001",
    actor = id(),
    oid = id(),
    customer = id(),
    sale = id(),
    pay = id(),
    other = id();
  const post = (data: unknown, user = actor, organization = org) =>
    pg.query("select dmcrm_office_command($1,$2,$3::jsonb)", [
      organization,
      user,
      JSON.stringify(data),
    ]);
  const one = async <T>(sql: string, params: unknown[] = []) =>
    (await pg.query<T>(sql, params)).rows[0];
  try {
    await pg.exec(
      "create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb default '{}');create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);",
    );
    for (const name of [
      "202609070001_control_room.sql",
      "202610190001_lead_notifications.sql",
    ])
      await pg.exec(
        await readFile(
          new URL("../../../supabase/migrations/" + name, import.meta.url),
          "utf8",
        ),
      );
    await pg.query(
      "insert into auth.users(id,email) values($1,'owner@example.invalid')",
      [actor],
    );
    await pg.query(
      "insert into staff(id,email,name,role) values($1,'owner@example.invalid','Owner','owner')",
      [actor],
    );
    for (const f of (await readdir(new URL("../db/", import.meta.url)))
      .filter(
        (f) =>
          /^\d{3}_.*\.sql$/.test(f) &&
          (Number(f.slice(0, 3)) <= 50 || f.startsWith("052_")),
      )
      .sort()) {
      if (f.startsWith("018_"))
        await pg.query(
          "update dmcrm_staff set name='Kyle',first_name='Kyle' where org_id=$1 and user_id=$2",
          [org, actor],
        );
      await pg.exec(
        await readFile(new URL("../db/" + f, import.meta.url), "utf8"),
      );
    }
    const staff = (
      await one<{ id: string }>("select id from dmcrm_staff where user_id=$1", [
        actor,
      ])
    ).id;
    await pg.query(
      "insert into dmcrm_customers(id,org_id,name,assigned_to) values($1,$2,'Jamie Test',$3)",
      [customer, org, staff],
    );
    await pg.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,assigned_to,vehicle_interest) values($1,$2,$3,$4,'Test car')",
      [oid, org, customer, staff],
    );
    const create = {
      action: "create",
      id: pay,
      opportunity_id: oid,
      employee_id: staff,
      manual_stock_number: "TEST-101",
      payer_name: "Jamie",
      purpose: "Deposit",
      amount_cents: 50000,
    };
    const reserve = (v: unknown) =>
      pg.query("select dmcrm_reserve_card_payment($1,$2,$3::jsonb)", [
        org,
        actor,
        JSON.stringify(v),
      ]);
    await reserve(create);
    await reserve(create);
    await assert.rejects(
      reserve({ ...create, opportunity_id: undefined }),
      /retry_conflict/,
    );
    const sync = (payment: string, live = true) =>
      pg.query(
        "select dmcrm_sync_card_payment($1,$2,0,$3,'paid',$4,'2026-01-01T15:00Z','visa','4242')",
        [org, payment, "pi_" + payment.replaceAll("-", ""), live],
      );
    await sync(pay);
    const snapshot = {
      salesperson: { id: staff },
      opportunity: { assigned_to: staff },
      customer: { name: "Jamie" },
      quote: {
        values: {
          mode: "finance",
          price: 3500,
          docFee: 399,
          downPayment: 500,
          tradeAllowance: 0,
          acv: 0,
          products: [],
        },
      },
    };
    await pg.query(
      "insert into dmcrm_sales(id,org_id,opportunity_id,customer_id,status,sold_on,snapshot) values($1,$2,$3,$4,'sold','2026-01-01',$5::jsonb)",
      [sale, org, oid, customer, JSON.stringify(snapshot)],
    );
    await pg.query(
      "insert into dmcrm_money_plans(id,org_id,expected_lender,expected_customer,updated_by) values($1,$2,3399,500,$3)",
      [sale, org, actor],
    );
    await sync(pay);
    const receipt = await one<{ id: string; amount: string }>(
      "select id,amount from dmcrm_money_entries where card_payment_id=$1",
      [pay],
    );
    assert.equal(Number(receipt.amount), 500);
    assert.equal(
      (
        await one<{ count: number }>(
          "select count(*)::int count from dmcrm_money_entries where sale_id=$1",
          [sale],
        )
      ).count,
      1,
    );
    const testCard = id();
    await reserve({ ...create, id: testCard });
    await sync(testCard, false);
    assert.equal(
      (
        await one<{ count: number }>(
          "select count(*)::int count from dmcrm_money_entries where sale_id=$1",
          [sale],
        )
      ).count,
      1,
    );
    const refund = {
      id: id(),
      action: "card_adjustment",
      receipt_id: receipt.id,
      kind: "refund",
      date: "2026-01-01",
      amount_cents: 25000,
      reference: "refund-test",
      note: "Partial refund confirmed",
    };
    await post(refund);
    await post(refund);
    await assert.rejects(
      post({ ...refund, id: id(), amount_cents: 30000 }),
      /remaining payment/,
    );
    await assert.rejects(
      post({ ...refund, id: id() }, actor, other),
      /office access denied/,
    );
    const unassigned = id();
    await reserve({ ...create, id: unassigned, opportunity_id: undefined });
    await sync(unassigned);
    const manual = id();
    await pg.query(
      "insert into dmcrm_money_entries(id,org_id,sale_id,kind,amount,received_on,method,reference,notes,created_by) values($1,$2,$3,'customer',500,'2026-01-01','Card','manual','',$4)",
      [manual, org, sale, actor],
    );
    const match = {
      action: "match_card",
      id: id(),
      payment_id: unassigned,
      sale_id: sale,
      existing_receipt_id: manual,
      note: "Verified existing card receipt",
    };
    await post(match);
    await post(match);
    assert.equal(
      (
        await one<{ count: number }>(
          "select count(*)::int count from dmcrm_money_entries where card_payment_id=$1",
          [unassigned],
        )
      ).count,
      0,
    );
    await pg.query(
      "insert into dmcrm_money_entries(id,org_id,sale_id,kind,amount,received_on,method,reference,notes,created_by) values($1,$2,$3,'lender',3449,'2026-01-01','ACH','bank','',$4)",
      [id(), org, sale, actor],
    );
    const rev = (
      await one<{ revision: number }>(
        "select revision from dmcrm_sales where id=$1",
        [sale],
      )
    ).revision;
    const settle = {
      id: id(),
      action: "funding_settlement",
      sale_id: sale,
      revision: rev,
      date: "2026-01-01",
      principal_cents: 339900,
      reserve_cents: 10000,
      fees_cents: 5000,
      reference: "ABC-001",
      note: "",
    };
    await post(settle);
    await post(settle);
    assert.equal(
      (
        await one<{ source: string }>(
          "select accounting->>'finance_reserve_source' source from dmcrm_sales where id=$1",
          [sale],
        )
      ).source,
      "confirmed",
    );
    const second = id(),
      secondSale = id();
    await pg.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,assigned_to,vehicle_interest) values($1,$2,$3,$4,'Cash car')",
      [second, org, customer, staff],
    );
    const cash = {
      id: id(),
      opportunity_id: second,
      date: "2026-01-01",
      method: "Cash",
      amount_cents: 50000,
      reference: "RCPT-1",
    };
    const collect = (v: unknown, user = actor) =>
      pg.query("select dmcrm_collect_store_deposit($1,$2,$3::jsonb)", [
        org,
        user,
        JSON.stringify(v),
      ]);
    const history = async () =>
      (
        await one<{
          list: { status: string; net_cents: number; amount_cents: number }[];
        }>("select dmcrm_deal_deposit_history($1,$2,$3) list", [
          org,
          actor,
          second,
        ])
      ).list;
    await collect(cash);
    await collect(cash);
    await assert.rejects(
      collect({ ...cash, amount_cents: 3000 }),
      /different details/,
    );
    assert.deepEqual(
      (await history()).map((x) => [x.status, x.net_cents]),
      [["On account", 50000]],
    );
    await pg.query(
      "insert into dmcrm_sales(id,org_id,opportunity_id,customer_id,status,sold_on,snapshot) values($1,$2,$3,$4,'sold','2026-01-01',$5::jsonb)",
      [secondSale, org, second, customer, JSON.stringify(snapshot)],
    );
    assert.deepEqual(
      (await history()).map((x) => [x.status, x.net_cents]),
      [["Applied", 50000]],
    );
    await collect(cash);
    await pg.query("update dmcrm_sales set status='unwound' where id=$1", [
      secondSale,
    ]);
    assert.deepEqual(
      (await history()).map((x) => [x.status, x.net_cents]),
      [["Held after unwind", 50000]],
    );
    await assert.rejects(
      collect({ ...cash, id: id() }, other),
      /access denied/,
    );
    const account = (
      await one<{ id: string }>(
        "select id from dmcrm_check_accounts where org_id=$1",
        [org],
      )
    ).id;
    const check = id();
    await pg.query(
      "insert into dmcrm_checks(id,org_id,account_id,account_name,account_last4,check_number,payee,amount_cents,check_date,created_by,status,printed_at) values($1,$2,$3,'Test','1111',123,'Owner',30000,'2026-01-01',$4,'printed',now())",
      [check, org, account, actor],
    );
    const clear = {
      id: id(),
      action: "check_match",
      check_id: check,
      revision: 1,
      date: "2026-01-01",
      reference: "stmt",
      inventory_id: null,
      note: "",
    };
    await post(clear);
    await post(clear);
    await assert.rejects(post({ ...clear, id: id() }), /Refresh/);
    const close = {
      id: id(),
      action: "cash_close",
      account_id: account,
      date: "2026-01-01",
      bank_cents: 100000,
      committed_cents: 1000,
      reserve_cents: 0,
      reference: "bank",
    };
    await post(close);
    await post(close);
    const bank = {
      id: id(),
      action: "bank_deposit",
      account_id: account,
      date: "2026-01-01",
      statement_cents: 47500,
      fees_cents: 2500,
      receipts: [receipt.id],
      reference: "payout-1",
      note: "",
    };
    await post(bank);
    await post(bank);
    await assert.rejects(
      post({ ...bank, id: id(), reference: "second attempt" }),
      /unique constraint/,
    );
    const ret = {
      id: id(),
      opportunity_id: second,
      deposit_id: cash.id,
      date: "2026-01-01",
      amount_cents: 50000,
      reference: "return-1",
      note: "Returned after unwind",
    };
    await pg.query("select dmcrm_return_store_deposit($1,$2,$3)", [
      org,
      actor,
      JSON.stringify(ret),
    ]);
    await pg.query("select dmcrm_return_store_deposit($1,$2,$3)", [
      org,
      actor,
      JSON.stringify(ret),
    ]);
    assert.deepEqual(
      (await history()).map((x) => [x.status, x.net_cents]),
      [["Held after unwind", 0]],
    );
    const bonus = {
      id: id(),
      action: "payroll",
      staff_id: staff,
      commission_id: null,
      check_id: check,
      date: "2026-01-01",
      kind: "bonus",
      amount_cents: 20000,
      reference: "earned bonus",
      note: "",
    };
    await post(bonus);
    await post(bonus);
    await assert.rejects(post({ ...bonus, id: id() }), /exceeds check/);
    const undo = {
      id: id(),
      action: "undo_office_entry",
      kind: "payroll",
      original_id: bonus.id,
      date: "2026-01-01",
      note: "Incorrect payroll reference",
    };
    await post(undo);
    await post(undo);
    assert.equal(
      (
        await one<{ total: string }>(
          "select sum(amount_cents)::text total from dmcrm_payroll_entries where id=$1 or reversal_of=$1",
          [bonus.id],
        )
      ).total,
      "0",
    );
    await post({
      ...undo,
      id: id(),
      kind: "bank_deposit",
      original_id: bank.id,
    });
    await post({
      ...bank,
      id: id(),
      reference: "corrected-statement-reference",
    });
    assert.equal(
      (
        await one<{ funding: string }>(
          "select funding from dmcrm_deal_progress where id=$1",
          [oid],
        )
      ).funding,
      "funded",
    );
    assert.equal(
      (
        await one<{ count: number }>(
          "select count(*)::int count from dmcrm_payroll_entries where id=$1",
          [bonus.id],
        )
      ).count,
      1,
    );
  } finally {
    await pg.close();
  }
});
