import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  ProviderPlanPaymentMethodRecoveryError,
  PLAN_PAYMENT_METHOD_SETUP_LEASE_MS,
  exactSetupAttemptForCompletion,
  isExactProviderAccountLossRecoveryLineage,
  loadExpiredPaidMembershipSetup,
  planProviderPaymentRecoveryBoundary,
  planProviderPaymentRecoveryReplay,
  planProviderPaymentRecoverySetupClaimDecision,
  providerPlanPaymentRecoveryRoutesMatch,
  storedProviderPlanRecoverySetupPresentation,
  succeededProviderPlanRecoveryOperationIsSettled,
} from "../../src/lib/payments/provider-plan-payment-method-recovery"
import { resolveSingleProviderBillingAuthority } from "../../src/lib/payments/provider-billing-authority"
import { storedMandateSupersessionDecision } from "../../src/lib/payments/provider-mandate-supersession"

const now = new Date("2026-08-04T12:00:00.000Z")
const periodEnd = new Date("2026-09-04T12:00:00.000Z")

const storedRevolutPresentation = {
  kind: "EMBEDDED_WEB" as const,
  sdk: "REVOLUT" as const,
  clientSecret: "setup_client_secret",
  publicKey: "pk_sandbox",
  sessionId: "setup_exact",
  providerConfig: { mode: "sandbox" },
}
const storedRevolutRecovery = {
  version: 1,
  purpose: "PLAN_PAYMENT_METHOD_REPLACEMENT",
  provider: "REVOLUT",
  providerSetupId: "setup_exact",
  presentation: storedRevolutPresentation,
}
assert.deepEqual(
  storedProviderPlanRecoverySetupPresentation({
    value: storedRevolutRecovery,
    provider: "REVOLUT",
    providerSetupId: "setup_exact",
    environment: "SANDBOX",
  }),
  storedRevolutPresentation,
  "a reload resumes the exact persisted provider setup presentation"
)
assert.equal(
  storedProviderPlanRecoverySetupPresentation({
    value: storedRevolutRecovery,
    provider: "REVOLUT",
    providerSetupId: "setup_other",
    environment: "SANDBOX",
  }),
  null,
  "a different provider setup identity is never resumed"
)
assert.equal(
  storedProviderPlanRecoverySetupPresentation({
    value: {
      ...storedRevolutRecovery,
      presentation: { ...storedRevolutPresentation, sdk: "STRIPE" },
    },
    provider: "REVOLUT",
    providerSetupId: "setup_exact",
    environment: "SANDBOX",
  }),
  null,
  "an embedded SDK for a different provider is rejected"
)
assert.equal(
  storedProviderPlanRecoverySetupPresentation({
    value: {
      ...storedRevolutRecovery,
      presentation: {
        kind: "HOSTED_REDIRECT",
        url: "https://attacker.example/steal",
      },
    },
    provider: "REVOLUT",
    providerSetupId: "setup_exact",
    environment: "SANDBOX",
  }),
  null,
  "an untrusted hosted URL cannot be restored from database metadata"
)

assert.equal(planProviderPaymentRecoverySetupClaimDecision({
  status: "RESERVED",
  leaseExpiresAt: null,
  lastAttemptAt: null,
  now,
}), "CLAIM")
const crashedAfterProviderSetupAt = new Date(
  now.getTime() - PLAN_PAYMENT_METHOD_SETUP_LEASE_MS - 1
)
assert.equal(planProviderPaymentRecoverySetupClaimDecision({
  status: "IN_PROGRESS",
  leaseExpiresAt: new Date(now.getTime() + 1),
  lastAttemptAt: crashedAfterProviderSetupAt,
  now,
}), "BLOCKED", "an unexpired owner cannot be raced")
assert.equal(planProviderPaymentRecoverySetupClaimDecision({
  status: "IN_PROGRESS",
  leaseExpiresAt: new Date(now.getTime() - 1),
  lastAttemptAt: crashedAfterProviderSetupAt,
  now,
}), "RECLAIM_EXPIRED")
assert.equal(planProviderPaymentRecoverySetupClaimDecision({
  status: "IN_PROGRESS",
  leaseExpiresAt: null,
  lastAttemptAt: crashedAfterProviderSetupAt,
  now,
}), "RECLAIM_EXPIRED", "legacy unleased crashes recover after one full lease")

