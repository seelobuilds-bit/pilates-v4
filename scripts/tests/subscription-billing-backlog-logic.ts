import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  classifyMembershipBillingBacklog,
  classifyVaultSubscriptionBillingBacklog,
  detectSubscriptionBillingBacklog,
  subscriptionBillingRolloutConfigFromEnvironment,
  type SubscriptionBillingBacklogMembership,
  type SubscriptionBillingBacklogReader,
  type SubscriptionBillingBacklogVaultSubscription,
  type SubscriptionBillingRolloutConfig,
} from "../../src/lib/payments/subscription-billing-backlog"

const now = new Date("2026-08-04T12:00:00.000Z")
const hour = 60 * 60 * 1000
const studio = { id: "studio_1", subdomain: "safe-studio" }

const enabledConfig: SubscriptionBillingRolloutConfig = {
  enabled: true,
  allowAllStudios: true,
  allowedStudioKeys: new Set(),
  disabledStudioKeys: new Set(),
  initialDueWindowHours: 24,
  retryWindowHours: 24,
}

function hoursAgo(hours: number) {
  return new Date(now.getTime() - hours * hour)
}

function membership(
  id: string,
  ageHours: number | null,
  overrides: Partial<SubscriptionBillingBacklogMembership> = {}
): SubscriptionBillingBacklogMembership {
  return {
    id,
    studioId: studio.id,
    studio,
    status: "active",
    autoRenew: true,
    nextChargeAt: ageHours === null ? null : hoursAgo(ageHours),
    stripeSubscriptionId: null,
    stripeProcessor: "PRIMARY",
    providerBillingAgreements: [],
    billingAttempts: [],
    ...overrides,
  }
}

function classifyMembership(
  item: SubscriptionBillingBacklogMembership,
  config = enabledConfig
) {
  const result = classifyMembershipBillingBacklog({
    membership: item,
    now,
    config,
  })
  assert.ok(result, `${item.id} should be visible in the backlog`)
  return result
}

assert.equal(classifyMembership(membership("due_23h", 23)).withinWindow, true)
assert.equal(classifyMembership(membership("due_24h", 24)).withinWindow, true)
assert.equal(classifyMembership(membership("due_24h", 24)).agedBeyondWindow, false)
assert.equal(classifyMembership(membership("due_25h", 25)).agedBeyondWindow, true)
assert.equal(classifyMembership(membership("due_60d", 60 * 24)).agedBeyondWindow, true)

const fortyEightHourConfig = {
  ...enabledConfig,
  initialDueWindowHours: 48,
}
assert.equal(
  classifyMembership(membership("due_25h_wide", 25), fortyEightHourConfig)
    .withinWindow,
  true
)
assert.equal(
  classifyMembership(membership("due_49h_wide", 49), fortyEightHourConfig)
    .agedBeyondWindow,
  true
)

const overdueRetry = classifyMembership(
  membership("retry_25h", 25, {
    status: "pending_payment",
    billingAttempts: [
      {
        id: "attempt_2",
        attemptNumber: 2,
        status: "SCHEDULED",
        scheduledFor: hoursAgo(25),
        retryDecision: "RETRY_SCHEDULED",
      },
    ],
  }),
  fortyEightHourConfig
)
assert.equal(overdueRetry.retryOverdue, true)
assert.equal(overdueRetry.windowHours, 24)
assert.equal(overdueRetry.agedBeyondWindow, true)

const legacyRetryWithoutScheduledSuccessor = classifyMembership(
  membership("legacy_retry_25h", 25, { status: "pending_payment" }),
  fortyEightHourConfig
)
assert.equal(legacyRetryWithoutScheduledSuccessor.retryOverdue, true)
assert.equal(legacyRetryWithoutScheduledSuccessor.windowHours, 24)
assert.equal(legacyRetryWithoutScheduledSuccessor.agedBeyondWindow, true)

const manualReview = classifyMembership(
  membership("manual", null, { status: "manual_review" })
)
assert.equal(manualReview.manualReview, true)
assert.equal(manualReview.dueAt, null)

const switchedPaymentMethodRequired = classifyMembership(
  membership("switched_payment_method_required", null, {
    status: "payment_method_required",
    autoRenew: false,
    stripeProcessor: "PROVIDER_NEUTRAL",
    providerBillingAgreements: [
      {
        id: "switched_agreement",
        status: "PAUSED",
        billingMode: "CURRENT_SCHEDULED",
      },
    ],
  })
)
assert.equal(switchedPaymentMethodRequired.manualReview, true)
assert.equal(switchedPaymentMethodRequired.paused, true)
assert.ok(
  switchedPaymentMethodRequired.reasons.includes(
    "missing_active_current_scheduled_agreement"
  )
)
assert.equal(
  classifyMembershipBillingBacklog({
    membership: membership("inactive_non_actionable", 1, {
      status: "active",
      autoRenew: false,
    }),
    now,
    config: enabledConfig,
  }),
  null,
  "an ordinary non-renewing active plan must not become backlog debt"
)

