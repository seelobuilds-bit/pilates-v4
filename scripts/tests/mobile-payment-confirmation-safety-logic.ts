import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const repoRoot = process.cwd()

function readSource(path: string) {
  return readFileSync(join(repoRoot, path), "utf8")
}

function sourceBetween(source: string, start: string, end: string) {
  const startIndex = source.indexOf(start)
  const endIndex = source.indexOf(end, startIndex + start.length)
  assert.ok(startIndex >= 0, `missing start marker: ${start}`)
  assert.ok(endIndex > startIndex, `missing end marker: ${end}`)
  return source.slice(startIndex, endIndex)
}

const savedCardRoute = readSource("src/app/api/mobile/schedule/book/route.ts")
const confirmationRoute = readSource(
  "src/app/api/mobile/schedule/confirm-payment/route.ts"
)

const savedCardReservation = sourceBetween(
  savedCardRoute,
  "const reservation = await db.$transaction",
  'if (reservation.kind === "FULL")'
)
assert.match(
  savedCardReservation,
  /existingBooking\.status !== "CANCELLED"[\s\S]*existingBooking\.status !== "NO_SHOW"/
)
assert.match(savedCardReservation, /const booking = await tx\.booking\.create/)
assert.doesNotMatch(
  savedCardReservation,
  /tx\.booking\.update\([\s\S]*existingBooking\.id/,
  "saved-card reservations must never reactivate a cancelled/no-show booking"
)

assert.match(savedCardRoute, /const savedCardIntentParams: Stripe\.PaymentIntentCreateParams/)
assert.match(
  savedCardRoute,
  /idempotencyKey: `mobile-card-booking:\$\{reservation\.payment\.id\}`/
)
assert.ok(
  [...savedCardRoute.matchAll(/createSavedCardIntent\(\)/g)].length >= 2,
  "an ambiguous create must replay the exact idempotent PaymentIntent operation"
)
assert.match(savedCardRoute, /retrieveIntentFromError/)
assert.match(
  savedCardRoute,
  /if \(!intent\)[\s\S]*status: 409[\s\S]*Do not pay again/
)
assert.match(
  savedCardRoute,
  /intent\.status === "processing"[\s\S]*intent\.status === "requires_capture"[\s\S]*intent\.amount_received > 0[\s\S]*Do not pay again/
)
assert.match(
  savedCardRoute,
  /intent\.amount !== selection\.amountMinor[\s\S]*intent\.metadata\?\.paymentId !== reservation\.payment\.id[\s\S]*intent\.metadata\?\.bookingId !== reservation\.booking\.id/,
  "saved-card completion must prove the exact provider amount and local identities"
)
assert.match(
  savedCardRoute,
  /intent\.amount_received !== selection\.amountMinor[\s\S]*!latestChargeId/,
  "a succeeded saved-card PaymentIntent must have the exact received amount and charge"
)

const savedCardCompletion = sourceBetween(
  savedCardRoute,
  "const completionDecision = await db.$transaction",
  'if (completionDecision.kind === "PAYMENT_REFUND_CONFLICT")'
)
assert.match(
  savedCardCompletion,
  /lockClassSession[\s\S]*SELECT id FROM "Booking"[\s\S]*SELECT id FROM "Payment"/,
  "saved-card completion must lock ClassSession -> Booking -> Payment"
)
assert.match(savedCardCompletion, /paymentRefund\.findMany/)
assert.match(savedCardCompletion, /hasCommittedConflictingPaymentRefund/)
assert.ok(
  savedCardCompletion.indexOf("paymentHasRefundConflict") <
    savedCardCompletion.indexOf('currentBooking.status === "CONFIRMED"'),
  "refund state must be checked before a saved-card booking can be confirmed/replayed"
)
assert.match(
  savedCardCompletion,
  /paymentHasRefundConflict[\s\S]*status: "CANCELLED"[\s\S]*PAYMENT_REFUND_CONFLICT/
)

const savedCardRecovery = sourceBetween(
  savedCardRoute,
  "const recovery = await db.$transaction",
  'if (recovery.kind === "BOOKED")'
)
assert.match(
  savedCardRecovery,
  /lockClassSession[\s\S]*SELECT id FROM "Booking"[\s\S]*SELECT id FROM "Payment"/,
  "saved-card recovery must lock ClassSession -> Booking -> Payment"
)
assert.match(savedCardRecovery, /paymentRefund\.findMany/)
assert.match(savedCardRecovery, /hasCommittedConflictingPaymentRefund/)
assert.ok(
  savedCardRecovery.indexOf("paymentHasRefundConflict") <
    savedCardRecovery.indexOf('currentBooking.status === "CONFIRMED"'),
  "recovery must check refunds before accepting an already-confirmed booking"
)

assert.doesNotMatch(
  confirmationRoute,
  /where: \{ id: existingBooking\.id \}/,
  "payment-sheet confirmation must never reactivate a cancelled/no-show booking"
)
assert.match(
  confirmationRoute,
  /existingBooking\.status !== "CANCELLED"[\s\S]*existingBooking\.status !== "NO_SHOW"[\s\S]*const booking = await tx\.booking\.create/
)
assert.ok(
  [...confirmationRoute.matchAll(
    /lockClassSession[\s\S]{0,1000}FROM "Booking"[\s\S]{0,1000}FROM "Payment"/g
  )].length >= 2,
  "confirmation and its ambiguous-commit recovery must lock ClassSession -> Booking -> Payment"
)
assert.match(confirmationRoute, /paymentRefund\.findMany/)
assert.match(confirmationRoute, /hasCommittedConflictingPaymentRefund/)
assert.match(
  confirmationRoute,
  /existingRollbackAttempt[\s\S]*reservePaymentRefundAttempt/,
  "an existing exact confirmation rollback must be reconciled"
)
assert.match(
  confirmationRoute,
  /paymentHasRefundConflict[\s\S]*status: "CANCELLED"[\s\S]*PAYMENT_ALREADY_CONSUMED/,
  "committed non-confirmation refunds must cancel linked active bookings and fail closed"
)
assert.match(
  confirmationRoute,
  /paymentIntent\.amount !== payment\.amount[\s\S]*receivedAmountMinor !== payment\.amount[\s\S]*normalizeCurrencyCode\(paymentIntent\.currency\)/,
  "payment-sheet confirmation must verify exact provider amount and currency"
)
assert.match(
  confirmationRoute,
  /payment\.stripePaymentIntentId !== paymentIntentId[\s\S]*Payment mismatch/,
  "payment-sheet confirmation must resolve only the Payment that owns the exact PaymentIntent"
)

console.log("Mobile payment confirmation safety logic passed")
