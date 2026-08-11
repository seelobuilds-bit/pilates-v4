import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { PaymentProviderAdapter } from "../../src/lib/payments/provider-adapter"
import { MolliePaymentProviderAdapter } from "../../src/lib/payments/adapters/mollie"
import { PayPalPaymentProviderAdapter } from "../../src/lib/payments/adapters/paypal"
import { RevolutPaymentProviderAdapter } from "../../src/lib/payments/adapters/revolut"
import { SquarePaymentProviderAdapter } from "../../src/lib/payments/adapters/square"
import { StripePaymentProviderAdapter } from "../../src/lib/payments/adapters/stripe"
import { SumUpPaymentProviderAdapter } from "../../src/lib/payments/adapters/sumup"
import {
  buildPaymentProviderReadiness,
  PAYMENT_PROVIDER_READINESS_FLOWS,
  type PaymentProviderReadinessFlow,
} from "../../src/lib/payments/provider-readiness"
import { PAYMENT_PROVIDER_CATALOG } from "../../src/lib/payments/provider-registry"

const adapters: PaymentProviderAdapter[] = [
  new StripePaymentProviderAdapter(),
  new RevolutPaymentProviderAdapter(),
  new MolliePaymentProviderAdapter(),
  new SquarePaymentProviderAdapter(),
  new PayPalPaymentProviderAdapter(),
  new SumUpPaymentProviderAdapter(),
]

assert.deepEqual(
  adapters.map((adapter) => adapter.provider),
  PAYMENT_PROVIDER_CATALOG.map((entry) => entry.provider),
  "the readiness matrix must cover every catalog provider in catalog order"
)

const matrices = adapters.map((adapter) =>
  buildPaymentProviderReadiness({
    provider: adapter.provider,
    adapter,
    liveEnabled: false,
  })
)

for (const matrix of matrices) {
  assert.equal(matrix.totalFlowCount, PAYMENT_PROVIDER_READINESS_FLOWS.length)
  assert.deepEqual(
    matrix.flows.map((flow) => flow.flow),
    [...PAYMENT_PROVIDER_READINESS_FLOWS]
  )
  for (const flow of matrix.flows) {
    if (flow.sandboxStatus === "USABLE") {
      assert.equal(flow.adapterImplemented, true)
      assert.equal(flow.clientImplemented, true)
      assert.equal(flow.liveStatus, "CERTIFICATION_GATED")
    } else {
      assert.equal(flow.liveStatus, "NOT_AVAILABLE")
      assert.ok(flow.limitation)
    }
  }
}

function usableProviders(flow: PaymentProviderReadinessFlow) {
  return matrices
    .filter((matrix) =>
      matrix.flows.some(
        (item) => item.flow === flow && item.sandboxStatus === "USABLE"
      )
    )
    .map((matrix) => matrix.provider)
}

function adapterOnlyProviders(flow: PaymentProviderReadinessFlow) {
  return matrices
    .filter((matrix) =>
      matrix.flows.some(
        (item) =>
          item.flow === flow &&
          item.adapterImplemented &&
          !item.clientImplemented &&
          item.sandboxStatus === "NOT_AVAILABLE"
      )
    )
    .map((matrix) => matrix.provider)
}

const hostedProviders = [
  "STRIPE",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "SUMUP",
]
assert.deepEqual(usableProviders("HOSTED_WEB_CHECKOUT"), hostedProviders)
assert.deepEqual(usableProviders("HOSTED_MOBILE_CHECKOUT"), hostedProviders)
assert.deepEqual(
  PAYMENT_PROVIDER_CATALOG
    .filter((entry) => entry.hostedCheckoutFallback)
    .map((entry) => entry.provider),
  hostedProviders,
  "the legacy catalog hosted flag must not drift from the executable hosted client flow"
)
assert.deepEqual(usableProviders("EMBEDDED_WEB_CHECKOUT"), hostedProviders)
assert.deepEqual(adapterOnlyProviders("NATIVE_SDK_CHECKOUT"), ["STRIPE"])
assert.deepEqual(usableProviders("SAVED_METHOD_SETUP"), [
  "STRIPE", "REVOLUT", "MOLLIE", "SQUARE", "PAYPAL", "SUMUP",
])
assert.deepEqual(usableProviders("RECURRING_ACQUISITION"), hostedProviders)
assert.deepEqual(usableProviders("RECURRING_CHARGE"), [
  "STRIPE",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "SUMUP",
])
assert.deepEqual(usableProviders("REFUNDS"), [
  "STRIPE", "REVOLUT", "MOLLIE", "SQUARE", "PAYPAL", "SUMUP",
])
assert.deepEqual(usableProviders("PAYMENT_RECONCILIATION"), [
  "STRIPE",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "SUMUP",
])
assert.deepEqual(usableProviders("WEBHOOK_READINESS"), [
  "STRIPE",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "SUMUP",
])
assert.deepEqual(usableProviders("PROVIDER_MANAGED_SUBSCRIPTIONS"), [])

