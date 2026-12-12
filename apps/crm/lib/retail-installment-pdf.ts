import fontkit from "@pdf-lib/fontkit";
import {
  PDFDocument,
  PrintScaling,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import type { RetailInstallmentContract } from "./retail-installment";

export type FontBytes = { regular: Uint8Array; bold: Uint8Array };
type TextBlock = { text: string; bold?: boolean; size?: number };
type Cell = TextBlock[];
type Row = { cells: Cell[]; shaded?: boolean; alignLast?: boolean };
type PreparedLine = { text: string; font: PDFFont; size: number };
const width = 612,
  height = 792,
  margin = 46,
  bottom = 51,
  usable = width - 2 * margin;
const ink = rgb(0.08, 0.12, 0.14),
  slate = rgb(0.15, 0.25, 0.3);
const rule = rgb(0.68, 0.74, 0.76),
  tint = rgb(0.93, 0.95, 0.95);
const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const money = (value: number) => currency.format(value);
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const date = (iso: string) => dateFormat.format(new Date(iso + "T12:00:00Z"));
const percent = (rate: number, digits = 4) =>
  rate.toLocaleString("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 2,
  }) + "%";
const textCell = (text: string, bold = false, size = 10.75): Cell => [
  { text, bold, size },
];
const labelValue = (label: string, value: string): Cell => [
  { text: label, bold: true, size: 9.75 },
  { text: value, size: 11 },
];

function wrapped(
  text: string,
  font: PDFFont,
  size: number,
  span: number,
): string[] {
  const lines: string[] = [];
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= span;
  for (const paragraph of text.normalize("NFC").split(/\r\n|[\r\n]/)) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      const next = line ? line + " " + word : word;
      if (fits(next)) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      if (!fits(word)) {
        line = "";
        for (const char of word) {
          if (line && !fits(line + char)) {
            lines.push(line);
            line = "";
          }
          line += char;
        }
      }
    }
    lines.push(line);
  }
  return lines;
}

// All positions are in US-letter points. Table and paragraph overflow always
// starts a new printable page; accepted legal text and customer names are never truncated.
export class ContractPages {
  private page!: PDFPage;
  private y = 0;
  private sectionTitle = "";
  constructor(
    readonly pdf: PDFDocument,
    readonly regular: PDFFont,
    readonly bold: PDFFont,
    private draft: boolean,
  ) {}

  private addPage(continuation: boolean) {
    this.page = this.pdf.addPage([width, height]);
    this.page.drawText("DRIVE MAX USED CARS LLC", {
      x: margin,
      y: 753,
      font: this.bold,
      size: 9,
      color: slate,
    });
    if (this.draft) {
      const label = "PREVIEW • DO NOT SIGN";
      this.page.drawText(label, {
        x: width - margin - this.bold.widthOfTextAtSize(label, 10),
        y: 753,
        font: this.bold,
        size: 10,
        color: rgb(0.5, 0.13, 0.1),
      });
    }
    this.y = 733;
    const label = this.sectionTitle + (continuation ? " (continued)" : "");
    this.paragraph(label, true, 20, 7);
  }

  section(title: string) {
    this.sectionTitle = title;
    this.addPage(false);
  }
  number() {
    return this.pdf.getPageCount();
  }
  reserve(points: number) {
    if (this.y - points < bottom) this.addPage(true);
  }
  gap(points = 5) {
    this.y -= points;
  }

  paragraph(text: string, bold = false, size = 11.8, after = 6, inset = 0) {
    const font = bold ? this.bold : this.regular;
    const leading = size * 1.21;
    const lines = wrapped(text, font, size, usable - inset);
    this.reserve(Math.min(lines.length, 2) * leading);
    for (const line of lines) {
      this.reserve(leading);
      this.page.drawText(line, {
        x: margin + inset,
        y: this.y - size,
        font,
        size,
        color: ink,
      });
      this.y -= leading;
    }
    this.gap(after);
  }

  choice(text: string) {
    this.reserve(29);
    this.page.drawRectangle({
      x: margin,
      y: this.y - 12,
      width: 10,
      height: 10,
      borderWidth: 1,
      borderColor: slate,
    });
    this.paragraph(text, false, 11.3, 5, 17);
  }

  heading(title: string) {
    this.reserve(49);
    this.paragraph(title, true, 14.5, 5);
  }

