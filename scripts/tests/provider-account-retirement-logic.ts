import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assessProviderAccountRetirement,
  parseProviderAccountRetirementRequest,
  providerAccountRetirementBlocksExecution,
  providerAccountRetirementConfirmation,
  providerAccountRetirementExternalRequirements,
  storedProviderAccountRetirement,
  type ProviderAccountRetirementDependencySnapshot,
} from "../../src/lib/payments/provider-account-retirement"
import {
  PAYMENT_PROVIDERS,
  type PaymentProviderName,
} from "../../src/lib/payments/provider-types"

const zeroSnapshot: ProviderAccountRetirementDependencySnapshot = {
  activeRoutes: 0,
  unsettledPayments: 0,
  openOperations: 0,
  activeBillingAgreements: 0,
  unresolvedBillingAttempts: 0,
  pendingRefunds: 0,
  unresolvedDisputes: 0,
  unresolvedDisputeEvents: 0,
  unresolvedWebhookEvents: 0,
  activeSavedMethods: 0,
  activeMandates: 0,
  activeWebhookEndpoints: 0,
}

const ready = assessProviderAccountRetirement({
  ...zeroSnapshot,
  activeWebhookEndpoints: 2,
})
assert.equal(ready.readyForLocalFinalization, true)
assert.equal(ready.localWebhookEndpointsToDisable, 2)
assert.deepEqual(ready.blockingReasons, [])
assert.equal(ready.deletesFinancialHistory, false)
assert.equal(ready.deletesSavedMethodLineage, false)

for (const key of Object.keys(zeroSnapshot) as Array<keyof typeof zeroSnapshot>) {
  if (key === "activeWebhookEndpoints") continue
  const assessment = assessProviderAccountRetirement({
    ...zeroSnapshot,
    [key]: 1,
  })
  assert.equal(assessment.readyForLocalFinalization, false, `${key} must block`)
  assert.deepEqual(assessment.blockingReasons, [key])
}
assert.throws(() =>
  assessProviderAccountRetirement({ ...zeroSnapshot, openOperations: -1 })
)
assert.throws(() =>
  assessProviderAccountRetirement({ ...zeroSnapshot, pendingRefunds: 0.5 })
)

const accountId = "provider-account-1"
const confirmation = providerAccountRetirementConfirmation(accountId)
assert.equal(confirmation, "FINALIZE RETIREMENT provider-account-1")
const request = parseProviderAccountRetirementRequest(
  {
    confirmation,
    evidenceReference: "provider-audit-4821",
    acknowledgements: {
      webhookDisabledAtProvider: true,
      credentialRevokedAtProvider: true,
      externalLiabilitiesResolved: true,
    },
  },
  accountId
)
assert.equal(request.evidenceReference, "provider-audit-4821")
for (const invalid of [
  { ...request, confirmation: "FINALIZE RETIREMENT another-account" },
  {
    ...request,
    acknowledgements: {
      ...request.acknowledgements,
      credentialRevokedAtProvider: false,
    },
  },
  { ...request, evidenceReference: "" },
  { ...request, extra: true },
]) {
  assert.throws(() => parseProviderAccountRetirementRequest(invalid, accountId))
}

for (const provider of PAYMENT_PROVIDERS) {
  const requirements = providerAccountRetirementExternalRequirements({
    provider: provider as PaymentProviderName,
    connectionType: "API_CREDENTIALS",
  })
  assert.equal(requirements.providerVerified, false)
  assert.equal(
    requirements.verificationMode,
    "OWNER_ATTESTED_NOT_PROVIDER_VERIFIED"
  )
  assert.equal(requirements.requirements.length, 4)
  assert.match(requirements.requirements.join(" "), /webhook/i)
  assert.match(requirements.requirements.join(" "), /credential/i)
  assert.match(requirements.requirements.join(" "), /dispute/i)
}
assert.match(
  providerAccountRetirementExternalRequirements({
    provider: "SQUARE",
    connectionType: "OAUTH",
  }).requirements.join(" "),
  /OAuth grant/
)

