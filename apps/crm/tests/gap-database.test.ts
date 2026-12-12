import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { newGapProduct } from "../lib/gap";

test("GAP terms persist on the quoted deal and offered packages and the closed sale keeps its fixed cost", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.dmcrm_quotes (values jsonb, org_id int default 1, customer_id int default 1, opportunity_id int default 1);
      create table public.dmcrm_sales (snapshot jsonb, accounting jsonb default '{}');
    `);
    // This lender's original GAP predates the new Drive Max product.
    const legacy = {
      id: crypto.randomUUID(),
      kind: "gap",
      term_months: 12,
      cost: 125,
      price: 2099,
    };
    const values = {
      mode: "finance",
      financingSource: "drive-max",
      months: 48,
      apr: 0,
    };
    const quote = (data: object) =>
      db.query("insert into dmcrm_quotes(values) values($1)", [data]);
    await quote({ ...values, products: [legacy] });
    const historical = {
      ...legacy,
      id: crypto.randomUUID(),
      name: "Guaranteed Asset Protection (GAP)",
      provider: "Drive Max Used Cars LLC",
    };
    await quote({ ...values, products: [historical] });
    await db.exec(
      await readFile(
        new URL("../db/066_gap_waiver.sql", import.meta.url),
        "utf8",
      ),
    );

    const gap = newGapProduct(crypto.randomUUID(), 48);
    const elect = (patch: object = {}) =>
      quote({ ...values, products: [{ ...gap, ...patch }] });
    const offer = (products: object[], included: string[]) =>
      quote({
        ...values,
        fiMenu: { products, packages: [{ product_ids: included }] },
      });
    await elect();
    await quote({ ...values, products: [historical] });
    await assert.rejects(
      quote({ ...values, products: [{ ...historical, price: 1 }] }),
      /product selector/,
    );
    const { gap_program: removedTag, ...unmarked } = gap;
    assert.ok(removedTag);
    await assert.rejects(
      quote({ ...values, products: [unmarked] }),
      /product selector/,
    );
    await assert.rejects(offer([unmarked], []), /product selector/);
    await assert.rejects(elect({ provider: "Another lender" }), /provider/);
    await assert.rejects(
      quote({ ...values, financingSource: "external", products: [gap] }),
      /financed deal/,
    );
    await elect({ price: 785.71 });
    await elect({ price: 1500 });
    for (const price of [298.99, 1500.01, 750.001, "750", null]) {
      await assert.rejects(elect({ price }), /retail price/);
    }
    for (const cost of [1, 300, null, "299"])
      await assert.rejects(elect({ cost }), /costs \$299/);
    for (const changes of [
      { term_months: 36 },
      { deductible: 500 },
      { mileage_limit: 60000 },
      { unlimited_miles: true },
      { claim_limit: 15000 },
      { protection_plan: "pdr" },
      { pricing_snapshot: {} },
    ])
      await assert.rejects(elect(changes), /GAP coverage/);
    await assert.rejects(
      elect({ gap_program: "other_version" }),
      /Drive Max GAP/,
    );
    await assert.rejects(elect({ kind: "service_contract" }), /Drive Max GAP/);
    await assert.rejects(
      quote({ ...values, mode: "cash", products: [gap] }),
      /financed deal/,
    );
    await assert.rejects(offer([{ ...gap, price: 1 }], []), /retail price/);
    await assert.rejects(offer([legacy, gap], [legacy.id, gap.id]), /one GAP/);
    await assert.rejects(
      quote({ ...values, products: [gap, legacy] }),
      /one GAP/,
    );
    await offer([gap, legacy], [gap.id]);
    await offer([gap, legacy], [legacy.id]);

    const sale = (product: object, costs: object) =>
      db.query("insert into dmcrm_sales values($1,$2)", [
        { quote: { values: { ...values, products: [product] } } },
        { product_costs: costs },
      ]);
    await sale(gap, {});
    await sale(gap, { [gap.id]: 299 });
    await assert.rejects(sale(gap, { [gap.id]: 100 }), /fixed at \$299/);
    await assert.rejects(
      db.query("update dmcrm_sales set accounting=$1", [
        { product_costs: { [gap.id]: null } },
      ]),
      /fixed at \$299/,
    );
    await sale(legacy, { [legacy.id]: 200 });
    const archived = await db.query<{ values: { products: object[] } }>(
      "select values from dmcrm_quotes where values->'products' @> $1::jsonb",
      [JSON.stringify([{ id: legacy.id }])],
    );
    assert.deepEqual(archived.rows[0].values.products[0], legacy);
  } finally {
    await db.close();
  }
});
