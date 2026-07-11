import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(relativePath: string) {
  return readFileSync(path.join(repoRoot, relativePath), "utf8")
}

const settingsRoute = readSource("src/app/api/studio/settings/route.ts")
const enforcedRoutes = [
  ["slots", "src/app/api/booking/[subdomain]/slots/route.ts"],
  ["direct booking", "src/app/api/booking/[subdomain]/book/route.ts"],
  ["payment intent", "src/app/api/booking/[subdomain]/create-payment-intent/route.ts"],
  ["waitlist join", "src/app/api/booking/[subdomain]/waitlist/route.ts"],
  ["legacy checkout", "src/app/api/booking/[subdomain]/checkout/route.ts"],
] as const

assert.match(
  settingsRoute,
  /sanitizeStudioBookingFlowConfigInput\(appConfig\.bookingFlowConfig,[\s\S]*status: 400/,
  "invalid nonblank booking start dates should return 400 from studio settings",
)
assert.match(
  settingsRoute,
  /existingValue: currentStudio\.appConfig\?\.bookingFlowConfig/,
  "an older settings page that omits bookingStartDate should preserve the stored value",
)

for (const [label, relativePath] of enforcedRoutes) {
  const source = readSource(relativePath)
  assert.match(source, /getBookingStartDate/, `${label} should read the configured booking start date`)
  assert.match(
    source,
    /is(?:Date|Instant)WithinAdvanceBookingWindow\(\{[\s\S]*bookingStartDate/,
    `${label} should enforce the configured booking start date through the shared booking window`,
  )
}

console.log("Booking start date server enforcement logic passed")
