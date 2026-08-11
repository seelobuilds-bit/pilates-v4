import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertProviderLocationSwitchConfirmation,
  buildProviderLocationSwitchPlan,
  providerAccountRequiresLocationScopedSwitch,
  providerAccountScopeKeys,
  providerLocationSwitchConfirmation,
  type ProviderLocationSwitchSnapshot,
} from "../../src/lib/payments/provider-location-switch"
import { providerAccountSettlementTransition } from "../../src/lib/payments/provider-switch-safety"

const safeSnapshot: ProviderLocationSwitchSnapshot = {
  sourceProvider: "STRIPE",
  sourceProviderAccountId: "account_old",
  replacementProvider: "MOLLIE",
  replacementProviderAccountId: "account_new",
  locationId: "location_dublin",
  currency: "eur",
  environment: "SANDBOX",
  sourceActiveRoutes: 0,
  replacementOffSessionRoutes: 1,
  replacementSavedMethodSetupRoutes: 1,
  currentScheduledAgreements: 4,
  providerManagedAgreements: 0,
  membershipPlans: 3,
  packPlans: 1,
  clientsRequiringNewAuthority: 4,
  openOperations: 0,
  outcomeUnknownOperations: 0,
  scheduledOrProcessingAttempts: 0,
  succeededUnsettledRenewals: 0,
  ambiguousBillingAuthorities: 0,
  unsafeFutureMembershipReservations: 0,
  releasableFutureMembershipReservations: 2,
  unaffectedOtherLocationAgreements: 7,
  unaffectedVaultAgreements: 3,
}

const safePlan = buildProviderLocationSwitchPlan({ snapshot: safeSnapshot })
assert.equal(safePlan.canExecute, true)
assert.deepEqual(safePlan.blockers, [])
assert.equal(safePlan.actions.disableSourceAccount, false)
assert.equal(safePlan.actions.retireOtherLocationRoutes, false)
assert.equal(safePlan.actions.moveSavedPaymentDetails, false)
assert.equal(safePlan.actions.recreateOrChangeCredits, false)
assert.equal(safePlan.actions.changePaymentsOrOperations, false)
assert.equal(
  safePlan.actions.providerManagedAgreements,
  "NONE"
)
assert.deepEqual(safePlan.externalProviderManagedSubscriptions, {
  count: 0,
  blocksEntireLocationSwitch: false,
  requiredAction: "NONE",
  ownerMessage: null,
})
assert.equal(
  safePlan.actions.futureMembershipReservations,
  "RELEASE_EXACT_UNPAID_PERIOD"
)

const blocked = buildProviderLocationSwitchPlan({
  snapshot: {
    ...safeSnapshot,
    sourceActiveRoutes: 1,
    replacementOffSessionRoutes: 0,
    replacementSavedMethodSetupRoutes: 0,
    openOperations: 1,
    outcomeUnknownOperations: 1,
    scheduledOrProcessingAttempts: 1,
    succeededUnsettledRenewals: 1,
    ambiguousBillingAuthorities: 1,
    unsafeFutureMembershipReservations: 1,
  },
})
assert.equal(blocked.canExecute, false)
assert.deepEqual(blocked.blockers, [
  "SOURCE_ROUTES_STILL_ACTIVE",
  "REPLACEMENT_OFF_SESSION_ROUTE_MISSING",
  "REPLACEMENT_SAVED_METHOD_SETUP_ROUTE_MISSING",
  "OPEN_PROVIDER_OPERATIONS_REQUIRE_RECONCILIATION",
  "UNKNOWN_PROVIDER_OUTCOMES_REQUIRE_RECONCILIATION",
  "BILLING_ATTEMPTS_STILL_RUNNING",
  "SUCCEEDED_RENEWALS_MUST_SETTLE_FIRST",
  "AMBIGUOUS_BILLING_AUTHORITY_REQUIRES_REVIEW",
  "FUTURE_MEMBERSHIP_RESERVATIONS_CANNOT_BE_RELEASED_SAFELY",
])

