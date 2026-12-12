import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { demoWorkspace } from "../lib/demo";
import { newGapProduct } from "../lib/gap";
import { gapWaiverQuote, gapWaiverTerms } from "../lib/gap-waiver";
import { buildGapWaiverPdf } from "../lib/gap-waiver-pdf";
import { defaultQuote, type Quote } from "../lib/model";
import { blankPerson } from "../lib/people";
import { customerQuotePresentation } from "../lib/customer-quote";

function fixture() {
  const ws = demoWorkspace(new Date("2026-05-01T16:00:00Z"));
  const o = ws.opportunities[0];
  const customer = ws.customers.find((c) => c.id === o.customer_id)!;
  const vehicle = ws.inventory[0];
  customer.person = {
    ...blankPerson,
    first_name: "Taylor",
    last_name: "Example",
    address1: "123 Sample St",
    city: "New Bern",
    zip: "28562",
  };
  o.co_buyer = {
    ...customer.person,
    first_name: "Jamie",
    address1: "401 Sample Blvd",
  };
  o.co_buyer_id = crypto.randomUUID();
  o.inventory_id = vehicle.id;
  o.vehicle_details = vehicle;
  o.trade = null;
  o.status = "working";
  const product = newGapProduct(crypto.randomUUID(), 36, 877.66);
  const quote: Quote = {
    id: crypto.randomUUID(),
    org_id: o.org_id,
    customer_id: o.customer_id,
    opportunity_id: o.id,
    vehicle: o.vehicle_interest,
    vehicle_details: vehicle,
    inventory_id: vehicle.id,
    trade_input: null,
    trade_snapshot: null,
    created_at: "2026-05-01T12:00:00Z",
    values: {
      ...defaultQuote,
      price: 15000,
      months: 36,
      mode: "finance",
      financingSource: "drive-max",
      purchaseDate: "2026-05-01",
      vehicleModelYear: vehicle.year,
      products: [product],
      serviceContract: product.price,
    },
  };
  o.agreed_quote_id = quote.id;
  return { o, customer, quote, product };
}

test("GAP waiver prints only for this deal’s tagged agreed financed product, and takes sold terms from the closing snapshot", () => {
  const { o, customer, quote, product } = fixture();
  assert.equal(gapWaiverQuote(o, [quote])?.id, quote.id);
  assert.equal(gapWaiverQuote({ ...o, agreed_quote_id: null }, [quote]), null);
  assert.equal(gapWaiverQuote({ ...o, status: "lost" }, [quote]), null);
  assert.equal(
    gapWaiverQuote(o, [{ ...quote, customer_id: crypto.randomUUID() }]),
    null,
  );
  assert.equal(
    gapWaiverQuote(o, [
      { ...quote, values: { ...quote.values, mode: "cash" } },
    ]),
    null,
  );
  assert.equal(
    gapWaiverQuote(o, [
      {
        ...quote,
        values: {
          ...quote.values,
          products: [{ ...product, gap_program: undefined }],
        },
      },
    ]),
    null,
  );
  assert.throws(
    () =>
      gapWaiverTerms(o, customer, {
        ...quote,
        values: { ...quote.values, months: 48 },
      }),
    /term/i,
  );
  const closed = {
    ...o,
    status: "sold" as const,
    sold_on: "2026-05-01",
    sale_snapshot: {
      customer: {
        ...customer,
        co_buyer: o.co_buyer,
        co_buyer_id: o.co_buyer_id,
      },
      quote,
      insurance: null,
    },
  };
  const changed = {
    ...quote,
    values: {
      ...quote.values,
      purchaseDate: "2027-04-01",
      products: [{ ...product, price: 1199 }],
    },
  };
  const frozen = gapWaiverTerms(closed, customer, changed);
  assert.equal(frozen.price, 877.66);
  assert.equal(frozen.effectiveOn, "2026-05-01");
  assert.equal(frozen.coBuyer?.address, "401 Sample Blvd, New Bern, NC 28562");
  assert.doesNotMatch(
    customerQuotePresentation(quote, customer).products[0].terms,
    /\$0(?:\.00)? deductible|mileage|\$299/i,
  );
});

test("optional GAP terms and separate signatures print with the actual buyer, co-buyer, VIN and elected price", async () => {
  const { o, customer, quote } = fixture();
  const terms = gapWaiverTerms(o, customer, quote);
  const [regular, bold] = await Promise.all(
    ["Regular", "Bold"].map((face) =>
      readFile("public/pdf-standard-fonts/LiberationSans-" + face + ".ttf"),
    ),
  );
  const task = getDocument({
    data: await buildGapWaiverPdf(terms, { regular, bold }),
  });
  try {
    const doc = await task.promise;
    assert.equal(doc.numPages, 2);
    let text = "";
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const c = await page.getTextContent();
      const sheet = c.items
        .map((it) => ("str" in it ? it.str : ""))
        .join(" ")
        .replace(/\s+/g, " ");
      assert.ok(sheet.includes(terms.vin));
      text += sheet + " ";
    }
    for (const leaf of [
      "$877.66",
      "36 months",
      "up to 150% of the vehicle’s J.D. Power Clean Trade-In Value on the date of loss",
      "net settlement. Count each amount once",
      "never more than you still owe",
      "$5,000 payoff after product refunds",
      "$3,000 net insurance payment leaves $2,000",
      "no deductible remains unpaid, Drive Max waives $2,000",
      "If $500 of the same $2,000 is your unpaid deductible, Drive Max waives $1,500 and you owe $500",
      "gross valuation, deductible and net payment",
      "review the settlement used",
      "date of loss",
      "30 days",
      "90 days",
      "no cancellation fee",
      "I request GAP",
      "Taylor Example",
      "Jamie Example",
      "401 Sample Blvd",
      "123 Sample St",
      "Date signed",
      "252-541-0040",
    ])
      assert.ok(text.includes(leaf), leaf);
    assert.doesNotMatch(text, /\$299\.00|\$0(?:\.00)? deductible|claim limit per repair|smaller of the outstanding payoff/);
  } finally {
    await task.destroy();
  }
});
