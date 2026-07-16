import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

function read(relativePath: string) {
  return readFileSync(join(process.cwd(), relativePath), "utf8")
}

function assertResolutionPrecedesBalance(
  source: string,
  startAt: number,
  balanceMarker: string,
  label: string,
  resolutionMarker = "futureMembershipReservation = await resolveFutureMembershipBookingReservation"
) {
  const futureResolution = source.indexOf(
    resolutionMarker,
    startAt
  )
  const currentBalance = source.indexOf(balanceMarker, futureResolution)
  assert.ok(
    futureResolution >= startAt && currentBalance > futureResolution,
    `${label} must resolve a future membership before considering current manual credits`
  )
  return currentBalance
}

const webRoute = read("src/app/api/booking/[subdomain]/book/route.ts")
assertResolutionPrecedesBalance(
  webRoute,
  webRoute.indexOf("let futureMembershipReservation"),
  "const creditBalance = await getClientCreditBalance",
  "web booking",
  "await resolveFutureMembershipBookingReservation"
)
assert.match(
  webRoute,
  /if \(futureMembershipReservation\) \{[\s\S]*remainingFutureCredits < totalBookedSeats[\s\S]*\} else if \(creditBalance < totalBookedSeats\)/,
  "multi-seat web booking must validate the chosen future interval as one atomic source"
)
assert.match(
  webRoute,
  /if \(shouldUseCredit && !futureMembershipReservation\)/,
  "a future reservation must not consume or auto-renew a current manual-credit pack"
)
assert.match(
  webRoute,
  /for \(const session of orderedClassSessions\)[\s\S]*resolveFutureMembershipBookingReservation[\s\S]*resolvedFutureReservations\.length !== orderedClassSessions\.length/,
  "every class in a multi-class cart must resolve against the same future-credit decision"
)
assert.match(
  webRoute,
  /reservation\.planId === firstReservation\.planId[\s\S]*reservation\.intervalStart\.getTime\(\) === firstReservation\.intervalStart\.getTime\(\)[\s\S]*reservation\.intervalEnd\.getTime\(\) === firstReservation\.intervalEnd\.getTime\(\)/,
  "multi-class carts must not share one reservation across different membership intervals"
)

const bookingPlans = read("src/lib/client-booking-plans.ts")
assert.match(
  bookingPlans,
  /const bookedClass = await tx\.booking\.findUnique[\s\S]*bookedClass\.classSession\.startTime < input\.reservation\.intervalStart[\s\S]*bookedClass\.classSession\.startTime >= input\.reservation\.intervalEnd[\s\S]*outside the reserved membership period/,
  "the reservation writer must independently reject an out-of-interval class"
)

const mobileRoute = read("src/app/api/mobile/schedule/book/route.ts")
assert.doesNotMatch(
  mobileRoute,
  /body\?\.useCredit === true && availableCredits <= 0/,
  "mobile preview must consider the future membership even when goodwill credits exist"
)

const mobileNewBookingStart = mobileRoute.indexOf(
  "const bookingDecision = await db.$transaction"
)
const currentBalance = assertResolutionPrecedesBalance(
  mobileRoute,
  mobileNewBookingStart,
  "const currentCredits = await getClientCreditBalance",
  "mobile new booking"
)
const nextNoCredit = mobileRoute.indexOf(
  "if (!futureMembershipReservation && currentCredits <= 0)",
  currentBalance
)
assert.ok(
  nextNoCredit > currentBalance,
  "mobile booking may reject current balance only after the future reservation check"
)

assert.doesNotMatch(
  mobileRoute,
  /reactivationDecision|reactivationData|mobile_booking_reactivated|Booking reactivated/,
  "mobile rebooking must not reactivate a cancelled or no-show booking"
)
assert.doesNotMatch(
  mobileRoute,
  /tx\.booking\.update\(\{\s*where: \{ id: existingBooking\.id \}/,
  "mobile rebooking must not reuse the old booking id"
)
const mobilePostStart = mobileRoute.indexOf("export async function POST")
const activeBookingLookup = mobileRoute.indexOf(
  "const existingBooking = await db.booking.findFirst",
  mobilePostStart
)
const activeBookingGuard = mobileRoute.indexOf("if (existingBooking)", activeBookingLookup)
const paidBookingPath = mobileRoute.indexOf(
  "const paidBooking = await tryBookPaidClassWithSavedCard",
  activeBookingGuard
)
const activeBookingLookupSource = mobileRoute.slice(activeBookingLookup, activeBookingGuard)
assert.match(
  activeBookingLookupSource,
  /status: \{ in: \["PENDING", "CONFIRMED", "COMPLETED"\] \}/,
  "mobile duplicate detection must search every active booking, not only the latest row"
)
assert.doesNotMatch(
  activeBookingLookupSource,
  /CANCELLED|NO_SHOW|orderBy/,
  "cancelled/no-show history must be excluded by the query so it cannot hide an older active booking"
)
assert.ok(
  activeBookingGuard >= 0 &&
    paidBookingPath > activeBookingGuard &&
    mobileNewBookingStart > paidBookingPath,
  "cancelled/no-show rebooking must continue into the normal paid or credit booking paths"
)
const lockedDuplicateCheck = mobileRoute.indexOf(
  "const concurrentExistingBooking = await tx.booking.findFirst",
  mobileNewBookingStart
)
const freshCreditBookingCreate = mobileRoute.indexOf(
  "const booking = await tx.booking.create",
  mobileNewBookingStart
)
assert.ok(
  lockedDuplicateCheck > mobileNewBookingStart &&
    freshCreditBookingCreate > lockedDuplicateCheck,
  "the credit path must recheck active duplicates after taking the class lock"
)
assert.match(
  mobileRoute.slice(lockedDuplicateCheck, freshCreditBookingCreate),
  /status: \{ in: \["PENDING", "CONFIRMED", "COMPLETED"\] \}[\s\S]*return \{ kind: "DUPLICATE" as const \}/,
  "a concurrent active booking must return the duplicate decision before a fresh row is created"
)

console.log("Future membership credit priority logic passed")
