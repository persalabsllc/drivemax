import { z } from "zod";
const cents = z.number().int().nonnegative().max(99_999_999_999);
const base = { id: z.uuid() };
const reference = z.string().trim().min(1).max(250);
const note = z.string().trim().max(500);
export const officeCommand = z.discriminatedUnion("action", [
  z
    .object({
      ...base,
      action: z.literal("undo_office_entry"),
      kind: z.enum(["payroll", "bank_deposit"]),
      original_id: z.uuid(),
      date: z.iso.date(),
      note: note.min(3),
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("bank_deposit"),
      account_id: z.uuid(),
      date: z.iso.date(),
      statement_cents: z
        .number()
        .int()
        .min(-99_999_999_999)
        .max(99_999_999_999),
      fees_cents: cents,
      receipts: z.array(z.uuid()).min(1).max(100),
      reference,
      note,
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("cash_close"),
      account_id: z.uuid(),
      date: z.iso.date(),
      bank_cents: z.number().int().min(-99_999_999_999).max(99_999_999_999),
      committed_cents: cents,
      reserve_cents: cents,
      reference,
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("check_match"),
      check_id: z.uuid(),
      revision: z.number().int().positive(),
      date: z.iso.date().nullable(),
      reference: z.string().trim().max(250),
      inventory_id: z.uuid().nullable(),
      note,
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("match_card"),
      payment_id: z.uuid(),
      sale_id: z.uuid(),
      existing_receipt_id: z.uuid().nullable(),
      note: note.min(3),
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("funding_settlement"),
      sale_id: z.uuid(),
      revision: z.number().int().nonnegative(),
      date: z.iso.date(),
      principal_cents: cents.max(100_000_000),
      reserve_cents: cents.max(100_000_000),
      fees_cents: cents.max(100_000_000),
      reference: reference.min(3),
      note,
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("card_adjustment"),
      receipt_id: z.uuid(),
      date: z.iso.date(),
      kind: z.enum(["refund", "dispute", "dispute_release"]),
      amount_cents: cents.positive(),
      reference: reference.min(3),
      note: note.min(3),
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("payroll"),
      staff_id: z.uuid(),
      commission_id: z.uuid().nullable(),
      check_id: z.uuid().nullable(),
      date: z.iso.date(),
      kind: z.enum(["commission", "draw", "bonus", "draw_recovery"]),
      amount_cents: cents.positive(),
      reference,
      note,
    })
    .strict(),
]);
export type OfficeCommand = z.infer<typeof officeCommand>;
export type OfficePayment = {
  id: string;
  opportunity_id: string | null;
  payer_name: string;
  stock_number: string;
  amount_cents: number;
  paid_at: string;
};
export type OfficeCheck = {
  id: string;
  account_id: string;
  check_number: number;
  payee: string;
  amount_cents: number;
  check_date: string;
  printed_at: string | null;
  voided_at: string | null;
  status: string;
  revision: number;
  cleared_on: string | null;
  bank_reference: string | null;
  linked_stock: string | null;
  obligation: string | null;
};
export type CashClose = {
  id: string;
  account_id: string;
  as_of: string;
  bank_cents: number;
  committed_cents: number;
  reserve_cents: number;
  note: string;
  created_at: string;
};
export type PayrollRow = {
  reversal_of?: string | null;
  id: string;
  staff_id: string;
  kind: string;
  amount_cents: number;
  paid_on: string;
  reference: string;
};
export type OfficeData = {
  bankDeposits: {
    reversed_on: string | null;
    id: string;
    account_id: string;
    deposited_on: string;
    statement_cents: number;
    fees_cents: number;
    gross_cents: number;
    reference: string;
    note: string;
  }[];
  bankItems: { receipt_id: string; deposit_id: string }[];
  settlements: {
    id: string;
    sale_id: string;
    as_of: string;
    principal_cents: number;
    reserve_cents: number;
    fees_cents: number;
    received_cents: number;
    reference: string;
    note: string;
  }[];
  accounts: { id: string; name: string }[];
  closes: CashClose[];
  checks: OfficeCheck[];
  payments: OfficePayment[];
  matches: { payment_id: string; receipt_id: string }[];
  credits: { id: string; card_payment_id: string }[];
  payroll: PayrollRow[];
};
export function cashAtClose(close: CashClose, checks: OfficeCheck[]) {
  const outstanding = checks
    .filter(
      (c) =>
        c.account_id === close.account_id &&
        c.check_date <= close.as_of &&
        c.printed_at &&
        easternDay(c.printed_at) <= close.as_of &&
        (!c.voided_at || easternDay(c.voided_at) > close.as_of) &&
        (!c.cleared_on || c.cleared_on > close.as_of),
    )
    .reduce((sum, c) => sum + c.amount_cents, 0);
  return {
    outstanding,
    available:
      close.bank_cents -
      outstanding -
      close.committed_cents -
      close.reserve_cents,
  };
}
function easternDay(value: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}
export const emptyOfficeData: OfficeData = {
  bankDeposits: [],
  bankItems: [],
  settlements: [],
  accounts: [],
  closes: [],
  checks: [],
  payments: [],
  matches: [],
  credits: [],
  payroll: [],
};

export function unmatchedCardPayments(data: OfficeData) {
  const matched = new Set([
    ...data.credits.map((c) => c.card_payment_id),
    ...data.matches.map((m) => m.payment_id),
  ]);
  return data.payments.filter((p) => !matched.has(p.id));
}
