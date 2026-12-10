import { z } from "zod";
export type StockTag = {
  id: string;
  number: string;
  received_on: string | null;
  state: "on_hand" | "issued" | "void";
  case_id: string | null;
  note: string;
  voided_on?: string | null;
  void_reason?: string;
};
export const tagAction = z.object({
  action: z.enum(["receive", "void"]),
  first: z.string().trim().min(1).max(40),
  last: z.string().trim().max(40).default(""),
  date: z.iso.date(),
  note: z.string().trim().max(500),
});
export function tagNumbers(first: string, last = "") {
  const normalize = (s: string) => s.trim().toUpperCase().replaceAll("-", "");
  const start = normalize(first),
    end = normalize(last);
  if (!/^[A-Z0-9]{1,40}$/.test(start)) throw Error("Enter a valid tag serial.");
  if (!end || start === end) return [start];
  const a = /^(.*?)(\d+)$/.exec(start),
    b = /^(.*?)(\d+)$/.exec(end);
  if (!a || !b || a[1] !== b[1] || a[2].length !== b[2].length)
    throw Error(
      "Both ends of a range must have the same prefix and number width.",
    );
  const low = BigInt(a[2]),
    high = BigInt(b[2]);
  if (high < low || high - low >= 500n)
    throw Error("Choose a consecutive range of up to 500 tags.");
  return Array.from(
    { length: Number(high - low + 1n) },
    (_, i) => a[1] + (low + BigInt(i)).toString().padStart(a[2].length, "0"),
  );
}

export const demoTagStock = new Map<string, StockTag>();
