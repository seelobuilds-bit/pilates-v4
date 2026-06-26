import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  getNonRefundableCancellationHours,
  resolveBookingCancellationOutcome,
  resolveCancellationPolicy,
} from "../../src/lib/cancellation-policy"

const repoRoot = process.cwd()

function run() {
  assert.equal(getNonRefundableCancellationHours(null), 12)
  assert.equal(getNonRefundableCancellationHours(0), 12)
  assert.equal(getNonRefundableCancellationHours(100), 72)
  assert.equal(getNonRefundableCancellationHours(0.4), 1)

  assert.deepEqual(resolveCancellationPolicy(30, 12), {
    type: "FREE",
    refundMultiplier: 1,
    lateFeePercent: 0,
  })
  assert.deepEqual(resolveCancellationPolicy(18, 12), {
    type: "LATE",
    refundMultiplier: 0.5,
    lateFeePercent: 50,
  })
  assert.deepEqual(resolveCancellationPolicy(3, 12), {
    type: "NO_REFUND",
    refundMultiplier: 0,
    lateFeePercent: 100,
  })

  const freeCredit = resolveBookingCancellationOutcome({
    hoursUntilClass: 30,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: true,
  })
  assert.equal(freeCredit.cancellationType, "FREE")
  assert.equal(freeCredit.shouldRestoreCredit, true)
  assert.equal(freeCredit.refundStatus, "CREDIT_RESTORED")
  assert.equal(freeCredit.refundAmount, 0)
  assert.match(freeCredit.message, /class credit has been restored/)

  const lateCredit = resolveBookingCancellationOutcome({
    hoursUntilClass: 18,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: true,
  })
  assert.equal(lateCredit.cancellationType, "LATE")
  assert.equal(lateCredit.shouldRestoreCredit, false)
  assert.equal(lateCredit.refundStatus, "CREDIT_FORFEITED")
  assert.equal(lateCredit.refundAmount, 0)
  assert.match(lateCredit.message, /class credit used for this booking will not be restored/)

  const lateCard = resolveBookingCancellationOutcome({
    hoursUntilClass: 18,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: false,
    formattedRefundAmount: "$12.00",
  })
  assert.equal(lateCard.cancellationType, "LATE")
  assert.equal(lateCard.shouldRestoreCredit, false)
  assert.equal(lateCard.refundStatus, "NONE")
  assert.equal(lateCard.refundAmount, 12)
  assert.match(lateCard.message, /\$12\.00/)

  const freeNoPayment = resolveBookingCancellationOutcome({
    hoursUntilClass: 30,
    nonRefundableCancellationHours: 12,
    paidAmount: 0,
    isCreditBooking: false,
  })
  assert.equal(freeNoPayment.cancellationType, "FREE")
  assert.equal(freeNoPayment.refundAmount, 0)
  assert.match(freeNoPayment.message, /No payment was collected/)

  const noRefundCredit = resolveBookingCancellationOutcome({
    hoursUntilClass: 2,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: true,
  })
  assert.equal(noRefundCredit.cancellationType, "NO_REFUND")
  assert.equal(noRefundCredit.refundStatus, "CREDIT_FORFEITED")
  assert.match(noRefundCredit.message, /will not be restored/)

  const noRefundCard = resolveBookingCancellationOutcome({
    hoursUntilClass: 2,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: false,
  })
  assert.equal(noRefundCard.cancellationType, "NO_REFUND")
  assert.equal(noRefundCard.refundAmount, 0)
  assert.equal(noRefundCard.lateFeePercent, 100)

  const myBookingsRoute = readFileSync(
    join(repoRoot, "src/app/api/booking/[subdomain]/my-bookings/route.ts"),
    "utf8"
  )
  assert.match(myBookingsRoute, /resolveBookingCancellationOutcome/)
  assert.match(myBookingsRoute, /cancellationPolicy/)
  assert.match(myBookingsRoute, /creditLedger/)
  assert.match(myBookingsRoute, /const \{ payment, creditLedger, \.\.\.bookingResponse \} = booking/)
  assert.match(
    myBookingsRoute,
    /creditRestored: isUnsettledFutureReservation \? false : outcome\.shouldRestoreCredit/
  )
  assert.match(myBookingsRoute, /refundStatus: outcome\.refundStatus/)

  const ownerClassRoute = readFileSync(
    join(repoRoot, "src/app/api/studio/schedule/[classId]/route.ts"),
    "utf8"
  )
  assert.match(ownerClassRoute, /cancelClassSessionsForStudio/)
  assert.doesNotMatch(ownerClassRoute, /getStripe/)

  const ownerScheduleRoute = readFileSync(join(repoRoot, "src/app/api/studio/schedule/route.ts"), "utf8")
  assert.match(ownerScheduleRoute, /preview/)
  assert.match(ownerScheduleRoute, /cancelClassSessionsForStudio/)
  assert.match(ownerScheduleRoute, /CANCELLED_CLASS_AUDIT_MARKER/)
  assert.doesNotMatch(ownerScheduleRoute, /classes have active bookings\. Cancel bookings first/)

  const cancellationHelper = readFileSync(join(repoRoot, "src/lib/class-session-cancellation.ts"), "utf8")
  assert.match(cancellationHelper, /session\._count\.bookings === 0/)
  assert.match(cancellationHelper, /session\._count\.reviews === 0/)
  assert.match(cancellationHelper, /session\._count\.automationJobs === 0/)
  assert.match(cancellationHelper, /session\._count\.swapRequests === 0/)

  const scheduleReadModel = readFileSync(join(repoRoot, "src/lib/studio-read-models.ts"), "utf8")
  assert.match(scheduleReadModel, /CANCELLED_CLASS_AUDIT_MARKER/)
  assert.match(scheduleReadModel, /notes: null/)

  const emailSource = readFileSync(join(repoRoot, "src/lib/email.ts"), "utf8")
  assert.match(emailSource, /refundCurrency/)
  assert.match(emailSource, /formatCurrency\(refundAmount, refundCurrency \|\| "usd"\)/)

  console.log("Cancellation policy logic passed")
}

run()