const paused = classifyMembership(
  membership("paused", null, {
    status: "paused",
    stripeProcessor: "PROVIDER_NEUTRAL",
    providerBillingAgreements: [
      { id: "agreement_paused", status: "PAUSED", billingMode: "CURRENT_SCHEDULED" },
    ],
  })
)
assert.equal(paused.paused, true)

const broken = classifyMembership(membership("broken", null))
assert.equal(broken.broken, true)
assert.ok(broken.reasons.includes("missing_next_charge_at"))

const providerManaged = classifyMembershipBillingBacklog({
  membership: membership("provider_managed", 60 * 24, {
    stripeProcessor: "PROVIDER_NEUTRAL",
    providerBillingAgreements: [
      {
        id: "provider_managed_agreement",
        status: "ACTIVE",
        billingMode: "PROVIDER_MANAGED",
      },
    ],
  }),
  now,
  config: enabledConfig,
})
assert.equal(
  providerManaged,
  null,
  "a provider-managed subscription must not become a local catch-up charge"
)

const conflictingBillingModes = classifyMembership(
  membership("conflicting_modes", 1, {
    stripeProcessor: "PROVIDER_NEUTRAL",
    providerBillingAgreements: [
      {
        id: "current_scheduled_agreement",
        status: "ACTIVE",
        billingMode: "CURRENT_SCHEDULED",
      },
      {
        id: "provider_managed_agreement_2",
        status: "ACTIVE",
        billingMode: "PROVIDER_MANAGED",
      },
    ],
  })
)
assert.equal(conflictingBillingModes.broken, true)
assert.ok(conflictingBillingModes.reasons.includes("conflicting_active_billing_modes"))

const vault: SubscriptionBillingBacklogVaultSubscription = {
  id: "vault_retry",
  status: "past_due",
  interval: "monthly",
  currentPeriodEnd: hoursAgo(48),
  stripeConnectedAccountId: "provider_account_1",
  stripeProcessor: "PROVIDER_NEUTRAL",
  clientId: "client_1",
  teacherId: null,
  userId: null,
  plan: {
    studioId: studio.id,
    isActive: true,
    monthlyPrice: 50,
    quarterlyPrice: null,
    yearlyPrice: null,
    studio,
  },
  providerBillingAgreements: [
    {
      id: "vault_agreement",
      status: "ACTIVE",
      billingMode: "CURRENT_SCHEDULED",
      providerAccountId: "provider_account_1",
      cancelAtPeriodEnd: false,
      operations: [
        {
          id: "vault_retry_operation",
          type: "CHARGE_SAVED_METHOD",
          status: "TERMINAL_FAILED",
          nextRetryAt: hoursAgo(25),
        },
      ],
    },
  ],
}
const vaultResult = classifyVaultSubscriptionBillingBacklog({
  subscription: vault,
  now,
  config: enabledConfig,
})
assert.ok(vaultResult)
assert.equal(vaultResult.retryOverdue, true)
assert.equal(vaultResult.agedBeyondWindow, true)

assert.equal(
  subscriptionBillingRolloutConfigFromEnvironment({
    INTERNAL_REBILLING_ENABLED: "true",
    INTERNAL_REBILLING_INITIAL_DUE_WINDOW_HOURS: "48",
  }).initialDueWindowHours,
  24,
  "the initial catch-up window must never be configured beyond 24 hours"
)

