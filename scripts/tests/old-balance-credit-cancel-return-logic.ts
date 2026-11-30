// An in-time cancel of a class booked with an old-balance credit (a stored
// count with no credit record, payment or membership behind it) gives the
// credit back exactly once, and the cancellation note says what happened.
// Seen on staging 29 Nov 2026: the credit was kept and the note said "restored".
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { resolveBookingCancellationOutcome } from "../../src/lib/cancellation-policy"
import {
  BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
  OLD_BALANCE_CREDIT_RETURN_SOURCE,
  reverseClientCreditDebitForBooking,
} from "../../src/lib/location-scoped-credits"
import { describeCancellationReason } from "../../src/lib/plain-words"

type Row = Record<string, unknown>
type Debit = {
  id: string
  delta: number
  reason: string
  locationId: string | null
  paymentId: string | null
  clientBookingPlanId: string | null
  clientCreditGrantId: string | null
}

const repoRoot = process.cwd()
const readSource = (path: string) => readFileSync(join(repoRoot, path), "utf8")

/** Just enough of a Prisma transaction for the reversal path, kept in memory. */
function fakeCreditStore(input: {
  debit: Debit
  locationBalance?: number
  clientCredits?: number
  grants?: Row[]
}) {
  const ledgers: Row[] = []
  const grants: Row[] = [...(input.grants || [])]
  const state = {
    locationBalance: input.locationBalance ?? 0,
    clientCredits: input.clientCredits ?? 0,
    advisoryLocks: 0,
  }
  const tx = {
    $queryRaw: async (query: { strings?: string[] }) => {
      if ((query.strings || []).join("").includes("pg_advisory_xact_lock")) state.advisoryLocks += 1
      return []
    },
    clientCreditLedger: {
      findFirst: async ({ where }: { where: Row }) =>
        where.reason === BOOKING_CREDIT_DEBIT_REVERSAL_REASON
          ? ledgers.find((row) => row.bookingId === where.bookingId && row.reason === where.reason) || null
          : input.debit,
      create: async ({ data }: { data: Row }) => {
        ledgers.push(data)
        return { id: `ledger_${ledgers.length}`, ...data }
      },
    },
    clientCreditGrant: {
      count: async ({ where }: { where: Row }) =>
        grants.filter(
          (grant) =>
            grant.clientId === where.clientId &&
            (!("locationId" in where) || grant.locationId === where.locationId)
        ).length,
      create: async ({ data }: { data: Row }) => {
        const grant = { id: `grant_new_${grants.length + 1}`, status: "ACTIVE", ...data }
        grants.push(grant)
        return { id: grant.id }
      },
      findMany: async () => [],
      aggregate: async () => ({
        _sum: {
          remainingCredits: grants
            .filter((grant) => grant.status === "ACTIVE")
            .reduce((sum, grant) => sum + Number(grant.remainingCredits || 0), 0),
        },
      }),
    },
    clientLocationCreditBalance: {
      findUnique: async () => ({ credits: state.locationBalance }),
      upsert: async ({ update }: { update: { credits: number | { increment?: number } } }) => {
        state.locationBalance =
          typeof update.credits === "number"
            ? update.credits
            : state.locationBalance + (update.credits.increment || 0)
        return { credits: state.locationBalance }
      },
    },
    client: {
      findFirst: async () => ({ credits: state.clientCredits }),
      update: async ({ data }: { data: { credits: number | { increment?: number } } }) => {
        state.clientCredits =
          typeof data.credits === "number"
            ? data.credits
            : state.clientCredits + (data.credits.increment || 0)
        return { credits: state.clientCredits }
      },
    },
    clientBookingPlan: {
      updateMany: async () => {
        throw new Error("an old-balance credit has no membership counter to change")
      },
    },
    payment: { findMany: async () => [] },
  }
  return {
    tx: tx as unknown as Parameters<typeof reverseClientCreditDebitForBooking>[0],
    ledgers,
    grants,
    state,
  }
}

