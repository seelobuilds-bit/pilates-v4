import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  buildProviderPackRenewalPlan,
  hashProviderPackRenewalPlan,
  parseProviderPackRenewalPlan,
  parseProviderPackRenewalRequestMetadata,
  providerPackRenewalOperationKey,
  providerPackRenewalRequestPayload,
} from "../../src/lib/payments/provider-pack-renewal-plan"
import {
  PROVIDER_PACK_PRE_OPERATION_LEASE_MS,
  providerPackPreOperationClaimDecision,
} from "../../src/lib/payments/provider-pack-recurring-billing-service"

const plan = buildProviderPackRenewalPlan({
  studioId: "studio_1",
  clientId: "client_1",
  planId: "pack_1",
  providerBillingAgreementId: "agreement_1",
  locationId: "location_1",
  cycleAnchor: "2026-08-04T10:00:00.000Z",
  amountMinor: 6000,
  currency: "EUR",
  credits: 5,
  expiresAfterDays: 90,
})
assert.equal(plan.currency, "eur")
assert.equal(hashProviderPackRenewalPlan(plan).length, 64)
assert.equal(
  providerPackRenewalOperationKey(plan),
  "pack-renewal:pack_1:2026-08-04T10:00:00.000Z"
)

const packClaimedAt = new Date("2026-08-04T10:00:00.000Z")
const packClaimExpiresAt = new Date(
  packClaimedAt.getTime() + PROVIDER_PACK_PRE_OPERATION_LEASE_MS
)
assert.equal(
  providerPackPreOperationClaimDecision({
    planStatus: "billing",
    metadataMatches: true,
    operationStatus: null,
    operationAttemptCount: null,
    leaseExpiresAt: packClaimExpiresAt,
    now: new Date(packClaimExpiresAt.getTime() - 1),
  }),
  "LEASED"
)
assert.equal(
  providerPackPreOperationClaimDecision({
    planStatus: "billing",
    metadataMatches: true,
    operationStatus: null,
    operationAttemptCount: null,
    leaseExpiresAt: packClaimExpiresAt,
    now: packClaimExpiresAt,
  }),
  "RECLAIM_BEFORE_RESERVATION",
  "a crash before generic reservation is bounded and reclaimable"
)
assert.equal(
  providerPackPreOperationClaimDecision({
    planStatus: "billing",
    metadataMatches: true,
    operationStatus: "RESERVED",
    operationAttemptCount: 0,
    leaseExpiresAt: packClaimExpiresAt,
    now: packClaimedAt,
  }),
  "RESUME_RESERVED",
  "an exact provider-less generic reservation resumes immediately"
)
assert.equal(
  providerPackPreOperationClaimDecision({
    planStatus: "billing",
    metadataMatches: true,
    operationStatus: "IN_PROGRESS",
    operationAttemptCount: 1,
    leaseExpiresAt: packClaimExpiresAt,
    now: packClaimExpiresAt,
  }),
  "REPLAY_ONLY",
  "a possible provider write is never issued again"
)
assert.deepEqual(
  parseProviderPackRenewalPlan(JSON.parse(JSON.stringify(plan))),
  plan
)
assert.throws(
  () => parseProviderPackRenewalPlan({ ...plan, unknown: true }),
  /fields are invalid/
)
assert.throws(
  () => parseProviderPackRenewalPlan({ ...plan, cycleAnchor: "yesterday" }),
  /cycleAnchor is invalid/
)

const request = providerPackRenewalRequestPayload(plan)
const requestMetadata = {
  version: 1,
  purpose: "CURRENT_SCHEDULED_RENEWAL",
  context: {
    version: 1,
    purpose: "PROVIDER_PACK_RENEWAL",
    plan,
    planHash: request.planHash,
  },
}
assert.deepEqual(
  parseProviderPackRenewalRequestMetadata(requestMetadata),
  { plan, planHash: request.planHash }
)
assert.equal(
  parseProviderPackRenewalRequestMetadata({
    ...requestMetadata,
    context: { ...requestMetadata.context, planHash: "f".repeat(64) },
  }),
  null
)

