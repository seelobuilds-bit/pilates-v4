import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  hasCustomerCancellationCreditRefundConflict,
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

assert.equal(
  hasCustomerCancellationCreditRefundConflict({
    bookingId: "booking_current",
    paymentStatus: "PARTIALLY_REFUNDED",
    refunds: [],
  }),
  true,
  "a partially-refunded compatibility status without ledger evidence must block credit"
)
assert.equal(
  hasCustomerCancellationCreditRefundConflict({
    bookingId: "booking_current",
    paymentStatus: "PARTIALLY_REFUNDED",
    refunds: [
      {
        status: "SUCCEEDED",
        source: "BOOKING_CANCELLATION",
        bookingId: "booking_other_seat",
      },
    ],
  }),
  false,
  "an exact refund for another seat on a shared payment must not block this booking's credit"
)
assert.equal(
  hasCustomerCancellationCreditRefundConflict({
    bookingId: "booking_current",
    paymentStatus: "PARTIALLY_REFUNDED",
    refunds: [
      {
        status: "SUCCEEDED",
        source: "BOOKING_CANCELLATION",
        bookingId: "booking_current",
      },
    ],
  }),
  true,
  "a refund already mapped to this booking must block duplicate credit compensation"
)
assert.equal(
  hasCustomerCancellationCreditRefundConflict({
    bookingId: "booking_current",
    paymentStatus: "PARTIALLY_REFUNDED",
    refunds: [
      {
        status: "SUCCEEDED",
        source: "STRIPE_EXTERNAL",
        bookingId: null,
      },
    ],
  }),
  true,
  "an external partial refund must block a replacement credit with unknown allocation"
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

const safeCancellationTransactionOptions = /\}, \{ maxWait: 10_000, timeout: 30_000 \}\)/g
assert.equal(
  webCancellation.match(safeCancellationTransactionOptions)?.length,
  2,
  "web cancellation must extend both refund-reservation and cancellation transactions"
)
assert.equal(
  mobileCancellation.match(safeCancellationTransactionOptions)?.length,
  2,
  "mobile cancellation must extend both refund-reservation and cancellation transactions"
)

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
    /New customer cancellations never create a payment-provider refund[\s\S]*if \(existingRefundAttempt\)/,
    `${label} cancellation may only execute the legacy refund path for an already-persisted attempt`
  )
  assert.doesNotMatch(
    source,
    /if \(refundAmount > 0 \|\| existingRefundAttempt\)/,
    `${label} cancellation must not reserve a new cash refund from the current policy outcome`
  )
  assert.match(
    source,
    /currentFunding\.kind === "DIRECT_PAYMENT"[\s\S]*isCreditPaymentSnapshotEligible\(currentBooking\.payment\)[\s\S]*hasCustomerCancellationCreditRefundConflict[\s\S]*const cancellationAudit[\s\S]*booking\.update[\s\S]*grantDirectPaymentCancellationCredit/,
    `${label} cancellation must validate a settled payment before atomically cancelling and granting credit`
  )
  assert.match(
    source,
    /grantDirectPaymentCancellationCredit\(tx,[\s\S]*paymentId: currentBooking\.paymentId[\s\S]*locationId:/,
    `${label} direct-payment cancellation credit must retain exact payment and location lineage`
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
  assert.match(
    source,
    /reversal\.kind === "NOT_RESTORED"[\s\S]*No credit was restored because the original credit entitlement could not be safely verified/,
    `${label} cancellation must not claim that an invalid entitlement restored credit`
  )
  assert.match(
    source,
    /const isCreditBooking =[\s\S]*funding\.isCreditFundedBooking[\s\S]*resolveBookingCancellationOutcome\([\s\S]*isCreditBooking,/,
    `${label} cancellation must classify legacy paidAmount/no-Payment bookings as credit-funded rather than attempting a cash refund`
  )
  assert.match(
    source,
    /const currentIsCreditBooking =[\s\S]*currentFunding\.isCreditFundedBooking[\s\S]*isCreditBooking: currentIsCreditBooking/,
    `${label} locked execution must preserve the same legacy-credit classification as its preview`
  )
  assert.match(
    source,
    /isLegacyBenefitPaymentAllocationAmbiguous[\s\S]*paymentCreditGrantCount:[\s\S]*BENEFIT_PAYMENT_ALLOCATION_UNKNOWN/,
    `${label} cancellation must not infer an entire legacy pack or membership payment as one booking's cash refund`
  )
}

assert.match(
  bookingPreview,
  /isPaymentSafelySettledForCancellation\(payment\.status\)[\s\S]*canCancel: false/,
  "booking preview must not offer cancellation while payment is unsettled"
)
assert.match(
  bookingPreview,
  /funding\.kind === "DIRECT_PAYMENT"[\s\S]*isCreditPaymentSnapshotEligible\(payment\)[\s\S]*hasCustomerCancellationCreditRefundConflict[\s\S]*canCancel: false/,
  "booking preview must not promise a credit for a fully refunded or in-flight-refund payment"
)
assert.doesNotMatch(
  bookingPreview,
  /resolveRefundableBookingCashMinor/,
  "credit-only cancellation previews must not require ambiguous per-booking cash allocation"
)
assert.match(
  bookingPreview,
  /getCreditGrantEligibilitySnapshotMap\([\s\S]*creditGrantEvidenceById\.get\(originalCreditDebit\.clientCreditGrantId\)[\s\S]*getCreditNotRestoredReason\([\s\S]*lineageEligible: isCreditGrantEligibilitySnapshotEligible\([\s\S]*creditRestored:/,
  "booking preview must not promise restoration for a grant backed by an ineligible payment"
)
assert.match(
  bookingPreview,
  /funding\.kind === "LEGACY_IMPORTED_CREDIT"[\s\S]*CREDIT_FORFEITED[\s\S]*!originalCreditCannotBeRestored/,
  "legacy paidAmount/no-Payment preview must say that no automatic credit can be restored"
)
assert.match(
  bookingPreview,
  /isLegacyBenefitPaymentAllocationAmbiguous[\s\S]*paymentCreditGrantCount:[\s\S]*older membership or pack booking needs studio review/,
  "booking preview must fail closed instead of advertising a full entitlement-purchase refund"
)
assert.match(
  bookingPreview,
  /classStartTime < now && !existingCancellationRefund/,
  "booking preview must keep a timely persisted refund operation retryable after class start"
)
assert.equal(
  (bookingPreview.match(/resolveStripeCurrencyFromStudio\(studio, \{/g) || []).length,
  2,
  "cancellation previews and persisted refunds must fall back to the booking location's currency"
)
assert.match(
  bookingPreview,
  /locationId: booking\.classSession\.location\.id/,
  "multi-currency studios must not fall back to an unrelated studio-wide currency"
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
const mobileSubscriptionCheckout = mobileBooking.slice(
  mobileBooking.indexOf("async function createMobileSubscriptionPaymentSheet"),
  mobileBooking.indexOf("async function tryBookPaidClassWithSavedCard")
)
const existingMembershipGuard = mobileSubscriptionCheckout.indexOf(
  "const existingMembership = await db.clientBookingPlan.findFirst"
)
const existingMembershipRejection = mobileSubscriptionCheckout.indexOf(
  "if (existingMembership)"
)
const subscriptionProviderWrite = mobileSubscriptionCheckout.indexOf(
  "runtime.stripe.paymentIntents.create("
)
assert.ok(
  existingMembershipGuard >= 0 &&
    existingMembershipRejection > existingMembershipGuard &&
    subscriptionProviderWrite > existingMembershipRejection,
  "mobile checkout must reject an existing membership before charging through another processor"
)

const staffCancellation = readSource("src/lib/staff-booking-cancellation.ts")
assert.ok(
  staffCancellation.indexOf('clientRefundClaim?.status === "SUCCEEDED"') <
    staffCancellation.indexOf("booking.classSession.startTime < new Date()"),
  "staff retry must finalize an exact succeeded refund even if Stripe settled after class start"
)
assert.match(
  staffCancellation,
  /reversal\.kind === "NOT_RESTORED"[\s\S]*creditNotRestoredReason[\s\S]*restoredCredit,/,
  "staff cancellation must not claim that a refunded or void grant was restored"
)

console.log("customer cancellation safety checks passed")
