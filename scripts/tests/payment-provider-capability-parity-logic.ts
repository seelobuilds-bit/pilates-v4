import assert from "node:assert/strict"
import {
  completeApprovedProviderCheckout,
  paymentProviderAdapterCapabilityIsExecutable,
  paymentProviderAdapterSupportsManagedSubscriptionLifecycle,
  paymentProviderAdapterSupportsSavedMethodSetup,
  paymentProviderSetupConfirmationToken,
  resolveProviderPaymentMethodSetup,
  type PaymentProviderAdapter,
} from "../../src/lib/payments/provider-adapter"
import { MolliePaymentProviderAdapter } from "../../src/lib/payments/adapters/mollie"
import { PayPalPaymentProviderAdapter } from "../../src/lib/payments/adapters/paypal"
import { RevolutPaymentProviderAdapter } from "../../src/lib/payments/adapters/revolut"
import { SquarePaymentProviderAdapter } from "../../src/lib/payments/adapters/square"
import { StripePaymentProviderAdapter } from "../../src/lib/payments/adapters/stripe"
import { SumUpPaymentProviderAdapter } from "../../src/lib/payments/adapters/sumup"
import { PaymentProviderRegistry } from "../../src/lib/payments/provider-registry"

async function main() {
const adapters: PaymentProviderAdapter[] = [
  new StripePaymentProviderAdapter(),
  new RevolutPaymentProviderAdapter(),
  new MolliePaymentProviderAdapter(),
  new SquarePaymentProviderAdapter(),
  new PayPalPaymentProviderAdapter(),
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
  ["STRIPE", "REVOLUT", "MOLLIE", "SQUARE", "PAYPAL", "SUMUP"]
)
const paypal = adapters.find((adapter) => adapter.provider === "PAYPAL")!
const square = adapters.find((adapter) => adapter.provider === "SQUARE")!
assert.equal(
  paymentProviderSetupConfirmationToken({
    adapter: paypal,
    providerSetupId: "setup_paypal_1",
  }),
  "setup_paypal_1",
  "PayPal background recovery may finish only its exact immutable setup id"
)
assert.equal(
  paymentProviderSetupConfirmationToken({
    adapter: square,
    providerSetupId: "setup_square_1",
  }),
  null,
  "adapters without an explicit recovery guarantee must stay read-only"
)
assert.equal(
  paymentProviderSetupConfirmationToken({
    adapter: square,
    providerSetupId: "setup_square_1",
    providerConfirmationToken: "browser_token_1",
  }),
  "browser_token_1"
)

const setupRequest = {
  localClientId: "client_1",
  providerCustomerId: "customer_1",
  currency: "eur",
  usage: "RECURRING" as const,
  idempotencyKey: "setup_operation_1",
  returnUrl: "https://staging.example.com/account",
  consentVersion: 1,
  consentTextHash: "a".repeat(64),
  metadata: {},
}
let completedWith: string | null = null
let canonicalReads = 0
const recoveringAdapter: PaymentProviderAdapter = {
  provider: "PAYPAL",
  capabilities: new Set(),
  paymentMethodSetupRecoveryToken: "PROVIDER_SETUP_ID",
  async inspectAccount() {
    throw new Error("not used")
  },
  async completePaymentMethodSetup(_context, providerSetupId, token) {
    completedWith = token
    return {
      providerSetupId,
      status: "SUCCEEDED",
      providerCustomerId: "customer_1",
      providerMandateId: "mandate_1",
      usage: "RECURRING",
      paymentMethod: null,
      metadata: {},
    }
  },
  async retrievePaymentMethodSetup() {
    canonicalReads += 1
    throw new Error("must not use read-only fallback")
  },
}
await resolveProviderPaymentMethodSetup({
  adapter: recoveringAdapter,
  context: {} as never,
  providerSetupId: "setup_paypal_1",
  request: setupRequest,
})
assert.equal(completedWith, "setup_paypal_1")
assert.equal(canonicalReads, 0)

const readOnlyAdapter: PaymentProviderAdapter = {
  provider: "SQUARE",
  capabilities: new Set(),
  async inspectAccount() {
    throw new Error("not used")
  },
  async retrievePaymentMethodSetup(_context, providerSetupId) {
    canonicalReads += 1
    return {
      providerSetupId,
      status: "REQUIRES_ACTION",
      providerCustomerId: null,
      providerMandateId: null,
      usage: null,
      paymentMethod: null,
      metadata: {},
    }
  },
}
await resolveProviderPaymentMethodSetup({
  adapter: readOnlyAdapter,
  context: {} as never,
  providerSetupId: "setup_square_1",
  request: setupRequest,
})
assert.equal(canonicalReads, 1)

const approvedPayment = {
  provider: "PAYPAL" as const,
  accountScopeId: "paypal_client_1",
  providerPaymentId: "paypal_order_1",
  providerChargeId: null,
  status: "REQUIRES_ACTION" as const,
  amountMinor: 2500,
  currency: "EUR",
  rawReference: { completionReady: true },
}
let checkoutCompletions = 0
const approvedRecoveryAdapter: PaymentProviderAdapter = {
  provider: "PAYPAL",
  capabilities: new Set(),
  approvedCheckoutRecovery: "IDEMPOTENT_COMPLETION",
  async inspectAccount() {
    throw new Error("not used")
  },
  async completeCheckoutPayment(_context, providerPaymentId, idempotencyKey) {
    checkoutCompletions += 1
    assert.equal(providerPaymentId, "paypal_order_1")
    assert.equal(idempotencyKey, "operation_1")
    return { ...approvedPayment, status: "SUCCEEDED" }
  },
}
const recoveredPayment = await completeApprovedProviderCheckout({
  adapter: approvedRecoveryAdapter,
  context: {} as never,
  providerPaymentId: "paypal_order_1",
  idempotencyKey: "operation_1",
  result: approvedPayment,
})
assert.equal(recoveredPayment.status, "SUCCEEDED")
assert.equal(checkoutCompletions, 1)

const backgroundReadOnlyAdapter: PaymentProviderAdapter = {
  ...approvedRecoveryAdapter,
  provider: "SQUARE",
  approvedCheckoutRecovery: undefined,
}
const unchangedPayment = await completeApprovedProviderCheckout({
  adapter: backgroundReadOnlyAdapter,
  context: {} as never,
  providerPaymentId: "paypal_order_1",
  idempotencyKey: "operation_1",
  result: approvedPayment,
})
assert.equal(unchangedPayment, approvedPayment)
assert.equal(checkoutCompletions, 1)

assert.deepEqual(
  adapters
    .filter((adapter) =>
      adapter.capabilities.has("FULL_REFUNDS") &&
      paymentProviderAdapterCapabilityIsExecutable(adapter, "FULL_REFUNDS")
    )
    .map((adapter) => adapter.provider),
  ["STRIPE", "REVOLUT", "MOLLIE", "SQUARE", "PAYPAL", "SUMUP"]
)

assert.deepEqual(
  adapters
    .filter(paymentProviderAdapterSupportsSavedMethodSetup)
    .map((adapter) => adapter.provider),
  ["STRIPE", "REVOLUT", "MOLLIE", "SQUARE", "PAYPAL", "SUMUP"],
  "only adapters with a create-and-exact-read setup flow may own replacement-card routes"
)
assert.deepEqual(
  adapters
    .filter(paymentProviderAdapterSupportsManagedSubscriptionLifecycle)
    .map((adapter) => adapter.provider),
  [],
  "provider-managed subscriptions stay unavailable until period-end cancel and resume are verifiable"
)

}

void main().then(() =>
  console.log("provider capability claims match executable adapter contracts")
)
