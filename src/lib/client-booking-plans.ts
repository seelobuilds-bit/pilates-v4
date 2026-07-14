import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resyncMembershipExpiringAutomationJobsForClient, scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"
import { resolveAccountScopedStripeCustomerId } from "@/lib/stripe-customer-logic"
import {
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntime,
  isStripeProcessorChargeEnabledForStudio,
  normalizeStripeProcessor,
  verifyStripeProcessorCanCharge,
  type StripeProcessor,
} from "@/lib/stripe-payment-processor"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  decrementClientCreditGrant,
  expireClientCreditGrants,
  getClientCreditBalance,
  grantClientCredits,
  reverseClientCreditDebitForBooking,
  usesLocationScopedCredits,
} from "@/lib/location-scoped-credits"
import { chargeRyftStoredPaymentMethod } from "@/lib/provider-off-session-payments"
import { revokeRyftStoredPaymentConsentLineage } from "@/lib/ryft-consent-service"
import { resolvePackAutoRenewAttempt } from "@/lib/pack-auto-renew-logic"
import {
  isBookingPlanRenewalAuthorized,
  refundCapturedRyftRebillingPayment,
} from "@/lib/ryft-rebilling-cancellation"

type MembershipBookingTx = Pick<
  Prisma.TransactionClient,
  "$queryRaw" | "booking" | "clientBookingPlan" | "clientCreditGrant" | "clientCreditLedger" | "clientLocationCreditBalance" | "client"
>

type BillingInterval = "week" | "month"

const MEMBERSHIP_REBILL_MAX_RETRIES = 5
const MEMBERSHIP_REBILL_RETRY_DELAY_DAYS = 1
const PACK_REBILL_RECONCILIATION_STALE_MS = 30 * 60 * 1_000

export type UpsertPackPlanInput = {
  studioId: string
  clientId: string
  classTypeName: string
  teacherName: string
  locationName: string
  creditsPerRenewal: number
  pricePerCycle: number
  currency: string
  stripePaymentMethodId?: string | null
  stripeConnectedAccountId?: string | null
  stripeCustomerId?: string | null
  stripeProcessor?: StripeProcessor
  paymentProvider: "STRIPE" | "RYFT"
  providerAccountScopeId: string | null
  providerCustomerId?: string | null
  providerPaymentMethodId?: string | null
  initialProviderPaymentId: string | null
  locationId?: string | null
  expiresAfterDays?: number | null
}

export type UpsertRecurringPlanInput = {
  studioId: string
  clientId: string
  classTypeName: string
  teacherName: string
  locationName: string
  pricePerCycle: number
  currency: string
  stripePaymentMethodId?: string | null
  stripeConnectedAccountId?: string | null
  stripeCustomerId?: string | null
  stripeProcessor?: StripeProcessor
  paymentProvider: "STRIPE" | "RYFT"
  providerAccountScopeId: string | null
  providerCustomerId?: string | null
  providerPaymentMethodId?: string | null
  initialProviderPaymentId: string | null
  nextChargeAt: Date | null
  locationId?: string | null
  title: string
  description: string
  billingInterval: BillingInterval
  billingIntervalCount: number
  creditsPerInterval: number
  currentIntervalStart: Date
  currentIntervalEnd: Date
}

function parseDisabledBillingStudios() {
  const configured = process.env.INTERNAL_REBILLING_DISABLED_STUDIOS
  const source = configured === undefined ? "reformed" : configured
  return new Set(
    source
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  )
}

function resolveInternalRebillingAccess(studio: { id: string; subdomain?: string | null }) {
  if (process.env.INTERNAL_REBILLING_ENABLED !== "true") {
    return { ok: false as const, reason: "internal_rebilling_disabled" as const }
  }

  const disabledStudios = parseDisabledBillingStudios()
  if (disabledStudios.has(studio.id.toLowerCase()) || (studio.subdomain && disabledStudios.has(studio.subdomain.toLowerCase()))) {
    return { ok: false as const, reason: "studio_rebilling_disabled" as const }
  }

  return { ok: true as const }
}

function addBillingInterval(start: Date, interval: string | null | undefined, count: number | null | undefined) {
  const next = new Date(start)
  const intervalCount = Number.isFinite(Number(count)) && Number(count) > 0 ? Math.round(Number(count)) : 1
  if (interval === "month") {
    next.setMonth(next.getMonth() + intervalCount)
    return next
  }
  next.setDate(next.getDate() + intervalCount * 7)
  return next
}

function addDays(start: Date, days: number | null | undefined) {
  if (!days || !Number.isFinite(days) || days <= 0) return null
  const next = new Date(start)
  next.setDate(next.getDate() + Math.round(days))
  return next
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

type MembershipRebillingState = {
  intervalStart: string
  failedAttempts: number
  firstFailedAt: string
  lastFailedAt: string
  nextRetryAt: string | null
  finalFailureAt?: string | null
  lastFailureMessage?: string | null
}

export type MembershipPauseState = {
  intervalStart: string
  intervalEnd: string
  requestedAt: string
  periodOffset: number
  reason?: string | null
}

export function readMembershipPauseState(metadata: Prisma.JsonValue | null | undefined): MembershipPauseState | null {
  if (!isRecord(metadata) || !isRecord(metadata.membershipPause)) return null
  const state = metadata.membershipPause
  const intervalStart = typeof state.intervalStart === "string" ? state.intervalStart : null
  const intervalEnd = typeof state.intervalEnd === "string" ? state.intervalEnd : null
  if (!intervalStart || !intervalEnd) return null

  const intervalStartDate = new Date(intervalStart)
  const intervalEndDate = new Date(intervalEnd)
  if (Number.isNaN(intervalStartDate.getTime()) || Number.isNaN(intervalEndDate.getTime())) return null
  if (intervalEndDate <= intervalStartDate) return null

  const periodOffset = Number(state.periodOffset)
  return {
    intervalStart,
    intervalEnd,
    requestedAt: typeof state.requestedAt === "string" ? state.requestedAt : new Date(0).toISOString(),
    periodOffset: Number.isFinite(periodOffset) && periodOffset >= 0 ? Math.trunc(periodOffset) : 0,
    reason: typeof state.reason === "string" ? state.reason : null,
  }
}

function mergeMembershipPauseState(
  metadata: Prisma.JsonValue | null | undefined,
  state: MembershipPauseState | null
): Prisma.InputJsonValue {
  const base = isRecord(metadata) ? { ...metadata } : {}
  if (!state) {
    delete base.membershipPause
    return base as Prisma.InputJsonObject
  }
  return {
    ...base,
    membershipPause: state,
  } as Prisma.InputJsonObject
}

function isPauseForInterval(state: MembershipPauseState | null, intervalStart: Date, intervalEnd: Date) {
  if (!state) return false
  return new Date(state.intervalStart).getTime() === intervalStart.getTime() &&
    new Date(state.intervalEnd).getTime() === intervalEnd.getTime()
}

function readMembershipRebillingState(
  metadata: Prisma.JsonValue | null | undefined,
  intervalStart: Date
): MembershipRebillingState | null {
  if (!isRecord(metadata) || !isRecord(metadata.membershipRebilling)) return null
  const state = metadata.membershipRebilling
  const stateIntervalStart = typeof state.intervalStart === "string" ? state.intervalStart : null
  if (stateIntervalStart !== intervalStart.toISOString()) return null

  const failedAttempts = Number(state.failedAttempts)
  return {
    intervalStart: stateIntervalStart,
    failedAttempts: Number.isFinite(failedAttempts) && failedAttempts > 0 ? Math.trunc(failedAttempts) : 0,
    firstFailedAt: typeof state.firstFailedAt === "string" ? state.firstFailedAt : new Date(0).toISOString(),
    lastFailedAt: typeof state.lastFailedAt === "string" ? state.lastFailedAt : new Date(0).toISOString(),
    nextRetryAt: typeof state.nextRetryAt === "string" ? state.nextRetryAt : null,
    finalFailureAt: typeof state.finalFailureAt === "string" ? state.finalFailureAt : null,
    lastFailureMessage: typeof state.lastFailureMessage === "string" ? state.lastFailureMessage : null,
  }
}

function mergeMembershipRebillingState(
  metadata: Prisma.JsonValue | null | undefined,
  state: MembershipRebillingState | null
): Prisma.InputJsonValue {
  const base = isRecord(metadata) ? { ...metadata } : {}
  if (!state) {
    delete base.membershipRebilling
    return base as Prisma.InputJsonObject
  }
  return {
    ...base,
    membershipRebilling: state,
  } as Prisma.InputJsonObject
}

export function resolveMembershipRebillingAttempt(input: {
  metadata?: Prisma.JsonValue | null
  intervalStart: Date
  now: Date
}) {
  const state = readMembershipRebillingState(input.metadata, input.intervalStart)
  const failedAttempts = state?.failedAttempts || 0
  return {
    attemptNumber: failedAttempts + 1,
    failedAttempts,
    retriesRemainingBeforeAttempt: Math.max(0, MEMBERSHIP_REBILL_MAX_RETRIES - failedAttempts),
    isRetry: failedAttempts > 0,
    isFinalRetryAttempt: failedAttempts >= MEMBERSHIP_REBILL_MAX_RETRIES,
    nextRetryAt: state?.nextRetryAt ? new Date(state.nextRetryAt) : input.now,
    state,
  }
}

export function isMembershipRebillingDue(input: {
  status: string
  nextChargeAt: Date | null
  currentIntervalStart?: Date | null
  currentIntervalEnd?: Date | null
  failedBillingAt?: Date | null
  lastBillingAttemptAt?: Date | null
  metadata?: Prisma.JsonValue | null
  now: Date
  staleBillingCutoff: Date
  pendingRetryCutoff?: Date
}) {
  if (input.status === "active") return Boolean(input.nextChargeAt && input.nextChargeAt <= input.now)
  if (input.status === "billing") {
    if (!input.nextChargeAt || input.nextChargeAt > input.now) return false
    return !input.lastBillingAttemptAt || input.lastBillingAttemptAt < input.staleBillingCutoff
  }
  if (input.status !== "pending_payment") return false

  const intervalStart = input.currentIntervalStart || input.failedBillingAt || input.nextChargeAt
  if (!intervalStart || intervalStart > input.now) return false
  if (input.pendingRetryCutoff && input.lastBillingAttemptAt && input.lastBillingAttemptAt > input.pendingRetryCutoff) {
    return false
  }

  const attempt = resolveMembershipRebillingAttempt({
    metadata: input.metadata,
    intervalStart,
    now: input.now,
  })
  if (attempt.failedAttempts <= 0) return true
  if (attempt.failedAttempts > MEMBERSHIP_REBILL_MAX_RETRIES) return false
  return attempt.nextRetryAt <= input.now
}

function resolveMembershipBillingAttemptInterval(plan: {
  status: string
  nextChargeAt: Date | null
  currentIntervalStart: Date | null
  currentIntervalEnd: Date | null
  failedBillingAt: Date | null
  billingInterval: string | null
  billingIntervalCount: number | null
}) {
  const intervalStart =
    plan.status === "pending_payment"
      ? plan.currentIntervalStart || plan.failedBillingAt || plan.nextChargeAt
      : plan.nextChargeAt
  if (!intervalStart) return null

  const intervalEnd =
    plan.status === "pending_payment" && plan.currentIntervalEnd
      ? plan.currentIntervalEnd
      : plan.billingInterval && plan.billingIntervalCount
        ? addBillingInterval(intervalStart, plan.billingInterval, plan.billingIntervalCount)
        : null

  return { intervalStart, intervalEnd }
}

function buildMembershipFailureState(input: {
  metadata?: Prisma.JsonValue | null
  intervalStart: Date
  now: Date
  message: string
}) {
  const existing = readMembershipRebillingState(input.metadata, input.intervalStart)
  const failedAttempts = (existing?.failedAttempts || 0) + 1
  const finalFailure = failedAttempts > MEMBERSHIP_REBILL_MAX_RETRIES
  const nextRetryAt = finalFailure ? null : addDays(input.now, MEMBERSHIP_REBILL_RETRY_DELAY_DAYS)

  return {
    finalFailure,
    state: {
      intervalStart: input.intervalStart.toISOString(),
      failedAttempts,
      firstFailedAt: existing?.firstFailedAt && existing.firstFailedAt !== new Date(0).toISOString()
        ? existing.firstFailedAt
        : input.now.toISOString(),
      lastFailedAt: input.now.toISOString(),
      nextRetryAt: nextRetryAt?.toISOString() || null,
      finalFailureAt: finalFailure ? input.now.toISOString() : null,
      lastFailureMessage: input.message,
    } satisfies MembershipRebillingState,
  }
}

function resolveNextMembershipInterval(plan: {
  nextChargeAt: Date | null
  billingInterval: string | null
  billingIntervalCount: number | null
}) {
  if (!plan.nextChargeAt || !plan.billingInterval || !plan.billingIntervalCount) return null
  const intervalStart = plan.nextChargeAt
  return {
    intervalStart,
    intervalEnd: addBillingInterval(intervalStart, plan.billingInterval, plan.billingIntervalCount),
  }
}

type FutureMembershipReservation = {
  planId: string
  planTitle: string
  intervalStart: Date
  intervalEnd: Date
  creditsPerInterval: number
  reservedCredits: number
  remainingFutureCredits: number
}

async function countFutureMembershipReservations(
  tx: Pick<Prisma.TransactionClient, "clientCreditLedger">,
  input: {
    studioId: string
    clientId: string
    planId: string
    intervalStart: Date
    intervalEnd?: Date | null
  }
) {
  return tx.clientCreditLedger.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      booking: {
        status: { not: "CANCELLED" },
        classSession: {
          startTime: {
            gte: input.intervalStart,
            ...(input.intervalEnd ? { lt: input.intervalEnd } : {}),
          },
        },
      },
    },
  })
}

