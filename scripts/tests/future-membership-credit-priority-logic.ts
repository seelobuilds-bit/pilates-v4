import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

function read(relativePath: string) {
  return readFileSync(join(process.cwd(), relativePath), "utf8")
}

function assertBalancePrecedesResolution(
  source: string,
  startAt: number,
  balanceMarker: string,
  label: string,
  zeroBalanceMarker: string,
  resolutionMarker = "futureMembershipReservation = await resolveFutureMembershipBookingReservation"
) {
  const currentBalance = source.indexOf(balanceMarker, startAt)
  const zeroBalanceGuard = source.indexOf(zeroBalanceMarker, currentBalance)
  const futureResolution = source.indexOf(resolutionMarker, zeroBalanceGuard)
  assert.ok(
    currentBalance >= startAt &&
      zeroBalanceGuard > currentBalance &&
      futureResolution > zeroBalanceGuard,
    `${label} must check current credits first and only resolve a future membership at zero`
  )
  return { currentBalance, futureResolution }
}

const webRoute = read("src/app/api/booking/[subdomain]/book/route.ts")
assertBalancePrecedesResolution(
  webRoute,
  webRoute.indexOf("let futureMembershipReservation"),
  "const creditBalance = await getClientCreditBalance",
  "web booking",
  "if (creditBalance === 0)",
  "await resolveFutureMembershipBookingReservation"
)
assert.match(
  webRoute,
  /if \(futureMembershipReservation\) \{[\s\S]*remainingFutureCredits < totalBookedSeats[\s\S]*\} else if \(creditBalance < totalBookedSeats\)/,
  "multi-seat web booking must validate the chosen future interval as one atomic source"
)
assert.match(
  webRoute,
  /if \(shouldFundWithCredit && !futureMembershipReservation\)/,
  "a future reservation must not consume or auto-renew a current-credit pack"
)
assert.match(
  webRoute,
  /for \(const session of orderedClassSessions\)[\s\S]*resolveFutureMembershipBookingReservation[\s\S]*resolvedFutureReservations\.length !== orderedClassSessions\.length/,
  "every class in a multi-class cart must resolve against the same future-credit decision"
)
assert.match(
  webRoute,
  /reservation\.planId === firstReservation\.planId[\s\S]*reservation\.intervalStart\.getTime\(\) === firstReservation\.intervalStart\.getTime\(\)[\s\S]*reservation\.intervalEnd\.getTime\(\) === firstReservation\.intervalEnd\.getTime\(\)/,
  "multi-class carts must not share one reservation across different membership intervals"
)
assert.match(
  webRoute,
  /requestedFutureMembershipPlanId && creditBalance > 0[\s\S]*Current credits are available and must be used before next membership credits/,
  "a stale future-membership selection must fail closed while a current credit remains"
)
assert.match(
  webRoute,
  /allSelectedClassesArePaid[\s\S]*allSelectedClassesAreFree[\s\S]*shouldFundWithCredit = shouldUseCredit && allSelectedClassesArePaid/,
  "free classes must never consume or reserve a class credit"
)

const paymentIntentRoute = read(
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts"
)
assert.match(
  paymentIntentRoute,
  /futureMembershipPlanId[\s\S]*Next membership credits cannot be combined with card payment/,
  "partial future-credit plus card checkout must fail before a PaymentIntent is created"
)

const reallocationScript = read(
  "scripts/reallocate-premature-future-membership-reservations.ts"
)
assert.match(
  reallocationScript,
  /--target=staging or --target=production/,
  "the historical correction must require an explicit database target"
)
assert.match(
  reallocationScript,
  /--studios=<comma-separated allowlist>/,
  "the historical correction must require an explicit studio allowlist"
)
assert.match(
  reallocationScript,
  /Refusing to apply without --expected-count[\s\S]*Refusing to apply without --expected-snapshot/,
  "the historical correction must require exact dry-run confirmations before applying"
)
assert.match(
  reallocationScript,
  /balanceAfter: \{ gt: 0 \}[\s\S]*reason: "membership_future_booking"[\s\S]*status: \{ in: \["PENDING", "CONFIRMED"\] \}[\s\S]*classSession: \{ startTime: \{ gt: now \} \}[\s\S]*creditLedger: \{ none: \{ delta: \{ lt: 0 \} \} \}/,
  "the historical correction must only discover active upcoming reservations that have not already spent a credit"
)
assert.match(
  reallocationScript,
  /blocked\.length > 0[\s\S]*require manual review/,
  "the historical correction must fail closed when any discovered reservation is ambiguous"
)

