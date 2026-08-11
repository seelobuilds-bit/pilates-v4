import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertProviderManagedVaultPinnedIdentity,
  currentScheduledVaultTransitionDecision,
  ProviderVaultSubscriptionTransitionError,
  providerManagedVaultResultConfirmed,
} from "../../src/lib/payments/provider-vault-subscription-transitions"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

assert.deepEqual(
  currentScheduledVaultTransitionDecision({
    action: "CANCEL",
    agreementStatus: "ACTIVE",
    cancelAtPeriodEnd: false,
    subscriberStatus: "active",
    periodEnded: false,
    mandateUsable: true,
  }),
  { kind: "APPLY" }
)
assert.deepEqual(
  currentScheduledVaultTransitionDecision({
    action: "CANCEL",
    agreementStatus: "PAUSED",
    cancelAtPeriodEnd: true,
    subscriberStatus: "cancelled",
    periodEnded: false,
    mandateUsable: true,
  }),
  { kind: "ALREADY_APPLIED" },
  "cancel replay must be idempotent"
)
assert.deepEqual(
  currentScheduledVaultTransitionDecision({
    action: "CANCEL",
    agreementStatus: "BROKEN",
    cancelAtPeriodEnd: false,
    subscriberStatus: "active",
    periodEnded: false,
    mandateUsable: false,
  }),
  { kind: "APPLY" },
  "CURRENT_SCHEDULED cancellation remains local when the provider account is lost"
)
assert.deepEqual(
  currentScheduledVaultTransitionDecision({
    action: "RESUME",
    agreementStatus: "PAUSED",
    cancelAtPeriodEnd: true,
    subscriberStatus: "cancelled",
    periodEnded: false,
    mandateUsable: true,
  }),
  { kind: "APPLY" }
)
assert.deepEqual(
  currentScheduledVaultTransitionDecision({
    action: "RESUME",
    agreementStatus: "ACTIVE",
    cancelAtPeriodEnd: false,
    subscriberStatus: "active",
    periodEnded: false,
    mandateUsable: true,
  }),
  { kind: "ALREADY_APPLIED" },
  "resume replay must be idempotent"
)
assert.deepEqual(
  currentScheduledVaultTransitionDecision({
    action: "RESUME",
    agreementStatus: "PAUSED",
    cancelAtPeriodEnd: true,
    subscriberStatus: "cancelled",
    periodEnded: true,
    mandateUsable: true,
  }),
  { kind: "PERIOD_ENDED" }
)
assert.deepEqual(
  currentScheduledVaultTransitionDecision({
    action: "RESUME",
    agreementStatus: "PAUSED",
    cancelAtPeriodEnd: true,
    subscriberStatus: "cancelled",
    periodEnded: false,
    mandateUsable: false,
  }),
  { kind: "MANDATE_UNUSABLE" },
  "an expired, revoked, refunded, or non-reusable mandate must block resume"
)

const providerResult = (overrides: Partial<{
  providerSubscriptionId: string
  status: "PENDING" | "ACTIVE" | "PAST_DUE" | "PAUSED" | "CANCELED" | "ENDED"
  cancelAtPeriodEnd: boolean
}> = {}) => ({
  providerSubscriptionId: overrides.providerSubscriptionId || "provider_sub_1",
  status: overrides.status || "ACTIVE",
  currentPeriodStart: new Date("2026-08-01T00:00:00.000Z"),
  currentPeriodEnd: new Date("2026-09-01T00:00:00.000Z"),
  cancelAtPeriodEnd: overrides.cancelAtPeriodEnd ?? false,
})

assert.equal(
  providerManagedVaultResultConfirmed(
    "CANCEL",
    providerResult({ cancelAtPeriodEnd: true })
  ),
  true
)
assert.equal(
  providerManagedVaultResultConfirmed("CANCEL", providerResult()),
  false,
  "local cancellation must not succeed without provider confirmation"
)
assert.equal(
  providerManagedVaultResultConfirmed("RESUME", providerResult()),
  true
)
assert.equal(
  providerManagedVaultResultConfirmed(
    "RESUME",
    providerResult({ cancelAtPeriodEnd: true })
  ),
  false,
  "local resumption must not succeed while provider cancellation remains scheduled"
)
assert.equal(
  providerManagedVaultResultConfirmed(
    "RESUME",
    providerResult({ status: "CANCELED" })
  ),
  false
)

