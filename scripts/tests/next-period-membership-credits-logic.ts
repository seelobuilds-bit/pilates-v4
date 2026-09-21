import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseStudioBookingFlowConfig, sanitizeStudioBookingFlowConfigInput } from "../../src/lib/booking-flow-config"
import {
  getNextPeriodMembershipCreditSettings,
  resolveFailedPaymentGraceCutoff,
} from "../../src/lib/next-period-membership-credits"

const root = process.cwd()

function run() {
  // Defaults: offered, and held bookings released as soon as the payment fails for good.
  assert.deepEqual(getNextPeriodMembershipCreditSettings(null), { enabled: true, failedPaymentGraceDays: 0 })
  assert.deepEqual(getNextPeriodMembershipCreditSettings({ normal: {} }), { enabled: true, failedPaymentGraceDays: 0 })

  // A studio can switch it off, and set a grace period of up to 30 days.
  assert.deepEqual(
    getNextPeriodMembershipCreditSettings({ normal: { nextPeriodMembershipCredits: { enabled: false, failedPaymentGraceDays: 7 } } }),
    { enabled: false, failedPaymentGraceDays: 7 }
  )
  assert.deepEqual(
    getNextPeriodMembershipCreditSettings({ normal: { nextPeriodMembershipCredits: { enabled: "yes", failedPaymentGraceDays: 99 } } }),
    { enabled: true, failedPaymentGraceDays: 30 }
  )
  assert.deepEqual(
    getNextPeriodMembershipCreditSettings({ normal: { nextPeriodMembershipCredits: { failedPaymentGraceDays: -3 } } }),
    { enabled: true, failedPaymentGraceDays: 0 }
  )

  // Saving through the settings API keeps the values.
  const saved = sanitizeStudioBookingFlowConfigInput({ normal: { nextPeriodMembershipCredits: { enabled: false, failedPaymentGraceDays: 7 } } })
  assert.deepEqual(saved.normal.nextPeriodMembershipCredits, { enabled: false, failedPaymentGraceDays: 7 })
  assert.deepEqual(parseStudioBookingFlowConfig(JSON.stringify(saved)).normal.nextPeriodMembershipCredits, {
    enabled: false,
    failedPaymentGraceDays: 7,
  })

  // Grace cut-off: first failed payment + N days; none when the grace is 0.
  const failedAt = new Date("2026-10-01T09:00:00.000Z")
  assert.equal(resolveFailedPaymentGraceCutoff({ failedAt, graceDays: 0 }), null)
  assert.equal(resolveFailedPaymentGraceCutoff({ failedAt: null, graceDays: 7 }), null)
  assert.equal(resolveFailedPaymentGraceCutoff({ failedAt, graceDays: 7 })?.toISOString(), "2026-10-08T09:00:00.000Z")
  assert.equal(resolveFailedPaymentGraceCutoff({ failedAt, graceDays: 45 })?.toISOString(), "2026-10-31T09:00:00.000Z")

  // The release only touches held bookings from the cut-off onwards, and the
  // three payment-failure paths pass the first failure time. Other releases
  // (client cancels or pauses the membership) still release everything.
  const plans = readFileSync(join(root, "src/lib/client-booking-plans.ts"), "utf8")
  const releaseFn = plans.slice(
    plans.indexOf("export async function cancelFutureMembershipReservationBookings("),
    plans.indexOf("export async function releaseUnpaidFutureMembershipReservationBookings(")
  )
  assert.match(releaseFn, /const releaseFrom =\s*graceCutoff && graceCutoff > input\.intervalStart \? graceCutoff : input\.intervalStart/)
  assert.equal((releaseFn.match(/gte: releaseFrom,/g) || []).length, 2)
  assert.doesNotMatch(releaseFn, /gte: input\.intervalStart,/)
  assert.match(plans, /source: "membership_rebill_retry_windows_exhausted",\s*failedPaymentAt: new Date\(retryState\.firstFailedAt\),/)
  assert.match(plans, /source: "membership_rebill_terminal_failure",\s*failedPaymentAt: plan\.failedBillingAt \|\| now,/)
  assert.match(plans, /source: "membership_rebill_webhook_terminal_failure",\s*failedPaymentAt: plan\.failedBillingAt \|\| eventTime,/)
  assert.doesNotMatch(plans, /source: "membership_client_cancellation",\s*failedPaymentAt/)
  assert.doesNotMatch(plans, /source: "membership_client_pause",\s*failedPaymentAt/)

  // Switched off: no next-period plans are offered anywhere (web, embed and mobile all go through this).
  assert.match(plans, /if \(!canOfferFutureMembershipReservations\(input\.studio\)\) return \[\]\s*const settings = await loadNextPeriodMembershipCreditSettings\(tx, input\.studioId\)\s*if \(!settings\.enabled\) return \[\]/)

  console.log("next-period membership credit settings: ok")
}

run()
