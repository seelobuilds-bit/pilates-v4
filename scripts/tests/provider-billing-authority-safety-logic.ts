import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  resolveSingleProviderBillingAuthority,
  type ProviderBillingAuthorityRecord,
} from "../../src/lib/payments/provider-billing-authority"
import { recurringAgreementParentAllowsActivation } from "../../src/lib/payments/provider-recurring-billing-safety"

const agreement = (
  overrides: Partial<ProviderBillingAuthorityRecord> = {}
): ProviderBillingAuthorityRecord => ({
  id: "agreement_1",
  version: 1,
  billingMode: "CURRENT_SCHEDULED",
  status: "ACTIVE",
  externalSubscriptionId: null,
  cancelAtPeriodEnd: false,
  ...overrides,
})

const exact = resolveSingleProviderBillingAuthority([agreement()])
assert.equal(exact.kind, "EXACT")
assert.equal(exact.kind === "EXACT" && exact.authority.id, "agreement_1")

const olderActiveAndNewerCanceled = resolveSingleProviderBillingAuthority([
  agreement({ id: "new_terminal", version: 2, status: "CANCELED" }),
  agreement({ id: "old_live", version: 1, status: "ACTIVE" }),
])
assert.equal(olderActiveAndNewerCanceled.kind, "EXACT")
assert.equal(
  olderActiveAndNewerCanceled.kind === "EXACT" &&
    olderActiveAndNewerCanceled.authority.id,
  "old_live",
  "a newer canceled row must not hide an older live authority"
)

for (const newerStatus of ["PENDING", "PAUSED"] as const) {
  const result = resolveSingleProviderBillingAuthority([
    agreement({ id: `new_${newerStatus}`, version: 2, status: newerStatus }),
    agreement({ id: "old_active", version: 1, status: "ACTIVE" }),
  ])
  assert.equal(
    result.kind,
    "AMBIGUOUS",
    `an older ACTIVE plus newer ${newerStatus} must fail closed`
  )
}

assert.equal(
  resolveSingleProviderBillingAuthority([
    agreement({ id: "active_2", version: 2 }),
    agreement({ id: "active_1", version: 1 }),
  ]).kind,
  "AMBIGUOUS",
  "duplicate active agreements must fail closed"
)

assert.equal(
  resolveSingleProviderBillingAuthority([
    agreement({ id: "provider_live", version: 2, billingMode: "PROVIDER_MANAGED" }),
    agreement({ id: "scheduled_live", version: 1, status: "PAUSED" }),
  ]).kind,
  "AMBIGUOUS",
  "cross-mode live authorities must fail closed"
)

assert.equal(
  resolveSingleProviderBillingAuthority([
    agreement({
      id: "provider_superseded",
      billingMode: "PROVIDER_MANAGED",
      status: "SUPERSEDED",
      externalSubscriptionId: "remote_subscription_1",
    }),
  ]).kind,
  "EXACT",
  "a local superseded label cannot prove a provider-managed subscription stopped"
)

assert.equal(
  resolveSingleProviderBillingAuthority([
    agreement({ status: "CANCELED" }),
  ]).kind,
  "TERMINAL_REPLAY",
  "one fully canceled history supports an idempotent replay check"
)
assert.equal(
  resolveSingleProviderBillingAuthority([
    agreement({
      billingMode: "PROVIDER_MANAGED",
      status: "CANCELED",
      externalSubscriptionId: null,
    }),
  ]).kind,
  "EXACT",
  "a malformed provider-managed canceled row cannot be trusted as terminal"
)
assert.equal(
  resolveSingleProviderBillingAuthority([
    agreement({
      billingMode: "CURRENT_SCHEDULED",
      status: "CANCELED",
      externalSubscriptionId: "unexpected_remote_subscription",
    }),
  ]).kind,
  "EXACT",
  "cross-mode subscription identity must fail downstream verification"
)

assert.equal(
  resolveSingleProviderBillingAuthority([
    agreement({
      id: "provider_canceled",
      version: 2,
      billingMode: "PROVIDER_MANAGED",
      status: "CANCELED",
      externalSubscriptionId: "remote_subscription_1",
    }),
    agreement({
      id: "scheduled_superseded",
      version: 1,
      status: "SUPERSEDED",
    }),
  ]).kind,
  "TERMINAL_REPLAY",
  "terminal switch history remains replayable when no authority may still charge"
)

