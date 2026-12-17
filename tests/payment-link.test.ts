import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { STRIPE_PAYMENT_URL } from "../lib/payment-link";
import { PUBLIC_PAGES } from "../lib/seo";

test("the public payment page hands off to live Stripe without collecting card data", () => {
  assert.match(
    STRIPE_PAYMENT_URL,
    /^https:\/\/buy\.stripe\.com\/[a-zA-Z0-9]+$/,
  );
  const page = readFileSync("app/payments/page.tsx", "utf8");
  assert.match(page, /href=\{STRIPE_PAYMENT_URL\}/);
  assert.match(page, /rel="noreferrer"/);
  assert.match(page, /required reference number/);
  assert.match(page, /tel:\+12525410040/);
  assert.doesNotMatch(
    page,
    /<form|<input|mailto:|searchParams|\/api\/payments/i,
  );
});

test("payment navigation is consistent across menus, home and site map", () => {
  for (const file of [
    "app/layout.tsx",
    "app/_components/MobileNav.tsx",
    "app/page.tsx",
  ]) {
    const content = readFileSync(file, "utf8");
    assert.match(content, /href="\/payments"/);
    assert.match(content, /Make a payment/);
    assert.doesNotMatch(content, /Payment help/i);
  }
  assert.equal(
    PUBLIC_PAGES.find((page) => page.path === "/payments")?.label,
    "Make a payment",
  );
});