const oldBalanceDebit = (overrides: Partial<Debit> = {}): Debit => ({
  id: "debit_old_balance",
  delta: -1,
  reason: "booking",
  locationId: "enniskillen",
  paymentId: null,
  clientBookingPlanId: null,
  clientCreditGrantId: null,
  ...overrides,
})

const cancel = (tx: Parameters<typeof reverseClientCreditDebitForBooking>[0], scoped = true, source = "client_cancellation") =>
  reverseClientCreditDebitForBooking(tx, {
    studio: { locationScopedCreditsEnabled: scoped },
    studioId: "studio_reformed",
    clientId: "client_old_balance",
    bookingId: "booking_old_balance",
    source,
    metadata: { cancellationType: "FREE" },
  })

// 1. Old balance, no credit records at that location (the staging case):
//    the credit goes back to the stored count, once.
async function testOldBalanceReturnsToStoredCount() {
  for (const source of ["client_cancellation", "mobile_client_cancellation"]) {
    const store = fakeCreditStore({ debit: oldBalanceDebit(), locationBalance: 0 })
    const first = await cancel(store.tx, true, source)
    assert.equal(first.kind, "REVERSED", `${source}: in-time cancel must give the old-balance credit back`)
    assert.equal(first.restoredAmount, 1)
    assert.equal(first.balanceAfter, 1)
    assert.equal(store.state.locationBalance, 1, "the stored count is back to what it was before booking")
    assert.equal(store.grants.length, 0, "no new credit record while the stored count is still the balance")
    assert.equal(store.ledgers.length, 1)
    assert.equal(store.ledgers[0].delta, 1)
    assert.equal(store.ledgers[0].reason, BOOKING_CREDIT_DEBIT_REVERSAL_REASON)
    assert.equal(store.ledgers[0].source, source)
    assert.equal((store.ledgers[0].metadata as Row).creditNotRestoredReason, undefined)
    assert.ok(store.state.advisoryLocks >= 1, "must take the same boundary lock as the spend path")

    // 4. Repeat cancel / retry: nothing more is given.
    const replay = await cancel(store.tx, true, source)
    assert.equal(replay.kind, "ALREADY_REVERSED")
    assert.equal(store.state.locationBalance, 1, "a retry must not give the credit twice")
    assert.equal(store.ledgers.length, 1)
  }
}

// 1b. A studio without per-location credits (Riverflow): the member's own count.
async function testOldBalanceWithoutLocationsReturnsToClientCount() {
  const store = fakeCreditStore({ debit: oldBalanceDebit({ locationId: null }), clientCredits: 2 })
  const result = await cancel(store.tx, false)
  assert.equal(result.kind, "REVERSED")
  assert.equal(store.state.clientCredits, 3)
  assert.equal(store.grants.length, 0)
}

// 1c. Credit records have appeared since booking (say the member bought a pack):
//     the stored count was turned into a "Legacy balance" record, so the credit
//     comes back as the same kind of record, with no payment and no expiry.
async function testOldBalanceAfterRecordsExistBecomesLegacyRecord() {
  const store = fakeCreditStore({
    debit: oldBalanceDebit(),
    locationBalance: 3,
    grants: [
      { id: "grant_pack", clientId: "client_old_balance", locationId: "enniskillen", status: "ACTIVE", remainingCredits: 3 },
    ],
  })
  const result = await cancel(store.tx)
  assert.equal(result.kind, "REVERSED")
  assert.equal(result.balanceAfter, 4)
  assert.equal(store.grants.length, 2)
  const returned = store.grants[1]
  assert.equal(returned.kind, "LEGACY")
  assert.equal(returned.totalCredits, 1)
  assert.equal(returned.remainingCredits, 1)
  assert.equal(returned.locationId, "enniskillen")
  assert.equal(returned.paymentId, undefined)
  assert.equal(returned.expiresAt, undefined)
  assert.equal(returned.source, OLD_BALANCE_CREDIT_RETURN_SOURCE)
  assert.equal(store.ledgers[0].clientCreditGrantId, returned.id)

  const replay = await cancel(store.tx)
  assert.equal(replay.kind, "ALREADY_REVERSED")
  assert.equal(store.grants.length, 2, "a retry must not create a second record")
}

