import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { classifyBookingFunding } from "../../src/lib/cancellation-policy"
import {
  BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
  DIRECT_PAYMENT_CANCELLATION_CREDIT_REASON,
  grantDirectPaymentCancellationCredit,
  reverseClientCreditDebitForBooking,
} from "../../src/lib/location-scoped-credits"

const repoRoot = process.cwd()

function readSource(path: string) {
  return readFileSync(join(repoRoot, path), "utf8")
}

function testFundingClassification() {
  const paidPackBooking = classifyBookingFunding({
    paymentId: "payment_pack",
    hasPaymentRecord: true,
    paidAmount: 120,
    creditLedger: [{ delta: -1, reason: "pack_booking" }],
  })
  assert.equal(paidPackBooking.kind, "CREDIT_DEBIT")
  assert.equal(paidPackBooking.hasLinkedPayment, true)
  assert.equal(paidPackBooking.isCreditFundedBooking, true)
  assert.equal(paidPackBooking.hasSpentCreditLedger, true)

  const paidMembershipBooking = classifyBookingFunding({
    paymentId: "payment_membership",
    hasPaymentRecord: true,
    paidAmount: 90,
    creditLedger: [{ delta: -1, reason: "membership_booking" }],
  })
  assert.equal(paidMembershipBooking.kind, "CREDIT_DEBIT")
  assert.equal(paidMembershipBooking.isCreditFundedBooking, true)

  const directCardBooking = classifyBookingFunding({
    paymentId: "payment_direct",
    hasPaymentRecord: true,
    paidAmount: 25,
    creditLedger: [],
  })
  assert.equal(directCardBooking.kind, "DIRECT_PAYMENT")
  assert.equal(directCardBooking.isCreditFundedBooking, false)

  const legacyImportedCreditBooking = classifyBookingFunding({
    paidAmount: 25,
    creditLedger: [],
  })
  assert.equal(legacyImportedCreditBooking.kind, "LEGACY_IMPORTED_CREDIT")
  assert.equal(legacyImportedCreditBooking.hasLinkedPayment, false)
  assert.equal(legacyImportedCreditBooking.isCreditFundedBooking, true)

  const futureMembershipReservation = classifyBookingFunding({
    paidAmount: 25,
    creditLedger: [{ delta: 0, reason: "membership_future_booking" }],
  })
  assert.equal(futureMembershipReservation.kind, "FUTURE_CREDIT_RESERVATION")
  assert.equal(futureMembershipReservation.isUnsettledFutureCreditReservation, true)

  const settledMembershipReservation = classifyBookingFunding({
    paymentId: "payment_settlement",
    creditLedger: [
      { delta: 0, reason: "membership_future_booking" },
      { delta: -1, reason: "membership_future_booking_settled" },
    ],
  })
  assert.equal(settledMembershipReservation.kind, "CREDIT_DEBIT")
  assert.equal(settledMembershipReservation.isUnsettledFutureCreditReservation, false)
}

