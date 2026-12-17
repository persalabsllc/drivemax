"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu } from "lucide-react";
import AboutNav from "./AboutNav";

const links = [
  { href: "/inventory", label: "Inventory" },
  { href: "/sell-your-car", label: "Sell your car" },
  { href: "/apply", label: "Financing" },
  { href: "/warranty", label: "Warranty" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

export default function MobileNav() {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (detailsRef.current) detailsRef.current.open = false;
  }, [pathname]);

  function closeMenu() {
    if (detailsRef.current) detailsRef.current.open = false;
  }

  return (
    <details ref={detailsRef} className="mobile-nav">
      <summary aria-label="Navigation menu">
        <Menu aria-hidden="true" size={21} />
        <span>Menu</span>
        <ChevronDown className="menu-chevron" aria-hidden="true" size={18} />
      </summary>
      <nav aria-label="Mobile navigation">
        {links.map((link) =>
          link.href === "/about" ? (
            <AboutNav key={link.href} mobile onNavigate={closeMenu} />
          ) : (
            <Link
              key={link.href}
              href={link.href}
              className="mobile-nav-link"
              onClick={closeMenu}
            >
              {link.label}
            </Link>
          ),
        )}
        <Link
          href="/payments"
          className="button button-small button-outline mobile-payment"
          onClick={closeMenu}
        >
          Make a payment
        </Link>
      </nav>
    </details>
  );
}
