import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  CanonicalProviderManagedCancellationError,
  assertProviderManagedBookingPlanCancellationResultIdentity,
  providerManagedBookingPlanCancellationConfirmed,
  runCanonicalProviderManagedBookingPlanCancellation,
} from "../../src/lib/payments/provider-booking-plan-subscription-cancellation"
import type { ProviderSubscriptionResult } from "../../src/lib/payments/provider-types"
import { providerMembershipRenewalBlocksCancellation } from "../../src/lib/payments/provider-recurring-billing-safety"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

const periodStart = new Date("2026-08-01T00:00:00.000Z")
const periodEnd = new Date("2026-09-01T00:00:00.000Z")
const identity = {
  externalSubscriptionId: "provider_subscription_1",
  currentPeriodStart: periodStart,
  currentPeriodEnd: periodEnd,
}
const providerResult = (
  overrides: Partial<ProviderSubscriptionResult> = {}
): ProviderSubscriptionResult => ({
  providerSubscriptionId: "provider_subscription_1",
  status: "ACTIVE",
  currentPeriodStart: periodStart,
  currentPeriodEnd: periodEnd,
  cancelAtPeriodEnd: false,
  ...overrides,
})

assert.equal(
  providerManagedBookingPlanCancellationConfirmed(
    providerResult({ cancelAtPeriodEnd: true })
  ),
  true
)
assert.equal(
  providerManagedBookingPlanCancellationConfirmed(
    providerResult({ status: "ENDED" })
  ),
  true
)
assert.equal(
  providerManagedBookingPlanCancellationConfirmed(providerResult()),
  false
)
assert.doesNotThrow(() =>
  assertProviderManagedBookingPlanCancellationResultIdentity(
    identity,
    providerResult()
  )
)
assert.throws(
  () =>
    assertProviderManagedBookingPlanCancellationResultIdentity(
      identity,
      providerResult({ providerSubscriptionId: "different_subscription" })
    ),
  /does not match the pinned membership agreement/
)
for (const status of ["IN_PROGRESS", "REQUIRES_ACTION", "OUTCOME_UNKNOWN"]) {
  assert.equal(providerMembershipRenewalBlocksCancellation(status), true)
}
for (const status of ["RESERVED", "RETRYABLE_FAILED", "SUCCEEDED"]) {
  assert.equal(providerMembershipRenewalBlocksCancellation(status), false)
}

