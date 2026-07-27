import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  decrementClientCredits,
  type CreditGrantEligibilitySnapshot,
} from "../../src/lib/location-scoped-credits"

const repoRoot = process.cwd()

function readSource(path: string) {
  return readFileSync(join(repoRoot, path), "utf8")
}

type GrantOptions = {
  id: string
  remainingCredits: number
  paymentId?: string | null
  paymentStatus?: "SUCCEEDED" | "REFUNDED"
  clientBookingPlanId?: string | null
}

function grantSnapshot(options: GrantOptions): CreditGrantEligibilitySnapshot {
  const paymentId = options.paymentId ?? null
  return {
    id: options.id,
    kind: options.clientBookingPlanId ? "MEMBERSHIP" : "MANUAL",
    status: "ACTIVE",
    totalCredits: options.remainingCredits,
    remainingCredits: options.remainingCredits,
    startsAt: new Date("2026-01-01T00:00:00.000Z"),
    expiresAt: new Date("2027-01-01T00:00:00.000Z"),
    source: options.clientBookingPlanId ? "stripe" : "manual",
    metadata: null,
    studioId: "studio_1",
    studio: { locationScopedCreditsEnabled: true },
    clientId: "client_1",
    locationId: "location_1",
    paymentId,
    clientBookingPlanId: options.clientBookingPlanId || null,
    payment: paymentId
      ? {
          amount: 11_000,
          currency: "gbp",
          status: options.paymentStatus || "SUCCEEDED",
          refunds:
            options.paymentStatus === "REFUNDED"
              ? [{ amountMinor: 11_000, currency: "gbp", status: "SUCCEEDED" }]
              : [],
        }
      : null,
    ledger: [],
  } as CreditGrantEligibilitySnapshot
}

function bookingDebits(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    ledger: {
      reason: "booking",
      source: "client_booking",
      bookingId: `booking_${index + 1}`,
    },
  }))
}

async function testTwelveCreditsUseOneVerificationAndOneMutationPerSource() {
  const grant = grantSnapshot({
    id: "grant_membership",
    remainingCredits: 12,
    paymentId: "payment_membership",
    clientBookingPlanId: "plan_membership",
  })
  let evidenceReads = 0
  let rawLockCalls = 0
  let grantUpdateCalls = 0
  let balanceReadCalls = 0
  let balanceWriteCalls = 0
  let planUpdateCalls = 0
  let ledgerCreateManyCalls = 0
  let ledgerRows: Array<Record<string, unknown>> = []

  const tx = {
    $queryRaw: async () => {
      rawLockCalls += 1
      return rawLockCalls === 1
        ? [{ id: "payment_membership" }]
        : [{ id: "grant_membership" }]
    },
    clientCreditGrant: {
      findMany: async (args: { select: Record<string, unknown> }) => {
        if (Object.keys(args.select).length === 1) return [{ id: grant.id }]
        evidenceReads += 1
        return [{ ...grant }]
      },
      updateMany: async (args: {
        data: { remainingCredits: { decrement: number }; status?: string }
      }) => {
        grantUpdateCalls += 1
        assert.equal(args.data.remainingCredits.decrement, 12)
        assert.equal(args.data.status, "USED")
        return { count: 1 }
      },
      count: async () => 1,
    },
    clientLocationCreditBalance: {
      findUnique: async () => {
        balanceReadCalls += 1
        return { credits: 12 }
      },
      upsert: async (args: { update: { credits: number } }) => {
        balanceWriteCalls += 1
        assert.equal(args.update.credits, 0)
        return { credits: 0 }
      },
    },
    clientBookingPlan: {
      update: async (args: {
        where: { id: string }
        data: { creditsUsedInInterval: { increment: number } }
      }) => {
        planUpdateCalls += 1
        assert.equal(args.where.id, "plan_membership")
        assert.equal(args.data.creditsUsedInInterval.increment, 12)
        return { id: args.where.id }
      },
    },
    clientCreditLedger: {
      createMany: async (args: { data: Array<Record<string, unknown>> }) => {
        ledgerCreateManyCalls += 1
        ledgerRows = args.data
        return { count: args.data.length }
      },
    },
  } as unknown as Parameters<typeof decrementClientCredits>[0]

  const result = await decrementClientCredits(tx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    clientId: "client_1",
    locationId: "location_1",
    debits: bookingDebits(12),
  })

  assert.deepEqual(result, { ok: true, balanceAfter: 0 })
  assert.equal(evidenceReads, 2, "grant evidence should be read once before and once after locking")
  assert.equal(rawLockCalls, 2, "one Payment lock and one Grant lock should fund all 12 seats")
  assert.equal(grantUpdateCalls, 1)
  assert.equal(balanceReadCalls, 1)
  assert.equal(balanceWriteCalls, 1)
  assert.equal(planUpdateCalls, 1)
  assert.equal(ledgerCreateManyCalls, 1)
  assert.equal(ledgerRows.length, 12)
  assert.deepEqual(
    ledgerRows.map((row) => row.balanceAfter),
    [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
  )
  assert.ok(ledgerRows.every((row) => row.clientCreditGrantId === grant.id))
}

