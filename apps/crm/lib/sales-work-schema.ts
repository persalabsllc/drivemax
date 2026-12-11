import { z } from "zod";

export const salesStages = {
  new: "New lead",
  contacted: "Contacted",
  appointment: "Appointment set",
  shown: "Shown / test driven",
  numbers: "Working numbers",
  delivery: "Awaiting delivery",
} as const;
export const prepStages = {
  intake: "Intake",
  inspection: "Inspection",
  repair: "Repairs",
  detail: "Detail / photos",
  ready: "Ready to sell",
  published: "Published",
} as const;
export const fundingStages = {
  cash: "Cash deal",
  not_started: "Not submitted",
  submitted: "Submitted",
  approved: "Approved",
  stipulations: "Stipulations needed",
  contracted: "Contracted",
  funded: "Funded",
} as const;
export const progressSchema = z.object({
  stage: z.enum(
    Object.keys(salesStages) as [
      keyof typeof salesStages,
      ...(keyof typeof salesStages)[],
    ],
  ),
  funding: z.enum(
    Object.keys(fundingStages) as [
      keyof typeof fundingStages,
      ...(keyof typeof fundingStages)[],
    ],
  ),
  lender: z.string().trim().max(150),
  stipulations: z.string().trim().max(3000),
  funding_owner_id: z.uuid().nullable().optional(),
  funding_items: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(1).max(180),
        due: z.union([z.iso.date(), z.literal("")]),
        done: z.boolean(),
        document_id: z.uuid().nullable(),
        owner_id: z.uuid().nullable().optional(),
      }),
    )
    .max(30)
    .optional(),
  funded_on: z.union([z.iso.date(), z.literal("")]),
  credit_url: z.union([
    z.literal(""),
    z
      .url()
      .refine(
        (v) => v.startsWith("https://"),
        "Use an HTTPS credit application link.",
      ),
  ]),
  delivery: z.record(z.string().max(100), z.boolean()),
  notes: z.string().trim().max(3000),
});
export type DealProgress = z.infer<typeof progressSchema> & {
  id: string;
  org_id: string;
  revision: number;
  updated_at: string;
};
export const emptyProgress: z.infer<typeof progressSchema> = {
  stage: "new",
  funding: "not_started",
  lender: "",
  stipulations: "",
  funded_on: "",
  credit_url: "",
  delivery: {},
  notes: "",
};
export const preferencesSchema = z.object({
  active: z.boolean(),
  max_price: z.number().min(0).max(1000000).nullable(),
  max_miles: z.number().int().min(0).max(3000000).nullable(),
  min_year: z.number().int().min(1900).max(2100).nullable(),
  make: z.string().trim().max(100),
  model: z.string().trim().max(100),
  body: z.string().trim().max(100),
  transmission: z.string().trim().max(100),
  features: z.string().trim().max(2000),
  notes: z.string().trim().max(2000),
});
export type BuyerPreference = z.infer<typeof preferencesSchema> & {
  id: string;
  org_id: string;
  revision: number;
};
export const emptyPreferences: z.infer<typeof preferencesSchema> = {
  active: true,
  max_price: null,
  max_miles: null,
  min_year: null,
  make: "",
  model: "",
  body: "",
  transmission: "",
  features: "",
  notes: "",
};
export const prepSchema = z.object({
  stage: z.enum(
    Object.keys(prepStages) as [
      keyof typeof prepStages,
      ...(keyof typeof prepStages)[],
    ],
  ),
  assigned_to: z.uuid().nullable(),
  due_on: z.union([z.iso.date(), z.literal("")]),
  title_received: z.boolean(),
  title_received_on: z.iso.date().nullable().optional(),
  blocker: z.string().trim().max(2000),
  body: z.string().trim().max(100),
  transmission: z.string().trim().max(100),
  features: z.string().trim().max(2000),
  items: z
    .array(
      z.object({
        id: z.uuid(),
        description: z.string().trim().min(1).max(200),
        vendor: z.string().trim().max(150),
        amount: z.number().min(0).max(1000000),
        due_on: z.union([z.iso.date(), z.literal("")]),
        done: z.boolean(),
      }),
    )
    .max(50),
});
export type InventoryPrep = z.infer<typeof prepSchema> & {
  id: string;
  org_id: string;
  revision: number;
  updated_at: string;
};
export const emptyPrep: z.infer<typeof prepSchema> = {
  stage: "intake",
  assigned_to: null,
  due_on: "",
  title_received: false,
  blocker: "",
  body: "",
  transmission: "",
  features: "",
  items: [],
};
export type SalesEvent = {
  id: string;
  org_id: string;
  opportunity_id: string;
  customer_id: string;
  event: string;
  created_at: string;
};
export type DealFile = {
  id: string;
  org_id: string;
  customer_id: string | null;
  opportunity_id: string | null;
  inventory_id?: string | null;
  customer_name?: string;
  stock_number?: string;
  vin?: string;
  vehicle_label?: string;
  document_date?: string;
  notes?: string;
  retain_until?: string;
  sha256?: string | null;
  name: string;
  kind: string;
  size: number;
  created_at: string;
  created_by: string;
};
export const salesWorkCommands = [
  z.object({
    type: z.literal("save_deal_progress"),
    id: z.uuid(),
    revision: z.number().int().min(0),
    progress: progressSchema,
  }),
  z.object({
    type: z.literal("save_buyer_preferences"),
    id: z.uuid(),
    revision: z.number().int().min(0),
    preferences: preferencesSchema,
  }),
  z.object({
    type: z.literal("save_stock_title_receipt"),
    id: z.uuid(),
    revision: z.number().int().nonnegative(),
    received_on: z.iso.date().nullable(),
  }),
  z.object({
    type: z.literal("save_inventory_prep"),
    id: z.uuid(),
    revision: z.number().int().min(0),
    prep: prepSchema,
    sync_recon: z.boolean(),
  }),
] as const;
