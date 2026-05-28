import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const repoRoot = process.cwd()

function read(relativePath: string) {
  return readFileSync(join(repoRoot, relativePath), "utf8")
}

function run() {
  const scheduleRoute = read("src/app/api/mobile/schedule/route.ts")
  assert.match(scheduleRoute, /function resolveClientBookingAction/)
  assert.match(scheduleRoute, /availableCredits: params\.clientCredits/)
  assert.match(scheduleRoute, /canBook && isPaidClass \? "Use 1 credit"/)
  assert.match(scheduleRoute, /No class credits available\. Continue to web checkout/)
  assert.match(scheduleRoute, /getClientCreditSummary/)
  assert.match(scheduleRoute, /creditByLocation/)

  const scheduleDetailRoute = read("src/app/api/mobile/schedule/[sessionId]/route.ts")
  assert.match(scheduleDetailRoute, /function resolveClientBookingAction/)
  assert.match(scheduleDetailRoute, /availableCredits: params\.clientCredits/)
  assert.match(scheduleDetailRoute, /canBook && isPaidClass \? "Use 1 credit"/)
  assert.match(scheduleDetailRoute, /getClientCreditBalance/)

  const scheduleListScreen = read("mobile/app/(app)/schedule.tsx")
  assert.match(scheduleListScreen, /item\.bookingActionDescription/)
  assert.match(scheduleListScreen, /item\.canBook \?/)
  assert.match(scheduleListScreen, /item\.canCheckoutOnWeb \?/)
  assert.doesNotMatch(scheduleListScreen, /isPaidClass \? \(/)

  const scheduleDetailScreen = read("mobile/app/(app)/schedule/[sessionId].tsx")
  assert.match(scheduleDetailScreen, /data\.canCheckoutOnWeb && !data\.canBook/)
  assert.match(scheduleDetailScreen, /Credits available/)
  assert.match(scheduleDetailScreen, /data\.bookingActionLabel/)

  const mobileTypes = read("mobile/src/types/mobile.ts")
  assert.match(mobileTypes, /availableCredits\?: number/)
  assert.match(mobileTypes, /bookingActionLabel\?: string \| null/)
  assert.match(mobileTypes, /bookingActionDescription\?: string \| null/)

  console.log("Mobile schedule credit booking logic passed")
}

run()