// Fault model: the provider created the setup, then local persistence failed.
// The operation remains IN_PROGRESS until expiry; replay reuses the same exact
// key and provider returns the same setup before canonical confirmation.
const setupFault = {
  providerAccountId: "account_replacement",
  credentialVersionId: "credential_7",
  requestFingerprint: "fingerprint_exact",
  idempotencyKey: "provider-idem-fixed",
  providerSetupId: "setup_exact",
}
const reclaimedSetup = { ...setupFault }
assert.deepEqual(reclaimedSetup, setupFault)
assert.equal(planProviderPaymentRecoveryReplay({
  operationStatus: "REQUIRES_ACTION",
  providerResourceId: reclaimedSetup.providerSetupId,
  exactActiveAgreementExists: false,
}), "CONTINUE_SETUP")
const recoveredFaultAttempt = {
  id: "attempt_after_expired_lease",
  attemptNumber: 2,
  status: "REQUIRES_ACTION",
  providerResourceId: reclaimedSetup.providerSetupId,
}
assert.equal(exactSetupAttemptForCompletion({
  operationStatus: "REQUIRES_ACTION",
  providerSetupId: setupFault.providerSetupId,
  attempts: [recoveredFaultAttempt],
}), recoveredFaultAttempt)
assert.equal(planProviderPaymentRecoveryReplay({
  operationStatus: "SUCCEEDED",
  providerResourceId: setupFault.providerSetupId,
  exactActiveAgreementExists: true,
}), "COMPLETE", "the reclaimed exact setup can reach canonical finalization")
const accountLossInput = {
  studioId: "studio_1",
  planKind: "MEMBERSHIP",
  planStatus: "payment_method_required",
  planAutoRenew: false,
  planNextChargeAt: null,
  planCurrentIntervalEnd: periodEnd,
  oldAgreement: {
    id: "agreement_lost",
    providerAccountId: "account_lost",
    billingMode: "CURRENT_SCHEDULED" as const,
    status: "BROKEN",
    externalSubscriptionId: null,
    effectiveUntil: null,
    currentPeriodEnd: periodEnd,
    cancelAtPeriodEnd: false,
    canceledAt: null,
    metadata: {
      providerTransition: { transitionReason: "PROVIDER_ACCOUNT_LOST" },
    },
  },
  oldAccount: {
    id: "account_lost",
    studioId: "studio_1",
    ownership: "STUDIO_OWNED",
    connectionType: "API_CREDENTIALS",
    status: "DISABLED",
    acceptsNewPayments: false,
    disabledAt: new Date("2026-08-04T10:00:00.000Z"),
    metadata: { providerTransition: { mode: "ACCOUNT_LOST" } },
  },
  replacementAccountId: "account_replacement",
  replacementAccountStatus: "ACTIVE",
  now,
}

assert.equal(isExactProviderAccountLossRecoveryLineage(accountLossInput), true)
assert.deepEqual(planProviderPaymentRecoveryBoundary(accountLossInput), {
  recoveryKind: "ACCOUNT_LOSS",
  oldAgreementAction: "PRESERVE_BROKEN_ACCOUNT_LOSS_LINEAGE",
  newAgreementAction: "ACTIVATE_AT_BOUNDARY",
  effectiveAt: periodEnd,
  switchBoundary: null,
  preserveOldAgreement: true,
})
const expiringPackAccountLoss = {
  ...accountLossInput,
  planKind: "PACK",
}
assert.deepEqual(planProviderPaymentRecoveryBoundary(expiringPackAccountLoss), {
  recoveryKind: "ACCOUNT_LOSS",
  oldAgreementAction: "PRESERVE_BROKEN_ACCOUNT_LOSS_LINEAGE",
  newAgreementAction: "ACTIVATE_AT_BOUNDARY",
  effectiveAt: null,
  switchBoundary: "NEXT_ZERO_CREDIT_REFILL",
  preserveOldAgreement: true,
}, "an expiring pack switches on its next zero-credit refill, not its later expiry")