export async function resolveFutureMembershipBookingReservation(
  tx: Pick<Prisma.TransactionClient, "clientBookingPlan" | "clientCreditLedger">,
  input: {
    studio: { locationScopedCreditsEnabled?: boolean | null }
    studioId: string
    clientId: string
    locationId?: string | null
    classStartTime: Date
    now?: Date
  }
): Promise<FutureMembershipReservation | null> {
  const now = input.now || new Date()
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) return null

  const plans = await tx.clientBookingPlan.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "MEMBERSHIP",
      status: "active",
      autoRenew: true,
      creditsPerInterval: { gt: 0 },
      nextChargeAt: { gt: now },
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
    orderBy: { nextChargeAt: "asc" },
    select: {
      id: true,
      title: true,
      creditsPerInterval: true,
      nextChargeAt: true,
      billingInterval: true,
      billingIntervalCount: true,
      metadata: true,
    },
  })

  for (const plan of plans) {
    const interval = resolveNextMembershipInterval(plan)
    if (!interval || !plan.creditsPerInterval) continue
    if (isPauseForInterval(readMembershipPauseState(plan.metadata), interval.intervalStart, interval.intervalEnd)) continue
    if (input.classStartTime < interval.intervalStart || input.classStartTime >= interval.intervalEnd) continue

    const reservedCredits = await countFutureMembershipReservations(tx, {
      studioId: input.studioId,
      clientId: input.clientId,
      planId: plan.id,
      intervalStart: interval.intervalStart,
      intervalEnd: interval.intervalEnd,
    })
    const remainingFutureCredits = plan.creditsPerInterval - reservedCredits
    if (remainingFutureCredits <= 0) continue

    return {
      planId: plan.id,
      planTitle: plan.title,
      intervalStart: interval.intervalStart,
      intervalEnd: interval.intervalEnd,
      creditsPerInterval: plan.creditsPerInterval,
      reservedCredits,
      remainingFutureCredits,
    }
  }

  return null
}

export async function createFutureMembershipBookingReservation(
  tx: MembershipBookingTx,
  input: {
    studio: { locationScopedCreditsEnabled?: boolean | null }
    studioId: string
    clientId: string
    locationId?: string | null
    bookingId: string
    reservation: FutureMembershipReservation
    source: string
  }
) {
  const reservedCredits = await countFutureMembershipReservations(tx, {
    studioId: input.studioId,
    clientId: input.clientId,
    planId: input.reservation.planId,
    intervalStart: input.reservation.intervalStart,
    intervalEnd: input.reservation.intervalEnd,
  })
  if (reservedCredits >= input.reservation.creditsPerInterval) {
    throw new Error("No future membership credits available")
  }

  const balanceAfter = await getClientCreditBalance(tx, {
    studio: input.studio,
    studioId: input.studioId,
    clientId: input.clientId,
    locationId: input.locationId,
  })

  await tx.clientCreditLedger.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId || null,
      delta: 0,
      balanceAfter,
      reason: "membership_future_booking",
      source: input.source,
      bookingId: input.bookingId,
      clientBookingPlanId: input.reservation.planId,
      metadata: {
        kind: "future_membership_booking",
        planTitle: input.reservation.planTitle,
        intervalStart: input.reservation.intervalStart.toISOString(),
        intervalEnd: input.reservation.intervalEnd.toISOString(),
        reservedAt: new Date().toISOString(),
      },
    },
  })
}

async function settleFutureMembershipReservations(
  tx: MembershipBookingTx,
  input: {
    studio: { locationScopedCreditsEnabled?: boolean | null }
    studioId: string
    clientId: string
    locationId?: string | null
    planId: string
    grantId: string
    paymentId: string
    intervalStart: Date
    intervalEnd: Date
    lockedBookingIds: string[]
  }
) {
  let settled = 0

  for (const bookingId of input.lockedBookingIds) {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { status: true },
    })
    if (!booking || booking.status === "CANCELLED") continue

    const alreadySettled = await tx.clientCreditLedger.findFirst({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        clientBookingPlanId: input.planId,
        bookingId,
        reason: "membership_future_booking_settled",
      },
      select: { id: true },
    })
    if (alreadySettled) continue

    const debit = await decrementClientCreditGrant(tx, {
      studio: input.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      grantId: input.grantId,
      ledger: {
        reason: "membership_future_booking_settled",
        source: "membership_rebill",
        bookingId,
        paymentId: input.paymentId,
        clientBookingPlanId: input.planId,
        metadata: {
          originalReservation: true,
          intervalStart: input.intervalStart.toISOString(),
          intervalEnd: input.intervalEnd.toISOString(),
        },
      },
    })
    if (!debit.ok) {
      throw new Error("Unable to settle future membership booking reservation")
    }
    settled += 1
  }

  return settled
}