async function testExactGrantDebitReversal() {
  const originalExpiry = new Date("2027-02-01T00:00:00.000Z")
  const debit = {
    id: "ledger_debit",
    delta: -1,
    reason: "pack_booking",
    locationId: "location_original",
    paymentId: "payment_pack",
    clientBookingPlanId: "plan_original",
    clientCreditGrantId: "grant_original",
  }
  const grant = {
    id: "grant_original",
    kind: "PACK",
    status: "ACTIVE",
    totalCredits: 4,
    remainingCredits: 3,
    startsAt: new Date("2026-06-01T00:00:00.000Z"),
    expiresAt: originalExpiry,
    source: "pack_purchase",
    metadata: null,
    studioId: "studio_1",
    clientId: "client_1",
    locationId: "location_original",
    paymentId: "payment_pack",
    clientBookingPlanId: "plan_original",
    payment: {
      amount: 10_000,
      currency: "gbp",
      status: "SUCCEEDED",
      refunds: [],
    },
    ledger: [],
  }
  const reversalLedgers: Array<Record<string, unknown>> = []
  let fastBalance = 3
  let creditsUsedInInterval = 2
  let grantCreateCalls = 0
  let ledgerCreateCalls = 0

  const tx = {
    $queryRaw: async () => [],
    clientCreditLedger: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        if (where.reason === BOOKING_CREDIT_DEBIT_REVERSAL_REASON) {
          const reversalLedger = reversalLedgers[0]
          return reversalLedger
            ? {
                delta: reversalLedger.delta,
                balanceAfter: reversalLedger.balanceAfter,
                clientCreditGrantId: reversalLedger.clientCreditGrantId,
              }
            : null
        }
        return debit
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        ledgerCreateCalls += 1
        reversalLedgers.push(data)
        return { id: "ledger_reversal", ...data }
      },
    },
    clientCreditGrant: {
      findMany: async () => [{ ...grant }],
      update: async ({
        where,
        data,
      }: {
        where: { id: string }
        data: { remainingCredits: { increment: number }; status: string }
      }) => {
        assert.equal(where.id, "grant_original")
        grant.remainingCredits += data.remainingCredits.increment
        grant.status = data.status
        return { ...grant }
      },
      aggregate: async () => ({ _sum: { remainingCredits: grant.remainingCredits } }),
      create: async () => {
        grantCreateCalls += 1
        throw new Error("A reversal must not mint a replacement grant")
      },
    },
    clientLocationCreditBalance: {
      upsert: async ({
        update,
      }: {
        update: { credits: number | { increment?: number } }
      }) => {
        if (typeof update.credits === "number") {
          fastBalance = update.credits
        } else if (update.credits?.increment) {
          fastBalance += update.credits.increment
        }
        return { credits: fastBalance }
      },
    },
    clientBookingPlan: {
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string }
        data: { creditsUsedInInterval: { decrement: number } }
      }) => {
        assert.equal(where.id, "plan_original")
        creditsUsedInInterval -= data.creditsUsedInInterval.decrement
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
    studioId: "studio_1",
    clientId: "client_1",
    bookingId: "booking_1",
    source: "staff_cancellation_test",
    now: new Date("2026-07-12T12:00:00.000Z"),
    metadata: { actorUserId: "owner_1" },
  })

  assert.equal(first.kind, "REVERSED")
  assert.equal(first.grantId, "grant_original")
  assert.equal(first.restoredAmount, 1)
  assert.equal(grant.remainingCredits, 4)
  assert.equal(grant.status, "ACTIVE")
  assert.equal(grant.expiresAt, originalExpiry)
  assert.equal(fastBalance, 4)
  assert.equal(creditsUsedInInterval, 1)
  assert.equal(grantCreateCalls, 0)
  assert.equal(ledgerCreateCalls, 1)
  const reversalLedger = reversalLedgers[0]
  assert.equal(reversalLedger.reason, BOOKING_CREDIT_DEBIT_REVERSAL_REASON)
  assert.equal(reversalLedger.locationId, "location_original")
  assert.equal(reversalLedger.paymentId, "payment_pack")
  assert.equal(reversalLedger.clientBookingPlanId, "plan_original")
  assert.equal(reversalLedger.clientCreditGrantId, "grant_original")
  assert.equal(
    (reversalLedger.metadata as Record<string, unknown>).reversalOfLedgerId,
    "ledger_debit"
  )

  const second = await reverseClientCreditDebitForBooking(creditTx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    clientId: "client_1",
    bookingId: "booking_1",
    source: "duplicate_cancellation_test",
  })

  assert.equal(second.kind, "ALREADY_REVERSED")
  assert.equal(grant.remainingCredits, 4)
  assert.equal(creditsUsedInInterval, 1)
  assert.equal(ledgerCreateCalls, 1)
}

