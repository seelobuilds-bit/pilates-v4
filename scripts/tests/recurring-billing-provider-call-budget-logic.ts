import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  allocateRecurringBillingProviderCallBudget,
  boundedRecurringBillingProviderCallBudget,
  RECURRING_BILLING_PROVIDER_CALL_LANES,
} from "../../src/lib/payments/recurring-billing-provider-call-budget"
import {
  recurringBillingRunLeaseReadiness,
  RECURRING_BILLING_RUN_LOCK_KEY,
} from "../../src/lib/payments/recurring-billing-run-lease"

const firstWindow = new Date("2026-08-04T12:00:00.000Z")
const nextWindow = (offset: number) =>
  new Date(firstWindow.getTime() + offset * 5 * 60 * 1000)
const allocationsFor = (totalMaximum: number, windowOffset: number) =>
  allocateRecurringBillingProviderCallBudget({
    totalMaximum,
    now: nextWindow(windowOffset),
  })

assert.equal(boundedRecurringBillingProviderCallBudget(5), 5)
assert.equal(boundedRecurringBillingProviderCallBudget(5, 2), 2)
assert.equal(boundedRecurringBillingProviderCallBudget(5, 20), 5)
assert.equal(boundedRecurringBillingProviderCallBudget(5, 2.9), 2)
assert.equal(boundedRecurringBillingProviderCallBudget(5, -1), 0)
assert.equal(boundedRecurringBillingProviderCallBudget(5, Number.NaN), 0)
assert.equal(boundedRecurringBillingProviderCallBudget(5, Number.POSITIVE_INFINITY), 0)

for (let windowOffset = 0; windowOffset < 4; windowOffset += 1) {
  const budget = allocationsFor(5, windowOffset)
  assert.equal(
    Object.values(budget.allocations).reduce((sum, value) => sum + value, 0),
    5,
    "lane allocations must add up to the one global ceiling"
  )
  assert.deepEqual(
    [...Object.values(budget.allocations)].sort(),
    [1, 1, 1, 2],
    "a five-call cap should give every lane one call and rotate one extra"
  )
}

const singleCallWinners = [0, 1, 2, 3].map((windowOffset) => {
  const budget = allocationsFor(1, windowOffset)
  assert.equal(
    Object.values(budget.allocations).reduce((sum, value) => sum + value, 0),
    1
  )
  return RECURRING_BILLING_PROVIDER_CALL_LANES.find(
    (lane) => budget.allocations[lane] === 1
  )
})
assert.equal(
  new Set(singleCallWinners).size,
  RECURRING_BILLING_PROVIDER_CALL_LANES.length,
  "even a one-call cap must rotate through every lane over four cron windows"
)

const twoCallWinners = new Set<string>()
for (const windowOffset of [0, 1, 2, 3]) {
  const budget = allocationsFor(2, windowOffset)
  assert.equal(
    Object.values(budget.allocations).reduce((sum, value) => sum + value, 0),
    2
  )
  for (const lane of RECURRING_BILLING_PROVIDER_CALL_LANES) {
    if (budget.allocations[lane] === 1) twoCallWinners.add(lane)
  }
}
assert.equal(
  twoCallWinners.size,
  RECURRING_BILLING_PROVIDER_CALL_LANES.length,
  "a two-call cap must rotate opportunities through every lane"
)

assert.deepEqual(allocationsFor(0, 0).allocations, {
  LEGACY_MEMBERSHIP: 0,
  PROVIDER_NEUTRAL_MEMBERSHIP: 0,
  PROVIDER_NEUTRAL_PACK: 0,
  PROVIDER_NEUTRAL_VAULT: 0,
})

assert.equal(
  recurringBillingRunLeaseReadiness({
    DATABASE_URL: "postgresql://example.invalid/db?connection_limit=1",
  }).ready,
  false,
  "a one-connection pool must fail closed instead of deadlocking the lease and workers"
)
assert.equal(
  recurringBillingRunLeaseReadiness({
    DATABASE_URL: "postgresql://example.invalid/db?connection_limit=2",
  }).ready,
  true
)
assert.equal(
  recurringBillingRunLeaseReadiness({
    DATABASE_URL: "postgresql://example.invalid/db",
  }).ready,
  true
)
assert.match(RECURRING_BILLING_RUN_LOCK_KEY, /recurring-billing/)