  private prepare(row: Row, columns: number[]) {
    const columnsOfLines = row.cells.map((cell, i) =>
      cell.flatMap((block) => {
        const size = block.size ?? 10.75,
          font = block.bold ? this.bold : this.regular;
        return wrapped(block.text, font, size, columns[i] - 14).map((text) => ({
          text,
          font,
          size,
        }));
      }),
    );
    const leading =
      Math.max(...columnsOfLines.flat().map((line) => line.size)) * 1.19;
    const count = Math.max(...columnsOfLines.map((lines) => lines.length));
    return { columnsOfLines, leading, count };
  }

  rowHeight(row: Row, columns: number[]) {
    const { leading, count } = this.prepare(row, columns);
    return leading * count + 7;
  }

  private drawCells(
    cells: PreparedLine[][],
    start: number,
    count: number,
    columns: number[],
    leading: number,
    row: Row,
  ) {
    const h = count * leading + 7;
    let x = margin;
    cells.forEach((lines, i) => {
      this.page.drawRectangle({
        x,
        y: this.y - h,
        width: columns[i],
        height: h,
        borderColor: rule,
        borderWidth: 0.55,
        ...(row.shaded ? { color: tint } : {}),
      });
      lines.slice(start, start + count).forEach((line, j) => {
        let textX = x + 7;
        if (row.alignLast && i === columns.length - 1) {
          textX =
            x +
            columns[i] -
            7 -
            line.font.widthOfTextAtSize(line.text, line.size);
        }
        this.page.drawText(line.text, {
          x: textX,
          y: this.y - 3 - line.size - j * leading,
          font: line.font,
          size: line.size,
          color: ink,
        });
      });
      x += columns[i];
    });
    this.y -= h;
  }

  row(row: Row, columns: number[], repeatHeader?: Row) {
    const { columnsOfLines, leading, count } = this.prepare(row, columns);
    const h = count * leading + 7;
    const headerHeight = repeatHeader
      ? this.rowHeight(repeatHeader, columns)
      : 0;
    // Keep an ordinary row together; an unusually long individual description can still flow.
    const resume = () => {
      this.addPage(true);
      if (repeatHeader) this.row(repeatHeader, columns);
    };
    if (this.y - h < bottom && h <= 630 - headerHeight) resume();
    let start = 0;
    while (start < count) {
      const fit = Math.floor((this.y - bottom - 7) / leading);
      if (fit < 1) {
        resume();
        continue;
      }
      const take = Math.min(fit, count - start);
      this.drawCells(columnsOfLines, start, take, columns, leading, row);
      start += take;
      if (start < count) resume();
    }
  }

  signatureLine(label: string, dateLabel = "Date") {
    const lines = wrapped(label, this.bold, 10, usable - 145);
    this.reserve(lines.length * 13 + 48);
    this.gap(34);
    const right = width - margin;
    for (const [start, end] of [
      [margin, right - 145],
      [right - 122, right],
    ]) {
      this.page.drawLine({
        start: { x: start, y: this.y },
        end: { x: end, y: this.y },
        color: slate,
        thickness: 0.8,
      });
    }
    this.page.drawText(dateLabel, {
      x: right - 122,
      y: this.y - 13,
      font: this.regular,
      size: 10,
      color: ink,
    });
    this.gap(3);
    for (const line of lines) this.paragraph(line, true, 10, 0);
    this.gap(3);
  }

  signatures(
    buyer: string,
    coBuyer: string | undefined,
    rep: string,
    title: string,
  ) {
    this.signatureLine("Buyer • " + buyer);
    if (coBuyer) this.signatureLine("Co-buyer • " + coBuyer);
    this.signatureLine(
      "For Drive Max Used Cars LLC • " + rep + (title ? ", " + title : ""),
    );
  }

  footers(deal: string) {
    const pages = this.pdf.getPages();
    pages.forEach((page, i) => {
      const left = "Deal " + deal,
        right =
          "North Carolina consumer credit sale   /   " +
          (i + 1) +
          " of " +
          pages.length;
      page.drawLine({
        start: { x: margin, y: 41 },
        end: { x: width - margin, y: 41 },
        color: rule,
        thickness: 0.5,
      });
      page.drawText(left, {
        x: margin,
        y: 27,
        font: this.regular,
        size: 9,
        color: slate,
      });
      page.drawText(right, {
        x: width - margin - this.regular.widthOfTextAtSize(right, 9),
        y: 27,
        font: this.regular,
        size: 9,
        color: slate,
      });
    });
  }
}