const inProgressMetadata = {
  providerRetirement: {
    phase: "CREDENTIALS_REVOKING",
    attemptId: "attempt-1",
    completedAt: null,
  },
}
assert.deepEqual(storedProviderAccountRetirement(inProgressMetadata), {
  phase: "CREDENTIALS_REVOKING",
  attemptId: "attempt-1",
  completedAt: null,
})
assert.equal(providerAccountRetirementBlocksExecution(inProgressMetadata), true)
assert.equal(
  providerAccountRetirementBlocksExecution({ providerRetirement: { phase: "UNKNOWN" } }),
  true,
  "a malformed retirement marker must fail closed for every provider call"
)
assert.equal(
  providerAccountRetirementBlocksExecution({ providerTransition: { mode: "PLANNED_SWITCH" } }),
  false
)
assert.equal(
  storedProviderAccountRetirement({
    providerRetirement: { phase: "COMPLETE", attemptId: "attempt-1" },
  }),
  null,
  "COMPLETE without a completion timestamp is not a valid completed retirement"
)

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")
const service = read("src/lib/payments/provider-account-retirement-service.ts")
const route = read(
  "src/app/api/studio/payment-providers/accounts/[accountId]/revoke/route.ts"
)
const resolver = read("src/lib/payments/provider-execution-resolver.ts")
const webhookStore = read("src/lib/payments/provider-webhook-store.ts")
const oldService = read("src/lib/payments/provider-account-service.ts")
const oldRepository = read("src/lib/payments/provider-account-repository.ts")

assert.equal(
  service.match(/FOR UPDATE/g)?.length,
  2,
  "retirement must lock the provider account before both dependency checks"
)
const preparation = service.indexOf("const prepared = await this.database.$transaction")
const firstSnapshot = service.indexOf("const snapshot = await retirementSnapshot", preparation)
const disableWebhook = service.indexOf("providerWebhookEndpoint.updateMany", firstSnapshot)
const vaultRevocation = service.indexOf("await this.vault.revoke", disableWebhook)
const finalSnapshot = service.indexOf("const finalSnapshot = await retirementSnapshot", vaultRevocation)
const localCredentialStatus = service.indexOf(
  "paymentProviderCredentialVersion.updateMany",
  finalSnapshot
)
const revokedStatus = service.indexOf('status: "REVOKED"', localCredentialStatus)
assert.ok(
  preparation >= 0 &&
    firstSnapshot > preparation &&
    disableWebhook > firstSnapshot &&
    vaultRevocation > disableWebhook &&
    finalSnapshot > vaultRevocation &&
    localCredentialStatus > finalSnapshot &&
    revokedStatus > localCredentialStatus,
  "completion ordering must be check, disable ingress, destroy vault secrets, recheck, then mark revoked"
)
assert.match(
  service,
  /credentialVersions\.map[\s\S]*webhookEndpoints\.map/,
  "every credential version and separate webhook signing secret must be destroyed"
)
assert.match(service, /OWNER_ATTESTED_NOT_PROVIDER_VERIFIED/)
assert.match(service, /providerVerified: false/)
assert.doesNotMatch(service, /\.(?:delete|deleteMany)\(/)
assert.doesNotMatch(oldService, /async revoke\(/)
assert.doesNotMatch(oldRepository, /markRevoked\(/)
assert.match(route, /requireOwnerStudioAccess\(\)/)
assert.match(route, /export async function GET/)
assert.match(route, /export async function POST/)
assert.match(route, /Cache-Control.*no-store/)
assert.match(resolver, /providerAccountRetirementBlocksExecution\(account\.metadata\)/)
assert.match(webhookStore, /ProviderWebhookEndpoint[\s\S]*FOR SHARE/)
assert.match(
  service,
  /providerWebhookEndpoint\.updateMany[\s\S]*const gatedSnapshot = await retirementSnapshot/,
  "retirement must drain and recheck in-flight webhook ingestion before vault destruction"
)
assert.match(
  service,
  /paymentDispute\.count\([\s\S]*status: \{ notIn: \["WON", "LOST", "CANCELED"\] \}/,
  "permanent retirement must count unknown and every nonterminal dispute"
)
assert.match(
  service,
  /unresolvedDisputes/,
  "the retirement dependency snapshot must surface unresolved disputes"
)
assert.match(
  service,
  /path: \["_current", "resourceType"\][\s\S]*equals: "DISPUTE"/,
  "unmatched and dead-letter dispute webhooks must remain explicit retirement blockers"
)
assert.match(
  service,
  /eventType: \{ startsWith: "DISPUTE_", mode: "insensitive" \}/,
  "malformed signed dispute events must remain explicit retirement blockers"
)
assert.match(
  service,
  /disputeReview:[\s\S]*LOCAL_LEDGER_ONLY_OWNER_ATTESTATION_REQUIRED[\s\S]*unresolvedInboxItems/,
  "the owner preview must expose conservative local dispute and unmatched inbox review items"
)
assert.match(
  service,
  /MAX_RETIREMENT_DISPUTE_REVIEW_ITEMS/,
  "owner dispute review items must be bounded"
)

console.log("provider account retirement safety logic passed")
