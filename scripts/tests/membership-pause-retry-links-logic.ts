import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolveMembershipPauseStatus, resolveRestartPeriodEnd } from "../../src/lib/membership-pause-state"
import {
  membershipRenewalRetryKind,
  membershipRenewalRetryNowBlockedReason,
  plainRenewalDeclineReason,
} from "../../src/lib/membership-renewal-retry-state"
import {
  membershipArrangementStateClosesLink,
  resolveMembershipArrangementPageState,
} from "../../src/lib/payments/membership-arrangement-page-state"
import { getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"
import { resolveMembershipBillingPeriodEnd } from "../../src/lib/membership-dunning"
import { buildClientActivityStream } from "../../src/lib/client-activity-stream"
import {
  openReplacingPaymentLinkWhere,
  replacingLinkHoldsRenewalWhere,
} from "../../src/lib/payments/membership-arrangement-renewal-guard"

// 25 Sep 2026 sprint (RRF-022, RRF-048, TASK-3A2000AC): ending a pause early,
// clear payment link pages, and "Retry payment now" for declined renewals.
// The money paths themselves are proven against a local database by
// membership-pause-retry-receipts-postgres-e2e.ts.

const DAY = 24 * 60 * 60 * 1000
const now = new Date("2026-09-25T12:00:00.000Z")
const pausedFrom = new Date("2026-09-14T08:03:34.644Z")
const pausedUntil = new Date("2026-10-12T08:03:34.644Z")
const applied = {
  intervalStart: pausedFrom.toISOString(),
  intervalEnd: pausedUntil.toISOString(),
  appliedAt: pausedFrom.toISOString(),
}
const pausedPlan = {
  kind: "MEMBERSHIP",
  status: "active",
  autoRenew: true,
  currentIntervalStart: pausedFrom,
  currentIntervalEnd: pausedUntil,
  metadata: { providerMembershipPauseApplied: applied },
}

// Pause state: the renewal run's marker must match the current period exactly.
assert.deepEqual(resolveMembershipPauseStatus(pausedPlan, now), {
  state: "in_progress",
  intervalStart: pausedFrom.toISOString(),
  intervalEnd: pausedUntil.toISOString(),
})
assert.equal(resolveMembershipPauseStatus({ ...pausedPlan, metadata: { providerMembershipPauseApplied: { ...applied, endedEarlyAt: now.toISOString() } } }, now).state, "none", "an ended pause is not paused")
assert.equal(resolveMembershipPauseStatus({ ...pausedPlan, currentIntervalEnd: now }, now).state, "none", "a restarted period is not paused")
assert.equal(resolveMembershipPauseStatus(pausedPlan, new Date(pausedUntil.getTime() + 1)).state, "none", "a pause is over at its end")
assert.equal(resolveMembershipPauseStatus({ ...pausedPlan, autoRenew: false }, now).state, "none")
assert.equal(resolveMembershipPauseStatus({ ...pausedPlan, kind: "PACK" }, now).state, "none")
assert.equal(resolveMembershipPauseStatus({ ...pausedPlan, metadata: {} }, now).state, "none", "older Stripe-billed plans leave no marker, so they never show a pause in progress")
const scheduled = {
  ...pausedPlan,
  currentIntervalStart: new Date("2026-09-20T00:00:00.000Z"),
  currentIntervalEnd: new Date("2026-10-18T00:00:00.000Z"),
  metadata: { membershipPause: { intervalStart: "2026-10-18T00:00:00.000Z", intervalEnd: "2026-11-15T00:00:00.000Z", requestedAt: now.toISOString(), periodOffset: 0 } },
}
assert.equal(resolveMembershipPauseStatus(scheduled, now).state, "scheduled")
assert.equal(resolveMembershipPauseStatus({ ...scheduled, status: "ending" }, now).state, "none", "a cancelled membership has no pause to manage")
assert.equal(resolveMembershipPauseStatus(scheduled, new Date("2026-11-16T00:00:00.000Z")).state, "none")

// Restart today: a fresh period of the plan's own length, counted the same
// calendar way as the renewal lane (resolveMembershipBillingPeriodEnd).
const fourWeeksOn = new Date(now)
fourWeeksOn.setDate(fourWeeksOn.getDate() + 28)
assert.equal(resolveRestartPeriodEnd({ restartAt: now, billingInterval: "week", billingIntervalCount: 4 })?.getTime(), fourWeeksOn.getTime())
assert.equal(
  resolveRestartPeriodEnd({ restartAt: now, billingInterval: "week", billingIntervalCount: 4 })?.getTime(),
  resolveMembershipBillingPeriodEnd({ billingPeriodStart: now, billingInterval: "week", billingIntervalCount: 4 })?.getTime(),
  "the confirmation quotes the same next payment date the renewal will use"
)
const oneMonthOn = new Date(now)
oneMonthOn.setMonth(oneMonthOn.getMonth() + 1)
assert.equal(resolveRestartPeriodEnd({ restartAt: now, billingInterval: "month", billingIntervalCount: 1 })?.getTime(), oneMonthOn.getTime())
assert.equal(resolveRestartPeriodEnd({ restartAt: now, billingInterval: "year", billingIntervalCount: 1 }), null)
assert.equal(resolveRestartPeriodEnd({ restartAt: now, billingInterval: "week", billingIntervalCount: 0 }), null)

// Declined renewals in plain words, and when staff may retry now.
assert.equal(plainRenewalDeclineReason(["card_declined", "insufficient_funds"]), "the bank declined it")
assert.equal(plainRenewalDeclineReason(["insufficient_funds", "card_declined"]), "not enough funds on the card")
assert.equal(plainRenewalDeclineReason([null, "expired_card"]), "the card has expired")
assert.equal(
  plainRenewalDeclineReason([], "Your card has insufficient funds. Retry 2 of 3 is scheduled for 2026-09-22T09:55:50.510Z."),
  "Your card has insufficient funds",
  "the technical retry schedule never reaches staff"
)
assert.equal(membershipRenewalRetryKind("pending_payment"), "retry_scheduled")
assert.equal(membershipRenewalRetryKind("payment_method_required"), "card_needed")
assert.equal(membershipRenewalRetryKind("active"), "none")
const retryInput = {
  planStatus: "pending_payment",
  autoRenew: true,
  hasActiveScheduledAgreement: true,
  scheduledAttempt: { scheduledFor: new Date(now.getTime() + 2 * DAY), attemptNumber: 2 },
  planNextChargeAt: new Date(now.getTime() + 2 * DAY),
  processingAttempt: false,
  paymentLinkOpen: false,
  renewalsRunning: true,
  now,
}
assert.equal(membershipRenewalRetryNowBlockedReason(retryInput), null)
assert.equal(membershipRenewalRetryNowBlockedReason({ ...retryInput, paymentLinkOpen: true }), "payment_link_open", "no retry while a replacing payment link is open")
assert.equal(membershipRenewalRetryNowBlockedReason({ ...retryInput, processingAttempt: true }), "processing")
assert.equal(membershipRenewalRetryNowBlockedReason({ ...retryInput, planStatus: "active" }), "not_waiting")
assert.equal(membershipRenewalRetryNowBlockedReason({ ...retryInput, scheduledAttempt: null }), "not_waiting")
assert.equal(membershipRenewalRetryNowBlockedReason({ ...retryInput, hasActiveScheduledAgreement: false }), "no_saved_card")
assert.equal(membershipRenewalRetryNowBlockedReason({ ...retryInput, renewalsRunning: false }), "renewals_off")
assert.equal(membershipRenewalRetryNowBlockedReason({ ...retryInput, planNextChargeAt: now }), "due_now")

// Payment link pages decide their state from the real payment and membership.
const base = {
  status: "OPENED",
  expiresAt: new Date(now.getTime() + 3 * DAY),
  now,
  paymentStatus: null,
  paymentOperationStatus: null,
  resultPlanStatus: null,
  newerLinkExists: false,
  competingMembershipExists: false,
  existingPlanChanged: false,
}
assert.equal(resolveMembershipArrangementPageState(base), "ready")
assert.equal(resolveMembershipArrangementPageState({ ...base, expiresAt: new Date(now.getTime() - 1) }), "expired", "an unopened link past its date is expired, whatever it was stored as")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "EXPIRED", newerLinkExists: true }), "replaced")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "CANCELLED", newerLinkExists: true }), "replaced")
assert.equal(resolveMembershipArrangementPageState({ ...base, competingMembershipExists: true }), "already_member", "never offer to pay for a membership already on the account")
assert.equal(resolveMembershipArrangementPageState({ ...base, existingPlanChanged: true }), "membership_changed")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "CANCELLED" }), "cancelled")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "COMPLETED", paymentStatus: "SUCCEEDED", resultPlanStatus: "active" }), "paid")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "COMPLETED", paymentStatus: "REFUNDED", resultPlanStatus: "active" }), "closed")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "PROCESSING", paymentStatus: "SUCCEEDED", resultPlanStatus: "manual_review" }), "paid_setup_needed", "paid but card step left: only the card step, never a second payment")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "PROCESSING", paymentStatus: "SUCCEEDED", resultPlanStatus: "active" }), "paid", "paid and switched on by the set-up repair: sorted, not confirming forever")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "PROCESSING", paymentStatus: "PENDING", paymentOperationStatus: "REQUIRES_ACTION" }), "resume")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "PROCESSING", paymentStatus: "PENDING", paymentOperationStatus: "IN_PROGRESS" }), "confirming")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "MANUAL_REVIEW", paymentStatus: "SUCCEEDED" }), "review")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "EXPIRED", paymentStatus: "SUCCEEDED" }), "review", "a late payment on an expired link never reads as 'no payment was taken'")
assert.equal(resolveMembershipArrangementPageState({ ...base, status: "CANCELLED", paymentStatus: "PARTIALLY_REFUNDED", newerLinkExists: true }), "review")
assert.equal(membershipArrangementStateClosesLink("already_member"), true)
assert.equal(membershipArrangementStateClosesLink("ready"), false)

