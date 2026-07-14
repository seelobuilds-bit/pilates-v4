import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildProviderManualChargePaymentId,
  validateManualChargeRequestId,
} from "../../src/lib/payments/manual-charge"

const request = {
  studioId: "studio_1",
  clientId: "client_1",
  requestId: "request_safe_123",
}
const first = buildProviderManualChargePaymentId(request)
const replay = buildProviderManualChargePaymentId(request)
assert.equal(first, replay, "an HTTP replay must reserve the same local payment")
assert.match(first, /^provider_manual_[a-f0-9]{40}$/)
assert.notEqual(
  first,
  buildProviderManualChargePaymentId({ ...request, requestId: "request_safe_456" }),
  "a deliberate new request must use a different reservation"
)
assert.notEqual(
  first,
  buildProviderManualChargePaymentId({ ...request, purpose: "store-purchase" }),
  "different payment flows must not share a reservation even if a request id is reused"
)
assert.throws(() => validateManualChargeRequestId("short"), /stable requestId/)

const dashboardChargeRoute = readFileSync(
  join(process.cwd(), "src/app/api/studio/stripe/charge/route.ts"),
  "utf8"
)
assert.match(
  dashboardChargeRoute,
  /resolveRyftPaymentAccountRoute\([\s\S]*locationId: input\.locationId/,
  "dashboard off-session charges should resolve Ryft accounts without browser SDK configuration"
)

console.log("Ryft manual charge idempotency logic passed")
