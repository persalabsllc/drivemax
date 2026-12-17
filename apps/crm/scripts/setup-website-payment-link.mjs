// Operator-only provisioning. Not part of a regular build or a customer request.
// Never log Stripe responses, customer records, request headers or credentials.
import { pathToFileURL } from "node:url";
const tag = "drive_max_website_payment_v1";
const referenceKey = "reference";
const priceParams = {
  lookup_key: tag,
  currency: "usd",
  "custom_unit_amount[enabled]": "true",
  "product_data[name]": "Drive Max Used Cars | Make a payment",
  "product_data[metadata][source]": tag,
  "metadata[source]": tag,
};
const linkParams = {
  "line_items[0][quantity]": "1",
  "payment_method_types[0]": "card",
  "custom_fields[0][key]": referenceKey,
  "custom_fields[0][type]": "text",
  "custom_fields[0][label][type]": "custom",
  "custom_fields[0][label][custom]": "Drive Max reference number",
  "custom_fields[0][optional]": "false",
  "custom_text[submit][message]":
    "Enter the reference number Drive Max gave you. Check the amount before paying. Questions? Call (252) 541-0040.",
  "metadata[source]": tag,
  "payment_intent_data[metadata][source]": tag,
  "payment_intent_data[description]": "Drive Max Used Cars website payment",
};

function check(ok, why) {
  if (!ok) throw new Error(why);
}

export async function provision({
  key,
  publishable,
  request = fetch,
  create = false,
}) {
  check(
    /^(sk|rk)_live_[a-zA-Z0-9_]+$/.test(key || "") &&
      /^pk_live_[a-zA-Z0-9_]+$/.test(publishable || ""),
    "Live CRM Stripe credentials are required. Nothing created.",
  );
  const api = async (path, params, purpose) => {
    const headers = {
      Authorization: "Bearer " + key,
      "Stripe-Version": "2024-06-20",
    };
    if (purpose) headers["Idempotency-Key"] = tag + "-" + purpose;
    const res = await request("https://api.stripe.com/v1/" + path, {
      method: params ? "POST" : "GET",
      headers,
      redirect: "error",
      body: params ? new URLSearchParams(params) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json();
    if (!res.ok) {
      const clean = (v) =>
        /^[a-zA-Z0-9_\[\].-]{1,100}$/.test(v || "") ? v : "-";
      throw new Error(
        "Stripe " +
          res.status +
          " " +
          clean(data.error?.code) +
          " " +
          clean(data.error?.param) +
          " at " +
          path.split(/[/?]/)[0],
      );
    }
    return data;
  };
  // Use a stable price lookup_key across retries, even after Stripe forgets the idempotency key.
  const prices = await api("prices?lookup_keys%5B%5D=" + tag + "&limit=2");
  check(prices.data.length < 2 && !prices.has_more, "Ambiguous website price");
  let price = prices.data[0];
  if (!price && create) price = await api("prices", priceParams, "price");
  check(
    price?.active &&
      price.livemode &&
      price.type === "one_time" &&
      price.currency === "usd" &&
      price.lookup_key === tag &&
      price.metadata?.source === tag &&
      price.custom_unit_amount &&
      price.unit_amount == null &&
      /^price_[A-Za-z0-9]+$/.test(price.id),
    "Unverified USD price",
  );

  let link;
  let after = "";
  do {
    const page = await api(
      "payment_links?limit=100" + (after ? "&starting_after=" + after : ""),
    );
    for (const entry of page.data) {
      if (entry.metadata?.source !== tag) continue;
      check(!link, "Multiple website payment links. Review in Stripe.");
      link = entry;
    }
    after = page.has_more ? page.data.at(-1)?.id : "";
    check(
      !page.has_more || /^plink_[A-Za-z0-9]+$/.test(after || ""),
      "Invalid page",
    );
  } while (after);
  if (!link && create)
    link = await api(
      "payment_links",
      { ...linkParams, "line_items[0][price]": price.id },
      "link",
    );
  check(
    link?.active &&
      link.livemode &&
      link.metadata?.source === tag &&
      /^plink_[a-zA-Z0-9]+$/.test(link.id) &&
      /^https:\/\/buy\.stripe\.com\/[a-zA-Z0-9]+$/.test(link.url) &&
      !link.url.includes("/test_"),
    "No active verified live link",
  );
  const field = link.custom_fields?.[0];
  check(
    link.custom_fields?.length === 1 &&
      field.type === "text" &&
      field.key === referenceKey &&
      field.optional === false &&
      field.label?.custom === linkParams["custom_fields[0][label][custom]"] &&
      link.payment_method_types?.length === 1 &&
      link.payment_method_types[0] === "card" &&
      link.after_completion?.type === "hosted_confirmation" &&
      !link.automatic_tax?.enabled &&
      !link.allow_promotion_codes,
    "Wrong checkout fields, method or confirmation",
  );
  const items = await api("payment_links/" + link.id + "/line_items?limit=2");
  check(
    !items.has_more &&
      items.data.length === 1 &&
      items.data[0].price?.id === price.id &&
      items.data[0].quantity === 1,
    "Unexpected website line items",
  );
  return { url: link.url, id: link.id };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const { url } = await provision({
      key: process.env.STRIPE_SECRET_KEY?.trim(),
      publishable: (
        process.env.STRIPE_PUBLISHABLE_KEY ||
        process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
      )?.trim(),
      create: process.argv.includes("--create"),
    });
    console.log(
      "Verified live USD website checkout with required reference number and card payment: " +
        url,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    console.error(
      /^(Live CRM|Stripe [0-9]{3} |Ambiguous website|Unverified USD|Multiple website|No active verified|Wrong checkout|Unexpected website)/.test(
        message,
      )
        ? message
        : "Stripe setup could not be verified.",
    );
    process.exitCode = 1;
  }
}
