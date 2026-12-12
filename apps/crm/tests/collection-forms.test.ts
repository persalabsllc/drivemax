import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { demoWorkspace } from "../lib/demo";
import { defaultQuote, type Quote } from "../lib/model";
import {
  collectionFormsQuote,
  proposedCollectionTerms,
} from "../lib/collection-forms";
import { buildCollectionFormsPdf } from "../lib/collection-forms-pdf";
import { maxEasyPayRetries } from "../lib/easy-pay-terms";

async function formFonts() {
  const [regular, bold] = await Promise.all([
    readFile("public/pdf-standard-fonts/LiberationSans-Regular.ttf"),
    readFile("public/pdf-standard-fonts/LiberationSans-Bold.ttf"),
  ]);
  return { regular, bold };
}

function fixture() {
  const ws = demoWorkspace(new Date("2026-05-01T16:00:00Z"));
  const o = ws.opportunities[0];
  const customer = ws.customers.find((c) => c.id === o.customer_id)!;
  const vehicle = { ...ws.inventory[0], year: 2016 };
  o.inventory_id = vehicle.id;
  o.vehicle_details = vehicle;
  o.trade = null;
  o.status = "working";
  const quote: Quote = {
    id: crypto.randomUUID(),
    org_id: customer.org_id,
    customer_id: customer.id,
    opportunity_id: o.id,
    created_at: "2026-05-01T16:00:00Z",
    vehicle: o.vehicle_interest,
    vehicle_details: vehicle,
    inventory_id: vehicle.id,
    trade_input: null,
    trade_snapshot: null,
    values: {
      ...defaultQuote,
      price: 5000,
      apr: 5,
      downPayment: 500,
      months: 24,
      daysToFirstPayment: 30,
      mode: "finance",
      financingSource: "drive-max",
      purchaseDate: "2026-05-01",
      vehicleModelYear: vehicle.year,
    },
  };
  o.agreed_quote_id = quote.id;
  return { o, customer, quote };
}
test("only agreed in-house packs are eligible; sold accounts use the closing quote", () => {
  const { o, customer, quote } = fixture();
  assert.equal(collectionFormsQuote(o, [quote])?.id, quote.id);
  assert.equal(
    collectionFormsQuote(o, [
      { ...quote, values: { ...quote.values, financingSource: "external" } },
    ]),
    null,
  );
  assert.equal(
    collectionFormsQuote(o, [
      { ...quote, values: { ...quote.values, mode: "cash" } },
    ]),
    null,
  );
  assert.equal(
    collectionFormsQuote({ ...o, agreed_quote_id: null }, [quote]),
    null,
  );
  assert.equal(collectionFormsQuote({ ...o, status: "lost" }, [quote]), null);
  assert.equal(
    collectionFormsQuote({ ...o, status: "sold", sale_snapshot: null }, [
      quote,
    ]),
    null,
  );
  const closed = {
    ...o,
    status: "sold" as const,
    sale_snapshot: { ...o.sale_snapshot!, quote, customer },
  };
  assert.equal(collectionFormsQuote(closed, [])?.id, quote.id);
});
test("printable buyer-specific choices, due amounts and separate later appointment survive PDF rendering", async () => {
  const { o, customer, quote } = fixture();
  const terms = proposedCollectionTerms(o, customer, quote);
  const task = getDocument({
    data: await buildCollectionFormsPdf(terms, await formFonts()),
  });
  const document = await task.promise;
  try {
    assert.equal(document.numPages, 3);
    const pages: string[] = [];
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const lines = (await page.getTextContent()).items.flatMap((item) =>
        "str" in item ? [item.str] : [],
      );
      const text = lines.join(" ").replace(/\s+/g, " ");
      assert.ok(text.includes(terms.vin));
      assert.ok(text.includes(terms.buyer));
      pages.push(text);
    }
    assert.ok(pages[0].includes(terms.regularPayment.toFixed(2)));
    assert.ok(pages[0].includes(terms.finalPayment.toFixed(2)));
    assert.match(pages[0], /last 4 only/);
    assert.match(pages[0], /Easy Pay debit card authorization/);
    assert.match(pages[0], /Easy Pay is voluntary/);
    assert.match(pages[0], /Form EP-2/);
    assert.match(pages[0], /at least 10 days/);
    assert.match(pages[0], /at least three business days/);
    assert.match(pages[0], /retry the same amount starting the next day/);
    assert.match(pages[0], /at least 24 hours apart/);
    assert.ok(pages[0].includes(`up to ${maxEasyPayRetries} retries for that installment`));
    assert.match(pages[0], /change in the installment amount owed/);
    assert.match(pages[0], /before the next installment date, if any, and before day 30 after the original due date/);
    assert.match(pages[0], /applies to the final installment too/);
    assert.match(pages[0], /scheduled charges and retries above/);
    assert.match(pages[0], /On receipt, Drive Max stops new debits and retries/);
    assert.match(pages[1], /Required for Drive Max financing/);
    assert.match(pages[1], /By signing, I give Drive Max Used Cars LLC and its authorized recovery agent permission to enter/);
    assert.match(pages[1], /while my contract is in default, after it issues a repossession order for this vehicle/);
    assert.match(pages[1], /open driveway or unenclosed yard and other open, ungated outdoor areas I control/);
    assert.match(pages[1], /workplace parking lot only if I have authority/);
    assert.match(pages[1], /separate permission is required/);
    assert.match(pages[1], /homes, garages, buildings, gated or enclosed areas/);
    assert.match(pages[1], /I may withdraw it/);
    assert.match(pages[1], /must stop and leave/);
    assert.match(pages[1], /obtain a court order when required/);
    assert.match(pages[1], /Buyer authorizing entry/);
    assert.match(pages[2], /Leave this page unsigned at sale/);
    assert.match(pages[2], /must stop and leave if anyone objects/);
  } finally {
    await task.destroy();
  }
});

test("Easy Pay choices, signature and copy receipt stay together with long buyer and vehicle names", async () => {
  const { o, customer, quote } = fixture();
  const terms = {
    ...proposedCollectionTerms(o, customer, quote),
    buyer: "Alexandra Charlotte Francesca Danielle Isabella Montgomery Carrington Cartwright Whitaker Thompson Delgado-Santana",
    coBuyer: "Frederick Bartholomew Jonathan Rhodes Geoffrey James Gonzalez-Montgomery Carrington Edgar Jarvis Leonidas Delgado-Santana IV",
    vehicle: "2021 Example Manufacturer Vehicle Model Touring Premium SuperCrew Extended Wheelbase Edition",
  };
  const task = getDocument({ data: await buildCollectionFormsPdf(terms, await formFonts()) });
  try {
    const document = await task.promise;
    assert.equal(document.numPages, 3);
    const page = await document.getPage(1);
    const text = (await page.getTextContent()).items
      .flatMap(item => "str" in item ? [item.str] : [])
      .join(" ").replace(/\s+/g, " ");
    assert.ok(text.includes(terms.coBuyer));
    assert.match(text, /I decline Easy Pay/);
    assert.match(text, /Cardholder signature/);
    assert.match(text, /I gave the signer a completed copy of EP-2/);
  } finally {
    await task.destroy();
  }
});
