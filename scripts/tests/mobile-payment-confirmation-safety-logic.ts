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
  /const existingBooking = await tx\.booking\.findFirst\([\s\S]*status: \{ in: \["PENDING", "CONFIRMED", "COMPLETED"\] \}[\s\S]*if \(existingBooking\)[\s\S]*const booking = await tx\.booking\.create/,
  "saved-card duplicate detection must find any active row without letting newer cancelled history hide it"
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

const savedCardPlanSync = sourceBetween(
  savedCardRoute,
  "const syncSavedCardPackPlan",
  "const reservation = await db.$transaction"
)
assert.match(
  savedCardPlanSync,
  /paymentId: input\.paymentId,[\s\S]*studioId: studio\.id,[\s\S]*clientId: client\.id,[\s\S]*kind: expectedGrant\.kind,[\s\S]*ledger: \{[\s\S]*bookingId: expectedGrant\.bookingId/,
  "saved-card replay recovery must resolve only the exact payment-backed pack grant"
)
assert.match(
  savedCardPlanSync,
  /syncPaymentBackedClientPlan\(\{[\s\S]*expectedGrant,[\s\S]*syncPlan: \(tx\)[\s\S]*upsertClientPackAutoRenewPlan\([\s\S]*\{ tx \}/,
  "saved-card pack activation and grant linking must share the Payment-locked transaction"
)
assert.match(
  savedCardPlanSync,
  /syncResult\.kind === "SYNCED"[\s\S]*else if \(syncResult\.kind === "SKIPPED"\)/,
  "an already-linked saved-card replay must be a benign no-op"
)
assert.doesNotMatch(
  savedCardPlanSync,
  /db\.clientCreditGrant\.(?:update|updateMany)|db\.clientCreditLedger\.(?:update|updateMany)/,
  "saved-card entitlement writes must not escape the Payment transaction"
)
assert.match(
  savedCardRoute,
  /const \{ payment, booking, creditGrantId \} = completionDecision[\s\S]*syncSavedCardPackPlan\(\{[\s\S]*knownCreditGrantId: creditGrantId/,
  "normal saved-card completion must use the guarded pack synchronizer"
)
assert.match(
  savedCardRoute,
  /if \(recovery\.kind === "BOOKED"\) \{[\s\S]*syncSavedCardPackPlan\(\{[\s\S]*knownCreditGrantId: null[\s\S]*return \{/,
  "ambiguous saved-card commit recovery must repair only a never-linked pack plan"
)
assert.doesNotMatch(
  savedCardRoute,
  /if \(plan && creditGrantId\)[\s\S]*clientCreditGrant\s*\.update/,
  "saved-card plan linking must not remain as an unlocked post-commit mutation"
)

assert.doesNotMatch(
  confirmationRoute,
  /where: \{ id: existingBooking\.id \}/,
  "payment-sheet confirmation must never reactivate a cancelled/no-show booking"
)
const confirmationCreation = sourceBetween(
  confirmationRoute,
  "const activeBookingCount = await tx.booking.count",
  "const booking = await tx.booking.create"
)
assert.match(
  confirmationCreation,
  /const existingBooking = await tx\.booking\.findFirst\([\s\S]*status: \{ in: \["PENDING", "CONFIRMED", "COMPLETED"\] \}[\s\S]*if \(existingBooking\)/,
  "payment-sheet confirmation must find every active booking while holding the class lock"
)
assert.doesNotMatch(
  confirmationCreation,
  /existingBooking\.status !== "CANCELLED"|existingBooking\.status !== "NO_SHOW"|orderBy: \{ createdAt: "desc" \}/,
  "payment-sheet confirmation must not inspect only the latest historical booking"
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

const mobilePlanSync = sourceBetween(
  confirmationRoute,
  "const paymentAmount = toMajorCurrencyAmount",
  "} catch (planError)"
)
assert.equal(
  [...mobilePlanSync.matchAll(/syncPaymentBackedClientPlan\(\{/g)].length,
  2,
  "both mobile pack and membership activation must use the Payment-locked plan synchronizer"
)
assert.equal(
  [...mobilePlanSync.matchAll(/\{ tx \}/g)].length,
  2,
  "both mobile plan upserts must participate in the synchronizer transaction"
)
assert.doesNotMatch(
  mobilePlanSync,
  /db\.clientBookingPlan\.(?:create|update)|db\.clientCreditGrant\.(?:create|update)|db\.clientCreditLedger\.(?:create|update)/,
  "mobile plan activation and entitlement writes must not escape the Payment transaction"
)
assert.match(
  confirmationRoute,
  /await syncPaymentBackedPlanForBooking\([\s\S]*decision\.creditGrantId[\s\S]*if \(decision\.paymentReplay\)/,
  "a replay after an interrupted plan sync must recover the exact payment-backed plan before success"
)

console.log("Mobile payment confirmation safety logic passed")
