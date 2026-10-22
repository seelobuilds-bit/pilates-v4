import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { parseStudioBookingFlowConfig } from "../../src/lib/booking-flow-config"
import { buildReformedBookingFlowConfig } from "../../src/lib/reformed-booking-flow-config"
import { formatPublicAvailability } from "../../src/lib/public-booking-availability"
import {
  classifyBookingFunding,
  getNonRefundableCancellationHours,
  resolveBookingCancellationOutcome,
  resolveCancellationPolicy,
} from "../../src/lib/cancellation-policy"
import { buildBookingCashAllocations } from "../../src/lib/booking-cash-allocation"

// RRF-050 (Reformed and Riverflow): future changes must not break the rules each studio agreed
// for places left, the free-cancellation cut-off and bookings with more than one place.
// Live settings checked read-only on 25 Sep 2026: Reformed shows exact places and has a
// 15-hour cut-off; Riverflow shows "Available" until 2 or fewer places are left and has a
// 12-hour cut-off. If a studio agrees a new rule, change it here in the same pull request.
// scripts/tests/studio-agreed-rules-postgres-e2e.ts runs the same rules through the real
// booking and cancellation routes against a local database, including the credit ledger.
const AGREED_RULES = {
  reformed: { display: "exact", lowAvailabilityThreshold: 2, cancellationHours: 15 },
  riverflow: { display: "low_only", lowAvailabilityThreshold: 2, cancellationHours: 12 },
} as const

const MINUTE = 1 / 60

// --- Places left ---------------------------------------------------------------------------------
// Reformed's baseline booking setup in code still shows exact places.
assert.equal(buildReformedBookingFlowConfig().normal.publicAvailabilityDisplay, AGREED_RULES.reformed.display)

for (const [studio, rules] of Object.entries(AGREED_RULES)) {
  // The stored setting survives being read back.
  const stored = parseStudioBookingFlowConfig({
    normal: { publicAvailabilityDisplay: rules.display, lowAvailabilityThreshold: rules.lowAvailabilityThreshold },
  }).normal
  assert.equal(stored.publicAvailabilityDisplay, rules.display, `${studio}: availability setting kept`)
  assert.equal(stored.lowAvailabilityThreshold, rules.lowAvailabilityThreshold, `${studio}: threshold kept`)
}

const show = (studio: keyof typeof AGREED_RULES, spotsLeft: number, capacity = 10) =>
  formatPublicAvailability({
    spotsLeft,
    capacity,
    display: AGREED_RULES[studio].display,
    lowAvailabilityThreshold: AGREED_RULES[studio].lowAvailabilityThreshold,
  })

// Reformed: always the exact number of places.
assert.equal(show("reformed", 10), "10/10 spots left")
assert.equal(show("reformed", 6), "6/10 spots left")
assert.equal(show("reformed", 3), "3/10 spots left")
assert.equal(show("reformed", 2), "2/10 spots left", "exact even when nearly full")
assert.equal(show("reformed", 1), "1/10 spots left")
assert.equal(show("reformed", 0), "Class full")

// Riverflow: "Available" until 2 or fewer places are left.
assert.equal(show("riverflow", 10), "Available")
assert.equal(show("riverflow", 3), "Available", "3 left is still just Available")
assert.equal(show("riverflow", 2), "2 spots remaining")
assert.equal(show("riverflow", 1), "1 spot remaining")
assert.equal(show("riverflow", 0), "Class full")
assert.equal(
  formatPublicAvailability({ isFull: true, spotsLeft: 0, capacity: 10, display: "low_only", lowAvailabilityThreshold: 2, fullLabel: "Join waitlist" }),
  "Join waitlist"
)

// Bookings with more than one place: every place counts. A 3-place booking in a class of 10
// with 4 other customers leaves 3.
const spotsAfter = (capacity: number, bookedPlaces: number[]) => Math.max(0, capacity - bookedPlaces.reduce((sum, places) => sum + places, 0))
assert.equal(show("reformed", spotsAfter(10, [3, 1, 1, 1, 1])), "3/10 spots left")
assert.equal(show("riverflow", spotsAfter(10, [3, 1, 1, 1, 1])), "Available")
assert.equal(show("riverflow", spotsAfter(10, [3, 3, 1, 1])), "2 spots remaining")
assert.equal(show("reformed", spotsAfter(10, [3, 3, 3, 1])), "Class full")

