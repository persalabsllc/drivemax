import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { emptyAccounting } from "../lib/operations";
import type { CommissionPlan, CommissionPlanRule } from "../lib/team";

const org = "d5a1c100-0000-4000-8000-000000000001";
const inherit = { sales: null, fi: null };
const flat = (value: number) => ({ mode: "flat", value }) as const;
const percent = (value: number) => ({ mode: "percent", value }) as const;
const plan = { sales: flat(180), fi: percent(7.5) };

type Staff = {
  id: string;
  user_id: string;
  commission_plan: CommissionPlan;
  commission_plan_revision: number;
};
type Entry = {
  id: string;
  staff_id: string;
  category: "sales" | "fi";
  amount: string;
  paid_amount: string;
  pending: boolean;
  calculation: "default" | "manual";
  plan_snapshot: (CommissionPlanRule & { source: "staff" | "default" }) | null;
};

function details(
  first: string,
  role: "sales" | "manager" | "finance" = "sales",
) {
  return {
    first_name: first,
    last_name: "Sample",
    name: first + " Sample",
    phone: "+12525550123",
    email: first.toLowerCase() + "@example.invalid",
    role,
    address1: "123 Sample Street",
    address2: "",
    city: "New Bern",
    state: "NC",
    zip: "28560",
  };
}

