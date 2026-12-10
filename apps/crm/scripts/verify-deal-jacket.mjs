import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyDealJacket(db) {
  const one = async (sql, args) => (await db.query(sql, args)).rows[0];
  await db.query("savepoint deal_jacket_fixture");
  try {
    const owner = await one(
      "select s.* from dmcrm_staff s join dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id and m.active where s.active and s.role='owner' and s.org_id='d5a1c100-0000-4000-8000-000000000001' limit 1",
    );
    assert(owner, "An owner is required for release verification");
    const cmd = async (payload, actor = owner.user_id) =>
      (
        await one("select dmcrm_command($1,$2,$3::jsonb) id", [
          owner.org_id,
          actor,
          JSON.stringify(payload),
        ])
      ).id;
    async function reject(payload, regex, actor) {
      await db.query("savepoint rejection");
      try {
        await assert.rejects(cmd(payload, actor), regex);
      } finally {
        await db.query("rollback to savepoint rejection");
        await db.query("release savepoint rejection");
      }
    }
    const financeUser = randomUUID(),
      financeStaff = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,$2)", [
      financeUser,
      financeUser + "@example.invalid",
    ]);
    await db.query(
      "insert into dmcrm_members(org_id,user_id,name,role,active) values($1,$2,'Fictional desk','finance',true)",
      [owner.org_id, financeUser],
    );
    await db.query(
      "insert into dmcrm_staff(id,org_id,user_id,name,email,role,active) values($1,$2,$3,'Fictional desk',$4,'finance',true)",
      [
        financeStaff,
        owner.org_id,
        financeUser,
        financeUser + "@example.invalid",
      ],
    );
    const customer = randomUUID(),
      op = randomUUID();
    await db.query(
      "insert into dmcrm_customers(id,org_id,name,assigned_to) values($1,$2,'Fictional jacket test',$3)",
      [customer, owner.org_id, owner.id],
    );
    const vehicle = {
      vin: "1GNSKDKD7MR100251",
      year: 2021,
      make: "Chevrolet",
      model: "Tahoe",
      mileage: 50000,
      stock_number: "REVIEW-TEST",
      cost: 9000,
      recon: 300,
      price: 12999,
    };
    const label = "2021 Chevrolet Tahoe";
    await db.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,assigned_to,vehicle_interest,vehicle_details) values($1,$2,$3,$4,$5,$6::jsonb)",
      [op, owner.org_id, customer, owner.id, label, JSON.stringify(vehicle)],
    );
    const values = {
      mode: "finance",
      price: 12999,
      docFee: 399,
      tax: 0,
      titleFee: 114,
      tradeAllowance: 0,
      payoff: 0,
      acv: 0,
      recon: 0,
      downPayment: 500,
      apr: 15,
      months: 48,
      taxMode: "auto",
    };
    const save = (values) =>
      cmd({
        type: "save_quote",
        vehicle: label,
        customer_id: customer,
        opportunity_id: op,
        values,
      });
    const draftRevision = randomUUID();
    await db.query(
      "insert into dmcrm_desk_drafts(org_id,user_id,draft_key,revision,anchor,payload) values($1,$2,$3,$4,'fixture','{}')",
      [owner.org_id, owner.user_id, op, draftRevision],
    );
    const permissions = await one(
      "select has_table_privilege('authenticated','public.dmcrm_desk_drafts','select') as can_read,has_table_privilege('anon','public.dmcrm_desk_drafts','select') as anon_read",
    );
    assert.equal(permissions.can_read, false);
    assert.equal(permissions.anon_read, false);
    await reject(
      {
        type: "save_quote",
        opportunity_id: op,
        customer_id: customer,
        vehicle: label,
        values,
        expected_opportunity_updated_at: "2001-01-01T00:00:00Z",
      },
      /deal changed before/,
    );
    const legacy = await save({
      ...values,
      taxMode: "manual",
      taxReason: "Previously saved estimate",
    });
    const agree = (id, expected = null) => ({
      type: "accept_deal_quote",
      id: op,
      quote_id: id,
      expected_agreed_quote_id: expected,
    });
    await reject(agree(legacy), /review tax/);
    const agreed = await save(values);
    const alternate = await save({ ...values, price: 14999 });
    await cmd(agree(agreed));
    await reject(agree(alternate), /agreed proposal changed/);
    const progress = {
      stage: "delivery",
      funding: "submitted",
      lender: "Bank",
      stipulations: "",
      funded_on: "",
      credit_url: "",
      delivery: {},
      notes: "",
      funding_items: [],
    };
    const rev = async () =>
      (await one("select revision from dmcrm_deal_progress where id=$1", [op]))
        .revision;
    await reject(
      {
        type: "save_deal_progress",
        id: op,
        revision: await rev(),
        progress: { ...progress, funding_owner_id: financeStaff },
      },
      /funding owner or a manager/,
      financeUser,
    );
    await cmd({
      type: "save_deal_progress",
      id: op,
      revision: await rev(),
      progress: { ...progress, funding_owner_id: financeStaff },
    });
    await cmd(
      {
        type: "save_deal_progress",
        id: op,
        revision: await rev(),
        progress: {
          ...progress,
          funding_owner_id: financeStaff,
          funding: "stipulations",
          funding_items: [
            {
              id: randomUUID(),
              name: "Proof of residence",
              due: "",
              done: false,
              document_id: null,
            },
          ],
        },
      },
      financeUser,
    );
    await reject(
      {
        type: "close_opportunity",
        id: op,
        outcome: "sold",
        accepted_quote_id: alternate,
        expected_agreed_quote_id: null,
      },
      /agreed proposal changed/,
    );
    const close = {
      type: "close_opportunity",
      id: op,
      outcome: "sold",
      accepted_quote_id: agreed,
      expected_agreed_quote_id: agreed,
    };
    await cmd(close);
    await cmd(close);
    assert.equal(
      (
        await one(
          "select count(*)::int count from dmcrm_desk_drafts where org_id=$1 and draft_key=$2",
          [owner.org_id, op],
        )
      ).count,
      0,
    );
    const sold = await one(
      "select snapshot from dmcrm_sales where opportunity_id=$1 and status='sold'",
      [op],
    );
    assert.equal(sold.snapshot.quote.id, agreed);
    assert.equal(sold.snapshot.quote.values.price, 12999);
    const paper = randomUUID();
    await db.query(
      "insert into dmcrm_opportunities(id,org_id,customer_id,assigned_to,vehicle_interest) values($1,$2,$3,$4,'Paper fixture')",
      [paper, owner.org_id, customer, owner.id],
    );
    await reject(
      {
        type: "close_opportunity",
        id: paper,
        outcome: "sold",
        paper_exception: "Signed jacket 29",
      },
      /manager must document/,
      financeUser,
    );
    await cmd({
      type: "close_opportunity",
      id: paper,
      outcome: "sold",
      paper_exception: "Signed jacket 29",
    });
    assert.equal(
      (
        await one("select sale_snapshot from dmcrm_opportunities where id=$1", [
          paper,
        ])
      ).sale_snapshot.paper_exception,
      "Signed jacket 29",
    );
  } finally {
    await db.query("rollback to savepoint deal_jacket_fixture");
    await db.query("release savepoint deal_jacket_fixture");
  }
}
