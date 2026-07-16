import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { classifyBookingFunding } from "../../src/lib/cancellation-policy"
import {
  BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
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
  const grant: {
    id: string
    status: string
    totalCredits: number
    remainingCredits: number
    expiresAt: Date
    locationId: string
    clientBookingPlanId: string
  } = {
    id: "grant_original",
    status: "ACTIVE",
    totalCredits: 4,
    remainingCredits: 3,
    expiresAt: originalExpiry,
    locationId: "location_original",
    clientBookingPlanId: "plan_original",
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
      findUnique: async () => ({ ...grant }),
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

async function testLegacyDebitReversalMaterializesVisibleGrantAuthority() {
  async function runCase(input: {
    grantHistory: number
    cachedBalance: number
    existingActiveCredits: number
  }) {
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
    let fastBalance = input.cachedBalance
    const createdGrants: Array<Record<string, unknown>> = []
    let planUsageUpdates = 0
    const authorityEvents: string[] = []

    const tx = {
      $queryRaw: async () => [],
      clientCreditLedger: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => {
          if (where.reason === BOOKING_CREDIT_DEBIT_REVERSAL_REASON) {
            return reversals[0] || null
          }
          return debit
        },
        create: async ({ data }: { data: Record<string, unknown> }) => {
          reversals.push(data)
          return { id: "legacy_reversal", ...data }
        },
      },
      clientCreditGrant: {
        count: async () => {
          authorityEvents.push("grant_history")
          return input.grantHistory
        },
        create: async ({ data }: { data: Record<string, unknown> }) => {
          authorityEvents.push("grant_create")
          createdGrants.push(data)
          return { id: "materialized_legacy_restore" }
        },
        aggregate: async () => {
          authorityEvents.push("grant_aggregate")
          return {
            _sum: {
              remainingCredits:
                input.existingActiveCredits +
                Number(createdGrants[0]?.remainingCredits || 0),
            },
          }
        },
      },
      clientLocationCreditBalance: {
        upsert: async ({
          update,
        }: {
          update: { credits: number | { increment: number } }
        }) => {
          if (typeof update.credits === "number") {
            authorityEvents.push("cache_reconcile")
            fastBalance = update.credits
          } else {
            authorityEvents.push("cache_lock")
            fastBalance += update.credits.increment
          }
          return { credits: fastBalance }
        },
      },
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
      studioId: "reformed",
      clientId: "client_legacy",
      bookingId: "booking_legacy",
      source: "client_cancellation",
      now: new Date("2026-07-13T12:00:00.000Z"),
    })

    assert.equal(first.kind, "REVERSED")
    assert.equal(first.restoredAmount, 1)
    assert.equal(first.grantId, "materialized_legacy_restore")
    const createdGrant = createdGrants[0]
    assert.ok(createdGrant)
    assert.equal(fastBalance, input.existingActiveCredits + Number(createdGrant.remainingCredits || 0))
    assert.equal(first.balanceAfter, fastBalance)
    assert.equal(createdGrant?.kind, "LEGACY")
    assert.equal(createdGrant?.paymentId, null, "a booking checkout payment must not own the restored credit")
    assert.equal(planUsageUpdates, 1)
    assert.equal(reversals[0]?.delta, 1)
    assert.equal(reversals[0]?.clientCreditGrantId, "materialized_legacy_restore")
    assert.deepEqual(
      authorityEvents,
      ["cache_lock", "grant_history", "grant_create", "grant_aggregate", "cache_reconcile"],
      "the cache authority row must be locked before testing history or creating the transition grant"
    )

    const replay = await reverseClientCreditDebitForBooking(creditTx, {
      studio: { locationScopedCreditsEnabled: true },
      studioId: "reformed",
      clientId: "client_legacy",
      bookingId: "booking_legacy",
      source: "client_cancellation",
    })
    assert.equal(replay.kind, "ALREADY_REVERSED")

    return createdGrant
  }

  const grantBackedRestore = await runCase({
    grantHistory: 1,
    cachedBalance: 7,
    existingActiveCredits: 3,
  })
  assert.equal(grantBackedRestore?.totalCredits, 1)
  assert.equal(grantBackedRestore?.clientBookingPlanId, "legacy_plan")
  assert.equal(
    (grantBackedRestore?.metadata as Record<string, unknown>).migratedLegacyCredits,
    undefined
  )

  const authorityTransition = await runCase({
    grantHistory: 0,
    cachedBalance: 2,
    existingActiveCredits: 0,
  })
  assert.equal(authorityTransition?.totalCredits, 3)
  assert.equal(authorityTransition?.clientBookingPlanId, null)
  assert.equal(
    (authorityTransition?.metadata as Record<string, unknown>).migratedLegacyCredits,
    2,
    "the authority transition must preserve every pre-existing cached credit"
  )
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
  assert.match(
    staffCancellation,
    /funding\.kind === "LEGACY_IMPORTED_CREDIT"[\s\S]*else if \(shouldRestoreCredit\)[\s\S]*grantClientCredits/,
    "staff cancellation must restore both legacy imported and untracked credit bookings"
  )
  assert.match(staffCancellation, /hasRestorableCreditForUntrackedBooking\(tx,/)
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
    /!funding\.isUnsettledFutureCreditReservation[\s\S]*shouldGrantReplacementCredit\(booking\)/
  )
  assert.match(classCancellation, /legacyImportedCredit: funding\.kind === "LEGACY_IMPORTED_CREDIT"/)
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
    /lockedBookingIds[\s\S]*booking\.findUnique[\s\S]*booking\.status === "CANCELLED"/,
    "future membership settlement must re-read a locked booking before debiting credit"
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
  await testLegacyDebitReversalMaterializesVisibleGrantAuthority()
  await testLegacyDebitWithoutLocationFailsClosed()
  testCancellationWiring()
  console.log("Cancellation credit funding logic passed")
}

void run()