const exhaustedBoundary = new Date("2026-08-03T12:00:00.000Z")
const exhaustedMembership = {
  ...accountLossInput,
  planStatus: "paused",
  planAutoRenew: true,
  planNextChargeAt: null,
  planCurrentIntervalEnd: exhaustedBoundary,
  oldAgreement: {
    ...accountLossInput.oldAgreement,
    id: "agreement_exhausted",
    providerAccountId: "account_active",
    status: "ACTIVE",
    currentPeriodEnd: exhaustedBoundary,
    metadata: null,
  },
  oldAccount: {
    ...accountLossInput.oldAccount,
    id: "account_active",
    status: "ACTIVE",
    acceptsNewPayments: true,
    disabledAt: null,
    metadata: null,
  },
  replacementAccountId: "account_active",
  finalMembershipBillingAttempt: {
    providerBillingAgreementId: "agreement_exhausted",
    billingPeriodStart: exhaustedBoundary,
    billingPeriodEnd: new Date("2026-08-10T12:00:00.000Z"),
    attemptNumber: 3,
    status: "FAILED",
    retryDecision: "SUBSCRIPTION_PAUSED",
    completedAt: new Date("2026-08-04T11:00:00.000Z"),
    resolvedAt: null,
  },
}
const paidInitialSetup = {
  ...exhaustedMembership,
  planStatus: "manual_review",
  planAutoRenew: false,
  oldAgreement: { ...exhaustedMembership.oldAgreement, status: "PAUSED" },
  finalMembershipBillingAttempt: null,
  expiredPaidMembershipSetup: {
    agreementId: exhaustedMembership.oldAgreement.id,
    paidPeriodEnd: exhaustedBoundary,
  },
}
assert.equal(
  planProviderPaymentRecoveryBoundary(paidInitialSetup)?.effectiveAt?.getTime(),
  now.getTime(),
  "a settled initial membership with verified evidence restarts now, never at its missed boundary"
)
for (const changed of [
  { expiredPaidMembershipSetup: null },
  { expiredPaidMembershipSetup: { agreementId: "another_agreement", paidPeriodEnd: exhaustedBoundary } },
  { expiredPaidMembershipSetup: { agreementId: exhaustedMembership.oldAgreement.id, paidPeriodEnd: new Date(0) } },
  { planStatus: "ending" },
  { planAutoRenew: true },
  { planNextChargeAt: exhaustedBoundary },
  { planCurrentIntervalEnd: new Date(0) },
  { replacementAccountStatus: "DISABLED" },
  { oldAgreement: { ...paidInitialSetup.oldAgreement, status: "BROKEN" } },
  { oldAgreement: { ...paidInitialSetup.oldAgreement, cancelAtPeriodEnd: true } },
  { oldAgreement: { ...paidInitialSetup.oldAgreement, canceledAt: now } },
  { oldAgreement: { ...paidInitialSetup.oldAgreement, effectiveUntil: now } },
  { oldAgreement: { ...paidInitialSetup.oldAgreement, externalSubscriptionId: "sub_external" } },
  { oldAgreement: { ...paidInitialSetup.oldAgreement, billingMode: "PROVIDER_MANAGED" as const } },
]) {
  assert.equal(planProviderPaymentRecoveryBoundary({ ...paidInitialSetup, ...changed }), null,
    "expired recovery must not bypass missing evidence, cancellation, external billing, or changed identity")
}
assert.equal(planProviderPaymentRecoveryBoundary({
  ...paidInitialSetup,
  planCurrentIntervalEnd: periodEnd,
  oldAgreement: { ...paidInitialSetup.oldAgreement, currentPeriodEnd: periodEnd },
  expiredPaidMembershipSetup: null,
})?.effectiveAt?.getTime(), periodEnd.getTime(), "an unexpired paid period keeps its existing next renewal date")
assert.deepEqual(planProviderPaymentRecoveryBoundary(exhaustedMembership), {
  recoveryKind: "STANDARD",
  oldAgreementAction: "SUPERSEDE_AT_BOUNDARY",
  newAgreementAction: "ACTIVATE_AT_BOUNDARY",
  effectiveAt: now,
  switchBoundary: null,
  preserveOldAgreement: false,
}, "a safely exhausted membership may restart from now after a new card is verified")
assert.equal(planProviderPaymentRecoveryBoundary({
  ...exhaustedMembership,
  planStatus: "manual_review",
}), null, "manual-review memberships never bypass reconciliation")
assert.equal(planProviderPaymentRecoveryBoundary({
  ...exhaustedMembership,
  finalMembershipBillingAttempt: {
    ...exhaustedMembership.finalMembershipBillingAttempt,
    retryDecision: "PROVIDER_OUTCOME_UNKNOWN",
  },
}), null, "an uncertain provider outcome never permits automatic restart")
assert.equal(planProviderPaymentRecoveryBoundary({
  ...exhaustedMembership,
  finalMembershipBillingAttempt: {
    ...exhaustedMembership.finalMembershipBillingAttempt,
    providerBillingAgreementId: "agreement_other",
  },
}), null, "retry exhaustion must belong to the exact old billing agreement")
assert.deepEqual(planProviderPaymentRecoveryBoundary({
  ...exhaustedMembership,
  finalMembershipBillingAttempt: {
    ...exhaustedMembership.finalMembershipBillingAttempt,
    status: "SKIPPED",
    attemptNumber: 3,
  },
}), {
  recoveryKind: "STANDARD",
  oldAgreementAction: "SUPERSEDE_AT_BOUNDARY",
  newAgreementAction: "ACTIVATE_AT_BOUNDARY",
  effectiveAt: now,
  switchBoundary: null,
  preserveOldAgreement: false,
}, "an exhausted final retry window has the same safe recovery path")
assert.deepEqual(
  planProviderPaymentRecoveryBoundary({
    ...expiringPackAccountLoss,
    planStatus: "paused",
    planAutoRenew: true,
    oldAgreement: {
      ...expiringPackAccountLoss.oldAgreement,
      status: "PAUSED",
      metadata: {
        providerTransition: {
          transitionReason: "NEW_PAYMENT_DETAILS_REQUIRED_FOR_PROVIDER_SWITCH",
        },
      },
    },
    oldAccount: {
      ...expiringPackAccountLoss.oldAccount,
      status: "ACTIVE",
      acceptsNewPayments: true,
      disabledAt: null,
      metadata: null,
    },
  }),
  {
    recoveryKind: "STANDARD",
    oldAgreementAction: "SUPERSEDE_AT_BOUNDARY",
    newAgreementAction: "ACTIVATE_AT_BOUNDARY",
    effectiveAt: null,
    switchBoundary: "NEXT_ZERO_CREDIT_REFILL",
    preserveOldAgreement: false,
  },
  "a planned switch also preserves expiring credits while moving the next refill"
)
assert.equal(storedMandateSupersessionDecision({
  oldMandateId: "mandate_shared",
  replacementMandateId: "mandate_new",
  otherNonTerminalAgreementCount: 1,
}), "PRESERVED_SHARED")
assert.equal(storedMandateSupersessionDecision({
  oldMandateId: "mandate_unshared",
  replacementMandateId: "mandate_new",
  otherNonTerminalAgreementCount: 0,
}), "SUPERSEDE")
assert.equal(planProviderPaymentRecoveryBoundary({
  ...accountLossInput,
  oldAgreement: { ...accountLossInput.oldAgreement, metadata: null },
}), null, "an arbitrary BROKEN agreement is never recoverable")
assert.equal(planProviderPaymentRecoveryBoundary({
  ...accountLossInput,
  oldAgreement: {
    ...accountLossInput.oldAgreement,
    billingMode: "PROVIDER_MANAGED" as const,
  },
}), null, "provider-managed subscriptions are never migrated")
const recoveredAuthority = resolveSingleProviderBillingAuthority([
  {
    id: "agreement_lost",
    version: 1,
    billingMode: "CURRENT_SCHEDULED",
    status: "SUPERSEDED",
    externalSubscriptionId: null,
    cancelAtPeriodEnd: false,
  },
  {
    id: "agreement_replacement",
    version: 2,
    billingMode: "CURRENT_SCHEDULED",
    status: "ACTIVE",
    externalSubscriptionId: null,
    cancelAtPeriodEnd: false,
  },
])
assert.equal(recoveredAuthority.kind, "EXACT")
assert.equal(
  recoveredAuthority.kind === "EXACT"
    ? recoveredAuthority.authority.id
    : null,
  "agreement_replacement",
  "account-loss finalization leaves exactly one charging authority"
)

