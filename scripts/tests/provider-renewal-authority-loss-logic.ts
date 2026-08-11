import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  dedupeRenewalAuthorityLossReservationTargets,
  renewalAuthorityLossReservationTarget,
  type RenewalAuthorityLossReservationCandidate,
} from "../../src/lib/payments/provider-renewal-authority-loss"

const activeCandidate: RenewalAuthorityLossReservationCandidate = {
  agreementId: "agreement_1",
  billingMode: "CURRENT_SCHEDULED",
  currentPeriodEnd: new Date("2026-09-01T10:00:00.000Z"),
  hasOpenProviderOperation: false,
  hasScheduledOrProcessingAttempt: false,
  plan: {
    id: "plan_1",
    studioId: "studio_1",
    clientId: "client_1",
    kind: "MEMBERSHIP",
    status: "active",
    nextChargeAt: new Date("2026-09-01T10:00:00.000Z"),
    currentIntervalEnd: new Date("2026-09-01T10:00:00.000Z"),
    billingInterval: "week",
    billingIntervalCount: 1,
  },
  latestIncompleteAttempt: null,
}

const activeTarget = renewalAuthorityLossReservationTarget(activeCandidate)
assert.ok(activeTarget)
assert.equal(
  activeTarget.intervalStart.toISOString(),
  "2026-09-01T10:00:00.000Z"
)
assert.equal(
  activeTarget.intervalEnd.toISOString(),
  "2026-09-08T10:00:00.000Z"
)

const failedPeriod = {
  status: "FAILED",
  billingPeriodStart: new Date("2026-08-25T10:00:00.000Z"),
  billingPeriodEnd: new Date("2026-09-01T10:00:00.000Z"),
  retryDecision: "PAYMENT_METHOD_REQUIRED",
}
const failedTarget = renewalAuthorityLossReservationTarget({
  ...activeCandidate,
  plan: {
    ...activeCandidate.plan!,
    status: "payment_method_required",
    nextChargeAt: null,
  },
  latestIncompleteAttempt: failedPeriod,
})
assert.ok(failedTarget)
assert.equal(
  failedTarget.intervalStart.toISOString(),
  "2026-08-25T10:00:00.000Z"
)
assert.equal(
  failedTarget.intervalEnd.toISOString(),
  "2026-09-01T10:00:00.000Z"
)

assert.equal(
  renewalAuthorityLossReservationTarget({
    ...activeCandidate,
    hasOpenProviderOperation: true,
  }),
  null,
  "an in-flight or outcome-unknown provider operation must preserve reservations"
)
assert.equal(
  renewalAuthorityLossReservationTarget({
    ...activeCandidate,
    hasScheduledOrProcessingAttempt: true,
  }),
  null,
  "a scheduled or processing retry must preserve reservations"
)
assert.equal(
  renewalAuthorityLossReservationTarget({
    ...activeCandidate,
    plan: {
      ...activeCandidate.plan!,
      status: "pending_payment",
      nextChargeAt: null,
    },
    latestIncompleteAttempt: {
      ...failedPeriod,
      retryDecision: "RETRY_SCHEDULED",
    },
  }),
  null,
  "defensive retry evidence must preserve reservations even if its successor row is missing"
)

const activeWithHistoricalRetry = renewalAuthorityLossReservationTarget({
  ...activeCandidate,
  latestIncompleteAttempt: {
    ...failedPeriod,
    retryDecision: "RETRY_SCHEDULED",
  },
})
assert.ok(activeWithHistoricalRetry)
assert.equal(
  activeWithHistoricalRetry.intervalStart.toISOString(),
  "2026-09-01T10:00:00.000Z",
  "an old failed attempt must not replace an active plan's next renewal boundary"
)

assert.equal(
  renewalAuthorityLossReservationTarget({
    ...activeCandidate,
    billingMode: "PROVIDER_MANAGED",
  }),
  null,
  "provider-managed account-loss state is externally ambiguous"
)
assert.equal(
  renewalAuthorityLossReservationTarget({
    ...activeCandidate,
    plan: { ...activeCandidate.plan!, kind: "PACK" },
  }),
  null
)
assert.equal(
  renewalAuthorityLossReservationTarget({
    ...activeCandidate,
    currentPeriodEnd: null,
    plan: {
      ...activeCandidate.plan!,
      nextChargeAt: new Date("2026-09-01T10:00:00.000Z"),
      currentIntervalEnd: null,
      billingInterval: null,
      billingIntervalCount: null,
    },
  }),
  null,
  "cleanup must fail closed when it cannot bound one exact billing period"
)

assert.deepEqual(
  dedupeRenewalAuthorityLossReservationTargets([
    activeTarget,
    { ...activeTarget, agreementId: "agreement_duplicate" },
  ]),
  [activeTarget]
)
assert.deepEqual(
  dedupeRenewalAuthorityLossReservationTargets([
    activeTarget,
    {
      ...activeTarget,
      agreementId: "agreement_conflict",
      intervalEnd: new Date("2026-09-15T10:00:00.000Z"),
    },
  ]),
  [],
  "conflicting duplicate agreements must fail closed"
)

const switchSource = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-switch-operation-service.ts"),
  "utf8"
)
const webhookSource = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-webhook-worker.ts"),
  "utf8"
)
const bookingPlanSource = readFileSync(
  join(process.cwd(), "src/lib/client-booking-plans.ts"),
  "utf8"
)
for (const source of [switchSource, webhookSource]) {
  assert.match(source, /RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES/)
  assert.match(source, /status: \{ in: \["SCHEDULED", "PROCESSING"\] \}/)
  assert.match(source, /releaseUnpaidFutureMembershipReservationBookings\(\{/)
  assert.match(source, /scheduleCancelledReservationJobs/)
}
assert.match(
  bookingPlanSource,
  /tx\?: MembershipBookingTx[\s\S]*if \(input\.tx\) return release\(input\.tx\)/
)
assert.match(
  switchSource,
  /scheduledVaultSubscriberIds[\s\S]*status: "payment_method_required"[\s\S]*scheduledVaultBundleIds[\s\S]*status: "manual_review"/,
  "recoverable Vault subscriptions request replacement details while unsupported bundles fail closed for studio review"
)
assert.match(
  switchSource,
  /UNSUPPORTED_VAULT_BUNDLE_SWITCH[\s\S]*explicit billing boundary/,
  "a planned account switch must stop before it strands a CURRENT-scheduled Vault bundle"
)
assert.match(
  switchSource,
  /planIds[\s\S]*status: "payment_method_required"[\s\S]*autoRenew: false[\s\S]*nextChargeAt: null/,
  "a switched membership or pack must not retain automatic renewal authority"
)
assert.match(
  switchSource,
  /brokenPlanIds[\s\S]*status: "broken"[\s\S]*remote billing state must be reconciled[\s\S]*brokenVaultSubscriberIds[\s\S]*status: "broken"[\s\S]*brokenVaultBundleIds[\s\S]*status: "manual_review"/,
  "account loss must expose provider-managed subscriptions as broken instead of silently leaving them active"
)

console.log("provider renewal authority-loss reservation logic passed")
