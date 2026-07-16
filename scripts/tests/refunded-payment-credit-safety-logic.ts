import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
  PAYMENT_FULL_REFUND_CREDIT_REVOCATION_REASON,
  type CreditGrantEligibilitySnapshot,
  creditGrantPaymentExclusionWhere,
  creditGrantPaymentEligibilityWhere,
  isCreditGrantEligibilitySnapshotEligible,
  reverseClientCreditDebitForBooking,
  revokeUnusedCreditsForFullyRefundedPayment,
} from "../../src/lib/location-scoped-credits"
import { syncPaymentBackedClientPlanInTransaction } from "../../src/lib/payment-refund-service"

const historicalCancellationPairs = [
  ["client_cancellation", "booking_cancellation_restore"],
  ["mobile_client_cancellation", "booking_cancellation_restore"],
  ["owner_class_cancellation", "studio_class_cancellation_restore"],
  ["studio_schedule", "staff_booking_cancellation_restore"],
  ["teacher_schedule", "staff_booking_cancellation_restore"],
  ["manual_repair_untracked_imported_credit_booking", "booking_cancellation_restore"],
] as const

function verifiedHistoricalCancellationChain(
  source: (typeof historicalCancellationPairs)[number][0] = "client_cancellation",
  reason: (typeof historicalCancellationPairs)[number][1] = "booking_cancellation_restore"
) {
  const metadata: Record<string, unknown> = {
    originalBookingId: "booking_legacy",
  }
  if (source === "client_cancellation" || source === "mobile_client_cancellation") {
    metadata.cancellationType = "FREE"
  } else if (source === "owner_class_cancellation") {
    metadata.classSessionId = "class_legacy"
  } else if (source === "studio_schedule" || source === "teacher_schedule") {
    metadata.source = source
  }

  const originalGrant = {
    id: "grant_original",
    kind: "MANUAL",
    status: "USED",
    totalCredits: 1,
    remainingCredits: 0,
    startsAt: new Date("2026-06-01T00:00:00.000Z"),
    expiresAt: null,
    source: "manual",
    metadata: null,
    studioId: "studio_legacy",
    studio: { locationScopedCreditsEnabled: true },
    clientId: "client_legacy",
    locationId: "location_legacy",
    paymentId: null,
    clientBookingPlanId: null,
    payment: null,
    ledger: [],
  } as unknown as CreditGrantEligibilitySnapshot
  const grant = {
    id: "grant_cancellation",
    kind: "REFUND",
    status: "ACTIVE",
    totalCredits: 1,
    remainingCredits: 1,
    startsAt: new Date("2026-07-01T10:00:00.000Z"),
    expiresAt: null,
    source,
    metadata,
    studioId: "studio_legacy",
    studio: { locationScopedCreditsEnabled: true },
    clientId: "client_legacy",
    locationId: "location_legacy",
    paymentId: null,
    clientBookingPlanId: null,
    payment: null,
    ledger: [
      {
        delta: 1,
        source,
        reason,
        studioId: "studio_legacy",
        clientId: "client_legacy",
        locationId: "location_legacy",
        bookingId: "booking_legacy",
        paymentId: null,
        clientBookingPlanId: null,
        payment: null,
        booking: {
          id: "booking_legacy",
          status: "CANCELLED",
          cancelledAt: new Date("2026-07-01T10:00:00.000Z"),
          cancellationReason: "Client cancelled (FREE)",
          notes: null,
          paidAmount: 0,
          cashPaidAmountMinor: null,
          studioId: "studio_legacy",
          clientId: "client_legacy",
          classSessionId: "class_legacy",
          paymentId: null,
          payment: null,
          classSession: {
            id: "class_legacy",
            studioId: "studio_legacy",
            locationId: "location_legacy",
          },
          creditLedger: [
            {
              delta: -1,
              reason: "booking",
              source: "client_booking",
              studioId: "studio_legacy",
              clientId: "client_legacy",
              locationId: "location_legacy",
              paymentId: null,
              clientCreditGrantId: "grant_original",
              payment: null,
            },
          ],
        },
      },
    ],
  } as unknown as CreditGrantEligibilitySnapshot
  const evidence = new Map([
    [grant.id, grant],
    [originalGrant.id, originalGrant],
  ])
  return { grant, originalGrant, evidence }
}

