import assert from "node:assert/strict"
import type { Prisma } from "@prisma/client"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertRyftRefundPaymentSession,
  isDefinitiveRyftRefundFailure,
  normalizeRyftRefundTransactionStatus,
  selectRyftRefundReconciliationCandidate,
  snapshotRyftRefundTransaction,
} from "../../src/lib/ryft-refunds"
import { assertRyftStoredPaymentAuthority } from "../../src/lib/ryft-stored-payment-authority"
import {
  resolveVaultRebillingAttempt,
  resolveVaultSubscriptionPrice,
} from "../../src/lib/vault-rebilling-logic"
import {
  recordRyftStoredPaymentConsent,
  revokeRyftStoredPaymentConsentLineage,
} from "../../src/lib/ryft-consent-service"
import { buildRyftStoredPaymentOperationReservation } from "../../src/lib/ryft-stored-payment-operation"
import { assertPaymentOperationReplayMatches } from "../../src/lib/payments/operations"
import { resolvePackAutoRenewAttempt } from "../../src/lib/pack-auto-renew-logic"
import { resolveRyftOffSessionSettlementState } from "../../src/lib/ryft-off-session-result"
import {
  buildRyftRebillingCancellationRefundOperationKey,
  isBookingPlanRenewalAuthorized,
  isVaultEnrollmentRenewalAuthorized,
  isVaultSubscriberRenewalAuthorized,
} from "../../src/lib/ryft-rebilling-cancellation"