// Every customer-facing place list uses the same formatter with the studio's own setting.
const selectionSteps = readFileSync("src/components/booking/booking-selection-steps.tsx", "utf8")
assert.match(selectionSteps, /formatPublicAvailability\(\{[\s\S]*?spotsLeft: slot\.spotsLeft[\s\S]*?capacity: slot\.capacity[\s\S]*?display: availabilityDisplay[\s\S]*?lowAvailabilityThreshold/, "website and embed")
for (const path of ["src/app/api/mobile/schedule/route.ts", "src/app/api/mobile/schedule/[sessionId]/route.ts"]) {
  assert.match(
    readFileSync(path, "utf8"),
    /formatPublicAvailability\(\{[\s\S]*?display: bookingSettings\.publicAvailabilityDisplay[\s\S]*?lowAvailabilityThreshold: bookingSettings\.lowAvailabilityThreshold/,
    `${path}: the apps show the studio's own setting`
  )
}
// Booking more places than are left is refused everywhere a booking is created.
for (const path of [
  "src/app/api/booking/[subdomain]/book/route.ts",
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
]) {
  assert.match(readFileSync(path, "utf8"), /availability\.spotsLeft < quantityForSession\(session\.id\)/, `${path}: every place is checked`)
}

// --- Free-cancellation cut-off -------------------------------------------------------------------
for (const [studio, rules] of Object.entries(AGREED_RULES)) {
  const hours = getNonRefundableCancellationHours(rules.cancellationHours)
  assert.equal(hours, rules.cancellationHours, `${studio}: the stored cut-off is used as agreed`)

  const cancel = (hoursUntilClass: number, funding: "credit" | "card") =>
    resolveBookingCancellationOutcome({
      hoursUntilClass,
      nonRefundableCancellationHours: hours,
      paidAmount: 17,
      isCreditBooking: funding === "credit",
      hasDirectPayment: funding === "card",
    })

  // One minute before the cut-off: in time, the class credit comes back.
  const inTime = cancel(rules.cancellationHours + MINUTE, "credit")
  assert.equal(inTime.cancellationType, "FREE", `${studio}: ${rules.cancellationHours}h01m before class is free`)
  assert.equal(inTime.shouldRestoreCredit, true)
  assert.equal(inTime.refundStatus, "CREDIT_RESTORED")
  assert.equal(inTime.refundAmount, 0, "credits come back as credits, never cash")

  // Exactly on the cut-off still counts as in time.
  assert.equal(resolveCancellationPolicy(rules.cancellationHours, hours).type, "FREE", `${studio}: exactly ${rules.cancellationHours}h is free`)

  // One minute after the cut-off: too late, the credit is used.
  const late = cancel(rules.cancellationHours - MINUTE, "credit")
  assert.notEqual(late.cancellationType, "FREE", `${studio}: ${rules.cancellationHours - 1}h59m before class is late`)
  assert.equal(late.shouldRestoreCredit, false)
  assert.equal(late.refundStatus, "CREDIT_FORFEITED")
  assert.equal(late.refundAmount, 0)

  // Paid by card: in time gives a class credit instead of money back; too late gives nothing.
  const cardInTime = cancel(rules.cancellationHours + MINUTE, "card")
  assert.equal(cardInTime.shouldRestoreCredit, true, `${studio}: a card booking cancelled in time gets a class credit`)
  assert.equal(cardInTime.refundAmount, 0)
  const cardLate = cancel(rules.cancellationHours - MINUTE, "card")
  assert.equal(cardLate.shouldRestoreCredit, false, `${studio}: a card booking cancelled late gets nothing back`)
  assert.equal(cardLate.refundAmount, 0)

  // The rule is the same the day before.
  assert.equal(cancel(24, "credit").shouldRestoreCredit, true)
  assert.equal(cancel(1, "credit").shouldRestoreCredit, false)
}
// The two studios really differ: 13 hours before class is in time at Riverflow, late at Reformed.
assert.equal(resolveCancellationPolicy(13, AGREED_RULES.riverflow.cancellationHours).type, "FREE")
assert.notEqual(resolveCancellationPolicy(13, AGREED_RULES.reformed.cancellationHours).type, "FREE")

// A booking paid from a pack or membership is recognised from its ledger, even when the pack
// itself was bought by card, so cancelling returns a credit rather than starting a refund.
assert.equal(
  classifyBookingFunding({ paymentId: "pay_pack", hasPaymentRecord: true, paidAmount: 120, creditLedger: [{ delta: -1, reason: "pack_booking" }] }).isCreditFundedBooking,
  true
)

// The website and the apps both read the studio's own cut-off and only return a credit when
// the policy says so.
for (const path of ["src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route.ts", "src/app/api/mobile/schedule/cancel/route.ts"]) {
  const source = readFileSync(path, "utf8")
  assert.match(
    source,
    /getClassCancellationHours\(\{\s*nonRefundableCancellationHours: studio\.nonRefundableCancellationHours,\s*eventCancellationHours: isEvent\s*\?\s*await getStudioFeatureValue\(studio\.id, "booking\.eventCancellationHours"\)/,
    `${path}: uses the studio's cut-off, or its event cut-off for events`
  )
  assert.match(source, /const isEvent = classEventSettingsFromConfig\(booking\.classSession\.classType\.bookingFlowConfig\)\.isEvent/, `${path}: knows whether the class is an event`)
  assert.match(source, /if \(currentShouldRestoreCredit\) \{[\s\S]*?reverseClientCreditDebitForBooking\(tx,/, `${path}: credit only comes back when allowed`)
}

// --- Bookings with more than one place ---------------------------------------------------------
// Each place is its own booking with its own share of the money, so each can be cancelled alone.
const seats = [1, 2, 3].map((seatNumber) => ({ classSessionId: "class_1", seatNumber, priceMajor: 17 }))
assert.deepEqual(
  buildBookingCashAllocations({ seats, creditFundedSeatCount: 0, currency: "eur" }).map((seat) => seat.amountMinor),
  [1700, 1700, 1700],
  "3 places paid by card: 3 × €17"
)
assert.deepEqual(
  buildBookingCashAllocations({ seats, creditFundedSeatCount: 2, currency: "gbp" }).map((seat) => seat.amountMinor),
  [0, 0, 1700],
  "2 places from credits and 1 by card"
)
assert.deepEqual(
  buildBookingCashAllocations({ seats, creditFundedSeatCount: 3, currency: "eur" }).map((seat) => seat.amountMinor),
  [0, 0, 0],
  "3 places from credits: no card payment"
)
const bookRoute = readFileSync("src/app/api/booking/[subdomain]/book/route.ts", "utf8")
assert.match(bookRoute, /bookingGroupId/, "places booked together are grouped")
assert.match(bookRoute, /totalBookedSeats/, "credits are taken for every place")

console.log("Studio agreed rules logic passed (Reformed: exact places, 15 hours; Riverflow: low places only, 12 hours)")
