import { useState } from "react";
import { Check, SlidersHorizontal } from "lucide-react";
import { deskPayment, isDriveMaxFinancing } from "../lib/finance";
import { setDeskFinancingSource } from "../lib/desking";
import { fullMoney, type QuoteValues } from "../lib/model";

type Props = {
  draft: QuoteValues;
  vehicleModelYear?: number;
  total: number;
  readOnly: boolean;
  onChange: (draft: QuoteValues) => void;
};

export function DeskPaymentOptions({
  draft,
  vehicleModelYear,
  total,
  readOnly,
  onChange,
}: Props) {
  const [adjusting, setAdjusting] = useState(false);
  const terms = draft.financeOptions!;
  const downs = draft.downPayments!;
  const row = draft.selectedOption ?? 2;
  const column = draft.selectedDown ?? 0;
  const inHouse = isDriveMaxFinancing(draft);
  const scheduleValues = {
    ...draft,
    vehicleModelYear: readOnly ? draft.vehicleModelYear : vehicleModelYear,
  };
  const selected = deskPayment(
    { ...scheduleValues, ...terms[row], downPayment: downs[column] },
    total - downs[column],
  );
  const firstPaymentField = (
    <label>
      Days to first payment
      <input
        type="number"
        min={30}
        max={inHouse ? 45 : 365}
        step={1}
        required
        readOnly={readOnly}
        value={draft.daysToFirstPayment}
        onChange={(e) =>
          onChange({ ...draft, daysToFirstPayment: Number(e.target.value) })
        }
      />
    </label>
  );

  function updateTerm(index: number, patch: { apr?: number; months?: number }) {
    onChange({
      ...draft,
      financeOptions: terms.map((term, i) =>
        i === index ? { ...term, ...patch } : term,
      ),
    });
  }

  return (
    <section
      className="pencil-card pencil-options"
      aria-label="Payment options"
    >
      <header className="pencil-card-heading">
        <h3>Payment options</h3>
        <button
          type="button"
          className="pencil-secondary"
          aria-expanded={adjusting}
          onClick={() => setAdjusting(!adjusting)}
        >
          <SlidersHorizontal size={15} />
          {adjusting
            ? "Hide terms"
            : readOnly
              ? "View terms"
              : "Adjust terms & down payments"}
        </button>
      </header>
      <div className="pencil-adjust">
        <div className="pencil-adjust-row">
          <label>
            Financing source
            <select
              aria-label="Financing source"
              disabled={readOnly}
              value={inHouse ? "drive-max" : "external"}
              onChange={(e) =>
                onChange(
                  setDeskFinancingSource(
                    draft,
                    e.target.value === "drive-max" ? "drive-max" : "external",
                    vehicleModelYear,
                  ),
                )
              }
            >
              <option value="external">Outside lender</option>
              <option value="drive-max">Drive Max in-house financing</option>
            </select>
          </label>
          {inHouse && (
            <>
              <label>
                Purchase date
                <input
                  type="date"
                  required
                  readOnly={readOnly}
                  value={draft.purchaseDate ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      purchaseDate: e.target.value || undefined,
                    })
                  }
                />
              </label>
              {firstPaymentField}
            </>
          )}
        </div>
        {inHouse && selected.installment && (
          <>
            {selected.installment.schedule && (
              <p>
                First payment {selected.installment.schedule.firstDueDate} · NC
                maximum rate {selected.installment.schedule.maxRate}% for the
                selected option.
              </p>
            )}
            {selected.installment.errors.length > 0 && (
              <div className="form-error" role="status">
                {selected.installment.errors.join(" ")}
              </div>
            )}
          </>
        )}
      </div>
      {adjusting && (
        <div className="pencil-adjust">
          {terms.map((term, i) => (
            <div className="pencil-adjust-row" key={i}>
              <label>
                Term {i + 1} months
                <input
                  type="number"
                  min={1}
                  max={120}
                  step={1}
                  required
                  readOnly={readOnly}
                  value={term.months}
                  onChange={(e) =>
                    updateTerm(i, { months: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                Term {i + 1} {inHouse ? "contract rate (%)" : "APR"}
                <input
                  type="number"
                  min={0}
                  max={50}
                  step=".001"
                  required
                  readOnly={readOnly}
                  value={term.apr}
                  onChange={(e) =>
                    updateTerm(i, { apr: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                Down payment option {i + 1}
                <input
                  type="number"
                  min={0}
                  max={1000000}
                  step=".01"
                  required
                  readOnly={readOnly}
                  value={downs[i]}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      downPayments: downs.map((down, j) =>
                        i === j ? Number(e.target.value) : down,
                      ),
                    })
                  }
                />
              </label>
            </div>
          ))}
          {!inHouse && firstPaymentField}
        </div>
      )}
      <table className="pencil-matrix">
        <caption>Estimated monthly payment by cash down</caption>
        <thead>
          <tr>
            <th scope="col">
              {inHouse ? "Term / contract rate" : "Term / APR"}
            </th>
            {downs.map((down, i) => (
              <th scope="col" key={i}>
                {fullMoney(down)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {terms.map((term, i) => (
            <tr key={i}>
              <th scope="row">
                <strong>{term.months} mo</strong>
                <small>
                  {term.apr}% {inHouse ? "rate" : "APR"}
                </small>
              </th>
              {downs.map((down, j) => {
                const result = deskPayment(
                  { ...scheduleValues, ...term, downPayment: down },
                  total - down,
                );
                const unavailable = !!result.installment?.errors.length;
                const paymentLabel = unavailable
                  ? "Review terms"
                  : fullMoney(result.payment);
                const selected = row === i && column === j;
                return (
                  <td key={j}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      disabled={readOnly}
                      aria-label={`${term.months} months at ${term.apr}% with ${fullMoney(down)} down: ${paymentLabel}`}
                      onClick={() =>
                        onChange({
                          ...draft,
                          selectedOption: i,
                          selectedDown: j,
                        })
                      }
                    >
                      {selected && <Check size={12} aria-hidden="true" />}
                      {paymentLabel}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