const externallyManagedScheduleBlocked = buildProviderLocationSwitchPlan({
  snapshot: {
    ...safeSnapshot,
    providerManagedAgreements: 2,
  },
})
assert.equal(
  externallyManagedScheduleBlocked.canExecute,
  false,
  "one external charging schedule must block the entire location switch"
)
assert.deepEqual(externallyManagedScheduleBlocked.blockers, [
  "PROVIDER_MANAGED_SUBSCRIPTIONS_BLOCK_LOCATION_SWITCH_UNTIL_EXTERNAL_AUDIT_MIGRATION_OR_CANCELLATION",
])
assert.equal(
  externallyManagedScheduleBlocked.actions.providerManagedAgreements,
  "BLOCK_LOCATION_SWITCH_UNTIL_EXTERNAL_AUDIT_MIGRATION_OR_CANCELLATION"
)
assert.deepEqual(
  externallyManagedScheduleBlocked.externalProviderManagedSubscriptions,
  {
    count: 2,
    blocksEntireLocationSwitch: true,
    requiredAction: "AUDIT_AND_MIGRATE_OR_CANCEL_AT_PROVIDER",
    ownerMessage:
      "This entire location switch is blocked because processor-managed subscriptions may still charge outside CURRENT. Audit every external schedule, then migrate it or confirm its cancellation with the processor before previewing the switch again.",
  }
)
assert.doesNotMatch(
  JSON.stringify(externallyManagedScheduleBlocked),
  /KEEP_PINNED|STAY_ON_THE_SOURCE_ACCOUNT/,
  "the API preview must not present an external schedule as a safe partial location switch"
)

const confirmation = providerLocationSwitchConfirmation({
  locationId: "location_dublin",
  replacementProviderAccountId: "account_new",
})
assert.equal(
  confirmation,
  "SWITCH LOCATION location_dublin TO account_new"
)
assert.doesNotThrow(() =>
  assertProviderLocationSwitchConfirmation({
    locationId: "location_dublin",
    replacementProviderAccountId: "account_new",
    confirmation,
  })
)
assert.throws(
  () =>
    assertProviderLocationSwitchConfirmation({
      locationId: "location_dublin",
      replacementProviderAccountId: "account_other",
      confirmation,
    }),
  /exactly match/
)

assert.deepEqual(
  providerAccountScopeKeys({
    routeLocationIds: ["location_dublin", "location_cork"],
    agreementLocationIds: ["location_dublin"],
    hasVaultAgreements: true,
  }),
  ["location:location_cork", "location:location_dublin", "vault"]
)
assert.equal(
  providerAccountRequiresLocationScopedSwitch({
    routeLocationIds: ["location_dublin", "location_cork"],
    agreementLocationIds: [],
    hasVaultAgreements: false,
  }),
  true
)
assert.equal(
  providerAccountRequiresLocationScopedSwitch({
    routeLocationIds: ["location_dublin"],
    agreementLocationIds: ["location_dublin"],
    hasVaultAgreements: false,
  }),
  false
)

assert.equal(
  providerAccountSettlementTransition({
    agreementStatus: "PAUSED",
    agreementMetadata: {
      providerTransition: {
        transitionReason:
          "LOCATION_PROVIDER_SWITCH_NEW_PAYMENT_DETAILS_REQUIRED",
      },
    },
  }),
  "LOCATION_PROVIDER_SWITCH_NEW_PAYMENT_DETAILS_REQUIRED",
  "a late successful membership renewal must settle its paid period without reviving old location authority"
)

const root = process.cwd()
const service = readFileSync(
  join(root, "src/lib/payments/provider-location-switch-service.ts"),
  "utf8"
)
const accountTransition = readFileSync(
  join(root, "src/lib/payments/provider-switch-operation-service.ts"),
  "utf8"
)
const api = readFileSync(
  join(
    root,
    "src/app/api/studio/payment-providers/accounts/[accountId]/location-switch/route.ts"
  ),
  "utf8"
)
const settingsPage = readFileSync(
  join(
    root,
    "src/app/(dashboard)/studio/settings/payment-providers/page.tsx"
  ),
  "utf8"
)
const switchingGuide = readFileSync(
  join(root, "docs/provider-recurring-billing-and-switching.md"),
  "utf8"
)
const accountGuide = readFileSync(
  join(root, "docs/payment-provider-account-management.md"),
  "utf8"
)

