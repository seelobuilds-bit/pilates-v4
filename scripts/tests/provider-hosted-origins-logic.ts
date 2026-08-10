import assert from "node:assert/strict"
import {
  parseProviderHostedOriginConfiguration,
  providerHostedOrigins,
} from "../../src/lib/payments/provider-hosted-origins"
import { assertHostedCheckoutUrl } from "../../src/lib/payments/checkout-contract"
import { readFileSync } from "node:fs"

assert.deepEqual(
  providerHostedOrigins({ provider: "STRIPE", environment: "LIVE", configuration: {} }),
  ["https://checkout.stripe.com"]
)

const configured = parseProviderHostedOriginConfiguration({
  MOLLIE: {
    SANDBOX: ["https://checkout.example.test", "https://checkout.example.test"],
    LIVE: ["https://payments.example.com"],
  },
})
assert.deepEqual(configured.MOLLIE?.SANDBOX, ["https://checkout.example.test"])
assert.deepEqual(
  providerHostedOrigins({
    provider: "MOLLIE",
    environment: "LIVE",
    configuration: configured,
  }),
  ["https://payments.example.com"]
)

assert.deepEqual(
  providerHostedOrigins({ provider: "SQUARE", environment: "SANDBOX", configuration: {} }),
  ["https://sandbox.square.link", "https://square.link", "https://checkout.square.site"]
)
assert.deepEqual(
  providerHostedOrigins({ provider: "SQUARE", environment: "LIVE", configuration: {} }),
  ["https://square.link", "https://checkout.square.site"]
)
assert.equal(
  assertHostedCheckoutUrl({
    provider: "SQUARE",
    url: "https://sandbox.square.link/u/test-link",
    allowedOrigins: providerHostedOrigins({
      provider: "SQUARE",
      environment: "SANDBOX",
      configuration: {},
    }),
  }),
  "https://sandbox.square.link/u/test-link"
)
assert.throws(
  () =>
    assertHostedCheckoutUrl({
      provider: "SQUARE",
      url: "https://sandbox.square.link/u/test-link",
      allowedOrigins: providerHostedOrigins({
        provider: "SQUARE",
        environment: "LIVE",
        configuration: {},
      }),
    }),
  /not allow-listed/
)
assert.deepEqual(
  providerHostedOrigins({ provider: "REVOLUT", environment: "SANDBOX", configuration: {} }),
  ["https://sandbox-checkout.revolut.com", "https://checkout.revolut.com"],
  "Revolut sandbox checkout links must pass the exact hosted-origin allow-list"
)
assert.deepEqual(
  providerHostedOrigins({ provider: "REVOLUT", environment: "LIVE", configuration: {} }),
  ["https://checkout.revolut.com"],
  "the sandbox checkout origin must never be accepted for live Revolut traffic"
)
assert.equal(
  assertHostedCheckoutUrl({
    provider: "REVOLUT",
    url: "https://sandbox-checkout.revolut.com/payment-link/test-token",
    allowedOrigins: providerHostedOrigins({
      provider: "REVOLUT",
      environment: "SANDBOX",
      configuration: {},
    }),
  }),
  "https://sandbox-checkout.revolut.com/payment-link/test-token"
)
assert.throws(
  () =>
    assertHostedCheckoutUrl({
      provider: "REVOLUT",
      url: "https://sandbox-checkout.revolut.com/payment-link/test-token",
      allowedOrigins: providerHostedOrigins({
        provider: "REVOLUT",
        environment: "LIVE",
        configuration: {},
      }),
    }),
  /not allow-listed/
)
assert.throws(
  () => providerHostedOrigins({ provider: "ADYEN", environment: "LIVE", configuration: {} }),
  /No hosted checkout origin/
)
assert.throws(
  () => parseProviderHostedOriginConfiguration({ STRIPE: { LIVE: ["http://checkout.stripe.com"] } }),
  /HTTPS origins/
)
assert.throws(
  () => parseProviderHostedOriginConfiguration({ STRIPE: { LIVE: ["https://checkout.stripe.com/path"] } }),
  /without paths/
)
assert.throws(
  () => parseProviderHostedOriginConfiguration({ UNKNOWN: { LIVE: ["https://example.com"] } }),
  /Unknown hosted checkout provider/
)

const routingService = readFileSync(
  "src/lib/payments/payment-routing-service.ts",
  "utf8"
)
assert.match(routingService, /purposes\.includes\("ON_SESSION"\)/)
assert.match(routingService, /providerHostedOrigins\(\{/)
assert.match(routingService, /PAYMENT_ROUTE_PROVIDER_CONFIGURATION_MISSING/)

console.log("provider hosted origin logic passed")
