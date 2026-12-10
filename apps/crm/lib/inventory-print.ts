import { z } from "zod";
import { vinSchema, type InventoryVehicle } from "./vehicles";
import { defaultInventoryTitle, inventoryTitleSchema } from "./inventory-title";
import {
  emptyStickerSpecs,
  stickerSpecsSchema,
} from "./vehicle-specifications";

// Public vehicle fields only. Never pass acquisition costs, recon, or deal data
// to a customer-facing document.
export const printVehicleSchema = z.object({
  vin: vinSchema,
  year: z.number().int().min(1900).max(2100),
  make: z.string().trim().min(1).max(250),
  model: z.string().trim().min(1).max(250),
  trim: z.string().trim().max(250),
  stock_number: z.string().trim().min(1).max(250),
  mileage: z.number().int().min(0).max(3000000),
  color: z.string().trim().max(250),
});
export type PrintVehicle = z.infer<typeof printVehicleSchema>;
const text = (label: string, max: number) =>
  z.string().trim().max(max, `${label} is too long for the printed document.`);
const numericText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d{1,2})?$/, `Enter a valid ${label}.`)
    .transform(Number)
    .pipe(
      z.number().finite().min(0).max(max, `${label} must be ${max} or less.`),
    );

export const printMaterialsSchema = z
  .object({
    sticker: z.boolean(),
    buyersGuide: z.boolean(),
    titleApplication: z.boolean().default(false),
    // Only validate title-specific edits when that document is selected.
    titleDetails: z
      .custom<ReturnType<typeof defaultInventoryTitle>>()
      .default(defaultInventoryTitle),
    price: numericText("vehicle price", 1000000),
    administrationFee: numericText("administration fee", 10000),
    highlights: text("Vehicle highlights", 500),
    specifications: stickerSpecsSchema.default(emptyStickerSpecs),
    guideLanguage: z.enum(["en", "es"]).default("en"),
    systemsEs: text("Sistemas cubiertos", 600).default(""),
    durationEs: text("Duración", 200).default(""),
    warranty: z.enum(["dealer", "as_is", "implied"]),
    warrantyType: z.enum(["limited", "full"]),
    labor: numericText("labor percentage", 100),
    parts: numericText("parts percentage", 100),
    systems: text("Covered systems", 600),
    duration: text("Warranty duration", 200),
    serviceContract: z.boolean(),
    manufacturerWarranty: z.boolean(),
    manufacturerUsedWarranty: z.boolean(),
    otherUsedWarranty: z.boolean(),
    dealerName: text("Dealer name", 100).min(1, "Enter the dealer name."),
    address: text("Dealer address", 150).min(1, "Enter the dealer address."),
    phone: text("Dealer phone", 40).min(1, "Enter the dealer phone number."),
    email: text("Dealer email", 100).email("Enter a valid dealer email."),
    website: text("Dealer website", 100).min(1, "Enter the dealer website."),
    complaintsContact: text("Complaints contact", 120).min(
      1,
      "Enter the complaints contact name or position.",
    ),
  })
  .superRefine((value, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (!value.sticker && !value.buyersGuide && !value.titleApplication)
      issue("sticker", "Select at least one document to print.");
    if (value.titleApplication) {
      const title = inventoryTitleSchema.safeParse(value.titleDetails);
      if (!title.success)
        for (const error of title.error.issues)
          ctx.addIssue({ ...error, path: ["titleDetails", ...error.path] });
    }
    if (value.sticker && value.price <= 0)
      issue(
        "price",
        "Enter a vehicle price greater than zero for the window sticker.",
      );
    if (value.buyersGuide && value.warranty === "dealer") {
      if (
        value.guideLanguage === "es" &&
        (!value.systemsEs || !value.durationEs)
      )
        issue("systemsEs", "Enter the reviewed Spanish coverage and duration.");
      if (!value.systems)
        issue("systems", "Enter the systems covered by the dealer warranty.");
      if (!value.duration)
        issue("duration", "Enter the dealer warranty duration.");
    }
  });

export type PrintMaterialsDraft = z.input<typeof printMaterialsSchema>;
export type PrintMaterials = z.output<typeof printMaterialsSchema>;
export function defaultPrintMaterials(
  vehicle: Pick<InventoryVehicle, "price"> &
    Partial<Pick<InventoryVehicle, "mileage" | "acquired_on">>,
): PrintMaterialsDraft {
  return {
    sticker: true,
    buyersGuide: true,
    titleApplication: false,
    titleDetails: defaultInventoryTitle(vehicle),
    price: String(vehicle.price),
    // Same itemization as the website's lib/vehicle-pricing.ts.
    administrationFee: "399",
    highlights: "",
    specifications: emptyStickerSpecs(),
    guideLanguage: "en",
    systemsEs:
      "Motor y transmisión: solo componentes móviles internos lubricados. Solo fallas mecánicas. Sin deducible. Otros componentes excluidos; consulte la garantía escrita.",
    durationEs:
      "14 días o 500 millas después de la entrega, lo que ocurra primero.",
    warranty: "dealer",
    warrantyType: "limited",
    labor: "100",
    parts: "100",
    // Drive_Max_Limited_Powertrain_Warranty.pdf, DM-W01 Rev 10/2026.
    systems:
      "Engine: internally lubricated, moving components only.\nTransmission: internally lubricated, moving components only.\nMechanical failure only. No deductible. Other components excluded; see written warranty.",
    duration: "14 days or 500 miles after delivery, whichever occurs first.",
    serviceContract: true,
    manufacturerWarranty: false,
    manufacturerUsedWarranty: false,
    otherUsedWarranty: false,
    dealerName: "Drive Max Used Cars LLC",
    address: "6210 Old US Hwy 70 W, New Bern, NC 28562",
    phone: "(252) 541-0040",
    email: "sales@drivemaxusedcars.com",
    website: "DriveMaxUsedCars.com",
    complaintsContact: "General Manager",
  };
}

export const stickerTotal = (price: number, fee: number) =>
  (Math.round(price * 100) + Math.round(fee * 100)) / 100;

export function printMaterialsFilename(
  vehicle: PrintVehicle,
  options: Pick<PrintMaterials, "sticker" | "buyersGuide"> &
    Partial<Pick<PrintMaterials, "titleApplication">>,
) {
  const stock =
    vehicle.stock_number.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 40) ||
    vehicle.vin;
  const kind =
    [options.sticker, options.buyersGuide, options.titleApplication].filter(
      Boolean,
    ).length > 1
      ? "print-materials"
      : options.sticker
        ? "window-sticker"
        : options.buyersGuide
          ? "buyers-guide"
          : "title-only-application";
  return `drive-max-${stock}-${kind}.pdf`;
}

export function printMaterialsInstructions(
  options: Pick<PrintMaterials, "sticker" | "buyersGuide" | "titleApplication">,
) {
  const pages =
    (options.sticker ? (options.buyersGuide ? 2 : 1) : 0) +
    (options.buyersGuide ? 2 : 0) +
    (options.titleApplication ? 1 : 0);
  if (!pages) return "Select at least one document to print.";
  if (options.buyersGuide)
    return `${pages}-page packet: ${options.sticker ? "window sticker, blank sticker back, " : ""}Buyers Guide front and back${options.titleApplication ? ", title-only application on a separate sheet" : ""}. Print two-sided and flip on the long edge.`;
  return `${pages}-page ${options.sticker && options.titleApplication ? "packet: window sticker and title-only application" : options.titleApplication ? "title-only application" : "portrait window sticker"}. Print one-sided.`;
}