async function run() {
  {
    const calls: string[] = []
    const result = await runCanonicalProviderManagedBookingPlanCancellation({
      identity,
      retrieve: async () => {
        calls.push("retrieve-before")
        return providerResult({ cancelAtPeriodEnd: true })
      },
      reserve: async () => {
        calls.push("reserve")
        return { idempotencyKey: "cancel_key" }
      },
      cancelAtPeriodEnd: async () => {
        calls.push("cancel")
        return providerResult({ cancelAtPeriodEnd: true })
      },
    })
    assert.deepEqual(calls, ["retrieve-before"])
    assert.equal(result.reservation, null)
    assert.equal(result.providerWriteAttempted, false)
  }

  {
    const calls: string[] = []
    let reads = 0
    const result = await runCanonicalProviderManagedBookingPlanCancellation({
      identity,
      retrieve: async () => {
        reads += 1
        calls.push(reads === 1 ? "retrieve-before" : "retrieve-after")
        return reads === 1
          ? providerResult()
          : providerResult({ cancelAtPeriodEnd: true })
      },
      reserve: async () => {
        calls.push("reserve")
        return { idempotencyKey: "stable_cancel_key", operationId: "operation_1" }
      },
      cancelAtPeriodEnd: async (idempotencyKey) => {
        calls.push(`cancel:${idempotencyKey}`)
        return providerResult({ cancelAtPeriodEnd: true })
      },
    })
    assert.deepEqual(calls, [
      "retrieve-before",
      "reserve",
      "cancel:stable_cancel_key",
      "retrieve-after",
    ])
    assert.equal(result.reservation?.operationId, "operation_1")
    assert.equal(result.providerWriteAttempted, true)
    assert.equal(result.providerActionError, null)
  }

  {
    let reads = 0
    const recovered =
      await runCanonicalProviderManagedBookingPlanCancellation({
        identity,
        retrieve: async () => {
          reads += 1
          return reads === 1
            ? providerResult()
            : providerResult({ cancelAtPeriodEnd: true })
        },
        reserve: async () => ({ idempotencyKey: "same_key" }),
        cancelAtPeriodEnd: async () => {
          throw new Error("connection closed after request")
        },
      })
    assert.equal(recovered.result.cancelAtPeriodEnd, true)
    assert.equal(
      recovered.providerActionError,
      "connection closed after request",
      "an exact post-read may safely recover a transport error"
    )
  }

  {
    let reserved = false
    await assert.rejects(
      runCanonicalProviderManagedBookingPlanCancellation({
        identity,
        retrieve: async () =>
          providerResult({ providerSubscriptionId: "wrong_subscription" }),
        reserve: async () => {
          reserved = true
          return { idempotencyKey: "must_not_be_used" }
        },
        cancelAtPeriodEnd: async () => providerResult(),
      }),
      (error) =>
        error instanceof CanonicalProviderManagedCancellationError &&
        error.code === "CANONICAL_IDENTITY_BEFORE_MISMATCH" &&
        !error.providerWriteAttempted
    )
    assert.equal(reserved, false, "identity mismatch must fail before reservation")
  }

  {
    let reserved = false
    await assert.rejects(
      runCanonicalProviderManagedBookingPlanCancellation({
        identity,
        retrieve: async () => providerResult(),
        reserve: async () => {
          reserved = true
          return { idempotencyKey: "must_not_be_used" }
        },
      }),
      (error) =>
        error instanceof CanonicalProviderManagedCancellationError &&
        error.code === "CANONICAL_CANCELLATION_ACTION_UNSUPPORTED" &&
        !error.providerWriteAttempted
    )
    assert.equal(
      reserved,
      false,
      "unsupported period-end cancellation must fail before reserving a write"
    )
  }

  {
    let reads = 0
    await assert.rejects(
      runCanonicalProviderManagedBookingPlanCancellation({
        identity,
        retrieve: async () => {
          reads += 1
          return providerResult()
        },
        reserve: async () => ({ idempotencyKey: "stable_key" }),
        cancelAtPeriodEnd: async () => providerResult(),
      }),
      (error) =>
        error instanceof CanonicalProviderManagedCancellationError &&
        error.code === "CANONICAL_CANCELLATION_NOT_CONFIRMED" &&
        error.providerWriteAttempted,
      "a write response alone must never count as verified cancellation"
    )
    assert.equal(reads, 2)
  }

  {
    let reads = 0
    await assert.rejects(
      runCanonicalProviderManagedBookingPlanCancellation({
        identity,
        retrieve: async () => {
          reads += 1
          return reads === 1
            ? providerResult()
            : providerResult({ cancelAtPeriodEnd: true })
        },
        reserve: async () => ({ idempotencyKey: "stable_key" }),
        cancelAtPeriodEnd: async () =>
          providerResult({
            providerSubscriptionId: "different_subscription",
            cancelAtPeriodEnd: true,
          }),
      }),
      (error) =>
        error instanceof CanonicalProviderManagedCancellationError &&
        error.code ===
          "PROVIDER_CANCELLATION_RESPONSE_IDENTITY_MISMATCH" &&
        error.providerWriteAttempted,
      "a mismatched provider write response must fail closed even when the exact post-read reaches the target"
    )
    assert.equal(
      reads,
      2,
      "the exact subscription must still be retrieved after a mismatched write response"
    )
  }

  {
    let reads = 0
    await assert.rejects(
      runCanonicalProviderManagedBookingPlanCancellation({
        identity,
        retrieve: async () => {
          reads += 1
          if (reads === 2) throw new Error("post-read unavailable")
          return providerResult()
        },
        reserve: async () => ({ idempotencyKey: "stable_key" }),
        cancelAtPeriodEnd: async () =>
          providerResult({ cancelAtPeriodEnd: true }),
      }),
      (error) =>
        error instanceof CanonicalProviderManagedCancellationError &&
        error.code === "CANONICAL_READ_AFTER_FAILED" &&
        error.providerWriteAttempted,
      "a failed post-read leaves the outcome unknown and cannot permit local success"
    )
  }

  const service = read(
    "src/lib/payments/provider-booking-plan-subscription-cancellation.ts"
  )
  const plans = read("src/lib/client-booking-plans.ts")
  const mobileRoute = read(
    "src/app/api/mobile/client-plans/[planId]/cancel/route.ts"
  )
  const studioRoute = read(
    "src/app/api/studio/clients/[clientId]/booking-plans/[planId]/cancel/route.ts"
  )
  const bookingRoute = read(
    "src/app/api/booking/[subdomain]/cancel-subscription/route.ts"
  )

  assert.match(
    service,
    /type: "CREATE_SUBSCRIPTION"[\s\S]*status: "SUCCEEDED"[\s\S]*credentialVersionId: \{ not: null \}/,
    "provider-managed cancellation must recover the original creation credential"
  )
  assert.match(
    service,
    /providerBillingAgreement\.findMany[\s\S]*resolveSingleProviderBillingAuthority\(agreements\)[\s\S]*authority\.kind !== "EXACT"[\s\S]*authority\.authority\.id !== input\.agreementId/,
    "the caller's exact agreement must be the only billing authority for the plan"
  )
  assert.match(service, /purpose: "PINNED_OPERATION"/)
  assert.doesNotMatch(
    service,
    /resolvePaymentRouteFromDatabase|paymentLocationScopeKey/,
    "an in-flight subscription must never move to the studio's replacement route"
  )
  assert.match(
    service,
    /providerTransitionMode\(agreement\.providerAccount\.metadata\) === "ACCOUNT_LOST"/,
    "known account loss must fail before reporting a cancellation"
  )
  assert.match(service, /type: "CANCEL_SUBSCRIPTION"/)
  assert.match(service, /idempotencyKey: operationIdempotencyKey\(operationKey\)/)
  assert.match(service, /execution\.adapter\.retrieveSubscription!/)
  assert.match(service, /execution\.adapter\.cancelSubscription!/)
  assert.match(service, /status: "OUTCOME_UNKNOWN"/)
  assert.match(
    service,
    /PROVIDER_CANCELLATION_IN_PROGRESS_STALE_MS[\s\S]*same provider idempotency key/,
    "a crashed in-progress operation must be recoverable without inventing a new provider request identity"
  )
  assert.match(
    service,
    /Provider cancellation is uncertain\. No local cancellation success was recorded\./
  )
  assert.match(
    service,
    /cancelAtPeriodEnd: true[\s\S]*canceledAt:/,
    "local agreement cancellation must only be written in the canonical finalizer"
  )

  const cancellationStart = plans.indexOf(
    "export async function cancelClientBookingPlan"
  )
  const cancellationEnd = plans.indexOf(
    "export async function pauseClientBookingPlan",
    cancellationStart
  )
  const cancellation = plans.slice(cancellationStart, cancellationEnd)
  const providerCall = cancellation.indexOf(
    "await cancelProviderManagedBookingPlanSubscription"
  )
  const localTransaction = cancellation.indexOf("const cancellation = await db.$transaction")
  assert.ok(
    providerCall >= 0 && localTransaction > providerCall,
    "provider-managed cancellation must be verified before the local plan claims success"
  )
  assert.match(
    cancellation,
    /billingMode === "CURRENT_SCHEDULED"[\s\S]*cancelAtPeriodEnd: true/,
    "platform-scheduled memberships must still stop locally"
  )
  const planLock = cancellation.indexOf('SELECT id FROM "ClientBookingPlan"')
  const agreementLock = cancellation.indexOf(
    'SELECT id FROM "ProviderBillingAgreement"'
  )
  const providerWriteLock = cancellation.indexOf(
    'SELECT id FROM "PaymentOperation"'
  )
  const localCancellationWrite = cancellation.indexOf(
    "await tx.clientBookingPlan.update"
  )
  assert.ok(
    planLock >= 0 &&
      agreementLock > planLock &&
      providerWriteLock > agreementLock &&
      localCancellationWrite > providerWriteLock,
    "cancellation must share the plan/agreement/operation lock order with the renewal claim"
  )
  assert.match(
    cancellation,
    /status: \{[\s\S]*"IN_PROGRESS"[\s\S]*"REQUIRES_ACTION"[\s\S]*"OUTCOME_UNKNOWN"[\s\S]*providerMembershipRenewalBlocksCancellation/,
    "a provider-boundary renewal must prevent a misleading cancellation success"
  )
  assert.match(
    cancellation,
    /currentPlan\.currentIntervalEnd \|\| currentPlan\.nextChargeAt[\s\S]*status:[\s\S]*"ending"[\s\S]*autoRenew: false/,
    "cancellation must retain paid-through membership access"
  )
  for (const route of [mobileRoute, studioRoute, bookingRoute]) {
    assert.match(route, /ProviderBookingPlanSubscriptionCancellationError/)
    assert.match(route, /PROVIDER_BOOKING_PLAN_NOT_FOUND/)
    assert.match(route, /manualReviewRequired:/)
  }
  assert.match(
    bookingRoute,
    /Cancellation could not be confirmed with the payment provider\. No local cancellation success was recorded\./,
    "the shared cancellation API must not describe provider-neutral membership failures as Stripe-only"
  )

  console.log(
    "provider-managed booking plan subscription cancellation logic passed"
  )
}

void run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