async function lockFutureMembershipReservationBookings(
  tx: MembershipBookingTx,
  input: {
    studioId: string
    clientId: string
    planId: string
    intervalStart: Date
    intervalEnd: Date
  }
) {
  const reservationRows = await tx.clientCreditLedger.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      bookingId: { not: null },
      booking: {
        status: { not: "CANCELLED" },
        classSession: {
          startTime: {
            gte: input.intervalStart,
            lt: input.intervalEnd,
          },
        },
      },
    },
    select: { bookingId: true },
  })
  const bookingIds = Array.from(
    new Set(
      reservationRows
        .map((row) => row.bookingId)
        .filter((id): id is string => Boolean(id))
    )
  ).sort()

  for (const bookingId of bookingIds) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`
    )
  }
  return bookingIds
}

async function cancelFutureMembershipReservationBookings(
  tx: MembershipBookingTx,
  input: {
    studio: { locationScopedCreditsEnabled?: boolean | null }
    studioId: string
    clientId: string
    planId: string
    intervalStart: Date
    intervalEnd?: Date | null
    reason: string
    source: string
  }
) {
  const reservationRows = await tx.clientCreditLedger.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      bookingId: { not: null },
      booking: {
        status: { in: ["PENDING", "CONFIRMED"] },
        classSession: {
          startTime: {
            gte: input.intervalStart,
            ...(input.intervalEnd ? { lt: input.intervalEnd } : {}),
          },
        },
      },
    },
    select: { bookingId: true },
  })
  const bookingIds = Array.from(
    new Set(
      reservationRows
        .map((row) => row.bookingId)
        .filter((id): id is string => Boolean(id))
    )
  ).sort()
  if (bookingIds.length === 0) return []

  // Settlement and cancellation both lock reservation bookings in the same
  // deterministic order before touching their grants. If settlement won the
  // race, these locks make its debit visible to the authoritative re-read
  // below; if cancellation won, settlement re-reads CANCELLED and skips it.
  for (const bookingId of bookingIds) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`
    )
  }

  const lockedReservations = await tx.clientCreditLedger.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      bookingId: { in: bookingIds },
      booking: {
        status: { in: ["PENDING", "CONFIRMED"] },
        classSession: {
          startTime: {
            gte: input.intervalStart,
            ...(input.intervalEnd ? { lt: input.intervalEnd } : {}),
          },
        },
      },
    },
    select: { bookingId: true },
  })
  const cancellableBookingIds = Array.from(
    new Set(
      lockedReservations
        .map((row) => row.bookingId)
        .filter((id): id is string => Boolean(id))
    )
  ).sort()
  if (cancellableBookingIds.length === 0) return []

  const cancelledAt = new Date()
  const cancellationReason = `Membership renewal did not complete; future membership booking released. ${input.reason}`

  for (const bookingId of cancellableBookingIds) {
    const settledDebit = await tx.clientCreditLedger.findFirst({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        clientBookingPlanId: input.planId,
        bookingId,
        reason: "membership_future_booking_settled",
        delta: { lt: 0 },
      },
      select: { id: true },
    })
    if (settledDebit) {
      const reversal = await reverseClientCreditDebitForBooking(tx, {
        studio: input.studio,
        studioId: input.studioId,
        clientId: input.clientId,
        bookingId,
        source: input.source,
        metadata: {
          cancellation: "future_membership_reservation_release",
          clientBookingPlanId: input.planId,
          settlementLedgerId: settledDebit.id,
          reason: input.reason,
        },
        now: cancelledAt,
      })
      if (reversal.kind === "NO_DEBIT") {
        throw new Error(
          "A settled future membership booking could not be reversed before cancellation"
        )
      }
    }

    const cancelled = await tx.booking.updateMany({
      where: {
        id: bookingId,
        studioId: input.studioId,
        clientId: input.clientId,
        status: { in: ["PENDING", "CONFIRMED"] },
      },
      data: {
        status: "CANCELLED",
        cancelledAt,
        cancellationReason,
      },
    })
    if (cancelled.count !== 1) {
      throw new Error(
        "A locked future membership booking changed before cancellation completed"
      )
    }

    await tx.clientCreditLedger.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        delta: 0,
        balanceAfter: 0,
        reason: "membership_future_booking_voided",
        source: input.source,
        bookingId,
        clientBookingPlanId: input.planId,
        metadata: {
          intervalStart: input.intervalStart.toISOString(),
          intervalEnd: input.intervalEnd?.toISOString() || null,
          reason: input.reason,
        },
      },
    })
  }

  return cancellableBookingIds
}

function scheduleCancelledReservationJobs(bookingIds: string[]) {
  for (const bookingId of bookingIds) {
    void scheduleAutomationJobsForBookingCancelled(bookingId).catch((automationError) => {
      console.error("[BOOKING] Failed to schedule future membership cancellation automations:", automationError)
    })
  }
}

export function getMembershipIntervalEnd(args: {
  start: Date
  billingInterval: BillingInterval | string | null
  billingIntervalCount: number | null
}) {
  return addBillingInterval(args.start, args.billingInterval || "week", args.billingIntervalCount || 1)
}

export function resolveMembershipPauseWindow(args: {
  nextChargeAt: Date | string | null
  billingInterval: BillingInterval | string | null
  billingIntervalCount: number | null
  periodOffset?: number
}) {
  const nextChargeAt = args.nextChargeAt ? new Date(args.nextChargeAt) : null
  if (!nextChargeAt || Number.isNaN(nextChargeAt.getTime())) return null
  const offset = Math.max(0, Math.min(1, Math.trunc(args.periodOffset || 0)))
  let intervalStart = nextChargeAt
  for (let i = 0; i < offset; i += 1) {
    intervalStart = addBillingInterval(intervalStart, args.billingInterval, args.billingIntervalCount)
  }
  const intervalEnd = addBillingInterval(intervalStart, args.billingInterval, args.billingIntervalCount)
  return { intervalStart, intervalEnd, periodOffset: offset }
}

type BookingPlanWriter = Pick<Prisma.TransactionClient, "clientBookingPlan">

async function upsertClientPackAutoRenewPlanRecord(
  database: BookingPlanWriter,
  input: UpsertPackPlanInput
) {
  const providerAccountScopeId =
    input.providerAccountScopeId ||
    (input.paymentProvider === "STRIPE" ? input.stripeConnectedAccountId : null) ||
    null
  if (!providerAccountScopeId || !input.initialProviderPaymentId) {
    throw new Error("A provider account and initial payment are required for pack auto-renew")
  }
  const existing = await database.clientBookingPlan.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "PACK",
      locationId: input.locationId || null,
      paymentProvider: input.paymentProvider,
      providerAccountScopeId,
      initialProviderPaymentId: input.initialProviderPaymentId,
    },
    select: { id: true },
  })

  const payload = {
    status: "active",
    title: `${input.creditsPerRenewal} Class Pack`,
    description: `Adds ${input.creditsPerRenewal} credits whenever the pack is refilled.`,
    autoRenew: true,
    creditsPerRenewal: input.creditsPerRenewal,
    creditsPerInterval: null,
    creditsUsedInInterval: 0,
    pricePerCycle: input.pricePerCycle,
    currency: input.currency,
    nextChargeAt: null,
    stripePaymentMethodId:
      input.paymentProvider === "STRIPE" ? input.stripePaymentMethodId || null : null,
    stripeConnectedAccountId:
      input.paymentProvider === "STRIPE" ? input.stripeConnectedAccountId || null : null,
    stripeCustomerId:
      input.paymentProvider === "STRIPE" ? input.stripeCustomerId || null : null,
    stripeProcessor: normalizeStripeProcessor(input.stripeProcessor),
    paymentProvider: input.paymentProvider,
    providerAccountScopeId,
    providerCustomerId:
      input.providerCustomerId ||
      (input.paymentProvider === "STRIPE" ? input.stripeCustomerId : null) ||
      null,
    providerPaymentMethodId:
      input.providerPaymentMethodId ||
      (input.paymentProvider === "STRIPE" ? input.stripePaymentMethodId : null) ||
      null,
    initialProviderPaymentId: input.initialProviderPaymentId,
    locationId: input.locationId || null,
    classTypeName: input.classTypeName,
    teacherName: input.teacherName,
    locationName: input.locationName,
    metadata: input.expiresAfterDays ? { expiresAfterDays: input.expiresAfterDays } : undefined,
    lastRenewedAt: new Date(),
    cancelledAt: null,
  }

  const plan = existing
    ? await database.clientBookingPlan.update({ where: { id: existing.id }, data: payload })
    : await database.clientBookingPlan.create({
        data: {
          studioId: input.studioId,
          clientId: input.clientId,
          kind: "PACK",
          ...payload,
        },
      })

  return plan
}

export function upsertClientPackAutoRenewPlanInTransaction(
  tx: Prisma.TransactionClient,
  input: UpsertPackPlanInput
) {
  return upsertClientPackAutoRenewPlanRecord(tx, input)
}

export async function upsertClientPackAutoRenewPlan(input: UpsertPackPlanInput) {
  const plan = await upsertClientPackAutoRenewPlanRecord(db, input)
  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)
  return plan
}