async function run() {
const billingPeriod = new Date("2026-08-01T00:00:00.000Z")
assert.equal(
  isBookingPlanRenewalAuthorized(
    { kind: "MEMBERSHIP", status: "billing", autoRenew: true, cancelledAt: null },
    "MEMBERSHIP"
  ),
  true
)
assert.equal(
  isBookingPlanRenewalAuthorized(
    { kind: "MEMBERSHIP", status: "ending", autoRenew: false, cancelledAt: billingPeriod },
    "MEMBERSHIP"
  ),
  false,
  "a cancellation that wins before settlement must suppress entitlement renewal"
)
assert.equal(
  isVaultSubscriberRenewalAuthorized(
    { status: "active", billingInProgress: true, currentPeriodEnd: billingPeriod },
    billingPeriod
  ),
  true
)
assert.equal(
  isVaultSubscriberRenewalAuthorized(
    { status: "cancelled", billingInProgress: false, currentPeriodEnd: billingPeriod },
    billingPeriod
  ),
  false
)
assert.equal(
  isVaultEnrollmentRenewalAuthorized(
    {
      status: "ACTIVE",
      subscriptionStatus: "cancelled",
      billingInProgress: false,
      nextBillingDate: billingPeriod,
    },
    billingPeriod
  ),
  false
)
assert.equal(
  buildRyftRebillingCancellationRefundOperationKey({
    entitlementType: "booking-plan",
    entitlementId: "plan_1",
    cycleKey: "cycle_1",
  }),
  "ryft-rebilling-cancellation:booking-plan:plan_1:cycle_1"
)
const packPrefix = "pack_auto_renew_plan_1_123_attempt_"
assert.equal(resolvePackAutoRenewAttempt(packPrefix, []), 1)
assert.equal(
  resolvePackAutoRenewAttempt(packPrefix, [
    { id: `${packPrefix}1`, status: "PROCESSING" },
  ]),
  1,
  "an ambiguous provider result must reconcile the same charge"
)
assert.equal(
  resolvePackAutoRenewAttempt(packPrefix, [
    { id: `${packPrefix}1`, status: "FAILED" },
  ]),
  2,
  "a definitive decline may advance to a fresh attempt"
)
assert.equal(
  resolvePackAutoRenewAttempt(packPrefix, [
    { id: `${packPrefix}1`, status: "FAILED" },
    { id: `${packPrefix}2`, status: "SUCCEEDED" },
  ]),
  2,
  "an unsettled successful payment must never trigger another charge"
)
const requestedAt = new Date("2026-07-14T10:00:00.000Z")
const refund = {
  id: "txn_refund_1",
  paymentSessionId: "ps_1",
  type: "Refund",
  status: "Succeeded",
  amount: 500,
  currency: "GBP",
  createdTimestamp: Math.floor(requestedAt.getTime() / 1_000),
}

assert.equal(normalizeRyftRefundTransactionStatus("Succeeded"), "SUCCEEDED")
assert.equal(normalizeRyftRefundTransactionStatus("Failed"), "FAILED")
assert.equal(normalizeRyftRefundTransactionStatus("future_state"), "PENDING")
assert.deepEqual(snapshotRyftRefundTransaction(refund, requestedAt), {
  providerRefundId: "txn_refund_1",
  amountMinor: 500,
  currency: "GBP",
  status: "SUCCEEDED",
  failureReason: null,
  completedAt: requestedAt,
  createdAt: requestedAt,
})

assert.doesNotThrow(() =>
  assertRyftRefundPaymentSession({
    session: {
      id: "ps_1",
      amount: 1_000,
      currency: "GBP",
      status: "Captured",
      refundedAmount: 500,
    },
    expected: { id: "ps_1", amountMinor: 1_000, currency: "gbp" },
  })
)
assert.throws(
  () =>
    assertRyftRefundPaymentSession({
      session: {
        id: "ps_1",
        amount: 1_000,
        currency: "GBP",
        status: "Processing",
        refundedAmount: 0,
      },
      expected: { id: "ps_1", amountMinor: 1_000, currency: "GBP" },
    }),
  /not captured/
)

assert.equal(
  resolveRyftOffSessionSettlementState({
    mappedState: "SUCCEEDED",
    sessionAmount: 1_000,
    refundedAmount: 0,
    localRefundCommitted: false,
  }).state,
  "SUCCEEDED"
)
assert.equal(
  resolveRyftOffSessionSettlementState({
    mappedState: "SUCCEEDED",
    sessionAmount: 1_000,
    refundedAmount: 1,
    localRefundCommitted: false,
  }).state,
  "REFUNDED",
  "any provider-reported refund must suppress off-session entitlement settlement"
)
assert.equal(
  resolveRyftOffSessionSettlementState({
    mappedState: "SUCCEEDED",
    sessionAmount: 1_000,
    refundedAmount: 0,
    localRefundCommitted: true,
  }).state,
  "REFUNDED",
  "a committed local refund must win over a stale captured provider result"
)
assert.equal(
  resolveRyftOffSessionSettlementState({
    mappedState: "SUCCEEDED",
    sessionAmount: 1_000,
    refundedAmount: 0,
    localRefundCommitted: false,
    transactions: [{ type: "Refund", status: "Pending" }],
  }).state,
  "REFUNDED",
  "already-fetched refund transaction evidence must suppress settlement"
)
assert.equal(
  resolveRyftOffSessionSettlementState({
    mappedState: "SUCCEEDED",
    sessionAmount: 1_000,
    refundedAmount: 0,
    localRefundCommitted: false,
    transactions: [{ type: "Refund", status: "Failed" }],
  }).state,
  "SUCCEEDED",
  "definitively failed refund evidence must not hide a captured charge"
)
assert.throws(
  () =>
    resolveRyftOffSessionSettlementState({
      mappedState: "SUCCEEDED",
      sessionAmount: 1_000,
      refundedAmount: 1_001,
      localRefundCommitted: false,
    }),
  /refunded amount is invalid/
)

type ConsentFixture = {
  id: string
  provider: "RYFT"
  accountScopeId: string
  providerPaymentMethodId: string
  usage: "RECURRING"
  initialProviderPaymentId: string
  studioId: string
  clientId: string
  consentVersion: number
  status: "ACTIVE" | "REVOKED"
  revokedAt: Date | null
  evidence: unknown
}
const consentRows: ConsentFixture[] = []
let releaseLock: (() => void) | null = null
let lockTail = Promise.resolve()
const fakeConsentTx = {
  $queryRaw: async () => {
    const previous = lockTail
    let release!: () => void
    lockTail = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    releaseLock = release
    return [{ id: "method_local", studioId: "studio_1", clientId: "client_1" }]
  },
  storedPaymentConsent: {
    findFirst: async (args: { where: Record<string, unknown>; orderBy?: unknown }) => {
      const rows = consentRows
        .filter((row) =>
          Object.entries(args.where).every(([key, value]) => {
            const actual = key === "provider" ? row.provider : row[key as keyof ConsentFixture]
            if (value && typeof value === "object" && "in" in value) {
              return Array.isArray(value.in) && value.in.includes(actual)
            }
            return actual === value
          })
        )
        .sort((left, right) => right.consentVersion - left.consentVersion)
      const found = rows[0] || null
      if (args.where.initialProviderPaymentId && found) {
        releaseLock?.()
        releaseLock = null
      }
      return found
    },
    create: async (args: { data: Omit<ConsentFixture, "id" | "revokedAt"> }) => {
      const row = {
        ...args.data,
        id: `consent_${consentRows.length + 1}`,
        revokedAt: null,
      } as ConsentFixture
      consentRows.push(row)
      releaseLock?.()
      releaseLock = null
      return row
    },
    updateMany: async (args: { where: Record<string, unknown>; data: { status: "REVOKED"; revokedAt: Date } }) => {
      let count = 0
      for (const row of consentRows) {
        if (
          Object.entries(args.where).every(([key, value]) =>
            key === "provider" ? value === row.provider : row[key as keyof ConsentFixture] === value
          )
        ) {
          row.status = args.data.status
          row.revokedAt = args.data.revokedAt
          count += 1
        }
      }
      releaseLock?.()
      releaseLock = null
      return { count }
    },
  },
} as unknown as Prisma.TransactionClient

const consentInput = {
  accountScopeId: "ac_1",
  providerPaymentMethodId: "pmt_1",
  usage: "RECURRING" as const,
  studioId: "studio_1",
  clientId: "client_1",
  consentSource: "test_checkout",
}
const [firstOrigin, secondOrigin] = await Promise.all([
  recordRyftStoredPaymentConsent(fakeConsentTx, {
    ...consentInput,
    initialProviderPaymentId: "ps_product_1",
    evidence: { product: 1 },
  }),
  recordRyftStoredPaymentConsent(fakeConsentTx, {
    ...consentInput,
    initialProviderPaymentId: "ps_product_2",
    evidence: { product: 2 },
  }),
])
assert.equal(firstOrigin.created, true)
assert.equal(secondOrigin.created, true)
assert.deepEqual(
  consentRows.map((row) => [row.initialProviderPaymentId, row.consentVersion]),
  [
    ["ps_product_1", 1],
    ["ps_product_2", 2],
  ],
  "concurrent products sharing a method must receive immutable distinct versions"
)
const replay = await recordRyftStoredPaymentConsent(fakeConsentTx, {
  ...consentInput,
  initialProviderPaymentId: "ps_product_1",
  evidence: { product: "must-not-overwrite" },
})
assert.equal(replay.created, false)
assert.deepEqual(consentRows[0].evidence, { product: 1 })
await revokeRyftStoredPaymentConsentLineage(fakeConsentTx, {
  accountScopeId: "ac_1",
  providerPaymentMethodId: "pmt_1",
  usage: "RECURRING",
  initialProviderPaymentId: "ps_product_1",
  studioId: "studio_1",
  clientId: "client_1",
  revokedAt: requestedAt,
})
assert.equal(consentRows[0].status, "REVOKED")
assert.equal(consentRows[1].status, "ACTIVE", "revoking one product must preserve the other")
await assert.rejects(
  recordRyftStoredPaymentConsent(fakeConsentTx, {
    ...consentInput,
    initialProviderPaymentId: "ps_product_1",
    evidence: { replay: "must-not-reauthorize" },
  }),
  /new customer-authorized payment is required/,
  "replaying a revoked captured session must never recreate MIT authority"
)

const storedChargeInput = {
  paymentId: "pay_stored_1",
  operationKey: "staff-booking:booking_1",
  studioId: "studio_1",
  clientId: "client_1",
  accountScopeId: "ac_1",
  providerCustomerId: "cus_1",
  providerPaymentMethodId: "pmt_1",
  initialProviderPaymentId: "ps_initial",
  usage: "UNSCHEDULED" as const,
  amountMinor: 2_500,
  currency: "gbp",
  description: "Staff booking charge",
}
const transactionReservation = buildRyftStoredPaymentOperationReservation(storedChargeInput)
const helperReservation = buildRyftStoredPaymentOperationReservation({
  ...storedChargeInput,
  currency: "GBP",
})
assert.deepEqual(transactionReservation, helperReservation)
assert.equal(transactionReservation.currency, "GBP")
assert.doesNotThrow(() =>
  assertPaymentOperationReplayMatches(
    transactionReservation.requestFingerprint,
    helperReservation.requestFingerprint
  )
)
const changedReservation = buildRyftStoredPaymentOperationReservation({
  ...storedChargeInput,
  amountMinor: storedChargeInput.amountMinor + 1,
})
assert.throws(
  () =>
    assertPaymentOperationReplayMatches(
      transactionReservation.requestFingerprint,
      changedReservation.requestFingerprint
    ),
  /different request/
)

assert.equal(
  selectRyftRefundReconciliationCandidate({
    transactions: [refund, { ...refund, id: "txn_capture", type: "Capture" }],
    amountMinor: 500,
    currency: "GBP",
    requestedAt,
  })?.id,
  "txn_refund_1"
)
assert.equal(
  selectRyftRefundReconciliationCandidate({
    transactions: [refund],
    amountMinor: 500,
    currency: "GBP",
    requestedAt,
    knownProviderRefundIds: new Set(["txn_refund_1"]),
  }),
  null
)
assert.throws(
  () =>
    selectRyftRefundReconciliationCandidate({
      transactions: [refund, { ...refund, id: "txn_refund_2" }],
      amountMinor: 500,
      currency: "GBP",
      requestedAt,
    }),
  /Multiple Ryft refund transactions/
)

assert.equal(isDefinitiveRyftRefundFailure({ status: 400 }), true)
for (const ambiguous of [{ status: 409 }, { status: 429 }, { status: 500 }, new Error("timeout")]) {
  assert.equal(isDefinitiveRyftRefundFailure(ambiguous), false)
}

const method = {
  provider: "RYFT" as const,
  accountScopeId: "ac_1",
  providerPaymentMethodId: "pmt_1",
  providerCustomerId: "cus_1",
  clientId: "client_1",
  studioId: "studio_1",
  status: "ACTIVE" as const,
  reusable: true,
}
const consent = {
  provider: "RYFT" as const,
  accountScopeId: "ac_1",
  providerPaymentMethodId: "pmt_1",
  initialProviderPaymentId: "ps_initial",
  clientId: "client_1",
  studioId: "studio_1",
  usage: "RECURRING" as const,
  status: "ACTIVE" as const,
  expiresAt: null,
  revokedAt: null,
}
assert.doesNotThrow(() =>
  assertRyftStoredPaymentAuthority({
    authority: { method, consent },
    studioId: "studio_1",
    clientId: "client_1",
    accountScopeId: "ac_1",
    providerCustomerId: "cus_1",
    providerPaymentMethodId: "pmt_1",
    initialProviderPaymentId: "ps_initial",
    usage: "RECURRING",
    now: requestedAt,
  })
)
assert.throws(
  () =>
    assertRyftStoredPaymentAuthority({
      authority: { method, consent: { ...consent, status: "REVOKED" } },
      studioId: "studio_1",
      clientId: "client_1",
      accountScopeId: "ac_1",
      providerCustomerId: "cus_1",
      providerPaymentMethodId: "pmt_1",
      initialProviderPaymentId: "ps_initial",
      usage: "RECURRING",
      now: requestedAt,
    }),
  /consent/
)

assert.equal(
  resolveVaultSubscriptionPrice({
    interval: "quarterly",
    monthlyPrice: 10,
    quarterlyPrice: 27,
    yearlyPrice: 100,
  }),
  27
)
assert.deepEqual(
  resolveVaultRebillingAttempt({ billingInProgress: false, billingAttemptCount: 2 }),
  { attemptNumber: 3, shouldIncrement: true }
)
assert.deepEqual(
  resolveVaultRebillingAttempt({ billingInProgress: true, billingAttemptCount: 3 }),
  { attemptNumber: 3, shouldIncrement: false }
)
assert.throws(
  () => resolveVaultRebillingAttempt({ billingInProgress: false, billingAttemptCount: 5 }),
  /exhausted/
)

const root = process.cwd()
const offSessionSource = readFileSync(
  join(root, "src/lib/provider-off-session-payments.ts"),
  "utf8"
)
assert.match(offSessionSource, /session\.metadata\?\.paymentId !== input\.paymentId/)
assert.match(offSessionSource, /session\.customerDetails\?\.id !== input\.providerCustomerId/)
assert.match(offSessionSource, /sessionPaymentMethodId\(input\.session\) !== input\.providerPaymentMethodId/)
assert.match(offSessionSource, /operation\.attemptCount > 0 \|\| operation\.status !== "RESERVED"/)
assert.match(offSessionSource, /no second write was issued/)
assert.match(
  offSessionSource,
  /SELECT id FROM "Payment" WHERE id = \$\{input\.paymentId\} FOR UPDATE[\s\S]*refunds:[\s\S]*COMMITTED_REFUND_STATUSES/,
  "off-session success projection must serialize with and reload committed refunds"
)
assert.match(
  offSessionSource,
  /settlement\.refundCommitted[\s\S]*status: "TERMINAL_FAILED"[\s\S]*return settlement\.state/,
  "a refunded result must be returned as non-success instead of reaching an entitlement worker"
)
const refundSource = readFileSync(join(root, "src/lib/payment-refund-service.ts"), "utf8")
assert.match(refundSource, /Ryft's refund POST does not accept an idempotency key/)
assert.match(refundSource, /no second provider write was issued/)

const bookingPlansSource = readFileSync(join(root, "src/lib/client-booking-plans.ts"), "utf8")
const bookingPlanCancellation = bookingPlansSource.slice(
  bookingPlansSource.indexOf("export async function cancelClientBookingPlan"),
  bookingPlansSource.indexOf("export async function pauseClientBookingPlan")
)
assert.match(
  bookingPlanCancellation,
  /ClientBookingPlan" WHERE id = \$\{identity\.id\} FOR UPDATE[\s\S]*status === "billing"/,
  "booking-plan cancellation must lock and reject an in-flight renewal"
)
assert.match(
  bookingPlansSource,
  /chargeRyftStoredPaymentMethod\([\s\S]*ClientBookingPlan" WHERE id = \$\{plan\.id\} FOR UPDATE[\s\S]*isBookingPlanRenewalAuthorized[\s\S]*refundCapturedRyftRebillingPayment/,
  "Ryft membership and pack settlement must re-lock, recheck, and refund a lost entitlement race"
)
assert.match(
  bookingPlansSource,
  /\["PROCESSING", "SUCCEEDED"\]\.includes\(payment\.status\)/,
  "a captured payment with a transient local settlement error must remain claimed for safe reconciliation"
)
assert.match(
  bookingPlansSource,
  /processDueClientPackAutoRenewReconciliation[\s\S]*status: "billing"[\s\S]*lastBillingAttemptAt: \{ lte: staleClaimCutoff \}/,
  "ambiguous pack renewals must have a durable stale-claim reconciliation query"
)
assert.match(
  bookingPlansSource,
  /processDueClientMembershipRebilling[\s\S]*await processDueClientPackAutoRenewReconciliation/,
  "the scheduled internal rebilling worker must execute pack reconciliation"
)

const vaultRebillingSource = readFileSync(join(root, "src/lib/vault-ryft-rebilling.ts"), "utf8")
assert.match(
  vaultRebillingSource,
  /VaultSubscriber" WHERE id = \$\{subscriber\.id\} FOR UPDATE[\s\S]*isVaultSubscriberRenewalAuthorized[\s\S]*refundCapturedRyftRebillingPayment/,
  "Vault subscriber claim and settlement must serialize with cancellation and refund a raced capture"
)
assert.match(
  vaultRebillingSource,
  /\["PROCESSING", "SUCCEEDED"\]\.includes\(payment\.status\)/,
  "Vault settlement failures after capture must remain claimed rather than reopen cancellation"
)
const cancelSubscriptionSource = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/cancel-subscription/route.ts"),
  "utf8"
)
assert.match(
  cancelSubscriptionSource,
  /VaultSubscriber" WHERE id = \$\{subscriptionId\} FOR UPDATE[\s\S]*current\.billingInProgress/,
  "Vault subscriber cancellation must decide from a locked, current row"
)
assert.match(
  cancelSubscriptionSource,
  /\["active", "past_due", "paused"\]\.includes\(current\.status\)/,
  "past-due and paused Vault subscriptions must remain cancellable when no retry is claimed"
)

  console.log("ryft refund and recurring safety logic passed")
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})
