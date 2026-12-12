import type { PrintableQuote } from "../lib/model";
import {
  customerQuotePresentation,
  quoteMoney,
  type QuoteRecipient,
} from "../lib/customer-quote";

export type CustomerQuoteProps = {
  customer: QuoteRecipient | null;
  quote: PrintableQuote;
  dealership: string;
};

export function CustomerQuoteSheet({
  customer,
  quote,
  dealership,
}: CustomerQuoteProps) {
  const p = customerQuotePresentation(quote, customer);
  return (
    <article className="cq-sheet" aria-label="Customer price quote">
      <header className="cq-header">
        <img
          src="/drive-max-logo.webp"
          alt={dealership}
          width="125"
          height="60"
        />
        <div>
          <h1>Vehicle price quote</h1>
          <p>
            {dealership} · {p.prepared}
          </p>
        </div>
      </header>
      <div className="cq-identities">
        <section>
          <h2>Prepared for</h2>
          <strong>{p.customer}</strong>
          {p.contact && <p>{p.contact}</p>}
        </section>
        <section>
          <h2>Vehicle</h2>
          <strong>{p.vehicle}</strong>
          <p>
            {[p.stock && "Stock " + p.stock, p.vin && "VIN " + p.vin]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </section>
      </div>
      <section
        className="cq-selected"
        aria-label={
          p.finance ? "Selected financing estimate" : "Cash purchase estimate"
        }
      >
        <div>
          <h2>
            {p.finance ? "Estimated monthly payment" : "Remaining cash balance"}
          </h2>
          <strong>
            {quoteMoney(p.finance ? (p.payment ?? 0) : p.balance)}
            {p.finance && <small> / month</small>}
          </strong>
        </div>
        <dl>
          {p.finance && (
            <>
              <div>
                <dt>Term</dt>
                <dd>{p.months} months</dd>
              </div>
              {p.apr !== null && (
                <div>
                  <dt>Annual rate</dt>
                  <dd>{p.apr}% APR</dd>
                </div>
              )}
            </>
          )}
          <div>
            <dt>Proposed down</dt>
            <dd>{quoteMoney(p.down)}</dd>
          </div>
          {p.finance && (
            <div>
              <dt>Balance to finance</dt>
              <dd>{quoteMoney(p.balance)}</dd>
            </div>
          )}
        </dl>
      </section>
      <div className="cq-body">
        <section className="cq-breakdown">
          <h2>Price breakdown</h2>
          <dl>
            {p.priceRows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{quoteMoney(row.amount)}</dd>
              </div>
            ))}
            <div className="cq-total">
              <dt>Total after trade and fees</dt>
              <dd>{quoteMoney(p.total)}</dd>
            </div>
            <div>
              <dt>Proposed down payment</dt>
              <dd>{quoteMoney(-p.down || 0)}</dd>
            </div>
            <div className="cq-balance">
              <dt>
                {p.finance ? "Balance to finance" : "Remaining cash balance"}
              </dt>
              <dd>{quoteMoney(p.balance)}</dd>
            </div>
            {p.credit > 0 && (
              <div className="cq-credit">
                <dt>Estimated excess credit</dt>
                <dd>{quoteMoney(p.credit)}</dd>
              </div>
            )}
          </dl>
          {p.trade && (
            <p className="cq-trade">
              <strong>Trade-in</strong> {p.trade.label}
              {p.trade.vin && " · VIN " + p.trade.vin}
              {p.trade.mileage !== null &&
                " · " + p.trade.mileage.toLocaleString("en-US") + " miles"}
            </p>
          )}
        </section>
        {p.finance && (
          <section className="cq-options">
            <h2>Payment options</h2>
            <p>Monthly estimates by term and proposed down payment.</p>
            <table aria-label="Monthly payment options by down payment and term">
              <thead>
                <tr>
                  <th scope="col">Term</th>
                  {p.downs.map((down, i) => (
                    <th key={i} scope="col">
                      {quoteMoney(down)}
                      <small>down</small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {p.options.map((t, i) => (
                  <tr key={i}>
                    <th scope="row">
                      {t.months} mo.
                      {t.apr !== null && <small>{t.apr}% APR</small>}
                      {t.contractRate !== null && (
                        <small>{t.contractRate}% rate</small>
                      )}
                    </th>
                    {t.payments.map((opt, j) => (
                      <td
                        key={j}
                        className={opt.selected ? "cq-choice" : undefined}
                      >
                        {!opt.available || (opt.credit > 0 && !opt.selected)
                          ? "—"
                          : quoteMoney(opt.amount)}
                        {opt.selected && <small>Selected</small>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {p.options.some((t) =>
              t.payments.some((opt) => opt.credit > 0 || !opt.available),
            ) && (
              <p>
                {p.firstDueDate
                  ? "— indicates this option is unavailable for the selected financing terms."
                  : "— indicates down payment exceeds the total. These options require no financing."}
              </p>
            )}
            <p>
              {p.firstDueDate
                ? `First payment due ${p.firstDueDate}.`
                : `First payment estimated ${p.days} days after contract.`}
            </p>
          </section>
        )}
      </div>
      {!!p.products.length && (
        <section className="cq-products">
          <h2>Optional protection products</h2>
          {p.products.map((item, i) => (
            <div key={i}>
              <span>
                <strong>{item.name}</strong>
                <small>{item.terms}</small>
              </span>
              <strong>{quoteMoney(item.amount)}</strong>
            </div>
          ))}
        </section>
      )}
      {p.coverageOmitted && (
        <p className="cq-note">
          Totals include selected optional coverage. Product details are omitted
          from this summary.
        </p>
      )}
      <footer className="cq-footer">
        <p>{p.disclosure}</p>
        <div className="cq-signatures">
          <span>Buyer signature</span>
          <span>Date</span>
          <span>Dealer representative</span>
          <span>Date</span>
        </div>
      </footer>
    </article>
  );
}
