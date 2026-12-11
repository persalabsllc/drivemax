import { z } from "zod";

export function normalizeStaffPhone(value: string) {
  value = value.trim();
  if (!/^\+?[\d\s().-]+$/.test(value)) return value;
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+")) return "+" + digits;
  if (digits.length === 10) return "+1" + digits;
  if (digits.length === 11 && digits.startsWith("1")) return "+" + digits;
  return value.trim();
}

const staffNameFields = {
  first_name: z
    .string()
    .trim()
    .min(1, "First name is required.")
    .max(60)
    .transform((v) => v.replace(/\s+/g, " ")),
  last_name: z
    .string()
    .trim()
    .min(1, "Last name is required.")
    .max(60)
    .transform((v) => v.replace(/\s+/g, " ")),
};
export const profileNameSchema = z
  .object(staffNameFields)
  .refine(
    (v) => `${v.first_name} ${v.last_name}`.length <= 120,
    "Full name must be 120 characters or fewer.",
  );

const planValue = z.number().nonnegative().multipleOf(0.01);
export const commissionPlanRuleSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("percent"), value: planValue.max(100) }),
  z.strictObject({ mode: z.literal("flat"), value: planValue.max(1_000_000) }),
]);
export const commissionPlanSchema = z.strictObject({
  sales: commissionPlanRuleSchema.nullable(),
  fi: commissionPlanRuleSchema.nullable(),
});
export const commissionPlanRevisionSchema = z.number().int().nonnegative().max(2_147_483_647);
export type CommissionPlanRule = z.infer<typeof commissionPlanRuleSchema>;
export type CommissionPlan = z.infer<typeof commissionPlanSchema>;
export const inheritedCommissionPlan: CommissionPlan = { sales: null, fi: null };
export function sameCommissionPlan(a: CommissionPlan, b: CommissionPlan) {
  return (["sales", "fi"] as const).every((category) => {
    const first = a[category];
    const second = b[category];
    return first?.mode === second?.mode && first?.value === second?.value;
  });
}
export const commissionPlanConflict =
  "Commission plan changed in another session. Reload before saving.";
export const commissionPlanErrors = [
  "Invalid staff commission plan",
  "You cannot change this staff commission plan",
  "Paid commission recipient and category must be retained",
  commissionPlanConflict,
];

export const staffSchema = z
  .object({
    ...staffNameFields,
    email: z.string().trim().toLowerCase().pipe(z.email().max(250)),
    phone: z
      .string()
      .trim()
      .max(30)
      .transform(normalizeStaffPhone)
      .refine(
        (v) => /^\+[1-9]\d{7,14}$/.test(v),
        "Enter a valid phone number, including country code outside the US.",
      ),
    address1: z.string().trim().min(1, "Street address is required.").max(250),
    address2: z.string().trim().max(250).default(""),
    city: z.string().trim().min(1, "City is required.").max(100),
    state: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, "Use a two-letter state code."),
    zip: z
      .string()
      .trim()
      .regex(/^\d{5}(-\d{4})?$/, "Enter a five-digit ZIP code or ZIP+4."),
    role: z.enum(["sales", "finance", "manager"]),
    commission_plan: commissionPlanSchema.optional(),
    commission_plan_revision: commissionPlanRevisionSchema.optional(),
  })
  .transform((v) => ({ ...v, name: `${v.first_name} ${v.last_name}` }))
  .refine(
    (v) => v.name.length <= 120,
    "Full name must be 120 characters or fewer.",
  );

export type StaffDetails = z.infer<typeof staffSchema>;
export const staffPasswordSchema = z
  .string()
  .min(12, "Use at least 12 characters for the password.")
  .max(128);
export const teamAccountSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    staff: staffSchema.refine(
      (staff) => !staff.commission_plan || (staff.commission_plan_revision ?? 0) === 0,
      commissionPlanConflict,
    ),
    password: staffPasswordSchema,
  }),
  z.object({
    action: z.literal("set_password"),
    staff_id: z.uuid(),
    password: staffPasswordSchema,
  }),
]);

export function mayManageStaff(
  actor: { role: string; user_id: string },
  target: { role: string; user_id: string | null },
) {
  return (
    ["owner", "manager"].includes(actor.role) &&
    target.role !== "owner" &&
    target.user_id !== actor.user_id &&
    (actor.role === "owner" || target.role === "sales")
  );
}

export function mayManageCommissionPlan(
  actor: { role: string; user_id: string },
  target: { role: string; user_id: string | null },
) {
  return actor.role === "owner" || mayManageStaff(actor, target);
}
