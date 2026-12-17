import Image from "next/image";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ClipboardCheck,
  Disc3,
  Droplet,
  Fuel,
  Gauge,
  Phone,
  ShieldCheck,
} from "lucide-react";
import { pageMetadata } from "../../lib/seo";
import styles from "./promise.module.css";

export const metadata = pageMetadata({
  title: "The Drive Max Promise",
  description:
    "See how we prepare every used car in New Bern, what records we share and how we stand behind your vehicle after you take it home.",
  path: "/promise",
});

const checklist = [
  {
    icon: Gauge,
    title: "Inspection and road test",
    text: "We inspect every vehicle and take it out on the road. We pay attention to how it starts, steers, shifts and stops.",
  },
  {
    icon: Droplet,
    title: "Fresh oil and a new filter",
    text: "We change the engine oil and install a new oil filter so you know when your last oil change was.",
  },
  {
    icon: Disc3,
    title: "Safe, working brakes",
    text: "We check brake condition and operation and take care of needed brake repairs before delivery.",
  },
  {
    icon: ShieldCheck,
    title: "Safe tires",
    text: "We check tread, pressure and tire condition. If a tire needs to be replaced for safety, we replace it.",
  },
  {
    icon: ClipboardCheck,
    title: "Passing safety inspection",
    text: "Every vehicle we sell comes with a passing North Carolina state safety inspection.",
  },
  {
    icon: Fuel,
    title: "A full tank of gas",
    text: "We fill the tank before we hand you the keys. Your first stop can be wherever you want to go.",
  },
];

export default function PromisePage() {
  return (
    <>
      <section className={styles.hero} aria-labelledby="promise-heading">
        <div className={`container ${styles.intro}`}>
          <div>
            <span className="kicker kicker-on-dark">A note from Kyle</span>
            <h1 id="promise-heading">
              The Drive Max <em>Promise</em>
            </h1>
            <p>
              I think about the morning after you buy a car. You’ve got a shift
              to get to, a child to drop off at school, or a drive down 70 to
              help a parent. You need to turn that key and get on with your day.
            </p>
            <p>
              New Bern is home for me, too. I want you to feel as comfortable
              calling me six months from now as you did the day we met. And if
              the car you came to see isn’t right for you, I’ll tell you, even
              if that means you go home in the one you drove here.
            </p>
            <div className={styles.signature}>
              <strong>Kyle Kratoville</strong>
              <span>General Manager, Drive Max Used Cars</span>
            </div>
            <a className={styles.jump} href="#checklist">
              See what we check <ArrowDown size={17} aria-hidden="true" />
            </a>
          </div>
          <Image
            className={styles.portrait}
            src="/staff/kyle-kratoville-team.webp"
            width={800}
            height={800}
            sizes="(max-width: 760px) 88px, (max-width: 1150px) 35vw, 400px"
            alt="Kyle Kratoville at Drive Max Used Cars"
          />
        </div>
      </section>

      <section
        id="checklist"
        className={`container ${styles.section}`}
        aria-labelledby="checklist-heading"
      >
        <span className="kicker">Reliable vehicles you can afford.</span>
        <h2 id="checklist-heading">What we do for every car</h2>
        <p className={styles.lead}>
          Ask us to go through this checklist with you on the vehicle you’re
          considering. We’ll explain what we checked, what we fixed and what
          maintenance you may need to plan for next.
        </p>
        <ul className={styles.checklist}>
          {checklist.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <Icon size={26} strokeWidth={1.8} aria-hidden="true" />
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.paperwork} aria-labelledby="records-heading">
        <div className={`container ${styles.section} ${styles.split}`}>
          <div>
            <span className="kicker">Before you sign</span>
            <h2 id="records-heading">What we know about your car</h2>
            <p className={styles.lead}>
              We’ll point out known issues, including the little things you
              might miss on a test drive. When there’s a gap in the history,
              we’ll tell you what we couldn’t verify.
            </p>
            <Link className="text-link" href="/contact#contact-form">
              Ask about a vehicle <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
          <dl className={styles.records}>
            <div>
              <dt>Service and repair records</dt>
              <dd>
                We’ll share the service records we have, including the work
                we’ve had done to prepare the car. Older vehicles don’t always
                come with a complete maintenance history.
              </dd>
            </div>
            <div>
              <dt>CARFAX Vehicle History Report</dt>
              <dd>
                Each vehicle listing links to CARFAX, where you can buy an
                optional report. CARFAX sets the price and availability. Bring
                your report to us and we’ll go through it together.
              </dd>
            </div>
            <div>
              <dt>The price in writing</dt>
              <dd>
                We’ll walk you through the vehicle price, our $399 dealer
                administration fee, taxes and tag costs. You’ll see the
                out-the-door total and what’s optional before you decide.
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section
        className={`container ${styles.section} ${styles.aftercare}`}
        aria-labelledby="support-heading"
      >
        <span className="kicker">After you take it home</span>
        <h2 id="support-heading">You still have our number.</h2>
        <p>
          If you hear a new noise or something doesn’t feel right, call us
          before authorizing any repairs. We’ll listen, review your coverage and
          help you figure out the next step. You’re welcome to call even after
          your warranty ends.
        </p>
        <p>
          Every vehicle includes our{" "}
          <strong>limited powertrain warranty</strong>. It covers specified
          internal engine and transmission components for 14 calendar days or
          500 additional miles from delivery, whichever comes first. The written
          terms and exclusions apply.
        </p>
        <div className="button-row">
          <a className="button button-primary" href="tel:+12525410040">
            <Phone size={18} aria-hidden="true" /> (252) 541-0040
          </a>
          <Link
            className="button button-secondary"
            href="/warranty#included-warranty"
          >
            Read the warranty <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </section>
    </>
  );
}
