import { PDFDocument, PrintScaling } from "pdf-lib";
import { createContractPages, type FontBytes } from "./retail-installment-pdf";
import type { GapWaiverTerms } from "./gap-waiver";

const contact =
  "Drive Max Used Cars LLC, 6210 Old US Hwy 70 W, New Bern, NC 28562";
const phone = "252-541-0040";

export async function gapWaiverFonts(): Promise<FontBytes> {
  async function font(face: "Regular" | "Bold") {
    const response = await fetch(
      "/pdf-standard-fonts/LiberationSans-" + face + ".ttf",
    );
    if (!response.ok)
      throw Error(
        "The GAP print fonts could not be loaded. Try printing again.",
      );
    return new Uint8Array(await response.arrayBuffer());
  }
  const [regular, bold] = await Promise.all([font("Regular"), font("Bold")]);
  return { regular, bold };
}

export async function buildGapWaiverPdf(
  t: GapWaiverTerms,
  fonts?: FontBytes,
  draft = false,
) {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Guaranteed Asset Protection waiver — " + t.dealNumber);
  pdf.setAuthor("Drive Max Used Cars LLC");
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  const p = await createContractPages(pdf, fonts, t, draft);
  const money = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(t.price);
  const formatDate = (iso: string) =>
    new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", {
      dateStyle: "long",
      timeZone: "UTC",
    });
  const date = formatDate(t.effectiveOn);
  const body = (s: string) => p.paragraph(s, false, 11.25, 6);
  const heading = (s: string) => {
    p.reserve(42);
    p.paragraph(s, true, 13.25, 4);
  };
  p.section("Guaranteed Asset Protection waiver");
  body(
    "Optional addendum to the vehicle finance agreement dated " +
      date +
      " • Form DM-GAP-1",
  );
  heading("Your agreement");
  body("Initial creditor and administrator: " + contact + " • " + phone);
  body("Borrower: " + t.buyer.name + " • " + t.buyer.address);
  if (t.coBuyer)
    body("Co-borrower: " + t.coBuyer.name + " • " + t.coBuyer.address);
  body(t.vehicle + " • VIN " + t.vin + " • Deal " + t.dealNumber);
  p.paragraph(
    "One-time GAP price: " +
      money +
      "   •   Finance term: " +
      t.months +
      " months",
    true,
    13.15,
    7,
  );
  body(
    "GAP is voluntary. Your credit approval, credit terms and vehicle sale terms do not depend on buying it. If you choose GAP, its price is financed at your contract rate.",
  );
  heading("When the waiver applies");
  body("Original scheduled maturity: " + formatDate(t.finalDueDate) + ".");
  body(
    "Coverage starts when you sign this addendum and the finance agreement. It ends at scheduled maturity, earlier payoff or other termination of the finance agreement, cancellation of the waiver, or waiver of the covered loss balance. You may still submit a loss that occurred while covered.",
  );
  body(
    "Drive Max waives covered debt after your primary auto insurer pays a claim for a total physical damage loss or unrecovered theft of the vehicle. This waiver stays with the finance agreement if it is assigned, sold or transferred.",
  );
  heading("How the covered amount is determined");
  body(
    "Start with the loan payoff as of the date of loss. Subtract applicable product refunds, payments and other credits, including the primary insurer’s net settlement. Count each amount once. If a credit already reduced the payoff, do not subtract it again.",
  );
  body(
    "Any part of the remaining balance attributable to your unpaid auto insurance deductible is your responsibility. Exclude only that amount. Drive Max waives the resulting positive balance, up to 150% of the vehicle’s J.D. Power Clean Trade-In Value on the date of loss, and never more than you still owe. You remain responsible for any balance above this benefit.",
  );
  body(
    "Example: With a $5,000 payoff after product refunds and other credits, a $3,000 net insurance payment leaves $2,000. If the benefit ceiling is at least $2,000 and no deductible remains unpaid, Drive Max waives $2,000. If $500 of the same $2,000 is your unpaid deductible, Drive Max waives $1,500 and you owe $500.",
  );
  p.section("GAP claims, cancellation and election");
  p.paragraph(
    t.vehicle + " • VIN " + t.vin + " • Deal " + t.dealNumber,
    false,
    10.5,
    8,
  );
  heading("How to request a waiver");
  body(
    "Call " +
      phone +
      " or write to " +
      contact +
      ". Provide your name, VIN, loss date, and your primary insurer’s written total-loss or unrecovered-theft settlement showing the gross valuation, deductible and net payment. Include the lender’s payoff and available records of payments, product refunds and deductible amounts paid. Ask Drive Max for help obtaining records. Drive Max will show its calculation and apply any benefit to the loan.",
  );
  body(
    "You may review the settlement used and request a copy of the J.D. Power valuation matched to the vehicle’s VIN, trim, equipment and mileage at loss. Contact Drive Max if a matching value is unavailable or if a valuation, payment or refund needs correction.",
  );
  heading("How to cancel and how refunds are calculated");
  body(
    "Send your written cancellation request to Drive Max at the address above. If you cancel during the 30 days after coverage takes effect, you receive a full refund when no benefit has been provided. You may cancel after that period. There is no cancellation fee.",
  );
  body(
    "After the free-look period, if you cancel or the finance agreement ends early, the unearned refund equals the price paid multiplied by the calendar days remaining in the original term, divided by the total calendar days in that term. It cannot exceed the price paid. A term fully elapsed has no unearned days. If you have already received a GAP benefit, no refund is due.",
  );
  body(
    "When the finance agreement terminates, submit your written cancellation request to Drive Max within 90 days of termination. A refund due upon default, repossession or other termination may be paid directly to the creditor or administrator and applied to the outstanding balance. Any excess, or the entire refund if the agreement has been paid in full, is payable to you.",
  );
  heading("Your voluntary election");
  p.paragraph(
    "I request GAP at the one-time price of " +
      money +
      " for my " +
      t.months +
      "-month finance agreement. I have read this waiver, including its benefit limit and cancellation provisions. I understand I may obtain the credit and purchase the vehicle on the same terms if I decline GAP.",
    true,
    11.3,
    8,
  );
  p.signatureLine("Borrower • " + t.buyer.name, "Date signed");
  if (t.coBuyer)
    p.signatureLine("Co-borrower • " + t.coBuyer.name, "Date signed");
  body(
    "Give each borrower a completed copy and retain the signed election with the finance agreement.",
  );
  p.footers(t.dealNumber);
  return pdf.save();
}
