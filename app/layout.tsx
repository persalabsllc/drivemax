import "./globals.css";
import "./reviews.css";
import "./customer-gallery.css";
import "./warranty.css";
import "./website-chat.css";
import "./website-activity.css";
import WebsiteActivity from "./_components/WebsiteActivity";
import WebsiteChat from "./_components/WebsiteChat";
import type { Metadata, Viewport } from "next";
import Image from "next/image";
import Link from "next/link";
import { Mail, MapPin, Phone } from "lucide-react";
import MobileNav from "./_components/MobileNav";
import AboutNav from "./_components/AboutNav";
import InventorySearch from "./_components/InventorySearch";
import { SITE_URL } from "../lib/seo";
import BusinessHours from "./_components/BusinessHours";
import SocialLinks from "./_components/SocialLinks";
import { CONTACT_NOTICE_PARAGRAPHS } from "../lib/contact-notice";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Drive Max Used Cars | New Bern, NC",
    template: "%s | Drive Max Used Cars",
  },
  description:
    "Family owned and operated since 2019, Drive Max Used Cars offers quality used vehicles, financing options, and friendly service in New Bern, NC.",
  alternates: { canonical: "/" },
  ...(process.env.VERCEL_ENV === "preview"
    ? { robots: { index: false, follow: true } }
    : {}),
  icons: { icon: "/drive-max-logo.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#08182d",
};

const primaryLinks = [
  { href: "/inventory", label: "Inventory" },
  { href: "/sell-your-car", label: "Sell your car" },
  { href: "/apply", label: "Financing" },
  { href: "/warranty", label: "Warranty" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

function HeaderLinks() {
  return (
    <>
      {primaryLinks.map((link) =>
        link.href === "/about" ? (
          <AboutNav key={link.href} />
        ) : (
          <Link key={link.href} href={link.href} className="nav-link">
            {link.label}
          </Link>
        ),
      )}
      <Link href="/payments" className="button button-small button-outline">
        Make a payment
      </Link>
    </>
  );
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        <header className="site-header">
          <div className="announcement-bar">
            <div className="container announcement-inner">
              <span>
                <MapPin aria-hidden="true" size={15} />
                6210 Old US Hwy 70 W, New Bern, NC
              </span>
              <a className="header-phone" href="tel:+12525410040">
                <Phone aria-hidden="true" size={19} />
                Call us: (252) 541-0040
              </a>
              <Link href="mailto:sales@drivemaxusedcars.com">
                <Mail aria-hidden="true" size={15} />
                sales@drivemaxusedcars.com
              </Link>
            </div>
          </div>
          <div className="container header-inner">
            <Link
              href="/"
              className="brand"
              aria-label="Drive Max Used Cars home"
            >
              <span className="logo-glow" aria-hidden="true" />
              <Image
                src="/drive-max-logo-transparent.webp"
                alt="Drive Max Used Cars"
                width={1064}
                height={532}
                sizes="(max-width: 360px) 164px, (max-width: 384px) calc(100vw - 180px), (max-width: 760px) 204px, 270px"
                priority
              />
              <span
                className="brand-sparkle brand-sparkle-top"
                aria-hidden="true"
              />
              <span
                className="brand-sparkle brand-sparkle-bottom"
                aria-hidden="true"
              />
            </Link>
            <div className="header-actions">
              <nav className="desktop-nav" aria-label="Primary navigation">
                <HeaderLinks />
              </nav>
              <InventorySearch />
              <MobileNav />
            </div>
          </div>
        </header>
        <main id="main-content">{children}</main>
        <footer className="site-footer">
          <div className="container footer-grid">
            <div className="footer-brand-column">
              <Link
                href="/"
                className="footer-logo"
                aria-label="Drive Max Used Cars home"
              >
                <span className="logo-glow" aria-hidden="true" />
                <Image
                  src="/drive-max-logo-transparent.webp"
                  alt=""
                  width={1064}
                  height={532}
                  sizes="210px"
                />
              </Link>
              <div>
                <strong>Drive Max Used Cars LLC</strong>
                <p>
                  A straightforward place to shop used vehicles in New Bern.
                </p>
              </div>
            </div>
            <div className="footer-column">
              <h2>Shop</h2>
              <Link href="/inventory">Shop inventory</Link>
              <Link href="/sell-your-car">Sell your car</Link>
              <Link href="/apply">Financing request</Link>
              <Link href="/warranty">Warranty & protection</Link>
              <Link href="/payments">Make a payment</Link>
            </div>
            <div className="footer-column">
              <h2>Dealership</h2>
              <Link href="/about">About Drive Max</Link>
              <Link href="/promise">The Drive Max Promise</Link>
              <Link href="/reviews">Customer reviews</Link>
              <Link href="/about/staff">Meet the staff</Link>
              <Link href="/about/employment">Employment</Link>
              <Link href="/areas-we-serve">Areas we serve</Link>
            </div>
            <div className="footer-column footer-contact">
              <h2>Get in touch</h2>
              <a className="footer-phone" href="tel:+12525410040">
                <Phone aria-hidden="true" size={21} />
                (252) 541-0040
              </a>
              <a
                href="https://www.google.com/maps/dir/?api=1&destination=6210+Old+US+Hwy+70+W+New+Bern+NC+28562"
                target="_blank"
                rel="noreferrer"
              >
                6210 Old US Hwy 70 W
                <br />
                New Bern, NC 28562
              </a>
              <a href="mailto:sales@drivemaxusedcars.com">
                sales@drivemaxusedcars.com
              </a>
              <SocialLinks />
              <BusinessHours compact />
            </div>
          </div>
          <div className="container footer-disclosures">
            <p>
              Vehicle prices are shown with a separate $399 dealer
              administration fee. The displayed total price includes this fee
              and excludes applicable taxes, title, registration, and tag
              charges. The dealer administration fee is a dealer charge, not a
              government fee.
            </p>
            <p>
              Vehicles are subject to prior sale. Availability, pricing, and
              advertised offers are subject to change. We make every effort to
              keep website information accurate but are not responsible for
              typographical errors or omissions, to the extent permitted by law.
              Please confirm vehicle details, availability, and final pricing
              with our team. Financing is subject to lender approval and
              applicable terms. These notices do not limit rights provided by
              law.
            </p>
            <p>
              {CONTACT_NOTICE_PARAGRAPHS.join(" ")} Consent is not a condition
              of purchase. Message and data rates may apply. See our{" "}
              <Link href="/privacy-policy">Privacy Policy</Link>.
            </p>
          </div>
          <div className="container footer-bottom">
            <span>© {new Date().getFullYear()} Drive Max Used Cars LLC</span>
            <nav className="footer-legal-links" aria-label="Footer information">
              <Link href="/privacy-policy">Privacy Policy</Link>
              <Link href="/site-map">Site map</Link>
              <Link href="/control-room">Staff login</Link>
            </nav>
          </div>
        </footer>
        <WebsiteChat />
        <WebsiteActivity />
      </body>
    </html>
  );
}
