import { z } from "zod";
import {
  defaultPrintMaterials,
  type PrintMaterialsDraft,
} from "./inventory-print";

const dealership = defaultPrintMaterials({ price: 0 });
const percentage = z
  .string()
  .regex(/^(?:100(?:\.0{1,2})?|\d{1,2}(?:\.\d{1,2})?)$/);
export const guideTermsSchema = z
  .object({
    warranty: z.enum(["dealer", "as_is", "implied"]),
    warrantyType: z.enum(["full", "limited"]),
    labor: percentage,
    parts: percentage,
    systems: z.string().trim().max(600),
    duration: z.string().trim().max(200),
    systemsEs: z.string().trim().max(600),
    durationEs: z.string().trim().max(200),
    guideLanguage: z.enum(["en", "es"]),
    serviceContract: z.boolean(),
    manufacturerWarranty: z.boolean(),
    manufacturerUsedWarranty: z.boolean(),
    otherUsedWarranty: z.boolean(),
    dealerName: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .default(dealership.dealerName),
    address: z.string().trim().min(1).max(150).default(dealership.address),
    phone: z.string().trim().min(1).max(40).default(dealership.phone),
    email: z.email().max(100).default(dealership.email),
    website: z.string().trim().min(1).max(100).default(dealership.website),
    complaintsContact: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .default(dealership.complaintsContact),
  })
  .superRefine((v, ctx) => {
    if (
      v.warranty === "dealer" &&
      (!v.systems ||
        !v.duration ||
        (v.guideLanguage === "es" && (!v.systemsEs || !v.durationEs)))
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Enter the covered systems and duration for each selected language.",
      });
  });
export type GuideTerms = z.infer<typeof guideTermsSchema>;
export const defaultGuideTerms = () =>
  guideTermsSchema.parse(defaultPrintMaterials({ price: 0 }));
export function standardWrittenWarranty(v: GuideTerms) {
  const defaults = defaultGuideTerms();
  return (
    v.warranty === "dealer" &&
    v.warrantyType === "limited" &&
    Number(v.parts) === 100 &&
    Number(v.labor) === 100 &&
    v.systems === defaults.systems &&
    v.duration === defaults.duration &&
    (v.guideLanguage !== "es" ||
      (v.systemsEs === defaults.systemsEs &&
        v.durationEs === defaults.durationEs))
  );
}
export const guideRequest = z.object({
  scope: z.enum(["stock", "deal"]),
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
  terms: guideTermsSchema,
  reason: z.string().trim().min(3).max(500),
});
export type GuideRequest = z.infer<typeof guideRequest>;
export type GuideRecord = { terms: GuideTerms | null; revision: number };
const demoRecords = new Map<string, GuideRecord>();
export async function getGuide(
  scope: GuideRequest["scope"],
  id: string,
  demo: boolean,
): Promise<GuideRecord> {
  if (demo) return demoRecords.get(scope + id) ?? { terms: null, revision: 0 };
  const response = await fetch(
    `/api/buyers-guide?scope=${scope}&id=${encodeURIComponent(id)}`,
    { cache: "no-store" },
  );
  const result = await response.json();
  if (!response.ok)
    throw Error(result.error || "Unable to read the saved Buyers Guide.");
  return result;
}
export async function saveGuide(request: GuideRequest, demo: boolean) {
  if (demo) {
    const current = await getGuide(request.scope, request.id, true);
    if (current.revision !== request.revision)
      throw Error("The Guide changed. Reload to review it.");
    demoRecords.set(request.scope + request.id, {
      terms: request.terms,
      revision: request.revision + 1,
    });
    return;
  }
  const response = await fetch("/api/buyers-guide", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  const result = await response.json();
  if (!response.ok)
    throw Error(result.error || "Unable to save the Buyers Guide.");
}
export function guideDraftFromTerms(
  terms: GuideTerms,
  price: number,
): PrintMaterialsDraft {
  return {
    ...defaultPrintMaterials({ price }),
    ...terms,
    sticker: false,
    buyersGuide: true,
    titleApplication: false,
  };
}
