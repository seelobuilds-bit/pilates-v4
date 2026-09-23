import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  MEMBERSHIP_LAPSE_GRACE_DAYS,
  membershipAccessEndsAt,
  membershipLapseBlockers,
  membershipLapseRule,
} from "../../src/lib/membership-lapse-closure"
import {
  bookingPlanStatusLabel,
  bookingPlanStatusTone,
  sortBookingPlansForDisplay,
} from "../../src/lib/booking-plan-status-display"

const root = process.cwd()
const now = new Date("2026-09-23T12:00:00.000Z")
const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
const daysAhead = (days: number) => new Date(now.getTime() + days * 24 * 60 * 60 * 1000)

function plan(status: string, currentIntervalEnd: Date | null, nextChargeAt: Date | null) {
  return { status, currentIntervalEnd, nextChargeAt }
}

function run() {
  assert.equal(MEMBERSHIP_LAPSE_GRACE_DAYS, 14)

  // Access ends at the later of the two period dates; nothing when neither is set.
  assert.equal(membershipAccessEndsAt(plan("ending", daysAgo(10), daysAgo(2)))?.getTime(), daysAgo(2).getTime())
  assert.equal(membershipAccessEndsAt(plan("ending", null, null)), null)

  // A cancelled membership closes as soon as its paid period is over.
  assert.equal(membershipLapseRule(plan("ending", daysAgo(1), daysAgo(1)), now), "ENDED")
  assert.equal(membershipLapseRule(plan("ending", daysAhead(3), daysAhead(3)), now), null)
  assert.equal(membershipLapseRule(plan("ending", daysAgo(20), daysAhead(1)), now), null)
  assert.equal(membershipLapseRule(plan("ending", null, null), now), null)

  // A failed or stuck renewal keeps 14 days after the period ends for the member
  // to add a card or the studio to review it.
  for (const status of ["manual_review", "payment_method_required", "authentication_required", "paused", "pending_payment", "past_due"]) {
    assert.equal(membershipLapseRule(plan(status, daysAgo(13), null), now), null, status)
    assert.equal(membershipLapseRule(plan(status, daysAgo(15), null), now), "RENEWAL_LAPSED", status)
  }

  // Gabreelle's two stuck copies (ended 5 Jul and 4 Aug) and the 1 Sep batch.
  assert.equal(
    membershipLapseRule(plan("manual_review", new Date("2026-07-05T09:40:23Z"), null), now),
    "RENEWAL_LAPSED"
  )
  assert.equal(
    membershipLapseRule(plan("manual_review", new Date("2026-08-04T14:15:26Z"), null), now),
    "RENEWAL_LAPSED"
  )

  // An "active" plan far past its renewal date is not being billed by anything.
  assert.equal(membershipLapseRule(plan("active", daysAgo(44), daysAgo(44)), now), "OVERDUE_WITHOUT_BILLING")
  assert.equal(membershipLapseRule(plan("active", daysAgo(2), daysAgo(2)), now), null)
  assert.equal(membershipLapseRule(plan("active", daysAhead(20), daysAhead(20)), now), null)
  assert.equal(membershipLapseRule(plan("active", daysAgo(44), null), now), null)

  // A charge in flight and finished plans are never touched.
  assert.equal(membershipLapseRule(plan("billing", daysAgo(60), daysAgo(60)), now), null)
  assert.equal(membershipLapseRule(plan("expired", daysAgo(60), null), now), null)
  assert.equal(membershipLapseRule(plan("cancelled", daysAgo(60), null), now), null)

  // Anything that can still charge or settle blocks closing.
  const clear = {
    openPaymentLinks: 0,
    agreementStatuses: [] as string[],
    stripeSubscriptionId: null,
    openBillingAttempts: 0,
    unsettledPaymentOperations: 0,
    heldFutureBookings: 0,
    pauseEndsAt: null,
    now,
  }
  assert.deepEqual(membershipLapseBlockers(clear), [])
  assert.deepEqual(membershipLapseBlockers({ ...clear, agreementStatuses: ["CANCELED", "SUPERSEDED", "PAUSED"] }), [])
  assert.deepEqual(membershipLapseBlockers({ ...clear, agreementStatuses: ["ACTIVE"] }), ["LIVE_BILLING_AGREEMENT"])
  assert.deepEqual(membershipLapseBlockers({ ...clear, agreementStatuses: ["PENDING"] }), ["LIVE_BILLING_AGREEMENT"])
  assert.deepEqual(membershipLapseBlockers({ ...clear, agreementStatuses: ["BROKEN"] }), ["LIVE_BILLING_AGREEMENT"])
  assert.deepEqual(membershipLapseBlockers({ ...clear, stripeSubscriptionId: "sub_123" }), ["STRIPE_SUBSCRIPTION"])
  assert.deepEqual(membershipLapseBlockers({ ...clear, stripeSubscriptionId: "  " }), [])
  assert.deepEqual(membershipLapseBlockers({ ...clear, openBillingAttempts: 1 }), ["OPEN_BILLING_ATTEMPT"])
  assert.deepEqual(membershipLapseBlockers({ ...clear, unsettledPaymentOperations: 1 }), ["UNSETTLED_PAYMENT_OPERATION"])
  assert.deepEqual(membershipLapseBlockers({ ...clear, heldFutureBookings: 2 }), ["HELD_FUTURE_BOOKING"])
  assert.deepEqual(membershipLapseBlockers({ ...clear, pauseEndsAt: daysAhead(5) }), ["PAUSE_IN_PROGRESS"])
  assert.deepEqual(membershipLapseBlockers({ ...clear, pauseEndsAt: daysAgo(5) }), [])
  // A payment link that is replacing the plan must find it unchanged.
  assert.deepEqual(membershipLapseBlockers({ ...clear, openPaymentLinks: 1 }), ["OPEN_PAYMENT_LINK"])

  // Client page: plans that need action first, then current, ending, finished.
  const sorted = sortBookingPlansForDisplay([
    { id: "cancelled-old", status: "cancelled", createdAt: "2026-06-24T00:00:00Z" },
    { id: "expired", status: "expired", createdAt: "2026-06-26T00:00:00Z" },
    { id: "review-a", status: "manual_review", createdAt: "2026-06-24T00:00:00Z" },
    { id: "ending", status: "ending", createdAt: "2026-09-01T00:00:00Z" },
    { id: "active", status: "active", createdAt: "2026-09-10T00:00:00Z" },
    { id: "review-b", status: "manual_review", createdAt: "2026-07-07T00:00:00Z" },
    { id: "card", status: "payment_method_required", createdAt: "2026-09-14T00:00:00Z" },
  ])
  assert.deepEqual(
    sorted.map((item) => item.id),
    ["card", "review-b", "review-a", "active", "ending", "expired", "cancelled-old"]
  )
  assert.equal(bookingPlanStatusLabel("manual_review"), "Needs review")
  assert.equal(bookingPlanStatusLabel("payment_method_required"), "Card needed")
  assert.equal(bookingPlanStatusLabel("expired"), "Ended")
  assert.equal(bookingPlanStatusLabel("something_new"), "something new")
  assert.equal(bookingPlanStatusTone("active"), "success")
  assert.equal(bookingPlanStatusTone("manual_review"), "warning")
  assert.equal(bookingPlanStatusTone("expired"), "secondary")

  // Wiring: the 5-minute worker closes lapsed memberships inside the billing
  // lease, after the renewal lanes; the link checkout checks for a clashing
  // live membership before any payment starts; all three link steps share it.
  const worker = readFileSync(join(root, "src/app/api/internal/automations/run/route.ts"), "utf8")
  const leaseStart = worker.indexOf("withRecurringBillingRunLease(async () =>")
  const lanes = worker.indexOf("processDueProviderNeutralVaultRebilling(workerLimit")
  const closure = worker.indexOf("closeLapsedMembershipPlans(")
  assert.ok(leaseStart > 0 && lanes > leaseStart && closure > lanes, "closure runs in the lease after the renewal lanes")

  const checkout = readFileSync(join(root, "src/app/api/membership-arrangements/[token]/checkout/route.ts"), "utf8")
  const clashCheck = checkout.indexOf("findCompetingMembershipPlanForOffer(db")
  const paymentStart = checkout.indexOf("getProviderCheckoutService(")
  assert.ok(clashCheck > 0 && paymentStart > clashCheck, "clash check happens before checkout starts")

  const creation = readFileSync(join(root, "src/lib/payments/membership-arrangement.ts"), "utf8")
  const finalization = readFileSync(join(root, "src/lib/payments/membership-arrangement-finalization.ts"), "utf8")
  assert.ok(creation.includes("findCompetingMembershipPlanForOffer(db, {"))
  assert.ok(finalization.includes("findCompetingMembershipPlanForOffer(tx, {"))

  console.log("membership lapse closure logic: ok")
}

run()
