import { fullMoney } from "../lib/model";
import { commissionPlanSnapshot, type Commission } from "../lib/operations";

export function commissionTerms(
  entry: Pick<Commission, "category" | "calculation" | "plan_snapshot">,
) {
  if (entry.calculation !== "default" || entry.category === "bonus")
    return "Manual amount";
  const rule = entry.plan_snapshot ?? commissionPlanSnapshot(entry.category);
  const basis =
    entry.category === "sales"
      ? "front gross less doc fee and pack"
      : "F&I gross";
  const terms =
    rule.mode === "flat"
      ? `${fullMoney(rule.value)} per sale`
      : `${rule.value}% of ${basis}`;
  const source = !entry.plan_snapshot
    ? "original default"
    : rule.source === "staff"
      ? "staff plan"
      : "dealership default";
  return `${terms} · ${source}`;
}

export function commissionCategory(category: Commission["category"]) {
  return category === "fi" ? "F&I" : category === "sales" ? "Sales" : "Bonus";
}