const offSessionRoute = {
  routeId: "route_charge",
  providerAccountId: "account_replacement",
  studioId: "studio_1",
  locationId: "location_1",
  currency: "eur",
  environment: "LIVE",
  purpose: "OFF_SESSION",
}
const setupRoute = {
  ...offSessionRoute,
  routeId: "route_setup",
  purpose: "SAVED_METHOD_SETUP",
}
assert.equal(providerPlanPaymentRecoveryRoutesMatch({
  studioId: "studio_1",
  locationId: "location_1",
  currency: "EUR",
  environment: "LIVE",
  offSessionRoute,
  setupRoute,
}), true)
assert.equal(providerPlanPaymentRecoveryRoutesMatch({
  studioId: "studio_1",
  locationId: "location_1",
  currency: "EUR",
  environment: "LIVE",
  offSessionRoute,
  setupRoute: { ...setupRoute, providerAccountId: "other_account" },
}), false, "setup and charging routes must resolve to one account")

assert.equal(succeededProviderPlanRecoveryOperationIsSettled({
  planKind: "MEMBERSHIP",
  planId: "plan_1",
  operationType: "CHARGE_SAVED_METHOD",
  paymentId: "payment_1",
  paymentStatus: "SUCCEEDED",
  membershipAttempt: {
    status: "SUCCEEDED",
    paymentId: "payment_1",
    clientBookingPlanId: "plan_1",
  },
  matchingPackGrantCount: 0,
  matchingPackLedgerCount: 0,
}), true)
assert.equal(succeededProviderPlanRecoveryOperationIsSettled({
  planKind: "PACK",
  planId: "plan_1",
  operationType: "CHARGE_SAVED_METHOD",
  paymentId: "payment_1",
  paymentStatus: "SUCCEEDED",
  membershipAttempt: null,
  matchingPackGrantCount: 1,
  matchingPackLedgerCount: 0,
}), false, "a paid pack without both grant and ledger remains unsettled")