// Unchanged: a debit tied to a payment or membership still waits for the studio.
async function testPaymentOrMembershipDebitStillFailsClosed() {
  for (const debit of [
    oldBalanceDebit({ paymentId: "payment_1" }),
    oldBalanceDebit({ clientBookingPlanId: "plan_1" }),
    oldBalanceDebit({ locationId: null }),
  ]) {
    const store = fakeCreditStore({ debit, locationBalance: 5 })
    const result = await cancel(store.tx)
    assert.equal(result.kind, "NOT_RESTORED")
    if (result.kind === "NOT_RESTORED") assert.equal(result.reason, "LEGACY_SCOPE_UNPROVABLE")
    assert.equal(store.state.locationBalance, 5)
    assert.equal(store.grants.length, 0)
    assert.equal(store.ledgers[0].delta, 0)
  }
}

// 3. Late cancel follows the studio's rule: no credit step runs at all.
function testLateCancelKeepsStudioRule() {
  const late = resolveBookingCancellationOutcome({
    hoursUntilClass: 2,
    nonRefundableCancellationHours: 12,
    paidAmount: 0,
    isCreditBooking: true,
  })
  assert.equal(late.shouldRestoreCredit, false)
  assert.equal(late.refundStatus, "CREDIT_FORFEITED")

  const inTime = resolveBookingCancellationOutcome({
    hoursUntilClass: 48,
    nonRefundableCancellationHours: 12,
    paidAmount: 0,
    isCreditBooking: true,
  })
  assert.equal(inTime.shouldRestoreCredit, true)
}

// The note: web and app cancels rewrite it once the credit step is known.
function testCancelRoutesWriteHonestNote() {
  for (const path of [
    "src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route.ts",
    "src/app/api/mobile/schedule/cancel/route.ts",
  ]) {
    const source = readSource(path)
    assert.match(
      source,
      /reverseClientCreditDebitForBooking[\s\S]*if \(creditNotRestoredReason \|\| expiredCreditReplaced\) \{[\s\S]*refundStatus: creditNotRestoredReason \? "CREDIT_FORFEITED" : undefined[\s\S]*tx\.booking\.update\(\{[\s\S]*cancellationReason: settledAudit[\s\S]*return \{\s*kind: "CANCELLED"/,
      `${path} must correct the note inside the same transaction, before returning`
    )
    assert.match(source, /`creditNotRestoredReason=\$\{input\.creditNotRestoredReason\}`/)
    assert.match(source, /"expiredCreditReplaced=true"/)
  }

  const kept = describeCancellationReason(
    "Client cancelled via mobile (FREE); hoursUntilClass=79.4; nonRefundableWindowHours=12; refundStatus=CREDIT_FORFEITED; refundAmount=0.00; creditBooking=true; creditNotRestoredReason=GRANT_REFUNDED_OR_VOID"
  )!
  assert.match(kept, /wasn't given back automatically/)
  assert.doesNotMatch(kept, /so the class credit was given back/)

  const replaced = describeCancellationReason(
    "Client cancelled (FREE); hoursUntilClass=30; refundStatus=CREDIT_RESTORED; refundAmount=0.00; creditBooking=true; expiredCreditReplaced=true"
  )!
  assert.match(replaced, /new credit was given that lasts 30 days/)

  const normal = describeCancellationReason(
    "Client cancelled (FREE); hoursUntilClass=30; refundStatus=CREDIT_RESTORED; refundAmount=0.00; creditBooking=true"
  )!
  assert.match(normal, /so the class credit was given back/)
}

async function run() {
  await testOldBalanceReturnsToStoredCount()
  await testOldBalanceWithoutLocationsReturnsToClientCount()
  await testOldBalanceAfterRecordsExistBecomesLegacyRecord()
  await testPaymentOrMembershipDebitStillFailsClosed()
  testLateCancelKeepsStudioRule()
  testCancelRoutesWriteHonestNote()
  console.log("Old-balance credit cancel return logic passed")
}

void run().catch((error) => {
  console.error(error)
  process.exit(1)
})
