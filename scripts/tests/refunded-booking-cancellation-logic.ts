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
    /refund\.source === PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION[\s\S]*refund\.status === "SUCCEEDED"[\s\S]*refund\.bookingId[\s\S]*exactBookingCancellationRefundIdentity\(refund\)/
  )
  assert.match(
    finalizer,
    /refund\.providerRefundId[\s\S]*refund\.provider[\s\S]*refund\.providerAccountId[\s\S]*refundReference: refund\.providerRefundId/,
    "provider-neutral refunds must carry an exact provider, account, and refund identity into booking finalization"
  )
  assert.match(finalizer, /\^CLIENT_\(FREE\|LATE\|NO_REFUND\)_V\\d\+\$/)
  assert.match(finalizer, /\^OWNER_FULL\(\?:_STRIPE\)\?_REFUND_V\\d\+\$/)
  assert.match(finalizer, /OWNER ISSUED A FULL REFUND THROUGH CURRENT/)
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

  const genericFinalization = read(
    "src/lib/payments/provider-booking-refund-finalization.ts"
  )
  const ownerProviderRefundRoute = read(
    "src/app/api/studio/clients/[clientId]/payments/[paymentId]/provider/route.ts"
  )
  assert.match(ownerProviderRefundRoute, /OWNER_FULL_REFUND_V1/)
  assert.match(
    ownerProviderRefundRoute,
    /reason: OWNER_PROVIDER_NEUTRAL_REFUND_REASON/,
    "owner-issued provider refunds must persist an immutable cancellation policy code"
  )
  assert.match(
    ownerProviderRefundRoute,
    /ownerSettledStripeRefundOperationKey[\s\S]*reason: "OWNER_FULL_REFUND_V1"[\s\S]*finalizeSucceededBookingCancellationRefund/,
    "owner-issued settled Stripe refunds must immediately finalize the exact linked booking"
  )
  const refundService = read("src/lib/payment-refund-service.ts")
  assert.match(
    refundService,
    /statuses\.refund === "SUCCEEDED"[\s\S]*PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION[\s\S]*nextRetryAt:[\s\S]*PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING/,
    "the succeeded refund and pending booking-finalization marker must commit atomically"
  )
  assert.match(
    refundService,
    /markProviderNeutralRefundOutcomeUnknown[\s\S]*lockPayment\(tx, seed\.paymentId\)[\s\S]*SELECT id FROM "PaymentOperation" WHERE id = \$\{input\.operationId\} FOR UPDATE[\s\S]*SELECT id FROM "PaymentRefund" WHERE id = \$\{input\.attemptId\} FOR UPDATE[\s\S]*operation\.status !== "IN_PROGRESS"[\s\S]*attempt\.status !== "REQUESTING"[\s\S]*attempt\.providerRefundId/,
    "outcome-unknown recovery must lock and re-check the exact pre-result state before changing it"
  )
  assert.match(
    refundService,
    /recordProviderNeutralRefundPreWriteFailure[\s\S]*lockPayment\(tx, seed\.paymentId\)[\s\S]*operation\.status !== "IN_PROGRESS"[\s\S]*attempt\.status !== "REQUESTING"[\s\S]*status: "TERMINAL_FAILED"[\s\S]*lastErrorCode: "PROVIDER_UNAVAILABLE_BEFORE_WRITE"[\s\S]*status: "FAILED"/,
    "a proven pre-write provider failure must atomically close both the operation and refund attempt"
  )
  assert.match(
    refundService,
    /const resolver = getPaymentProviderExecutionResolver\(\)[\s\S]*try \{[\s\S]*execution = await resolver\.resolve[\s\S]*recordProviderNeutralRefundPreWriteFailure[\s\S]*finalizeLifecycle: false/,
    "credential, capability, and adapter failures before createRefund must not strand an in-progress operation"
  )
  assert.match(
    refundService,
    /loadPaymentRefundServiceResult\(reservation\.attempt\.id, \{[\s\S]*finalizeLifecycle: false[\s\S]*committed\?\.attempt\.status === "SUCCEEDED"[\s\S]*return committed/,
    "post-commit cleanup errors must return durable provider refund success for local booking finalization"
  )
  assert.match(
    genericFinalization,
    /status !== "SUCCEEDED"[\s\S]*providerRefundId[\s\S]*finalizeSucceededBookingCancellationRefund/,
    "only an exact succeeded provider refund may finalize a booking"
  )
  assert.match(
    genericFinalization,
    /PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING[\s\S]*nextRetryAt:/,
    "a local finalization failure must be durably retried without another refund"
  )
  assert.doesNotMatch(
    genericFinalization,
    /\.createRefund\(/,
    "booking finalization recovery must never issue another refund"
  )

  const genericWebhook = read(
    "src/lib/payments/provider-webhook-worker.ts"
  )
  assert.match(
    genericWebhook,
    /reconcileProviderNeutralRefundEvent\([\s\S]*finalizeProviderBookingCancellationRefund\(/,
    "a later successful generic refund webhook must finish its exact booking"
  )

  const genericReconciliation = read(
    "src/lib/payments/provider-refund-reconciliation-worker.ts"
  )
  assert.match(
    genericReconciliation,
    /reconcileProviderNeutralRefundResult\([\s\S]*finalizeProviderBookingCancellationRefund\(/,
    "a later successful generic refund poll must finish its exact booking"
  )
  assert.match(
    genericReconciliation,
    /loadBookingFinalizationCandidates[\s\S]*lastErrorCode: PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING[\s\S]*nextRetryAt: \{ lte: now \}/,
    "booking side-effect retries must be local-only succeeded-refund work"
  )
  assert.match(
    genericReconciliation,
    /bookingCancellationNeedsFinalization[\s\S]*finalizeProviderBookingCancellationRefund/,
    "a committed refund must not swallow a booking-finalization error before its retry marker is durable"
  )
  assert.doesNotMatch(
    genericReconciliation,
    /current\?\.status === "SUCCEEDED"\) return "succeeded"/,
    "a generic succeeded operation alone is not proof that the exact booking was finalized"
  )

  for (const routePath of [
    "src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route.ts",
    "src/app/api/mobile/schedule/cancel/route.ts",
  ]) {
    const route = read(routePath)
    assert.match(
      route,
      /result\.attempt\.providerRefundId \|\| result\.attempt\.stripeRefundId/,
      `${routePath} must return the exact generic or legacy refund reference`
    )
    assert.match(
      route,
      /result\.attempt\.provider[\s\S]*finalizeProviderBookingCancellationRefund\([\s\S]*paymentRefundId: result\.attempt\.id/,
      `${routePath} must durably finalize an immediately succeeded generic provider refund`
    )
    assert.match(
      route,
      /else \{[\s\S]*finalizeSucceededBookingCancellationRefund\([\s\S]*result\.attempt\.id/,
      `${routePath} must retain the historical Stripe refund finalizer`
    )
  }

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
