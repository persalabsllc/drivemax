import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { demoWorkspace } from "../lib/demo";
import { buildProtectionPacketPdf } from "../lib/protection-pdf";
import { protectionDraft, protectionInputSchema } from "../lib/protection";
import { productSchema } from "../lib/operations";
import { fiOptionValues, newFIMenu } from "../lib/fi-menu";
import { newGapProduct } from "../lib/gap";
import {
  gapWaiverQuote,
  gapWaiverTerms,
  selectedGapPacket,
  orderGapPacketContracts,
} from "../lib/gap-waiver";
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
    assert.doesNotMatch(
      text,
      /\$299\.00|\$0(?:\.00)? deductible|claim limit per repair|smaller of the outstanding payoff/,
    );
  } finally {
    await task.destroy();
  }
});

test("accepted Deluxe and GAP share one indexed packet with the original numbers, amount and elected order", async () => {
  const { o, customer, quote, product } = fixture();
  const gap = { ...product, price: 900 };
  const deluxe = productSchema.parse({
    ...gap,
    id: crypto.randomUUID(),
    kind: "service_contract",
    gap_program: undefined,
    protection_plan: "deluxe",
    name: "Drive Max Protection Deluxe",
    price: 1738.55,
    cost: 398,
    term_months: 24,
    deductible: 250,
    mileage_limit: 24000,
  });
  quote.values = fiOptionValues(quote.values, newFIMenu([deluxe, gap]), 0);
  const elected = selectedGapPacket(o, customer, quote);
  assert.equal(elected.index, 1);
  const issued = {
    ...protectionDraft(
      protectionInputSchema.parse({
        customer_id: customer.id,
        opportunity_id: o.id,
        quote_id: quote.id,
        product_id: deluxe.id,
        holder_name: elected.terms.buyer.name,
        co_holder: "",
        address: "123 Sample St",
        city: "New Bern",
        state: "NC",
        zip: "28562",
        phone: "252-555-0100",
        email: "buyer@example.invalid",
        vin: elected.terms.vin,
        year: 2018,
        make: "Test",
        model: "Sedan",
        stock_number: "TEST",
        plan: "deluxe",
        deductible: 250,
        price: 1738.55,
        issued_on: elected.terms.effectiveOn,
        start_miles: 100000,
        term_months: 24,
        term_miles: 24000,
        claim_limit: 5000,
        lender: "",
        lender_address: "",
        dealer_sold: true,
      }),
    ),
    org_id: o.org_id,
    id: crypto.randomUUID(),
    contract_number: "DM-TEST-001",
  };
  const fonts = {
    regular: await readFile(
      "public/pdf-standard-fonts/LiberationSans-Regular.ttf",
    ),
    bold: await readFile("public/pdf-standard-fonts/LiberationSans-Bold.ttf"),
  };
  assert.deepEqual(orderGapPacketContracts(o, quote, [issued], elected), [
    issued,
  ]);
  for (const changes of [
    { org_id: crypto.randomUUID() },
    { customer_id: crypto.randomUUID() },
    { opportunity_id: crypto.randomUUID() },
    {
      vin:
        "1GNSKDKD7MR100250" === elected.terms.vin
          ? "1HGCV1F34JA000001"
          : "1GNSKDKD7MR100250",
    },
    { product_id: gap.id },
    { price: 1738.54 },
    { status: "canceled" as const },
  ])
    assert.throws(
      () =>
        orderGapPacketContracts(o, quote, [{ ...issued, ...changes }], elected),
      /differ/,
    );
  const task = getDocument({
    data: await buildProtectionPacketPdf(
      [issued],
      undefined,
      false,
      fonts,
      elected,
    ),
  });
  try {
    const pdf = await task.promise;
    assert.equal(pdf.numPages, 8);
    const texts: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i),
        content = await page.getTextContent();
      texts.push(
        content.items
          .map((x) => ("str" in x ? x.str : ""))
          .join(" ")
          .replace(/\s+/g, " "),
      );
    }
    for (const label of [
      "2 individual agreements",
      "Deluxe",
      "GAP waiver",
      "DM-TEST-001",
      "$1,738.55",
      "$900.00",
      "$2,638.55",
      "2-6",
      "7-8",
    ])
      assert.ok(texts[0].includes(label), label);
    assert.match(texts[1], /DM-TEST-001/);
    assert.match(texts[6], /Guaranteed Asset Protection waiver/);
    assert.match(texts[7], /I request GAP/);
    assert.doesNotMatch(
      texts.join(" "),
      /\$398\.00|\$299\.00|DRAFT - NOT ISSUED|PREVIEW • DO NOT SIGN/,
    );
  } finally {
    await task.destroy();
  }
  quote.values = fiOptionValues(quote.values, newFIMenu([gap, deluxe]), 0);
  assert.equal(selectedGapPacket(o, customer, quote).index, 0);
  const draftTask = getDocument({
    data: await buildProtectionPacketPdf([issued], undefined, true, undefined, {
      ...elected,
      index: 0,
    }),
  });
  try {
    const doc = await draftTask.promise;
    const page = await doc.getPage(2),
      content = await page.getTextContent();
    const text = content.items.map((x) => ("str" in x ? x.str : "")).join(" ");
    assert.match(text, /Guaranteed Asset Protection waiver/);
    assert.match(text, /DO NOT SIGN/);
  } finally {
    await draftTask.destroy();
  }
});