const executionStart = service.indexOf(
  "export async function executeProviderLocationSwitch"
)
assert.ok(executionStart >= 0)
const execution = service.slice(executionStart)
const methodLock = execution.indexOf(
  "providerPaymentMethodAuthorityLockKey"
)
const accountLock = execution.indexOf(
  'SELECT id FROM "PaymentProviderAccount"'
)
const planLock = execution.indexOf('SELECT id FROM "ClientBookingPlan"')
const agreementLock = execution.indexOf(
  'SELECT id FROM "ProviderBillingAgreement"'
)
assert.ok(
  methodLock >= 0 &&
    accountLock > methodLock &&
    planLock > accountLock &&
    agreementLock > planLock,
  "location switching must share method/account/plan/agreement lock order with recurring writes"
)
assert.match(execution, /TransactionIsolationLevel\.Serializable/)
assert.match(execution, /status: "PAUSED"/)
assert.match(execution, /status: "payment_method_required"/)
assert.match(execution, /autoRenew: false/)
assert.match(execution, /providerManagedAgreementsChanged: 0/)
assert.match(execution, /sourceAccountDisabled: false/)
assert.doesNotMatch(execution, /paymentProviderAccount\.update/)
assert.doesNotMatch(execution, /providerPaymentMethod\.update/)
assert.doesNotMatch(execution, /storedPaymentMandate\.update/)
assert.doesNotMatch(execution, /paymentOperation\.update/)
assert.match(
  service,
  /SAVED_PAYMENT_METHODS[\s\S]*OFF_SESSION_PAYMENTS/
)
assert.equal(
  [...service.matchAll(/authScheme: true/g)].length >= 2,
  true,
  "source and replacement account reads must include the credential scheme"
)
assert.match(
  service,
  /paymentProviderAccountHasUsableCredential\(sourceAccount, now\)/,
  "an unsupported historical source credential must block a location switch"
)
assert.match(
  service,
  /paymentProviderAccountHasUsableCredential\(replacementAccount, now\)/,
  "an unsupported replacement credential must block a location switch"
)
assert.doesNotMatch(
  service,
  /(?:sourceAccount|replacementAccount)\.credentialVersions\.length !== 1/,
  "credential count alone must not authorize either side of a location switch"
)
assert.match(service, /ownership !== "STUDIO_OWNED"/)
assert.match(service, /connectionType === "LEGACY_CONNECT"/)
assert.match(service, /releaseUnpaidFutureMembershipReservationBookings/)
assert.match(
  accountTransition,
  /LOCATION_SCOPED_SWITCH_REQUIRED[\s\S]*shared by more than one location/
)
assert.match(api, /requireOwnerStudioAccess/)
assert.match(api, /Cache-Control.*no-store/)
assert.match(
  service,
  /providerManagedSchedulesBlockSwitch[\s\S]*PROVIDER_MANAGED_LOCATION_SWITCH_BLOCKER_MESSAGE/,
  "the POST boundary must return the same explicit external-schedule blocker as the preview"
)
assert.match(
  settingsPage,
  /External processor-managed subscriptions blocking this switch:/,
  "the owner preview must identify external schedules as blockers"
)
assert.match(
  settingsPage,
  /This entire location switch is blocked until these items are resolved:/,
  "the owner preview must say that no partial location switch will be applied"
)
assert.doesNotMatch(
  settingsPage,
  /Provider-managed subscriptions left on old account:/,
  "the owner preview must not describe leaving external schedules behind as safe"
)
for (const guide of [switchingGuide, accountGuide]) {
  assert.match(guide, /blocks the entire\s+location switch/i)
  assert.match(guide, /audit every external\s+schedule/i)
  assert.doesNotMatch(
    guide,
    /Processor-managed subscriptions remain pinned to the accessible source account/,
    "location-switch documentation must not claim the switch proceeds with external schedules pinned"
  )
}

console.log("provider location-scoped switch safety logic passed")
