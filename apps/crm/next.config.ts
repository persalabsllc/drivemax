import type { NextConfig } from "next";
const customerQuoteAssets = ["./public/print-materials/drive-max-logo.png", "./public/pdf-standard-fonts/LiberationSans-Regular.ttf", "./public/pdf-standard-fonts/LiberationSans-Bold.ttf"];
const config: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: { "/api/opportunities/*/retail-installment": customerQuoteAssets, "/api/quotes/*/pdf": customerQuoteAssets, "/api/messages/send": customerQuoteAssets, "/api/forms/*": ["./assets/forms/*.pdf"], "/api/company-checks": ["./assets/checks/*", "./public/print-materials/drive-max-logo.png"] },
  outputFileTracingRoot: process.cwd(),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};
export default config;
