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
    "You may purchase this waiver or finance the vehicle without it. Your credit approval, credit terms and vehicle sale terms do not depend on buying GAP. If you choose GAP, the price is included in the amount financed and the finance agreement’s interest terms apply.",
  );
  heading("When the waiver applies");
  body("Original scheduled maturity: " + formatDate(t.finalDueDate) + ".");
  body(
    "Once you sign this addendum and the finance agreement, coverage applies during the original finance term while a balance is outstanding. Coverage ends at the original scheduled maturity, earlier payoff or other termination of the finance agreement, cancellation of the waiver, or waiver of the covered loss balance. A covered loss occurring before coverage ends may still be submitted.",
  );
  body(
    "If the covered vehicle is a total physical damage loss or an unrecovered theft and your primary auto insurer settles the total-loss claim, Drive Max agrees to waive the covered amount still owed. The waiver reduces the debt on this vehicle. You keep responsibility for any balance above the waiver. The waiver remains part of the finance agreement when the agreement is assigned, sold or transferred.",
  );
  heading("How the covered amount is determined");
  body(
    "Drive Max determines the vehicle’s J.D. Power trade-in value as of the date of loss using its VIN, trim, equipment, mileage and pre-loss condition. You may request a copy of the valuation or submit documentation for review. If a matching value is unavailable, contact Drive Max for a valuation review.",
  );
  body(
    "The balance eligible for GAP is the smaller of the outstanding payoff on the date of loss, after applicable credits and refunds, and 150% of that trade-in value. Subtract your insurer’s settlement credited to the loan. Drive Max waives the positive remainder, up to the amount you still owe. If the result is zero or less, no amount is waived.",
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
      ". Provide your name, VIN, date of loss, your insurer’s total-loss determination and settlement statement, and your lender’s payoff and record of the insurance credit. For an unrecovered theft, provide the insurer’s theft claim documentation. Ask Drive Max for help obtaining any missing records. Drive Max will explain the calculation and credit any covered amount to the finance agreement.",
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
