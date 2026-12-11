import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { verifyAccountEmail } from "../scripts/verify-account-email.mjs";

const migration = () => readFile("db/057_confirmed_account_email.sql", "utf8");
const org = "d5a1c100-0000-4000-8000-000000000001";

test("only confirmed canonical email changes update linked staff, with atomic tenant-scoped reservations", async () => {
  const db = new PGlite();
  const actor = randomUUID(),
    sibling = randomUUID(),
    unrelated = randomUUID();
  const legacy = randomUUID(),
    crmOnly = randomUUID(),
    outsider = randomUUID();
  const invited = randomUUID(),
    customer = randomUUID();
  const old = "owner@example.invalid",
    next = "confirmed@example.invalid";
  const rows = async (sql: string, values: unknown[] = []) =>
    (await db.query<Record<string, unknown>>(sql, values)).rows;
  const preflight = async (email: string, user = actor, scope = org) =>
    (
      await rows("select public.dmcrm_account_email_available($1,$2,$3) ok", [
        scope,
        user,
        email,
      ])
    )[0].ok;
  const change = (user: string, email: string) =>
    db.query("update auth.users set email=$2 where id=$1", [user, email]);
  const copies = () =>
    rows(
      `select email from public.dmcrm_staff where user_id=$1
                       union all select email from public.staff where id=$1 order by email`,
      [actor],
    );
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz,
        email_change text default '', email_change_confirm_status int default 0, raw_app_meta_data jsonb default '{}');
      create role auth_fixture_writer; grant usage on schema auth to auth_fixture_writer;
      grant select(id),update(email,email_confirmed_at,email_change,email_change_confirm_status)
        on auth.users to auth_fixture_writer;
      create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
    for (const file of [
      "202609070001_control_room.sql",
      "202610190001_lead_notifications.sql",
    ])
      await db.exec(
        await readFile("../../supabase/migrations/" + file, "utf8"),
      );
    await db.query(
      "insert into auth.users(id,email,email_confirmed_at) values($1,$2,now()),($3,'other-login@example.invalid',now()),($4,'crm@example.invalid',now()),($5,'outside@example.invalid',now())",
      [actor, old, legacy, crmOnly, outsider],
    );
    await db.query(
      "insert into public.staff(id,email,name,role) values($1,$2,'Original owner','owner'),($3,'Legacy-Reserved@Example.Invalid','Other website staff','staff')",
      [actor, old, legacy],
    );
    for (const file of (await readdir("db"))
      .filter((name) => /^\d{3}_.*\.sql$/.test(name) && name < "057_")
      .sort())
      await db.exec(await readFile("db/" + file, "utf8"));
    await db.query(
      "insert into dmcrm_orgs(id,name,slug) values($1,'Sibling','sibling'),($2,'Unrelated','unrelated')",
      [sibling, unrelated],
    );
    await db.query(
      "insert into dmcrm_staff(org_id,user_id,name,email,role,active) values($1,$2,'Inactive staff',$3,'manager',false),($4,$5,'CRM only','crm@example.invalid','sales',true)",
      [sibling, actor, old, org, crmOnly],
    );
    await db.query(
      "insert into dmcrm_members(org_id,user_id,name,role) values($1,$2,'CRM only','sales')",
      [org, crmOnly],
    );
    await db.query(
      "insert into dmcrm_staff(id,org_id,name,email,role) values($1,$2,'Independent invitation',$3,'sales')",
      [invited, unrelated, next],
    );
    await db.query(
      "insert into dmcrm_staff_invites(token_hash,org_id,staff_id,expires_at) values(repeat('a',64),$1,$2,now()+interval '1 day')",
      [unrelated, invited],
    );
    await db.query(
      "insert into dmcrm_customers(id,org_id,name,email) values($1,$2,'Customer using same contact',$3)",
      [customer, org, old],
    );
    const unchanged = async () => [
      await rows(
        "select to_jsonb(s)-'email' row from dmcrm_staff s where user_id=$1 order by id",
        [actor],
      ),
      await rows(
        "select to_jsonb(s)-'email' row from public.staff s where id=$1",
        [actor],
      ),
      await rows("select * from dmcrm_members order by org_id,user_id"),
      await rows("select * from dmcrm_staff_invites order by token_hash"),
      await rows("select * from dmcrm_staff where id=$1", [invited]),
      await rows("select email from dmcrm_customers where id=$1", [customer]),
    ];
    const before = await unchanged();
    await db.exec(await migration());
    await verifyAccountEmail(db);
    await db.query(
      "insert into dmcrm_staff(org_id,name,email,role,active) values($1,'Reserved','SIBLING@Example.invalid','sales',false)",
      [sibling],
    );
    for (const address of [
      "sibling@example.invalid",
      "legacy-reserved@example.invalid",
      "OTHER-login@example.invalid",
    ]) {
      assert.equal(await preflight(address), false);
      await assert.rejects(change(actor, address), /Email address unavailable/);
      assert.equal(
        (await rows("select email from auth.users where id=$1", [actor]))[0]
          .email,
        old,
      );
      assert.deepEqual(await copies(), Array(3).fill({ email: old }));
    }
    await db.exec("set role authenticated");
    await assert.rejects(preflight(next), /permission denied/);
    await db.exec("reset role; set role service_role");
    assert.equal(await preflight(next.toUpperCase()), true);
    await db.exec("reset role");
    await assert.rejects(
      preflight(next, actor, unrelated),
      /Active team membership required/,
    );
    await assert.rejects(
      preflight(next, actor, sibling),
      /Active team membership required/,
    );
    await db.query(
      "update auth.users set email_change=$2,email_change_confirm_status=1 where id=$1",
      [actor, next],
    );
    assert.deepEqual(await copies(), Array(3).fill({ email: old }));
    await db.query(
      "update auth.users set email_confirmed_at=null,email='unconfirmed@example.invalid' where id=$1",
      [actor],
    );
    assert.deepEqual(await copies(), Array(3).fill({ email: old }));
    await db.exec("set role auth_fixture_writer");
    await db.query(
      "update auth.users set email=$2,email_confirmed_at=now(),email_change='',email_change_confirm_status=0 where id=$1",
      [actor, next],
    );
    await db.exec("reset role");
    assert.deepEqual(await copies(), Array(3).fill({ email: next }));
    assert.deepEqual(await unchanged(), before);

    // An existing contact elsewhere in the website directory cannot veto CRM-only users.
    // Give the other staff member a distinct CRM contact to isolate the website-only collision.
    await db.query(
      "update dmcrm_staff set email='other-login@example.invalid' where user_id=$1",
      [legacy],
    );
    assert.equal(
      await preflight("legacy-reserved@example.invalid", crmOnly),
      true,
    );
    await change(crmOnly, "legacy-reserved@example.invalid");
    assert.deepEqual(
      await rows("select id from public.staff where id=$1", [crmOnly]),
      [],
    );
    await change(outsider, "outside-updated@example.invalid");
    assert.deepEqual(
      await rows("select id from dmcrm_staff where user_id=$1", [outsider]),
      [],
    );
  } finally {
    await db.close();
  }
});