function testHistoricalCancellationLineageCompatibility() {
  const where = creditGrantPaymentEligibilityWhere() as {
    AND: Array<{ OR: Array<Record<string, unknown>> }>
  }
  assert.equal(where.AND[0].OR.length, 9)
  assert.deepEqual(where.AND[0].OR.slice(0, 3), [
    { kind: { not: "REFUND" } },
    { paymentId: { not: null } },
    { clientBookingPlanId: { not: null } },
  ])

  for (const [source, reason] of historicalCancellationPairs) {
    const { grant, evidence } = verifiedHistoricalCancellationChain(source, reason)
    assert.equal(
      isCreditGrantEligibilitySnapshotEligible(grant, evidence),
      true,
      `${source}/${reason} must preserve its historical cancellation credit`
    )
    assert.ok(
      where.AND[0].OR.some((branch) => JSON.stringify(branch).includes(source)),
      `${source} must also be present in the database eligibility filter`
    )
  }

  const invalidMutations: Array<{
    label: string
    mutate: (chain: ReturnType<typeof verifiedHistoricalCancellationChain>) => void
  }> = [
    { label: "missing originalBookingId", mutate: ({ grant }) => { grant.metadata = {} } },
    { label: "active original booking", mutate: ({ grant }) => { grant.ledger[0].booking!.status = "CONFIRMED" } },
    { label: "wrong booking client", mutate: ({ grant }) => { grant.ledger[0].booking!.clientId = "other_client" } },
    { label: "wrong ledger location", mutate: ({ grant }) => { grant.ledger[0].locationId = "other_location" } },
    { label: "wrong class location", mutate: ({ grant }) => { grant.ledger[0].booking!.classSession.locationId = "other_location" } },
    { label: "refunded original grant", mutate: ({ originalGrant }) => { originalGrant.status = "REFUNDED" } },
    { label: "void original grant", mutate: ({ originalGrant }) => { originalGrant.status = "VOID" } },
    {
      label: "original grant started after cancellation",
      mutate: ({ originalGrant }) => {
        originalGrant.startsAt = new Date("2026-07-02T00:00:00.000Z")
      },
    },
    {
      label: "original grant expired before cancellation",
      mutate: ({ originalGrant }) => {
        originalGrant.expiresAt = new Date("2026-07-01T09:59:59.000Z")
      },
    },
    {
      label: "refund in flight on original payment",
      mutate: ({ originalGrant }) => {
        originalGrant.paymentId = "payment_original"
        originalGrant.payment = {
          amount: 1_000,
          currency: "gbp",
          status: "SUCCEEDED",
          refunds: [{ amountMinor: 500, currency: "gbp", status: "PENDING" }],
        }
      },
    },
    {
      label: "refunded payment linked directly to the cancelled booking",
      mutate: ({ grant }) => {
        const booking = grant.ledger[0].booking!
        booking.paymentId = "payment_booking"
        booking.payment = {
          amount: 1_000,
          currency: "gbp",
          status: "REFUNDED",
          refunds: [{ amountMinor: 1_000, currency: "gbp", status: "SUCCEEDED" }],
        }
      },
    },
    {
      label: "refund in flight on the exact original debit payment",
      mutate: ({ grant }) => {
        const debit = grant.ledger[0].booking!.creditLedger[0]
        debit.paymentId = "payment_debit"
        debit.payment = {
          amount: 1_000,
          currency: "gbp",
          status: "SUCCEEDED",
          refunds: [{ amountMinor: 500, currency: "gbp", status: "REQUESTING" }],
        }
      },
    },
    {
      label: "fully refunded original payment",
      mutate: ({ originalGrant }) => {
        originalGrant.paymentId = "payment_original"
        originalGrant.payment = {
          amount: 1_000,
          currency: "gbp",
          status: "PARTIALLY_REFUNDED",
          refunds: [{ amountMinor: 1_000, currency: "gbp", status: "SUCCEEDED" }],
        }
      },
    },
  ]
  for (const invalid of invalidMutations) {
    const chain = verifiedHistoricalCancellationChain()
    invalid.mutate(chain)
    assert.equal(
      isCreditGrantEligibilitySnapshotEligible(chain.grant, chain.evidence),
      false,
      invalid.label
    )
  }

  const laterExpiry = verifiedHistoricalCancellationChain()
  laterExpiry.originalGrant.status = "EXPIRED"
  laterExpiry.originalGrant.expiresAt = new Date("2026-07-02T00:00:00.000Z")
  assert.equal(
    isCreditGrantEligibilitySnapshotEligible(laterExpiry.grant, laterExpiry.evidence),
    true,
    "an original grant that expired after cancellation was valid when restored"
  )

  const legacyGlobalOriginal = verifiedHistoricalCancellationChain()
  legacyGlobalOriginal.originalGrant.locationId = null
  legacyGlobalOriginal.originalGrant.studio.locationScopedCreditsEnabled = false
  assert.equal(
    isCreditGrantEligibilitySnapshotEligible(
      legacyGlobalOriginal.grant,
      legacyGlobalOriginal.evidence
    ),
    true,
    "Riverflow's pre-location-scoping grant remains attributable through its exact debit location"
  )
  legacyGlobalOriginal.originalGrant.studio.locationScopedCreditsEnabled = true
  assert.equal(
    isCreditGrantEligibilitySnapshotEligible(
      legacyGlobalOriginal.grant,
      legacyGlobalOriginal.evidence
    ),
    false,
    "a location-scoped studio may not treat a null-location original grant as exact evidence"
  )

  const laterReversal = verifiedHistoricalCancellationChain()
  laterReversal.grant.ledger.push({
    ...laterReversal.grant.ledger[0],
    source: "client_cancellation",
    reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
    bookingId: "booking_later",
    booking: null,
  })
  assert.equal(
    isCreditGrantEligibilitySnapshotEligible(laterReversal.grant, laterReversal.evidence),
    true,
    "a later exact debit reversal must not hide the original cancellation credit"
  )

  const imported = verifiedHistoricalCancellationChain()
  imported.grant.ledger[0].booking!.creditLedger = []
  imported.grant.ledger[0].booking!.notes = "LegitFit service used: Four Class Pack"
  imported.grant.ledger[0].booking!.cancellationReason =
    "Client cancelled (FREE); refundStatus=CREDIT_RESTORED; refundAmount=0.00; creditBooking=true; untrackedImportedCreditBooking=true"
  assert.equal(
    isCreditGrantEligibilitySnapshotEligible(imported.grant, imported.evidence),
    true,
    "the 13 audited paymentless LegitFit cancellations must remain usable"
  )
  imported.grant.ledger[0].booking!.notes = "unverified import"
  assert.equal(
    isCreditGrantEligibilitySnapshotEligible(imported.grant, imported.evidence),
    false,
    "paymentless cancellations without the exact import audit trail must fail closed"
  )
}

testHistoricalCancellationLineageCompatibility()

function testRefundedPaymentFilterPreservesPaymentlessCredits() {
  const where = creditGrantPaymentExclusionWhere(["payment_refunded"])
  assert.deepEqual(where, {
    OR: [
      { paymentId: null },
      { paymentId: { notIn: ["payment_refunded"] } },
    ],
  })

  const matches = (paymentId: string | null) =>
    Boolean(
      where?.OR?.some((branch) => {
        const condition = branch as {
          paymentId?: null | { notIn?: string[] }
        }
        if (condition.paymentId === null) return paymentId === null
        return Boolean(
          paymentId &&
            condition.paymentId?.notIn &&
            !condition.paymentId.notIn.includes(paymentId)
        )
      })
    )

  for (const kind of ["MANUAL", "PACK", "MEMBERSHIP", "REFUND"] as const) {
    assert.equal(
      matches(null),
      true,
      `paymentless ${kind} credits must survive an unrelated refunded Payment id`
    )
  }
  assert.equal(matches("payment_refunded"), false)
  assert.equal(matches("payment_succeeded"), true)
  assert.equal(creditGrantPaymentExclusionWhere([]), null)
}

testRefundedPaymentFilterPreservesPaymentlessCredits()