assert.equal(planProviderPaymentRecoveryReplay({
  operationStatus: "SUCCEEDED",
  providerResourceId: "seti_1",
  exactActiveAgreementExists: true,
}), "COMPLETE")
assert.equal(planProviderPaymentRecoveryReplay({
  operationStatus: "SUCCEEDED",
  providerResourceId: "seti_1",
  exactActiveAgreementExists: false,
}), "RESUME_CANONICAL_FINALIZATION")
assert.equal(planProviderPaymentRecoveryReplay({
  operationStatus: "SUCCEEDED",
  providerResourceId: null,
  exactActiveAgreementExists: false,
}), "MANUAL_REVIEW")
assert.equal(planProviderPaymentRecoveryReplay({
  operationStatus: "REQUIRES_ACTION",
  providerResourceId: "seti_1",
  exactActiveAgreementExists: false,
}), "CONTINUE_SETUP")

const exactAttempt = {
  id: "attempt_2",
  attemptNumber: 2,
  status: "REQUIRES_ACTION",
  providerResourceId: "seti_1",
}
assert.equal(exactSetupAttemptForCompletion({
  operationStatus: "REQUIRES_ACTION",
  providerSetupId: "seti_1",
  attempts: [exactAttempt],
}), exactAttempt)
assert.throws(() => exactSetupAttemptForCompletion({
  operationStatus: "REQUIRES_ACTION",
  providerSetupId: "seti_1",
  attempts: [
    { ...exactAttempt, id: "attempt_3", attemptNumber: 3, providerResourceId: "seti_other" },
    exactAttempt,
  ],
}), ProviderPlanPaymentMethodRecoveryError)
assert.throws(() => exactSetupAttemptForCompletion({
  operationStatus: "SUCCEEDED",
  providerSetupId: "seti_1",
  attempts: [{ ...exactAttempt, status: "REQUIRES_ACTION" }],
}), /no matching successful attempt/)

