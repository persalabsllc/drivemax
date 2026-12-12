import { PDFDocument, PrintScaling } from "pdf-lib";
import { createContractPages, type FontBytes } from "./retail-installment-pdf";
import type { CollectionFormTerms } from "./collection-forms";

const money = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
const date = (iso: string) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
const contact =
  "Drive Max Used Cars LLC, 6210 Old US Hwy 70 W, New Bern, NC 28562 • 252-541-0040";

export async function buildCollectionFormsPdf(
  t: CollectionFormTerms,
  fonts?: FontBytes,
) {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Drive Max financing forms — " + t.dealNumber);
  pdf.setAuthor("Drive Max Used Cars LLC");
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  const p = await createContractPages(pdf, fonts, t);
  function identity() {
    p.paragraph(
      [t.buyer, t.coBuyer].filter(Boolean).join(" and "),
      true,
      12,
      2,
    );
    p.paragraph(t.vehicle + "  •  VIN " + t.vin, false, 10.75, 2);
    p.paragraph(
      "Contract date " + date(t.purchaseDate) + "  •  Deal " + t.dealNumber,
      false,
      10.75,
      8,
    );
  }
  const body = (text: string) => p.paragraph(text, false, 11.3, 5);
  const heading = (text: string) => {
    p.reserve(34);
    p.paragraph(text, true, 12, 3);
  };
  p.section("Optional debit card authorization");
  identity();
  body(
    "I may pay another way. My financing, contract terms and right to pay in person by cash are the same whether I enroll, decline or later cancel. Only a buyer named above who owns the eligible debit card may authorize these payments.",
  );
  heading("When and how much");
  if (t.regularCount) {
    body(
      t.regularCount +
        (t.regularCount === 1
          ? " regular installment"
          : " regular monthly installments") +
        " of " +
        money(t.regularPayment) +
        " starting " +
        date(t.firstDueDate) +
        ", then a final installment of " +
        money(t.finalPayment) +
        " on " +
        date(t.finalDueDate) +
        ". The monthly date is the same numbered day as the first due date, or the last day of a shorter month.",
    );
  } else {
    body(
      "One installment of " +
        money(t.finalPayment) +
        " on " +
        date(t.finalDueDate) +
        ".",
    );
  }
  body(
    "If I enroll, Drive Max may securely save my debit card with its payment processor and initiate one charge on each scheduled due date for that installment's unpaid amount. The permitted range is $0.01 up to the amount shown above for that date. A paid installment is skipped. Authority ends on revocation, payoff or the last scheduled date, whichever comes first. This authority excludes fees, past-due catch-up amounts, payoff charges and repeat attempts after a decline. A replacement card or revised schedule requires new authorization.",
  );
  heading("Choose one before signing");
  p.choice(
    "Enroll me. I authorize the debits described above. I have the right to written notice of the amount and date at least 10 days before a varying debit. I choose notice only for amounts outside the range above. Drive Max must obtain a new authorization before charging outside that range.",
  );
  p.choice(
    "I prefer another payment method or advance notice of each varying debit. I do not authorize stored-card charges under this form.",
  );
  heading("How to cancel or stop payment");
  body(
    "I can revoke at any time by phone, mail or in person using the contact below. Drive Max will stop initiating debits once it receives my revocation. I may also stop a scheduled debit by notifying my bank orally or in writing at least three business days before its date. My bank may require written confirmation within 14 days. I remain responsible for payments due under my contract.",
  );
  body(contact);
  body(
    "Cardholder name ______________________________    Card ending in _________ (last 4 only)",
  );
  p.signatureLine("Cardholder signature");
  body(
    "Dealer initials ________  I gave the signer a completed copy. File the signed copy with this deal. Enter card details only on the processor's secure page.",
  );
  p.section("Vehicle recovery and meeting arrangements");
  identity();
  body(
    "After a default under the signed retail installment contract, Drive Max may seek possession of the vehicle through court proceedings or, where lawful, by peaceful recovery. Drive Max must honor applicable notices, bankruptcy stays and any court order required by servicemember protections. Signing this form cannot waive those protections.",
  );
  body(
    "If a recovery is proposed, I may arrange a voluntary handoff at a reasonably convenient place. I may ask to meet away from my home. Signing this acknowledgment at sale gives no permission to enter property or take the vehicle. Refusing a voluntary appointment or choosing another meeting place creates no new default.",
  );
  body(
    "I keep my rights concerning notices, personal belongings, redemption, sale proceeds and any remaining balance. Surrender alone does not settle the debt. Call 252-541-0040 to discuss an appointment, account questions or arrangements for personal belongings.",
  );
  p.signatureLine("Buyer acknowledgment • " + t.buyer);
  if (t.coBuyer) p.signatureLine("Co-buyer acknowledgment • " + t.coBuyer);
  body(
    "Give each signing buyer a copy. Retain this acknowledgment with the deal.",
  );
  p.section("Optional appointment after default");
  identity();
  heading("Leave this page unsigned at sale");
  body(
    "Complete only after an actual default, if I request a voluntary handoff. I may decline, select a public location or cancel before the handoff. No deposit, payment or waiver of rights is required for this appointment.",
  );
  body(
    "Address and exact outdoor meeting spot _______________________________________",
  );
  body(
    "________________________________________________________________________",
  );
  body(
    "Appointment date __________________  Arrival window (start / end) __________________",
  );
  body(
    "Drive Max representative or recovery company ____________________________________",
  );
  body(
    "My name and authority to use this spot _________________________________________",
  );
  body(
    "I request that the representative named above meet me at that specific spot during that window to receive the identified vehicle. If the spot is on private property, I am authorized to invite the representative there. Third-party property requires separate permission from the person entitled to control it.",
  );
  body(
    "This invitation is limited to a peaceful outdoor handoff. It excludes entry into homes, garages, buildings, locked or enclosed areas, searches, forced entry, and the use of threats. The representative must stop and leave if anyone objects, permission is withdrawn, or a safe handoff cannot take place. This invitation expires at the end of the stated window.",
  );
  body(
    "I can cancel by calling 252-541-0040 or telling the representative. This form does not waive any right to notices, redemption, an accounting or other protections. Signing does not establish the amount due, release a claim or transfer title.",
  );
  p.signatureLine("Buyer requesting this appointment", "Date and time");
  p.signatureLine(
    "Drive Max representative confirming appointment",
    "Date and time",
  );
  body(
    "Give the signer a copy of the completed appointment before the handoff.",
  );
  p.footers(t.dealNumber);
  return pdf.save();
}