async function testFullRefundClosesEveryEntitlementIdempotently() {
  let fastBalance = 7
  let planUpdates = 0
  let lockCalls = 0
  const grants = [
    {
      id: "grant_active_membership",
      paymentId: "payment_refunded",
      kind: "MEMBERSHIP",
      status: "ACTIVE",
      clientId: "client_1",
      locationId: "location_1",
      remainingCredits: 4,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      clientBookingPlanId: "plan_1",
    },
    {
      id: "grant_consumed_membership",
      paymentId: "payment_refunded",
      kind: "MEMBERSHIP",
      status: "USED",
      clientId: "client_1",
      locationId: "location_1",
      remainingCredits: 0,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      clientBookingPlanId: "plan_1",
    },
    {
      id: "grant_already_void",
      paymentId: "payment_refunded",
      kind: "PACK",
      status: "VOID",
      clientId: "client_1",
      locationId: "location_1",
      remainingCredits: 2,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      clientBookingPlanId: null,
    },
  ]
  const plan = {
    id: "plan_1",
    kind: "MEMBERSHIP",
    status: "active",
    autoRenew: true,
    nextChargeAt: new Date("2026-08-01T00:00:00.000Z"),
    cancelledAt: null as Date | null,
    stripeSubscriptionId: "sub_refunded_plan_1",
    stripeProcessor: "PRIMARY",
    stripeConnectedAccountId: "acct_plan_1",
    metadata: null as Record<string, unknown> | null,
  }
  const ledger: Array<Record<string, unknown>> = []

  const tx = {
    $queryRaw: async () => {
      lockCalls += 1
      return []
    },
    clientCreditGrant: {
      findMany: async ({ where }: { where: { paymentId: string } }) =>
        grants
          .filter((grant) => grant.paymentId === where.paymentId)
          .map((grant) => ({ ...grant })),
      findFirst: async ({ where }: { where: { paymentId?: string | { not: string } } }) => {
        if (typeof where.paymentId !== "string") return null
        const ownerGrant = grants.find((grant) => grant.paymentId === where.paymentId)
        return ownerGrant ? { id: ownerGrant.id } : null
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; status: string; remainingCredits: number }
        data: { status: string; remainingCredits: number }
      }) => {
        const grant = grants.find((entry) => entry.id === where.id)
        if (
          !grant ||
          grant.status !== where.status ||
          grant.remainingCredits !== where.remainingCredits
        ) {
          return { count: 0 }
        }
        grant.status = data.status
        grant.remainingCredits = data.remainingCredits
        return { count: 1 }
      },
      aggregate: async () => ({
        // Three unrelated cancellation-return credits remain usable.
        _sum: { remainingCredits: 3 },
      }),
    },
    clientLocationCreditBalance: {
      findUnique: async () => ({ credits: fastBalance }),
      upsert: async ({
        update,
      }: {
        update: { credits: number | { increment?: number; decrement?: number } }
      }) => {
        if (typeof update.credits === "number") {
          fastBalance = update.credits
        } else if (update.credits.increment) {
          fastBalance += update.credits.increment
        } else if (update.credits.decrement) {
          fastBalance -= update.credits.decrement
        }
        return { credits: fastBalance }
      },
    },
    clientCreditLedger: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        ledger.push(data)
        return data
      },
    },
    client: {},
    clientBookingPlan: {
      findFirst: async () => ({ ...plan }),
      update: async ({
        data,
      }: {
        data: {
          status: string
          autoRenew: boolean
          nextChargeAt: Date | null
          cancelledAt: Date
        }
      }) => {
        planUpdates += 1
        Object.assign(plan, data)
        return { ...plan }
      },
    },
    payment: {
      findMany: async () => [],
    },
  }

  const creditTx = tx as unknown as Parameters<
    typeof revokeUnusedCreditsForFullyRefundedPayment
  >[0]
  const first = await revokeUnusedCreditsForFullyRefundedPayment(creditTx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    paymentId: "payment_refunded",
  })

  assert.deepEqual(first, { revokedCredits: 4, revokedGrants: 2 })
  assert.deepEqual(
    grants.map(({ status, remainingCredits }) => ({ status, remainingCredits })),
    [
      { status: "REFUNDED", remainingCredits: 0 },
      { status: "REFUNDED", remainingCredits: 0 },
      { status: "VOID", remainingCredits: 2 },
    ]
  )
  assert.equal(fastBalance, 3)
  assert.equal(ledger.length, 1)
  assert.equal(ledger[0].delta, -4)
  assert.equal(ledger[0].balanceAfter, 3)
  assert.equal(ledger[0].reason, PAYMENT_FULL_REFUND_CREDIT_REVOCATION_REASON)
  assert.equal(ledger[0].paymentId, "payment_refunded")
  assert.equal(ledger[0].clientCreditGrantId, "grant_active_membership")
  assert.equal(plan.status, "cancelled")
  assert.equal(plan.autoRenew, false)
  assert.equal(plan.nextChargeAt, null)
  assert.ok(plan.cancelledAt instanceof Date)
  const revocation = (plan as unknown as {
    metadata: {
      fullRefundEntitlementRevoked: {
        paymentId: string
        revokedAt: string
        stripeSubscriptionId: string
        stripeProcessor: string
        stripeAccountScopeId: string
        providerSubscriptionCancellation: {
          status: string
          attemptCount: number
          queuedAt: string
        }
      }
    }
  }).metadata.fullRefundEntitlementRevoked
  assert.equal(revocation.paymentId, "payment_refunded")
  assert.ok(!Number.isNaN(new Date(revocation.revokedAt).getTime()))
  assert.equal(revocation.stripeSubscriptionId, "sub_refunded_plan_1")
  assert.equal(revocation.stripeProcessor, "PRIMARY")
  assert.equal(revocation.stripeAccountScopeId, "acct_plan_1")
  assert.equal(revocation.providerSubscriptionCancellation.status, "PENDING")
  assert.equal(revocation.providerSubscriptionCancellation.attemptCount, 0)
  assert.ok(
    !Number.isNaN(
      new Date(revocation.providerSubscriptionCancellation.queuedAt).getTime()
    )
  )
  assert.equal(planUpdates, 1)
  assert.ok(lockCalls >= 2, "grant rows and linked plan rows must both be locked")

  const replay = await revokeUnusedCreditsForFullyRefundedPayment(creditTx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    paymentId: "payment_refunded",
  })
  assert.deepEqual(replay, { revokedCredits: 0, revokedGrants: 0 })
  assert.equal(fastBalance, 3)
  assert.equal(ledger.length, 1)
  assert.equal(planUpdates, 1)

  const authoritativeRevocation = (plan as unknown as {
    metadata: { fullRefundEntitlementRevoked: Record<string, unknown> }
  }).metadata.fullRefundEntitlementRevoked
  grants.push({
    id: "grant_second_refunded_cycle",
    paymentId: "payment_refunded_second",
    kind: "MEMBERSHIP",
    status: "USED",
    clientId: "client_1",
    locationId: "location_1",
    remainingCredits: 0,
    startsAt: new Date("2026-08-01T00:00:00.000Z"),
    clientBookingPlanId: "plan_1",
  })

  const secondRefund = await revokeUnusedCreditsForFullyRefundedPayment(creditTx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    paymentId: "payment_refunded_second",
  })
  assert.deepEqual(secondRefund, { revokedCredits: 0, revokedGrants: 1 })
  assert.equal(planUpdates, 1)
  assert.strictEqual(
    (plan as unknown as {
      metadata: { fullRefundEntitlementRevoked: Record<string, unknown> }
    }).metadata.fullRefundEntitlementRevoked,
    authoritativeRevocation,
    "a second refunded payment must not replace the marker that owns provider cleanup"
  )
  assert.equal(authoritativeRevocation.paymentId, "payment_refunded")
  assert.deepEqual(
    authoritativeRevocation.providerSubscriptionCancellation,
    revocation.providerSubscriptionCancellation
  )
}

