// SumUp's own payment address (SUMUP_PAYMENT_HOST).
//
// Proves:
// - Stripe's Apple Pay file on the main site is byte-for-byte unchanged and is
//   never replaced on www / apex / staging, with or without the setting.
// - With the setting unset, the routing rules are exactly what they were.
// - Stripe (and every non-SumUp) checkout never gets sent to the new address.
// - The real next.config.ts (loaded by Next's own config loader) produces
//   valid rules, matched with Next's own route matchers.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  checkoutCallUrl,
  isSumupPaymentHost,
  resolveSumupPaymentHost,
  sumupApplePayFileRewrites,
  sumupApplePayPlacement,
  sumupHostedCheckoutRedirect,
  sumupPaymentHostRedirects,
  sumupWalletHandoffUrl,
} from "../../src/lib/payments/sumup-payment-host"
import {
  createCheckoutEnvelope,
  CheckoutContractError,
} from "../../src/lib/payments/checkout-contract"
import { createProviderCheckoutEnvelopeFromState } from "../../src/lib/payments/provider-checkout-service"

const root = path.resolve(__dirname, "../..")
const APPLE_PATH = "/.well-known/apple-developer-merchantid-domain-association"

type Route = {
  source: string
  destination: string
  has?: Array<{ type: string; value?: string; key?: string }>
}
type Routes = { beforeFiles: Route[]; redirects: Route[] }

// ---- Child mode: load the real next.config.ts with Next's own loader --------
if (process.argv[2] === "--dump-config") {
  void (async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { default: loadConfig } = require("next/dist/server/config")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { default: loadCustomRoutes } = require("next/dist/lib/load-custom-routes")
    const config = await loadConfig("phase-production-build", root, { silent: true })
    // Next validates every rule here and throws on an invalid source.
    const routes = await loadCustomRoutes(config)
    process.stdout.write(JSON.stringify({
      beforeFiles: routes.rewrites.beforeFiles,
      redirects: routes.redirects,
    }))
  })().catch((error) => {
    console.error(error)
    process.exit(1)
  })
} else {
  main()
}

function realConfigRoutes(env: Record<string, string>): Routes {
  const childEnv: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== "SUMUP_PAYMENT_HOST" && key !== "PAYMENT_CHECKOUT_BASE_URL") {
      childEnv[key] = value
    }
  }
  const output = execFileSync(
    "npx",
    [
      "ts-node",
      "-r",
      "tsconfig-paths/register",
      "--compiler-options",
      '{"module":"CommonJS","baseUrl":"."}',
      __filename,
      "--dump-config",
    ],
    { cwd: root, env: { ...childEnv, ...env } as NodeJS.ProcessEnv, encoding: "utf8" }
  ) as string
  return JSON.parse(output.slice(output.indexOf("{")))
}

// Next's own matching (next/dist/server/lib/router-utils/filesystem.js).
function nextMatches(route: Route, type: "rewrite" | "redirect", host: string, pathname: string) {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { getPathMatch } = require("next/dist/shared/lib/router/utils/path-match")
  const { matchHas } = require("next/dist/shared/lib/router/utils/prepare-destination")
  const { modifyRouteRegex } = require("next/dist/lib/redirect-status")
  /* eslint-enable @typescript-eslint/no-require-imports */
  const match = getPathMatch(route.source, {
    strict: true,
    removeUnnamedParams: true,
    regexModifier: (regex: string) =>
      modifyRouteRegex(regex, type === "redirect" ? ["/_next"] : undefined),
  })
  if (match(pathname) === false) return false
  return matchHas({ headers: { host } }, {}, route.has || [], []) !== false
}

function fileServedFor(routes: Routes, host: string) {
  // Redirects run first; then beforeFiles rewrites; then public/ files.
  if (routes.redirects.some((route) => nextMatches(route, "redirect", host, APPLE_PATH))) {
    return "REDIRECTED"
  }
  const rewrite = routes.beforeFiles.find((route) =>
    nextMatches(route, "rewrite", host, APPLE_PATH)
  )
  return rewrite ? rewrite.destination : APPLE_PATH
}

