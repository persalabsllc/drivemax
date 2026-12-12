import { PDFDocument, PrintScaling } from "pdf-lib";
import { createContractPages, type FontBytes } from "./retail-installment-pdf";
import type { CollectionFormTerms } from "./collection-forms";
import { maxEasyPayRetries } from "./easy-pay-terms";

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
  p.section("Easy Pay debit card authorization");
  identity();
  body(
    "Easy Pay is voluntary. I may pay cash in person or use another agreed method. My financing terms stay the same if I enroll, decline or cancel.",
  );
  heading("My installment schedule");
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
        ". Monthly payments fall on that numbered day or the last day of a shorter month.",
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
    "If I enroll, Drive Max Used Cars LLC may save my card with its processor. On the due date it may charge the unpaid installment, from $0.01 up to its scheduled amount. Easy Pay skips paid installments and excludes fees, other overdue installments and payoff charges.",
  );
  heading("If a debit is declined");
  body(
    `After a temporary decline on the due date, Drive Max may retry the same amount starting the next day and on later days, up to ${maxEasyPayRetries} retries for that installment. Attempts are limited to once per day, at least 24 hours apart, and only when the card issuer and processor permit. A longer wait may apply.`,
  );
  body(
    "Retries stop upon payment, a change in the installment amount owed, cancellation or a stop instruction. All retries must occur before the next installment date, if any, and before day 30 after the original due date. This applies to the final installment too. A new card or revised schedule requires new authorization.",
  );
  heading("Choose one and sign • Form EP-2");
  p.choice(
    "Enroll me in Easy Pay. I am the first buyer listed above and own this U.S.-issued debit card. I authorize the scheduled charges and retries above. I have the right to written notice of the amount and date at least 10 days before a varying debit. I choose notice only for amounts outside the stated range. Such a debit also requires my new authorization.",
  );
  p.choice(
    "I decline Easy Pay. I prefer another method or advance notice of each varying debit.",
  );
  heading("How to cancel or stop payment");
  body(
    "I may cancel at any time by phone, mail or in person. On receipt, Drive Max stops new debits and retries. To stop a scheduled debit, I can also tell my bank orally or in writing at least three business days beforehand. My bank may require written confirmation within 14 days. I still owe my contract payments.",
  );
  body(contact);
  body(
    "Cardholder name ______________________________    Card ending in _________ (last 4 only)",
  );
  p.signatureLine("Cardholder signature");
  body(
    "Dealer initials ________  I gave the signer a completed copy of EP-2.",
  );
  p.section("Permission to enter property for vehicle recovery");
  identity();
  heading("Required for Drive Max financing");
  body(
    "By signing, I give Drive Max Used Cars LLC and its authorized recovery agent permission to enter the outdoor areas described below to repossess the vehicle identified above. Drive Max may use this permission only while my contract is in default, after it issues a repossession order for this vehicle, and when it has a lawful right to take possession.",
  );
  heading("Where I give permission");
  body(
    "I authorize peaceful entry onto my open driveway or unenclosed yard and other open, ungated outdoor areas I control, to reach and remove the vehicle. This includes a workplace parking lot only if I have authority to grant access for this purpose. Merely working or parking there gives me no such authority. If someone else controls the property, their separate permission is required to rely on consent to enter it.",
  );
  heading("Limits on recovery");
  body(
    "This permission excludes homes, garages, buildings, gated or enclosed areas, and entry by force, threats or deception. I may withdraw it by telling Drive Max or its agent. If anyone objects before the agent takes possession, or if peaceful recovery is no longer possible, the agent must stop and leave.",
  );
  body(
    "A Drive Max repossession order is an instruction to its agent. It grants no court authority. Drive Max must honor any required notice, right to cure, bankruptcy stay and servicemember protection, and obtain a court order when required. I keep my rights concerning personal belongings, redemption, sale notices, proceeds and any remaining balance. Surrender alone does not settle the debt.",
  );
  p.signatureLine("Buyer authorizing entry • " + t.buyer, "Date signed");
  if (t.coBuyer) p.signatureLine("Co-buyer authorizing entry • " + t.coBuyer, "Date signed");
  body(
    "Give each signer a copy. Call 252-541-0040 to withdraw permission, arrange a handoff or collect personal belongings.",
  );
  p.section("Optional appointment after default");
  identity();
  heading("Leave this page unsigned at sale");
  body(
    "Use this page only if I choose a meeting after default. I may select a public location or cancel before the handoff. The separate recovery authorization does not require an appointment. Choosing a meeting does not waive any rights or change what I owe.",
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