async function testSameOrLaterPaidCycleKeepsExactPlanActive() {
  let fastBalance = 2
  let planUpdates = 0
  const refundedGrant = {
    id: "grant_old_cycle",
    kind: "MEMBERSHIP",
    status: "ACTIVE",
    clientId: "client_2",
    locationId: "location_2",
    remainingCredits: 2,
    startsAt: new Date("2026-06-01T00:00:00.000Z"),
    clientBookingPlanId: "plan_2",
  }
  const plan = {
    id: "plan_2",
    kind: "MEMBERSHIP",
    status: "active",
    autoRenew: true,
    nextChargeAt: new Date("2026-08-01T00:00:00.000Z"),
    cancelledAt: null,
  }

  const tx = {
    $queryRaw: async () => [],
    clientCreditGrant: {
      findMany: async () => [{ ...refundedGrant }],
      findFirst: async () => ({ id: "grant_later_paid_cycle" }),
      updateMany: async ({ data }: { data: { status: string; remainingCredits: number } }) => {
        refundedGrant.status = data.status
        refundedGrant.remainingCredits = data.remainingCredits
        return { count: 1 }
      },
      aggregate: async () => ({ _sum: { remainingCredits: 5 } }),
    },
    clientLocationCreditBalance: {
      findUnique: async () => ({ credits: fastBalance }),
      upsert: async ({ update }: { update: { credits: number } }) => {
        fastBalance = update.credits
        return { credits: fastBalance }
      },
    },
    clientCreditLedger: { create: async ({ data }: { data: unknown }) => data },
    client: {},
    clientBookingPlan: {
      findFirst: async () => ({ ...plan }),
      update: async () => {
        planUpdates += 1
        return plan
      },
    },
    payment: {
      findMany: async () => [],
    },
  }

  await revokeUnusedCreditsForFullyRefundedPayment(
    tx as unknown as Parameters<typeof revokeUnusedCreditsForFullyRefundedPayment>[0],
    {
      studio: { locationScopedCreditsEnabled: true },
      studioId: "studio_2",
      paymentId: "payment_old_cycle",
    }
  )

  assert.equal(refundedGrant.status, "REFUNDED")
  assert.equal(refundedGrant.remainingCredits, 0)
  assert.equal(plan.status, "active")
  assert.equal(plan.autoRenew, true)
  assert.equal(planUpdates, 0)
}

