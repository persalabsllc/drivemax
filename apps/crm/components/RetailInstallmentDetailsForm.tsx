"use client";

import { fiProductName } from "../lib/fi-menu";
import {
  fullMoney,
  opportunityCustomer,
  type Customer,
  type Opportunity,
  type Quote,
} from "../lib/model";
import { fullName, personFromCustomer } from "../lib/people";
import type { RetailInstallmentDetails } from "../lib/retail-installment";

type Props = {
  details: RetailInstallmentDetails;
  onChange: (details: RetailInstallmentDetails) => void;
  quote: Quote;
  opportunity: Opportunity;
  customer: Customer;
};

type Item = RetailInstallmentDetails["accessoryItems"][number];

function Balance({
  total,
  amounts,
}: {
  total: number;
  amounts: (number | null)[];
}) {
  const entered = amounts.reduce<number>(
    (sum, amount) => sum + Math.round((amount ?? 0) * 100),
    0,
  );
  const remaining = Math.round(total * 100) - entered;
  return (
    <p className="muted-copy" aria-live="polite">
      Agreed {fullMoney(total)} · Itemized {fullMoney(entered / 100)}
      {remaining > 0 && ` · ${fullMoney(remaining / 100)} remaining`}
      {remaining < 0 && ` · ${fullMoney(-remaining / 100)} over`}
    </p>
  );
}