const recoverySource = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-plan-payment-method-recovery.ts"),
  "utf8"
)
const resumedPresentationCheck = recoverySource.indexOf(
  "const resumedPresentation ="
)
const setupClaimStart = recoverySource.indexOf(
  "const setupClaim =",
  resumedPresentationCheck
)
const providerSetupCreate = recoverySource.indexOf(
  "execution.adapter.createPaymentMethodSetup",
  setupClaimStart
)
assert.ok(
  resumedPresentationCheck >= 0 &&
    setupClaimStart > resumedPresentationCheck &&
    providerSetupCreate > setupClaimStart,
  "a reload must return the persisted setup before claiming a new lease or calling the provider again"
)
const mandateSupersessionSource = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-mandate-supersession.ts"),
  "utf8"
)
const prepareStart = recoverySource.indexOf(
  "export async function prepareProviderPlanPaymentMethodRecovery"
)
const completedReplayLookup = recoverySource.indexOf(
  "loadCompletedProviderPlanPaymentRecovery",
  prepareStart
)
const newRecoveryEligibility = recoverySource.indexOf(
  "loadRecoveryPlan(input)",
  prepareStart
)
assert.ok(prepareStart >= 0)
assert.ok(completedReplayLookup > prepareStart)
assert.ok(newRecoveryEligibility > completedReplayLookup)
assert.match(
  recoverySource,
  /status: "active"[\s\S]*providerBillingAgreements: \{[\s\S]*where: \{ status: "ACTIVE" \}[\s\S]*length !== 1/
)
assert.match(
  recoverySource,
  /mandate\.setupPaymentOperationId !== operation\.id[\s\S]*operation\.type !== "SETUP_PAYMENT_METHOD"[\s\S]*operation\.status !== "SUCCEEDED"/
)
assert.match(
  recoverySource,
  /completedRecovery[\s\S]*completed: true[\s\S]*No new setup or charge was created/
)
const confirmStart = recoverySource.indexOf(
  "export async function confirmProviderPlanPaymentMethodRecovery"
)
const exactCompletedConfirm = recoverySource.indexOf(
  "loadCompletedProviderPlanPaymentRecovery",
  confirmStart
)
const mutableOldAgreementCheck = recoverySource.indexOf(
  "operation.providerBillingAgreement.status !== metadata.oldAgreementStatus",
  confirmStart
)
assert.ok(
  confirmStart >= 0 &&
    exactCompletedConfirm > confirmStart &&
    mutableOldAgreementCheck > exactCompletedConfirm,
  "an exact completed recovery replay must be recognized before comparing the intentionally superseded old agreement status"
)
assert.match(
  recoverySource.slice(confirmStart, mutableOldAgreementCheck),
  /completed\?\.operation\.id === operation\.id[\s\S]*completed\.operation\.providerResourceId === input\.providerSetupId/,
  "completed recovery replay remains pinned to the exact local operation and provider setup"
)
assert.match(recoverySource, /purpose: "OFF_SESSION"/)
assert.match(recoverySource, /purpose: "SAVED_METHOD_SETUP"/)
assert.match(recoverySource, /locationId: plan\.locationId[\s\S]*currency: plan\.currency/)
assert.match(
  recoverySource,
  /providerPlanPaymentRecoveryRoutesMatch[\s\S]*offSessionRoute\.providerAccountId ===[\s\S]*setupRoute\.providerAccountId/
)
assert.match(recoverySource, /planBillingAgreementSwitch/)
assert.match(recoverySource, /RESUME_CANONICAL_FINALIZATION[\s\S]*confirmProviderPlanPaymentMethodRecovery/)
assert.match(recoverySource, /noChargeCreated: true/)
assert.doesNotMatch(recoverySource, /\.chargeSavedPaymentMethod\s*\(/)
assert.match(
  recoverySource,
  /PLAN_PAYMENT_METHOD_SETUP_LEASE_MS[\s\S]*RECLAIM_EXPIRED[\s\S]*SETUP_LEASE_EXPIRED_RECLAIMED/
)
assert.match(
  recoverySource,
  /credentialVersionId: operation\.credentialVersionId[\s\S]*requestFingerprint: operation\.requestFingerprint[\s\S]*idempotencyKey: operation\.idempotencyKey/
)
assert.match(
  recoverySource,
  /idempotencyKey: setupClaim\.idempotencyKey[\s\S]*status: "IN_PROGRESS"[\s\S]*leaseOwner: setupClaim\.leaseOwner[\s\S]*status: "REQUIRES_ACTION"/,
  "a crash after provider setup is reclaimed with the fixed key and only its lease owner may persist"
)
assert.doesNotMatch(
  recoverySource,
  /autoRenew: true,\s*status: \{ in: \[\.\.\.RECOVERABLE_PLAN_STATUSES\] \}/,
  "a failed plan has autoRenew disabled until verified recovery completes"
)
assert.match(
  recoverySource,
  /status: "active",\s*autoRenew: true,\s*nextChargeAt: boundary/,
  "verified setup atomically restores renewal authority without charging"
)
assert.match(
  recoverySource,
  /paymentOperation\.updateMany[\s\S]*paymentOperationAttempt\.updateMany[\s\S]*updated\.count !== 1 \|\| attemptUpdated\.count !== 1/
)
assert.match(
  recoverySource,
  /replacementAgreementId = randomUUID\(\)[\s\S]*providerBillingAgreement\.update[\s\S]*status: "SUPERSEDED"[\s\S]*providerBillingAgreement\.create[\s\S]*id: replacementAgreementId[\s\S]*status: "ACTIVE"[\s\S]*effectiveFrom: boundary/,
  "the old authority is retired before the replacement meets the one-active-agreement constraint"
)
assert.match(
  recoverySource,
  /providerBillingAgreement\.update[\s\S]*status: "SUPERSEDED"[\s\S]*originalStatus: oldAgreement\.status[\s\S]*replacementAgreementId[\s\S]*auditLineagePreserved: true[\s\S]*chargingAuthorityTerminalized: true/,
  "account-loss recovery preserves source audit lineage while terminalizing its authority"
)
assert.match(
  recoverySource,
  /PaymentProviderAccount[\s\S]*ClientBookingPlan[\s\S]*ProviderBillingAgreement[\s\S]*PaymentOperation[\s\S]*FOR UPDATE/,
  "replacement activation locks both accounts, plan, agreement, and setup proof"
)
assert.match(
  recoverySource,
  /credentialVersions:[\s\S]*authScheme: true[\s\S]*status: true[\s\S]*validFrom: true[\s\S]*expiresAt: true[\s\S]*revokedAt: true/,
  "plan recovery must load the replacement credential scheme and liveness fields"
)
assert.match(
  recoverySource,
  /paymentProviderAccountHasUsableCredential\(account, input\.now\)[\s\S]*credential\.id === operation\.credentialVersionId/,
  "plan recovery must require both provider-supported scheme and the exact setup credential"
)
assert.match(
  recoverySource,
  /assertNoUnsettledOldAgreementPeriod[\s\S]*SCHEDULED[\s\S]*PROCESSING[\s\S]*succeededButUnsettled/,
  "in-flight, unknown, and paid-but-unsettled old periods block recovery"
)
assert.match(
  recoverySource,
  /planKind === "PACK"[\s\S]*PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY/
)
assert.match(
  recoverySource,
  /priorEntitlementPeriodEnd:[\s\S]*oldAgreement\.currentPeriodEnd\?\.toISOString/,
  "the refill boundary must not erase the original pack credit-expiry lineage"
)
assert.match(
  recoverySource,
  /supersedeStoredMandateOnlyWhenUnshared/,
  "plan recovery must not revoke authority shared by another location or agreement"
)
assert.match(
  mandateSupersessionSource,
  /StoredPaymentMandate[^`]*FOR UPDATE[\s\S]*ProviderBillingAgreement[^`]*FOR UPDATE/,
  "the mandate and all of its agreement references must be locked"
)
assert.match(
  mandateSupersessionSource,
  /id: \{ not: input\.oldAgreementId \}[\s\S]*status: \{ in: \[\.\.\.NON_TERMINAL_BILLING_AGREEMENT_STATUSES\] \}/,
  "shared mandate references are locked and counted before supersession"
)
assert.match(
  recoverySource,
  /switchBoundary: switchPlan\.switchBoundary[\s\S]*nextChargeAt: boundary/
)

const packServiceSource = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-pack-recurring-billing-service.ts"),
  "utf8"
)
assert.match(
  packServiceSource,
  /providerPackZeroCreditSwitchEvidence[\s\S]*effectiveFrom === null[\s\S]*currentPeriodEnd === null/
)
assert.match(
  packServiceSource,
  /unsettledOldOperations[\s\S]*creditScopeKey[\s\S]*pg_advisory_xact_lock[\s\S]*getClientCreditBalance/
)

const apiSource = readFileSync(
  join(process.cwd(), "src/app/api/booking/[subdomain]/provider-payment-method/route.ts"),
  "utf8"
)
assert.match(apiSource, /recurringConsent/)
assert.match(apiSource, /manualReviewRequired/)
assert.match(apiSource, /No charge was made/)

const accountSource = readFileSync(
  join(process.cwd(), "src/app/(booking)/[subdomain]/account/page.tsx"),
  "utf8"
)
assert.match(accountSource, /PROVIDER_RECURRING_CONSENT_TEXT/)
assert.match(accountSource, /does not copy the old card and it does not charge you today/)
assert.match(accountSource, /billingOwner", "provider-neutral"/)
assert.match(
  recoverySource,
  /customerName: \[plan\.client\.firstName, plan\.client\.lastName\][\s\S]*customerEmail: plan\.client\.email/,
  "provider setup must prefill the authenticated client's own name and email"
)
assert.match(accountSource, /Name on card[\s\S]*Billing country code[\s\S]*Billing postcode[\s\S]*Billing city[\s\S]*Billing street/)
assert.match(
  accountSource,
  /savePaymentMethodFor: "merchant"[\s\S]*name: normalizedName[\s\S]*email: normalizedEmail[\s\S]*billingAddress:/,
  "Revolut recurring setup must submit its production-required customer and billing data"
)
assert.match(
  accountSource,
  /intent: "STORE"[\s\S]*customerInitiated: true[\s\S]*billingContact:[\s\S]*givenName[\s\S]*email: squareCustomerEmail/,
  "Square recurring setup must provide buyer identity data to its SCA-aware tokenization flow"
)
const squareSetupSource = accountSource.match(
  /function SquarePaymentMethodSetup[\s\S]*?function RevolutPaymentMethodSetup/
)?.[0] || ""
assert.doesNotMatch(
  squareSetupSource,
  /currencyCode:/,
  "Square STORE tokenization must not send charge-only currency fields"
)
assert.match(
  squareSetupSource,
  /countryCode: billingAddress\.countryCode[\s\S]*postalCode: billingAddress\.postalCode[\s\S]*city: billingAddress\.city[\s\S]*addressLines: \[billingAddress\.street/,
  "Square recurring setup must send the customer-entered billing address used for stored-card verification"
)
assert.match(
  squareSetupSource,
  /disabled=\{!ready \|\| !billingAddressIsValid \|\| submitting\}/,
  "Square must not submit stored-card verification with an incomplete billing address"
)

const sql = readFileSync(
  join(process.cwd(), "prisma/sql/add_provider_agnostic_payments.sql"),
  "utf8"
)
assert.match(sql, /ADD COLUMN IF NOT EXISTS "setupPaymentOperationId" TEXT/)
assert.match(sql, /StoredPaymentMandate_authority_origin_check/)
assert.match(sql, /StoredPaymentMandate_setupPaymentOperationId_fkey/)
assert.match(sql, /StoredPaymentMandate_setupPaymentOperationId_key/)

async function verifyPaidRestartEvidence() {
  const start = new Date("2026-07-06T12:00:00.000Z")
  const plan = {
    id: "plan_paid", studioId: "studio_1", clientId: "client_1",
    kind: "MEMBERSHIP", cancelledAt: null, stripeSubscriptionId: null,
    currentIntervalStart: start, currentIntervalEnd: exhaustedBoundary,
    creditsPerInterval: 8,
    metadata: { initialPaymentId: "payment_paid", bookingSettlementPlanHash: "hash_paid" },
  } as unknown as Parameters<typeof loadExpiredPaidMembershipSetup>[1]
  const agreement = {
    id: "agreement_paid", version: 1, providerAccountId: "account_1",
    providerCustomerId: "customer_1", providerPaymentMethodId: null,
    storedPaymentMandateId: null, currentPeriodStart: start,
    metadata: { version: 1, source: "provider_initial_recurring_setup_pending",
      planKind: "MEMBERSHIP", noChargeAuthority: true,
      initialPaymentId: "payment_paid", settlementPlanHash: "hash_paid" },
  } as unknown as Parameters<typeof loadExpiredPaidMembershipSetup>[2]
  let paymentAvailable = true, attempts = 0, charges = 0
  const grants = [{ paymentId: "payment_paid", totalCredits: 8,
    startsAt: start, expiresAt: exhaustedBoundary, status: "USED" }]
  let paymentWhere: Record<string, unknown> = {}
  const repository = {
    payment: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      paymentWhere = where
      return paymentAvailable ? { id: "payment_paid" } : null
    } },
    clientCreditGrant: { findMany: async () => grants },
    membershipBillingAttempt: { count: async () => attempts },
    paymentOperation: { count: async () => charges },
  } as unknown as Parameters<typeof loadExpiredPaidMembershipSetup>[0]
  const verify = () => loadExpiredPaidMembershipSetup(repository, plan, agreement, now)
  assert.equal((await verify())?.agreementId, agreement.id)
  assert.equal(paymentWhere.providerAccountId, "account_1")
  assert.equal(paymentWhere.providerCustomerRefId, "customer_1")
  assert.equal(paymentWhere.bookingSettlementPlanHash, "hash_paid")
  assert.equal(paymentWhere.status, "SUCCEEDED")
  assert.deepEqual(paymentWhere.refunds, { none: {} })
  assert.deepEqual(paymentWhere.disputes, { none: {} })
  paymentAvailable = false
  assert.equal(await verify(), null, "missing/refunded/disputed original payment cannot authorize restart")
  paymentAvailable = true
  attempts = 1
  assert.equal(await verify(), null, "any existing period attempt requires reconciliation")
  attempts = 0; charges = 1
  assert.equal(await verify(), null, "any previous provider charge operation requires reconciliation")
  charges = 0; grants[0].status = "REFUNDED"
  assert.equal(await verify(), null, "refunded entitlement cannot authorize restart")
  grants[0].status = "USED"; grants[0].expiresAt = periodEnd
  assert.equal(await verify(), null, "a future paid entitlement must not be overlapped")
  grants[0].expiresAt = exhaustedBoundary
  assert.equal(await loadExpiredPaidMembershipSetup(repository,
    { ...plan, cancelledAt: now }, agreement, now), null, "cancellation survives recovery")

  const legacyPlan = { ...plan, source: "backup_stripe_one_time", metadata: {
    paymentReauthorization: { version: 1, state: "REQUIRED",
      reason: "SAVED_PAYMENT_AUTHORITY_UNAVAILABLE", batchId: "approved_batch",
      preparedAt: start.toISOString(), noChargeBeforeCustomerAuthorization: true,
      oldProviderChargingStoppedConfirmed: true,
      original: { stripeProcessor: "BACKUP", autoRenew: false, nextChargeAt: null,
        stripeSubscriptionId: null, stripeConnectedAccountId: "account_backup" } },
  } }
  const legacyAgreement = { ...agreement, metadata: { version: 1,
    source: "legacy_membership_reauthorization_pending", noChargeAuthority: true,
    reauthorizationBatchId: "approved_batch" } }
  assert.equal((await loadExpiredPaidMembershipSetup(repository, legacyPlan, legacyAgreement, now))?.agreementId,
    agreement.id, "a paid backup period with an explicit reauthorization handoff can restart")
  assert.equal(paymentWhere.stripeProcessor, "BACKUP")
  assert.equal(paymentWhere.stripeConnectedAccountId, "account_backup")
  legacyPlan.metadata.paymentReauthorization.oldProviderChargingStoppedConfirmed = false
  assert.equal(await loadExpiredPaidMembershipSetup(repository, legacyPlan, legacyAgreement, now), null,
    "backup recovery requires explicit proof the former billing authority stopped")
}

verifyPaidRestartEvidence().then(() => {
  console.log("provider plan payment-method recovery logic passed")
}).catch((error) => { console.error(error); process.exitCode = 1 })
