// SumUp's own payment address ("payment host").
//
// Apple Pay on the web checks one verification file per web address, at
// /.well-known/apple-developer-merchantid-domain-association. The main site
// (www.thecurrent.app) serves Stripe's file and must keep doing so. SumUp needs
// a different file, so SumUp's wallet payments run on a separate address of our
// own (for example pay.thecurrent.app) that serves SumUp's file and nothing but
// the payment step.
//
// Off unless SUMUP_PAYMENT_HOST is set. next.config.ts reads it at build time,
// so a change needs a redeploy. This file must stay free of "@/..." imports:
// next.config.ts imports it directly.

export const SUMUP_APPLE_PAY_FILE_PATH =
  "/.well-known/apple-developer-merchantid-domain-association"
export const SUMUP_APPLE_PAY_FILE_SOURCE =
  "/.well-known/sumup-apple-pay-domain-association"

// The isolated SumUp sandbox test address that already serves SumUp's file
// (added 16 Oct 2026). It keeps its existing behaviour.
export const SUMUP_STAGING_WALLET_TEST_HOST = "current-sumup-staging.vercel.app"

// Addresses that serve Stripe's Apple Pay file. SUMUP_PAYMENT_HOST may never be
// one of these, or the main site would start serving SumUp's file.
const STRIPE_APPLE_PAY_HOSTS = [
  "thecurrent.app",
  "www.thecurrent.app",
  "staging.thecurrent.app",
]

// Paths the payment host answers. Everything else goes to the main site.
const PAYMENT_HOST_PATH_PREFIXES = [
  "payments/checkouts/",
  "api/payments/checkouts/",
  "_next/",
]

type Env = Record<string, string | undefined>

function hostOf(value: string | undefined) {
  if (!value?.trim()) return null
  try {
    return new URL(value.trim()).hostname.toLowerCase()
  } catch {
    return null
  }
}