async function testRefundedOrVoidGrantIsNeverRestored() {
  const invalidCases = [
    { label: "refunded_grant", grantStatus: "REFUNDED", paymentStatus: "SUCCEEDED", expiresAt: "2026-08-01", reason: "GRANT_REFUNDED_OR_VOID" },
    { label: "void_grant", grantStatus: "VOID", paymentStatus: "SUCCEEDED", expiresAt: "2026-08-01", reason: "GRANT_REFUNDED_OR_VOID" },
    { label: "refunded_payment", grantStatus: "ACTIVE", paymentStatus: "REFUNDED", expiresAt: "2026-08-01", reason: "GRANT_REFUNDED_OR_VOID" },
    { label: "expired_grant", grantStatus: "EXPIRED", paymentStatus: "SUCCEEDED", expiresAt: "2026-08-01", reason: "GRANT_EXPIRED" },
    { label: "past_expiry", grantStatus: "ACTIVE", paymentStatus: "SUCCEEDED", expiresAt: "2026-07-01", reason: "GRANT_EXPIRED" },
  ] as const

  for (const invalidCase of invalidCases) {
    let reversal: {
      delta: number
      balanceAfter: number
      clientCreditGrantId: string | null
      metadata?: Record<string, unknown>
    } | null = null
    let grantUpdates = 0
    let planUsageUpdates = 0
    const createdLedger: Array<Record<string, unknown>> = []
    const debit = {
      id: `debit_${invalidCase.label}`,
      delta: -1,
      reason: "booking_credit_debit",
      locationId: "location_3",
      paymentId: "payment_refunded",
      clientBookingPlanId: "plan_3",
      clientCreditGrantId: "grant_terminal",
    }
    const grant = {
      id: "grant_terminal",
      status: invalidCase.grantStatus,
      totalCredits: 8,
      remainingCredits: 0,
      expiresAt: new Date(`${invalidCase.expiresAt}T00:00:00.000Z`),
      locationId: "location_3",
      clientBookingPlanId: "plan_3",
      kind: "MEMBERSHIP",
      source: "membership_purchase",
      paymentId: "payment_refunded",
      ledger: [],
      payment: {
        amount: 10000,
        currency: "gbp",
        status: invalidCase.paymentStatus,
        refunds: [],
      },
    }

    const tx = {
      $queryRaw: async () => [],
      clientCreditLedger: {
        findFirst: async ({ where }: { where: { delta?: unknown; reason?: string } }) =>
          where.delta ? debit : reversal,
        create: async ({ data }: { data: Record<string, unknown> }) => {
          createdLedger.push(data)
          reversal = {
            delta: data.delta as number,
            balanceAfter: data.balanceAfter as number,
            clientCreditGrantId: data.clientCreditGrantId as string | null,
            metadata: data.metadata as Record<string, unknown>,
          }
          return data
        },
      },
      clientCreditGrant: {
        findMany: async () => [{ ...grant }],
        findUnique: async () => ({ ...grant }),
        update: async () => {
          grantUpdates += 1
          return grant
        },
        count: async () => 1,
        aggregate: async () => ({ _sum: { remainingCredits: 3 } }),
      },
      clientLocationCreditBalance: {},
      client: {},
      clientBookingPlan: {
        updateMany: async () => {
          planUsageUpdates += 1
          return { count: 1 }
        },
      },
      payment: {
        findMany: async () => [],
      },
    }

    const creditTx = tx as unknown as Parameters<typeof reverseClientCreditDebitForBooking>[0]
    const first = await reverseClientCreditDebitForBooking(creditTx, {
      studio: { locationScopedCreditsEnabled: true },
      studioId: "studio_3",
      clientId: "client_3",
      bookingId: "booking_3",
      source: "test",
      now: new Date("2026-07-13T12:00:00.000Z"),
    })

    assert.equal(first.kind, "NOT_RESTORED")
    assert.equal(first.restoredAmount, 0)
    assert.equal(first.balanceAfter, 3)
    assert.equal(grantUpdates, 0)
    assert.equal(planUsageUpdates, 0)
    assert.equal(grant.remainingCredits, 0)
    assert.equal(createdLedger.length, 1)
    assert.equal(createdLedger[0].delta, 0)
    assert.equal(createdLedger[0].reason, BOOKING_CREDIT_DEBIT_REVERSAL_REASON)
    assert.equal(createdLedger[0].creditNotRestoredReason, undefined)
    assert.deepEqual(createdLedger[0].metadata, {
      reversalOfLedgerId: debit.id,
      originalReason: debit.reason,
      creditNotRestoredReason: invalidCase.reason,
    })

    const replay = await reverseClientCreditDebitForBooking(creditTx, {
      studio: { locationScopedCreditsEnabled: true },
      studioId: "studio_3",
      clientId: "client_3",
      bookingId: "booking_3",
      source: "test",
      now: new Date("2026-07-13T12:00:00.000Z"),
    })
    assert.equal(replay.kind, "NOT_RESTORED")
    if (replay.kind === "NOT_RESTORED") {
      assert.equal(replay.reason, invalidCase.reason)
    }
    assert.equal(replay.restoredAmount, 0)
    assert.equal(createdLedger.length, 1)
    assert.equal(grantUpdates, 0)
  }
}

function paymentForPlanSync() {
  return {
    id: "payment_plan_sync",
    amount: 11_000,
    currency: "gbp",
    status: "SUCCEEDED",
    stripePaymentIntentId: "pi_plan_sync",
    stripeChargeId: "ch_plan_sync",
    stripeRefundId: null,
    stripeProcessor: "PRIMARY",
    stripeConnectedAccountId: "acct_plan_sync",
    refundedAmount: null,
    refundedAt: null,
    studioId: "studio_plan_sync",
    clientId: "client_plan_sync",
    updatedAt: new Date("2026-07-13T09:00:00.000Z"),
    studio: { locationScopedCreditsEnabled: true },
  }
}

function pendingRefundForPlanSync() {
  return {
    id: "refund_plan_sync",
    operationKey: "refund:plan-sync",
    attemptNumber: 1,
    stripeIdempotencyKey: "refund:plan-sync:1",
    stripeRefundId: null,
    stripeProcessor: "PRIMARY",
    stripeAccountScopeId: "acct_plan_sync",
    amountMinor: 11_000,
    currency: "gbp",
    source: "test",
    reason: null,
    status: "REQUESTING",
    pendingReason: null,
    failureReason: null,
    lastStripeEventId: null,
    lastStripeEventCreatedAt: null,
    requestedAt: new Date("2026-07-13T09:01:00.000Z"),
    completedAt: null,
    createdAt: new Date("2026-07-13T09:01:00.000Z"),
    updatedAt: new Date("2026-07-13T09:01:00.000Z"),
    paymentId: "payment_plan_sync",
    studioId: "studio_plan_sync",
    bookingId: null,
  }
}

