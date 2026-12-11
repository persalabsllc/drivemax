import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MySignInSettings } from "../components/MySignInSettings";

test("account forms require the client handler before credentials can be submitted", () => {
  for (const demo of [false, true]) {
    const html = renderToStaticMarkup(
      createElement(MySignInSettings, { demo }),
    );
    assert.equal((html.match(/<fieldset disabled=""/g) ?? []).length, 2);
    assert.equal((html.match(/<form\b/g) ?? []).length, 2);
    assert.equal((html.match(/method="post"/g) ?? []).length, 2);
    for (const section of ["email", "password"]) {
      assert.ok(html.includes(`aria-labelledby="my-change-${section}"`));
      assert.ok(
        html.includes(
          `autoComplete="section-change-${section} current-password"`,
        ),
      );
    }
    assert.equal(
      (html.match(/autoComplete="section-change-password new-password"/g) ?? [])
        .length,
      2,
    );
  }
});

test("live account markup waits for the signed-in identity and never displays a demo address or password", () => {
  const demoEmail = "example-staff@crm.invalid";
  const live = renderToStaticMarkup(
    createElement(MySignInSettings, { demo: false, demoEmail }),
  );
  assert.match(live, /Loading sign-in details/);
  assert.doesNotMatch(live, /example-staff|DriveMaxDemo/);
  const simulated = renderToStaticMarkup(
    createElement(MySignInSettings, { demo: true, demoEmail }),
  );
  assert.match(simulated, /example-staff@crm\.invalid/);
  assert.match(simulated, /Demo mode/);
});
