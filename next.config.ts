import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Prevent trailing slash redirects that break webhooks
  trailingSlash: false,
  skipTrailingSlashRedirect: true,
  // A special offer's link token is in the address of its pages (/{subdomain}/offer/{token}, which
  // redirects to /{subdomain}/book?offer={token}): don't pass it on to other sites or search engines.
  async headers() {
    const offerPageHeaders = [
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ]
    return [
      { source: "/:subdomain/offer/:token", headers: offerPageHeaders },
      { source: "/:subdomain/book", has: [{ type: "query", key: "offer" }], headers: offerPageHeaders },
    ]
  },
};

export default nextConfig;