const sumupReadiness = matrices.find((matrix) => matrix.provider === "SUMUP")!
for (const flow of [
  "SAVED_METHOD_SETUP",
  "RECURRING_ACQUISITION",
  "RECURRING_CHARGE",
] as const) {
  assert.match(
    sumupReadiness.flows.find((item) => item.flow === flow)?.limitation || "",
    /SumUp must approve saved-card tokenisation and recurring payments.*real sandbox setup and off-session charge/i,
    `${flow} must disclose SumUp's per-account approval and certification gate`
  )
}

const liveStripe = buildPaymentProviderReadiness({
  provider: "STRIPE",
  adapter: adapters[0],
  liveEnabled: true,
})
assert.equal(
  liveStripe.flows
    .filter((flow) => flow.sandboxStatus === "USABLE")
    .every((flow) => flow.liveStatus === "USABLE"),
  true,
  "the server allowlist is the only thing that changes an implemented flow from certification-gated to live usable"
)

const noAdapter = buildPaymentProviderReadiness({
  provider: "STRIPE",
  adapter: null,
  liveEnabled: true,
})
assert.equal(noAdapter.usableSandboxFlowCount, 0)
assert.equal(noAdapter.flows.every((flow) => flow.liveStatus === "NOT_AVAILABLE"), true)

const providerCheckout = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-checkout-service.ts"),
  "utf8"
)
const mobileCheckout = readFileSync(
  join(process.cwd(), "mobile/src/lib/provider-checkout.ts"),
  "utf8"
)
const bookingPage = readFileSync(
  join(process.cwd(), "src/app/(booking)/[subdomain]/book/page.tsx"),
  "utf8"
)
const settingsPage = readFileSync(
  join(process.cwd(), "src/app/(dashboard)/studio/settings/payment-providers/page.tsx"),
  "utf8"
)
const embeddedCheckout = readFileSync(
  join(
    process.cwd(),
    "src/components/payments/provider-embedded-checkout.tsx"
  ),
  "utf8"
)
const completeRoute = readFileSync(
  join(
    process.cwd(),
    "src/app/api/payments/checkouts/[checkoutId]/complete/route.ts"
  ),
  "utf8"
)

assert.match(providerCheckout, /presentationPreference \|\| "HOSTED_REDIRECT"/)
assert.match(providerCheckout, /session\.presentation\.kind !== "EMBEDDED_WEB"/)
assert.match(mobileCheckout, /checkout\.presentation\?\.kind !== "HOSTED_REDIRECT"/)
assert.match(bookingPage, /checkout\.presentation\?\.kind === "HOSTED_REDIRECT"/)
assert.match(bookingPage, /ProviderEmbeddedCheckout/)
for (const secureProviderField of [
  /PaymentElement/,
  /createCardField/,
  /square\.payments/,
  /createToken/,
  /paypal\.CardFields/,
  /SumUpCard/,
]) {
  assert.match(embeddedCheckout, secureProviderField)
}
assert.doesNotMatch(embeddedCheckout, /name=["'](?:card|cardNumber|cvv|cvc|expiry)/i)
assert.match(embeddedCheckout, /never pass through Current&apos;s servers/)
assert.match(embeddedCheckout, /payments\.applePay/)
assert.match(embeddedCheckout, /payments\.googlePay/)
assert.match(embeddedCheckout, /verifyBuyer/)
assert.match(embeddedCheckout, /checkoutIdentityMatches/)
assert.match(completeRoute, /providerConfirmationToken\.length > 16_384/)
assert.match(completeRoute, /expectedAction: "COMPLETE"/)
assert.doesNotMatch(mobileCheckout, /NATIVE_SDK|EMBEDDED_WEB/)
assert.match(settingsPage, /What each processor can do today/)
assert.match(settingsPage, /Sandbox usable/)
assert.match(settingsPage, /Live certification gated/)
assert.match(settingsPage, /Adapter only/)

console.log("payment provider readiness matrix matches adapters and client presentations")
