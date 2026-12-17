import { ArrowRight, CreditCard, LockKeyhole, Phone } from "lucide-react";
import { STRIPE_PAYMENT_URL } from "../../lib/payment-link";
import { pageMetadata } from "../../lib/seo";

export const metadata = pageMetadata({
  title: "Make a payment",
  description:
    "Make a one-time card payment to Drive Max Used Cars through Stripe. Have your Drive Max reference number ready.",
  path: "/payments",
});

export default function PaymentsPage() {
  return (
    <>
      <section className="subpage-hero payment-hero">
        <div className="container">
          <span className="kicker kicker-on-dark">
            <CreditCard size={20} aria-hidden="true" /> One-time payment
          </span>
          <h1>Make a payment</h1>
          <p>
            On Stripe’s checkout page, enter your payment amount in USD, email
            address, card details and the{" "}
            <strong>required reference number</strong> from Drive Max.
          </p>
          <a
            className="button button-light"
            href={STRIPE_PAYMENT_URL}
            rel="noreferrer"
          >
            Continue to Stripe <ArrowRight size={19} aria-hidden="true" />
          </a>
        </div>
      </section>
      <section className="container payment-support">
        <div>
          <Phone size={23} aria-hidden="true" />
          <div>
            <h2>Missing your reference number?</h2>
            <p>
              Call <a href="tel:+12525410040">(252) 541-0040</a> before paying.
              We’ll help you confirm the right number.
            </p>
          </div>
        </div>
        <div>
          <LockKeyhole size={23} aria-hidden="true" />
          <div>
            <h2>Protect your card details</h2>
            <p>
              Enter your card details only on Stripe. Never send them by email,
              text or chat.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
