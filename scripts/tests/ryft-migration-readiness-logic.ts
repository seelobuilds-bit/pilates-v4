import assert from "node:assert/strict"
import {
  assessRyftMigrationReadiness,
  compareRyftPaymentProjection,
  type RyftMigrationSnapshot,
} from "../../src/lib/ryft-migration-readiness"

const ready: RyftMigrationSnapshot = {
  configuration: {
    enabled: true,
    environment: "sandbox",
    hasSecretKey: true,
    hasPublicKey: true,
    hasWebhookSecret: true,
    productionWritesEnabled: true,
  },
  studio: {
    id: "studio_1",
    paymentProvider: "STRIPE",
    currency: "gbp",
    activeLocationIds: ["loc_1"],
  },
  accounts: [
    {
      id: "pa_1",
      providerAccountId: "ac_test",
      locationId: null,
      currency: "GBP",
      isDefault: true,
      status: "ACTIVE",
      chargesEnabled: true,
      payoutsEnabled: true,
      onboardingComplete: true,
      disabledAt: null,
    },
  ],
  counts: {
    ryftCustomers: 1,
    reusableRyftMethods: 1,
    activeRecurringConsents: 1,
    activeUnscheduledConsents: 1,
    processedWebhooks: 1,
    deadLetterWebhooks: 0,
    retryableWebhooks: 0,
    ambiguousOperations: 0,
    staleProcessingPayments: 0,
    orphanedPendingPayments: 0,
    legacyStripeBookingPlans: 0,
    legacyStripeVaultSubscribers: 0,
    legacyStripeVaultEnrollments: 0,
  },
}

const assessment = assessRyftMigrationReadiness(ready)
assert.equal(assessment.readyForActivation, true)
assert.equal(assessment.readyToRetireStripe, true)
assert.match(assessment.warnings.join("\n"), /still routed to Stripe/)

const unsafe = assessRyftMigrationReadiness({
  ...ready,
  accounts: [{ ...ready.accounts[0], status: "RESTRICTED", chargesEnabled: false }],
  counts: {
    ...ready.counts,
    deadLetterWebhooks: 1,
    ambiguousOperations: 2,
    orphanedPendingPayments: 1,
    legacyStripeBookingPlans: 3,
  },
})
assert.equal(unsafe.readyForActivation, false)
assert.equal(unsafe.readyToRetireStripe, false)
assert.match(unsafe.blockers.join("\n"), /No charge-ready Ryft account/)
assert.match(unsafe.blockers.join("\n"), /dead-lettered/)
assert.match(unsafe.blockers.join("\n"), /no provider session or durable operation/)
assert.match(unsafe.warnings.join("\n"), /re-authorized/)

const missingPayoutMethod = assessRyftMigrationReadiness({
  ...ready,
  accounts: [{ ...ready.accounts[0], payoutsEnabled: false }],
})
assert.equal(missingPayoutMethod.readyForActivation, false)
assert.match(missingPayoutMethod.blockers.join("\n"), /No charge-ready Ryft account/)

assert.deepEqual(
  compareRyftPaymentProjection({
    local: {
      id: "pay_1",
      amountMinor: 1000,
      currency: "gbp",
      status: "SUCCEEDED",
      providerPaymentSessionId: "ps_1",
    },
    remote: {
      id: "ps_1",
      amount: 1000,
      currency: "GBP",
      status: "Captured",
      localPaymentId: "pay_1",
    },
  }).drift,
  []
)

const drift = compareRyftPaymentProjection({
  local: {
    id: "pay_1",
    amountMinor: 1000,
    currency: "gbp",
    status: "PENDING",
    providerPaymentSessionId: "ps_1",
  },
  remote: {
    id: "ps_1",
    amount: 1100,
    currency: "EUR",
    status: "Captured",
    localPaymentId: "pay_other",
  },
})
assert.deepEqual(drift.drift.sort(), ["amount", "currency", "local-payment-metadata", "status"])

assert.equal(
  compareRyftPaymentProjection({
    local: {
      id: "pay_action",
      amountMinor: 1_000,
      currency: "gbp",
      status: "PROCESSING",
      providerPaymentSessionId: "ps_action",
    },
    remote: {
      id: "ps_action",
      amount: 1_000,
      currency: "GBP",
      status: "PendingAction",
      localPaymentId: "pay_action",
    },
  }).expectedLocalStatus,
  "PROCESSING"
)

console.log("Ryft migration readiness logic passed")
