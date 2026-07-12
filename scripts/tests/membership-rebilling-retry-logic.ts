import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const source = readFileSync(join(root, "src/lib/client-booking-plans.ts"), "utf8")
const bookPage = readFileSync(join(root, "src/app/(booking)/[subdomain]/book/page.tsx"), "utf8")
const embedPage = readFileSync(join(root, "src/app/(booking)/[subdomain]/embed/page.tsx"), "utf8")
const cronInventory = readFileSync(join(root, "docs/operational-cron-inventory.md"), "utf8")

assert.match(source, /const MEMBERSHIP_REBILL_MAX_RETRIES = 5/, "membership rebilling should allow five retries")
assert.match(source, /const MEMBERSHIP_REBILL_RETRY_DELAY_DAYS = 1/, "membership retries should run daily")
assert.match(source, /status: "pending_payment"/, "failed renewals should move to pending_payment")
assert.match(source, /status: "pending_payment"[\s\S]*resolveMembershipRebillingAttempt/, "pending_payment plans should be considered for retry")
assert.match(source, /failedBillingAt: \{ lte: now \}/, "imported pending-payment plans should be retried from their failed billing date")
assert.match(source, /currentIntervalStart \|\| plan\.failedBillingAt \|\| plan\.nextChargeAt/, "pending-payment retries should bill the unpaid current interval, not the next future interval")
assert.match(source, /status: "active", nextChargeAt: \{ lte: now \}/, "active memberships should only bill when their due timestamp has arrived")
assert.match(source, /failedAttempts > MEMBERSHIP_REBILL_MAX_RETRIES/, "future bookings should only be released after all retries are exhausted")
assert.match(source, /membership_rebill_\$\{plan\.id\}_\$\{intervalStart\.getTime\(\)\}_attempt_\$\{attemptNumber\}/, "each retry should create a distinct payment attempt row")
assert.match(source, /idempotencyKey: stripeIdempotencyKey/, "Stripe attempts should be idempotent per membership interval and attempt")
assert.match(source, /cancelFutureMembershipReservationBookings/, "final failure should release reserved future-credit bookings")
assert.match(source, /metadata: mergeMembershipRebillingState\(plan\.metadata, null\)/, "successful renewal should clear retry state")
assert.match(source, /futureBookingsCancelled/, "cron result should expose released future booking count")

const cancellationStart = source.indexOf(
  "async function cancelFutureMembershipReservationBookings"
)
const cancellationEnd = source.indexOf(
  "function scheduleCancelledReservationJobs",
  cancellationStart
)
const cancellationSource = source.slice(cancellationStart, cancellationEnd)
const cancellationLock = cancellationSource.indexOf('SELECT id FROM "Booking"')
const authoritativeReread = cancellationSource.indexOf("const lockedReservations")
const settledDebitCheck = cancellationSource.indexOf("const settledDebit")
const exactDebitReversal = cancellationSource.indexOf(
  "await reverseClientCreditDebitForBooking"
)
const bookingCancellation = cancellationSource.indexOf(
  "const cancelled = await tx.booking.updateMany"
)
assert.ok(cancellationStart >= 0 && cancellationEnd > cancellationStart)
assert.match(
  cancellationSource,
  /bookingIds[\s\S]*\.sort\(\)[\s\S]*FOR UPDATE/,
  "future reservation cancellation should lock booking rows in deterministic order"
)
assert.ok(
  cancellationLock >= 0 &&
    authoritativeReread > cancellationLock &&
    settledDebitCheck > authoritativeReread &&
    exactDebitReversal > settledDebitCheck &&
    bookingCancellation > exactDebitReversal,
  "future reservation cancellation should lock, re-read, reverse a committed settlement debit, then cancel"
)
assert.match(
  cancellationSource,
  /reason: "membership_future_booking_settled"[\s\S]*delta: \{ lt: 0 \}/,
  "only a committed settlement debit should trigger exact credit reversal"
)

const scheduledPauseStart = source.indexOf(
  "const cancelledBookingIds = await db.$transaction",
  source.indexOf("const scheduledPause")
)
const scheduledPauseCancellation = source.indexOf(
  "await cancelFutureMembershipReservationBookings",
  scheduledPauseStart
)
const scheduledPauseGrantExpiry = source.indexOf(
  "await expireClientCreditGrants",
  scheduledPauseStart
)
assert.ok(
  scheduledPauseCancellation >= 0 &&
    scheduledPauseGrantExpiry > scheduledPauseCancellation,
  "scheduled pause should lock/cancel reservations before any grant expiry mutation"
)

assert.match(bookPage, /still fails after retries/, "booking page should explain future reservations are released after retries")
assert.match(embedPage, /still fails after retries/, "embed booking page should explain future reservations are released after retries")
assert.match(cronInventory, /five daily retries/, "cron inventory should document the retry policy")

console.log("Membership rebilling retry logic passed")
