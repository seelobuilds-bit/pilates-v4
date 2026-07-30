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
    type: "FREE",
    refundMultiplier: 1,
    lateFeePercent: 0,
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
  assert.match(freeCredit.message, /class credit has been returned/)

  const windowCredit = resolveBookingCancellationOutcome({
    hoursUntilClass: 18,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: true,
  })
  assert.equal(windowCredit.cancellationType, "FREE")
  assert.equal(windowCredit.shouldRestoreCredit, true)
  assert.equal(windowCredit.refundStatus, "CREDIT_RESTORED")
  assert.equal(windowCredit.refundAmount, 0)
  assert.match(windowCredit.message, /class credit has been returned/)

  const windowCard = resolveBookingCancellationOutcome({
    hoursUntilClass: 18,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: false,
  })
  assert.equal(windowCard.cancellationType, "FREE")
  assert.equal(windowCard.shouldRestoreCredit, true)
  assert.equal(windowCard.refundStatus, "CREDIT_RESTORED")
  assert.equal(windowCard.refundAmount, 0)
  assert.match(windowCard.message, /class credit has been added/)

  const windowCardPreview = resolveBookingCancellationOutcome({
    hoursUntilClass: 18,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: false,
    preview: true,
  })
  assert.equal(
    windowCardPreview.message,
    "If you cancel this booking, one class credit will be added to your account instead of a cash refund."
  )
  assert.doesNotMatch(windowCardPreview.message, /cancelled successfully/i)

  const freeCreditPreview = resolveBookingCancellationOutcome({
    hoursUntilClass: 18,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: true,
    preview: true,
  })
  assert.equal(
    freeCreditPreview.message,
    "If you cancel this booking, your class credit will be returned to your account."
  )

  const freeNoPayment = resolveBookingCancellationOutcome({
    hoursUntilClass: 30,
    nonRefundableCancellationHours: 12,
    paidAmount: 0,
    isCreditBooking: false,
  })
  assert.equal(freeNoPayment.cancellationType, "FREE")
  assert.equal(freeNoPayment.refundAmount, 0)
  assert.equal(freeNoPayment.shouldRestoreCredit, false)
  assert.match(freeNoPayment.message, /No payment or class credit was used/)

  const noRefundCredit = resolveBookingCancellationOutcome({
    hoursUntilClass: 2,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: true,
  })
  assert.equal(noRefundCredit.cancellationType, "NO_REFUND")
  assert.equal(noRefundCredit.refundStatus, "CREDIT_RESTORED")
  assert.equal(noRefundCredit.shouldRestoreCredit, true)
  assert.equal(noRefundCredit.refundAmount, 0)
  assert.match(noRefundCredit.message, /class credit has been returned/)

  const noRefundCard = resolveBookingCancellationOutcome({
    hoursUntilClass: 2,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: false,
  })
  assert.equal(noRefundCard.cancellationType, "NO_REFUND")
  assert.equal(noRefundCard.refundAmount, 0)
  assert.equal(noRefundCard.refundStatus, "CREDIT_RESTORED")
  assert.equal(noRefundCard.shouldRestoreCredit, true)
  assert.equal(noRefundCard.lateFeePercent, 0)

  const linkedPaymentWithoutLegacyPaidAmount = resolveBookingCancellationOutcome({
    hoursUntilClass: 2,
    nonRefundableCancellationHours: 12,
    paidAmount: 0,
    isCreditBooking: false,
    hasDirectPayment: true,
  })
  assert.equal(linkedPaymentWithoutLegacyPaidAmount.refundAmount, 0)
  assert.equal(linkedPaymentWithoutLegacyPaidAmount.refundStatus, "CREDIT_RESTORED")
  assert.equal(linkedPaymentWithoutLegacyPaidAmount.shouldRestoreCredit, true)

  const noRefundCardPreview = resolveBookingCancellationOutcome({
    hoursUntilClass: 2,
    nonRefundableCancellationHours: 12,
    paidAmount: 24,
    isCreditBooking: false,
    preview: true,
  })
  assert.equal(
    noRefundCardPreview.message,
    "If you cancel this booking, one class credit will be added to your account instead of a cash refund."
  )

  const myBookingsRoute = readFileSync(
    join(repoRoot, "src/app/api/booking/[subdomain]/my-bookings/route.ts"),
    "utf8"
  )
  assert.match(myBookingsRoute, /resolveBookingCancellationOutcome/)
  assert.match(myBookingsRoute, /cancellationPolicy/)
  assert.match(myBookingsRoute, /creditLedger/)
  assert.match(
    myBookingsRoute,
    /const \{ payment, creditLedger, refunds, \.\.\.bookingResponse \} = booking/
  )
  assert.match(
    myBookingsRoute,
    /creditRestored:\s*!isUnsettledFutureReservation\s*&&\s*outcome\.shouldRestoreCredit\s*&&\s*!originalCreditCannotBeRestored/
  )
  assert.match(
    myBookingsRoute,
    /originalCreditCannotBeRestored[\s\S]*funding\.kind === "LEGACY_IMPORTED_CREDIT"/,
    "legacy imported credits must never be promised an automatic restoration without exact lineage"
  )
  assert.match(
    myBookingsRoute,
    /refundStatus:\s*originalCreditCannotBeRestored\s*\?\s*"CREDIT_FORFEITED"\s*:\s*outcome\.refundStatus/
  )
  assert.match(myBookingsRoute, /stripeCurrency: true/)
  assert.match(
    myBookingsRoute,
    /const refundCurrency =\s*payment\?\.currency \|\|\s*resolveStripeCurrencyFromStudio\(studio, \{\s*locationId: booking\.classSession\.location\.id,\s*\}\)/
  )
  assert.match(myBookingsRoute, /preview: true/)
  assert.match(myBookingsRoute, /refundCurrency,/)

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

  const accountPage = readFileSync(join(repoRoot, "src/app/(booking)/[subdomain]/account/page.tsx"), "utf8")
  assert.match(accountPage, /bookingsError/, "client account should track booking load failures separately")
  assert.match(accountPage, /We couldn't load your bookings/, "client account should not render booking load failures as an empty state")
  assert.match(
    accountPage,
    /onClick=\{\(\) => void fetchBookings\(\)\}/,
    "client account should let clients retry loading bookings without passing the click event as a request version"
  )
  assert.match(accountPage, /setCancelBookingError\(error instanceof Error/, "client cancellation should surface API errors in the modal")
  assert.match(
    accountPage,
    /if \(data\?\.creditRestored\)[\s\S]*fetchFreshClientProfile\(subdomain\)[\s\S]*setClient/,
    "client cancellation should refresh the displayed credit balance after credit is returned"
  )
  assert.match(accountPage, /refundCurrency: string/)
  assert.match(
    accountPage,
    /formatCurrency\([\s\S]*?bookingToCancel\.cancellationPolicy\.refundAmount,[\s\S]*?bookingToCancel\.cancellationPolicy\.refundCurrency[\s\S]*?\)/,
    "client cancellation preview should format the refund in the payment currency"
  )
  assert.doesNotMatch(
    accountPage,
    /formatCurrency\(bookingToCancel\.cancellationPolicy\.refundAmount,\s*"usd"\)/,
    "client cancellation preview should not hardcode USD"
  )

  const embedAccountPage = readFileSync(
    join(repoRoot, "src/app/(booking)/[subdomain]/embed/account/page.tsx"),
    "utf8"
  )
  assert.match(
    embedAccountPage,
    /One class credit will be returned to your account instead of a cash refund/,
    "embedded account cancellation should explain the credit-only outcome"
  )

  console.log("Cancellation policy logic passed")
}

run()
