import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { buildRetailInstallmentPdf } from "../lib/retail-installment-pdf";
import type { RetailInstallmentContract } from "../lib/retail-installment";

function fixture(): RetailInstallmentContract {
  return {
    version: 1,
    dealNumber: "PDFTEST",
    purchaseDate: "2026-12-01",
    buyer: {
      name: "María Pérez",
      address: "123 Example Lane, New Bern, NC 28562",
      mailingAddress: "",
    },
    coBuyer: null,
    sellerRepresentative: "Casey Example",
    representativeTitle: "Manager",
    vehicle: {
      description: "2014 Example Sedan",
      bodyStyle: "Sedan",
      stockNumber: "TEST1",
      mileage: 50000,
      vin: "1EXAMPLE123456789",
    },
    insurance: {
      company: "Example Insurer",
      policyNumber: "TEST123",
      startDate: "2026-11-01",
      endDate: "2027-05-01",
      liabilityLimits: "50/100/50",
      collisionDeductible: 1000,
      comprehensiveDeductible: 500,
    },
    trade: null,
    garagingAddress: "123 Example Lane, New Bern, NC 28562",
    charges: [
      { label: "Vehicle cash sale price", amount: 1000 },
      { label: "Prepaid finance charge", amount: 0 },
    ],
    products: [],
    productTotal: 0,
    cashDown: 0,
    disclosedDown: 0,
    amountFinanced: 1000,
    contractRate: 0,
    apr: 0,
    financeCharge: 0,
    totalPayments: 1000,
    totalSalePrice: 1000,
    firstDueDate: "2027-01-15",
    firstDueDays: 45,
    finalDueDate: "2027-01-15",
    regularCount: 0,
    regularPayment: 0,
    finalPayment: 1000,
  };
}

async function extract(bytes: Uint8Array) {
  const task = getDocument({
    data: bytes,
    standardFontDataUrl: path.join(
      process.cwd(),
      "node_modules/pdfjs-dist/standard_fonts/",
    ),
  });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    for (let index = 1; index <= doc.numPages; index++) {
      const content = await (await doc.getPage(index)).getTextContent();
      const text = content.items.flatMap((item) =>
        "str" in item ? [item.str] : [],
      );
      pages.push(text.join(" ").replace(/\s+/g, " "));
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

test("one-payment final contract prints all terms and the buyer's actual name", async () => {
  const pages = await extract(await buildRetailInstallmentPdf(fixture()));
  assert.equal(pages.length, 5);
  assert.match(
    pages[0],
    /Payment schedule: One payment of \$1,000\.00 due January 15, 2027/,
  );
  const text = pages.join(" ");
  assert.match(text, /María Pérez/);
  assert.match(
    text,
    /RECOVERY HEREUNDER BY THE DEBTOR SHALL NOT EXCEED AMOUNTS PAID BY THE DEBTOR HEREUNDER/,
  );
  assert.match(
    text,
    /Information on the window form overrides any contrary provisions/,
  );
  assert.match(text, /Name Drive Max Used Cars LLC as loss payee/);
  assert.match(text, /ten full calendar days/);
  assert.doesNotMatch(text, /PREVIEW|DRAFT|«|Co-buyer •/);
});

test("a long product list paginates and each preview page remains identified", async () => {
  const c = fixture();
  c.products = Array.from({ length: 40 }, (_, i) => ({
    name: "Product populated " + (i + 1),
    provider: "Provider with a long name",
    coverage: "Coverage for twelve months and twelve thousand miles.",
    price: 5,
  }));
  c.productTotal = 200;
  const regular = await readFile(
    "node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf",
  );
  const bold = await readFile(
    "node_modules/pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf",
  );
  const pages = await extract(
    await buildRetailInstallmentPdf(c, { regular, bold }, true),
  );
  assert.ok(pages.length > 5);
  for (const page of pages) assert.match(page, /PREVIEW • DO NOT SIGN/);
  assert.match(pages.join(" "), /Product populated 40/);
  assert.match(pages.at(-1)!, /For Drive Max Used Cars LLC • Casey Example/);
});
