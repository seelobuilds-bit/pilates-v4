import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { providerCheckoutAbandonmentDecision } from "../../src/lib/payments/payment-operation-service"

assert.equal(
  providerCheckoutAbandonmentDecision({
    operationType: "CREATE_PAYMENT",
    operationStatus: "REQUIRES_ACTION",
    paymentId: "payment_1",
  }),
  "ABANDON"
)

for (const operationStatus of [
  "RESERVED",
  "IN_PROGRESS",
  "OUTCOME_UNKNOWN",
  "SUCCEEDED",
  "TERMINAL_FAILED",
  "CANCELED",
]) {
  assert.equal(
    providerCheckoutAbandonmentDecision({
      operationType: "CREATE_PAYMENT",
      operationStatus,
      paymentId: "payment_1",
    }),
    "PRESERVE",
    `${operationStatus} must never be changed by browser abandonment`
  )
}

assert.equal(
  providerCheckoutAbandonmentDecision({
    operationType: "SETUP_PAYMENT_METHOD",
    operationStatus: "REQUIRES_ACTION",
    paymentId: null,
  }),
  "NOT_A_CHECKOUT"
)

const repoRoot = path.resolve(__dirname, "../..")
const worker = fs.readFileSync(
  path.join(repoRoot, "src/lib/payments/provider-webhook-worker.ts"),
  "utf8"
)
assert.match(
  worker,
  /locallyTerminalBeforeCanonicalRead[\s\S]*result\.status !== "SUCCEEDED"/
)
assert.match(
  worker,
  /Never capture or otherwise advance a payment after the customer abandoned/
)

const client = fs.readFileSync(
  path.join(repoRoot, "src/components/payments/provider-embedded-checkout.tsx"),
  "utf8"
)
assert.match(client, /await abandonProviderCheckout\(checkout\)/)
assert.match(client, /current\.status !== "CANCELED"/)
assert.match(
  client,
  /Mollie requires its component to be unmounted[\s\S]*useLayoutEffect\(\(\) => \{/
)
assert.match(client, /presentation: "HOSTED_REDIRECT"/)
assert.match(client, /Apple Pay, Google Pay or another payment method/)
const abandonRoute = fs.readFileSync(
  path.join(repoRoot, "src/app/api/payments/checkouts/[checkoutId]/abandon/route.ts"),
  "utf8"
)
assert.match(
  abandonRoute,
  /body\?\.presentation === "HOSTED_REDIRECT"[\s\S]*switchEmbeddedToHosted/
)

console.log("provider checkout abandonment logic passed")
