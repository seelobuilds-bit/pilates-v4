import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  canListRyftAccountPayoutMethods,
  clearRyftPayoutMethodReadinessMetadata,
  deriveRyftAccountState,
  getRyftAccountCountry,
  getRyftBusinessName,
  hasRyftPayoutDetailsRequired,
  isValidRyftAccountId,
  readRyftPayoutMethodReadinessEvidence,
  resolveRyftAccountOnboardingFlow,
  resolveRyftHostedPayoutReadiness,
} from "../../src/lib/ryft-account-state"

const active = {
  id: "ac_3fe8398f-8cdb-43a3-9be2-806c4f84c327",
  entityType: "Business",
  business: { name: "Flow Pilates Ltd", registeredAddress: { country: "gb" } },
  verification: { status: "Verified" },
  capabilities: {
    visaPayments: { status: "Enabled", requested: true },
    mastercardPayments: { status: "Enabled", requested: true },
  },
}

assert.deepEqual(deriveRyftAccountState(active, { hasValidPayoutMethod: true }), {
  status: "ACTIVE",
  chargesEnabled: true,
  payoutsEnabled: true,
  detailsSubmitted: true,
  onboardingComplete: true,
  capabilities: active.capabilities,
  verificationStatus: "Verified",
})
assert.equal(getRyftBusinessName(active), "Flow Pilates Ltd")
assert.equal(getRyftAccountCountry(active), "GB")

const required = deriveRyftAccountState({
  id: active.id,
  verification: { status: "Required" },
  capabilities: { visaPayments: { status: "Pending" } },
})
assert.equal(required.status, "ACTION_REQUIRED")
assert.equal(required.detailsSubmitted, false)

const restricted = deriveRyftAccountState({
  id: active.id,
  entityType: "Business",
  verification: { status: "Verified" },
  capabilities: { visaPayments: { status: "Disabled" } },
})
assert.equal(restricted.status, "RESTRICTED")
assert.equal(restricted.chargesEnabled, false)

const noBank = deriveRyftAccountState(active)
assert.equal(noBank.status, "ACTIVE")
assert.equal(noBank.payoutsEnabled, false)
assert.equal(noBank.onboardingComplete, false)

const noEntityDetails = deriveRyftAccountState(
  {
    id: active.id,
    verification: { status: "Verified" },
    capabilities: { visaPayments: { status: "Enabled" } },
  },
  { hasValidPayoutMethod: true },
)
assert.equal(noEntityDetails.detailsSubmitted, false)
assert.equal(
  noEntityDetails.onboardingComplete,
  false,
  "verified capabilities and payout evidence cannot complete onboarding without submitted entity details",
)

const inPersonOnly = deriveRyftAccountState({
  id: active.id,
  entityType: "Business",
  verification: { status: "Verified" },
  capabilities: { inPersonPayments: { status: "Enabled" } },
})
assert.equal(inPersonOnly.chargesEnabled, false)
assert.equal(inPersonOnly.status, "RESTRICTED")

assert.equal(deriveRyftAccountState(active, { disabled: true }).status, "DISABLED")
assert.equal(isValidRyftAccountId(active.id), true)
assert.equal(isValidRyftAccountId("pending_123"), false)

const hosted = {
  onboardingFlow: "Hosted" as const,
  actionsRequired: [] as Array<{ action: string }>,
}
assert.equal(resolveRyftAccountOnboardingFlow(hosted), "Hosted")
assert.equal(canListRyftAccountPayoutMethods(hosted), false)
assert.equal(
  canListRyftAccountPayoutMethods({ onboardingFlow: "NonHosted" }, "Hosted"),
  false,
  "any Hosted evidence must suppress the forbidden Main Account API call",
)
assert.equal(canListRyftAccountPayoutMethods({ onboardingFlow: "NonHosted" }), true)
assert.equal(canListRyftAccountPayoutMethods({}), false)
assert.equal(
  hasRyftPayoutDetailsRequired(hosted),
  false,
  "actionsRequired=[] is not positive evidence that a bank account exists",
)
assert.equal(
  hasRyftPayoutDetailsRequired({
    actionsRequired: [{ action: "PayoutDetailsRequired" }],
  }),
  true,
)
assert.equal(
  resolveRyftHostedPayoutReadiness(hosted, { current: false }),
  false,
  "an empty action list cannot promote an account without prior evidence",
)
assert.equal(
  resolveRyftHostedPayoutReadiness(hosted, { evidence: true, current: false }),
  true,
  "Account and Person events preserve prior PayoutMethod evidence",
)
assert.equal(
  resolveRyftHostedPayoutReadiness(
    { actionsRequired: [{ action: "PayoutDetailsRequired" }] },
    { evidence: true, current: true },
  ),
  false,
  "an explicit missing-payout action overrides stale positive evidence",
)

