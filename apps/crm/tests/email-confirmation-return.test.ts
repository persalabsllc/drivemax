import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../app/auth/confirm/route";

for (const [name, query, reason] of [
  [
    "first mailbox",
    "message=continue&next=https://elsewhere.example",
    "email-change-pending",
  ],
  ["final mailbox", "code=sample-only", "email-change"],
  [
    "expired link",
    "error_code=otp_expired&error_description=untrusted",
    "email-change-link",
  ],
  ["cross-device return", "", "email-change"],
]) {
  test(`email-change return from ${name} opens the designated CRM page`, async () => {
    const res = await GET(
      new Request("https://crm.example/auth/confirm?" + query),
    );
    assert.equal(res.status, 303);
    assert.equal(
      res.headers.get("location"),
      "/login?reason=" + reason + "#signin-heading",
    );
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.equal(res.headers.get("set-cookie"), null);
  });
}
