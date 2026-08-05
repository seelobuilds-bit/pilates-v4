import assert from "node:assert/strict"
import type { PaymentProviderAdapter } from "../../src/lib/payments/provider-adapter"
import { PaymentProviderRegistry, PAYMENT_PROVIDER_CATALOG } from "../../src/lib/payments/provider-registry"
import {
  PaymentProviderCapabilityError,
  PaymentProviderConfigurationError,
  assertMinorAmount,
  normalizePaymentCurrency,
  parsePaymentProvider,
  paymentProviderScopeKey,
} from "../../src/lib/payments/provider-types"
import { isLivePaymentProviderEnabled } from "../../src/lib/payments/provider-live-gating"

assert.equal(PAYMENT_PROVIDER_CATALOG.length, 10)
assert.equal(isLivePaymentProviderEnabled("STRIPE", ""), false)
assert.equal(isLivePaymentProviderEnabled("STRIPE", "mollie, stripe"), true)
assert.equal(isLivePaymentProviderEnabled("ADYEN", "stripe,not_a_provider"), false)
assert.equal(
  PAYMENT_PROVIDER_CATALOG.find((entry) => entry.provider === "PAYPAL_BRAINTREE")
    ?.hostedCheckoutFallback,
  false
)
assert.equal(
  PAYMENT_PROVIDER_CATALOG.find((entry) => entry.provider === "PAYPAL_BRAINTREE")
    ?.credentialMode,
  "KEY_PAIR"
)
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