async function testLegacyDebitReversalFailsClosedWithoutMigratingCache() {
  const debit = {
    id: "legacy_debit",
    delta: -1,
    reason: "legacy_membership_booking",
    locationId: "enniskillen",
    paymentId: "booking_checkout_payment",
    clientBookingPlanId: "legacy_plan",
    clientCreditGrantId: null,
  }
  const reversals: Array<Record<string, unknown>> = []
  let grantCreates = 0
  let planUsageUpdates = 0
  const unrelatedCachedBalance = 7

  const tx = {
    $queryRaw: async () => [],
    clientCreditLedger: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        where.reason === BOOKING_CREDIT_DEBIT_REVERSAL_REASON
          ? reversals[0] || null
          : debit,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        reversals.push(data)
        return { id: "legacy_reversal", ...data }
      },
    },
    clientCreditGrant: {
      findMany: async () => [],
      count: async () => 0,
      create: async () => {
        grantCreates += 1
        return { id: "must_not_exist" }
      },
      aggregate: async () => ({ _sum: { remainingCredits: 0 } }),
    },
    clientLocationCreditBalance: {
      findUnique: async () => ({ credits: unrelatedCachedBalance }),
    },
    client: {},
    clientBookingPlan: {
      updateMany: async () => {
        planUsageUpdates += 1
        return { count: 1 }
      },
    },
    payment: { findMany: async () => [] },
  }

  const creditTx = tx as unknown as Parameters<typeof reverseClientCreditDebitForBooking>[0]
  const first = await reverseClientCreditDebitForBooking(creditTx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "reformed",
    clientId: "client_legacy",
    bookingId: "booking_legacy",
    source: "client_cancellation",
  })

  assert.equal(first.kind, "NOT_RESTORED")
  if (first.kind === "NOT_RESTORED") {
    assert.equal(first.reason, "LEGACY_SCOPE_UNPROVABLE")
  }
  assert.equal(first.restoredAmount, 0)
  assert.equal(first.balanceAfter, unrelatedCachedBalance)
  assert.equal(grantCreates, 0, "unrelated cached value must never become a new grant")
  assert.equal(planUsageUpdates, 0)
  assert.equal(reversals[0]?.delta, 0)
  assert.equal(
    (reversals[0]?.metadata as Record<string, unknown>).creditNotRestoredReason,
    "LEGACY_SCOPE_UNPROVABLE"
  )

  const replay = await reverseClientCreditDebitForBooking(creditTx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "reformed",
    clientId: "client_legacy",
    bookingId: "booking_legacy",
    source: "client_cancellation",
  })
  assert.equal(replay.kind, "NOT_RESTORED")
  if (replay.kind === "NOT_RESTORED") assert.equal(replay.alreadyRecorded, true)
}

async function testLegacyDebitWithoutLocationFailsClosed() {
  const debit = {
    id: "unscoped_legacy_debit",
    delta: -1,
    reason: "legacy_booking",
    locationId: null,
    paymentId: null,
    clientBookingPlanId: null,
    clientCreditGrantId: null,
  }
  const reversals: Array<Record<string, unknown>> = []
  let grantCreates = 0
  const tx = {
    $queryRaw: async () => [],
    clientCreditLedger: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        where.reason === BOOKING_CREDIT_DEBIT_REVERSAL_REASON ? reversals[0] || null : debit,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        reversals.push(data)
        return data
      },
    },
    clientCreditGrant: {
      create: async () => {
        grantCreates += 1
        return { id: "must_not_exist" }
      },
    },
    clientLocationCreditBalance: {},
    client: {},
    clientBookingPlan: {},
  }

  const result = await reverseClientCreditDebitForBooking(
    tx as unknown as Parameters<typeof reverseClientCreditDebitForBooking>[0],
    {
      studio: { locationScopedCreditsEnabled: true },
      studioId: "reformed",
      clientId: "client_unscoped",
      bookingId: "booking_unscoped",
      source: "client_cancellation",
    }
  )
  assert.equal(result.kind, "NOT_RESTORED")
  if (result.kind === "NOT_RESTORED") {
    assert.equal(result.reason, "LEGACY_SCOPE_UNPROVABLE")
  }
  assert.equal(result.restoredAmount, 0)
  assert.equal(grantCreates, 0)
  assert.equal(reversals[0]?.delta, 0)
}