function sha256(file: string) {
  return createHash("sha256").update(readFileSync(path.join(root, "public", file))).digest("hex")
}

function main() {
  // 1. The committed files. Stripe's file must never change.
  assert.equal(
    sha256(APPLE_PATH),
    "f092f3f0d8dc78157f2470440f9c3417483482e1ba8d260c4a8c0e1fc9a92591",
    "Stripe's Apple Pay file on the main site changed"
  )
  assert.equal(readFileSync(path.join(root, "public", APPLE_PATH)).length, 9098)
  assert.equal(
    sha256("/.well-known/sumup-apple-pay-domain-association"),
    "c25c36575f868a696b023ca32e1c76a24749c354df54897a5e94a83ff5c34950",
    "SumUp's Apple Pay file changed"
  )

  // 2. Setting unset: exactly the rule main had before (sandbox test host only).
  assert.equal(resolveSumupPaymentHost({}), null)
  assert.deepEqual(sumupApplePayFileRewrites({}), [{
    source: APPLE_PATH,
    has: [{ type: "host", value: "current-sumup-staging\\.vercel\\.app" }],
    destination: "/.well-known/sumup-apple-pay-domain-association",
  }])
  assert.deepEqual(sumupPaymentHostRedirects({ PAYMENT_CHECKOUT_BASE_URL: "https://www.thecurrent.app" }), [])
  assert.equal(sumupWalletHandoffUrl({ provider: "SUMUP", presentUrl: "https://www.thecurrent.app/payments/checkouts/op_1?token=t", env: {} }), null)
  assert.equal(sumupHostedCheckoutRedirect({ provider: "SUMUP", requestHost: "www.thecurrent.app", pathAndQuery: "/payments/checkouts/op_1?token=t", env: {} }), null)

  // 3. Unsafe values switch the feature off instead of touching Stripe's hosts.
  const base = { PAYMENT_CHECKOUT_BASE_URL: "https://www.thecurrent.app" }
  for (const unsafe of [
    "www.thecurrent.app",
    "thecurrent.app",
    "WWW.THECURRENT.APP",
    "staging.thecurrent.app",
    "https://pay.thecurrent.app",
    "pay.thecurrent.app/path",
    "pay.thecurrent.app:443",
    "*.thecurrent.app",
    "pay",
    "-pay.thecurrent.app",
  ]) {
    assert.equal(resolveSumupPaymentHost({ ...base, SUMUP_PAYMENT_HOST: unsafe }), null, unsafe)
    assert.equal(sumupApplePayFileRewrites({ ...base, SUMUP_PAYMENT_HOST: unsafe }).length, 1, unsafe)
    assert.deepEqual(sumupPaymentHostRedirects({ ...base, SUMUP_PAYMENT_HOST: unsafe }), [], unsafe)
  }
  // Nor may it be whatever host the main checkout address uses.
  assert.equal(resolveSumupPaymentHost({
    PAYMENT_CHECKOUT_BASE_URL: "https://studio.example.com",
    SUMUP_PAYMENT_HOST: "studio.example.com",
  }), null)
  assert.equal(resolveSumupPaymentHost({
    NEXTAUTH_URL: "https://app.example.com",
    SUMUP_PAYMENT_HOST: "app.example.com",
  }), null)

  // 4. Setting on.
  const on = { ...base, SUMUP_PAYMENT_HOST: " Pay.TheCurrent.app " }
  assert.equal(resolveSumupPaymentHost(on), "pay.thecurrent.app")
  assert.equal(isSumupPaymentHost("pay.thecurrent.app", on), true)
  assert.equal(isSumupPaymentHost("pay.thecurrent.app:3000", on), true)
  assert.equal(isSumupPaymentHost("www.thecurrent.app", on), false)
  assert.equal(isSumupPaymentHost(null, on), false)

  // 5. Stripe and every other processor: never sent to the SumUp address.
  const presentUrl = "https://www.thecurrent.app/payments/checkouts/op_1?token=abc.def"
  for (const provider of ["STRIPE", "SQUARE", "REVOLUT", "MOLLIE", "PAYPAL"]) {
    assert.equal(sumupWalletHandoffUrl({ provider, presentUrl, env: on }), null, provider)
    assert.equal(
      sumupHostedCheckoutRedirect({ provider, requestHost: "www.thecurrent.app", pathAndQuery: "/payments/checkouts/op_1?token=abc.def", env: on }),
      null,
      provider
    )
  }
  assert.equal(
    sumupWalletHandoffUrl({ provider: "SUMUP", presentUrl, env: on }),
    "https://pay.thecurrent.app/payments/checkouts/op_1?token=abc.def&handoff=web"
  )
  assert.equal(
    sumupWalletHandoffUrl({ provider: "SUMUP", presentUrl: "https://www.thecurrent.app/studio?token=x", env: on }),
    null,
    "only the payment page is handed off"
  )
  assert.equal(
    sumupHostedCheckoutRedirect({ provider: "SUMUP", requestHost: "www.thecurrent.app", pathAndQuery: "/payments/checkouts/op_1?token=abc.def", env: on }),
    "https://pay.thecurrent.app/payments/checkouts/op_1?token=abc.def"
  )
  assert.equal(
    sumupHostedCheckoutRedirect({ provider: "SUMUP", requestHost: "pay.thecurrent.app", pathAndQuery: "/payments/checkouts/op_1?token=abc.def", env: on }),
    null,
    "no redirect loop on the payment address"
  )

  // 6. The checkout contract refuses a wallet address on a non-SumUp checkout.
  const envelope = {
    version: 1 as const,
    checkoutId: "op_1",
    provider: "STRIPE" as const,
    purpose: "BOOKING" as const,
    status: "PROCESSING" as const,
    amount: { minor: 1500, currency: "eur" },
    presentation: null,
    presentUrl,
    statusUrl: "https://www.thecurrent.app/api/payments/checkouts/op_1/status?token=s",
    completeUrl: "https://www.thecurrent.app/api/payments/checkouts/op_1/complete?token=c",
    abandonUrl: "https://www.thecurrent.app/api/payments/checkouts/op_1/abandon?token=a",
    cancelUrl: null,
  }
  assert.doesNotThrow(() => createCheckoutEnvelope(envelope))
  assert.throws(
    () => createCheckoutEnvelope({ ...envelope, walletHandoffUrl: "https://pay.thecurrent.app/payments/checkouts/op_1?token=x" }),
    CheckoutContractError
  )
  assert.doesNotThrow(() => createCheckoutEnvelope({
    ...envelope,
    provider: "SUMUP",
    walletHandoffUrl: "https://pay.thecurrent.app/payments/checkouts/op_1?token=x&handoff=web",
  }))
  assert.throws(
    () => createCheckoutEnvelope({ ...envelope, provider: "SUMUP", walletHandoffUrl: "http://pay.thecurrent.app/x" }),
    CheckoutContractError
  )

  // 6b. Real envelopes from the checkout service, with the setting ON.
  const savedEnv = { ...process.env }
  Object.assign(process.env, on)
  try {
    const embeddedEnvelope = (provider: "STRIPE" | "SUMUP") =>
      createProviderCheckoutEnvelopeFromState({
        state: {
          operationId: "op_embedded_1",
          operationType: "CHECKOUT",
          paymentId: "pay_1",
          studioId: "studio_1",
          locationId: null,
          credentialVersionId: null,
          amountMinor: 1500,
          currency: "eur",
          status: "REQUIRES_ACTION",
          provider,
          providerAccountId: "acct_1",
          accountScopeId: "scope_1",
          providerCustomerId: null,
          providerResourceId: null,
          providerSessionId: null,
          providerTransactionId: null,
          requestMetadata: null,
          responseMetadata: {
            version: 2,
            provider,
            purpose: "BOOKING",
            presentation: {
              kind: "EMBEDDED_WEB",
              sdk: provider,
              clientSecret: "secret_1",
              publicKey: "pk_1",
              sessionId: "session_1",
              fallback: null,
            },
            embeddedRequest: null,
          },
        } as unknown as Parameters<typeof createProviderCheckoutEnvelopeFromState>[0]["state"],
        purpose: "BOOKING",
        checkoutBaseUrl: "https://www.thecurrent.app",
        checkoutAccessSecret: "x".repeat(40),
      })
    const stripe = embeddedEnvelope("STRIPE")
    assert.equal(stripe.walletHandoffUrl, undefined, "Stripe checkouts never get the SumUp address")
    for (const url of [stripe.presentUrl, stripe.statusUrl, stripe.completeUrl, stripe.abandonUrl]) {
      assert.equal(new URL(url).host, "www.thecurrent.app")
    }
    assert.equal(JSON.stringify(stripe).includes("pay.thecurrent.app"), false)
    const sumup = embeddedEnvelope("SUMUP")
    assert.equal(new URL(sumup.presentUrl).host, "www.thecurrent.app")
    assert.equal(new URL(sumup.walletHandoffUrl!).host, "pay.thecurrent.app")
    assert.equal(new URL(sumup.walletHandoffUrl!).searchParams.get("handoff"), "web")
    assert.equal(
      new URL(sumup.walletHandoffUrl!).searchParams.get("token"),
      new URL(sumup.presentUrl).searchParams.get("token")
    )
  } finally {
    for (const key of Object.keys(on)) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
  }

  // 7. Where the SumUp card box offers Apple Pay.
  assert.equal(sumupApplePayPlacement({ walletHandoffUrl: undefined, pageHost: "www.thecurrent.app" }), "INLINE", "feature off: unchanged")
  assert.equal(sumupApplePayPlacement({ walletHandoffUrl: "https://pay.thecurrent.app/payments/checkouts/op_1?token=x", pageHost: "pay.thecurrent.app" }), "INLINE")
  assert.equal(sumupApplePayPlacement({ walletHandoffUrl: "https://pay.thecurrent.app/payments/checkouts/op_1?token=x", pageHost: "www.thecurrent.app" }), "HANDOFF")
  assert.equal(sumupApplePayPlacement({ walletHandoffUrl: "not a url", pageHost: "www.thecurrent.app" }), "HANDOFF")

  // 8. The real next.config.ts through Next's loader and matchers.
  const hostsThatMustKeepStripe = [
    "www.thecurrent.app",
    "thecurrent.app",
    "staging.thecurrent.app",
    "pay.thecurrent.app.evil.example",
    "xpay.thecurrent.app",
    "payxthecurrent.app",
    "current-sumup-stagingxvercelxapp",
  ]
  const off = realConfigRoutes({ PAYMENT_CHECKOUT_BASE_URL: "https://www.thecurrent.app" })
  // The site has redirects of its own (Accounting moved, 12 Nov 2026). None of them is tied to
  // a web address, and no address-specific redirect may exist while the setting is unset.
  assert.equal(
    off.redirects.filter((route) => (route.has || []).length > 0).length,
    0,
    "no payment-address redirects while the setting is unset"
  )
  assert.equal(off.beforeFiles.length, 1)
  for (const host of [...hostsThatMustKeepStripe, "pay.thecurrent.app"]) {
    assert.equal(fileServedFor(off, host), APPLE_PATH, `setting off: ${host} keeps Stripe's file`)
  }
  assert.equal(
    fileServedFor(off, "current-sumup-staging.vercel.app"),
    "/.well-known/sumup-apple-pay-domain-association",
    "sandbox test address unchanged"
  )

  const live = realConfigRoutes({
    PAYMENT_CHECKOUT_BASE_URL: "https://www.thecurrent.app",
    SUMUP_PAYMENT_HOST: "pay.thecurrent.app",
  })
  for (const host of hostsThatMustKeepStripe) {
    assert.equal(fileServedFor(live, host), APPLE_PATH, `setting on: ${host} keeps Stripe's file`)
  }
  assert.equal(fileServedFor(live, "pay.thecurrent.app"), "/.well-known/sumup-apple-pay-domain-association")
  assert.equal(fileServedFor(live, "PAY.thecurrent.app:443"), "/.well-known/sumup-apple-pay-domain-association")
  assert.equal(fileServedFor(live, "current-sumup-staging.vercel.app"), "/.well-known/sumup-apple-pay-domain-association")

  // The payment address only answers the payment step.
  const redirected = (host: string, pathname: string) =>
    live.redirects.some((route) => nextMatches(route, "redirect", host, pathname))
  for (const pathname of [
    "/payments/checkouts/op_1",
    "/api/payments/checkouts/op_1/status",
    "/api/payments/checkouts/op_1/complete",
    "/api/payments/checkouts/op_1/abandon",
    "/_next/static/chunks/app.js",
    APPLE_PATH,
  ]) {
    assert.equal(redirected("pay.thecurrent.app", pathname), false, `payment address serves ${pathname}`)
  }
  for (const pathname of [
    "/",
    "/riverflow/book",
    "/studio/settings/payment-providers",
    "/api/auth/session",
    "/api/booking/riverflow/create-payment-intent",
    "/.well-known/apple-developer-merchantid-domain-association-extra",
    "/payments",
  ]) {
    assert.equal(redirected("pay.thecurrent.app", pathname), true, `payment address sends ${pathname} to the main site`)
  }
  for (const pathname of ["/", "/riverflow/book", "/payments/checkouts/op_1", "/api/auth/session"]) {
    for (const host of hostsThatMustKeepStripe) {
      assert.equal(redirected(host, pathname), false, `${host}${pathname} is never redirected`)
    }
  }
  assert.equal(live.redirects[0].destination, "https://www.thecurrent.app/:path")

  // On the payment address, status/complete/abandon calls stay on that address
  // (the main site's API sends no CORS headers). Elsewhere nothing changes.
  {
    const handoff = "https://pay.thecurrent.app/payments/checkouts/op_1?token=t&handoff=web"
    const status = "https://www.thecurrent.app/api/payments/checkouts/op_1/status?token=s"
    assert.equal(
      checkoutCallUrl({ url: status, walletHandoffUrl: handoff, pageOrigin: "https://pay.thecurrent.app" }),
      "https://pay.thecurrent.app/api/payments/checkouts/op_1/status?token=s"
    )
    assert.equal(checkoutCallUrl({ url: status, walletHandoffUrl: handoff, pageOrigin: "https://www.thecurrent.app" }), status, "main site keeps its own links")
    assert.equal(checkoutCallUrl({ url: status, walletHandoffUrl: undefined, pageOrigin: "https://pay.thecurrent.app" }), status, "feature off: unchanged")
    assert.equal(checkoutCallUrl({ url: status, walletHandoffUrl: null, pageOrigin: "https://www.thecurrent.app" }), status, "Stripe and others: unchanged")
    const other = "https://www.thecurrent.app/riverflow/book?x=1"
    assert.equal(checkoutCallUrl({ url: other, walletHandoffUrl: handoff, pageOrigin: "https://pay.thecurrent.app" }), other, "only checkout API calls move")
    assert.equal(checkoutCallUrl({ url: "not a url", walletHandoffUrl: handoff, pageOrigin: "https://pay.thecurrent.app" }), "not a url")
  }

  console.log("SumUp payment address checks passed")
}