test("commission plans at staff setup, closing and accounting review", async (t) => {
  const db = new PGlite();
  const owner = randomUUID();
  const rows = async <T>(sql: string, args: unknown[] = []) =>
    (await db.query<T>(sql, args)).rows;
  const command = async (
    payload: unknown,
    actor: string = owner,
    tenant = org,
  ) =>
    (
      await rows<{ id: string }>(
        "select public.dmcrm_command($1,$2,$3::jsonb) id",
        [tenant, actor, JSON.stringify(payload)],
      )
    )[0].id;
  const staff = async (id: string) =>
    (
      await rows<Staff>("select * from public.dmcrm_staff where id=$1", [id])
    )[0];
  const changes = (
    id: string,
    revision: number,
    value: CommissionPlan,
    actor: string = owner,
  ) =>
    command(
      { type: "save_staff_commission_plan", id, revision, plan: value },
      actor,
    );
  const linked = async (
    first: string,
    role: "sales" | "finance" | "manager",
    rate?: CommissionPlan,
  ) => {
    const userId = randomUUID(),
      member = details(first, role);
    await db.query(
      "insert into auth.users(id,email,raw_app_meta_data) values($1,$2,$3)",
      [userId, member.email, { dmcrm_org_id: org }],
    );
    const input = rate ? { ...member, commission_plan: rate } : member;
    const result = await rows<{ id: string }>(
      "select public.dmcrm_create_staff_account($1,$2,$3::jsonb,$4) id",
      [org, owner, JSON.stringify(input), userId],
    );
    return staff(result[0].id);
  };
  const commissions = (sale: string) =>
    rows<Entry>(
      "select * from public.dmcrm_commissions where sale_id=$1 order by category",
      [sale],
    );
  const recap = async (
    sale: string,
    entries: Entry[],
    accounting = emptyAccounting,
  ) => {
    const [{ revision }] = await rows<{ revision: number }>(
      "select revision from public.dmcrm_sales where id=$1",
      [sale],
    );
    await command({
      type: "save_accounting",
      sale_id: sale,
      revision,
      accounting,
      commissions: entries.map((r) => ({
        ...r,
        amount: Number(r.amount),
        paid_amount: Number(r.paid_amount),
        paid_on: Number(r.paid_amount) ? "2026-10-26" : "",
        notes: "",
      })),
    });
    return commissions(sale);
  };
  const sold = async (seller: string, costsKnown = true) => {
    const customer = randomUUID(),
      opportunity = randomUUID();
    const label = "2021 Chevrolet Tahoe";
    const stock = {
      vin: "1GNSKDKD7MR100251",
      year: 2021,
      make: "Chevrolet",
      model: "Tahoe",
      mileage: 50000,
      stock_number: "PAYOUT-SAMPLE",
      price: 14000,
      cost: costsKnown ? 10000 : null,
      recon: costsKnown ? 500 : null,
    };
    await db.query(
      "insert into dmcrm_customers(id,org_id,name,assigned_to) values($1,$2,'Commission sample buyer',$3)",
      [customer, org, seller],
    );
    await db.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,assigned_to,vehicle_interest,vehicle_details) values($1,$2,$3,$4,$5,$6)",
      [opportunity, org, customer, seller, label, stock],
    );
    const quote = await command({
      type: "save_quote",
      customer_id: customer,
      opportunity_id: opportunity,
      vehicle: label,
      values: {
        mode: "finance",
        price: 14000,
        docFee: 399,
        titleFee: 114,
        tax: 0,
        taxMode: "auto",
        tradeAllowance: 0,
        payoff: 0,
        acv: 0,
        recon: 0,
        downPayment: 1000,
        apr: 15,
        months: 48,
        products: [
          {
            id: randomUUID(),
            kind: "service_contract",
            price: 1500,
            cost: costsKnown ? 600 : null,
          },
        ],
      },
    });
    await command({
      type: "accept_deal_quote",
      id: opportunity,
      quote_id: quote,
      expected_agreed_quote_id: null,
    });
    await command({
      type: "close_opportunity",
      id: opportunity,
      outcome: "sold",
      accepted_quote_id: quote,
      expected_agreed_quote_id: quote,
    });
    return (
      await rows<{ id: string }>(
        "select id from dmcrm_sales where opportunity_id=$1",
        [opportunity],
      )
    )[0].id;
  };
  try {
    await db.exec(
      "create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb default '{}'); create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[])",
    );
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
    await db.query(
      "insert into auth.users(id,email) values($1,'owner@example.invalid')",
      [owner],
    );
    await db.query(
      "insert into staff(id,email,name,role) values($1,'owner@example.invalid','Sample Owner','owner')",
      [owner],
    );
    const migrations = (await readdir(new URL("../db/", import.meta.url)))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f))
      .sort();
    const migrate = async (name: string) =>
      db.exec(
        await readFile(new URL("../db/" + name, import.meta.url), "utf8"),
      );
    for (const file of migrations.filter((f) => f.slice(0, 3) < "058"))
      await migrate(file);
    const [{ id: ownerStaff }] = await rows<{ id: string }>(
      "select id from dmcrm_staff where user_id=$1",
      [owner],
    );
    const olderSale = await sold(ownerStaff);
    for (const file of migrations.filter((f) => f.slice(0, 3) >= "058"))
      await migrate(file);
    const manager = await linked("Manager", "manager"),
      finance = await linked("Finance", "finance"),
      rep = await linked("Sales", "sales", plan);
    await t.test(
      "password-assisted creation and invitations capture the initial plan atomically",
      async () => {
        assert.deepEqual(rep.commission_plan, plan);
        const id = await command(
          {
            type: "save_staff",
            staff: {
              ...details("Invite"),
              commission_plan: { sales: flat(75), fi: null },
            },
          },
          manager.user_id,
        );
        assert.deepEqual((await staff(id)).commission_plan, {
          sales: flat(75),
          fi: null,
        });
        await assert.rejects(
          command({
            type: "save_staff",
            staff: {
              ...details("Invalid"),
              commission_plan: { sales: percent(101), fi: null },
            },
          }),
          /invalid staff commission plan/i,
        );
        assert.equal(
          (
            await rows(
              "select id from dmcrm_staff where email='invalid@example.invalid'",
            )
          ).length,
          0,
        );
      },
    );
    await t.test(
      "owner, manager, finance and sales permissions apply to both staff actions",
      async () => {
        const initial = await staff(ownerStaff);
        await changes(ownerStaff, initial.commission_plan_revision, {
          sales: flat(500),
          fi: null,
        });
        for (const actor of [rep.user_id, finance.user_id])
          await assert.rejects(
            changes(rep.id, rep.commission_plan_revision, inherit, actor),
            /cannot change this staff commission plan/i,
          );
        for (const target of [initial, manager, finance]) {
          await assert.rejects(
            changes(
              target.id,
              target.commission_plan_revision,
              plan,
              manager.user_id,
            ),
            /cannot change this staff commission plan/i,
          );
        }
        await changes(
          rep.id,
          rep.commission_plan_revision,
          { sales: flat(90), fi: percent(5) },
          manager.user_id,
        );
        await assert.rejects(
          changes(rep.id, rep.commission_plan_revision, plan, manager.user_id),
        );
        const updated = await staff(rep.id);
        await assert.rejects(
          command(
            {
              type: "save_staff",
              id: rep.id,
              staff: {
                ...details("Sales"),
                commission_plan: plan,
                commission_plan_revision: rep.commission_plan_revision,
              },
            },
            manager.user_id,
          ),
        );
        await command(
          {
            type: "save_staff",
            id: rep.id,
            staff: {
              ...details("Sales"),
              commission_plan: plan,
              commission_plan_revision: updated.commission_plan_revision,
            },
          },
          manager.user_id,
        );
        assert.deepEqual((await staff(rep.id)).commission_plan, plan);
        const current = await staff(rep.id);
        await assert.rejects(
          command(
            {
              type: "save_staff_commission_plan",
              id: rep.id,
              revision: current.commission_plan_revision,
              plan,
            },
            owner,
            randomUUID(),
          ),
        );
        await assert.rejects(
          changes(rep.id, current.commission_plan_revision, {
            sales: flat(1000001),
            fi: null,
          }),
        );
        assert.equal(
          (await staff(rep.id)).commission_plan_revision,
          current.commission_plan_revision,
        );
      },
    );
    await t.test(
      "old earned rows keep historical rates and future sales use their captured plan",
      async () => {
        const older = await commissions(olderSale);
        assert.deepEqual(
          older.map((r) => Number(r.amount)),
          [45, 875],
        );
        const reviewed = await recap(olderSale, older);
        assert.deepEqual(
          reviewed.map((r) => Number(r.amount)),
          [45, 875],
        );
        assert.deepEqual(reviewed[1].plan_snapshot, {
          ...percent(25),
          source: "default",
        });
        const sale = await sold(rep.id);
        const original = await commissions(sale);
        assert.deepEqual(
          original.map((r) => Number(r.amount)),
          [67.5, 180],
        );
        assert.deepEqual(original[0].plan_snapshot, {
          ...percent(7.5),
          source: "staff",
        });
        assert.deepEqual(original[1].plan_snapshot, {
          ...flat(180),
          source: "staff",
        });
        await changes(rep.id, (await staff(rep.id)).commission_plan_revision, {
          sales: percent(50),
          fi: flat(400),
        });
        const again = await recap(sale, original, {
          ...emptyAccounting,
          pack: 500,
          finance_reserve: 200,
        });
        assert.deepEqual(
          again.map((r) => Number(r.amount)),
          [82.5, 180],
        );
        assert.deepEqual(
          (await commissions(await sold(rep.id))).map((r) => Number(r.amount)),
          [400, 1750],
        );
        const moved = await recap(
          sale,
          again.map((r) =>
            r.category === "fi" ? { ...r, staff_id: finance.id } : r,
          ),
        );
        assert.equal(Number(moved[0].amount), 45);
        assert.deepEqual(moved[0].plan_snapshot, {
          ...percent(5),
          source: "default",
        });
        const manual = await recap(
          sale,
          moved.map((r) =>
            r.category === "sales"
              ? {
                  ...r,
                  calculation: "manual",
                  amount: "225",
                  paid_amount: "50",
                }
              : r,
          ),
        );
        assert.equal(Number(manual[1].amount), 225);
        assert.equal(manual[1].plan_snapshot, null);
        await assert.rejects(
          recap(
            sale,
            manual.map((r) =>
              r.category === "sales" ? { ...r, staff_id: finance.id } : r,
            ),
          ),
        );
        await assert.rejects(
          recap(
            sale,
            manual.map((r) =>
              r.category === "sales" ? { ...r, category: "fi" } : r,
            ),
          ),
          /paid commission recipient and category must be retained/i,
        );
        assert.equal(Number((await commissions(sale))[1].paid_amount), 50);
      },
    );
    await t.test(
      "flat and zero commissions stand on their own while positive unknown gross stays pending",
      async () => {
        await changes(rep.id, (await staff(rep.id)).commission_plan_revision, {
          sales: flat(125),
          fi: percent(8),
        });
        const unknown = await commissions(await sold(rep.id, false));
        assert.deepEqual(
          unknown.map((r) => [Number(r.amount), r.pending]),
          [
            [0, true],
            [125, false],
          ],
        );
        await changes(rep.id, (await staff(rep.id)).commission_plan_revision, {
          sales: percent(0),
          fi: flat(0),
        });
        assert.deepEqual(
          (await commissions(await sold(rep.id, false))).map((r) => [
            Number(r.amount),
            r.pending,
          ]),
          [
            [0, false],
            [0, false],
          ],
        );
      },
    );
  } finally {
    await db.close();
  }
});
