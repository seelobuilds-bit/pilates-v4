import assert from "node:assert/strict"
import {
  parseProviderHostedOriginConfiguration,
  providerHostedOrigins,
} from "../../src/lib/payments/provider-hosted-origins"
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

assert.throws(
  () => providerHostedOrigins({ provider: "SQUARE", environment: "LIVE", configuration: {} }),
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
assert.match(routingService, /input\.purpose === "ON_SESSION"/)
assert.match(routingService, /providerHostedOrigins\(\{/)
assert.match(routingService, /PAYMENT_ROUTE_PROVIDER_CONFIGURATION_MISSING/)

console.log("provider hosted origin logic passed")