async function upsertClientRecurringBookingPlanRecord(
  database: BookingPlanWriter,
  input: UpsertRecurringPlanInput
) {
  const providerAccountScopeId =
    input.providerAccountScopeId ||
    (input.paymentProvider === "STRIPE" ? input.stripeConnectedAccountId : null) ||
    null
  if (!providerAccountScopeId || !input.initialProviderPaymentId) {
    throw new Error("A provider account and initial payment are required for recurring billing")
  }
  const payload = {
    status: "active",
    title: input.title,
    description: input.description,
    autoRenew: true,
    creditsPerRenewal: null,
    creditsPerInterval: input.creditsPerInterval,
    creditsUsedInInterval: 0,
    pricePerCycle: input.pricePerCycle,
    currency: input.currency,
    billingInterval: input.billingInterval,
    billingIntervalCount: input.billingIntervalCount,
    currentIntervalStart: input.currentIntervalStart,
    currentIntervalEnd: input.currentIntervalEnd,
    nextChargeAt: input.nextChargeAt,
    stripeSubscriptionId: null,
    stripePaymentMethodId:
      input.paymentProvider === "STRIPE" ? input.stripePaymentMethodId || null : null,
    stripeConnectedAccountId:
      input.paymentProvider === "STRIPE" ? input.stripeConnectedAccountId || null : null,
    stripeCustomerId:
      input.paymentProvider === "STRIPE" ? input.stripeCustomerId || null : null,
    stripeProcessor: normalizeStripeProcessor(input.stripeProcessor),
    paymentProvider: input.paymentProvider,
    providerAccountScopeId,
    providerCustomerId:
      input.providerCustomerId ||
      (input.paymentProvider === "STRIPE" ? input.stripeCustomerId : null) ||
      null,
    providerPaymentMethodId:
      input.providerPaymentMethodId ||
      (input.paymentProvider === "STRIPE" ? input.stripePaymentMethodId : null) ||
      null,
    initialProviderPaymentId: input.initialProviderPaymentId,
    locationId: input.locationId || null,
    classTypeName: input.classTypeName,
    teacherName: input.teacherName,
    locationName: input.locationName,
    lastRenewedAt: new Date(),
    cancelledAt: null,
  }

  const existing = await database.clientBookingPlan.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "MEMBERSHIP",
      title: input.title,
      locationId: input.locationId || null,
      paymentProvider: input.paymentProvider,
      providerAccountScopeId,
      initialProviderPaymentId: input.initialProviderPaymentId,
      status: { in: ["active", "pending_payment", "ending"] },
    },
    select: { id: true },
  })

  const plan = existing
    ? await database.clientBookingPlan.update({ where: { id: existing.id }, data: payload })
    : await database.clientBookingPlan.create({
        data: {
          studioId: input.studioId,
          clientId: input.clientId,
          kind: "MEMBERSHIP",
          startDate: input.currentIntervalStart,
          ...payload,
        },
      })

  return plan
}

export function upsertClientRecurringBookingPlanInTransaction(
  tx: Prisma.TransactionClient,
  input: UpsertRecurringPlanInput
) {
  return upsertClientRecurringBookingPlanRecord(tx, input)
}

export async function upsertClientRecurringBookingPlan(input: UpsertRecurringPlanInput) {
  const plan = await upsertClientRecurringBookingPlanRecord(db, input)
  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)
  return plan
}

async function resolveBillingCustomer(plan: {
  clientId: string
  stripeCustomerId: string | null
  stripeConnectedAccountId: string | null
  studio: { stripeAccountId: string | null }
  client: { stripeCustomerId: string | null }
}) {
  if (!plan.stripeConnectedAccountId) return null
  if (plan.stripeCustomerId) return plan.stripeCustomerId

  const mappedCustomer = await db.clientStripeCustomer.findUnique({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: plan.clientId,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
      },
    },
    select: { stripeCustomerId: true },
  })

  return resolveAccountScopedStripeCustomerId({
    mappedCustomerId: mappedCustomer?.stripeCustomerId,
    legacyCustomerId: plan.client.stripeCustomerId,
    connectedAccountId: plan.stripeConnectedAccountId,
    legacyStudioStripeAccountId: plan.studio.stripeAccountId,
  })
}