async function testInsufficientBatchDoesNotPartiallyMutate() {
  const grant = grantSnapshot({ id: "grant_7", remainingCredits: 7 })
  let writes = 0
  const tx = {
    clientCreditGrant: {
      findMany: async (args: { select: Record<string, unknown> }) =>
        Object.keys(args.select).length === 1 ? [{ id: grant.id }] : [{ ...grant }],
      count: async () => 1,
      updateMany: async () => {
        writes += 1
        return { count: 1 }
      },
    },
    clientCreditLedger: {
      createMany: async () => {
        writes += 1
        return { count: 0 }
      },
    },
  } as unknown as Parameters<typeof decrementClientCredits>[0]

  const result = await decrementClientCredits(tx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    clientId: "client_1",
    locationId: "location_1",
    debits: bookingDebits(8),
  })

  assert.deepEqual(result, { ok: false, balanceAfter: 0 })
  assert.equal(writes, 0, "an insufficient batch must not debit even one credit")
}

async function testRefundRaceFailsClosedBeforeAnyDebit() {
  const eligible = grantSnapshot({
    id: "grant_refund_race",
    remainingCredits: 4,
    paymentId: "payment_refund_race",
  })
  const refunded = grantSnapshot({
    id: eligible.id,
    remainingCredits: 4,
    paymentId: "payment_refund_race",
    paymentStatus: "REFUNDED",
  })
  let evidenceReads = 0
  let rawLockCalls = 0
  let writes = 0
  const tx = {
    $queryRaw: async () => {
      rawLockCalls += 1
      return rawLockCalls === 1
        ? [{ id: "payment_refund_race" }]
        : [{ id: eligible.id }]
    },
    clientCreditGrant: {
      findMany: async (args: { select: Record<string, unknown> }) => {
        if (Object.keys(args.select).length === 1) return [{ id: eligible.id }]
        evidenceReads += 1
        return [evidenceReads === 1 ? { ...eligible } : { ...refunded }]
      },
      count: async () => 1,
      updateMany: async () => {
        writes += 1
        return { count: 1 }
      },
    },
    clientCreditLedger: {
      createMany: async () => {
        writes += 1
        return { count: 0 }
      },
    },
  } as unknown as Parameters<typeof decrementClientCredits>[0]

  const result = await decrementClientCredits(tx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    clientId: "client_1",
    locationId: "location_1",
    debits: bookingDebits(4),
  })

  assert.deepEqual(result, { ok: false, balanceAfter: 0 })
  assert.equal(rawLockCalls, 2)
  assert.equal(writes, 0, "a refund race must fail before grants, balances, or ledgers change")
}

