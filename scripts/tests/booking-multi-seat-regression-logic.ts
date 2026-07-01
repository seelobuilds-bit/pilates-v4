import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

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
  /stripe\.refunds\.create/,
  "confirm-payment should automatically refund if booking creation throws after payment succeeds",
)
assert.match(
  confirmPaymentRoute,
  /INTRO_INELIGIBLE/,
  "confirm-payment should reject intro offers when the client already has bookings",
)
assert.match(
  confirmPaymentRoute,
  /intro offers are only available for your first booking/i,
  "confirm-payment should return a clear first-booking-only intro message",
)
assert.match(
  readSource("src/app/api/booking/[subdomain]/create-payment-intent/route.ts"),
  /previousBooking[\s\S]*intro offers are only available for your first booking/i,
  "create-payment-intent should block intro offers before charging existing clients",
)
assert.match(
  stripeWebhookRoute,
  /recoverSucceededBookingPaymentIntent/,
  "Stripe payment_intent.succeeded webhook should recover missing single-class bookings",
)
assert.match(
  stripeWebhookRoute,
  /existingPaymentBooking/,
  "Stripe booking recovery must be idempotent when bookings already exist for the payment",
)

for (const source of [cancellationRoute, mobileCancellationRoute]) {
  assert.match(
    source,
    /alreadyRefundedAmount = Math\.max\(0, booking\.payment\.refundedAmount \|\| 0\)/,
    "cancellation should allow additional partial refunds on shared multi-seat payments",
  )
  assert.match(
    source,
    /cumulativeRefundedAmount = alreadyRefundedAmount \+ refundedAmount/,
    "cancellation should store cumulative refunded amount for shared payments",
  )
  assert.doesNotMatch(
    source,
    /status === "REFUNDED" \|\| booking\.payment\.status === "PARTIALLY_REFUNDED"/,
    "PARTIALLY_REFUNDED must not block later seat refunds",
  )
}

assert.match(
  staffBookingHelper,
  /resolveStripeAccountFromStudio\(studio,[\s\S]*locationId: classSession\.locationId/,
  "staff/teacher booking should resolve currency/account from the class location",
)
assert.match(
  staffBookingHelper,
  /mode === "existing_card"[\s\S]*paymentAccount\.currency \|\| studio\.stripeCurrency/,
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
  /\$\{slot\.spotsLeft\}\/\$\{slot\.capacity\} spots left/,
  "booking flow slot cards should show spots left against total capacity",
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