export async function triggerClientPackAutoRenew(planId: string) {
  const plan = await db.clientBookingPlan.findFirst({
    where: {
      id: planId,
      kind: "PACK",
      status: { in: ["active", "billing"] },
      autoRenew: true,
    },
    include: {
      client: {
        select: {
          id: true,
          credits: true,
          stripeCustomerId: true,
        },
      },
      studio: {
        select: {
          id: true,
          subdomain: true,
          stripeAccountId: true,
          stripeChargesEnabled: true,
          backupStripeEnabled: true,
          locationScopedCreditsEnabled: true,
        },
      },
    },
  })

  if (!plan) return { renewed: false, reason: "plan_missing" as const }
  const rebillingAccess = resolveInternalRebillingAccess(plan.studio)
  if (!rebillingAccess.ok) return { renewed: false, reason: rebillingAccess.reason }

  const currentCredits = await getClientCreditBalance(db, {
    studio: plan.studio,
    studioId: plan.studioId,
    clientId: plan.clientId,
    locationId: plan.locationId,
  })
  if (currentCredits > 0 && plan.status !== "billing") {
    return { renewed: false, reason: "credits_remaining" as const }
  }

  if (plan.paymentProvider === "RYFT") {
    if (
      !plan.pricePerCycle ||
      !plan.creditsPerRenewal ||
      !plan.providerAccountScopeId ||
      !plan.providerCustomerId ||
      !plan.providerPaymentMethodId ||
      !plan.initialProviderPaymentId
    ) {
      return { renewed: false, reason: "payment_details_missing" as const }
    }
    const currency = normalizeCurrencyCode(plan.currency)
    const amountMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)
    const renewalSequence = plan.lastRenewedAt?.getTime() || plan.createdAt.getTime()
    const claimStartedAt = new Date()
    const staleClaimCutoff = new Date(
      claimStartedAt.getTime() - PACK_REBILL_RECONCILIATION_STALE_MS
    )
    const claim = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.id} FOR UPDATE`
      )
      const current = await tx.clientBookingPlan.findUnique({ where: { id: plan.id } })
      if (!current) return false
      const currentSequence = current.lastRenewedAt?.getTime() || current.createdAt.getTime()
      if (
        currentSequence !== renewalSequence ||
        current.kind !== "PACK" ||
        !current.autoRenew ||
        current.cancelledAt ||
        !["active", "billing"].includes(current.status)
      ) {
        return "NOT_RENEWABLE" as const
      }
      if (
        current.status === "billing" &&
        current.lastBillingAttemptAt &&
        current.lastBillingAttemptAt > staleClaimCutoff
      ) {
        return "IN_PROGRESS" as const
      }
      await tx.clientBookingPlan.update({
        where: { id: current.id },
        data: { status: "billing", lastBillingAttemptAt: claimStartedAt },
      })
      return "CLAIMED" as const
    })
    if (claim === "IN_PROGRESS") {
      return { renewed: false, reason: "processing" as const }
    }
    if (claim !== "CLAIMED") {
      return { renewed: false, reason: "plan_not_renewable" as const }
    }

    const paymentPrefix = `pack_auto_renew_${plan.id}_${renewalSequence}_attempt_`
    const priorAttempts = await db.payment.findMany({
      where: {
        id: { startsWith: paymentPrefix },
        provider: "RYFT",
        studioId: plan.studioId,
        clientId: plan.clientId,
      },
      select: { id: true, status: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    })
    // A provider write that is pending, processing, successful, or refunded is
    // always reconciled under its original reservation. Only a definitive
    // FAILED result is allowed to advance to a new charge attempt.
    const attemptNumber = resolvePackAutoRenewAttempt(paymentPrefix, priorAttempts)
    const paymentId = `${paymentPrefix}${attemptNumber}`
    try {
      const charge = await chargeRyftStoredPaymentMethod({
        paymentId,
        operationKey: `pack-auto-renew:${plan.id}:${renewalSequence}:attempt:${attemptNumber}`,
        studioId: plan.studioId,
        clientId: plan.clientId,
        accountScopeId: plan.providerAccountScopeId,
        providerCustomerId: plan.providerCustomerId,
        providerPaymentMethodId: plan.providerPaymentMethodId,
        initialProviderPaymentId: plan.initialProviderPaymentId,
        usage: "UNSCHEDULED",
        amountMinor,
        currency,
        description: `${plan.title} auto-renew`,
        checkoutContext: {
          kind: "PACK_AUTO_RENEW",
          bookingPlanId: plan.id,
          creditsPurchased: plan.creditsPerRenewal,
          renewalSequence,
          attemptNumber,
        },
      })
      if (charge.state !== "SUCCEEDED") {
        if (charge.state === "REQUIRES_ACTION") {
          await db.clientBookingPlan.updateMany({
            where: {
              id: plan.id,
              status: "billing",
              autoRenew: true,
              cancelledAt: null,
            },
            data: { status: "active" },
          })
          return { renewed: false, reason: "requires_action" as const }
        }
        if (["PENDING", "PROCESSING", "AUTHORIZED", "UNKNOWN"].includes(charge.state)) {
          return { renewed: false, reason: "processing" as const }
        }
        await db.clientBookingPlan.updateMany({
          where: {
            id: plan.id,
            status: "billing",
            autoRenew: true,
            cancelledAt: null,
          },
          data: { status: "active" },
        })
        return {
          renewed: false,
          reason: "failed" as const,
          message: `Ryft auto-renew did not succeed (${charge.state})`,
        }
      }

      const expiresAfterDays =
        plan.metadata &&
        typeof plan.metadata === "object" &&
        !Array.isArray(plan.metadata) &&
        "expiresAfterDays" in plan.metadata
          ? Number((plan.metadata as { expiresAfterDays?: unknown }).expiresAfterDays)
          : null
      const renewedAt = new Date()
      const settled = await db.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.id} FOR UPDATE`
        )
        const current = await tx.clientBookingPlan.findUniqueOrThrow({
          where: { id: plan.id },
        })
        const currentSequence = current.lastRenewedAt?.getTime() || current.createdAt.getTime()
        if (currentSequence !== renewalSequence) return "ALREADY_SETTLED" as const
        if (!isBookingPlanRenewalAuthorized(current, "PACK")) {
          return "REFUND" as const
        }
        await grantClientCredits(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          locationId: plan.locationId,
          amount: plan.creditsPerRenewal!,
          ledger: {
            reason: "pack_auto_renew",
            source: "ryft",
            paymentId,
            clientBookingPlanId: plan.id,
          },
          grant: {
            kind: ClientCreditGrantKind.PACK,
            title: plan.title,
            startsAt: renewedAt,
            expiresAt: addDays(renewedAt, expiresAfterDays),
            amountPaid: plan.pricePerCycle,
            currency,
          },
        })
        await tx.clientBookingPlan.update({
          where: { id: current.id },
          data: { lastRenewedAt: renewedAt, status: "active" },
        })
        return "SETTLED" as const
      })
      if (settled === "REFUND") {
        try {
          const refund = await refundCapturedRyftRebillingPayment({
            paymentId,
            amountMinor,
            entitlementType: "booking-plan",
            entitlementId: plan.id,
            cycleKey: String(renewalSequence),
            reason: "Pack auto-renew was cancelled before the captured Ryft charge could settle.",
          })
          return {
            renewed: false,
            reason:
              refund.attempt.status === "SUCCEEDED"
                ? ("cancelled_after_charge_refunded" as const)
                : ("cancelled_after_charge_refund_pending" as const),
            refundStatus: refund.attempt.status,
          }
        } catch (refundError) {
          const message =
            refundError instanceof Error ? refundError.message : "Ryft refund is pending review"
          console.error("Failed to refund raced Ryft pack auto-renew:", refundError)
          return {
            renewed: false,
            reason: "cancelled_after_charge_refund_pending" as const,
            message,
          }
        }
      }
      return settled === "SETTLED"
        ? { renewed: true, reason: "succeeded" as const }
        : { renewed: false, reason: "already_settled" as const }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ryft auto-renew failed"
      const payment = await db.payment.findUnique({
        where: { id: paymentId },
        select: { status: true },
      })
      if (!payment || !["PROCESSING", "SUCCEEDED"].includes(payment.status)) {
        await db.clientBookingPlan.updateMany({
          where: {
            id: plan.id,
            status: "billing",
            autoRenew: true,
            cancelledAt: null,
          },
          data: { status: "active" },
        })
      }
      return { renewed: false, reason: "failed" as const, message }
    }
  }

  const stripeProcessor = normalizeStripeProcessor(plan.stripeProcessor)
  const accountScopeId = plan.stripeConnectedAccountId || plan.studio.stripeAccountId
  if (
    !accountScopeId ||
    !isStripeProcessorChargeEnabledForStudio(stripeProcessor, plan.studio)
  ) {
    return { renewed: false, reason: "stripe_unavailable" as const }
  }

  const stripeCustomerId = await resolveBillingCustomer({
    clientId: plan.clientId,
    stripeCustomerId: plan.stripeCustomerId,
    stripeConnectedAccountId: accountScopeId,
    studio: plan.studio,
    client: plan.client,
  })

  if (!stripeCustomerId || !plan.stripePaymentMethodId || !plan.pricePerCycle || !plan.creditsPerRenewal) {
    return { renewed: false, reason: "payment_details_missing" as const }
  }

  const creditsPerRenewal = plan.creditsPerRenewal
  try {
    await verifyStripeProcessorCanCharge(stripeProcessor, accountScopeId)
  } catch (error) {
    console.error("Pack auto-renew Stripe ownership verification failed:", error)
    return { renewed: false, reason: "stripe_unavailable" as const }
  }
  const runtime = getStripeRuntime(stripeProcessor, accountScopeId)
  const currency = normalizeCurrencyCode(plan.currency)
  const amountMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)

  const payment = await db.payment.create({
    data: {
      amount: amountMinor,
      currency,
      status: "PENDING",
      provider: "STRIPE",
      providerAccountScopeId: accountScopeId,
      description: `${plan.title} auto-renew`,
      stripeConnectedAccountId: accountScopeId,
      stripeProcessor,
      studioId: plan.studioId,
      clientId: plan.clientId,
    },
  })

  try {
    const paymentIntent = await runtime.stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency,
        customer: stripeCustomerId,
        payment_method: plan.stripePaymentMethodId,
        confirm: true,
        off_session: true,
        metadata: {
          type: "class_pack_auto_renew",
          clientId: plan.clientId,
          studioId: plan.studioId,
          bookingPlanId: plan.id,
          creditsPurchased: String(creditsPerRenewal),
          ...getStripeMetadata(stripeProcessor),
        },
      },
      getStripeRequestOptions(runtime, {
        idempotencyKey: `pack-auto-renew:${payment.id}`,
      })
    )

    if (paymentIntent.status !== "succeeded") {
      await db.payment.update({
        where: { id: payment.id },
        data: {
          status: "FAILED",
          stripePaymentIntentId: paymentIntent.id,
          failureMessage: `Auto-renew requires action (${paymentIntent.status})`,
        },
      })
      return { renewed: false, reason: "requires_action" as const }
    }

    const expiresAfterDays =
      plan.metadata && typeof plan.metadata === "object" && !Array.isArray(plan.metadata) && "expiresAfterDays" in plan.metadata
        ? Number((plan.metadata as { expiresAfterDays?: unknown }).expiresAfterDays)
        : null
    const now = new Date()

    await db.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: paymentIntent.id,
          stripeChargeId: typeof paymentIntent.latest_charge === "string" ? paymentIntent.latest_charge : null,
          stripeConnectedAccountId: accountScopeId,
          stripeProcessor,
        },
      })
      await grantClientCredits(tx, {
        studio: plan.studio,
        studioId: plan.studioId,
        clientId: plan.clientId,
        locationId: plan.locationId,
        amount: creditsPerRenewal,
        ledger: {
          reason: "pack_auto_renew",
          source: "stripe",
          paymentId: payment.id,
          clientBookingPlanId: plan.id,
        },
        grant: {
          kind: ClientCreditGrantKind.PACK,
          title: plan.title,
          startsAt: now,
          expiresAt: addDays(now, expiresAfterDays),
          amountPaid: plan.pricePerCycle,
          currency,
        },
      })
      await tx.clientBookingPlan.update({
        where: { id: plan.id },
        data: {
          lastRenewedAt: now,
          cancelledAt: null,
          status: "active",
        },
      })
    })

    return { renewed: true, reason: "succeeded" as const }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Auto-renew failed"
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "FAILED",
        failureMessage: message,
      },
    })
    return { renewed: false, reason: "failed" as const, message }
  }
}

export async function processDueClientPackAutoRenewReconciliation(
  limit = 25,
  now = new Date()
) {
  const staleClaimCutoff = new Date(
    now.getTime() - PACK_REBILL_RECONCILIATION_STALE_MS
  )
  const plans = await db.clientBookingPlan.findMany({
    where: {
      kind: "PACK",
      status: "billing",
      autoRenew: true,
      cancelledAt: null,
      OR: [
        { lastBillingAttemptAt: null },
        { lastBillingAttemptAt: { lte: staleClaimCutoff } },
      ],
    },
    select: { id: true },
    orderBy: { lastBillingAttemptAt: "asc" },
    take: Math.max(1, Math.min(100, Math.trunc(limit))),
  })

  const result = {
    processed: 0,
    renewed: 0,
    processing: 0,
    failed: 0,
    skipped: 0,
  }
  for (const plan of plans) {
    result.processed += 1
    const reconciliation = await triggerClientPackAutoRenew(plan.id)
    if (reconciliation.renewed) {
      result.renewed += 1
    } else if (reconciliation.reason === "processing") {
      result.processing += 1
    } else if (
      reconciliation.reason === "failed" ||
      reconciliation.reason === "cancelled_after_charge_refund_pending"
    ) {
      result.failed += 1
    } else {
      result.skipped += 1
    }
  }
  return result
}

