import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Prevent trailing slash redirects that break webhooks
  trailingSlash: false,
  skipTrailingSlashRedirect: true,
  // SumUp issues a different Apple verification file. Keep the existing
  // processor file on every other host, including the shared staging domain.
  async rewrites() {
    return {
      beforeFiles: [{
        source: "/.well-known/apple-developer-merchantid-domain-association",
        has: [{ type: "host", value: "current-sumup-staging\\.vercel\\.app" }],
        destination: "/.well-known/sumup-apple-pay-domain-association",
      }],
      afterFiles: [],
      fallback: [],
    }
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
