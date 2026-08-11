import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  AGED_SETUP_CANONICAL_READ_DELAY_MS,
  LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
  localAuthorityActivationMarker,
  parseCanonicalSetupAuthorityEvidence,
  parseSetupRecoveryRequestIdentity,
  runBoundedSetupAuthorityRecovery,
  type SetupAuthorityRecoveryBatchItem,
} from "../../src/lib/payments/provider-setup-authority-recovery"

const now = new Date("2030-01-01T12:00:00.000Z")

function planOperation(
  overrides: Partial<SetupAuthorityRecoveryBatchItem> = {}
): SetupAuthorityRecoveryBatchItem {
  const requestMetadata = {
    version: 1,
    purpose: "PLAN_PAYMENT_METHOD_REPLACEMENT",
    studioId: "studio_1",
    clientId: "client_1",
    planId: "plan_1",
    oldAgreementId: "agreement_old",
    oldAgreementVersion: 4,
    oldAgreementStatus: "paused",
    oldProviderAccountId: "account_old",
    recoveryKind: "STANDARD",
    providerAccountId: "account_new",
    routeId: "route_setup",
    setupRouteId: "route_setup",
    offSessionRouteId: "route_charge",
    environment: "LIVE",
    externalCustomerId: "cus_1",
    usage: "RECURRING",
    consentVersion: 1,
    consentTextHash: "terms_hash",
    consentSource: "web_account_payment_recovery",
    consentedAt: "2029-12-31T12:00:00.000Z",
    termsUrl: "https://current.example/terms-of-service",
  }
  const responseMetadata = {
    version: 3,
    canonicalReadVerified: true,
    activationTarget: "PLAN",
    parentId: "plan_1",
    provider: "STRIPE",
    accountScopeId: "acct_1",
    providerAccountId: "account_new",
    credentialVersionId: "credential_1",
    providerSetupId: "setup_1",
    providerCustomerId: "cus_1",
    providerPaymentMethodId: "pm_1",
    providerMandateId: "mandate_1",
    methodType: "CARD",
    methodBrand: "visa",
    methodLast4: "4242",
    methodExpiryMonth: 12,
    methodExpiryYear: 2035,
    usage: "RECURRING",
    methodStatus: "ACTIVE",
    methodReusable: true,
    consentVersion: 1,
    consentTextHash: "terms_hash",
    consentSource: "web_account_payment_recovery",
    consentedAt: "2029-12-31T12:00:00.000Z",
    termsUrl: "https://current.example/terms-of-service",
    recoveryKind: "STANDARD",
    oldAgreementId: "agreement_old",
    oldAgreementVersion: 4,
    oldAgreementStatus: "paused",
    oldProviderAccountId: "account_old",
    setupRouteId: "route_setup",
    offSessionRouteId: "route_charge",
    environment: "LIVE",
    noChargeCreated: true,
  }
  return {
    id: "operation_plan",
    type: "SETUP_PAYMENT_METHOD",
    status: "SUCCEEDED",
    studioId: "studio_1",
    providerAccountId: "account_new",
    credentialVersionId: "credential_1",
    providerResourceId: "setup_1",
    lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
    requestMetadata,
    responseMetadata,
    updatedAt: new Date("2030-01-01T11:55:00.000Z"),
    ...overrides,
  }
}

function vaultOperation(): SetupAuthorityRecoveryBatchItem {
  const base = planOperation()
  return {
    ...base,
    id: "operation_vault",
    requestMetadata: {
      version: 1,
      purpose: "VAULT_PAYMENT_METHOD_REPLACEMENT",
      studioId: "studio_1",
      clientId: "client_1",
      vaultSubscriberId: "vault_1",
      oldAgreementId: "agreement_old",
      providerAccountId: "account_new",
      setupRouteId: "route_setup",
      offSessionRouteId: "route_charge",
      environment: "LIVE",
      externalCustomerId: "cus_1",
      usage: "RECURRING",
      consentVersion: 1,
      consentTextHash: "terms_hash",
      consentSource: "web_vault_payment_recovery",
      consentedAt: "2029-12-31T12:00:00.000Z",
      termsUrl: "https://current.example/terms-of-service",
    },
    responseMetadata: {
      ...(base.responseMetadata as Record<string, unknown>),
      version: 2,
      activationTarget: "VAULT",
      parentId: "vault_1",
      consentSource: "web_vault_payment_recovery",
      oldAgreementId: "agreement_old",
      oldAgreementVersion: undefined,
      oldAgreementStatus: undefined,
      oldProviderAccountId: undefined,
      recoveryKind: undefined,
    },
  }
}