async function testExactAndGenericFundingStaySeparatedAcrossGrants() {
  const first = grantSnapshot({ id: "grant_first", remainingCredits: 2 })
  const exact = grantSnapshot({
    id: "grant_exact",
    remainingCredits: 3,
    clientBookingPlanId: "plan_exact",
  })
  const grantUpdates: Array<{ id: string; count: number; status?: string }> = []
  let ledgerRows: Array<Record<string, unknown>> = []
  const tx = {
    $queryRaw: async () => [{ id: first.id }, { id: exact.id }],
    clientCreditGrant: {
      findMany: async (args: { select: Record<string, unknown> }) =>
        Object.keys(args.select).length === 1
          ? [{ id: first.id }, { id: exact.id }]
          : [{ ...first }, { ...exact }],
      updateMany: async (args: {
        where: { id: string }
        data: { remainingCredits: { decrement: number }; status?: string }
      }) => {
        grantUpdates.push({
          id: args.where.id,
          count: args.data.remainingCredits.decrement,
          status: args.data.status,
        })
        return { count: 1 }
      },
      count: async () => 2,
    },
    clientLocationCreditBalance: {
      findUnique: async () => ({ credits: 5 }),
      upsert: async () => ({ credits: 2 }),
    },
    clientBookingPlan: {
      update: async () => ({ id: "plan_exact" }),
    },
    clientCreditLedger: {
      createMany: async (args: { data: Array<Record<string, unknown>> }) => {
        ledgerRows = args.data
        return { count: args.data.length }
      },
    },
  } as unknown as Parameters<typeof decrementClientCredits>[0]

  const result = await decrementClientCredits(tx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    clientId: "client_1",
    locationId: "location_1",
    excludedGrantIds: [exact.id],
    debits: [
      { grantId: exact.id, ledger: { reason: "planned", bookingId: "booking_exact" } },
      { ledger: { reason: "booking", bookingId: "booking_generic_1" } },
      { ledger: { reason: "booking", bookingId: "booking_generic_2" } },
    ],
  })

  assert.deepEqual(result, { ok: true, balanceAfter: 2 })
  assert.deepEqual(grantUpdates, [
    { id: exact.id, count: 1, status: undefined },
    { id: first.id, count: 2, status: "USED" },
  ])
  assert.deepEqual(
    ledgerRows.map((row) => row.clientCreditGrantId),
    [exact.id, first.id, first.id]
  )
  assert.deepEqual(ledgerRows.map((row) => row.balanceAfter), [4, 3, 2])
}

function testGroupedCallersUseTheAtomicBatchPath() {
  for (const path of [
    "src/app/api/booking/[subdomain]/book/route.ts",
    "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
    "src/lib/staff-class-booking.ts",
    "src/lib/booking-payment-settlement.ts",
  ]) {
    assert.match(readSource(path), /decrementClientCredits\(tx,/)
  }
  const publicBooking = readSource("src/app/api/booking/[subdomain]/book/route.ts")
  assert.doesNotMatch(
    publicBooking,
    /for \(const booking of bookings\)[\s\S]{0,900}decrementClientCredit\(tx,/,
    "public grouped checkout must not re-run credit verification per seat"
  )

  for (const path of [
    "src/app/api/booking/[subdomain]/book/route.ts",
    "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
    "src/lib/staff-class-booking.ts",
  ]) {
    const source = readSource(path)
    assert.match(source, /scheduleAutomationJobsForBookingsCreated\(/)
    assert.doesNotMatch(
      source,
      /for \(const [^)]+ of [^)]+\)[\s\S]{0,300}scheduleAutomationJobsForBookingCreated\(/,
      `${path} must not fan out one concurrent automation workload per seat`
    )
  }

  const automationJobs = readSource("src/lib/automation-jobs.ts")
  assert.match(
    automationJobs,
    /loadBookingsForAutomation\(uniqueBookingIds\)/,
    "grouped automation scheduling must load all seat bookings together"
  )
  assert.match(
    automationJobs,
    /bookingCreatedAutomationQueue\.then\(\(\) =>\s*scheduleAutomationJobsForBookingsCreatedNow\(bookingIds\)/,
    "overlapping grouped automation work must remain serialized per serverless instance"
  )
  assert.doesNotMatch(
    automationJobs,
    /for \(const bookingId of uniqueBookingIds\)[\s\S]{0,200}scheduleAutomationJobsForBookingCreated\(bookingId\)/,
    "grouped automation scheduling must not repeat the full scheduler per seat"
  )
}

async function main() {
  await testTwelveCreditsUseOneVerificationAndOneMutationPerSource()
  await testInsufficientBatchDoesNotPartiallyMutate()
  await testRefundRaceFailsClosedBeforeAnyDebit()
  await testExactAndGenericFundingStaySeparatedAcrossGrants()
  testGroupedCallersUseTheAtomicBatchPath()
  console.log("booking credit batch tests passed")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
