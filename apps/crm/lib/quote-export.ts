import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type RGB,
} from "pdf-lib";
import type { Customer, Quote } from "./model";
import { customerQuotePresentation, quoteMoney } from "./customer-quote";
export { customerQuoteLines } from "./customer-quote";

type PdfAssets = {
  logo: Uint8Array;
  fonts: { regular: Uint8Array; bold: Uint8Array };
};

export async function buildCustomerQuotePdf(
  q: Quote,
  c: Customer,
  assets?: PdfAssets,
) {
  const p = customerQuotePresentation(q, c),
    pdf = await PDFDocument.create();
  pdf.setTitle("Drive Max vehicle price quote");
  pdf.setAuthor("Drive Max Used Cars");
  if (assets) pdf.registerFontkit((await import("@pdf-lib/fontkit")).default);
  const [regular, bold, logo] = await Promise.all([
    pdf.embedFont(assets?.fonts.regular ?? StandardFonts.Helvetica, {
      subset: true,
    }),
    pdf.embedFont(assets?.fonts.bold ?? StandardFonts.HelveticaBold, {
      subset: true,
    }),
    assets ? pdf.embedPng(assets.logo) : undefined,
  ]);
  const ink = rgb(0.08, 0.15, 0.21),
    muted = rgb(0.28, 0.36, 0.42),
    blue = rgb(0.13, 0.28, 0.39),
    light = rgb(0.79, 0.84, 0.87),
    fill = rgb(0.94, 0.96, 0.98);
  let page = pdf.addPage([612, 792]),
    y = 750;
  const left = 34,
    right = 578;
  const clean = (s: string) =>
    assets
      ? s.replace(/[\r\n\t]/g, " ")
      : s
          .replace(/[−–—]/g, "-")
          .replace(/[’‘]/g, "'")
          .replace(/[“”]/g, '"')
          .replace(/[^\x20-\x7e\xa0-\xff]/g, " ");
  function draw(
    s: string,
    x: number,
    at: number,
    size = 10,
    font: PDFFont = regular,
    color: RGB = ink,
  ) {
    page.drawText(clean(s), { x, y: at, size, font, color });
  }
  function aligned(
    s: string,
    end: number,
    at: number,
    size = 10,
    font: PDFFont = regular,
    color: RGB = ink,
  ) {
    draw(
      s,
      end - font.widthOfTextAtSize(clean(s), size),
      at,
      size,
      font,
      color,
    );
  }
  function line(
    x: number,
    x2: number,
    at: number,
    col = light,
    thickness = 0.55,
  ) {
    page.drawLine({
      start: { x, y: at },
      end: { x: x2, y: at },
      color: col,
      thickness,
    });
  }
  function wrap(
    value: string,
    width: number,
    size = 10,
    font: PDFFont = regular,
  ): string[] {
    const result: string[] = [];
    let current = "";
    for (const word of clean(value).split(/\s+/)) {
      if (!word) continue;
      const next = current ? current + " " + word : word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        current = next;
        continue;
      }
      if (current) result.push(current);
      current = "";
      for (const char of word) {
        if (current && font.widthOfTextAtSize(current + char, size) > width) {
          result.push(current);
          current = "";
        }
        current += char;
      }
    }
    if (current) result.push(current);
    return result;
  }
  function heading(continued = false) {
    if (logo) {
      const scale = Math.min(96 / logo.width, 39 / logo.height);
      page.drawImage(logo, {
        x: left,
        y: y - 21,
        width: logo.width * scale,
        height: logo.height * scale,
      });
    } else {
      draw("DRIVE MAX", left, y, 17, bold, blue);
      draw("USED CARS", left, y - 13, 8, bold, muted);
    }
    aligned(
      continued ? "Vehicle price quote · continued" : "Vehicle price quote",
      right,
      y,
      18,
      bold,
    );
    aligned(
      p.prepared + "  |  Quote " + q.id.slice(0, 8).toUpperCase(),
      right,
      y - 15,
      8,
      regular,
      muted,
    );
    y -= 28;
    line(left, right, y, blue, 1.8);
    y -= 18;
  }
  function space(height: number) {
    if (y - height < 36) {
      page = pdf.addPage([612, 792]);
      y = 750;
      heading(true);
    }
  }
  heading();
  function identity(
    x: number,
    width: number,
    label: string,
    main: string,
    detail: string,
  ) {
    let at = y;
    draw(label, x, at, 8, bold, muted);
    at -= 15;
    for (const l of wrap(main, width, 12, bold)) {
      draw(l, x, at, 12, bold);
      at -= 14;
    }
    for (const l of wrap(detail, width, 8)) {
      draw(l, x, at, 8, regular, muted);
      at -= 10;
    }
    return at;
  }
  y =
    Math.min(
      identity(left, 235, "PREPARED FOR", p.customer, p.contact),
      identity(
        298,
        280,
        "VEHICLE",
        p.vehicle,
        [p.stock && "Stock " + p.stock, p.vin && "VIN " + p.vin]
          .filter(Boolean)
          .join(" · "),
      ),
    ) - 9;
  page.drawRectangle({
    x: left,
    y: y - 49,
    width: right - left,
    height: 49,
    color: fill,
    borderColor: light,
    borderWidth: 0.8,
  });
  draw(
    p.finance ? "ESTIMATED MONTHLY PAYMENT" : "REMAINING CASH BALANCE",
    left + 10,
    y - 15,
    8,
    bold,
    muted,
  );
  draw(
    quoteMoney(p.finance ? (p.payment ?? 0) : p.balance) +
      (p.finance ? " / month" : ""),
    left + 10,
    y - 36,
    18,
    bold,
    blue,
  );
  const terms = p.finance
    ? p.months + " months" + (p.apr !== null ? " at " + p.apr + "% APR" : "")
    : "Cash purchase";
  aligned(terms, right - 10, y - 18, 11, bold);
  aligned("Proposed down " + quoteMoney(p.down), right - 10, y - 35, 9);
  y -= 72;
  const bodyTop = y;
  const itemRight = p.finance ? 282 : right;
  draw("Price breakdown", left, y, 13, bold);
  y -= 17;
  function priceRow(label: string, amount: number, weight: PDFFont = regular) {
    draw(label, left, y, 9, weight);
    aligned(quoteMoney(amount), itemRight, y, 9, weight);
    y -= 5;
    line(left, itemRight, y);
    y -= 11;
  }
  p.priceRows.forEach((row) => priceRow(row.label, row.amount));
  priceRow("Total after trade and fees", p.total, bold);
  priceRow("Proposed down payment", -p.down || 0);
  priceRow(
    p.finance ? "Balance to finance" : "Remaining cash balance",
    p.balance,
    bold,
  );
  if (p.credit) priceRow("Estimated excess credit", p.credit, bold);
  if (p.trade) {
    const detail = [
      p.trade.label,
      p.trade.vin && "VIN " + p.trade.vin,
      p.trade.mileage != null &&
        p.trade.mileage.toLocaleString("en-US") + " miles",
    ]
      .filter(Boolean)
      .join(" · ");
    for (const l of wrap("Trade-in: " + detail, itemRight - left, 8)) {
      draw(l, left, y, 8, regular, muted);
      y -= 10;
    }
  }
  if (p.finance) {
    const gridLeft = 306,
      w = right - gridLeft,
      first = 49,
      cw = (w - first) / p.downs.length;
    let at = bodyTop;
    draw("Payment options", gridLeft, at, 13, bold);
    at -= 14;
    draw(
      "Monthly estimates by term and proposed down payment.",
      gridLeft,
      at,
      8,
      regular,
      muted,
    );
    at -= 27;
    draw("Term", gridLeft + 3, at, 8, bold);
    p.downs.forEach((down, col) => {
      const end = gridLeft + first + (col + 1) * cw - 5;
      aligned(quoteMoney(down), end, at, 9, bold);
      aligned("down", end, at - 9, 7, regular, muted);
    });
    at -= 15;
    line(gridLeft, right, at);
    for (const t of p.options) {
      const top = at;
      at -= 14;
      draw(t.months + " mo.", gridLeft + 3, at, 9, bold);
      if (t.apr !== null)
        draw(t.apr + "% APR", gridLeft + 3, at - 10, 7, regular, muted);
      if (t.contractRate !== null)
        draw(
          t.contractRate + "% rate",
          gridLeft + 3,
          at - 10,
          7,
          regular,
          muted,
        );
      t.payments.forEach((o, col) => {
        const x = gridLeft + first + col * cw;
        if (o.selected)
          page.drawRectangle({
            x: x + 1,
            y: top - 29,
            width: cw - 2,
            height: 28,
            color: fill,
            borderWidth: 0.85,
            borderColor: blue,
          });
        aligned(
          !o.available || (o.credit > 0 && !o.selected)
            ? "—"
            : quoteMoney(o.amount),
          x + cw - 5,
          at,
          9,
          o.selected ? bold : regular,
        );
        if (o.selected)
          aligned("Selected", x + cw - 5, at - 9, 7, regular, muted);
      });
      at -= 16;
      line(gridLeft, right, at);
    }
    at -= 13;
    if (
      p.options.some((t) =>
        t.payments.some((o) => o.credit > 0 || !o.available),
      )
    ) {
      for (const l of wrap(
        p.firstDueDate
          ? "— indicates this option is unavailable for the selected financing terms."
          : "— indicates down payment exceeds the total. These options require no financing.",
        w,
        8,
      )) {
        draw(l, gridLeft, at, 8, regular, muted);
        at -= 10;
      }
    }
    draw(
      p.firstDueDate
        ? "First payment due " + p.firstDueDate + "."
        : "First payment estimated " + p.days + " days after contract.",
      gridLeft,
      at,
      8,
      regular,
      muted,
    );
    y = Math.min(y, at - 10);
  }
  if (p.products.length) {
    space(58);
    y -= 9;
    draw("Optional protection products", left, y, 12, bold);
    y -= 17;
    for (const product of p.products) {
      const names = wrap(product.name, right - left - 85, 9, bold),
        terms = wrap(product.terms, right - left - 85, 8);
      space(names.length * 12 + terms.length * 10 + 10);
      aligned(quoteMoney(product.amount), right, y, 9, bold);
      for (const l of names) {
        draw(l, left, y, 9, bold);
        y -= 12;
      }
      for (const l of terms) {
        draw(l, left, y, 8, regular, muted);
        y -= 10;
      }
      line(left, right, y + 4);
      y -= 6;
    }
  }
  if (p.coverageOmitted) {
    space(28);
    draw(
      "Totals include selected optional coverage. Product details are omitted from this summary.",
      left,
      y - 5,
      8,
      regular,
      muted,
    );
    y -= 21;
  }
  space(70);
  y -= 8;
  line(left, right, y);
  y -= 12;
  for (const l of wrap(p.disclosure, right - left, 8)) {
    draw(l, left, y, 8, regular, muted);
    y -= 10;
  }
  y -= 20;
  for (const [x, width, label] of [
    [left, 166, "Buyer signature"],
    [214, 66, "Date"],
    [301, 175, "Dealer representative"],
    [491, 87, "Date"],
  ] as const) {
    line(x, x + width, y, muted);
    draw(label, x, y - 10, 8, regular, muted);
  }
  return pdf.save();
}
export async function downloadCustomerQuote(q: Quote, c: Customer) {
  async function asset(path: string) {
    const r = await fetch(path);
    if (!r.ok) throw Error("Quote branding could not be loaded.");
    return new Uint8Array(await r.arrayBuffer());
  }
  const assets = await Promise.all([
    asset("/print-materials/drive-max-logo.png"),
    asset("/pdf-standard-fonts/LiberationSans-Regular.ttf"),
    asset("/pdf-standard-fonts/LiberationSans-Bold.ttf"),
  ]).then(
    ([logo, regular, bold]) => ({ logo, fonts: { regular, bold } }),
    () => undefined,
  );
  const bytes = await buildCustomerQuotePdf(q, c, assets),
    url = URL.createObjectURL(
      new Blob([bytes as BlobPart], { type: "application/pdf" }),
    );
  const a = document.createElement("a");
  a.href = url;
  a.download = "drive-max-quote-" + q.id.slice(0, 8) + ".pdf";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