const storedReadiness = {
  providerPayoutMethodId: "pm_gbp",
  currency: "gbp",
  hasValidPayoutMethod: true,
  providerEventId: "ev_valid",
  providerEventType: "PayoutMethod.created",
  providerCreatedTimestamp: 1_720_000_000,
}
assert.deepEqual(
  readRyftPayoutMethodReadinessEvidence(
    { payoutMethodReadiness: storedReadiness },
    "GBP",
  ),
  storedReadiness,
)
assert.equal(
  readRyftPayoutMethodReadinessEvidence(
    { payoutMethodReadiness: storedReadiness },
    "EUR",
  ),
  null,
  "payout evidence must never cross a currency routing boundary",
)
assert.deepEqual(
  clearRyftPayoutMethodReadinessMetadata({
    onboardingFlow: "Hosted",
    payoutMethodReadiness: storedReadiness,
  }),
  { onboardingFlow: "Hosted" },
  "a currency change must remove only stale payout-method evidence",
)

const accountService = readFileSync(
  join(process.cwd(), "src/lib/ryft-account-service.ts"),
  "utf8"
)
assert.match(
  accountService,
  /currencyChanged[\s\S]*payoutsEnabled: false[\s\S]*onboardingComplete: false[\s\S]*clearRyftPayoutMethodReadinessMetadata/,
  "changing a financial currency boundary must atomically clear stale payout evidence",
)
assert.match(
  accountService,
  /locationId: input\.locationId,[\s\S]*disabledAt: null[\s\S]*This location already has a Ryft payment account/,
  "a location must not have multiple enabled Ryft routes in different currencies"
)
assert.match(
  accountService,
  /const current = await tx\.paymentAccount\.findFirst\([\s\S]*const removesCurrentGlobalDefault[\s\S]*const replacementDefault = await tx\.paymentAccount\.findFirst\([\s\S]*Another global Ryft default must be selected before demoting or reassigning this account/,
  "the current global default must not be demoted or reassigned into a no-default state"
)
assert.ok(
  (accountService.match(/pg_advisory_xact_lock\(hashtext\(\$\{`ryft-routing:/g) || []).length >= 3,
  "create, update, and activation routing mutations must serialize on the per-studio Ryft advisory lock",
)
const accountGetIndex = accountService.indexOf(
  "const remoteAccount = await client.accounts.get(account.providerAccountId)",
)
const payoutMethodListIndex = accountService.indexOf(
  "client.accountPayoutMethods.list(account.providerAccountId)",
)
assert.ok(accountGetIndex >= 0 && payoutMethodListIndex > accountGetIndex)
assert.match(
  accountService,
  /if \(canListRyftAccountPayoutMethods\(remoteAccount, localOnboardingFlow\(account\)\)\)[\s\S]*accountPayoutMethods\.list/,
  "payout methods may only be listed after an explicit NonHosted Account response",
)
assert.match(
  accountService,
  /resolveRyftHostedPayoutReadiness\(remoteAccount,[\s\S]*payoutMethodReadiness\?\.hasValidPayoutMethod[\s\S]*account\.payoutsEnabled/,
  "Hosted Account and Person refreshes must preserve known payout evidence",
)
assert.match(
  accountService,
  /An empty actionsRequired array is not proof/,
  "Hosted synchronization must document that action absence is not positive evidence",
)

const financeRoute = readFileSync(
  join(
    process.cwd(),
    "src/app/api/studio/ryft/accounts/[accountRecordId]/finance/route.ts",
  ),
  "utf8",
)
const financeAccountGetIndex = financeRoute.indexOf(
  "await client.accounts.get(account.providerAccountId)",
)
const financePayoutMethodListIndex = financeRoute.indexOf(
  "client.accountPayoutMethods.list(account.providerAccountId)",
)
assert.ok(
  financeAccountGetIndex >= 0 &&
    financePayoutMethodListIndex > financeAccountGetIndex,
)
assert.match(
  financeRoute,
  /const \[payouts, payoutMethods\] = canListPayoutMethods[\s\S]*client\.payouts\.list[\s\S]*client\.accountPayoutMethods\.list[\s\S]*: \[null, null\]/,
  "Hosted finance must expose Portal-managed state without forbidden payout API calls",
)

const accountRoute = readFileSync(
  join(
    process.cwd(),
    "src/app/api/studio/ryft/accounts/[accountRecordId]/route.ts",
  ),
  "utf8",
)
assert.match(accountRoute, /client\.events\.list\([\s\S]*PayoutMethod\./)
assert.match(accountRoute, /ingestRyftWebhookEvent[\s\S]*processRyftWebhookBatch/)
assert.match(accountRoute, /requestId: "owner-account-status-recovery"/)

const accountManager = readFileSync(
  join(process.cwd(), "src/components/payments/ryft-account-manager.tsx"),
  "utf8",
)
assert.match(
  accountManager,
  /payoutEventRecoveryWarning \|\| "Ryft account status refreshed\."/,
  "the owner-facing status action must surface Events API recovery warnings",
)
assert.match(
  accountManager,
  /const soleGlobalDefaultId = useMemo\([\s\S]*account\.isDefault && !account\.locationId[\s\S]*globalDefaults\.length === 1/,
  "only one healthy global default should receive the protected edit state",
)
assert.match(
  accountManager,
  /disabled=\{soleGlobalDefaultId === account\.id\}[\s\S]*type="hidden" name="isDefault" value="true"[\s\S]*mark another Any location account as the default/,
  "the sole global default must stay global/default while directing owners to promote a replacement first",
)

console.log("ryft account state logic passed")
