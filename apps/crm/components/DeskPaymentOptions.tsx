import { useState } from "react";
import { Check, SlidersHorizontal } from "lucide-react";
import { financePayment } from "../lib/finance";
import { fullMoney, type QuoteValues } from "../lib/model";

type Props = {
  draft: QuoteValues;
  total: number;
  readOnly: boolean;
  onChange: (draft: QuoteValues) => void;
};

export function DeskPaymentOptions({
  draft,
  total,
  readOnly,
  onChange,
}: Props) {
  const [adjusting, setAdjusting] = useState(false);
  const terms = draft.financeOptions!;
  const downs = draft.downPayments!;
  const row = draft.selectedOption ?? 2;
  const column = draft.selectedDown ?? 0;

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
                Term {i + 1} APR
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
          <label>
            Days to first payment
            <input
              type="number"
              min={30}
              max={365}
              step={1}
              required
              readOnly={readOnly}
              value={draft.daysToFirstPayment}
              onChange={(e) =>
                onChange({
                  ...draft,
                  daysToFirstPayment: Number(e.target.value),
                })
              }
            />
          </label>
        </div>
      )}
      <table className="pencil-matrix">
        <caption>Estimated monthly payment by cash down</caption>
        <thead>
          <tr>
            <th scope="col">Term / APR</th>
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
                <small>{term.apr}% APR</small>
              </th>
              {downs.map((down, j) => {
                const { payment } = financePayment(
                  total - down,
                  term.apr,
                  term.months,
                  draft.daysToFirstPayment,
                );
                const selected = row === i && column === j;
                return (
                  <td key={j}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      disabled={readOnly}
                      aria-label={`${term.months} months at ${term.apr}% with ${fullMoney(down)} down: ${fullMoney(payment) + " monthly"}`}
                      onClick={() =>
                        onChange({
                          ...draft,
                          selectedOption: i,
                          selectedDown: j,
                        })
                      }
                    >
                      {selected && <Check size={12} aria-hidden="true" />}
                      {fullMoney(payment)}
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
