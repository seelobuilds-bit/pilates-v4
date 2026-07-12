import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const read = (relativePath: string) => readFileSync(join(root, relativePath), "utf8")

function run() {
  const finalizer = read("src/lib/refunded-booking-cancellation.ts")
  assert.match(
    finalizer,
    /CANCELLABLE_BOOKING_STATUSES[\s\S]*"COMPLETED"[\s\S]*"NO_SHOW"/,
    "an exact refund that settles after attendance must still finalize the booking"
  )
  assert.match(
    finalizer,
    /refund\.source === PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION[\s\S]*refund\.status === "SUCCEEDED"[\s\S]*refund\.bookingId[\s\S]*refund\.stripeRefundId/
  )
  assert.match(finalizer, /\^CLIENT_\(FREE\|LATE\|NO_REFUND\)_V\\d\+\$/)
  assert.match(finalizer, /stripe-refund-booking-cancellation/)
  assert.match(finalizer, /\$\{sideEffect\}:complete/)
  const claim = finalizer.slice(
    finalizer.indexOf("async function claimExactBookingCancellation"),
    finalizer.indexOf("function assertValidSideEffectKey")
  )
  assert.ok(
    claim.indexOf("await lockClassSession") < claim.indexOf("await lockBooking"),
    "ClassSession must be locked before the exact Booking"
  )
  assert.match(claim, /attempt\.bookingId !== seedBookingId/)
  assert.match(claim, /booking\.paymentId !== attempt\.paymentId/)
  assert.match(claim, /booking\.studioId !== attempt\.studioId/)
  assert.match(claim, /CANCELLABLE_BOOKING_STATUSES\.has\(booking\.status\)/)
  assert.ok(
    claim.indexOf("resolveRefundCancellationType") <
      claim.indexOf("await tx.booking.update"),
    "immutable policy reason must be validated before the Booking is cancelled"
  )
  assert.doesNotMatch(finalizer, /booking\.findFirst/)
  assert.match(finalizer, /sendBookingCancellationEmail\(/)
  assert.match(finalizer, /sendWaitlistNotificationEmail\(/)
  assert.match(finalizer, /scheduleAutomationJobsForBookingCancelled\(/)
  assert.match(finalizer, /buildWaitlistSelectionMarker\(/)
  assert.match(finalizer, /parseWaitlistSelection\(/)
  assert.match(
    finalizer,
    /booking\.classSession\.startTime <= claim\.cancelledAt[\s\S]*loadOrPromoteWaitlistNotifications/,
    "a refund that settles after class start must not notify the past class waitlist"
  )
  assert.match(finalizer, /sideEffect: `waitlist-recipient:\$\{entry\.id\}`/)
  assert.match(finalizer, /SIDE_EFFECT_CLAIM_TTL_MS/)
  assert.match(finalizer, /claim\.status === "IN_PROGRESS"/)
  assert.match(finalizer, /toMajorCurrencyAmount\([\s\S]*claim\.attempt\.currency/)
  assert.match(finalizer, /getAppBaseUrl\(process\.env\.NEXT_PUBLIC_APP_URL\)/)

  const webhook = read("src/app/api/webhooks/stripe/route.ts")
  const refundHandler = webhook.slice(
    webhook.indexOf("async function handleRefundLifecycle"),
    webhook.indexOf("async function handleChargeRefunded")
  )
  assert.match(
    refundHandler,
    /reconcileStripeRefundEvent\([\s\S]*finalizeSucceededBookingCancellationRefund\(result\.attempt\.id\)/
  )

  const chargeHandler = webhook.slice(
    webhook.indexOf("async function handleChargeRefunded"),
    webhook.indexOf("async function handleAccountUpdate")
  )
  assert.match(chargeHandler, /source: PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION/)
  assert.match(chargeHandler, /status: "SUCCEEDED"/)
  assert.match(chargeHandler, /bookingId: \{ not: null \}/)
  assert.match(chargeHandler, /finalizeSucceededBookingCancellationRefund\(attempt\.id\)/)
  assert.doesNotMatch(
    chargeHandler,
    /if \(!result\.fullyRefunded\) return/,
    "partial booking refunds must finalize without waiting for the whole charge to be refunded"
  )
  assert.ok(
    chargeHandler.indexOf("merchOrder.update") <
      chargeHandler.indexOf("finalizeSucceededBookingCancellationRefund"),
    "authoritative merch state must not wait for booking notification side effects"
  )

  console.log("Refund-confirmed booking cancellation logic passed")
}

run()