assert.equal(
  resolveSingleProviderBillingAuthority([
    agreement({ id: "duplicate", version: 1 }),
    agreement({ id: "duplicate", version: 2, status: "CANCELED" }),
  ]).kind,
  "AMBIGUOUS",
  "corrupt duplicate identities must fail closed"
)

const pendingPlan = {
  kind: "CLIENT_BOOKING_PLAN" as const,
  status: "pending_payment",
  autoRenew: false,
  source: "provider_neutral_setup",
  stripeProcessor: "PROVIDER_NEUTRAL",
  stripeSubscriptionId: null,
  stripeConnectedAccountId: null,
  canceledAt: null,
  activationIntentOwned: true,
  intendedProviderAccountId: "account_1",
  expectedProviderAccountId: "account_1",
}
assert.equal(recurringAgreementParentAllowsActivation(pendingPlan), true)
assert.equal(
  recurringAgreementParentAllowsActivation({
    ...pendingPlan,
    status: "active",
    autoRenew: true,
    source: "provider_neutral",
  }),
  true,
  "an exact active replay remains idempotent"
)
for (const status of ["ending", "cancelled", "paused", "manual_review"]) {
  assert.equal(
    recurringAgreementParentAllowsActivation({ ...pendingPlan, status }),
    false,
    `${status} membership/pack state must block late agreement activation`
  )
}
assert.equal(
  recurringAgreementParentAllowsActivation({
    ...pendingPlan,
    activationIntentOwned: false,
  }),
  false,
  "an in-flight checkout that no longer owns activation intent must fail closed"
)
assert.equal(
  recurringAgreementParentAllowsActivation({
    ...pendingPlan,
    intendedProviderAccountId: "replacement_account",
  }),
  false,
  "a replacement account cannot take over the original checkout authority"
)
assert.equal(
  recurringAgreementParentAllowsActivation({
    ...pendingPlan,
    canceledAt: new Date("2026-08-01T00:00:00.000Z"),
  }),
  false
)

const pendingVault = {
  kind: "VAULT_SUBSCRIBER" as const,
  status: "pending_payment",
  stripeProcessor: "PROVIDER_NEUTRAL",
  stripeConnectedAccountId: "account_1",
  canceledAt: null,
  currentPeriodEnd: new Date("2026-09-01T00:00:00.000Z"),
  expectedProviderAccountId: "account_1",
  now: new Date("2026-08-01T00:00:00.000Z"),
}
assert.equal(recurringAgreementParentAllowsActivation(pendingVault), true)
assert.equal(
  recurringAgreementParentAllowsActivation({
    ...pendingVault,
    status: "active",
  }),
  true,
  "an exact active Vault replay remains idempotent"
)
assert.equal(
  recurringAgreementParentAllowsActivation({
    ...pendingVault,
    status: "cancelled",
  }),
  false,
  "a cancelled Vault subscriber cannot be revived by a late checkout"
)
assert.equal(
  recurringAgreementParentAllowsActivation({
    ...pendingVault,
    stripeConnectedAccountId: "replacement_account",
  }),
  false
)
assert.equal(
  recurringAgreementParentAllowsActivation({
    ...pendingVault,
    now: pendingVault.currentPeriodEnd,
  }),
  false,
  "an expired pending Vault period cannot become a new recurring authority"
)

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")
const plans = read("src/lib/client-booking-plans.ts")
const membershipService = read(
  "src/lib/payments/provider-booking-plan-subscription-cancellation.ts"
)
const recurringService = read(
  "src/lib/payments/provider-recurring-billing-service.ts"
)
const vaultService = read(
  "src/lib/payments/provider-vault-subscription-transitions.ts"
)