function ChargeItems({
  title,
  total,
  items,
  onChange,
}: {
  title: string;
  total: number;
  items: Item[];
  onChange: (items: Item[]) => void;
}) {
  function update(index: number, change: Partial<Item>) {
    onChange(
      items.map((item, i) => (i === index ? { ...item, ...change } : item)),
    );
  }
  function add() {
    const used = items.reduce(
      (sum, item) => sum + Math.round(item.amount * 100),
      0,
    );
    const remaining = Math.max(0, Math.round(total * 100) - used) / 100;
    onChange([...items, { label: "", payee: "", amount: remaining }]);
  }
  return (
    <fieldset>
      <legend>{title}</legend>
      <Balance total={total} amounts={items.map((item) => item.amount)} />
      {items.map((item, index) => (
        <div className="form-grid" key={index}>
          <label>
            Description
            <input
              maxLength={250}
              value={item.label}
              onChange={(event) => update(index, { label: event.target.value })}
            />
          </label>
          <label>
            Paid to
            <input
              maxLength={250}
              value={item.payee}
              onChange={(event) => update(index, { payee: event.target.value })}
            />
          </label>
          <label>
            Amount ($)
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={item.amount || ""}
              onChange={(event) =>
                update(index, { amount: Number(event.target.value) || 0 })
              }
            />
          </label>
          <div className="ops-actions">
            <button
              type="button"
              className="text-btn"
              aria-label={`Remove ${item.label || title + " item " + (index + 1)}`}
              onClick={() => onChange(items.filter((_, i) => i !== index))}
            >
              Remove
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        className="btn small"
        onClick={add}
        disabled={items.length >= 40}
      >
        Add item
      </button>
    </fieldset>
  );
}

export function RetailInstallmentDetailsForm({
  details,
  onChange,
  quote,
  opportunity,
  customer,
}: Props) {
  const sale = opportunity.sale_snapshot;
  const buyer = opportunityCustomer(customer, opportunity);
  const insurance = sale ? sale.insurance : buyer.insurance;
  const values = quote.values;
  const hasTrade = !!(
    quote.trade_snapshot ||
    quote.trade_input ||
    values.tradeAllowance ||
    values.payoff
  );
  const products = values.products ?? [];
  const people = [
    fullName(personFromCustomer(buyer)),
    buyer.co_buyer && fullName(buyer.co_buyer),
  ]
    .filter(Boolean)
    .join(" and ");
  const change = (patch: Partial<RetailInstallmentDetails>) =>
    onChange({ ...details, ...patch });
  const changeTerms = (patch: Partial<RetailInstallmentDetails>) =>
    change({ ...patch, termsConfirmed: false });
  return (
    <div className="protection-form protection-product-summary">
      <fieldset>
        <legend>Buyer and vehicle</legend>
        <p className="muted-copy">
          {people} · {quote.vehicle}
        </p>
        <label>
          Principal garaging address
          <input
            maxLength={250}
            value={details.garagingAddress}
            placeholder="Street, city, state and ZIP"
            onChange={(event) =>
              changeTerms({ garagingAddress: event.target.value })
            }
          />
        </label>
        <div className="form-grid">
          <label>
            Vehicle body style
            <input
              maxLength={250}
              value={details.vehicleBodyStyle}
              placeholder="e.g. sedan"
              onChange={(event) =>
                changeTerms({ vehicleBodyStyle: event.target.value })
              }
            />
          </label>
          {hasTrade && (
            <label>
              Trade-in body style
              <input
                maxLength={250}
                value={details.tradeBodyStyle}
                onChange={(event) =>
                  changeTerms({ tradeBodyStyle: event.target.value })
                }
              />
            </label>
          )}
          {values.payoff > 0 && (
            <label>
              Trade payoff to ({fullMoney(values.payoff)})
              <input
                maxLength={250}
                value={details.tradeLienholder}
                placeholder="Trade lienholder"
                onChange={(event) =>
                  changeTerms({ tradeLienholder: event.target.value })
                }
              />
            </label>
          )}
        </div>
      </fieldset>
      <fieldset>
        <legend>Insurance at delivery</legend>
        {insurance?.company ? (
          <p className="muted-copy">
            {insurance.company} · Policy {insurance.policy_number || "missing"}{" "}
            · {insurance.effective_from || "Start date missing"} to{" "}
            {insurance.effective_to || "end date missing"}
            <br />
            Comprehensive deductible{" "}
            {insurance.comprehensive_deductible == null
              ? "missing"
              : fullMoney(insurance.comprehensive_deductible)}{" "}
            · Collision deductible{" "}
            {insurance.collision_deductible == null
              ? "missing"
              : fullMoney(insurance.collision_deductible)}
          </p>
        ) : (
          <p className="muted-copy">
            {sale
              ? "The closing snapshot has no insurance policy."
              : "Complete Automobile insurance on the customer profile before issuing."}
          </p>
        )}
        <label>
          Liability coverage limits
          <input
            maxLength={250}
            value={details.liabilityLimits}
            placeholder="As shown on the policy"
            onChange={(event) =>
              change({
                liabilityLimits: event.target.value,
                lossPayeeConfirmed: false,
              })
            }
          />
        </label>
        <label className="protection-check">
          <input
            type="checkbox"
            checked={details.lossPayeeConfirmed}
            onChange={(event) =>
              change({ lossPayeeConfirmed: event.target.checked })
            }
          />
          I verified liability, comprehensive and collision coverage on this
          vehicle, both deductibles at $1,000 or less, and the endorsement
          naming Drive Max Used Cars LLC as loss payee.
        </label>
      </fieldset>
      {values.titleFee > 0 && (
        <fieldset>
          <legend>DMV fees</legend>
          <Balance
            total={values.titleFee}
            amounts={[
              details.titleFee,
              details.registrationFee,
              details.lienFee,
            ]}
          />
          <div className="form-grid">
            {(
              [
                ["titleFee", "Title"],
                ["registrationFee", "Registration / plate"],
                ["lienFee", "Lien recording"],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label} ($)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={details[key] ?? ""}
                  onChange={(event) =>
                    changeTerms({
                      [key]:
                        event.target.value === ""
                          ? null
                          : Number(event.target.value),
                    })
                  }
                />
              </label>
            ))}
          </div>
          <p className="muted-copy">Enter 0 for a fee that does not apply.</p>
        </fieldset>
      )}
      {!!values.addOns && (
        <ChargeItems
          title="Accessories and equipment"
          total={values.addOns}
          items={details.accessoryItems}
          onChange={(accessoryItems) => changeTerms({ accessoryItems })}
        />
      )}
      {!!values.otherTaxes && (
        <ChargeItems
          title="Other taxes and charges"
          total={values.otherTaxes}
          items={details.otherItems}
          onChange={(otherItems) => changeTerms({ otherItems })}
        />
      )}
      {products.length > 0 && (
        <fieldset>
          <legend>Selected optional products</legend>
          <ul>
            {products.map((product) => (
              <li key={product.id}>
                {fiProductName(product)} · {product.provider} ·{" "}
                {fullMoney(product.price)}
              </li>
            ))}
          </ul>
          <label className="protection-check">
            <input
              type="checkbox"
              checked={details.productsConfirmed}
              onChange={(event) =>
                change({ productsConfirmed: event.target.checked })
              }
            />
            I verified the buyer’s elections, prices and applicable separately
            signed product agreements.
          </label>
        </fieldset>
      )}
      <fieldset>
        <legend>Seller signature</legend>
        <div className="form-grid">
          <label>
            Drive Max representative
            <input
              maxLength={250}
              value={details.sellerRepresentative}
              onChange={(event) =>
                change({ sellerRepresentative: event.target.value })
              }
            />
          </label>
          <label>
            Representative’s title
            <input
              maxLength={250}
              value={details.representativeTitle}
              onChange={(event) =>
                change({ representativeTitle: event.target.value })
              }
            />
          </label>
        </div>
        <label className="protection-check">
          <input
            type="checkbox"
            checked={details.termsConfirmed}
            onChange={(event) =>
              change({ termsConfirmed: event.target.checked })
            }
          />
          I verified this North Carolina sale is for personal, family or
          household use, each buyer is a licensed purchasing owner to be
          registered, and the garaging address is correct. Cash down received is{" "}
          {fullMoney(values.downPayment)}. Applicable charges match cash-sale
          pricing and there are no credit-only fees.
        </label>
      </fieldset>
    </div>
  );
}
