import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

const publicBooking = read("src/app/api/booking/[subdomain]/data/route.ts")
const mobileSchedule = read("src/app/api/mobile/schedule/route.ts")
const mobileSession = read("src/app/api/mobile/schedule/[sessionId]/route.ts")
const mobileBook = read("src/app/api/mobile/schedule/book/route.ts")
const routingService = read("src/lib/payments/payment-routing-service.ts")

for (const source of [publicBooking, mobileSchedule, mobileSession, mobileBook]) {
  assert.match(source, /PAYMENT_ROUTE_CANDIDATE_INCLUDE/)
  assert.match(source, /listAvailablePaymentRoutes/)
  assert.match(source, /toPaymentRouteCandidate/)
}

assert.match(routingService, /credentialVersions:\s*\{[\s\S]*?where:\s*\{\s*status:\s*"ACTIVE"\s*\}/)
assert.match(routingService, /expiresAt:\s*true/)
assert.match(routingService, /revokedAt:\s*true/)
assert.match(routingService, /authScheme:\s*true/)
assert.match(
  routingService,
  /paymentProviderAccountHasUsableCredential\(account, now\)/,
  "the locked activation path must reject provider-incompatible credential schemes"
)

assert.match(
  publicBooking,
  /providerLayerConfigured\s*\?\s*availableOnSessionRoutes\.length > 0/,
  "saved-method setup routes alone must not make ordinary checkout look available"
)
assert.match(mobileBook, /providerLayerConfigured && !genericRouteConfigured/)
assert.match(mobileBook, /No backup merchant account was used/)

console.log("provider route read surfaces fail closed")
