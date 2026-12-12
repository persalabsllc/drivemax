import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { calculateRetailInstallment } from "../lib/retail-installment-math";

test("Easy Pay recognizes ordinary issued schedules and sends uncertain terms to review", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(
      "create role anon; create role authenticated; create role service_role",
    );
    await pg.exec(
      await readFile(
        new URL("../db/064_easy_pay_eligibility.sql", import.meta.url),
        "utf8",
      ),
    );
    const qualifies = async (snapshot: unknown) =>
      (
        await pg.query<{ eligible: boolean }>(
          "select public.dmcrm_easy_pay_ordinary_contract($1::jsonb) as eligible",
          [JSON.stringify(snapshot)],
        )
      ).rows[0].eligible;
    const purchaseDate = "2026-12-31";
    const makeSnapshot = (months: number) => {
      const { schedule, errors } = calculateRetailInstallment({
        purchaseDate,
        daysToFirstPayment: 31,
        amountFinanced: 12500,
        contractRate: 18,
        modelYear: 2018,
        months,
      });
      assert.ok(schedule, errors.join(" "));
      return {
        ...schedule,
        version: 1,
        purchaseDate,
        products: [{ name: "Service contract", price: 400 }],
      };
    };
    // Jan 31 -> Feb 28 is a valid two-payment deal, even with a financed product.
    assert.equal(await qualifies(makeSnapshot(2)), true);
    const standard = makeSnapshot(60);
    assert.equal(await qualifies(standard), true);
    assert.equal(await qualifies(makeSnapshot(1)), false);
    for (const bad of [
      {},
      null,
      { ...standard, version: 2 },
      { ...standard, apr: 36 },
      { ...standard, apr: 36.01 },
      { ...standard, apr: null },
      { ...standard, finalDueDate: "2032-02-31" },
      { ...standard, finalDueDate: "2032-02-16" },
      { ...standard, regularCount: 1.5 },
      { ...standard, firstDueDate: "2027-01-01" },
      { ...standard, financeCharge: -10 },
      { ...standard, totalPayments: standard.totalPayments + 1 },
    ])
      assert.equal(await qualifies(bad), false);
    const balloon = {
      ...standard,
      regularCount: 2,
      regularPayment: 2000,
      finalPayment: 8000,
      amountFinanced: 11000,
      financeCharge: 1000,
      totalPayments: 12000,
      finalDueDate: "2027-03-31",
    };
    assert.equal(await qualifies(balloon), false);
    assert.equal(await qualifies({ ...standard, apr: 35.99 }), true);
  } finally {
    await pg.close();
  }
});
