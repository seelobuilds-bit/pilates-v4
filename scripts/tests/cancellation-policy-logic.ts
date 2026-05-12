import assert from "node:assert/strict"
import {
  getNonRefundableCancellationHours,
  resolveBookingCancellationOutcome,
  resolveCancellationPolicy,
} from "../../src/lib/cancellation-policy"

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

  const noRefundCard = resolveBookingCancellationOutcome({
    hoursUntilClass: 2,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: false,
  })
  assert.equal(noRefundCard.cancellationType, "NO_REFUND")
  assert.equal(noRefundCard.refundAmount, 0)
  assert.equal(noRefundCard.lateFeePercent, 100)

  console.log("Cancellation policy logic passed")
}

run()