assert.doesNotThrow(() =>
  assertProviderManagedVaultPinnedIdentity({
    agreementProviderAccountId: "old_account",
    operationProviderAccountId: "old_account",
    credentialProviderAccountId: "old_account",
  })
)
assert.throws(
  () =>
    assertProviderManagedVaultPinnedIdentity({
      agreementProviderAccountId: "old_account",
      operationProviderAccountId: "replacement_account",
      credentialProviderAccountId: "old_account",
    }),
  (error) =>
    error instanceof ProviderVaultSubscriptionTransitionError &&
    error.code === "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
  "a route switch must not move an in-flight subscription action"
)

const service = read(
  "src/lib/payments/provider-vault-subscription-transitions.ts"
)
const cancelRoute = read(
  "src/app/api/booking/[subdomain]/cancel-subscription/route.ts"
)
const resumeRoute = read(
  "src/app/api/booking/[subdomain]/renew-subscription/route.ts"
)
const adapterContract = read("src/lib/payments/provider-adapter.ts")

assert.match(service, /lockVaultProviderTransition\(tx, input\.vaultSubscriberId\)/)
assert.match(service, /ProviderBillingAgreement[\s\S]*FOR UPDATE/)
assert.match(service, /type: "CREATE_SUBSCRIPTION"[\s\S]*status: "SUCCEEDED"/)
assert.match(service, /credentialVersionId: snapshot\.credentialVersionId/)
assert.match(service, /providerAccountId: snapshot\.agreement\.providerAccountId/)
assert.doesNotMatch(service, /resolvePaymentRouteFromDatabase|paymentLocationScopeKey/)
assert.match(
  service,
  /providerTransitionMode\(agreement\.providerAccount\.metadata\) === "ACCOUNT_LOST"/,
  "lost accounts must fail closed before a provider action"
)
assert.match(
  service,
  /status: "ACTIVE"[\s\S]*revokedAt: null[\s\S]*expiresAt: \{ gt: now \}/,
  "CURRENT_SCHEDULED resume must require a live credential"
)
assert.match(service, /assertStoredPaymentAuthority/)
assert.match(service, /mandate\.initialPayment\.refunds\.length > 0/)
assert.match(service, /execution\.adapter\.retrieveSubscription/)
assert.match(service, /execution\.adapter\.cancelSubscription/)
assert.match(service, /execution\.adapter\.resumeSubscription/)
assert.match(adapterContract, /resumeSubscription\?\(/)
assert.match(service, /VAULT_PROVIDER_ACTION_UNSUPPORTED/)
assert.match(service, /status: "OUTCOME_UNKNOWN"/)
assert.match(service, /recoverProviderManagedOutcomeUnknown/)
assert.match(service, /status: "RETRYABLE_FAILED"[\s\S]*PROVIDER_SUBSCRIPTION_ACTION_NOT_APPLIED/)
assert.match(service, /recoveredOutcomeUnknown: true/)
assert.match(service, /operation\.credentialVersionId !== input\.snapshot\.credentialVersionId/)
assert.match(
  service,
  /if \(!providerManagedVaultResultConfirmed\(input\.action, input\.result\)\)[\s\S]*Provider did not confirm/,
  "provider-managed local state cannot be written before canonical confirmation"
)
const currentStart = service.indexOf(
  "async function transitionCurrentScheduledVaultSubscription"
)
const currentEnd = service.indexOf("type ProviderManagedSnapshot", currentStart)
const currentBlock = service.slice(currentStart, currentEnd)
assert.match(
  currentBlock,
  /loaded\.agreement\.status === "BROKEN" \? "BROKEN" : "PAUSED"[\s\S]*cancelAtPeriodEnd: true/
)
assert.doesNotMatch(
  currentBlock,
  /cancelSubscription|resumeSubscription/,
  "CURRENT_SCHEDULED cancellation/resume is local and must not claim a provider subscription action"
)

for (const route of [cancelRoute, resumeRoute]) {
  const neutralBranch = route.indexOf(
    "subscription.providerBillingAgreements.length > 0"
  )
  const legacyReference = route.indexOf(
    "const providerReference = subscription.stripeSubscriptionId"
  )
  assert.ok(
    neutralBranch >= 0 && legacyReference > neutralBranch,
    "provider-neutral agreements must be handled before the legacy Stripe path"
  )
  assert.match(route, /transitionProviderNeutralVaultSubscription/)
  assert.match(route, /VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN/)
}
assert.match(cancelRoute, /scheduleProviderVaultCancellation/)
assert.match(resumeRoute, /runtime\.stripe\.subscriptions\.retrieve/)

console.log("provider-neutral Vault subscription transition logic passed")