async function testDirectPaymentCancellationCreditIsPaymentLinkedAndIdempotent() {
  const ledgers: Array<Record<string, unknown>> = []
  const grants: Array<Record<string, unknown>> = []
  let cachedBalance = 2
  const tx = {
    $queryRaw: async () => [],
    clientCreditLedger: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        ledgers.find(
          (ledger) =>
            ledger.bookingId === where.bookingId &&
            ledger.paymentId === where.paymentId &&
            ledger.reason === where.reason
        ) || null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        ledgers.push(data)
        return { id: `ledger_${ledgers.length}`, ...data }
      },
    },
    clientCreditGrant: {
      count: async () => 1,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const grant = { id: `grant_${grants.length + 1}`, ...data }
        grants.push(grant)
        return { id: grant.id }
      },
      findMany: async () => [],
      aggregate: async () => ({ _sum: { remainingCredits: 3 } }),
    },
    clientLocationCreditBalance: {
      upsert: async ({ update }: { update: { credits: number | { increment: number } } }) => {
        cachedBalance =
          typeof update.credits === "number"
            ? update.credits
            : cachedBalance + update.credits.increment
        return { credits: cachedBalance }
      },
    },
    client: {},
    clientBookingPlan: {},
    payment: { findMany: async () => [] },
  }

  const creditTx = tx as unknown as Parameters<
    typeof grantDirectPaymentCancellationCredit
  >[0]
  const first = await grantDirectPaymentCancellationCredit(creditTx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    clientId: "client_1",
    bookingId: "booking_cash",
    paymentId: "payment_cash",
    locationId: "location_1",
    currency: "gbp",
    source: "client_cancellation",
    now: new Date("2026-07-30T12:00:00.000Z"),
  })

  assert.equal(first.kind, "GRANTED")
  assert.equal(grants.length, 1)
  assert.equal(grants[0]?.paymentId, "payment_cash")
  assert.equal(grants[0]?.locationId, "location_1")
  assert.equal(grants[0]?.kind, "REFUND")
  assert.equal(grants[0]?.totalCredits, 1)
  assert.equal(ledgers.length, 1)
  assert.equal(ledgers[0]?.reason, DIRECT_PAYMENT_CANCELLATION_CREDIT_REASON)
  assert.equal(ledgers[0]?.paymentId, "payment_cash")
  assert.equal(ledgers[0]?.bookingId, "booking_cash")

  const replay = await grantDirectPaymentCancellationCredit(creditTx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "studio_1",
    clientId: "client_1",
    bookingId: "booking_cash",
    paymentId: "payment_cash",
    locationId: "location_1",
    currency: "gbp",
    source: "mobile_client_cancellation",
  })
  assert.equal(replay.kind, "ALREADY_GRANTED")
  assert.equal(grants.length, 1)
  assert.equal(ledgers.length, 1)
}

