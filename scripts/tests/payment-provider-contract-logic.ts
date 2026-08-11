import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { join } from "node:path"
import type { PaymentProviderAdapter } from "../../src/lib/payments/provider-adapter"
import {
  PaymentProviderRegistry,
  PAYMENT_PROVIDER_CATALOG,
  paymentProviderCatalogAcceptsAuthScheme,
} from "../../src/lib/payments/provider-registry"
import {
  PaymentProviderCapabilityError,
  PaymentProviderConfigurationError,
  assertMinorAmount,
  normalizePaymentCurrency,
  parsePaymentProvider,
  paymentProviderScopeKey,
} from "../../src/lib/payments/provider-types"
import { isLivePaymentProviderEnabled } from "../../src/lib/payments/provider-live-gating"
import { PROVIDER_HTTP_TIMEOUT_MS } from "../../src/lib/payments/adapters/http"

assert.equal(
  PROVIDER_HTTP_TIMEOUT_MS,
  12_000,
  "one stalled processor request must stop before the scheduled worker's 60-second deadline"
)

assert.deepEqual(
  PAYMENT_PROVIDER_CATALOG.map((entry) => entry.provider),
  ["STRIPE", "REVOLUT", "MOLLIE", "SQUARE", "PAYPAL", "SUMUP"]
)
assert.equal(isLivePaymentProviderEnabled("STRIPE", ""), false)
assert.equal(isLivePaymentProviderEnabled("STRIPE", "mollie, stripe"), true)
assert.equal(isLivePaymentProviderEnabled("ADYEN", "stripe,not_a_provider"), false)
assert.equal(
  PAYMENT_PROVIDER_CATALOG.find((entry) => entry.provider === "STRIPE")
    ?.credentialMode,
  "API_KEY",
  "Stripe onboarding must not offer an unrefreshed OAuth token path"
)
assert.equal(
  PAYMENT_PROVIDER_CATALOG.find((entry) => entry.provider === "MOLLIE")
    ?.credentialMode,
  "API_KEY",
  "Mollie onboarding must not offer a one-hour OAuth token without refresh"
)
assert.equal(
  PAYMENT_PROVIDER_CATALOG.find((entry) => entry.provider === "PAYPAL")
    ?.credentialMode,
  "KEY_PAIR"
)
assert.equal(
  PAYMENT_PROVIDER_CATALOG.find((entry) => entry.provider === "SUMUP")
    ?.credentialMode,
  "OAUTH_OR_API_KEY",
  "SumUp must accept studio-owned API keys while retaining delegated OAuth"
)
assert.equal(
  PAYMENT_PROVIDER_CATALOG.some((entry) => entry.provider === "RYFT"),
  false
)
assert.equal(paymentProviderCatalogAcceptsAuthScheme("STRIPE", "API_KEY"), true)
assert.equal(paymentProviderCatalogAcceptsAuthScheme("STRIPE", "OAUTH2"), false)
assert.equal(paymentProviderCatalogAcceptsAuthScheme("MOLLIE", "OAUTH2"), false)
assert.equal(paymentProviderCatalogAcceptsAuthScheme("SQUARE", "OAUTH2"), true)
assert.equal(paymentProviderCatalogAcceptsAuthScheme("SUMUP", "API_KEY"), true)
assert.equal(paymentProviderCatalogAcceptsAuthScheme("SUMUP", "OAUTH2"), true)
assert.equal(paymentProviderCatalogAcceptsAuthScheme("RYFT", "API_KEY"), false)
for (const retiredAdapter of ["ryft", "braintree", "checkout-com", "adyen", "worldpay"]) {
  assert.equal(
    existsSync(join(process.cwd(), `src/lib/payments/adapters/${retiredAdapter}.ts`)),
    false,
    `${retiredAdapter} must not retain an executable adapter after removal`
  )
}
assert.equal(parsePaymentProvider(" stripe "), "STRIPE")
assert.equal(parsePaymentProvider("checkout_com"), "CHECKOUT_COM")
assert.throws(() => parsePaymentProvider("unknown"), PaymentProviderConfigurationError)
assert.equal(paymentProviderScopeKey({ provider: "MOLLIE", accountScopeId: " merchant-1 " }), "MOLLIE:merchant-1")
assert.equal(normalizePaymentCurrency("EUR"), "eur")
assert.equal(assertMinorAmount(1299), 1299)
assert.throws(() => assertMinorAmount(12.99), PaymentProviderConfigurationError)
assert.throws(() => assertMinorAmount(-1), PaymentProviderConfigurationError)

const stripeAdapter: PaymentProviderAdapter = {
  provider: "STRIPE",
  capabilities: new Set(["PAYMENTS", "FULL_REFUNDS"]),
  refundSettlementObservation: "RECONCILIATION",
  async inspectAccount() {
    return {
      valid: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      merchantId: "acct_test",
      businessName: "Test studio",
      country: "IE",
      defaultCurrency: "eur",
      problems: [],
      capabilities: ["PAYMENTS", "FULL_REFUNDS"],
    }
  },
  async chargeSavedPaymentMethod() {
    throw new Error("not called")
  },
  async createRefund() {
    throw new Error("not called")
  },
  async reconcile() {
    return { payments: [], refunds: [], nextCursor: null }
  },
}

const registry = new PaymentProviderRegistry().register(stripeAdapter)
assert.equal(registry.get("STRIPE"), stripeAdapter)
assert.equal(registry.requireCapability("STRIPE", "PAYMENTS"), stripeAdapter)
assert.throws(
  () => registry.requireCapability("STRIPE", "OFF_SESSION_PAYMENTS"),
  PaymentProviderCapabilityError
)
assert.throws(() => registry.get("RYFT"), /not configured/)
assert.throws(() => registry.register(stripeAdapter), /already registered/)

console.log("provider contract and registry logic passed")
