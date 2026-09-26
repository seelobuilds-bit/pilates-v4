import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Pre-release safety fixes (26 September 2026, after the whole-release checks): the app's credit
// catalogue matches what the server sells, events in the live apps go straight to the web event
// checkout, and editing a class can't point it at another studio's teacher or location.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// Resolve the Next.js "@/" alias so the real helpers load under ts-node.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  const resolvedRequest = request.startsWith("@/") ? join(root, "src", request.slice(2)) : request
  return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}

/* eslint-disable @typescript-eslint/no-require-imports */
const creditPrice = require("../../src/lib/standard-credit-price") as typeof import("../../src/lib/standard-credit-price")
const eventAction = require("../../src/lib/mobile-event-booking-action") as typeof import("../../src/lib/mobile-event-booking-action")
/* eslint-enable @typescript-eslint/no-require-imports */

// ---------------------------------------------------------------------------------------------
// 1. The app's "buy credits" catalogue offers what create-credit-purchase-intent sells.
const session = (id: string, locationId: string, classTypeId: string, bookingFlowConfig: unknown = null) => ({
  id,
  location: { id: locationId },
  classType: { id: classTypeId, bookingFlowConfig },
})
const retreat = { event: { isEvent: true, showOnBookingPage: true } }
const catalogueSessions = [
  session("a1", "loc_a", "ct_reformer"),
  session("a2", "loc_a", "ct_private"),
  session("a3", "loc_a", "ct_retreat", retreat),
  session("b1", "loc_b", "ct_reformer"),
  session("b2", "loc_b", "ct_mat"),
  session("b3", "loc_b", "ct_retreat", retreat),
  session("c1", "loc_c", "ct_mat"),
  session("c2", "loc_c", "ct_tower"),
]
const standard = new Map([
  ["loc_a", "ct_reformer"],
  // loc_b: no standard class type (nothing paid scheduled soon): every non-event class, as before.
  ["loc_c", "ct_missing"], // a standard class type that isn't in the catalogue: as before too.
])
assert.deepEqual(
  creditPrice.selectCreditCatalogSessions(catalogueSessions, standard).map((entry) => entry.id),
  ["a1", "b1", "b2", "c1", "c2"],
  "only the standard class type where there is one, never an event"
)
assert.deepEqual(creditPrice.selectCreditCatalogSessions([session("x", "loc_x", "ct_retreat", retreat)], new Map()), [], "an event-only location offers no credits")
const mobileSchedule = read("src/app/api/mobile/schedule/route.ts")
assert.match(mobileSchedule, /const standardCreditClassTypes = await resolveStandardCreditClassTypes\(\{\n\s+studioId: studio\.id,\n\s+bookingFlowConfig: settings\?\.bookingFlowConfig,\n\s+locations: catalogLocations,/)
assert.match(mobileSchedule, /const creditCatalogSessions = selectCreditCatalogSessions\(catalogSessions, standardCreditClassTypes\)/)
assert.match(mobileSchedule, /for \(const session of creditCatalogSessions\) \{\n\s+const options = mobileBookingOptions\(/, "catalogue entries are built from the standard class type only")

// ---------------------------------------------------------------------------------------------
// 2. Events in the apps (including the versions already in the stores).
const creditAction = {
  availableCredits: 4,
  futureMembershipCreditAvailable: true,
  futureMembershipPlanId: "plan_1",
  canBook: true,
  canCheckoutOnWeb: false,
  canCheckoutInApp: false,
  bookingActionLabel: "Book with 1 credit",
  bookingActionDescription: "4 class credits available. This booking will use 1 credit.",
}
assert.deepEqual(eventAction.applyEventToMobileBookingAction(creditAction, { isEvent: false, creditsCanPay: false, open: true }), creditAction, "normal classes unchanged")
const noCreditEvent = eventAction.applyEventToMobileBookingAction({ ...creditAction, availableCredits: 0 }, { isEvent: true, creditsCanPay: false, open: true })
assert.equal(noCreditEvent.canBook, false, "never booked in the app")
assert.equal(noCreditEvent.canCheckoutOnWeb, true, "straight to the web event checkout")
assert.equal(noCreditEvent.canCheckoutInApp, false)
assert.equal(noCreditEvent.futureMembershipPlanId, null)
assert.equal(noCreditEvent.bookingActionLabel, eventAction.EVENT_BOOKING_ACTION_LABEL)
assert.equal("availableCredits" in JSON.parse(JSON.stringify(noCreditEvent)), false, "no credits line (\"0 credits at …\") in the apps")
const creditEvent = eventAction.applyEventToMobileBookingAction(creditAction, { isEvent: true, creditsCanPay: true, open: true })
assert.deepEqual([creditEvent.canBook, creditEvent.canCheckoutOnWeb, creditEvent.availableCredits], [false, true, 4], "credits allowed: the balance still shows, booking still on the web")
const closedEvent = eventAction.applyEventToMobileBookingAction(creditAction, { isEvent: true, creditsCanPay: false, open: false })
assert.deepEqual([closedEvent.canBook, closedEvent.canCheckoutOnWeb, closedEvent.bookingActionLabel], [false, false, null], "a full, past or booked event offers nothing to book")
const mobileDetail = read("src/app/api/mobile/schedule/[sessionId]/route.ts")
assert.match(mobileSchedule, /isEvent: params\.isEvent === true,\n\s+creditsCanPay: params\.eventCreditsCanPay === true,\n\s+open: classStartsInFuture && remainingSpots > 0 && !hasActiveBooking,/)
assert.match(mobileSchedule, /isEvent: event\.isEvent,\n\s+eventCreditsCanPay: event\.creditsCanPay,/)
assert.match(mobileDetail, /isEvent: params\.isEvent === true,\n\s+creditsCanPay: params\.eventCreditsCanPay === true,\n\s+open: params\.classStartsInFuture && params\.remainingSpots > 0 && !params\.hasActiveBooking,/)
assert.match(mobileDetail, /isEvent: event\.isEvent,\n\s+eventCreditsCanPay: event\.creditsCanPay,/)
// How the apps read these fields: both show the credits line only when availableCredits is present,
// and book on the web when canBook is false and canCheckoutOnWeb is true.
assert.match(read("mobile/src/components/client-bookings.tsx"), /item\.availableCredits !== undefined && <Text/)
assert.match(read("mobile/src/lib/client-booking.ts"), /item\.canBook === true &&/)
assert.match(read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift"), /if let availableCredits = card\.availableCredits \{/)
assert.match(read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveScreenStores.swift"), /\$0\.canCheckoutOnWeb == true \|\|/)

// ---------------------------------------------------------------------------------------------
// 3. Editing a class can't use another studio's teacher or location (security S4).
const schedulePatch = read("src/app/api/studio/schedule/[classId]/route.ts")
const patchStart = schedulePatch.indexOf("export async function PATCH(")
const patchBody = schedulePatch.slice(patchStart, schedulePatch.indexOf("export async function", patchStart + 10))
assert.match(patchBody, /await db\.teacher\.findFirst\(\{ where: \{ id: teacherId, studioId \}, select: \{ id: true \} \}\)/, "the teacher is looked up within the owner's studio")
assert.match(patchBody, /if \(!teacher\) \{\n\s+return NextResponse\.json\(\{ error: "Teacher not found" \}, \{ status: 400 \}\)/)
assert.match(patchBody, /if \(locationId && !nextLocation\) \{\n\s+return NextResponse\.json\(\{ error: "Location not found" \}, \{ status: 400 \}\)/)
assert.match(patchBody, /where: \{ id: locationId, studioId \},/)
assert.ok(patchBody.indexOf('"Teacher not found"') < patchBody.indexOf("tx.classSession.update("), "checked before the class is changed")
assert.ok(patchBody.indexOf('"Location not found"') < patchBody.indexOf("tx.classSession.update("))

console.log("PASS: pre-release booking fixes (credit catalogue, events in the apps, class edit scoping)")
