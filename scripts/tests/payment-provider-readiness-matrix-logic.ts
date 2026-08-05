import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { PaymentProviderAdapter } from "../../src/lib/payments/provider-adapter"
import { AdyenPaymentProviderAdapter } from "../../src/lib/payments/adapters/adyen"
import { BraintreePaymentProviderAdapter } from "../../src/lib/payments/adapters/braintree"
import { CheckoutComPaymentProviderAdapter } from "../../src/lib/payments/adapters/checkout-com"
import { MolliePaymentProviderAdapter } from "../../src/lib/payments/adapters/mollie"
import { RevolutPaymentProviderAdapter } from "../../src/lib/payments/adapters/revolut"
import { RyftPaymentProviderAdapter } from "../../src/lib/payments/adapters/ryft"
import { SquarePaymentProviderAdapter } from "../../src/lib/payments/adapters/square"
import { StripePaymentProviderAdapter } from "../../src/lib/payments/adapters/stripe"
import { SumUpPaymentProviderAdapter } from "../../src/lib/payments/adapters/sumup"
import { WorldpayPaymentProviderAdapter } from "../../src/lib/payments/adapters/worldpay"
import {
  buildPaymentProviderReadiness,
  PAYMENT_PROVIDER_READINESS_FLOWS,
  type PaymentProviderReadinessFlow,
} from "../../src/lib/payments/provider-readiness"
import { PAYMENT_PROVIDER_CATALOG } from "../../src/lib/payments/provider-registry"

const adapters: PaymentProviderAdapter[] = [
  new StripePaymentProviderAdapter(),
  new RyftPaymentProviderAdapter(),
  new RevolutPaymentProviderAdapter(),
  new MolliePaymentProviderAdapter(),
  new SquarePaymentProviderAdapter(),
  new BraintreePaymentProviderAdapter(),
  new CheckoutComPaymentProviderAdapter(),
  new AdyenPaymentProviderAdapter(),
  new WorldpayPaymentProviderAdapter(),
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
  "CHECKOUT_COM",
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
assert.deepEqual(adapterOnlyProviders("EMBEDDED_WEB_CHECKOUT"), ["STRIPE", "RYFT"])
assert.deepEqual(adapterOnlyProviders("NATIVE_SDK_CHECKOUT"), ["STRIPE", "RYFT"])
assert.deepEqual(usableProviders("SAVED_METHOD_SETUP"), ["STRIPE"])
assert.deepEqual(usableProviders("RECURRING_ACQUISITION"), ["STRIPE"])
assert.deepEqual(usableProviders("RECURRING_CHARGE"), [
  "STRIPE",
  "RYFT",
  "REVOLUT",
  "SQUARE",
  "PAYPAL_BRAINTREE",
  "CHECKOUT_COM",
  "SUMUP",
])
assert.deepEqual(usableProviders("REFUNDS"), [
  "STRIPE",
  "RYFT",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "CHECKOUT_COM",
  "ADYEN",
])
assert.deepEqual(usableProviders("PAYMENT_RECONCILIATION"), [
  "STRIPE",
  "RYFT",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "SUMUP",
])
assert.deepEqual(usableProviders("WEBHOOK_READINESS"), [
  "STRIPE",
  "RYFT",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL_BRAINTREE",
  "CHECKOUT_COM",
  "ADYEN",
  "SUMUP",
])
assert.deepEqual(usableProviders("PROVIDER_MANAGED_SUBSCRIPTIONS"), [])
const braintreeWebhookReadiness = matrices
  .find((matrix) => matrix.provider === "PAYPAL_BRAINTREE")
  ?.flows.find((flow) => flow.flow === "WEBHOOK_READINESS")
assert.equal(braintreeWebhookReadiness?.sandboxStatus, "USABLE")
assert.match(braintreeWebhookReadiness?.limitation || "", /public\/private key pair/)
assert.match(braintreeWebhookReadiness?.limitation || "", /OAuth credentials are not accepted/)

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

assert.match(providerCheckout, /presentationPreference: "HOSTED_REDIRECT"/)
assert.match(providerCheckout, /session\.presentation\.kind !== "HOSTED_REDIRECT"/)
assert.match(mobileCheckout, /checkout\.presentation\?\.kind !== "HOSTED_REDIRECT"/)
assert.match(bookingPage, /checkout\.presentation\?\.kind === "HOSTED_REDIRECT"/)
assert.doesNotMatch(mobileCheckout, /NATIVE_SDK|EMBEDDED_WEB/)
assert.match(settingsPage, /What each processor can do today/)
assert.match(settingsPage, /Sandbox usable/)
assert.match(settingsPage, /Live certification gated/)
assert.match(settingsPage, /Adapter only/)

console.log("payment provider readiness matrix matches adapters and client presentations")
