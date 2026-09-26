import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Prevent trailing slash redirects that break webhooks
  trailingSlash: false,
  skipTrailingSlashRedirect: true,
  // A special offer's link token is in the address of its pages (/{subdomain}/offer/{token}, which
  // redirects to /{subdomain}/book?offer={token}): don't pass it on to other sites or search engines.
  // Other sites only ever see the origin (payment widgets check it), never the path or query.
  async headers() {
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
