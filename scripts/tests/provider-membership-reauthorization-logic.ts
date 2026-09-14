import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  addPlanBillingInterval,
  futureMembershipReauthorizationBoundary,
  membershipReauthorizationPlaceholderPeriod,
  parseMembershipReauthorizationMarker,
} from "../../src/lib/payments/provider-membership-reauthorization"
import {
  databaseIsExactConfiguredStaging,
  membershipReauthorizationClassification,
  parseMembershipReauthorizationArguments,
} from "../prepare-membership-reauthorization"

const marker = {
  paymentReauthorization: {
    version: 1,
    state: "REQUIRED",
    reason: "SAVED_PAYMENT_AUTHORITY_UNAVAILABLE",
    batchId: "migration_2026_08",
    preparedAt: "2026-08-08T10:00:00.000Z",
    noChargeBeforeCustomerAuthorization: true,
  },
}
assert.equal(
  parseMembershipReauthorizationMarker(marker)?.batchId,
  "migration_2026_08"
)
assert.equal(
  parseMembershipReauthorizationMarker({
    paymentReauthorization: {
      ...marker.paymentReauthorization,
      noChargeBeforeCustomerAuthorization: false,
    },
  }),
  null
)

assert.equal(
  membershipReauthorizationClassification({
    kind: "MEMBERSHIP",
    status: "active",
    autoRenew: true,
    stripeProcessor: "PRIMARY",
    stripeSubscriptionId: "sub_old",
    stripePaymentMethodId: "pm_old",
    stripeCustomerId: "cus_old",
    canceledAt: null,
    providerAgreementCount: 0,
  }),
  "READY"
)
assert.equal(
  membershipReauthorizationClassification({
    kind: "MEMBERSHIP",
    status: "paused",
    autoRenew: true,
    stripeProcessor: "PRIMARY",
    stripeSubscriptionId: "sub_old",
    stripePaymentMethodId: "pm_old",
    stripeCustomerId: "cus_old",
    canceledAt: null,
    providerAgreementCount: 0,
  }),
  "MANUAL_REVIEW"
)
assert.equal(
  membershipReauthorizationClassification({
    kind: "PACK",
    status: "active",
    autoRenew: true,
    stripeProcessor: "PROVIDER_NEUTRAL",
    stripeSubscriptionId: null,
    stripePaymentMethodId: null,
    stripeCustomerId: null,
    canceledAt: null,
    providerAgreementCount: 1,
  }),
  "EXCLUDED"
)

assert.equal(
  parseMembershipReauthorizationArguments(["--studio=reformed"]).apply,
  false
)
assert.throws(
  () =>
    parseMembershipReauthorizationArguments([
      "--studio=reformed",
      "--apply",
      "--batch=batch_1",
      "--backup=/tmp/before.json",
      "--confirm=STAGING_NO_CARD_REAUTHORIZATION",
    ]),
  /old platform cannot charge again/
)
assert.equal(
  databaseIsExactConfiguredStaging({
    NODE_ENV: "test",
    DATABASE_URL:
      "postgresql://postgres.stagingprojectref@pooler.test:5432/postgres",
    SUPABASE_STAGING_DIRECT_URL:
      "postgresql://postgres:secret@db.stagingprojectref.supabase.co:5432/postgres",
    SUPABASE_PROD_DIRECT_URL:
      "postgresql://postgres:secret@db.productionprojectref.supabase.co:5432/postgres",
  }),
  true
)
assert.equal(
  databaseIsExactConfiguredStaging({
    NODE_ENV: "test",
    DATABASE_URL:
      "postgresql://postgres.productionprojectref@pooler.test:5432/postgres",
    SUPABASE_STAGING_DIRECT_URL:
      "postgresql://postgres:secret@db.stagingprojectref.supabase.co:5432/postgres",
    SUPABASE_PROD_DIRECT_URL:
      "postgresql://postgres:secret@db.productionprojectref.supabase.co:5432/postgres",
  }),
  false
)

assert.equal(
  addPlanBillingInterval({
    from: new Date("2024-01-31T09:30:00.000Z"),
    interval: "month",
    intervalCount: 1,
  })?.toISOString(),
  "2024-02-29T09:30:00.000Z"
)

const weeklyBoundary = futureMembershipReauthorizationBoundary({
  currentIntervalStart: new Date("2026-07-25T10:00:00.000Z"),
  currentIntervalEnd: new Date("2026-08-01T10:00:00.000Z"),
  billingInterval: "week",
  billingIntervalCount: 1,
  now: new Date("2026-08-08T12:00:00.000Z"),
})
assert.equal(
  weeklyBoundary?.currentPeriodEnd.toISOString(),
  "2026-08-15T10:00:00.000Z"
)
assert.equal(
  weeklyBoundary?.currentPeriodStart.toISOString(),
  "2026-08-08T10:00:00.000Z"
)
assert.equal(
  futureMembershipReauthorizationBoundary({
    currentIntervalStart: null,
    currentIntervalEnd: null,
    billingInterval: null,
    billingIntervalCount: null,
    now: new Date("2026-08-08T12:00:00.000Z"),
  }),
  null
)

const repoRoot = path.resolve(__dirname, "../..")
const paidPeriod = {
  source: "backup_stripe_one_time",
  currentIntervalStart: new Date("2026-08-07T20:04:00.535Z"),
  currentIntervalEnd: new Date("2026-09-04T20:04:00.535Z"),
  billingInterval: "week",
  billingIntervalCount: 4,
  now: new Date("2026-09-06T11:14:13.368Z"),
}
assert.deepEqual(membershipReauthorizationPlaceholderPeriod(paidPeriod), {
  currentPeriodStart: paidPeriod.currentIntervalStart,
  currentPeriodEnd: paidPeriod.currentIntervalEnd,
}, "Expired backup setup retains the paid grant's dates instead of inventing the next period")
assert.deepEqual(membershipReauthorizationPlaceholderPeriod({ ...paidPeriod, now: new Date("2026-08-20T12:00:00Z") }), {
  currentPeriodStart: paidPeriod.currentIntervalStart,
  currentPeriodEnd: paidPeriod.currentIntervalEnd,
})
for (const invalid of [
  { currentIntervalStart: null },
  { currentIntervalEnd: null },
  { currentIntervalStart: new Date("invalid") },
  { currentIntervalEnd: paidPeriod.currentIntervalStart },
]) {
  assert.equal(membershipReauthorizationPlaceholderPeriod({ ...paidPeriod, ...invalid }), null)
}
assert.equal(membershipReauthorizationPlaceholderPeriod({ ...paidPeriod, source: "legitfit" })?.currentPeriodEnd.toISOString(), "2026-10-02T20:04:00.535Z")
const recovery = fs.readFileSync(
  path.join(repoRoot, "src/lib/payments/provider-plan-payment-method-recovery.ts"),
  "utf8"
)
const ensureIndex = recovery.indexOf("await ensureMembershipReauthorizationPlaceholder")
const loadIndex = recovery.indexOf("const { plan, oldAgreement } = await loadRecoveryPlan")
assert.ok(ensureIndex >= 0 && loadIndex > ensureIndex)
assert.match(recovery, /no charge was made today|No charge was made today/)

console.log("provider membership re-authorisation logic passed")
