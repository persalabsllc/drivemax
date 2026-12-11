"use client";

import { useState } from "react";
import type { Staff } from "../lib/model";
import { commissionPlanSnapshot } from "../lib/operations";
import {
  commissionPlanSchema,
  inheritedCommissionPlan,
  sameCommissionPlan,
  type CommissionPlan,
  type CommissionPlanRule,
} from "../lib/team";
import { Modal } from "./ui";

const categories = [
  {
    id: "sales",
    name: "Front",
    basis: "Front gross after pack, excluding the documentation fee.",
  },
  {
    id: "fi",
    name: "F&I",
    basis: "F&I gross, including finance reserve.",
  },
] as const;

type Basis = (typeof categories)[number];
type Method = CommissionPlanRule["mode"] | "inherit";

function BasisFields({
  category,
  initial,
}: {
  category: Basis;
  initial: CommissionPlanRule | null;
}) {
  const defaultPercent = commissionPlanSnapshot(category.id).value;
  const [method, setMethod] = useState<Method>(initial?.mode ?? "inherit");
  const [percent, setPercent] = useState(
    initial?.mode === "percent"
      ? String(initial.value)
      : String(defaultPercent),
  );
  const [flat, setFlat] = useState(
    initial?.mode === "flat" ? String(initial.value) : "",
  );

  return (
    <fieldset className="team-plan-basis">
      <legend>{category.name} commission</legend>
      <p>{category.basis}</p>
      <label>
        Method
        <select
          name={category.id + "_method"}
          aria-label={category.name + " commission method"}
          value={method}
          onChange={(e) => setMethod(e.target.value as Method)}
        >
          <option value="inherit">
            Dealership default ({defaultPercent}%)
          </option>
          <option value="percent">Percentage of gross</option>
          <option value="flat">Flat amount per deal</option>
        </select>
      </label>
      {method !== "inherit" && (
        <label>
          {method === "percent" ? "Percentage (%)" : "Amount ($)"}
          <input
            type="number"
            name={category.id + "_value"}
            aria-label={
              category.name +
              (method === "percent" ? " percentage" : " flat amount")
            }
            required
            min={0}
            max={method === "percent" ? 100 : 1000000}
            step="0.01"
            inputMode="decimal"
            value={method === "percent" ? percent : flat}
            onChange={(e) =>
              method === "percent"
                ? setPercent(e.target.value)
                : setFlat(e.target.value)
            }
          />
        </label>
      )}
    </fieldset>
  );
}

export function StaffCommissionFields({
  plan,
}: {
  plan?: CommissionPlan | null;
}) {
  return (
    <div className="team-plan-fields">
      {categories.map((category) => (
        <BasisFields
          key={category.id}
          category={category}
          initial={plan?.[category.id] ?? null}
        />
      ))}
    </div>
  );
}

export function readStaffCommissionFields(form: FormData) {
  function rule(key: keyof CommissionPlan) {
    const mode = form.get(key + "_method");
    const raw = form.get(key + "_value");
    if (mode === "inherit") return null;
    return {
      mode,
      value: typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN,
    };
  }
  return commissionPlanSchema.safeParse({
    sales: rule("sales"),
    fi: rule("fi"),
  });
}

export function StaffCommissionDialog({
  staff,
  busy,
  onSave,
  onClose,
}: {
  staff: Staff;
  busy: boolean;
  onSave: (plan: CommissionPlan) => Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  return (
    <Modal
      title="Commission plan"
      subtitle={staff.name}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        className="modal-form team-plan-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const parsed = readStaffCommissionFields(
            new FormData(e.currentTarget),
          );
          if (!parsed.success) {
            setError(parsed.error.issues[0].message);
            return;
          }
          if (
            sameCommissionPlan(
              parsed.data,
              staff.commission_plan ?? inheritedCommissionPlan,
            )
          ) {
            onClose();
            return;
          }
          setError("");
          const result = await onSave(parsed.data);
          if (result.ok) onClose();
          else
            setError(
              result.error ||
                "Could not save this commission plan. Refresh the team and try again.",
            );
        }}
      >
        <p>Choose how {staff.name} earns each part of a new deal.</p>
        <StaffCommissionFields plan={staff.commission_plan} />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="team-plan-actions">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : "Save commission plan"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