// Wiring that must not quietly regress.
const read = (path: string) => readFileSync(path, "utf8")
const client = read("src/app/membership/arrangement/[token]/membership-arrangement-client.tsx")
assert.match(client, /arrangement\.pageState !== "ready" \? null/, "the pay button only shows on a payable link")
assert.match(client, /payable \? <div className="mt-6 flex items-end justify-between/, "\"Due today\" only shows when something is due")
const linkRoute = read("src/app/api/membership-arrangements/[token]/route.ts")
assert.match(linkRoute, /findCompetingMembershipPlanForOffer/, "the link page checks for a membership already on the account")
const staffRoute = read("src/app/api/studio/clients/[clientId]/booking-plans/[planId]/membership-actions/route.ts")
assert.match(staffRoute, /session\.user\.role !== "OWNER"/, "only owners can end pauses or retry payments")
const memberRoute = read("src/app/api/booking/[subdomain]/membership-pause/route.ts")
assert.match(memberRoute, /isStudioFeatureOn\(studio\.id, "memberships\.memberEndsPauseEarly"\)/, "members only when the studio switches it on")
const pauseActions = read("src/lib/membership-pause-actions.ts")
assert.match(pauseActions, /processDueProviderNeutralMembershipRebilling\(1, \{[\s\S]*planId: input\.planId/, "a restart pays through the normal renewal lane")
assert.match(pauseActions, /withRecurringBillingRunLease/, "a restart takes the same single-flight lease as the renewal run")
const renewalLane = read("src/lib/payments/provider-recurring-billing-service.ts")
assert.equal(
  (renewalLane.match(/sourceMembershipArrangements: \{ none: replacingLinkHoldsRenewalWhere \}/g) || []).length,
  2,
  "renewals and retries wait while a payment link that replaces the membership is being paid or was paid"
)
const holdConditions = JSON.stringify(replacingLinkHoldsRenewalWhere)
assert.match(holdConditions, /"PROCESSING"/)
assert.match(holdConditions, /"MANUAL_REVIEW".*"SUCCEEDED","PARTIALLY_REFUNDED"/, "a paid link waiting for a studio check holds the old membership's renewal too")
const openLinks = JSON.stringify(openReplacingPaymentLinkWhere("plan_1", now))
assert.match(openLinks, /"MANUAL_REVIEW"/, "retry now and restart are blocked by a paid link waiting for a check")
assert.match(read("src/lib/membership-renewal-retry.ts"), /openReplacingPaymentLinkWhere/)
assert.match(pauseActions, /openReplacingPaymentLinkWhere\(plan\.id, now\)/)
assert.match(pauseActions, /intervalStart: change\.restartPeriodEnd,\s*intervalEnd: null/, "a restart releases classes booked beyond the new period")
assert.match(read("src/lib/client-activity-loader.ts"), /action: \{ not: "COLLECT_HISTORIC_ONLY" \}/, "a balance-only link doesn't replace the membership in the timeline")
// The customer timeline: an old membership closed because a paid payment link
// replaced it must not read as the member cancelling.
const timeline = buildClientActivityStream({
  timeZone: "Europe/Dublin",
  cancellationWindowHours: 15,
  bookings: [],
  ledger: [],
  payments: [],
  refunds: [],
  waitlist: [],
  plans: [
    { id: "old", title: "4 Class Membership", kind: "MEMBERSHIP", source: null, createdAt: new Date("2026-07-06T10:00:00Z"), startDate: null, cancelledAt: new Date("2026-09-23T14:12:04Z"), replacedByPaymentLink: true },
    { id: "left", title: "8 Class Membership", kind: "MEMBERSHIP", source: null, createdAt: new Date("2026-08-01T10:00:00Z"), startDate: null, cancelledAt: new Date("2026-09-01T10:00:00Z") },
  ],
})
const titles = timeline.map((event) => event.title)
assert.ok(titles.includes("Old membership record closed: 4 Class Membership"))
assert.ok(!titles.includes("Membership cancelled: 4 Class Membership"))
assert.ok(titles.includes("Membership cancelled: 8 Class Membership"), "a real cancellation still reads as one")

const pauseSwitch = getStudioFeatureDefinition("memberships.memberEndsPauseEarly")
assert.ok(pauseSwitch && pauseSwitch.default === false && !pauseSwitch.planned, "the member switch is built and starts off")

console.log("PASS: pause state, restart dates, retry rules, plain decline reasons and payment link page states")
