import type { NextConfig } from "next";
import {
  sumupApplePayFileRewrites,
  sumupPaymentHostRedirects,
} from "./src/lib/payments/sumup-payment-host";
import { emailClickTrackingTailRedirects } from "./src/lib/email-click-tracking-tail";

const nextConfig: NextConfig = {
  /* config options here */
  // Prevent trailing slash redirects that break webhooks
  trailingSlash: false,
  skipTrailingSlashRedirect: true,
  // SumUp issues a different Apple verification file. Keep the existing
  // processor file on every other host, including the shared staging domain.
  // SumUp's file is served only on SumUp's own payment addresses: the sandbox
  // test address and, once set, SUMUP_PAYMENT_HOST (src/lib/payments/sumup-payment-host.ts).
  async rewrites() {
    return {
      beforeFiles: sumupApplePayFileRewrites(),
      afterFiles: [],
      fallback: [],
    }
  },
  // The SumUp payment address only shows the payment step; any other page on
  // it goes to the main site. No rules at all while SUMUP_PAYMENT_HOST is unset.
  async redirects() {
    return [
      ...sumupPaymentHostRedirects(),
      // An email link whose click-tracking tail stuck to our address: send it on to the real page.
      ...emailClickTrackingTailRedirects(),
      // Accounting moved from Reports to the Commerce menu (12 Nov 2026). A real redirect keeps
      // the "#receipts" part of links in accountant emails sent before the move.
      { source: "/studio/reports/accountancy", destination: "/studio/accounting", permanent: false },
    ]
  },
  async headers() {
    // A special offer's link token is in the address of its pages (/{subdomain}/offer/{token}, which
    // redirects to /{subdomain}/book?offer={token}): don't pass it on to other sites or search engines.
    // Other sites only ever see the origin (payment widgets check it), never the path or query.
    const offerPageHeaders = [
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ]
    return [
      { source: "/:subdomain/offer/:token", headers: offerPageHeaders },
      { source: "/:subdomain/book", has: [{ type: "query", key: "offer" }], headers: offerPageHeaders },
    ]
  },
};

export default nextConfig;