test("confirmation migration supports reduced Auth and website schemas", async () => {
  const db = new PGlite();
  const id = randomUUID();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
      create table auth.users(id uuid primary key);
      create table public.staff(id uuid primary key);
      create table public.dmcrm_staff(org_id uuid,user_id uuid,email text,active boolean);
      create table public.dmcrm_members(org_id uuid,user_id uuid,active boolean);`);
    await db.query("insert into auth.users values($1)", [id]);
    await db.query("insert into public.staff values($1)", [id]);
    await db.query(
      "insert into dmcrm_staff values($1,$2,'original@example.invalid',true)",
      [org, id],
    );
    await db.query("insert into dmcrm_members values($1,$2,true)", [org, id]);
    const sql = await migration();
    await db.exec("begin");
    await db.exec(sql);
    await verifyAccountEmail(db);
    assert.deepEqual(
      (
        await db.query(
          "select dmcrm_account_email_available($1,$2,'test@example.invalid') ok",
          [org, id],
        )
      ).rows,
      [{ ok: false }],
    );
    await db.exec("rollback");
    await db.exec("alter table auth.users add column email text");
    await db.exec("begin");
    await db.exec(sql);
    await verifyAccountEmail(db);
    await db.query(
      "update auth.users set email='different@example.invalid' where id=$1",
      [id],
    );
    assert.deepEqual((await db.query("select email from dmcrm_staff")).rows, [
      { email: "original@example.invalid" },
    ]);
    await db.exec("rollback");
    await db.exec(
      "alter table auth.users add column email_confirmed_at timestamptz",
    );
    await db.exec(sql);
    await verifyAccountEmail(db);
    await db.query(
      "update auth.users set email='verified@example.invalid',email_confirmed_at=now() where id=$1",
      [id],
    );
    assert.deepEqual((await db.query("select email from dmcrm_staff")).rows, [
      { email: "verified@example.invalid" },
    ]);
  } finally {
    await db.close();
  }
});
