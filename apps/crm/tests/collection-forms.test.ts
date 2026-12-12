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
  const fonts = {
    regular: await readFile(
      "public/pdf-standard-fonts/LiberationSans-Regular.ttf",
    ),
    bold: await readFile("public/pdf-standard-fonts/LiberationSans-Bold.ttf"),
  };
  const task = getDocument({
    data: await buildCollectionFormsPdf(terms, fonts),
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
    assert.match(pages[0], /optional debit card authorization/i);
    assert.match(pages[0], /at least 10 days/);
    assert.match(pages[0], /at least three business days/);
    assert.match(pages[0], /repeat attempts after a decline/);
    assert.match(pages[1], /gives no permission to enter property/);
    assert.match(pages[2], /Leave this page unsigned at sale/);
    assert.match(pages[2], /must stop and leave if anyone objects/);
  } finally {
    await task.destroy();
  }
});