export async function processDueClientMembershipRebilling(limit = 50) {
  const now = new Date()
  const packReconciliation = await processDueClientPackAutoRenewReconciliation(
    Math.min(50, Math.max(1, limit)),
    now
  )
  const staleBillingCutoff = new Date(now.getTime() - 30 * 60 * 1000)
  const pendingRetryQueryCutoff = new Date(now.getTime() - 23 * 60 * 60 * 1000)
  const plans = await db.clientBookingPlan.findMany({
    where: {
      kind: "MEMBERSHIP",
      autoRenew: true,
      OR: [
        { status: "active", nextChargeAt: { lte: now } },
        {
          status: "pending_payment",
          OR: [{ lastBillingAttemptAt: null }, { lastBillingAttemptAt: { lt: pendingRetryQueryCutoff } }],
          AND: [
            {
              OR: [
                { failedBillingAt: { lte: now } },
                { currentIntervalStart: { lte: now } },
                { nextChargeAt: { lte: now } },
              ],
            },
          ],
        },
        {
          status: "billing",
          nextChargeAt: { lte: now },
          OR: [
            { lastBillingAttemptAt: null },
            { lastBillingAttemptAt: { lt: staleBillingCutoff } },
          ],
        },
      ],
    },
    include: {
      client: { select: { stripeCustomerId: true } },
      studio: { select: { id: true, subdomain: true, stripeAccountId: true, stripeChargesEnabled: true, backupStripeEnabled: true, locationScopedCreditsEnabled: true } },
    },
    orderBy: { nextChargeAt: "asc" },
    take: Math.max(1, Math.min(200, limit)),
  })

  let charged = 0
  let failed = 0
  let skipped = 0
  let claimed = 0
  let disabled = 0
  let retrying = 0
  let finalFailed = 0
  let futureBookingsCancelled = 0
  let paused = 0

  for (const plan of plans) {
    const stripeProcessor = normalizeStripeProcessor(plan.stripeProcessor)
    if (
      !isMembershipRebillingDue({
        status: plan.status,
        nextChargeAt: plan.nextChargeAt,
        currentIntervalStart: plan.currentIntervalStart,
        currentIntervalEnd: plan.currentIntervalEnd,
        failedBillingAt: plan.failedBillingAt,
        lastBillingAttemptAt: plan.lastBillingAttemptAt,
        metadata: plan.metadata,
        now,
        staleBillingCutoff,
        pendingRetryCutoff: pendingRetryQueryCutoff,
      })
    ) {
      skipped += 1
      continue
    }

    const rebillingAccess = resolveInternalRebillingAccess(plan.studio)
    if (!rebillingAccess.ok) {
      skipped += 1
      disabled += 1
      continue
    }

    const claim = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.id} FOR UPDATE`
      )
      return tx.clientBookingPlan.updateMany({
        where: {
          id: plan.id,
          kind: "MEMBERSHIP",
          autoRenew: true,
          cancelledAt: null,
          OR: [
            { status: "active", nextChargeAt: { lte: now } },
            {
              status: "pending_payment",
              OR: [{ lastBillingAttemptAt: null }, { lastBillingAttemptAt: { lt: pendingRetryQueryCutoff } }],
              AND: [
                {
                  OR: [
                    { failedBillingAt: { lte: now } },
                    { currentIntervalStart: { lte: now } },
                    { nextChargeAt: { lte: now } },
                  ],
                },
              ],
            },
            {
              status: "billing",
              nextChargeAt: { lte: now },
              OR: [
                { lastBillingAttemptAt: null },
                { lastBillingAttemptAt: { lt: staleBillingCutoff } },
              ],
            },
          ],
        },
        data: {
          status: "billing",
          lastBillingAttemptAt: now,
          billingFailureMessage: null,
        },
      })
    })

    if (claim.count !== 1) {
      skipped += 1
      continue
    }
    claimed += 1

    const plannedInterval = resolveMembershipBillingAttemptInterval(plan)
    const attempt = plannedInterval
      ? resolveMembershipRebillingAttempt({
          metadata: plan.metadata,
          intervalStart: plannedInterval.intervalStart,
          now,
        })
      : null
    if (attempt?.isRetry) retrying += 1

    const scheduledPause = plannedInterval
      ? readMembershipPauseState(plan.metadata)
      : null
    if (
      plannedInterval?.intervalEnd &&
      isPauseForInterval(scheduledPause, plannedInterval.intervalStart, plannedInterval.intervalEnd)
    ) {
      const cancelledBookingIds = await db.$transaction(async (tx) => {
        const cancelledIds = await cancelFutureMembershipReservationBookings(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          intervalStart: plannedInterval.intervalStart,
          intervalEnd: plannedInterval.intervalEnd,
          reason: "Membership paused for this billing period.",
          source: "membership_scheduled_pause",
        })
        await expireClientCreditGrants(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          now,
        })
        await tx.clientBookingPlan.update({
          where: { id: plan.id },
          data: {
            status: "active",
            currentIntervalStart: plannedInterval.intervalStart,
            currentIntervalEnd: plannedInterval.intervalEnd,
            nextChargeAt: plannedInterval.intervalEnd,
            creditsUsedInInterval: plan.creditsPerInterval || 0,
            lastBillingAttemptAt: now,
            failedBillingAt: null,
            billingFailureMessage: null,
            metadata: mergeMembershipPauseState(plan.metadata, null),
          },
        })
        return cancelledIds
      })
      scheduleCancelledReservationJobs(cancelledBookingIds)
      paused += 1
      skipped += 1
      futureBookingsCancelled += cancelledBookingIds.length
      continue
    }

    async function recordMembershipFailure(message: string) {
      if (!plannedInterval) {
        await db.clientBookingPlan.updateMany({
          where: {
            id: plan.id,
            status: "billing",
            autoRenew: true,
            cancelledAt: null,
          },
          data: {
            status: "pending_payment",
            lastBillingAttemptAt: now,
            failedBillingAt: plan.failedBillingAt || now,
            billingFailureMessage: message,
          },
        })
        return { finalFailure: false, cancelledBookingIds: [] as string[] }
      }

      const failure = buildMembershipFailureState({
        metadata: plan.metadata,
        intervalStart: plannedInterval.intervalStart,
        now,
        message,
      })

      const recorded = await db.clientBookingPlan.updateMany({
        where: {
          id: plan.id,
          status: "billing",
          autoRenew: true,
          cancelledAt: null,
        },
        data: {
          status: "pending_payment",
          lastBillingAttemptAt: now,
          failedBillingAt: plan.failedBillingAt || now,
          billingFailureMessage: failure.finalFailure
            ? `${message} All ${MEMBERSHIP_REBILL_MAX_RETRIES} retries have been exhausted.`
            : `${message} Retry ${failure.state.failedAttempts} of ${MEMBERSHIP_REBILL_MAX_RETRIES} will run on ${failure.state.nextRetryAt}.`,
          metadata: mergeMembershipRebillingState(plan.metadata, failure.state),
        },
      })

      if (recorded.count !== 1) {
        return { finalFailure: false, cancelledBookingIds: [] as string[] }
      }

      if (!failure.finalFailure) return { finalFailure: false, cancelledBookingIds: [] as string[] }

      const cancelledBookingIds = await db.$transaction((tx) =>
        cancelFutureMembershipReservationBookings(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          intervalStart: plannedInterval.intervalStart,
          intervalEnd: plannedInterval.intervalEnd,
          reason: message,
          source: "membership_rebill_final_failure",
        })
      )
      scheduleCancelledReservationJobs(cancelledBookingIds)
      finalFailed += 1
      futureBookingsCancelled += cancelledBookingIds.length
      return { finalFailure: true, cancelledBookingIds }
    }

    if (
      !plan.pricePerCycle ||
      !plan.creditsPerInterval ||
      !plan.billingInterval ||
      !plan.billingIntervalCount
    ) {
      skipped += 1
      await recordMembershipFailure("Membership billing details are incomplete.")
      continue
    }

    const currency = normalizeCurrencyCode(plan.currency)
    const amountMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)
    const intervalStart = plannedInterval?.intervalStart || now
    const intervalEnd =
      plannedInterval?.intervalEnd ||
      addBillingInterval(intervalStart, plan.billingInterval, plan.billingIntervalCount)
    const attemptNumber = attempt?.attemptNumber || 1
    const paymentId = `membership_rebill_${plan.id}_${intervalStart.getTime()}_attempt_${attemptNumber}`

    if (plan.paymentProvider === "RYFT") {
      if (
        !plan.providerAccountScopeId ||
        !plan.providerCustomerId ||
        !plan.providerPaymentMethodId ||
        !plan.initialProviderPaymentId
      ) {
        skipped += 1
        await recordMembershipFailure("Ryft membership billing authority is incomplete.")
        continue
      }
      try {
        const charge = await chargeRyftStoredPaymentMethod({
          paymentId,
          operationKey: `membership-rebill:${plan.id}:${intervalStart.getTime()}:attempt:${attemptNumber}`,
          studioId: plan.studioId,
          clientId: plan.clientId,
          accountScopeId: plan.providerAccountScopeId,
          providerCustomerId: plan.providerCustomerId,
          providerPaymentMethodId: plan.providerPaymentMethodId,
          initialProviderPaymentId: plan.initialProviderPaymentId,
          usage: "RECURRING",
          amountMinor,
          currency,
          description: `${plan.title} membership renewal`,
          rebillingDetail: {
            amountVariance: "Fixed",
            numberOfDaysBetweenPayments: Math.max(
              1,
              Math.round((intervalEnd.getTime() - intervalStart.getTime()) / 86_400_000)
            ),
          },
          checkoutContext: {
            kind: "MEMBERSHIP_REBILL",
            bookingPlanId: plan.id,
            creditsGranted: plan.creditsPerInterval,
            intervalStart: intervalStart.toISOString(),
            intervalEnd: intervalEnd.toISOString(),
            attemptNumber,
          },
        })

        if (["PENDING", "PROCESSING", "AUTHORIZED", "UNKNOWN"].includes(charge.state)) {
          await db.clientBookingPlan.updateMany({
            where: {
              id: plan.id,
              status: "billing",
              autoRenew: true,
              cancelledAt: null,
            },
            data: {
              status: "billing",
              lastBillingAttemptAt: now,
              billingFailureMessage: "Ryft membership renewal is still processing.",
            },
          })
          continue
        }
        if (charge.state !== "SUCCEEDED") {
          failed += 1
          await recordMembershipFailure(
            `Ryft renewal requires a new payment method (${charge.state}).`
          )
          continue
        }

        const settlement = await db.$transaction(async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.id} FOR UPDATE`
          )
          const currentPlan = await tx.clientBookingPlan.findUniqueOrThrow({
            where: { id: plan.id },
          })
          if (
            currentPlan.status === "active" &&
            currentPlan.currentIntervalStart?.getTime() === intervalStart.getTime() &&
            currentPlan.currentIntervalEnd?.getTime() === intervalEnd.getTime()
          ) {
            return "ALREADY_SETTLED" as const
          }
          if (!isBookingPlanRenewalAuthorized(currentPlan, "MEMBERSHIP")) {
            return "REFUND" as const
          }
          const lockedFutureBookingIds =
            await lockFutureMembershipReservationBookings(tx, {
              studioId: plan.studioId,
              clientId: plan.clientId,
              planId: plan.id,
              intervalStart,
              intervalEnd,
            })
          await expireClientCreditGrants(tx, {
            studio: plan.studio,
            studioId: plan.studioId,
            clientId: plan.clientId,
            now,
          })
          const existingGrant = await tx.clientCreditGrant.findFirst({
            where: {
              clientBookingPlanId: plan.id,
              kind: ClientCreditGrantKind.MEMBERSHIP,
              startsAt: intervalStart,
            },
            select: { id: true },
          })
          let membershipGrantId = existingGrant?.id || null
          if (!membershipGrantId) {
            const grant = await grantClientCredits(tx, {
              studio: plan.studio,
              studioId: plan.studioId,
              clientId: plan.clientId,
              locationId: plan.locationId,
              amount: plan.creditsPerInterval!,
              ledger: {
                reason: "membership_renewal",
                source: "ryft",
                paymentId,
                clientBookingPlanId: plan.id,
              },
              grant: {
                kind: ClientCreditGrantKind.MEMBERSHIP,
                title: plan.title,
                startsAt: intervalStart,
                expiresAt: intervalEnd,
                amountPaid: plan.pricePerCycle,
                currency,
              },
            })
            membershipGrantId = grant.grantId
          }
          if (!membershipGrantId) throw new Error("Membership renewal grant was not created")
          const settledFutureBookings = await settleFutureMembershipReservations(tx, {
            studio: plan.studio,
            studioId: plan.studioId,
            clientId: plan.clientId,
            locationId: plan.locationId,
            planId: plan.id,
            grantId: membershipGrantId,
            paymentId,
            intervalStart,
            intervalEnd,
            lockedBookingIds: lockedFutureBookingIds,
          })
          await tx.clientBookingPlan.update({
            where: { id: plan.id },
            data: {
              status: "active",
              currentIntervalStart: intervalStart,
              currentIntervalEnd: intervalEnd,
              nextChargeAt: intervalEnd,
              creditsUsedInInterval: settledFutureBookings,
              lastRenewedAt: now,
              lastBillingAttemptAt: now,
              failedBillingAt: null,
              billingFailureMessage: null,
              metadata: mergeMembershipRebillingState(plan.metadata, null),
            },
          })
          return "SETTLED" as const
        })
        if (settlement === "REFUND") {
          try {
            await refundCapturedRyftRebillingPayment({
              paymentId,
              amountMinor,
              entitlementType: "booking-plan",
              entitlementId: plan.id,
              cycleKey: `${intervalStart.getTime()}:attempt:${attemptNumber}`,
              reason:
                "Membership renewal was cancelled before the captured Ryft charge could settle.",
            })
          } catch (refundError) {
            console.error("Failed to refund raced Ryft membership renewal:", refundError)
          }
          skipped += 1
          continue
        }
        if (settlement === "ALREADY_SETTLED") {
          skipped += 1
          continue
        }
        charged += 1
      } catch (error) {
        failed += 1
        const message = error instanceof Error ? error.message : "Ryft membership renewal failed"
        const payment = await db.payment.findUnique({
          where: { id: paymentId },
          select: { status: true },
        })
        if (payment && ["PROCESSING", "SUCCEEDED"].includes(payment.status)) {
          await db.clientBookingPlan.updateMany({
            where: {
              id: plan.id,
              status: "billing",
              autoRenew: true,
              cancelledAt: null,
            },
            data: {
              status: "billing",
              lastBillingAttemptAt: now,
              billingFailureMessage: `${message} Safe reconciliation will retry without creating a second charge.`,
            },
          })
        } else {
          await recordMembershipFailure(message)
        }
      }
      continue
    }

    if (!plan.stripePaymentMethodId || !plan.stripeConnectedAccountId) {
      skipped += 1
      await recordMembershipFailure("Stripe membership billing details are incomplete.")
      continue
    }

    const stripeCustomerId = await resolveBillingCustomer({
      clientId: plan.clientId,
      stripeCustomerId: plan.stripeCustomerId,
      stripeConnectedAccountId: plan.stripeConnectedAccountId,
      studio: plan.studio,
      client: plan.client,
    })

    if (
      !stripeCustomerId ||
      !isStripeProcessorChargeEnabledForStudio(stripeProcessor, plan.studio)
    ) {
      skipped += 1
      await recordMembershipFailure("Stripe customer or connected account is unavailable.")
      continue
    }

    const stripeIdempotencyKey = `membership-rebill:${plan.id}:${intervalStart.getTime()}:attempt:${attemptNumber}`
    const payment = await db.payment.upsert({
      where: { id: paymentId },
      update: {
        amount: amountMinor,
        currency,
        description: `${plan.title} membership renewal`,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
        stripeProcessor,
      },
      create: {
        id: paymentId,
        amount: amountMinor,
        currency,
        status: "PENDING",
        provider: "STRIPE",
        providerAccountScopeId: plan.stripeConnectedAccountId,
        description: `${plan.title} membership renewal`,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
        stripeProcessor,
        studioId: plan.studioId,
        clientId: plan.clientId,
      },
    })

    try {
      await verifyStripeProcessorCanCharge(stripeProcessor, plan.stripeConnectedAccountId)
      const runtime = getStripeRuntime(stripeProcessor, plan.stripeConnectedAccountId)
      const paymentIntent = payment.stripePaymentIntentId
        ? await runtime.stripe.paymentIntents.retrieve(
            payment.stripePaymentIntentId,
            {},
            getStripeRequestOptions(runtime)
          )
        : await runtime.stripe.paymentIntents.create(
            {
              amount: amountMinor,
              currency,
              customer: stripeCustomerId,
              payment_method: plan.stripePaymentMethodId,
              confirm: true,
              off_session: true,
              metadata: {
                type: "class_credit_membership_rebill",
                clientId: plan.clientId,
                studioId: plan.studioId,
                bookingPlanId: plan.id,
                creditsGranted: String(plan.creditsPerInterval),
                intervalStart: intervalStart.toISOString(),
                intervalEnd: intervalEnd.toISOString(),
                attemptNumber: String(attemptNumber),
                maxRetries: String(MEMBERSHIP_REBILL_MAX_RETRIES),
                ...getStripeMetadata(stripeProcessor),
              },
            },
            getStripeRequestOptions(runtime, {
              idempotencyKey: stripeIdempotencyKey,
            })
          )

      await db.payment.update({
        where: { id: payment.id },
        data: {
          stripePaymentIntentId: paymentIntent.id,
          stripeConnectedAccountId: plan.stripeConnectedAccountId,
          stripeProcessor,
          ...(paymentIntent.status === "processing" ? { status: "PROCESSING" as const } : {}),
        },
      })

      if (paymentIntent.status === "processing") {
        await db.clientBookingPlan.update({
          where: { id: plan.id },
          data: {
            status: "billing",
            lastBillingAttemptAt: now,
            billingFailureMessage: "Membership renewal payment is still processing.",
          },
        })
        continue
      }

      if (paymentIntent.status !== "succeeded") {
        failed += 1
        await db.payment.update({
          where: { id: payment.id },
          data: {
            status: "FAILED",
            failureMessage: `Membership renewal requires action (${paymentIntent.status})`,
          },
        })
        await recordMembershipFailure(`Renewal requires action (${paymentIntent.status}).`)
        continue
      }

      await db.$transaction(async (tx) => {
        // Cancellation locks Booking before touching its original credit grant.
        // Take the same lock first so renewal settlement cannot deadlock by
        // holding a grant while cancellation holds the booking.
        const lockedFutureBookingIds =
          await lockFutureMembershipReservationBookings(tx, {
            studioId: plan.studioId,
            clientId: plan.clientId,
            planId: plan.id,
            intervalStart,
            intervalEnd,
          })
        await expireClientCreditGrants(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          now,
        })
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: "SUCCEEDED",
            stripePaymentIntentId: paymentIntent.id,
            stripeChargeId: typeof paymentIntent.latest_charge === "string" ? paymentIntent.latest_charge : null,
            stripeConnectedAccountId: plan.stripeConnectedAccountId,
            stripeProcessor,
          },
        })
        const existingGrant = await tx.clientCreditGrant.findFirst({
          where: {
            clientBookingPlanId: plan.id,
            kind: ClientCreditGrantKind.MEMBERSHIP,
            startsAt: intervalStart,
          },
          select: { id: true },
        })
        let membershipGrantId = existingGrant?.id || null
        if (!membershipGrantId) {
          const grant = await grantClientCredits(tx, {
            studio: plan.studio,
            studioId: plan.studioId,
            clientId: plan.clientId,
            locationId: plan.locationId,
            amount: plan.creditsPerInterval!,
            ledger: {
              reason: "membership_renewal",
              source: "stripe",
              paymentId: payment.id,
              clientBookingPlanId: plan.id,
            },
            grant: {
              kind: ClientCreditGrantKind.MEMBERSHIP,
              title: plan.title,
              startsAt: intervalStart,
              expiresAt: intervalEnd,
              amountPaid: plan.pricePerCycle,
              currency,
            },
          })
          membershipGrantId = grant.grantId
        }
        if (!membershipGrantId) {
          throw new Error("Membership renewal grant was not created")
        }

        const settledFutureBookings = await settleFutureMembershipReservations(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          locationId: plan.locationId,
          planId: plan.id,
          grantId: membershipGrantId,
          paymentId: payment.id,
          intervalStart,
          intervalEnd,
          lockedBookingIds: lockedFutureBookingIds,
        })

        const basePlanUpdate = {
          status: "active",
          currentIntervalStart: intervalStart,
          currentIntervalEnd: intervalEnd,
          nextChargeAt: intervalEnd,
          creditsUsedInInterval: settledFutureBookings,
          lastRenewedAt: now,
          lastBillingAttemptAt: now,
          failedBillingAt: null,
          billingFailureMessage: null,
          metadata: mergeMembershipRebillingState(plan.metadata, null),
        }
        await tx.clientBookingPlan.update({
          where: { id: plan.id },
          data: basePlanUpdate,
        })
      })
      charged += 1
    } catch (error) {
      failed += 1
      const message = error instanceof Error ? error.message : "Membership renewal failed"
      await db.payment.update({
        where: { id: payment.id },
        data: { status: "FAILED", failureMessage: message },
      })
      await recordMembershipFailure(message)
    }
  }

  return {
    processed: plans.length,
    claimed,
    charged,
    failed,
    skipped,
    disabled,
    retrying,
    finalFailed,
    futureBookingsCancelled,
    paused,
    packReconciliation,
    retryPolicy: {
      retries: MEMBERSHIP_REBILL_MAX_RETRIES,
      retryDelayDays: MEMBERSHIP_REBILL_RETRY_DELAY_DAYS,
    },
  }
}