const recordAuthorityStart = recurringService.indexOf(
  "export async function recordVerifiedStoredPaymentAuthority"
)
const createAgreementStart = recurringService.indexOf(
  "export async function createVerifiedProviderBillingAgreement",
  recordAuthorityStart
)
const recordAuthority = recurringService.slice(
  recordAuthorityStart,
  createAgreementStart
)
assert.match(
  recordAuthority,
  /credentialVersions:[\s\S]*authScheme: true[\s\S]*status: true[\s\S]*validFrom: true[\s\S]*expiresAt: true[\s\S]*revokedAt: true/,
  "saved authority attachment must load the active credential scheme and liveness fields"
)
const initialCredentialGuard = recordAuthority.indexOf(
  "paymentProviderAccountHasUsableCredential(account, now)"
)
const firstAuthorityWrite = recordAuthority.indexOf(
  "await tx.providerCustomer.create"
)
assert.ok(
  initialCredentialGuard >= 0 && firstAuthorityWrite > initialCredentialGuard,
  "a provider-supported credential scheme must be proven before recurring authority is attached"
)
assert.doesNotMatch(
  recordAuthority,
  /account\.credentialVersions\.length < 1/,
  "credential count alone must never authorize saved recurring authority"
)

const membershipStart = plans.indexOf(
  "export async function cancelClientBookingPlan"
)
const membershipEnd = plans.indexOf(
  "export async function pauseClientBookingPlan",
  membershipStart
)
const membership = plans.slice(membershipStart, membershipEnd)
assert.ok(membershipStart >= 0 && membershipEnd > membershipStart)
assert.doesNotMatch(
  membership,
  /providerBillingAgreements:\s*\{[\s\S]{0,400}take:\s*1/,
  "membership cancellation must not select only the newest agreement"
)
assert.equal(
  [...membership.matchAll(/resolveSingleProviderBillingAuthority\(/g)].length,
  2,
  "membership cancellation must resolve the full set before and after locking"
)
assert.match(
  membership,
  /SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId"[\s\S]*FOR UPDATE/
)
assert.match(membership, /initialAuthority\.kind === "TERMINAL_REPLAY"/)
assert.match(membership, /currentAuthority\.kind === "TERMINAL_REPLAY"/)

assert.equal(
  [...membershipService.matchAll(/providerBillingAgreement\.findMany\(/g)]
    .length,
  2,
  "provider-managed membership cancellation must load every agreement before and after locking"
)
assert.match(
  membershipService,
  /SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId"[\s\S]*FOR UPDATE/
)
assert.equal(
  [
    ...membershipService.matchAll(
      /resolveSingleProviderBillingAuthority\(/g
    ),
  ].length,
  2
)

assert.doesNotMatch(
  vaultService,
  /latestVaultAgreementMode/,
  "Vault dispatch must not trust the newest agreement"
)
assert.match(
  vaultService,
  /resolveLockedVaultTransitionAuthority[\s\S]*lockVaultProviderTransition[\s\S]*lockAgreementRows[\s\S]*providerBillingAgreement\.findMany/
)
assert.match(
  vaultService,
  /Vault subscription has multiple possible billing authorities; no change was reported/
)
assert.match(
  vaultService,
  /input\.action === "CANCEL"[\s\S]*subscriber\.status === "cancelled"[\s\S]*TERMINAL_CANCEL_REPLAY/,
  "terminal Vault replay is allowed only after local cancellation is already recorded"
)
assert.match(
  vaultService,
  /expectedAgreementId: authority\.agreementId/,
  "the preflight authority must remain pinned through the locked transition"
)
assert.ok(
  [...vaultService.matchAll(/providerBillingAgreement\.findMany\(/g)].length >=
    3,
  "Vault preflight, snapshot, and locked transition must all inspect the full set"
)
assert.match(
  vaultService,
  /SELECT id FROM "ProviderBillingAgreement" WHERE "vaultSubscriberId"[\s\S]*FOR UPDATE/
)

const parentLock = recurringService.indexOf(
  'SELECT id FROM "ClientBookingPlan" WHERE id = ${clientBookingPlanId} FOR UPDATE'
)
const parentEligibility = recurringService.indexOf(
  "recurringAgreementParentAllowsActivation({",
  parentLock
)
const agreementLookup = recurringService.indexOf(
  "const existing = await tx.providerBillingAgreement.findFirst",
  parentEligibility
)
assert.ok(
  parentLock >= 0 &&
    parentEligibility > parentLock &&
    agreementLookup > parentEligibility,
  "the locked membership/pack parent must be revalidated before agreement lookup or activation"
)
assert.match(
  recurringService,
  /SELECT id FROM "VaultSubscriber"[\s\S]*FOR UPDATE[\s\S]*kind: "VAULT_SUBSCRIBER"[\s\S]*Recurring Vault subscriber no longer permits billing agreement activation/
)

console.log("provider billing authority safety logic passed")