const service = readFileSync(
  "src/lib/payments/provider-pack-recurring-billing-service.ts",
  "utf8"
)
const recurringCharge = readFileSync(
  "src/lib/payments/provider-recurring-charge-service.ts",
  "utf8"
)
const operationService = readFileSync(
  "src/lib/payments/payment-operation-service.ts",
  "utf8"
)
const legacyPlans = readFileSync("src/lib/client-booking-plans.ts", "utf8")
const bookingSettlement = readFileSync(
  "src/lib/booking-payment-settlement.ts",
  "utf8"
)

assert.match(
  legacyPlans,
  /providerNeutralPack[\s\S]*triggerProviderNeutralPackAutoRenew[\s\S]*const stripeProcessor = normalizeStripeProcessor/,
  "provider-neutral plans must branch before any legacy Stripe runtime is selected"
)
assert.match(
  service,
  /providerPackRenewalOperationKey\(renewalPlan\)[\s\S]*existingOperation/,
  "one deterministic operation must represent one zero-credit refill cycle"
)
assert.match(
  recurringCharge,
  /isDefinitiveProviderPaymentFailure\(error\)[\s\S]*status: "TERMINAL_FAILED"[\s\S]*providerRequestId: error\.providerRequestId/,
  "an explicit no-charge provider rejection must close the generic renewal as failed instead of stranding it outcome-unknown"
)
assert.match(
  service,
  /PROVIDER_PACK_PRE_OPERATION_LEASE_MS[\s\S]*claimExpiresAt[\s\S]*RECLAIM_BEFORE_RESERVATION/,
  "a plan left billing before operation reservation must have bounded recovery"
)
assert.match(
  service,
  /existingOperation\.providerAccountId !== agreement\.providerAccount\.id[\s\S]*existingOperation\.providerBillingAgreementId !== agreement\.id/,
  "pack crash recovery must retain the exact account and agreement"
)
assert.match(
  recurringCharge,
  /reserveProviderPaymentOperation\(\{[\s\S]*providerBillingAgreementId: exact\.agreement\.id/,
  "the recurring operation and its agreement must be linked atomically at reservation"
)
assert.match(
  service,
  /claimed\.resumeReserved[\s\S]*chargeCurrentScheduledProviderAgreement/,
  "an exact RESERVED replay must re-enter the generic idempotent charge path"
)
assert.match(
  service,
  /"TERMINAL_FAILED", "CANCELED", "REQUIRES_ACTION"[\s\S]*settleFailedProviderNeutralPackRenewalOperation\([\s\S]*providerPackResultLifecycle\(claimed\.operationStatus\)/,
  "terminal and action-required operation replays must complete local pack failure lifecycle without another charge"
)
const packReplayBranch =
  service.match(/if \(claimed\.kind === "REPLAY"\)[\s\S]*?const requestPayload/)?.[0] || ""
const unknownReplayGuard = packReplayBranch.indexOf(
  'claimed.operationStatus === "IN_PROGRESS"'
)
const safeReservedResume = packReplayBranch.indexOf("claimed.resumeReserved")
assert.ok(
  unknownReplayGuard >= 0 && safeReservedResume > unknownReplayGuard,
  "IN_PROGRESS must return before the safe RESERVED resume branch"
)
const triggerStart = service.indexOf(
  "export async function triggerProviderNeutralPackAutoRenew"
)
const triggerEnd = service.indexOf(
  "export async function processStaleProviderNeutralPackRefillRecovery",
  triggerStart
)
const trigger = service.slice(triggerStart, triggerEnd)
const providerChargeStart = trigger.indexOf(
  "charged = await chargeCurrentScheduledProviderAgreement"
)
const providerChargeCatch = trigger.indexOf("} catch (error) {", providerChargeStart)
const succeededSettlement = trigger.indexOf(
  'if (charged.status === "SUCCEEDED")',
  providerChargeCatch
)
assert.ok(
  providerChargeStart >= 0 &&
    providerChargeCatch > providerChargeStart &&
    succeededSettlement > providerChargeCatch,
  "confirmed success settlement must sit outside the provider-call failure catch"
)
const succeededSettlementBranch = trigger.slice(
  succeededSettlement,
  trigger.indexOf("const lifecycle", succeededSettlement)
)
const concurrentChargeReplayGuard = trigger.indexOf(
  'if (charged.status === "IN_PROGRESS")',
  providerChargeCatch
)
const chargeFailureLifecycle = trigger.indexOf(
  "const lifecycle",
  providerChargeCatch
)
assert.ok(
  concurrentChargeReplayGuard > providerChargeCatch &&
    chargeFailureLifecycle > concurrentChargeReplayGuard,
  "a concurrent live charge replay must return without pausing its agreement"
)
assert.match(
  succeededSettlementBranch,
  /settleSucceededProviderNeutralPackRenewalOperation[\s\S]*catch \{[\s\S]*markProviderSettlementRetryRequired[\s\S]*reason: "settlement_pending"/,
  "a local credit-settlement error must retain a durable local-only retry"
)
assert.doesNotMatch(
  succeededSettlementBranch,
  /stopProviderNeutralPackRefill|TERMINAL_FAILED|chargeCurrentScheduledProviderAgreement/,
  "a confirmed successful charge must never flow into payment-failure handling or another provider call"
)
assert.match(
  service,
  /existingOperation[\s\S]*attemptCount[\s\S]*retry_cap_reached/,
  "automatic pack dunning must have a hard provider-call cap"
)
assert.match(
  service,
  /getClientCreditBalance\(tx,[\s\S]*locationId: plan\.locationId[\s\S]*credits_remaining/,
  "the refill decision must use the exact location-scoped credit balance"
)
assert.match(
  service,
  /providerPackZeroCreditSwitchEvidence[\s\S]*agreementBoundaryIsEffective/,
  "a no-expiry replacement pack must carry the exact zero-credit switch marker"
)
assert.match(
  service,
  /zeroCreditBoundaryIsDormant[\s\S]*ProviderBillingAgreement" WHERE id[\s\S]*effectiveFrom: activatedAt[\s\S]*providerPackZeroCreditSwitchActivation/,
  "the replacement authority must become effective atomically at its first locked zero-credit boundary"
)
assert.match(
  service,
  /refillMetadataBaseMatches[\s\S]*existingOperation[\s\S]*refillRecord\?\.paymentOperationId === undefined[\s\S]*refillRecord\.paymentOperationId === existingOperation\.id/,
  "an in-flight pack replay must accept either the pre-link gap or the exact recorded operation, never a different operation"
)
assert.match(
  service,
  /SELECT id FROM "ClientBookingPlan" WHERE id = \$\{planId\} FOR UPDATE`[\s\S]*const now = requestedNow \|\| new Date\(\)/,
  "default pack-renewal time must be observed after the plan lock"
)
assert.match(
  service,
  /claimProviderNeutralPackRefill\(\s*planId,\s*options\.now\s*\)/,
  "concurrent pack callers must not capture a stale default time before the plan lock"
)
assert.match(
  service,
  /providerBillingAgreements: \{[\s\S]*effectiveFrom: true[\s\S]*effectiveFrom !== null[\s\S]*effectiveFrom! <= new Date\(\)/,
  "the final pack pre-write guard must re-read an already-effective replacement agreement"
)
assert.match(
  service,
  /zeroCreditSwitch[\s\S]*unsettledOldOperations[\s\S]*OUTCOME_UNKNOWN/,
  "old-account operations must be settled before a replacement pack can refill"
)
assert.match(
  service,
  /creditScopeKey[\s\S]*pg_advisory_xact_lock[\s\S]*getClientCreditBalance[\s\S]*balance > 0/,
  "the event boundary must remain the locked exact zero-credit transition"
)
assert.match(
  service,
  /verifyProviderPackZeroCreditOperationClaim[\s\S]*providerPackCreditScopeKey[\s\S]*pg_advisory_xact_lock[\s\S]*ClientBookingPlan[\s\S]*getClientCreditBalance/,
  "the provider boundary must reacquire the same credit scope and read the fresh exact balance"
)
assert.match(
  service,
  /if \(balance > 0\)[\s\S]*status: "active"[\s\S]*PROVIDER_PACK_ZERO_CREDIT_BOUNDARY_METADATA_KEY\]: now\.toISOString\(\)[\s\S]*SKIPPED_CREDITS_REPLENISHED[\s\S]*PACK_CREDITS_REPLENISHED_BEFORE_PROVIDER_WRITE/,
  "credits added after the initial claim must close that operation boundary without contacting a provider or recording a paid renewal"
)
const replenishedCreditGuard = service.match(
  /if \(balance > 0\) \{[\s\S]*?errorCode: PACK_CREDITS_REPLENISHED_BEFORE_PROVIDER_WRITE/
)
assert.ok(replenishedCreditGuard, "the replenished-credit guard must be present")
assert.doesNotMatch(
  replenishedCreditGuard[0],
  /lastRenewedAt:/,
  "a skipped refill must not claim that a renewal payment succeeded"
)
assert.match(
  service,
  /providerPackCycleAnchor\(plan\)[\s\S]*cycleAnchor,[\s\S]*providerPackCycleAnchor\(plan\) === renewalPlan\.cycleAnchor/,
  "a later zero-credit transition must use the truthful metadata event boundary"
)
assert.match(
  service,
  /if \(balance !== 0\)[\s\S]*credit balance could not be verified as zero/,
  "only an exact zero balance may cross the provider-write boundary"
)
assert.match(
  service,
  /beforeOperationClaim: \(tx, operation\)[\s\S]*verifyProviderPackZeroCreditOperationClaim/,
  "the zero-credit guard must run in the recurring operation claim transaction"
)
assert.match(
  service,
  /charged\.status === "CANCELED"[\s\S]*PACK_CREDITS_REPLENISHED_BEFORE_PROVIDER_WRITE[\s\S]*reason: "credits_remaining"/,
  "a replenished balance must return a safe skip instead of flowing into failure handling"
)
const guardCall = operationService.indexOf("await input.beforeClaim(tx, operation)")
const inProgressWrite = operationService.indexOf(
  'status: "IN_PROGRESS"',
  guardCall
)
assert.ok(
  guardCall >= 0 && inProgressWrite > guardCall,
  "the exact balance guard and IN_PROGRESS transition must share one transaction, in that order"
)
assert.match(
  operationService,
  /if \(!claimGuard\.claim\)[\s\S]*status: "CANCELED"[\s\S]*status: \{ in: \["PENDING", "PROCESSING"\] \}[\s\S]*status: "FAILED"/,
  "a rejected boundary must atomically close both the operation and its provider-less Payment"
)
assert.match(
  recurringCharge,
  /claimProviderPaymentOperation\(\{[\s\S]*beforeClaim: async[\s\S]*lockAndValidateProviderChargeAuthority[\s\S]*input\.beforeOperationClaim\(tx, operation\)/,
  "recurring charges must compose generic authority and caller-specific guards inside the durable operation claim"
)
assert.match(
  service,
  /chargeCurrentScheduledProviderAgreement/,
  "pack refills must use the provider-neutral recurring charge ledger"
)
assert.match(
  service,
  /operation\.requestFingerprint === expectedFingerprint/,
  "settlement must verify the immutable recurring request fingerprint"
)
assert.match(
  service,
  /settleSucceededProviderNeutralPackRenewalOperation[\s\S]*FROM "PaymentProviderAccount"[\s\S]*FROM "Payment"[\s\S]*FOR UPDATE/,
  "successful pack settlement must serialize with an account switch before entitlement locks"
)
assert.match(
  service,
  /const expectedFingerprint[\s\S]*storedPaymentMandateId:[\s\S]*usage: "RECURRING"/,
  "pack settlement must reconstruct the exact saved-authority usage included in the charge fingerprint"
)
assert.match(
  service,
  /payment\.refunds\.length > 0[\s\S]*REFUND_CONFLICT/,
  "refunds and unresolved refund requests must block credit issuance"
)
assert.match(
  service,
  /providerPackCycleAnchor[\s\S]*conflictingCycleGrant/,
  "a cycle cannot receive credits from two payments"
)
assert.match(
  service,
  /canContinue[\s\S]*plan\.autoRenew[\s\S]*agreement\.status === "ACTIVE"/,
  "settlement may not revive cancellation, account-loss, or switch state"
)
assert.match(
  service,
  /recordProviderPackLocalSettlementDisposition[\s\S]*providerPackLocalSettlement:[\s\S]*state: input\.state/,
  "pack settlement must record a durable operation-level local disposition"
)
const successfulPackSettlement = service.slice(
  service.indexOf("export async function settleSucceededProviderNeutralPackRenewalOperation"),
  service.indexOf("export async function triggerProviderNeutralPackAutoRenew")
)
assert.match(
  successfulPackSettlement,
  /if \(existingGrant \|\| existingLedger\)[\s\S]*state: "SETTLED"[\s\S]*kind: "ALREADY_SETTLED"/,
  "a crash after an earlier exact credit write must close the local settlement scan"
)
assert.match(
  successfulPackSettlement,
  /providerBillingAgreement\.update[\s\S]*recordProviderPackLocalSettlementDisposition[\s\S]*state: "SETTLED"[\s\S]*kind: "SETTLED"/,
  "new credits and the completed local settlement marker must share one transaction"
)
assert.match(
  bookingSettlement,
  /renewal\.kind === "PACK"[\s\S]*expiresAfterDays: renewal\.expiresAfterDays/,
  "provider-neutral booking packs must preserve their credit expiry"
)

const staleRecoveryStart = service.indexOf(
  "export async function processStaleProviderNeutralPackRefillRecovery"
)
assert.ok(
  staleRecoveryStart >= 0,
  "stale pre-operation pack claims need an automatic scheduled recovery worker"
)
const staleRecovery = service.slice(staleRecoveryStart)
const localSuccessScanEnd = staleRecovery.indexOf(
  "const configuredSafety = internalRebillingSafetyConfig()"
)
const localSuccessScan = staleRecovery.slice(
  staleRecovery.indexOf("const localSettlementCandidates"),
  localSuccessScanEnd
)
assert.match(
  localSuccessScan,
  /db\.paymentOperation\.findMany[\s\S]*status: "SUCCEEDED"[\s\S]*equals: "PROVIDER_PACK_RENEWAL"[\s\S]*responseMetadata: \{ equals: Prisma\.AnyNull \}[\s\S]*providerPackLocalSettlement[\s\S]*Prisma\.AnyNull/,
  "the worker must discover paid pack operations that crashed before local settlement"
)
assert.match(
  localSuccessScan,
  /settleSucceededProviderNeutralPackRenewalOperation\([\s\S]*markProviderSettlementRetryRequired/,
  "the paid-operation scan must retry only idempotent local settlement"
)
assert.doesNotMatch(
  localSuccessScan,
  /studioScope|maxProviderCallsPerRun|triggerProviderNeutralPackAutoRenew|chargeCurrentScheduledProviderAgreement/,
  "paid pack settlement must remain independent of studio allowlists and provider-call budgets"
)
assert.match(
  staleRecovery,
  /status: "billing"[\s\S]*lastBillingAttemptAt: \{ lte: staleBefore \}[\s\S]*path: \["providerPackRefill", "state"\][\s\S]*equals: "RESERVED"/,
  "the worker must discover expired exact RESERVED pack claims"
)
assert.match(
  staleRecovery,
  /boundedRecurringBillingProviderCallBudget[\s\S]*triggerProviderNeutralPackAutoRenew\(candidate\.id[\s\S]*onProviderCallStarted[\s\S]*providerCallsStarted \+= 1/,
  "scheduled pack recovery must re-enter the idempotent trigger under a hard call budget"
)
assert.match(
  staleRecovery,
  /providerCallsStarted >= maxProviderCallsPerRun[\s\S]*providerCallsStarted > maxProviderCallsPerRun/,
  "pack recovery must stop before consuming more than its assigned budget"
)
assert.match(
  service,
  /settleFailedProviderNeutralPackRenewalOperation[\s\S]*parseProviderPackRenewalRequestMetadata[\s\S]*stopProviderNeutralPackRefill/,
  "webhook and reconciliation replay must use the exact persisted pack renewal plan"
)
assert.match(
  service,
  /operation\.requestFingerprint === expectedFingerprint[\s\S]*operation\.payment\.status === expectedPaymentStatus[\s\S]*Pack refill operation identity changed before failure settlement/,
  "local failure settlement must revalidate operation fingerprint and payment state under lock"
)

console.log("provider-neutral pack renewal logic passed")
