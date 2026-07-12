import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  hasCommittedUnmappedRefund,
  isPaymentSafelySettledForCancellation,
} from "../../src/lib/customer-booking-cancellation-safety"

const repoRoot = process.cwd()

function readSource(path: string) {
  return readFileSync(join(repoRoot, path), "utf8")
}

assert.equal(isPaymentSafelySettledForCancellation("SUCCEEDED"), true)
assert.equal(isPaymentSafelySettledForCancellation("PARTIALLY_REFUNDED"), true)
assert.equal(isPaymentSafelySettledForCancellation("REFUNDED"), true)
assert.equal(isPaymentSafelySettledForCancellation("PENDING"), false)
assert.equal(isPaymentSafelySettledForCancellation("PROCESSING"), false)
assert.equal(isPaymentSafelySettledForCancellation("FAILED"), false)

assert.equal(
  hasCommittedUnmappedRefund({
    refunds: [
      {
        status: "SUCCEEDED",
        source: "STRIPE_EXTERNAL",
        bookingId: null,
      },
    ],
  }),
  true,
  "a succeeded external refund on a shared payment is not safe allocation evidence"
)
assert.equal(
  hasCommittedUnmappedRefund({
    refunds: [
      {
        status: "PENDING",
        source: "STRIPE_EXTERNAL",
        bookingId: null,
      },
    ],
  }),
  true,
  "an in-flight external refund is also committed and allocation-ambiguous"
)
assert.equal(
  hasCommittedUnmappedRefund({
    refunds: [
      {
        status: "FAILED",
        source: "STRIPE_EXTERNAL",
        bookingId: null,
      },
    ],
  }),
  false,
  "a terminal failed external refund does not consume refund allocation"
)
assert.equal(
  hasCommittedUnmappedRefund({
    refunds: [
      {
        status: "SUCCEEDED",
        source: "LEGACY_BASELINE",
        bookingId: null,
      },
    ],
  }),
  true,
  "a legacy baseline on a shared payment is not safe allocation evidence"
)
assert.equal(
  hasCommittedUnmappedRefund({
    refunds: [
      {
        status: "SUCCEEDED",
        source: "BOOKING_CANCELLATION",
        bookingId: "booking_exact",
      },
    ],
  }),
  false,
  "an exact mapped booking refund must not block another exact allocation"
)
assert.equal(
  hasCommittedUnmappedRefund({
    refunds: [
      {
        status: "SUCCEEDED",
        source: "STRIPE_EXTERNAL",
        bookingId: null,
      },
    ],
  }),
  true,
  "an unmapped refund is policy-ambiguous even when the payment has one booking"
)

const webCancellation = readSource(
  "src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route.ts"
)
const mobileCancellation = readSource("src/app/api/mobile/schedule/cancel/route.ts")
const bookingPreview = readSource(
  "src/app/api/booking/[subdomain]/my-bookings/route.ts"
)
const accountPage = readSource("src/app/(booking)/[subdomain]/account/page.tsx")
const mobileBooking = readSource("src/app/api/mobile/schedule/book/route.ts")

for (const [label, source, pastGate] of [
  ["web", webCancellation, "if (classStartTime < now && !existingRefundAttempt)"],
  [
    "mobile",
    mobileCancellation,
    "if (booking.classSession.startTime < new Date() && !existingRefundAttempt)",
  ],
] as const) {
  assert.ok(
    source.indexOf("const existingRefundAttempt") < source.indexOf(pastGate),
    `${label} cancellation must load its immutable attempt before rejecting a past class`
  )
  assert.match(
    source,
    /lockClassSession[\s\S]{0,1200}SELECT id FROM "Booking"[\s\S]{0,2400}SELECT id FROM "Payment"/,
    `${label} cancellation must use ClassSession -> Booking -> Payment lock order`
  )
  assert.match(
    source,
    /hasCommittedUnmappedRefund[\s\S]*UNMAPPED_SHARED_REFUND/,
    `${label} cancellation must fail closed for any policy-unmapped refund`
  )
  assert.match(
    source,
    /isPaymentSafelySettledForCancellation[\s\S]*PAYMENT_NOT_SETTLED/,
    `${label} cancellation must reject an unsettled linked payment`
  )
  assert.match(
    source,
    /const bookingCancelled = latestBooking\?\.status === "CANCELLED"[\s\S]*status: bookingCancelled \? 202 : 409/,
    `${label} cancellation must not report an active booking as finalized`
  )
  assert.match(
    source,
    /processWaitlistQueue[\s\S]*\.catch\(\(waitlistError\)[\s\S]*notified: \[\]/,
    `${label} cancellation must not report a committed cancellation as failed because waitlist follow-up failed`
  )
}

assert.match(
  bookingPreview,
  /isPaymentSafelySettledForCancellation\(payment\.status\)[\s\S]*canCancel: false/,
  "booking preview must not offer cancellation while payment is unsettled"
)
assert.match(
  bookingPreview,
  /classStartTime < now && !existingCancellationRefund/,
  "booking preview must keep a timely persisted refund operation retryable after class start"
)
assert.ok(
  bookingPreview.indexOf("if (existingCancellationRefund)") <
    bookingPreview.indexOf(
      "if (payment && !isPaymentSafelySettledForCancellation(payment.status))"
    ),
  "an immutable cancellation attempt must be offered before generic payment-state gating"
)
assert.match(
  accountPage,
  /if \(data\?\.finalizationPending\)[\s\S]*await fetchBookings\(\)/,
  "account cancellation UI must refetch a pending finalization instead of forcing local state"
)
assert.match(
  mobileBooking,
  /lockClassSession[\s\S]*SELECT id FROM "Booking"[\s\S]*SELECT id FROM "Payment"[\s\S]*currentBooking\.status === "CANCELLED"[\s\S]*currentBooking\.status === "NO_SHOW"[\s\S]*existingRollback[\s\S]*paymentHasRefundConflict[\s\S]*status: "CANCELLED"[\s\S]*(ROLLBACK_RESERVED|PAYMENT_REFUND_CONFLICT)/,
  "saved-card confirmation must not resurrect a stopped, rollback-claimed, or refunded booking"
)
assert.match(
  mobileBooking,
  /succeededCardIntent[\s\S]*post-charge rollback[\s\S]*please do not try to pay again/i,
  "saved-card post-charge errors must not invite a second payment"
)

const staffCancellation = readSource("src/lib/staff-booking-cancellation.ts")
assert.ok(
  staffCancellation.indexOf('clientRefundClaim?.status === "SUCCEEDED"') <
    staffCancellation.indexOf("booking.classSession.startTime < new Date()"),
  "staff retry must finalize an exact succeeded refund even if Stripe settled after class start"
)

console.log("customer cancellation safety checks passed")
