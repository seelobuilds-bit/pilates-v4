import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { formatPublicAvailability } from "../../src/lib/public-booking-availability"

const repoRoot = process.cwd()

function readSource(path: string) {
  return readFileSync(join(repoRoot, path), "utf8")
}

const bookingPage = readSource("src/app/(booking)/[subdomain]/book/page.tsx")
const embedPage = readSource("src/app/(booking)/[subdomain]/embed/page.tsx")
const confirmPaymentRoute = readSource("src/app/api/booking/[subdomain]/confirm-payment/route.ts")
const creditBookingRoute = readSource("src/app/api/booking/[subdomain]/book/route.ts")
const createPaymentIntentRoute = readSource("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
const stripeWebhookRoute = readSource("src/app/api/webhooks/stripe/route.ts")
const cancellationRoute = readSource("src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route.ts")
const mobileCancellationRoute = readSource("src/app/api/mobile/schedule/cancel/route.ts")
const teacherAddBookingRoute = readSource("src/app/api/teacher/schedule/[classId]/bookings/route.ts")
const teacherClassDetailRoute = readSource("src/app/api/teacher/schedule/[classId]/route.ts")
const teacherClassDetailPage = readSource("src/app/(dashboard)/teacher/schedule/[classId]/page.tsx")
const teacherSchedulePage = readSource("src/app/(dashboard)/teacher/schedule/page.tsx")
const bookingSelectionSteps = readSource("src/components/booking/booking-selection-steps.tsx")
const staffBookingHelper = readSource("src/lib/staff-class-booking.ts")

assert.match(
  bookingPage,
  /await handlePaymentSuccess\(data\.paymentIntentId\)/,
  "saved-card checkout must finalize through confirm-payment so bookings are created",
)
assert.match(
  embedPage,
  /await handlePaymentSuccess\(data\.paymentIntentId\)/,
  "embed saved-card checkout must finalize through confirm-payment so bookings are created",
)
assert.match(
  bookingPage,
  /data\.savedPaymentMethod \|\| data\.savedCard/,
  "booking checkout must read the saved-card payload returned by create-payment-intent",
)
assert.match(
  embedPage,
  /data\.savedPaymentMethod \|\| data\.savedCard \|\| null/,
  "embed checkout must keep reading the saved-card payload returned by create-payment-intent",
)
assert.doesNotMatch(
  bookingPage,
  /data\.booking\?\.className[\s\S]{0,800}onSuccess\(/,
  "saved-card checkout should not bypass booking creation by calling onSuccess directly",
)
assert.doesNotMatch(
  embedPage,
  /data\.booking\?\.className[\s\S]{0,800}onSuccess\(/,
  "embed saved-card checkout should not bypass booking creation by calling onSuccess directly",
)

for (const [label, source] of [
  ["booking page", bookingPage],
  ["embed", embedPage],
] as const) {
  assert.match(
    source,
    /paymentIntentRequested/,
    `${label} should gate Stripe PaymentIntent creation behind an explicit checkout confirmation`,
  )
  assert.match(
    source,
    /if \(!paymentIntentRequested\) return/,
    `${label} should not initialize Stripe until the client confirms the payment step`,
  )
  assert.match(
    source,
    /Confirm and continue to payment/,
    `${label} should show a deliberate confirmation action before preparing Stripe payment`,
  )
  assert.match(
    source,
    /setPaymentIntentRequested\(false\)/,
    `${label} should reset payment confirmation when checkout choices change`,
  )
}

for (const source of [confirmPaymentRoute, creditBookingRoute]) {
  assert.match(source, /bookingGroupId/, "multi-seat bookings should be grouped")
  assert.match(source, /seatNumber/, "multi-seat bookings should store seat numbers")
  assert.match(source, /attendeeName/, "multi-seat bookings should store attendee labels")
  assert.match(
    source,
    /availability\.spotsLeft < (seatQuantity|quantityForSession\(session\.id\))/,
    "multi-seat booking should check full requested quantity"
  )
}

for (const [label, source] of [
  ["booking page", bookingPage],
  ["embed", embedPage],
] as const) {
  assert.match(
    source,
    /selectedLocationCredits > 0/,
    `${label} should let multi-class schedule selections use available credits even when card payment is needed for remaining spots`,
  )
  assert.match(
    source,
    /Remaining drop-in classes/,
    `${label} should show remaining paid drop-in classes when selected credits only cover part of the booking`,
  )
  assert.match(
    source,
    /shouldApplySingleCredits[\s\S]*bookingType === "single"[\s\S]*selectedLocationCredits > 0/,
    `${label} should price the Drop-in option with available credits before the user clicks it`,
  )
}

assert.match(
  creditBookingRoute,
  /normalizeClassSessionQuantities/,
  "credit booking route should accept multiple selected class sessions",
)
assert.match(
  creditBookingRoute,
  /creditBalance < totalBookedSeats/,
  "credit booking route should require enough credits for every selected class/spot",
)
assert.match(
  creditBookingRoute,
  /classSessionId: \{ in: classSessionIds \}/,
  "credit booking route should reject duplicate bookings across the selected schedule classes",
)
assert.match(
  createPaymentIntentRoute,
  /useCredit: rawUseCredit/,
  "payment intent route should accept the user's choice to apply existing credits before card payment",
)
assert.match(
  createPaymentIntentRoute,
  /singleSeatPrices\.slice\(existingCreditsApplied\)/,
  "single-class schedule checkout should only charge for spots not covered by existing credits",
)
assert.match(
  confirmPaymentRoute,
  /bookingType === "single" && existingCreditsApplied > 0/,
  "payment confirmation should debit existing credits used alongside card payment for single-class checkout",
)

assert.match(
  confirmPaymentRoute,
  /Payment succeeded but booking creation failed/,
  "confirm-payment should handle post-payment booking errors explicitly",
)
assert.match(
  confirmPaymentRoute,
  /reservePaymentRefundAttempt[\s\S]*executeReservedPaymentRefund/,
  "confirm-payment should automatically refund if booking creation throws after payment succeeds",
)
assert.match(
  confirmPaymentRoute,
  /paymentIntent\.amount !== payment\.amount[\s\S]*receivedAmountMinor !== payment\.amount[\s\S]*intentCurrency !== normalizeCurrencyCode\(payment\.currency\)/,
  "confirm-payment must verify the exact provider amount and currency before creating bookings",
)
assert.match(
  confirmPaymentRoute,
  /committedRefunds[\s\S]*hasConflictingCommittedRefund/,
  "confirm-payment must not create bookings against a refund-committed payment",
)
assert.match(
  confirmPaymentRoute,
  /INTRO_INELIGIBLE/,
  "confirm-payment should reject intro offers when the client already has bookings",
)
assert.match(
  confirmPaymentRoute,
  /the intro offer isn't available on your account/i,
  "confirm-payment should return a clear intro message",
)
// Who may buy the intro is the studio's Welcome offer rule (src/lib/intro-offer-eligibility.ts).
assert.match(
  readSource("src/app/api/booking/[subdomain]/create-payment-intent/route.ts"),
  /if \(bookingType === "intro"\) \{[\s\S]{0,200}isClientIntroEligible\([\s\S]{0,200}introIneligibleMessage\(introRule\)/,
  "create-payment-intent should block intro offers before charging clients who can't buy it",
)
assert.match(
  stripeWebhookRoute,
  /recoverSucceededBookingPaymentIntent/,
  "Stripe payment_intent.succeeded webhook should recover missing single-class bookings",
)
const paymentIntentRecovery = stripeWebhookRoute.slice(
  stripeWebhookRoute.indexOf("async function recoverSucceededBookingPaymentIntent"),
  stripeWebhookRoute.indexOf("async function handlePaymentFailed"),
)
assert.ok(
  paymentIntentRecovery.indexOf("lockClassSession(tx, classSessionId)") <
    paymentIntentRecovery.indexOf('SELECT id FROM "Payment"'),
  "Stripe booking recovery should lock ClassSession before Payment",
)
assert.match(
  paymentIntentRecovery,
  /status: \{ in: \[\.\.\.COMMITTED_REFUND_STATUSES\] \}/,
  "Stripe booking recovery should fail closed around every committed refund lifecycle state",
)
assert.match(
  paymentIntentRecovery,
  /booking\.status === "CONFIRMED" \|\| booking\.status === "COMPLETED"/,
  "only confirmed/completed rows may count as fulfilled payment bookings",
)
assert.match(
  paymentIntentRecovery,
  /stopPendingPaymentBookings[\s\S]*status: "PENDING"[\s\S]*status: "CANCELLED"/,
  "a charged PENDING reservation must be stopped before its exact rollback is reserved",
)
assert.match(
  paymentIntentRecovery,
  /paymentBookings\.length > 0[\s\S]*reserveRollback\("BOOKING_CANCELLED_BEFORE_PAYMENT_WEBHOOK_RECOVERY"\)/,
  "a paid Payment with only cancelled/no-show bookings should reserve a durable rollback",
)
assert.match(
  paymentIntentRecovery,
  /bookingType !== "single"[\s\S]*!isSingleSessionRecovery[\s\S]*!seatMetadataMatches[\s\S]*reserveRollback\("NON_SINGLE_PAYMENT_WEBHOOK_RECOVERY_UNSAFE"\)/,
  "non-single PaymentIntent recovery should refund rather than strand an unrecoverable charge",
)
assert.match(
  paymentIntentRecovery,
  /resolvedCashAmountsMinor[\s\S]*amount <= 0[\s\S]*BOOKING_CASH_ALLOCATION_REQUIRES_CREDIT_RECOVERY/,
  "webhook recovery must refund rather than create a credit-funded seat without its debit",
)
assert.match(
  paymentIntentRecovery,
  /executeBookingConfirmationRollback\(result\.refundAttemptId, "payment_intent\.succeeded"\)/,
  "PaymentIntent rollback should execute only after the recovery transaction commits",
)

const checkoutRecovery = stripeWebhookRoute.slice(
  stripeWebhookRoute.indexOf("async function handleCheckoutComplete"),
  stripeWebhookRoute.indexOf("async function buildMerchOrderStockReservations"),
)
assert.ok(
  checkoutRecovery.indexOf("lockClassSession(tx, classSessionId)") <
    checkoutRecovery.indexOf('SELECT id FROM "Payment"'),
  "Checkout recovery should lock ClassSession before Payment",
)
assert.match(checkoutRecovery, /COMMITTED_REFUND_STATUSES/)
assert.match(checkoutRecovery, /currentPayment\.status === "REFUNDED"/)
assert.match(checkoutRecovery, /currentPayment\.status === "PARTIALLY_REFUNDED"/)
assert.match(
  checkoutRecovery,
  /executeBookingConfirmationRollback\(result\.refundAttemptId, "checkout\.session\.completed"\)/,
  "Checkout rollback should execute only after the recovery transaction commits",
)

const paymentFailedHandler = stripeWebhookRoute.slice(
  stripeWebhookRoute.indexOf("async function handlePaymentFailed"),
  stripeWebhookRoute.indexOf("async function handleStorePaymentFailed"),
)
assert.match(paymentFailedHandler, /SELECT id FROM "Payment"[\s\S]*FOR UPDATE/)
assert.match(paymentFailedHandler, /COMMITTED_REFUND_STATUSES/)
assert.match(
  paymentFailedHandler,
  /currentPayment\.status === "SUCCEEDED"[\s\S]*currentPayment\.status === "REFUNDED"[\s\S]*currentPayment\.status === "PARTIALLY_REFUNDED"/,
  "a stale payment_failed webhook must not overwrite succeeded/refunded state",
)

for (const source of [cancellationRoute, mobileCancellationRoute]) {
  assert.doesNotMatch(
    source,
    /resolveRefundableBookingCashMinor/,
    "credit-only cancellation should not need to infer a cash refund allocation",
  )
  assert.match(
    source,
    /if \(existingRefundAttempt\)[\s\S]*reservePaymentRefundAttempt[\s\S]*executeReservedPaymentRefund/,
    "only a refund attempt persisted before the credit policy may continue to Stripe",
  )
  assert.match(
    source,
    /grantDirectPaymentCancellationCredit\(tx,[\s\S]*bookingId:[\s\S]*paymentId: currentBooking\.paymentId/,
    "each cancelled seat should receive one booking-specific, payment-linked credit",
  )
  assert.doesNotMatch(
    source,
    /cumulativeRefundedAmount|alreadyRefundedAmount/,
    "shared-payment refunds must not increment a compatibility total blindly",
  )
}

assert.match(
  staffBookingHelper,
  /resolveStripePaymentRoute\(studio,[\s\S]*locationId: classSession\.locationId/,
  "staff/teacher booking should resolve its processor route from the class location",
)
assert.match(
  staffBookingHelper,
  /mode === "existing_card"[\s\S]*paymentRoute\.currency \|\| studio\.stripeCurrency/,
  "card-on-file staff bookings should not fall back to USD before location currency",
)
assert.match(
  teacherClassDetailRoute,
  /paymentCurrency/,
  "teacher class detail should expose the resolved class-location payment currency",
)
assert.match(
  teacherClassDetailPage,
  /Currency follows this class&apos;s location\/payment account/,
  "teacher add-booking UI should explain that currency follows the class location",
)
assert.match(
  bookingSelectionSteps,
  /formatPublicAvailability\(\{[\s\S]*spotsLeft: slot\.spotsLeft[\s\S]*capacity: slot\.capacity[\s\S]*display: availabilityDisplay/,
  "booking flow slot cards should use the configured availability formatter with exact seat counts",
)
// RRF-050: the formatter must give each studio the rule it agreed (checked live 25 Sep 2026).
// Reformed shows exact places; Riverflow shows "Available" until 2 or fewer places are left.
assert.equal(
  formatPublicAvailability({ spotsLeft: 6, capacity: 10, display: "exact", lowAvailabilityThreshold: 2 }),
  "6/10 spots left",
  "Reformed (exact) should show the exact seats left against capacity",
)
assert.equal(
  formatPublicAvailability({ spotsLeft: 2, capacity: 10, display: "exact", lowAvailabilityThreshold: 2 }),
  "2/10 spots left",
  "Reformed (exact) should keep exact counts when nearly full",
)
assert.equal(
  formatPublicAvailability({ spotsLeft: 3, capacity: 10, display: "low_only", lowAvailabilityThreshold: 2 }),
  "Available",
  "Riverflow (low only, 2) should not show counts above its threshold",
)
assert.equal(
  formatPublicAvailability({ spotsLeft: 2, capacity: 10, display: "low_only", lowAvailabilityThreshold: 2 }),
  "2 spots remaining",
  "Riverflow (low only, 2) should show the count at its threshold",
)
assert.match(
  teacherSchedulePage,
  /No classes scheduled[\s\S]*scheduled/,
  "teacher mobile schedule should summarize the selected day's classes before the full week",
)
assert.match(
  teacherSchedulePage,
  /hidden border-0 shadow-sm md:block/,
  "teacher mobile schedule should hide the heavier weekly controls/calendar on phones",
)
assert.match(
  staffBookingHelper,
  /if \(existingBooking\) return \{ kind: "DUPLICATE" as const \}/,
  "teacher add-booking should reject an already-booked existing client",
)
assert.match(
  staffBookingHelper,
  /DUPLICATE: 409/,
  "duplicate teacher add-booking should return a conflict response",
)
assert.match(
  teacherAddBookingRoute,
  /allowedModes:[\s\S]*"existing_external"[\s\S]*"existing_card"[\s\S]*"guest"[\s\S]*"create_client"/,
  "teacher schedule add-booking route should keep teacher-safe booking modes",
)
assert.match(
  staffBookingHelper,
  /bookingGroupId = seatQuantity > 1/,
  "staff-created multi-slot bookings should be grouped",
)

console.log("Booking multi-seat regression logic passed")