const bookingPlans = read("src/lib/client-booking-plans.ts")
assert.match(
  bookingPlans,
  /function canOfferFutureMembershipReservations[\s\S]*providerPaymentInfrastructureEnabled\(\)[\s\S]*resolveInternalRebillingAccess\(studio\)\.ok/,
  "future reservations must remain behind the provider-infrastructure and internal-rebilling safety gates"
)
assert.match(
  bookingPlans,
  /listAvailableFutureMembershipCreditPlans[\s\S]*stripeProcessor: STRIPE_PROCESSOR_PRIMARY[\s\S]*providerBillingAgreements: \{ none: \{\} \}[\s\S]*stripeProcessor: "PROVIDER_NEUTRAL"[\s\S]*providerBillingAgreements: \{ some: \{\} \}[\s\S]*hasRunnableMembershipRenewalDetails\(plan, \{/,
  "future previews must use the exact legacy-or-provider-neutral renewal union"
)
assert.match(
  bookingPlans,
  /listAvailableFutureMembershipCreditPlans[\s\S]*isPauseForInterval\([\s\S]*countFutureMembershipReservations[\s\S]*remainingFutureCredits <= 0/,
  "future previews must account for paused periods and already reserved capacity"
)
const dueRebillingStart = bookingPlans.indexOf(
  "export async function processDueClientMembershipRebilling"
)
const clientCancellationStart = bookingPlans.indexOf(
  "export async function cancelClientBookingPlan",
  dueRebillingStart
)
assert.ok(
  dueRebillingStart >= 0 && clientCancellationStart > dueRebillingStart,
  "due membership rebilling service must exist"
)
const dueRebilling = bookingPlans.slice(
  dueRebillingStart,
  clientCancellationStart
)
assert.match(
  dueRebilling,
  /if \(claim\.count !== 1\)[\s\S]*claimedPlanState = await db\.clientBookingPlan\.findUnique[\s\S]*claimedPlanMetadata[\s\S]*readMembershipPauseState\(claimedPlanMetadata\)/,
  "due rebilling must re-read pause metadata after claiming a stale candidate snapshot"
)
assert.match(
  dueRebilling,
  /const currentPlan = await lockAndReadRenewalPlanForSettlement[\s\S]*metadata: mergeMembershipRebillingState\(currentPlan\.metadata, null\)/,
  "renewal settlement must preserve concurrently committed membership pause metadata"
)
assert.doesNotMatch(
  dueRebilling,
  /metadata: mergeMembershipRebillingState\(plan\.metadata, null\)/,
  "due renewal settlement must not overwrite fresh metadata with its candidate snapshot"
)
assert.match(
  bookingPlans,
  /const bookedClasses = await tx\.booking\.findMany[\s\S]*bookedClasses\.some\([\s\S]*bookedClass\.classSession\.startTime < input\.reservation\.intervalStart[\s\S]*bookedClass\.classSession\.startTime >= input\.reservation\.intervalEnd[\s\S]*outside the reserved membership period/,
  "the batched reservation writer must independently reject every out-of-interval class"
)
assert.match(
  bookingPlans,
  /createFutureMembershipBookingReservations[\s\S]*const currentStudio = await tx\.studio\.findUnique[\s\S]*canOfferFutureMembershipReservations\(currentStudio\)[\s\S]*stripeProcessor: STRIPE_PROCESSOR_PRIMARY[\s\S]*providerBillingAgreements: \{ none: \{\} \}[\s\S]*stripeProcessor: "PROVIDER_NEUTRAL"[\s\S]*providerBillingAgreements: \{ some: \{\} \}[\s\S]*hasRunnableMembershipRenewalDetails\(currentPlan, \{[\s\S]*isPauseForInterval\([\s\S]*input\.reservation\.intervalStart/,
  "the reservation writer must re-check the same legacy-or-provider authority and pause state under the lock"
)
assert.match(
  bookingPlans,
  /reservedCredits \+ bookingIds\.length > input\.reservation\.creditsPerInterval[\s\S]*clientCreditLedger\.createMany/,
  "future membership batches must reserve all selected classes atomically with one capacity check"
)
assert.match(
  bookingPlans,
  /reallocateFutureMembershipReservationToCurrentCredit[\s\S]*balanceAfter <= 0[\s\S]*booking\.creditLedger\.length > 0[\s\S]*currentCredits <= 0[\s\S]*decrementClientCredits[\s\S]*FUTURE_MEMBERSHIP_CURRENT_REALLOCATION_REASON/,
  "existing wrong-rule reservations must only be reallocated after locked safety checks and one current-credit debit"
)
assert.match(
  bookingPlans,
  /settleFutureMembershipReservations[\s\S]*creditLedger: \{[\s\S]*reason: "membership_future_booking"[\s\S]*delta: 0/,
  "renewal settlement must ignore reservations already reallocated to current credits"
)
assert.match(
  bookingPlans,
  /cancelClientBookingPlan[\s\S]*cancelFutureMembershipReservationBookings[\s\S]*source: "membership_client_cancellation"[\s\S]*scheduleCancelledReservationJobs/,
  "cancelling membership renewal must release bookings reserved against that future period"
)
const pauseFunctionStart = bookingPlans.indexOf(
  "export async function pauseClientBookingPlan"
)
assert.ok(pauseFunctionStart >= 0, "membership pause service must exist")
const pauseFunction = bookingPlans.slice(pauseFunctionStart)
const pausePlanTransactionStart = pauseFunction.indexOf(
  "const pauseResult = await db.$transaction"
)
const pauseCleanupStart = pauseFunction.indexOf(
  "const cancelledBookingIds = await db.$transaction"
)
assert.ok(
  pausePlanTransactionStart >= 0 && pauseCleanupStart > pausePlanTransactionStart,
  "pausing must commit the locked plan update before reservation cleanup starts"
)
const pausePlanTransaction = pauseFunction.slice(
  pausePlanTransactionStart,
  pauseCleanupStart
)
assert.match(
  pausePlanTransaction,
  /SELECT id FROM "ClientBookingPlan"[\s\S]*FOR UPDATE[\s\S]*const currentPlan = await tx\.clientBookingPlan\.findFirst[\s\S]*await tx\.clientBookingPlan\.update/,
  "pausing must lock and re-read the plan before committing the pause"
)
assert.doesNotMatch(
  pausePlanTransaction,
  /cancelFutureMembershipReservationBookings/,
  "the plan-lock transaction must not nest Booking-lock cleanup"
)
assert.match(
  pauseFunction.slice(pauseCleanupStart),
  /cancelFutureMembershipReservationBookings[\s\S]*source: "membership_client_pause"[\s\S]*scheduleCancelledReservationJobs\(cancelledBookingIds\)/,
  "reservation cleanup must run in a second transaction after the pause commits"
)

const meRoute = read("src/app/api/booking/[subdomain]/me/route.ts")
assert.match(
  meRoute,
  /listAvailableFutureMembershipCreditPlans\(db,[\s\S]*reservedCredits: plan\.reservedCredits[\s\S]*remainingFutureCredits: plan\.remainingFutureCredits/,
  "the web profile preview must use the shared eligible-capacity calculation"
)

for (const pagePath of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
]) {
  const page = read(pagePath)
  assert.match(
    page,
    /selectedFutureMembershipPlan \? "Use next membership credit" : "Use class credits"/,
    `${pagePath} must label the future-period credit explicitly`
  )
  assert.match(
    page,
    /selectedFutureMembershipPlan[\s\S]*remainingFutureCredits[\s\S]*next billing period/,
    `${pagePath} must show the future-period source and remaining reserved capacity`
  )
  assert.match(
    page,
    /resolveFutureMembershipCreditSelection[\s\S]*candidate\.remainingFutureCredits >= input\.seatCount[\s\S]*requiresSeparateBooking: hasFuturePeriodSelection && !plan/,
    `${pagePath} must only use future credits when one exact period covers the whole checkout`
  )
  assert.match(
    page,
    /currentCredits: number[\s\S]*if \(input\.currentCredits > 0\) \{[\s\S]*plan: null,[\s\S]*currentCredits: selectedLocationCredits/,
    `${pagePath} must suppress future membership credits until current credits reach zero`
  )
  assert.match(
    page,
    /effectiveUseCredit[\s\S]*futureMembershipPlanId:[\s\S]*selectedFutureMembershipPlan\?\.id/,
    `${pagePath} must submit the exact future plan and block partial future-credit card checkout`
  )
}

const mobileScheduleRoute = read("src/app/api/mobile/schedule/route.ts")
assert.match(
  mobileScheduleRoute,
  /listAvailableFutureMembershipCreditPlans\(db,[\s\S]*futureMembershipPlans\.find/,
  "the mobile schedule must reuse the shared future-plan preview instead of duplicating eligibility rules"
)

const mobileSessionRoute = read("src/app/api/mobile/schedule/[sessionId]/route.ts")
assert.match(
  mobileSessionRoute,
  /futureMembershipCredit[\s\S]*resolveFutureMembershipBookingReservation\(db,/,
  "mobile session details must calculate future eligibility for zero-credit clients"
)
assert.match(
  mobileSessionRoute,
  /shouldUseFutureMembershipCredit\s*=\s*params\.clientCredits <= 0 && params\.futureMembershipCreditAvailable[\s\S]*canBook && isPaidClass && shouldUseFutureMembershipCredit/,
  "mobile session details must never select a future plan while current credits remain"
)

const mobileRoute = read("src/app/api/mobile/schedule/book/route.ts")
assert.doesNotMatch(
  mobileRoute,
  /body\?\.useCredit === true && availableCredits <= 0/,
  "mobile preview must preserve explicit credit selection semantics"
)

const mobileNewBookingStart = mobileRoute.indexOf(
  "const bookingDecision = await db.$transaction"
)
const { currentBalance, futureResolution } = assertBalancePrecedesResolution(
  mobileRoute,
  mobileNewBookingStart,
  "const currentCredits = await getClientCreditBalance",
  "mobile new booking",
  "if (futureMembershipPlanId && currentCredits <= 0)"
)
const nextNoCredit = mobileRoute.indexOf(
  "if (!futureMembershipReservation && currentCredits <= 0)",
  currentBalance
)
assert.ok(
  nextNoCredit > futureResolution,
  "mobile booking may reject a zero balance only after checking an explicitly selected future reservation"
)
assert.match(
  mobileRoute.slice(currentBalance, futureResolution),
  /futureMembershipPlanId && currentCredits > 0[\s\S]*MOBILE_CURRENT_CREDIT_FIRST_ERROR/,
  "mobile booking must reject a stale future selection while current credits remain"
)

assert.doesNotMatch(
  mobileRoute,
  /reactivationDecision|reactivationData|mobile_booking_reactivated|Booking reactivated/,
  "mobile rebooking must not reactivate a cancelled or no-show booking"
)
assert.doesNotMatch(
  mobileRoute,
  /tx\.booking\.update\(\{\s*where: \{ id: existingBooking\.id \}/,
  "mobile rebooking must not reuse the old booking id"
)
const mobilePostStart = mobileRoute.indexOf("export async function POST")
const activeBookingLookup = mobileRoute.indexOf(
  "const existingBooking = await db.booking.findFirst",
  mobilePostStart
)
const activeBookingGuard = mobileRoute.indexOf("if (existingBooking)", activeBookingLookup)
const paidBookingPath = mobileRoute.indexOf(
  "const paidBooking = await tryBookPaidClassWithSavedCard",
  activeBookingGuard
)
const activeBookingLookupSource = mobileRoute.slice(activeBookingLookup, activeBookingGuard)
assert.match(
  activeBookingLookupSource,
  /status: \{ in: \["PENDING", "CONFIRMED", "COMPLETED"\] \}/,
  "mobile duplicate detection must search every active booking, not only the latest row"
)
assert.doesNotMatch(
  activeBookingLookupSource,
  /CANCELLED|NO_SHOW|orderBy/,
  "cancelled/no-show history must be excluded by the query so it cannot hide an older active booking"
)
assert.ok(
  activeBookingGuard >= 0 &&
    paidBookingPath > activeBookingGuard &&
    mobileNewBookingStart > paidBookingPath,
  "cancelled/no-show rebooking must continue into the normal paid or credit booking paths"
)
const lockedDuplicateCheck = mobileRoute.indexOf(
  "const concurrentExistingBooking = await tx.booking.findFirst",
  mobileNewBookingStart
)
const freshCreditBookingCreate = mobileRoute.indexOf(
  "const booking = await tx.booking.create",
  mobileNewBookingStart
)
assert.ok(
  lockedDuplicateCheck > mobileNewBookingStart &&
    freshCreditBookingCreate > lockedDuplicateCheck,
  "the credit path must recheck active duplicates after taking the class lock"
)
assert.match(
  mobileRoute.slice(lockedDuplicateCheck, freshCreditBookingCreate),
  /status: \{ in: \["PENDING", "CONFIRMED", "COMPLETED"\] \}[\s\S]*return \{ kind: "DUPLICATE" as const \}/,
  "a concurrent active booking must return the duplicate decision before a fresh row is created"
)

console.log("Current-first membership credit priority logic passed")