async function testPaymentLockedPlanSyncIsAtomicAndRefundAware() {
  const events: string[] = []
  let rawLockCount = 0
  const tx = {
    $queryRaw: async () => {
      rawLockCount += 1
      events.push(rawLockCount === 1 ? "payment_lock" : "grant_lock")
      return []
    },
    payment: {
      findUnique: async () => {
        events.push("payment_read")
        return paymentForPlanSync()
      },
    },
    paymentRefund: {
      findMany: async () => {
        events.push("refund_read")
        return []
      },
    },
    clientCreditGrant: {
      findFirst: async () => {
        events.push("grant_read")
        return { id: "grant_plan_sync", clientBookingPlanId: null }
      },
      updateMany: async () => {
        events.push("grant_link")
        return { count: 1 }
      },
    },
    clientCreditLedger: {
      updateMany: async () => {
        events.push("ledger_link")
        return { count: 1 }
      },
    },
  }

  const result = await syncPaymentBackedClientPlanInTransaction(
    tx as unknown as Parameters<typeof syncPaymentBackedClientPlanInTransaction>[0],
    {
      paymentId: "payment_plan_sync",
      creditGrantId: "grant_plan_sync",
      expectedGrant: {
        kind: "MEMBERSHIP",
        title: "Four-class membership",
        locationId: "location_plan_sync",
        bookingId: "booking_plan_sync",
      },
      syncPlan: async (receivedTx) => {
        assert.equal(receivedTx, tx)
        events.push("plan_sync")
        return { id: "plan_plan_sync" }
      },
    }
  )

  assert.deepEqual(result, {
    kind: "SYNCED",
    plan: { id: "plan_plan_sync" },
  })
  assert.deepEqual(events, [
    "payment_lock",
    "payment_read",
    "refund_read",
    "grant_lock",
    "grant_read",
    "plan_sync",
    "grant_link",
    "ledger_link",
  ])

  let cancelledReplayPlanCalls = 0
  let cancelledReplayGrantWrites = 0
  let cancelledReplayLedgerWrites = 0
  const cancelledReplayTx = {
    $queryRaw: async () => [],
    payment: { findUnique: async () => paymentForPlanSync() },
    paymentRefund: { findMany: async () => [] },
    clientCreditGrant: {
      findFirst: async () => ({
        id: "grant_plan_sync",
        clientBookingPlanId: "plan_cancelled_by_client",
      }),
      updateMany: async () => {
        cancelledReplayGrantWrites += 1
        return { count: 1 }
      },
    },
    clientCreditLedger: {
      updateMany: async () => {
        cancelledReplayLedgerWrites += 1
        return { count: 1 }
      },
    },
  }
  const cancelledReplayResult = await syncPaymentBackedClientPlanInTransaction(
    cancelledReplayTx as unknown as Parameters<
      typeof syncPaymentBackedClientPlanInTransaction
    >[0],
    {
      paymentId: "payment_plan_sync",
      creditGrantId: "grant_plan_sync",
      expectedGrant: {
        kind: "MEMBERSHIP",
        title: "Four-class membership",
        locationId: "location_plan_sync",
        bookingId: "booking_plan_sync",
      },
      syncPlan: async () => {
        cancelledReplayPlanCalls += 1
        return { id: "plan_reactivated_in_error" }
      },
    }
  )
  assert.deepEqual(cancelledReplayResult, {
    kind: "ALREADY_SYNCED",
    planId: "plan_cancelled_by_client",
  })
  assert.equal(cancelledReplayPlanCalls, 0)
  assert.equal(cancelledReplayGrantWrites, 0)
  assert.equal(cancelledReplayLedgerWrites, 0)

  let refundRacePlanCalls = 0
  const refundRaceTx = {
    $queryRaw: async () => [],
    payment: { findUnique: async () => paymentForPlanSync() },
    paymentRefund: { findMany: async () => [pendingRefundForPlanSync()] },
  }
  const refundRaceResult = await syncPaymentBackedClientPlanInTransaction(
    refundRaceTx as unknown as Parameters<typeof syncPaymentBackedClientPlanInTransaction>[0],
    {
      paymentId: "payment_plan_sync",
      creditGrantId: "grant_plan_sync",
      expectedGrant: {
        kind: "MEMBERSHIP",
        title: "Four-class membership",
        locationId: "location_plan_sync",
        bookingId: "booking_plan_sync",
      },
      syncPlan: async () => {
        refundRacePlanCalls += 1
        return { id: "plan_must_not_exist" }
      },
    }
  )
  assert.deepEqual(refundRaceResult, {
    kind: "SKIPPED",
    plan: null,
    reason: "PAYMENT_REFUND_IN_PROGRESS",
  })
  assert.equal(refundRacePlanCalls, 0)

  const missingLedgerTx = {
    ...tx,
    clientCreditLedger: { updateMany: async () => ({ count: 0 }) },
  }
  await assert.rejects(
    syncPaymentBackedClientPlanInTransaction(
      missingLedgerTx as unknown as Parameters<
        typeof syncPaymentBackedClientPlanInTransaction
      >[0],
      {
        paymentId: "payment_plan_sync",
        creditGrantId: "grant_plan_sync",
        expectedGrant: {
          kind: "MEMBERSHIP",
          title: "Four-class membership",
          locationId: "location_plan_sync",
          bookingId: "booking_plan_sync",
        },
        syncPlan: async () => ({ id: "plan_plan_sync" }),
      }
    ),
    /credit ledger is missing/
  )
}

