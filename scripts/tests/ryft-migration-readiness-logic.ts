import assert from "node:assert/strict"
import {
  assertRyftMigrationReady,
  assessRyftMigrationReadiness,
  compareRyftPaymentProjection,
  resolveRyftReadinessCurrency,
  RyftMigrationReadinessError,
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
      detailsSubmitted: true,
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
    unprocessedWebhooks: 0,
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

const providerNeutralCurrency = {
  ...ready,
  studio: { ...ready.studio, currency: "gbp" },
  accounts: [{ ...ready.accounts[0], currency: "EUR" }],
}
assert.equal(
  resolveRyftReadinessCurrency(providerNeutralCurrency.accounts),
  "EUR",
  "readiness currency should come from the ready global Ryft default"
)
assert.equal(
  assessRyftMigrationReadiness(providerNeutralCurrency).readyForActivation,
  true,
  "a legacy Stripe currency must not block a valid Ryft default account"
)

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

const staleOnboardingProjection = assessRyftMigrationReadiness({
  ...ready,
  accounts: [{ ...ready.accounts[0], detailsSubmitted: false }],
})
assert.equal(staleOnboardingProjection.readyForActivation, false)
assert.match(staleOnboardingProjection.blockers.join("\n"), /No charge-ready Ryft account/)

const locationDefault = assessRyftMigrationReadiness({
  ...ready,
  accounts: [{ ...ready.accounts[0], locationId: "loc_1" }],
})
assert.equal(locationDefault.readyForActivation, false)
assert.match(locationDefault.blockers.join("\n"), /default Ryft account must be global/)

const duplicateConfiguredDefault = assessRyftMigrationReadiness({
  ...ready,
  accounts: [
    ready.accounts[0],
    {
      ...ready.accounts[0],
      id: "pa_2",
      providerAccountId: "ac_restricted",
      status: "RESTRICTED",
      chargesEnabled: false,
    },
  ],
})
assert.equal(duplicateConfiguredDefault.readyForActivation, false)
assert.match(
  duplicateConfiguredDefault.blockers.join("\n"),
  /Exactly one charge-ready default Ryft account/
)

const partiallyReadyLocation = assessRyftMigrationReadiness({
  ...ready,
  accounts: [
    ready.accounts[0],
    {
      ...ready.accounts[0],
      id: "pa_location_ready",
      providerAccountId: "ac_location_ready",
      locationId: "loc_1",
      isDefault: false,
    },
    {
      ...ready.accounts[0],
      id: "pa_location_blocked",
      providerAccountId: "ac_location_blocked",
      locationId: "loc_1",
      isDefault: false,
      status: "RESTRICTED",
      payoutsEnabled: false,
    },
  ],
})
assert.equal(partiallyReadyLocation.readyForActivation, false)
assert.match(partiallyReadyLocation.blockers.join("\n"), /Location loc_1 has 1 assigned/)

const duplicateReadyLocation = assessRyftMigrationReadiness({
  ...ready,
  accounts: [
    ready.accounts[0],
    {
      ...ready.accounts[0],
      id: "pa_location_eur",
      providerAccountId: "ac_location_eur",
      locationId: "loc_1",
      currency: "eur",
      isDefault: false,
    },
    {
      ...ready.accounts[0],
      id: "pa_location_gbp",
      providerAccountId: "ac_location_gbp",
      locationId: "loc_1",
      currency: "gbp",
      isDefault: false,
    },
  ],
})
assert.equal(duplicateReadyLocation.readyForActivation, false)
assert.match(
  duplicateReadyLocation.blockers.join("\n"),
  /Location loc_1 has 2 enabled Ryft accounts; exactly one location route is allowed/,
)

const inactiveLocationAssignment = assessRyftMigrationReadiness({
  ...ready,
  accounts: [
    ready.accounts[0],
    {
      ...ready.accounts[0],
      id: "pa_inactive_location",
      providerAccountId: "pending_inactive",
      locationId: "loc_inactive",
      isDefault: false,
      status: "PENDING",
      chargesEnabled: false,
      payoutsEnabled: false,
      onboardingComplete: false,
    },
  ],
})
assert.equal(inactiveLocationAssignment.readyForActivation, true)

const unfinishedWebhookSnapshot: RyftMigrationSnapshot = {
  ...ready,
  counts: { ...ready.counts, unprocessedWebhooks: 1 },
}
const unfinishedWebhook = assessRyftMigrationReadiness(unfinishedWebhookSnapshot)
assert.equal(unfinishedWebhook.readyForActivation, false)
assert.match(unfinishedWebhook.blockers.join("\n"), /not finished processing/)
assert.throws(
  () => assertRyftMigrationReady(unfinishedWebhookSnapshot),
  (error: unknown) => {
    assert.ok(error instanceof RyftMigrationReadinessError)
    assert.match(error.message, /before readiness blockers are cleared/)
    return true
  }
)

const invalidConfiguration = assessRyftMigrationReadiness({
  ...ready,
  configuration: {
    ...ready.configuration,
    environment: "production",
    publicEnvironment: "sandbox",
    productionWritesEnabled: false,
    validationErrors: ["Studio studio_1 selects RYFT but is outside the Ryft rollout allow-list"],
  },
})
assert.equal(invalidConfiguration.readyForActivation, false)
assert.match(invalidConfiguration.blockers.join("\n"), /must match RYFT_ENVIRONMENT/)
assert.match(invalidConfiguration.blockers.join("\n"), /PRODUCTION_WRITES_ENABLED/)
assert.match(invalidConfiguration.blockers.join("\n"), /outside the Ryft rollout allow-list/)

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