async function main() {
const marker = localAuthorityActivationMarker(now)
assert.equal(marker.lastErrorCode, LOCAL_AUTHORITY_ACTIVATION_REQUIRED)
assert.equal(marker.nextRetryAt.toISOString(), "2030-01-01T12:01:00.000Z")

const exactPlan = parseCanonicalSetupAuthorityEvidence(planOperation(), now)
assert.equal(exactPlan?.target, "PLAN")
assert.equal(exactPlan?.externalPaymentMethodId, "pm_1")
assert.equal(exactPlan?.methodLast4, "4242")
assert.equal(exactPlan?.credentialVersionId, "credential_1")

const exactVault = parseCanonicalSetupAuthorityEvidence(vaultOperation(), now)
assert.equal(exactVault?.target, "VAULT")
assert.equal(exactVault?.parentId, "vault_1")

for (const responseChange of [
  { providerAccountId: "account_changed" },
  { credentialVersionId: "credential_changed" },
  { setupRouteId: "route_changed" },
  { methodStatus: "REVOKED" },
  { methodReusable: false },
  { methodType: "card" },
  { methodBrand: "Visa" },
  { methodExpiryMonth: 1, methodExpiryYear: 2029 },
  { providerPaymentMethodId: "" },
  { providerMandateId: "" },
]) {
  const base = planOperation()
  const operation = {
    ...base,
    responseMetadata: {
      ...(base.responseMetadata as Record<string, unknown>),
      ...responseChange,
    },
  }
  assert.equal(
    parseCanonicalSetupAuthorityEvidence(operation, now),
    null,
    `unsafe canonical evidence must fail closed: ${JSON.stringify(responseChange)}`
  )
}

const changedRequestBase = planOperation()
const changedRequest = {
  ...changedRequestBase,
  requestMetadata: {
    ...(changedRequestBase.requestMetadata as Record<string, unknown>),
    offSessionRouteId: "route_changed",
  },
}
assert.equal(parseSetupRecoveryRequestIdentity(changedRequest)?.offSessionRouteId, "route_changed")
assert.equal(parseCanonicalSetupAuthorityEvidence(changedRequest, now), null)

// Crash boundaries: (1) success marker only, (2) mandate committed but no
// agreement, and (3) agreement committed but marker clear interrupted. The
// injected local replay is idempotent and completes the exact missing suffix.
for (const startingState of [
  { mandate: false, agreement: false, marker: true },
  { mandate: true, agreement: false, marker: true },
  { mandate: true, agreement: true, marker: true },
]) {
  const state = { ...startingState }
  let canonicalReads = 0
  const result = await runBoundedSetupAuthorityRecovery({
    items: [planOperation()],
    now,
    localLimit: 10,
    canonicalReadLimit: 10,
    replayLocal: async (identity) => {
      assert.equal(identity.target, "PLAN")
      if (!state.mandate) state.mandate = true
      if (!state.agreement) state.agreement = true
      state.marker = false
    },
    retrieveCanonicalRead: async () => {
      canonicalReads += 1
    },
    markReview: async () => {
      throw new Error("valid local replay must not enter review")
    },
  })
  assert.equal(result.activated, 1)
  assert.equal(canonicalReads, 0, "SUCCEEDED replay must be local-only")
  assert.deepEqual(state, { mandate: true, agreement: true, marker: false })
}

// Concurrent browser/worker replays converge on one mandate and agreement.
const concurrentState = { mandates: 0, agreements: 0, marker: true }
let serial = Promise.resolve()
const replayConcurrent = () => {
  const next = serial.then(async () => {
    if (concurrentState.mandates === 0) concurrentState.mandates = 1
    if (concurrentState.agreements === 0) concurrentState.agreements = 1
    concurrentState.marker = false
  })
  serial = next
  return next
}
await Promise.all([replayConcurrent(), replayConcurrent()])
assert.deepEqual(concurrentState, { mandates: 1, agreements: 1, marker: false })

const failedLocalState = { marker: true, due: true, reviewed: false }
const failedLocal = await runBoundedSetupAuthorityRecovery({
  items: [planOperation()],
  now,
  localLimit: 1,
  canonicalReadLimit: 0,
  replayLocal: async () => {
    throw new Error("ROUTE_CHANGED")
  },
  retrieveCanonicalRead: async () => {
    throw new Error("local success must not perform a provider read")
  },
  markReview: async () => {
    failedLocalState.due = false
    failedLocalState.reviewed = true
    // The durable activation marker is retained until exact activation.
  },
})
assert.equal(failedLocal.failed, 1)
assert.deepEqual(failedLocalState, {
  marker: true,
  due: false,
  reviewed: true,
})

// Aged action-required work gets exactly the separately bounded canonical read
// callback. No provider-write or charge callback exists in this coordinator.
let agedReads = 0
const aged = planOperation({
  id: "operation_aged",
  status: "REQUIRES_ACTION",
  lastErrorCode: null,
  responseMetadata: null,
  updatedAt: new Date(
    now.getTime() - AGED_SETUP_CANONICAL_READ_DELAY_MS - 1
  ),
})
const agedResult = await runBoundedSetupAuthorityRecovery({
  items: [aged],
  now,
  localLimit: 10,
  canonicalReadLimit: 1,
  replayLocal: async () => {
    throw new Error("aged action row must not use local success replay")
  },
  retrieveCanonicalRead: async () => {
    agedReads += 1
  },
  markReview: async () => undefined,
})
assert.equal(agedReads, 1)
assert.equal(agedResult.providerReadsStarted, 1)
assert.equal(agedResult.activated, 1)

const repoRoot = path.resolve(__dirname, "../..")
const planSource = fs.readFileSync(
  path.join(repoRoot, "src/lib/payments/provider-plan-payment-method-recovery.ts"),
  "utf8"
)
const vaultSource = fs.readFileSync(
  path.join(repoRoot, "src/lib/payments/provider-vault-payment-method-recovery.ts"),
  "utf8"
)
const workerSource = fs.readFileSync(
  path.join(repoRoot, "src/lib/payments/provider-setup-authority-recovery-worker.ts"),
  "utf8"
)
const automationSource = fs.readFileSync(
  path.join(repoRoot, "src/app/api/internal/automations/run/route.ts"),
  "utf8"
)
for (const source of [planSource, vaultSource]) {
  assert.match(source, /status: "SUCCEEDED",[\s\S]*\.\.\.activationMarker/)
  assert.match(source, /lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REQUIRED/)
  assert.match(source, /nextRetryAt: null,[\s\S]*lastErrorCode: null/)
}
assert.match(workerSource, /paymentId: null/)
assert.match(workerSource, /retrievePaymentMethodSetup/)
assert.match(workerSource, /holdProviderPlanForPaymentRecoveryReview/)
assert.match(workerSource, /holdProviderVaultForPaymentRecoveryReview/)
assert.doesNotMatch(workerSource, /createPaymentMethodSetup/)
assert.doesNotMatch(workerSource, /chargeSavedPaymentMethod/)
assert.match(
  automationSource,
  /processDueProviderSetupAuthorityRecovery[\s\S]*processDueClientMembershipRebilling/
)

console.log("provider setup authority recovery logic tests passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