function testRefundSafetyWiring() {
  const repoRoot = process.cwd()
  const creditSource = readFileSync(
    join(repoRoot, "src", "lib", "location-scoped-credits.ts"),
    "utf8"
  )
  const refundSource = readFileSync(
    join(repoRoot, "src", "lib", "payment-refund-service.ts"),
    "utf8"
  )
  const webConfirmationSource = readFileSync(
    join(
      repoRoot,
      "src",
      "app",
      "api",
      "booking",
      "[subdomain]",
      "confirm-payment",
      "route.ts"
    ),
    "utf8"
  )
  const mobileConfirmationSource = readFileSync(
    join(repoRoot, "src", "app", "api", "mobile", "schedule", "confirm-payment", "route.ts"),
    "utf8"
  )
  const reconciliationScriptSource = readFileSync(
    join(repoRoot, "scripts", "reconcile-refunded-credit-entitlements.ts"),
    "utf8"
  )
  const bookingPlanSource = readFileSync(
    join(repoRoot, "src", "lib", "client-booking-plans.ts"),
    "utf8"
  )
  const futureReservationCleanupSource = readFileSync(
    join(repoRoot, "src", "lib", "refunded-membership-reservation-cleanup.ts"),
    "utf8"
  )
  const classCancellationSource = readFileSync(
    join(repoRoot, "src", "lib", "class-session-cancellation.ts"),
    "utf8"
  )

  const eligibilityUses =
    creditSource.match(/creditGrantPaymentEligibilityWhere\(\)/g)?.length || 0
  assert.ok(
    eligibilityUses >= 4,
    "balance, generic debit, exact-grant debit, and restoration checks must share payment eligibility"
  )
  assert.match(
    creditSource,
    /refunds:\s*\{\s*none:\s*\{ status:\s*\{ in:\s*\["REQUESTING", "PENDING", "REQUIRES_ACTION"\]/,
    "credits must be unavailable while a provider refund is unresolved"
  )
  assert.match(
    creditSource,
    /lockAndVerifyCreditPaymentForSpend[\s\S]*SELECT id FROM "Payment" WHERE id = \$\{paymentId\} FOR UPDATE[\s\S]*paymentRefund\.findMany/,
    "credit spending must serialize behind refund reservation on the exact Payment"
  )
  assert.ok(
    (creditSource.match(/AND: \[creditGrantPaymentEligibilityWhere\(\)\]/g) || []).length >= 2,
    "generic and exact-grant claims must recheck payment eligibility when decrementing"
  )
  assert.match(
    refundSource,
    /aggregate\.paymentStatus === "REFUNDED"[\s\S]*revokeUnusedCreditsForFullyRefundedPayment/,
    "the refund ledger must revoke entitlements only after a full refund succeeds"
  )
  assert.match(
    creditSource,
    /Payment -> Grant -> Plan/,
    "refund entitlement reconciliation must document the shared lock order"
  )
  assert.match(
    creditSource,
    /status: \{ in: \["SUCCEEDED", "PARTIALLY_REFUNDED"\] \}/,
    "only another settled payment may keep the exact linked plan active"
  )
  assert.match(
    creditSource,
    /startsAt: \{ gte: refundedCycleStart \}/,
    "a valid replacement payment for the same billing interval must keep the plan active"
  )
  assert.match(
    creditSource,
    /const durableRevocationMarker[\s\S]*paymentId: input\.paymentId[\s\S]*stripeProcessor: plan\.stripeProcessor[\s\S]*stripeAccountScopeId: plan\.stripeConnectedAccountId[\s\S]*fullRefundEntitlementRevoked: durableRevocationMarker/,
    "a plan stopped by a full refund must carry a durable lifecycle marker"
  )
  assert.match(
    creditSource,
    /existingMarkerMatchesProviderIdentity[\s\S]*fullRefundEntitlementRevoked: durableRevocationMarker/,
    "a valid plan-level refund marker must remain authoritative across refunded payments"
  )
  assert.match(
    creditSource,
    /existingMarkerProviderIdentityMatches[\s\S]*clientCreditGrant\.findFirst[\s\S]*paymentId: existingMarkerPaymentId![\s\S]*payment: \{ is: \{ status: "REFUNDED" \} \}/,
    "a preserved provider marker must be owned by a linked fully refunded grant"
  )
  assert.match(
    futureReservationCleanupSource,
    /getStripeRuntime\(\s*claim\.stripeProcessor,\s*claim\.stripeAccountScopeId\s*\)/,
    "provider cancellation must use the processor and account scope pinned on the refunded plan"
  )
  assert.match(
    futureReservationCleanupSource,
    /function readFullRefundRevocation\(metadata: unknown, paymentId: string\)[\s\S]*marker\?\.paymentId === paymentId[\s\S]*claimProviderSubscriptionCancellation/,
    "only the payment that owns the durable marker may claim provider cancellation"
  )
  assert.match(
    futureReservationCleanupSource,
    /stripeProcessor !== STRIPE_PROCESSOR_PRIMARY[\s\S]*stripeProcessor !== STRIPE_PROCESSOR_BACKUP[\s\S]*!stripeAccountScopeId/,
    "provider cancellation must fail closed when either processor lacks a pinned owning account"
  )
  assert.match(
    futureReservationCleanupSource,
    /isMissingStripeResource\(error\)[\s\S]{0,260}status: "FAILED"[\s\S]{0,260}manual review/,
    "a missing subscription in the pinned account must remain a visible manual-review failure"
  )
  assert.match(
    futureReservationCleanupSource,
    /subscriptions\.retrieve\([\s\S]*subscriptions\.cancel\(/,
    "provider cancellation retries must retrieve before attempting another immediate cancellation"
  )
  assert.match(
    futureReservationCleanupSource,
    /status === "CANCELLING"[\s\S]*PROVIDER_CANCELLATION_CLAIM_TTL_MS/,
    "concurrent cleanup attempts must respect the durable provider-cancellation claim"
  )
  assert.match(
    futureReservationCleanupSource,
    /finalizeFullyRefundedMembershipLifecycleForPayment[\s\S]*cancelProviderSubscriptionsForFullyRefundedPayment\(paymentId\)[\s\S]*cancelUnpaidFutureMembershipReservationsForRefundedPayment\(paymentId\)/,
    "post-commit lifecycle cleanup must stop provider billing and release unpaid reservations"
  )
  const paymentBackedPlanSyncStart = refundSource.indexOf(
    "export async function syncPaymentBackedClientPlanInTransaction"
  )
  const paymentBackedPlanSyncEnd = refundSource.indexOf(
    "/**\n * Create or update a payment-backed client plan",
    paymentBackedPlanSyncStart
  )
  assert.ok(paymentBackedPlanSyncStart >= 0 && paymentBackedPlanSyncEnd > paymentBackedPlanSyncStart)
  const paymentBackedPlanSync = refundSource.slice(
    paymentBackedPlanSyncStart,
    paymentBackedPlanSyncEnd
  )
  assert.match(
    paymentBackedPlanSync,
    /lockPayment\(tx, input\.paymentId\)[\s\S]*paymentRefund\.findMany/,
    "plan activation must inspect refunds while holding the exact Payment lock"
  )
  assert.ok(
    paymentBackedPlanSync.indexOf("const hasBlockingRefund") <
      paymentBackedPlanSync.indexOf("await input.syncPlan(tx)"),
    "a committed or unresolved refund must block plan activation"
  )
  assert.ok(
    paymentBackedPlanSync.indexOf("if (eligibleGrant.clientBookingPlanId)") <
      paymentBackedPlanSync.indexOf("await input.syncPlan(tx)"),
    "a replay of an already-linked grant must not recreate a cancelled plan"
  )
  assert.match(
    paymentBackedPlanSync,
    /if \(eligibleGrant\.clientBookingPlanId\)[\s\S]*kind: "ALREADY_SYNCED"[\s\S]*planId: eligibleGrant\.clientBookingPlanId/,
    "the durable grant-to-plan link must terminate replay without mutation"
  )
  assert.match(
    paymentBackedPlanSync,
    /await input\.syncPlan\(tx\)[\s\S]*tx\.clientCreditGrant\.updateMany[\s\S]*tx\.clientCreditLedger\.updateMany/,
    "plan activation and entitlement linking must share one transaction"
  )
  assert.match(
    refundSource,
    /db\.\$transaction\(\s*\(tx\) => syncPaymentBackedClientPlanInTransaction\(tx, input\)/,
    "the public plan synchronizer must commit the guarded core as one transaction"
  )
  for (const [label, source] of [
    ["web", webConfirmationSource],
    ["mobile", mobileConfirmationSource],
  ] as const) {
    assert.match(
      source,
      /syncPaymentBackedClientPlan\(\{[\s\S]*syncPlan: \(tx\)[\s\S]*\{ tx \}/,
      `${label} plan activation must run under the Payment-locked synchronizer`
    )
    assert.match(
      source,
      /paymentId: payment\.id,[\s\S]*studioId: studio\.id,[\s\S]*clientId,[\s\S]*kind: expectedGrant\.kind,[\s\S]*ledger: \{[\s\S]*bookingId: expectedGrant\.bookingId/,
      `${label} replay recovery must resolve only the exact payment-backed grant`
    )
    assert.doesNotMatch(
      source,
      /data: \{ clientBookingPlanId: plan\.id \}[\s\S]{0,500}reconcileFullyRefundedPaymentCreditEntitlements/,
      `${label} must not activate a plan before separately reconciling its refund state`
    )
    assert.match(
      source,
      /syncResult\.kind === "SYNCED"[\s\S]*else if \(syncResult\.kind === "SKIPPED"\)/,
      `${label} must treat an already-linked replay as a benign no-op`
    )
  }
  assert.match(
    webConfirmationSource,
    /decision\.kind === "ALREADY_BOOKED"[\s\S]*syncPaymentBackedPlanForBooking\(decision\.booking, null\)[\s\S]*success: true/,
    "web payment replay must recover an interrupted plan sync before returning success"
  )
  assert.match(
    mobileConfirmationSource,
    /await syncPaymentBackedPlanForBooking\([\s\S]*decision\.creditGrantId[\s\S]*if \(decision\.paymentReplay\)/,
    "mobile payment replay must recover an interrupted plan sync before returning success"
  )
  assert.match(
    reconciliationScriptSource,
    /if \(apply && !studioSubdomain\)[\s\S]*Refusing to apply without an exact --studio/,
    "historical reconciliation must require an exact studio scope"
  )
  assert.match(
    reconciliationScriptSource,
    /confirmedPaymentCount !== affectedPayments\.length[\s\S]*Refusing to apply/,
    "historical reconciliation must require the current dry-run payment count"
  )
  assert.ok(
    reconciliationScriptSource.indexOf("if (!apply) return") <
      reconciliationScriptSource.indexOf(
        "reconcileFullyRefundedPaymentCreditEntitlements(payment.id)"
      ),
    "dry-run mode must exit before any entitlement mutation"
  )

  const classReplacementStart = classCancellationSource.indexOf(
    'reason: "studio_class_cancellation_restore"'
  )
  const classReplacementEnd = classCancellationSource.indexOf(
    "replacementCreditsGranted += 1",
    classReplacementStart
  )
  const classReplacement = classCancellationSource.slice(
    classReplacementStart,
    classReplacementEnd
  )
  assert.match(
    classReplacement,
    /paymentId: booking\.paymentId/,
    "a studio-issued replacement credit must remain linked to the exact purchase"
  )
  assert.match(
    classReplacement,
    /originalPaymentId: booking\.paymentId[\s\S]*paymentLinkedCompensation: true/,
    "a later full cash refund must make the linked replacement credit ineligible"
  )
  assert.doesNotMatch(classReplacement, /independentReplacementCredit: true/)

  assert.match(
    futureReservationCleanupSource,
    /payment\?\.status !== "REFUNDED"[\s\S]*reason: "membership_future_booking"/,
    "full-refund cleanup must target only unpaid future membership reservations"
  )
  assert.match(
    futureReservationCleanupSource,
    /reason: "membership_future_booking_settled"[\s\S]*if \(settledDebit\) continue/,
    "cleanup must distinguish unpaid reservations from already-settled future bookings"
  )
  assert.match(
    futureReservationCleanupSource,
    /FOR UPDATE[\s\S]*currentPayment[\s\S]*currentPlan[\s\S]*currentPayment\?\.status !== "REFUNDED" \|\| !currentPlan/,
    "refund and plan eligibility must be re-checked after Booking locks are held"
  )
  const futureReservationCreateStart = bookingPlanSource.indexOf(
    "export async function createFutureMembershipBookingReservation"
  )
  const futureReservationCreateEnd = bookingPlanSource.indexOf(
    "async function settleFutureMembershipReservations",
    futureReservationCreateStart
  )
  const futureReservationCreate = bookingPlanSource.slice(
    futureReservationCreateStart,
    futureReservationCreateEnd
  )
  assert.match(
    futureReservationCreate,
    /ClientBookingPlan[\s\S]*FOR UPDATE[\s\S]*status: "active"[\s\S]*nextChargeAt: input\.reservation\.intervalStart[\s\S]*reason: "membership_future_booking"/,
    "future reservation creation must lock and re-check its plan before inserting the unpaid marker"
  )
  const exactRefundStart = refundSource.indexOf(
    "async function reconcileExactPaymentRefundAttempt"
  )
  const exactRefundEnd = refundSource.indexOf(
    "async function recordStripeRefundRequestError",
    exactRefundStart
  )
  const exactRefundReconciliation = refundSource.slice(exactRefundStart, exactRefundEnd)
  assert.match(
    exactRefundReconciliation,
    /const result = await db\.\$transaction[\s\S]*\}\)[\s\S]*finalizeFullyRefundedMembershipLifecycleForPayment\(result\.paymentId\)/,
    "provider subscriptions and future reservations must be cleaned only after the refund transaction commits"
  )
}

async function main() {
  await testFullRefundClosesEveryEntitlementIdempotently()
  await testSameOrLaterPaidCycleKeepsExactPlanActive()
  await testRefundedOrVoidGrantIsNeverRestored()
  await testPaymentLockedPlanSyncIsAtomicAndRefundAware()
  testRefundSafetyWiring()
  console.log("refunded payment credit safety checks passed")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
