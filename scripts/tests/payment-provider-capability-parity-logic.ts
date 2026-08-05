import assert from "node:assert/strict"
import {
  paymentProviderAdapterCapabilityIsExecutable,
  paymentProviderAdapterSupportsManagedSubscriptionLifecycle,
  paymentProviderAdapterSupportsSavedMethodSetup,
  type PaymentProviderAdapter,
} from "../../src/lib/payments/provider-adapter"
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
import { PaymentProviderRegistry } from "../../src/lib/payments/provider-registry"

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

const registry = new PaymentProviderRegistry()
for (const adapter of adapters) registry.register(adapter)

for (const adapter of adapters) {
  for (const capability of adapter.capabilities) {
    const executable = paymentProviderAdapterCapabilityIsExecutable(
      adapter,
      capability
    )
    if (executable) {
      assert.equal(registry.requireCapability(adapter.provider, capability), adapter)
    } else {
      assert.throws(() => registry.requireCapability(adapter.provider, capability))
    }
  }
}

assert.deepEqual(
  adapters
    .filter((adapter) =>
      adapter.capabilities.has("HOSTED_CHECKOUT") &&
      paymentProviderAdapterCapabilityIsExecutable(adapter, "HOSTED_CHECKOUT")
    )
    .map((adapter) => adapter.provider),
  ["STRIPE", "REVOLUT", "MOLLIE", "SQUARE", "CHECKOUT_COM", "SUMUP"]
)

assert.deepEqual(
  adapters
    .filter((adapter) =>
      adapter.capabilities.has("FULL_REFUNDS") &&
      paymentProviderAdapterCapabilityIsExecutable(adapter, "FULL_REFUNDS")
    )
    .map((adapter) => adapter.provider),
  ["STRIPE", "RYFT", "REVOLUT", "MOLLIE", "SQUARE", "CHECKOUT_COM", "ADYEN"]
)

assert.deepEqual(
  adapters
    .filter(paymentProviderAdapterSupportsSavedMethodSetup)
    .map((adapter) => adapter.provider),
  ["STRIPE"],
  "only adapters with a create-and-exact-read setup flow may own replacement-card routes"
)
assert.deepEqual(
  adapters
    .filter(paymentProviderAdapterSupportsManagedSubscriptionLifecycle)
    .map((adapter) => adapter.provider),
  [],
  "provider-managed subscriptions stay unavailable until period-end cancel and resume are verifiable"
)

console.log("provider capability claims match executable adapter contracts")