export async function cancelClientBookingPlan(input: {
  planId: string
  clientId: string
  studioId: string
}) {
  const identity = await db.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      clientId: input.clientId,
      studioId: input.studioId,
    },
    select: { id: true },
  })

  if (!identity) {
    return { ok: false as const, code: "not_found" as const }
  }

  const cancelledAt = new Date()
  const result = await db.$transaction(async (tx) => {
    // The renewal worker and cancellation contend on this row. Cancellation
    // cannot revoke authority while provider I/O is already in flight.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${identity.id} FOR UPDATE`
    )
    const bookingPlan = await tx.clientBookingPlan.findFirst({
      where: {
        id: identity.id,
        clientId: input.clientId,
        studioId: input.studioId,
      },
    })
    if (!bookingPlan) return { kind: "NOT_FOUND" as const }
    const accessUntil = bookingPlan.currentIntervalEnd || bookingPlan.nextChargeAt
    if (bookingPlan.status === "billing") {
      return { kind: "BILLING_IN_PROGRESS" as const, accessUntil }
    }
    if (bookingPlan.status === "cancelled" || !bookingPlan.autoRenew) {
      return {
        kind: "ALREADY_CANCELLED" as const,
        accessUntil,
        message:
          bookingPlan.status === "cancelled"
            ? "This plan is already cancelled."
            : bookingPlan.kind === "PACK"
              ? "This class pack does not auto-renew."
              : "This membership is not set to rebill.",
      }
    }

    await tx.clientBookingPlan.update({
      where: { id: bookingPlan.id },
      data: {
        status: bookingPlan.kind === "MEMBERSHIP" ? "ending" : "cancelled",
        autoRenew: false,
        cancelledAt,
        nextChargeAt: accessUntil,
      },
    })
    if (
      bookingPlan.paymentProvider === "RYFT" &&
      bookingPlan.providerAccountScopeId &&
      bookingPlan.providerPaymentMethodId &&
      bookingPlan.initialProviderPaymentId
    ) {
      const [otherPlans, otherEnrollments, otherSubscribers] = await Promise.all([
        tx.clientBookingPlan.count({
          where: {
            id: { not: bookingPlan.id },
            clientId: bookingPlan.clientId,
            kind: bookingPlan.kind,
            paymentProvider: "RYFT",
            providerAccountScopeId: bookingPlan.providerAccountScopeId,
            providerPaymentMethodId: bookingPlan.providerPaymentMethodId,
            initialProviderPaymentId: bookingPlan.initialProviderPaymentId,
            autoRenew: true,
          },
        }),
        bookingPlan.kind === "PACK"
          ? Promise.resolve(0)
          : tx.vaultEnrollment.count({
              where: {
                clientId: bookingPlan.clientId,
                paymentProvider: "RYFT",
                providerAccountScopeId: bookingPlan.providerAccountScopeId,
                providerPaymentMethodId: bookingPlan.providerPaymentMethodId,
                initialProviderPaymentId: bookingPlan.initialProviderPaymentId,
                subscriptionStatus: { in: ["active", "past_due", "paused"] },
              },
            }),
        bookingPlan.kind === "PACK"
          ? Promise.resolve(0)
          : tx.vaultSubscriber.count({
              where: {
                clientId: bookingPlan.clientId,
                paymentProvider: "RYFT",
                providerAccountScopeId: bookingPlan.providerAccountScopeId,
                providerPaymentMethodId: bookingPlan.providerPaymentMethodId,
                initialProviderPaymentId: bookingPlan.initialProviderPaymentId,
                status: { not: "cancelled" },
              },
            }),
      ])
      if (otherPlans + otherEnrollments + otherSubscribers === 0) {
        await revokeRyftStoredPaymentConsentLineage(tx, {
          accountScopeId: bookingPlan.providerAccountScopeId,
          providerPaymentMethodId: bookingPlan.providerPaymentMethodId,
          initialProviderPaymentId: bookingPlan.initialProviderPaymentId,
          clientId: bookingPlan.clientId,
          studioId: bookingPlan.studioId,
          usage: bookingPlan.kind === "PACK" ? "UNSCHEDULED" : "RECURRING",
          revokedAt: cancelledAt,
        })
      }
    }
    return {
      kind: "CANCELLED" as const,
      accessUntil,
      planKind: bookingPlan.kind,
    }
  })

  if (result.kind === "NOT_FOUND") {
    return { ok: false as const, code: "not_found" as const }
  }
  if (result.kind === "BILLING_IN_PROGRESS") {
    return {
      ok: false as const,
      code: "billing_in_progress" as const,
      accessUntil: result.accessUntil,
      message: "A renewal is currently being reconciled. Please retry shortly.",
    }
  }
  if (result.kind === "ALREADY_CANCELLED") {
    return {
      ok: true as const,
      alreadyCancelled: true as const,
      accessUntil: result.accessUntil,
      message: result.message,
    }
  }

  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)

  return {
    ok: true as const,
    alreadyCancelled: false as const,
    accessUntil: result.accessUntil,
    message:
      result.planKind === "PACK"
        ? "Class pack auto-renew has been cancelled. Remaining unexpired credits stay on the account."
        : "Membership rebilling has been cancelled. Current period credits remain usable until the period ends.",
  }
}