async function testDetectorIgnoresChargingGates() {
  let membershipReads = 0
  let vaultReads = 0
  const reader: SubscriptionBillingBacklogReader = {
    async listMemberships() {
      membershipReads += 1
      return Array.from({ length: 61 }, (_value, index) =>
        membership(`old_while_disabled_${index + 1}`, 60 * 24)
      )
    },
    async listVaultSubscriptions() {
      vaultReads += 1
      return []
    },
  }
  const globallyDisabled = {
    ...enabledConfig,
    enabled: false,
    allowAllStudios: false,
    allowedStudioKeys: new Set<string>(),
  }
  const disabledReport = await detectSubscriptionBillingBacklog({
    reader,
    now,
    config: globallyDisabled,
  })
  assert.equal(membershipReads, 1)
  assert.equal(vaultReads, 1)
  assert.equal(disabledReport.counts.total, 61)
  assert.equal(disabledReport.counts.agedBeyondWindow, 61)
  assert.equal(disabledReport.counts.rolloutExcluded, 61)
  assert.equal(disabledReport.counts.billingDisabled, 61)
  assert.equal(disabledReport.readOnly, true)

  const emptyAllowlistReport = await detectSubscriptionBillingBacklog({
    reader,
    now,
    config: {
      ...globallyDisabled,
      enabled: true,
    },
  })
  assert.equal(emptyAllowlistReport.counts.studioNotAllowlisted, 61)
  assert.equal(emptyAllowlistReport.counts.agedBeyondWindow, 61)
}

async function main() {
  await testDetectorIgnoresChargingGates()

  const root = process.cwd()
  const repositorySource = readFileSync(
    join(
      root,
      "src/lib/payments/subscription-billing-backlog-repository.ts"
    ),
    "utf8"
  )
  const automationRoute = readFileSync(
    join(root, "src/app/api/internal/automations/run/route.ts"),
    "utf8"
  )
  const studioBillingRoute = readFileSync(
    join(root, "src/app/api/studio/membership-billing-attempts/route.ts"),
    "utf8"
  )
  const studioPaymentsPage = readFileSync(
    join(root, "src/app/(dashboard)/studio/payments/page.tsx"),
    "utf8"
  )
  const recurringService = readFileSync(
    join(root, "src/lib/payments/provider-recurring-billing-service.ts"),
    "utf8"
  )

  assert.doesNotMatch(
    repositorySource,
    /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/,
    "the backlog repository must remain read-only"
  )
  assert.doesNotMatch(
    repositorySource,
    /\$transaction|\$executeRaw/,
    "the backlog detector must not open a write transaction or execute SQL"
  )
  assert.match(
    repositorySource,
    /Do not add rollout or a lower due-window cutoff[\s\S]*clientBookingPlan\.findMany/,
    "the read query must not hide aged or rollout-excluded memberships"
  )
  assert.match(
    repositorySource,
    /nextChargeAt: \{ lte: asOf \}/,
    "the read query should skip healthy future renewals"
  )
  assert.doesNotMatch(
    repositorySource,
    /nextChargeAt:\s*\{[^}]*gte:/,
    "the read query must not hide subscriptions older than the charging window"
  )
  assert.match(
    repositorySource,
    /options\.studioId \? \{ studioId: options\.studioId \} : \{\}/,
    "a studio-facing backlog read must scope membership plans to the authenticated studio"
  )
  assert.match(
    repositorySource,
    /plan: \{ studioId: options\.studioId \}/,
    "a studio-facing backlog read must scope Vault plans to the authenticated studio"
  )
  assert.match(
    automationRoute,
    /collectSubscriptionBillingBacklog\(\{[\s\S]*now: ranAt[\s\S]*subscriptionBillingBacklog,/,
    "the internal automation response must expose the pre-worker backlog snapshot"
  )
  assert.match(
    recurringService,
    /assertProviderNeutralRenewalIsDue\(\{[\s\S]*initialDueWindowHours: input\.initialDueWindowHours/,
    "the hard due guard must receive the configured initial window"
  )
  assert.match(
    recurringService,
    /chargeProviderNeutralMembershipPeriod\(\{[\s\S]*initialDueWindowHours: safety\.initialDueWindowHours/,
    "the worker must pass its configured initial due window to the hard guard"
  )
  assert.match(
    studioBillingRoute,
    /collectSubscriptionBillingBacklog\(\{[\s\S]*studioId: auth\.studioId[\s\S]*billingBacklog,/,
    "the studio billing response must expose only its own read-only backlog"
  )
  assert.match(
    studioPaymentsPage,
    /agedBeyondWindow[\s\S]*too old for an automatic catch-up charge[\s\S]*outside the enabled billing rollout/,
    "studio owners must see why subscriptions are not being charged automatically"
  )
  assert.doesNotMatch(
    studioPaymentsPage,
    /Math\.max\(\s*membershipBillingActionCount,\s*membershipBillingBacklog\.total/,
    "attempt and backlog populations must not be presented as a false maximum-based union"
  )
  assert.match(
    studioPaymentsPage,
    /these counts can overlap[\s\S]*membershipBillingBacklog\.truncated[\s\S]*backlog totals are minimums/,
    "the owner view must disclose overlap and truncated backlog scans"
  )

  console.log("subscription billing backlog logic tests passed")
}

void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