function escapeHostRegex(host: string) {
  return host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * The configured SumUp payment host, or null when the feature is off or the
 * value is unsafe (not a plain host name, or one of the Stripe addresses).
 */
export function resolveSumupPaymentHost(env: Env = process.env): string | null {
  const raw = env.SUMUP_PAYMENT_HOST?.trim().toLowerCase()
  if (!raw) return null
  if (
    raw.length > 253 ||
    !/^(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/.test(raw)
  ) {
    return null
  }
  const protectedHosts = new Set([
    ...STRIPE_APPLE_PAY_HOSTS,
    hostOf(env.PAYMENT_CHECKOUT_BASE_URL),
    hostOf(env.NEXTAUTH_URL),
    hostOf(env.NEXT_PUBLIC_APP_URL),
  ])
  if (protectedHosts.has(raw)) return null
  return raw
}

export function sumupPaymentHostOrigin(env: Env = process.env) {
  const host = resolveSumupPaymentHost(env)
  return host ? `https://${host}` : null
}

export function isSumupPaymentHost(
  requestHost: string | null | undefined,
  env: Env = process.env
) {
  const host = resolveSumupPaymentHost(env)
  if (!host || !requestHost) return false
  return requestHost.trim().toLowerCase().replace(/:\d+$/, "") === host
}

/** next.config.ts beforeFiles rewrites: SumUp's file on SumUp's hosts only. */
export function sumupApplePayFileRewrites(env: Env = process.env) {
  const hosts = [SUMUP_STAGING_WALLET_TEST_HOST]
  const paymentHost = resolveSumupPaymentHost(env)
  if (paymentHost && paymentHost !== SUMUP_STAGING_WALLET_TEST_HOST) {
    hosts.push(paymentHost)
  }
  return hosts.map((host) => ({
    source: SUMUP_APPLE_PAY_FILE_PATH,
    has: [{ type: "host" as const, value: escapeHostRegex(host) }],
    destination: SUMUP_APPLE_PAY_FILE_SOURCE,
  }))
}

/**
 * next.config.ts redirects: the payment host only shows the payment step. Any
 * other address on it goes to the same address on the main site.
 */
export function sumupPaymentHostRedirects(env: Env = process.env) {
  const paymentHost = resolveSumupPaymentHost(env)
  const mainOrigin = env.PAYMENT_CHECKOUT_BASE_URL?.trim()
  const mainHost = hostOf(mainOrigin)
  if (!paymentHost || !mainOrigin || !mainHost || mainHost === paymentHost) {
    return []
  }
  const allowed = [
    ...PAYMENT_HOST_PATH_PREFIXES.map((prefix) => escapeHostRegex(prefix)),
    `${escapeHostRegex(SUMUP_APPLE_PAY_FILE_PATH.slice(1))}$`,
  ].join("|")
  return [{
    source: `/:path((?!${allowed}).*)`,
    has: [{ type: "host" as const, value: escapeHostRegex(paymentHost) }],
    destination: `${new URL(mainOrigin).origin}/:path`,
    permanent: false,
  }]
}

/**
 * Where a SumUp web checkout goes to pay with Apple Pay: the same signed
 * payment page, on the SumUp payment host. Null for every other processor and
 * when the feature is off.
 */
export function sumupWalletHandoffUrl(input: {
  provider: string
  presentUrl: string
  env?: Env
}) {
  if (input.provider !== "SUMUP") return null
  const origin = sumupPaymentHostOrigin(input.env || process.env)
  if (!origin) return null
  const present = new URL(input.presentUrl)
  if (!present.pathname.startsWith("/payments/checkouts/")) return null
  const handoff = new URL(`${present.pathname}${present.search}`, origin)
  handoff.searchParams.set("handoff", "web")
  return handoff.toString()
}

/**
 * Where the SumUp card box may offer Apple Pay. INLINE: in the box itself
 * (feature off, so nothing changes; or this page is already on SumUp's payment
 * address). HANDOFF: not here, because this address serves another
 * processor's Apple Pay file; offer a button that opens the payment address.
 */
export function sumupApplePayPlacement(input: {
  walletHandoffUrl: string | null | undefined
  pageHost: string
}): "INLINE" | "HANDOFF" {
  if (!input.walletHandoffUrl) return "INLINE"
  try {
    return new URL(input.walletHandoffUrl).hostname.toLowerCase() ===
      input.pageHost.trim().toLowerCase().replace(/:\d+$/, "")
      ? "INLINE"
      : "HANDOFF"
  } catch {
    return "HANDOFF"
  }
}

/**
 * The payment page is opened on the main site by the apps (and by old links).
 * A SumUp payment page moves to the payment host so Apple Pay can work there.
 * Never moves another processor's page.
 */
export function sumupHostedCheckoutRedirect(input: {
  provider: string
  requestHost: string | null | undefined
  pathAndQuery: string
  env?: Env
}) {
  const env = input.env || process.env
  if (input.provider !== "SUMUP") return null
  const origin = sumupPaymentHostOrigin(env)
  if (!origin || isSumupPaymentHost(input.requestHost, env)) return null
  if (!input.pathAndQuery.startsWith("/payments/checkouts/")) return null
  return new URL(input.pathAndQuery, origin).toString()
}

/**
 * The payment page's own calls (status, complete, abandon). The server builds
 * those links on the main site, but on SumUp's payment address the browser
 * would block calls to another address (no CORS). So, only when this page is
 * on SumUp's payment address, the same call goes to this address instead.
 * Anywhere else (and with the feature off) the link is used unchanged.
 */
export function checkoutCallUrl(input: {
  url: string
  walletHandoffUrl: string | null | undefined
  pageOrigin: string
}) {
  if (!input.walletHandoffUrl) return input.url
  try {
    const page = new URL(input.pageOrigin)
    if (new URL(input.walletHandoffUrl).host !== page.host) return input.url
    const target = new URL(input.url)
    if (target.host === page.host) return input.url
    if (!target.pathname.startsWith("/api/payments/checkouts/")) return input.url
    return new URL(`${target.pathname}${target.search}`, page.origin).toString()
  } catch {
    return input.url
  }
}