function testCancellationWiring() {
  const staffCancellation = readSource("src/lib/staff-booking-cancellation.ts")
  assert.match(staffCancellation, /classifyBookingFunding/)
  assert.match(
    staffCancellation,
    /await lockClassSession\(tx, input\.classSessionId\)[\s\S]*FOR UPDATE[\s\S]*const booking = await tx\.booking\.findFirst/,
    "staff cancellation must lock and then re-read the booking in its transaction"
  )
  assert.match(
    staffCancellation,
    /if \(funding\.hasSpentCreditLedger && shouldRestoreCredit\)[\s\S]*reverseClientCreditDebitForBooking/
  )
  assert.doesNotMatch(
    staffCancellation,
    /hasRestorableCreditForUntrackedBooking|grantClientCredits/,
    "staff cancellation must not infer lineage or mint a detached replacement credit"
  )
  assert.match(
    staffCancellation,
    /const shouldRestoreCredit =[\s\S]*funding\.hasSpentCreditLedger/,
    "staff cancellation should restore only an exact recorded debit"
  )
  assert.match(
    staffCancellation,
    /if \(transactionResult\.newlyCancelled[\s\S]*scheduleAutomationJobsForBookingCancelled/,
    "staff cancellation replays must not schedule duplicate automation"
  )
  assert.doesNotMatch(staffCancellation, /getStripe|stripe\.refunds/)
  assert.match(
    staffCancellation,
    /source: "BOOKING_CANCELLATION"[\s\S]*REFUND_IN_PROGRESS/,
    "staff cancellation must not race an in-flight client refund"
  )
  assert.match(
    staffCancellation,
    /clientRefundClaim\?\.status === "SUCCEEDED"[\s\S]*finalizeSucceededBookingCancellationRefund/,
    "staff cancellation must delegate an exact succeeded client refund to the shared finalizer"
  )
  assert.match(
    staffCancellation,
    /\}, \{ maxWait: 10_000, timeout: 30_000 \}\)/,
    "staff cancellation must allow its safety checks to outlive Prisma's five-second default"
  )

  const classCancellation = readSource("src/lib/class-session-cancellation.ts")
  assert.match(classCancellation, /classifyBookingFunding/)
  assert.match(
    classCancellation,
    /orderedClassSessionIds[\s\S]*await lockClassSession\(tx, classSessionId\)[\s\S]*ORDER BY id[\s\S]*FOR UPDATE[\s\S]*tx\.classSession\.findMany/,
    "whole-class cancellation must lock sessions/bookings before its authoritative re-read"
  )
  assert.match(classCancellation, /\{ delta: \{ lt: 0 \} \}/)
  assert.match(classCancellation, /\{ reason: "membership_future_booking" \}/)
  assert.match(
    classCancellation,
    /if \(funding\.hasSpentCreditLedger\)[\s\S]*reverseClientCreditDebitForBooking[\s\S]*else if \(/
  )
  assert.match(
    classCancellation,
    /!funding\.isUnsettledFutureCreditReservation[\s\S]*shouldGrantReplacementCredit\(booking, eligibleDirectPaymentIds\)/
  )
  assert.match(
    classCancellation,
    /directPaymentIds[\s\S]*\.sort\(\)[\s\S]*SELECT id FROM "Payment"[\s\S]*FOR UPDATE[\s\S]*isCreditPaymentSnapshotEligible/,
    "whole-class compensation must lock and revalidate exact payments before granting credit"
  )
  assert.match(
    classCancellation,
    /paymentId: booking\.paymentId[\s\S]*paymentLinkedCompensation: true/,
    "whole-class replacement credit must stay linked to the exact payment so a later refund revokes it"
  )
  assert.match(
    classCancellation,
    /const cancelled = await tx\.booking\.updateMany[\s\S]*if \(cancelled\.count !== 1\) continue[\s\S]*notifiableBookings\.push/,
    "only bookings newly transitioned to CANCELLED may be compensated or notified"
  )
  assert.match(
    classCancellation,
    /const cancelled = await tx\.waitlist\.updateMany[\s\S]*if \(cancelled\.count !== 1\) continue[\s\S]*notifiableWaitlists\.push/,
    "only waitlist rows newly transitioned to CANCELLED may be notified"
  )
  assert.match(
    classCancellation,
    /alreadyCancelled[\s\S]*notes: alreadyCancelled \? session\.notes/,
    "whole-class cancellation replays must not append duplicate audit markers"
  )

  const membershipPlans = readSource("src/lib/client-booking-plans.ts")
  const renewalLockCall = membershipPlans.indexOf(
    "await lockFutureMembershipReservationBookings",
    membershipPlans.indexOf("Cancellation locks Booking before touching its original credit grant")
  )
  const renewalGrantMutation = membershipPlans.indexOf(
    "await expireClientCreditGrants",
    renewalLockCall
  )
  assert.ok(
    renewalLockCall >= 0 && renewalGrantMutation > renewalLockCall,
    "membership renewal must lock reserved bookings before touching grants"
  )
  assert.match(
    membershipPlans,
    /lockedBookingIds[\s\S]*booking\.findMany[\s\S]*status: \{ not: "CANCELLED" \}[\s\S]*decrementClientCredits/,
    "future membership settlement must batch re-read the locked bookings before debiting credit"
  )
  assert.match(
    membershipPlans,
    /cancelFutureMembershipReservationBookings[\s\S]*bookingIds[\s\S]*\.sort\(\)[\s\S]*FOR UPDATE[\s\S]*const lockedReservations[\s\S]*reason: "membership_future_booking_settled"[\s\S]*reverseClientCreditDebitForBooking[\s\S]*const cancelled = await tx\.booking\.updateMany/,
    "future membership cancellation must lock and re-read bookings, reverse a committed settlement debit, then cancel"
  )
}

async function run() {
  testFundingClassification()
  await testExactGrantDebitReversal()
  await testLegacyDebitReversalFailsClosedWithoutMigratingCache()
  await testLegacyDebitWithoutLocationFailsClosed()
  await testDirectPaymentCancellationCreditIsPaymentLinkedAndIdempotent()
  testCancellationWiring()
  console.log("Cancellation credit funding logic passed")
}

void run()