export async function pauseClientBookingPlan(input: {
  planId: string
  clientId: string
  studioId: string
  periodOffset?: number
  reason?: string | null
}) {
  const bookingPlan = await db.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      clientId: input.clientId,
      studioId: input.studioId,
      kind: "MEMBERSHIP",
    },
    include: {
      studio: {
        select: { locationScopedCreditsEnabled: true },
      },
    },
  })

  if (!bookingPlan) {
    return { ok: false as const, code: "not_found" as const }
  }

  if (bookingPlan.status !== "active" || !bookingPlan.autoRenew) {
    return { ok: false as const, code: "not_active" as const }
  }

  const pauseWindow = resolveMembershipPauseWindow({
    nextChargeAt: bookingPlan.nextChargeAt,
    billingInterval: bookingPlan.billingInterval,
    billingIntervalCount: bookingPlan.billingIntervalCount,
    periodOffset: input.periodOffset,
  })

  if (!pauseWindow) {
    return { ok: false as const, code: "missing_billing_period" as const }
  }

  const pauseState: MembershipPauseState = {
    intervalStart: pauseWindow.intervalStart.toISOString(),
    intervalEnd: pauseWindow.intervalEnd.toISOString(),
    requestedAt: new Date().toISOString(),
    periodOffset: pauseWindow.periodOffset,
    reason: input.reason || "Client requested membership pause",
  }

  const cancelledBookingIds = await db.$transaction(async (tx) => {
    const cancelledIds = await cancelFutureMembershipReservationBookings(tx, {
      studio: bookingPlan.studio,
      studioId: bookingPlan.studioId,
      clientId: bookingPlan.clientId,
      planId: bookingPlan.id,
      intervalStart: pauseWindow.intervalStart,
      intervalEnd: pauseWindow.intervalEnd,
      reason: "Membership paused for this billing period.",
      source: "membership_client_pause",
    })
    await tx.clientBookingPlan.update({
      where: { id: bookingPlan.id },
      data: {
        metadata: mergeMembershipPauseState(bookingPlan.metadata, pauseState),
        billingFailureMessage: null,
      },
    })
    return cancelledIds
  })
  scheduleCancelledReservationJobs(cancelledBookingIds)
  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)

  return {
    ok: true as const,
    pause: pauseState,
    cancelledFutureBookings: cancelledBookingIds.length,
    message: `Membership billing will pause from ${pauseWindow.intervalStart.toISOString()} to ${pauseWindow.intervalEnd.toISOString()}.`,
  }
}