export async function createContractPages(
  pdf: PDFDocument,
  fonts: FontBytes | undefined,
  data: unknown,
  draft = false,
) {
  if (fonts) pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(
    fonts?.regular ?? StandardFonts.TimesRoman,
    { subset: true },
  );
  const bold = await pdf.embedFont(
    fonts?.bold ?? StandardFonts.TimesRomanBold,
    { subset: true },
  );
  // Custom fonts can silently emit a missing-glyph square. Check identity and
  // deal data before encoding so a customer's written name is never changed.
  const supported = new Set(regular.getCharacterSet());
  const checkText = (value: unknown): void => {
    if (typeof value === "string") {
      for (const char of value.normalize("NFC")) {
        const code = char.codePointAt(0)!;
        if (!/\s/.test(char) && !supported.has(code))
          throw new Error(
            `This contract contains a character the print font cannot reproduce (U+${code.toString(16).toUpperCase()}). A font supporting the original text is required.`,
          );
      }
    } else if (value && typeof value === "object")
      Object.values(value).forEach(checkText);
  };
  checkText(data);
  return new ContractPages(pdf, regular, bold, draft);
}

export async function buildRetailInstallmentPdf(
  c: RetailInstallmentContract,
  fonts?: FontBytes,
  draft = false,
): Promise<Uint8Array> {
  if (c.version !== 1)
    throw new Error("This retail installment contract edition is unavailable.");
  const pdf = await PDFDocument.create();
  pdf.setTitle("Retail Installment Sale Contract — " + c.dealNumber);
  pdf.setAuthor("Drive Max Used Cars LLC");
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  const p = await createContractPages(pdf, fonts, c, draft);
  const half = [usable / 2, usable / 2],
    numbers = [usable - 132, 132];
  const pair = (...cells: Cell[]) => p.row({ cells }, half);
  const co = c.coBuyer;
  p.section("Retail Installment Sale Contract");
  p.paragraph(
    "Consumer Credit Document and Purchase-Money Security Agreement",
    true,
    12.5,
    8,
  );
  pair(
    labelValue(
      "Seller and creditor",
      "Drive Max Used Cars LLC\n6210 Old US Hwy 70 W\nNew Bern, NC 28562 • 252-541-0040",
    ),
    labelValue(
      "Purchase and contract date",
      date(c.purchaseDate) +
        "\nDeal " +
        c.dealNumber +
        " • Stock " +
        c.vehicle.stockNumber,
    ),
  );
  pair(
    labelValue(
      "Buyer and residence address",
      c.buyer.name + "\n" + c.buyer.address,
    ),
    labelValue(
      "Co-buyer and residence address, if any",
      co ? co.name + "\n" + co.address : "None",
    ),
  );
  pair(
    labelValue(
      "Buyer mailing address, if different",
      c.buyer.mailingAddress || "Same as residence",
    ),
    labelValue(
      "Co-buyer mailing address, if different",
      co ? co.mailingAddress || "Same as residence" : "Not applicable",
    ),
  );
  const vehicleIdentity = labelValue(
    "Used vehicle sold",
    c.vehicle.description + "\nBody style: " + c.vehicle.bodyStyle,
  );
  const vehicleDetails = labelValue(
    "Vehicle identification",
    "VIN: " +
      c.vehicle.vin +
      "\nOdometer: " +
      c.vehicle.mileage.toLocaleString("en-US") +
      " miles",
  );
  p.reserve(
    Math.min(
      p.rowHeight({ cells: [vehicleIdentity, vehicleDetails] }, half),
      630,
    ),
  );
  const vehiclePage = p.number();
  pair(vehicleIdentity, vehicleDetails);
  p.gap(7);
  p.paragraph(
    "You are buying the vehicle for personal, family or household use on credit. “You” means each buyer who signs. “We” and “us” mean Drive Max Used Cars LLC.",
    false,
    11.3,
  );
  const metrics: Row[] = [
    [
      "ANNUAL PERCENTAGE RATE",
      "Your cost of credit as a yearly rate.",
      percent(c.apr, 3),
    ],
    [
      "FINANCE CHARGE",
      "The dollar amount your credit will cost.",
      money(c.financeCharge),
    ],
    [
      "Amount Financed",
      "The amount of credit provided to you or on your behalf.",
      money(c.amountFinanced),
    ],
    [
      "Total of Payments",
      "The amount you will have paid after all scheduled payments.",
      money(c.totalPayments),
    ],
    [
      "Total Sale Price",
      "The total cost of your purchase on credit, including your down payment of " +
        money(c.disclosedDown) +
        ".",
      money(c.totalSalePrice),
    ],
  ].map(([label, description, amount], i) => ({
    cells: [
      [
        { text: label, bold: i < 2, size: i < 2 ? 14 : 11.5 },
        { text: description, size: 10.5 },
      ],
      textCell(amount, i < 2, i < 2 ? 14 : 12),
    ],
    shaded: i < 2,
    alignLast: true,
  }));
  const paymentSchedule =
    c.regularCount === 0
      ? "One payment of " +
        money(c.finalPayment) +
        " due " +
        date(c.finalDueDate) +
        "."
      : c.regularCount +
        (c.regularCount === 1 ? " monthly payment" : " monthly payments") +
        " of " +
        money(c.regularPayment) +
        " beginning " +
        date(c.firstDueDate) +
        ", then one final payment of " +
        money(c.finalPayment) +
        " due " +
        date(c.finalDueDate) +
        ".";
  const details = [
    "Payment schedule: " + paymentSchedule,
    "Late charge: $18 once for an installment unpaid after 10 full calendar days following its due date. Prepayment: You may pay early without penalty.",
    "Security: We take a security interest in the vehicle described above. See this contract for details about nonpayment, default, acceleration, and prepayment rebates and penalties.",
  ].map((text): Row => ({ cells: [textCell(text, false, 10.7)] }));
  p.reserve(
    27 +
      metrics.reduce((sum, item) => sum + p.rowHeight(item, numbers), 0) +
      details.reduce((sum, item) => sum + p.rowHeight(item, [usable]), 0),
  );
  const schedulePage = p.number();
  p.heading("Federal Truth in Lending disclosures");
  for (const r of metrics) p.row(r, numbers);
  for (const r of details) p.row(r, [usable]);

  p.section("Itemization of Amount Financed");
  p.paragraph(
    "Amounts below show how we calculated the credit provided on your behalf. The plus and minus signs show how each amount affects your balance.",
  );
  const chargesHeader = {
    cells: [
      textCell("Vehicle, charges, payments and credits", true),
      textCell("Amount", true),
    ],
    shaded: true,
    alignLast: true,
  };
  p.row(chargesHeader, numbers);
  c.charges.forEach((charge, i) => {
    const sign =
      charge.amount < 0 ? "- " : i === 0 || charge.amount === 0 ? "" : "+ ";
    p.row(
      {
        cells: [
          textCell(charge.label),
          textCell(sign + money(Math.abs(charge.amount))),
        ],
        alignLast: true,
      },
      numbers,
      chargesHeader,
    );
  });
  p.row(
    {
      cells: [
        textCell("Amount Financed", true),
        textCell(money(c.amountFinanced), true),
      ],
      shaded: true,
      alignLast: true,
    },
    numbers,
    chargesHeader,
  );
  p.gap(6);
  p.paragraph(
    c.trade
      ? "Trade-in: " +
          c.trade.description +
          " • Body style: " +
          c.trade.bodyStyle +
          "\nVIN: " +
          c.trade.vin +
          ". If the payoff exceeds the allowance, the difference increases your balance."
      : "Trade-in: None.",
    false,
    11.1,
  );
  p.heading("Optional products you selected");
  const productsCols = [191, 212, usable - 403];
  const productsHeader = {
    cells: [
      textCell("Product and plan", true),
      textCell("Provider / payee and coverage", true),
      textCell("Price financed", true),
    ],
    shaded: true,
    alignLast: true,
  };
  p.row(productsHeader, productsCols);
  if (!c.products.length)
    p.row(
      {
        cells: [
          textCell("None selected"),
          textCell("Not applicable"),
          textCell(money(0)),
        ],
        alignLast: true,
      },
      productsCols,
      productsHeader,
    );
  for (const product of c.products)
    p.row(
      {
        cells: [
          textCell(product.name),
          textCell(
            [product.provider, product.coverage].filter(Boolean).join("\n"),
          ),
          textCell(money(product.price)),
        ],
        alignLast: true,
      },
      productsCols,
      productsHeader,
    );
  p.row(
    {
      cells: [
        textCell("Total included above", true),
        textCell(""),
        textCell(money(c.productTotal), true),
      ],
      shaded: true,
      alignLast: true,
    },
    productsCols,
    productsHeader,
  );
  p.gap(6);
  p.paragraph(
    "Optional products are your choice. Buying or declining one does not affect approval or the credit terms we offer. A separate product agreement sets out coverage, exclusions and cancellation or refund rights. We may retain part of a charge collected for a third-party product.",
    false,
    11.1,
  );
  const ins = c.insurance;
  p.heading("Vehicle insurance at delivery");
  pair(
    labelValue(
      "Insurer and policy number",
      ins.company + " • Policy " + ins.policyNumber,
    ),
    labelValue(
      "Policy term and liability limits",
      date(ins.startDate) +
        " to " +
        date(ins.endDate) +
        " • " +
        ins.liabilityLimits,
    ),
  );
  pair(
    labelValue("Comprehensive deductible", money(ins.comprehensiveDeductible)),
    labelValue("Collision deductible", money(ins.collisionDeductible)),
  );

  p.section("Payments, title and insurance");
  p.heading("How your payments work");
  p.paragraph(
    "You promise to pay the unpaid principal and earned interest to Drive Max Used Cars LLC according to the schedule on page " +
      schedulePage +
      ". Each buyer is responsible for the entire obligation, and we may collect the debt only once. Send or deliver payments to our address on page 1 or use another method we confirm to you in writing.",
  );
  p.paragraph(
    "The contract interest rate is " +
      percent(c.contractRate, 8) +
      " per year. Beginning on the purchase date, simple interest accrues each day on the unpaid principal at the annual rate divided by 365, for the actual number of days between the purchase date and first payment or between later payments. We credit each payment as of the date we receive it, applying it first to earned, unpaid interest and then to principal. We collect any lawful late fee separately. We do not charge interest on late fees or on unpaid interest.",
  );
  p.paragraph(
    "Your first payment is due on " +
      date(c.firstDueDate) +
      ", " +
      c.firstDueDays +
      " calendar days after purchase. The agreed first due date must fall 30 to 45 calendar days after purchase. Later payments fall on the same numbered day of each month. If a month lacks that day, payment is due on its last day. The disclosed totals assume payments on the scheduled dates. Paying early or late can change the interest actually owed and the final payment.",
  );
  p.paragraph(
    "You may prepay any amount at any time without a penalty. Keep making scheduled payments until paid in full unless we agree to a change. Ask us for a payoff through a specific date. We exclude unearned interest and give you any greater credit or rebate required by law, including applicable credits upon judgment or repossession. We give a written receipt for each cash payment and, on request, a free itemized account statement once per 12 months and on early payoff.",
  );
  p.heading("Our lien on this vehicle");
  p.paragraph(
    "You grant us a purchase-money security interest in the vehicle on page " +
      vehiclePage +
      " to secure this contract, including identifiable proceeds of the vehicle as allowed by law. You agree to sign the title and lien documents needed to record our interest. We will promptly release the lien when all amounts lawfully owed under this contract are paid.",
  );
  p.heading("Insurance you must keep");
  p.paragraph(
    "From delivery until payoff, keep continuous liability coverage meeting North Carolina law, and comprehensive and collision coverage protecting the vehicle up to its actual cash value. Each comprehensive and collision deductible must be $1,000 or less. Name Drive Max Used Cars LLC as loss payee to the extent of our interest on both coverages. You may choose any insurer qualified to provide the coverage in North Carolina.",
  );
  p.paragraph(
    "Provide proof before delivery and at each renewal or policy change. Tell us promptly of any cancellation, lapse, theft or substantial damage. Your own policy supplies coverage. No vehicle insurance premium is charged by us in this contract. Insurance proceeds will be credited to the debt or used for repairs as applicable. We return any surplus. You owe any remaining lawful balance after all insurance and product credits.",
  );
  p.section("Vehicle use, default and repossession");
  p.heading("Your promises while money is owed");
  p.paragraph(
    "Garaging. Regularly keep the vehicle at " +
      c.garagingAddress +
      ". Tell us in writing before changing its principal garaging address or, if advance notice is impracticable, within five calendar days of the change. Ordinary trips, temporary travel and reasonable stays for repair are permitted. You may not conceal the vehicle to defeat our lien.",
  );
  p.paragraph(
    "Ownership and drivers. Only a licensed and insured registered owner who is a buyer on this contract may drive it for personal use. A buyer listed on a valid temporary registration qualifies while permanent registration is pending. Do not lend, rent or give possession to another driver. Limited operation for professional repair, towing, inspection or an immediate emergency is permitted. You are the actual purchaser. You have disclosed all intended owners and are not buying for an undisclosed owner or primary driver.",
  );
  p.paragraph(
    "Registration, care and transfer. Keep the vehicle registered, properly plated, inspected as required, and in street-legal operating condition. Follow the manufacturer’s maintenance schedule for the vehicle’s age, mileage and use. Do not knowingly drive it in an unsafe condition. Without our written consent, do not sell, transfer, lease, pledge or grant another security interest in the vehicle while our lien remains.",
  );
  p.heading("When you are in default");
  p.paragraph(
    "A payment default occurs if any part of an installment remains unpaid after ten full calendar days following its due date. For example, for a payment due on the 1st, you have through the 11th. Default begins on the 12th if the installment is still unpaid. We may charge $18 once for that default. We will not charge another late fee caused solely by an earlier default or fee. We waive a fee unless we collect it or send you written notice of it within 45 days following the default. The grace period does not stop ordinary daily interest.",
  );
  p.paragraph(
    "You also default if you fail to keep the specified coverage or loss-payee designation, allow either deductible to exceed $1,000, fail to provide the required proof of coverage, materially breach one of the garaging, driver, ownership, registration, maintenance or transfer promises above, refuse to sign documents needed to record our agreed lien, or knowingly give us materially false information about ownership, the trade-in, insurance or the credit application to obtain this sale.",
  );
  p.heading("What Drive Max may do");
  p.paragraph(
    "Following a continuing default, we may demand the full unpaid balance, less unearned amounts and required credits, and repossess the vehicle. We will honor any agreed extension, required notice, opportunity to cure, bankruptcy stay and applicable federal or state military-service protections. We will obtain a court order whenever the law requires one. We may recover the vehicle through court process or take possession without court process only when lawful and without a breach of the peace. You may arrange to collect personal belongings found in the vehicle.",
  );
  p.section("Your rights and signatures");
  p.paragraph(
    "Before selling the vehicle, we will send the notices required by law. You may redeem by paying the secured obligations and reasonable expenses required by law before we dispose of the vehicle, enter a binding agreement for its disposition, or accept it in satisfaction of the debt. Any sale must be commercially reasonable.",
  );
  p.paragraph(
    "We apply proceeds to reasonable, lawful recovery and sale expenses and to the debt, pay other claims as the law requires, and pay you any surplus due to you. You may owe a lawful deficiency after all required credits and rebates. We will provide the required explanation of the surplus or deficiency. Voluntary surrender alone does not settle the account.",
  );
  p.heading("Buyer protections");
  p.paragraph(
    "The information you see on the window form for this vehicle is part of this contract. Information on the window form overrides any contrary provisions in the contract of sale.",
    true,
  );
  p.paragraph(
    "La información que aparece en el formulario de la ventanilla de este vehículo forma parte de este contrato. La información de ese formulario prevalece sobre cualquier disposición contraria del contrato de venta.",
    true,
  );
  p.paragraph(
    "This contract preserves any warranty or remedy you have under the final Buyers Guide, the seller’s written promises or applicable law. North Carolina law and applicable federal law govern. If a provision cannot be enforced, the remainder applies to the extent allowed by law.",
  );
  p.reserve(96);
  p.paragraph("NOTICE", true);
  p.paragraph(
    "ANY HOLDER OF THIS CONSUMER CREDIT CONTRACT IS SUBJECT TO ALL CLAIMS AND DEFENSES WHICH THE DEBTOR COULD ASSERT AGAINST THE SELLER OF GOODS OR SERVICES OBTAINED PURSUANT HERETO OR WITH THE PROCEEDS HEREOF. RECOVERY HEREUNDER BY THE DEBTOR SHALL NOT EXCEED AMOUNTS PAID BY THE DEBTOR HEREUNDER.",
    true,
  );
  p.heading("Agreement and copies");
  p.paragraph(
    "Read the completed contract before you sign. Do not sign a contract with blank terms. Each buyer agrees to the completed terms. We will give each buyer the completed disclosures to keep before signing, and a copy of the signed contract and the final Buyers Guide at delivery. Optional products require the applicable separate elections and agreements.",
  );
  p.signatures(
    c.buyer.name,
    c.coBuyer?.name,
    c.sellerRepresentative,
    c.representativeTitle,
  );
  p.footers(c.dealNumber);
  return pdf.save();
}