const root = process.cwd()
const automationRoute = readFileSync(
  join(root, "src/app/api/internal/automations/run/route.ts"),
  "utf8"
)
const runLease = readFileSync(
  join(root, "src/lib/payments/recurring-billing-run-lease.ts"),
  "utf8"
)
const legacyWorker = readFileSync(
  join(root, "src/lib/client-booking-plans.ts"),
  "utf8"
)
const providerMembershipWorker = readFileSync(
  join(root, "src/lib/payments/provider-recurring-billing-service.ts"),
  "utf8"
)
const providerPackWorker = readFileSync(
  join(root, "src/lib/payments/provider-pack-recurring-billing-service.ts"),
  "utf8"
)
const vaultWorker = readFileSync(
  join(root, "src/lib/payments/provider-vault-recurring-billing-service.ts"),
  "utf8"
)

assert.match(
  automationRoute,
  /allocateRecurringBillingProviderCallBudget\([\s\S]*totalMaximum: configuredRebillingSafety\.maxProviderCallsPerRun/,
  "the route must split the configured global ceiling before workers start"
)
assert.match(
  runLease,
  /db\.\$transaction\([\s\S]*pg_try_advisory_xact_lock\(hashtextextended\([\s\S]*await run\(\)/,
  "the cross-instance lease must retain one transaction-scoped PostgreSQL advisory lock for the whole recurring run"
)
assert.match(
  runLease,
  /connectionLimit === null \|\| connectionLimit >= 2/,
  "the dedicated lock connection must leave capacity for worker queries"
)
assert.match(
  automationRoute,
  /withRecurringBillingRunLease\(async \(\) => \{[\s\S]*processDueClientMembershipRebilling[\s\S]*processDueProviderNeutralMembershipRebilling[\s\S]*processStaleProviderNeutralPackRefillRecovery[\s\S]*processDueProviderNeutralVaultRebilling/,
  "all recurring provider-call lanes must share one cross-instance single-flight lease"
)
for (const lane of RECURRING_BILLING_PROVIDER_CALL_LANES) {
  assert.match(
    automationRoute,
    new RegExp(`allocations(?:\\s*\\n?\\s*)?\\.${lane}`),
    `the route must pass the ${lane} allocation to its worker`
  )
}
assert.doesNotMatch(
  automationRoute,
  /remainingProviderCallBudget/,
  "Vault must not depend on provider memberships consuming the shared cap first"
)
assert.match(
  automationRoute,
  /membershipRebilling\?\.providerCallsStarted[\s\S]*providerNeutralMembershipRebilling\?\.providerCallsStarted[\s\S]*providerNeutralPackRefillRecovery\?\.providerCallsStarted[\s\S]*providerNeutralVaultRebilling\?\.providerCallsStarted/,
  "the route response must audit the combined provider-call count"
)

for (const [name, source] of [
  ["legacy membership", legacyWorker],
  ["provider-neutral pack recovery", providerPackWorker],
] as const) {
  assert.match(
    source,
    /options: \{ now\?: Date; maxProviderCallsPerRun\?: number \} = \{\}/,
    `${name} worker must accept the shared run time and its effective call cap`
  )
  assert.match(
    source,
    /boundedRecurringBillingProviderCallBudget\(/,
    `${name} worker must fail closed and clamp its assigned call cap`
  )
}
assert.match(
  providerMembershipWorker,
  /options: \{[\s\S]*now\?: Date[\s\S]*maxProviderCallsPerRun\?: number[\s\S]*planId\?: string[\s\S]*\} = \{\}/,
  "provider-neutral memberships must accept the shared run time, call cap, and an optional exact-plan target"
)
assert.match(
  providerMembershipWorker,
  /boundedRecurringBillingProviderCallBudget\(/,
  "provider-neutral memberships must clamp their assigned call cap"
)
assert.match(
  vaultWorker,
  /boundedRecurringBillingProviderCallBudget\(/,
  "Vault must clamp its assigned call cap with the same fail-closed helper"
)

console.log("recurring billing provider-call budget logic tests passed")
