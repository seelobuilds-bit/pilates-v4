import { randomUUID } from "node:crypto"
import { Prisma, type PaymentRefund } from "@prisma/client"
import { scheduleAutomationJobsForBookingCancelled } from "./automation-jobs"
import { toMajorCurrencyAmount } from "./currency-minor-units"
import { db } from "./db"
import { lockClassSession } from "./db-locks"
import {
  sendBookingCancellationEmail,
  sendWaitlistNotificationEmail,
} from "./email"
import { PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION } from "./payment-refund-service"
import { buildWaitlistClaimUrl, getAppBaseUrl } from "./studio-links"
import { processWaitlistQueue } from "./waitlist"

// A refund can remain pending until after attendance is marked. Once the
// payment provider succeeds for the exact booking operation, the returned
// money is authoritative and the booking must not remain COMPLETED/NO_SHOW.
const CANCELLABLE_BOOKING_STATUSES = new Set([
  "PENDING",
  "CONFIRMED",
  "COMPLETED",
  "NO_SHOW",
])
const FINALIZATION_MARKER_NAMESPACE = "stripe-refund-booking-cancellation"
const SIDE_EFFECT_CLAIM_TTL_MS = 2 * 60 * 1_000

type RefundCancellationType = "FREE" | "LATE" | "NO_REFUND"
type FinalizationSideEffect = "client-email" | "waitlist" | "automation"

type EligibleRefundAttempt = Pick<
  PaymentRefund,
  | "id"
  | "paymentId"
  | "studioId"
  | "bookingId"
  | "operationKey"
  | "stripeRefundId"
  | "providerRefundId"
  | "provider"
  | "providerAccountId"
  | "amountMinor"
  | "currency"
  | "source"
  | "reason"
  | "status"
>

type ExactBookingCancellationRefundAttempt = EligibleRefundAttempt & {
  bookingId: string
  refundProvider: string
  refundReference: string
}

type CancellationClaim =
  | { ignored: true; reason: string }
  | {
      ignored: false
      attempt: ExactBookingCancellationRefundAttempt
      bookingId: string
      classSessionId: string
      cancelledAt: Date
      newlyCancelled: boolean
    }

export type RefundedBookingCancellationResult =
  | { ignored: true; reason: string }
  | {
      ignored: false
      bookingId: string
      paymentRefundId: string
      newlyCancelled: boolean
      sideEffects: Record<FinalizationSideEffect, "COMPLETED">
    }

export function isSucceededBookingCancellationRefund(
  refund: Pick<
    PaymentRefund,
    | "source"
    | "status"
    | "bookingId"
    | "stripeRefundId"
    | "providerRefundId"
    | "provider"
    | "providerAccountId"
  >
) {
  return Boolean(
    refund.source === PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION &&
      refund.status === "SUCCEEDED" &&
      refund.bookingId &&
      exactBookingCancellationRefundIdentity(refund)
  )
}

function exactBookingCancellationRefundIdentity(
  refund: Pick<
    PaymentRefund,
    | "stripeRefundId"
    | "providerRefundId"
    | "provider"
    | "providerAccountId"
  >
) {
  if (
    refund.providerRefundId &&
    refund.provider &&
    refund.providerAccountId
  ) {
    return {
      refundProvider: refund.provider,
      refundReference: refund.providerRefundId,
    }
  }
  if (refund.stripeRefundId) {
    return {
      refundProvider: "STRIPE",
      refundReference: refund.stripeRefundId,
    }
  }
  return null
}

export function resolveRefundCancellationType(
  reason: string | null | undefined
): RefundCancellationType | null {
  const normalized = String(reason || "")
    .trim()
    .toUpperCase()
  // An owner-issued full refund is an explicit free cancellation. Retain the
  // exact sentence used by the first staging Preview so an already-succeeded
  // provider refund can finish its booking without editing the refund ledger.
  if (
    /^OWNER_FULL(?:_STRIPE)?_REFUND_V\d+$/.test(normalized) ||
    normalized === "OWNER ISSUED A FULL REFUND THROUGH CURRENT"
  ) {
    return "FREE"
  }
  const match = normalized.match(/^CLIENT_(FREE|LATE|NO_REFUND)_V\d+$/)
  return (match?.[1] as RefundCancellationType | undefined) || null
}

export function buildRefundedBookingCancellationMarker(paymentRefundId: string) {
  return `[${FINALIZATION_MARKER_NAMESPACE}:${paymentRefundId}]`
}

export function buildRefundedBookingCancellationCompletionMarker(
  paymentRefundId: string,
  sideEffect: string
) {
  return `[${FINALIZATION_MARKER_NAMESPACE}:${paymentRefundId}:${sideEffect}:complete]`
}

function buildSideEffectClaimMarker(paymentRefundId: string, sideEffect: string) {
  return `[${FINALIZATION_MARKER_NAMESPACE}:${paymentRefundId}:${sideEffect}:claim]`
}

function buildSideEffectClaimFailedMarker(paymentRefundId: string, sideEffect: string) {
  return `[${FINALIZATION_MARKER_NAMESPACE}:${paymentRefundId}:${sideEffect}:claim-failed]`
}

function buildWaitlistSelectionMarkerPrefix(paymentRefundId: string) {
  return `[${FINALIZATION_MARKER_NAMESPACE}:${paymentRefundId}:waitlist:selected:`
}

function buildWaitlistSelectionMarker(paymentRefundId: string, waitlistIds: string[]) {
  return `${buildWaitlistSelectionMarkerPrefix(paymentRefundId)}${
    waitlistIds.length > 0 ? waitlistIds.join(",") : "none"
  }]`
}

function parseWaitlistSelection(notes: string, paymentRefundId: string) {
  const prefix = buildWaitlistSelectionMarkerPrefix(paymentRefundId)
  const start = notes.indexOf(prefix)
  if (start < 0) return null
  const payloadStart = start + prefix.length
  const payloadEnd = notes.indexOf("]", payloadStart)
  if (payloadEnd < 0) throw new Error("Refund waitlist selection marker is malformed")
  const payload = notes.slice(payloadStart, payloadEnd)
  if (payload === "none") return []
  const ids = payload.split(",")
  if (ids.some((id) => !/^[A-Za-z0-9_-]+$/.test(id))) {
    throw new Error("Refund waitlist selection contains an invalid id")
  }
  return ids
}

function normalizedSingleLine(value: string | null | undefined) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500)
}

function appendNoteLine(notes: string | null, at: Date, line: string) {
  const nextLine = `[${at.toISOString()}] ${line}`
  return notes ? `${notes}\n${nextLine}` : nextLine
}

async function lockBooking(tx: Prisma.TransactionClient, bookingId: string) {
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`
  )
}

function buildCancellationAudit(
  attempt: ExactBookingCancellationRefundAttempt
) {
  return [
    "Client cancellation finalized after the payment provider confirmed the refund",
    `paymentRefundAttemptId=${attempt.id}`,
    `refundProvider=${attempt.refundProvider}`,
    `providerRefundId=${attempt.refundReference}`,
    `paymentId=${attempt.paymentId}`,
    `operationKey=${normalizedSingleLine(attempt.operationKey)}`,
    `reason=${normalizedSingleLine(attempt.reason) || "unspecified"}`,
    `amountMinor=${attempt.amountMinor}`,
    `currency=${attempt.currency.toUpperCase()}`,
  ].join("; ")
}

async function claimExactBookingCancellation(
  paymentRefundId: string
): Promise<CancellationClaim> {
  const seed = await db.paymentRefund.findUnique({
    where: { id: paymentRefundId },
    select: {
      source: true,
      status: true,
      bookingId: true,
      stripeRefundId: true,
      providerRefundId: true,
      provider: true,
      providerAccountId: true,
      booking: { select: { classSessionId: true } },
    },
  })

  if (!seed) return { ignored: true, reason: "Payment refund attempt was not found" }
  if (!isSucceededBookingCancellationRefund(seed)) {
    return {
      ignored: true,
      reason: "Refund is not a succeeded, exact-booking cancellation attempt",
    }
  }
  if (!seed.bookingId || !seed.booking) {
    throw new Error("Succeeded booking cancellation refund has no resolvable exact booking")
  }

  const seedBookingId = seed.bookingId
  const seedClassSessionId = seed.booking.classSessionId

  return db.$transaction(async (tx): Promise<CancellationClaim> => {
    // Always lock capacity before the booking so cancellation and booking flows
    // use the same global lock order.
    await lockClassSession(tx, seedClassSessionId)
    await lockBooking(tx, seedBookingId)

    const attempt = await tx.paymentRefund.findUnique({
      where: { id: paymentRefundId },
    })
    if (!attempt) throw new Error("Payment refund attempt disappeared during finalization")
    if (!isSucceededBookingCancellationRefund(attempt)) {
      return {
        ignored: true,
        reason: "Refund no longer qualifies for booking cancellation finalization",
      }
    }
    const refundIdentity = exactBookingCancellationRefundIdentity(attempt)
    if (attempt.bookingId !== seedBookingId || !refundIdentity) {
      throw new Error("Payment refund exact-booking identity changed during finalization")
    }

    const booking = await tx.booking.findUnique({
      where: { id: seedBookingId },
      select: {
        id: true,
        status: true,
        notes: true,
        paymentId: true,
        studioId: true,
        classSessionId: true,
      },
    })
    if (!booking) throw new Error("Exact booking disappeared during refund finalization")
    if (
      booking.paymentId !== attempt.paymentId ||
      booking.studioId !== attempt.studioId ||
      booking.classSessionId !== seedClassSessionId
    ) {
      throw new Error("Succeeded refund does not match the exact booking payment, studio, and class")
    }

    const exactAttempt = {
      ...attempt,
      bookingId: seedBookingId,
      ...refundIdentity,
    }
    if (!resolveRefundCancellationType(exactAttempt.reason)) {
      throw new Error("Succeeded refund has no recognized immutable cancellation policy reason")
    }
    const marker = buildRefundedBookingCancellationMarker(attempt.id)

    if (booking.status === "CANCELLED") {
      if (!booking.notes?.includes(marker)) {
        return {
          ignored: true,
          reason: "Exact booking was already cancelled by another completed flow",
        }
      }
      const existing = await tx.booking.findUnique({
        where: { id: booking.id },
        select: { cancelledAt: true },
      })
      if (!existing?.cancelledAt) {
        throw new Error("Refund-finalized booking is cancelled without a cancellation timestamp")
      }
      return {
        ignored: false,
        attempt: exactAttempt,
        bookingId: booking.id,
        classSessionId: booking.classSessionId,
        cancelledAt: existing.cancelledAt,
        newlyCancelled: false,
      }
    }

    if (!CANCELLABLE_BOOKING_STATUSES.has(booking.status)) {
      return {
        ignored: true,
        reason: `Exact booking is ${booking.status} and cannot be cancelled by a refund webhook`,
      }
    }

    const cancelledAt = new Date()
    const cancellationAudit = buildCancellationAudit(exactAttempt)
    await tx.booking.update({
      where: { id: booking.id },
      data: {
        status: "CANCELLED",
        cancelledAt,
        cancellationReason: cancellationAudit,
        notes: appendNoteLine(booking.notes, cancelledAt, `${marker} ${cancellationAudit}`),
      },
    })

    return {
      ignored: false,
      attempt: exactAttempt,
      bookingId: booking.id,
      classSessionId: booking.classSessionId,
      cancelledAt,
      newlyCancelled: true,
    }
  })
}

function assertValidSideEffectKey(sideEffect: string) {
  if (!/^[a-z0-9:_-]+$/.test(sideEffect)) {
    throw new Error("Refund cancellation side-effect key is invalid")
  }
}

async function claimSideEffect(args: {
  bookingId: string
  classSessionId: string
  paymentRefundId: string
  sideEffect: string
}) {
  assertValidSideEffectKey(args.sideEffect)
  const baseMarker = buildRefundedBookingCancellationMarker(args.paymentRefundId)
  const completionMarker = buildRefundedBookingCancellationCompletionMarker(
    args.paymentRefundId,
    args.sideEffect
  )
  const claimMarker = buildSideEffectClaimMarker(
    args.paymentRefundId,
    args.sideEffect
  )
  const failedMarker = buildSideEffectClaimFailedMarker(
    args.paymentRefundId,
    args.sideEffect
  )

  return db.$transaction(async (tx) => {
    await lockClassSession(tx, args.classSessionId)
    await lockBooking(tx, args.bookingId)
    const booking = await tx.booking.findUnique({
      where: { id: args.bookingId },
      select: { status: true, notes: true },
    })
    if (
      !booking ||
      booking.status !== "CANCELLED" ||
      !booking.notes?.includes(baseMarker)
    ) {
      throw new Error("Cannot claim a side effect for an unverified refund cancellation")
    }
    if (booking.notes.includes(completionMarker)) {
      return { status: "COMPLETED" as const }
    }

    let latestClaim: { token: string; expiresAtMs: number } | null = null
    for (const line of booking.notes.split("\n")) {
      if (!line.includes(claimMarker)) continue
      const match = line.match(/ token=([0-9a-f-]+); expiresAtMs=(\d+)/i)
      if (!match) continue
      latestClaim = { token: match[1], expiresAtMs: Number(match[2]) }
    }
    if (
      latestClaim &&
      !booking.notes.includes(`${failedMarker} token=${latestClaim.token}`) &&
      latestClaim.expiresAtMs > Date.now()
    ) {
      return {
        status: "IN_PROGRESS" as const,
        expiresAt: new Date(latestClaim.expiresAtMs),
      }
    }

    const token = randomUUID()
    const expiresAtMs = Date.now() + SIDE_EFFECT_CLAIM_TTL_MS

    await tx.booking.update({
      where: { id: args.bookingId },
      data: {
        notes: appendNoteLine(
          booking.notes,
          new Date(),
          `${claimMarker} token=${token}; expiresAtMs=${expiresAtMs}`
        ),
      },
    })
    return { status: "CLAIMED" as const, token }
  })
}

async function appendSideEffectState(args: {
  bookingId: string
  classSessionId: string
  paymentRefundId: string
  marker: string
  detail: string
}) {
  await db.$transaction(async (tx) => {
    await lockClassSession(tx, args.classSessionId)
    await lockBooking(tx, args.bookingId)
    const booking = await tx.booking.findUnique({
      where: { id: args.bookingId },
      select: { status: true, notes: true },
    })
    const baseMarker = buildRefundedBookingCancellationMarker(args.paymentRefundId)
    if (
      !booking ||
      booking.status !== "CANCELLED" ||
      !booking.notes?.includes(baseMarker)
    ) {
      throw new Error("Cannot record a side effect for an unverified refund cancellation")
    }
    if (booking.notes.includes(args.marker)) return
    await tx.booking.update({
      where: { id: args.bookingId },
      data: {
        notes: appendNoteLine(
          booking.notes,
          new Date(),
          `${args.marker} ${args.detail}`
        ),
      },
    })
  })
}

async function runDurableSideEffect(args: {
  bookingId: string
  classSessionId: string
  paymentRefundId: string
  sideEffect: string
  callback: () => Promise<void>
}) {
  const claim = await claimSideEffect(args)
  if (claim.status === "COMPLETED") return
  if (claim.status === "IN_PROGRESS") {
    throw new Error(
      `Refund cancellation side effect ${args.sideEffect} is already in progress until ${claim.expiresAt.toISOString()}`
    )
  }

  try {
    await args.callback()
  } catch (error) {
    const failureMarker = buildSideEffectClaimFailedMarker(
      args.paymentRefundId,
      args.sideEffect
    )
    try {
      await appendSideEffectState({
        ...args,
        marker: `${failureMarker} token=${claim.token}`,
        detail: normalizedSingleLine(
          `failed=${error instanceof Error ? error.message : String(error)}`
        ),
      })
    } catch (markerError) {
      throw new Error(
        `Side effect failed and its retry marker could not be recorded: ${
          error instanceof Error ? error.message : String(error)
        }; marker=${markerError instanceof Error ? markerError.message : String(markerError)}`
      )
    }
    throw error
  }

  await appendSideEffectState({
    ...args,
    marker: buildRefundedBookingCancellationCompletionMarker(
      args.paymentRefundId,
      args.sideEffect
    ),
    detail: `${args.sideEffect} completed; token=${claim.token}`,
  })
}

async function loadOrPromoteWaitlistNotifications(args: {
  bookingId: string
  classSessionId: string
  studioId: string
  paymentRefundId: string
  cancelledAt: Date
}) {
  return db.$transaction(async (tx) => {
    await lockClassSession(tx, args.classSessionId)
    await lockBooking(tx, args.bookingId)
    const booking = await tx.booking.findUnique({
      where: { id: args.bookingId },
      select: { status: true, notes: true, studioId: true, classSessionId: true },
    })
    const baseMarker = buildRefundedBookingCancellationMarker(args.paymentRefundId)
    if (
      !booking ||
      booking.status !== "CANCELLED" ||
      booking.studioId !== args.studioId ||
      booking.classSessionId !== args.classSessionId ||
      !booking.notes?.includes(baseMarker)
    ) {
      throw new Error("Cannot select a waitlist for an unverified refund cancellation")
    }

    const selectedIds = parseWaitlistSelection(booking.notes, args.paymentRefundId)
    if (selectedIds) {
      if (selectedIds.length === 0) return []
      return tx.waitlist.findMany({
        where: {
          id: { in: selectedIds },
          classSessionId: args.classSessionId,
          studioId: args.studioId,
          status: "NOTIFIED",
        },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        include: {
          client: true,
          classSession: {
            include: {
              classType: true,
              teacher: { include: { user: true } },
              location: true,
            },
          },
        },
      })
    }

    const { notified } = await processWaitlistQueue(tx, {
      classSessionId: args.classSessionId,
      studioId: args.studioId,
      now: args.cancelledAt,
    })
    await tx.booking.update({
      where: { id: args.bookingId },
      data: {
        notes: appendNoteLine(
          booking.notes,
          new Date(),
          buildWaitlistSelectionMarker(
            args.paymentRefundId,
            notified.map((entry) => entry.id)
          )
        ),
      },
    })
    return notified
  })
}

function sideEffectErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Finalize a booking only from a durable, succeeded refund attempt that already
 * names that exact booking. This deliberately never searches for or infers a
 * booking from a Payment or Stripe object.
 */
export async function finalizeSucceededBookingCancellationRefund(
  paymentRefundId: string
): Promise<RefundedBookingCancellationResult> {
  const normalizedAttemptId = paymentRefundId.trim()
  if (!normalizedAttemptId) {
    return { ignored: true, reason: "Payment refund attempt id is required" }
  }

  const claim = await claimExactBookingCancellation(normalizedAttemptId)
  if (claim.ignored) return claim

  const booking = await db.booking.findUnique({
    where: { id: claim.bookingId },
    include: {
      studio: true,
      client: true,
      classSession: {
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      },
    },
  })
  if (!booking) throw new Error("Refund-finalized booking disappeared before side effects")
  if (
    booking.status !== "CANCELLED" ||
    booking.classSessionId !== claim.classSessionId ||
    !booking.notes?.includes(buildRefundedBookingCancellationMarker(claim.attempt.id))
  ) {
    throw new Error("Refund-finalized booking failed its side-effect safety check")
  }

  const completion: Partial<Record<FinalizationSideEffect, "COMPLETED">> = {}
  const failures: string[] = []
  const runSideEffect = async (
    sideEffect: FinalizationSideEffect,
    callback: () => Promise<void>
  ) => {
    try {
      await runDurableSideEffect({
        bookingId: booking.id,
        classSessionId: booking.classSessionId,
        paymentRefundId: claim.attempt.id,
        sideEffect,
        callback,
      })
      completion[sideEffect] = "COMPLETED"
    } catch (error) {
      failures.push(`${sideEffect}: ${sideEffectErrorMessage(error)}`)
    }
  }

  await runSideEffect("waitlist", async () => {
    // A pending refund can settle after attendance has already been marked.
    // Finalize the exact booking, but never promote or notify a waitlist for a
    // class that has already started.
    if (booking.classSession.startTime <= claim.cancelledAt) return

    const notified = await loadOrPromoteWaitlistNotifications({
      bookingId: booking.id,
      classSessionId: booking.classSessionId,
      studioId: booking.studioId,
      paymentRefundId: claim.attempt.id,
      cancelledAt: claim.cancelledAt,
    })
    const requestOrigin = getAppBaseUrl(process.env.NEXT_PUBLIC_APP_URL)
    const recipientFailures: string[] = []
    for (const entry of notified) {
      try {
        await runDurableSideEffect({
          bookingId: booking.id,
          classSessionId: booking.classSessionId,
          paymentRefundId: claim.attempt.id,
          sideEffect: `waitlist-recipient:${entry.id}`,
          callback: async () => {
            const result = await sendWaitlistNotificationEmail({
              studioId: booking.studioId,
              studioName: booking.studio.name,
              clientId: entry.client.id,
              clientEmail: entry.client.email,
              clientPhone: entry.client.phone,
              clientName: entry.client.firstName,
              className: entry.classSession.classType.name,
              teacherName: `${entry.classSession.teacher.user.firstName} ${entry.classSession.teacher.user.lastName}`.trim(),
              locationName: entry.classSession.location.name,
              startTime: entry.classSession.startTime,
              timeZone:
                entry.classSession.timezone ||
                entry.classSession.location.timezone ||
                booking.studio.timezone ||
                undefined,
              position: entry.position,
              claimUrl: buildWaitlistClaimUrl({
                subdomain: booking.studio.subdomain,
                waitlistId: entry.id,
                requestOrigin,
              }),
              expiresAt: entry.expiresAt,
            })
            if (!result.success) {
              throw new Error(
                result.error || "A waitlist notification could not be delivered"
              )
            }
          },
        })
      } catch (error) {
        recipientFailures.push(
          `${entry.id}: ${sideEffectErrorMessage(error)}`
        )
      }
    }
    if (recipientFailures.length > 0) {
      throw new Error(`Waitlist recipients failed: ${recipientFailures.join("; ")}`)
    }
  })

  await runSideEffect("automation", async () => {
    await scheduleAutomationJobsForBookingCancelled(booking.id)
  })

  await runSideEffect("client-email", async () => {
    const cancellationType = resolveRefundCancellationType(claim.attempt.reason)
    if (!cancellationType) {
      throw new Error("Refund attempt has no recognized cancellation policy reason")
    }
    const email = await sendBookingCancellationEmail({
      studioId: booking.studioId,
      studioName: booking.studio.name,
      clientEmail: booking.client.email,
      clientName: booking.client.firstName,
      booking: {
        bookingId: booking.id,
        className: booking.classSession.classType.name,
        teacherName: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`.trim(),
        locationName: booking.classSession.location.name,
        startTime: booking.classSession.startTime,
        endTime: booking.classSession.endTime,
        timeZone:
          booking.classSession.timezone ||
          booking.classSession.location.timezone ||
          booking.studio.timezone ||
          undefined,
        status: booking.status,
      },
      refundAmount: toMajorCurrencyAmount(
        claim.attempt.amountMinor,
        claim.attempt.currency
      ),
      refundCurrency: claim.attempt.currency,
      cancellationType,
    })
    if (!email.success) {
      throw new Error(email.error || "Cancellation email could not be delivered")
    }
  })

  if (failures.length > 0) {
    throw new Error(
      `Refund-confirmed booking cancellation side effects failed: ${failures.join("; ")}`
    )
  }

  console.log("[WEBHOOK] Finalized booking from exact succeeded refund attempt", {
    paymentRefundId: claim.attempt.id,
    refundProvider: claim.attempt.refundProvider,
    providerRefundId: claim.attempt.refundReference,
    bookingId: booking.id,
    newlyCancelled: claim.newlyCancelled,
  })

  return {
    ignored: false,
    bookingId: booking.id,
    paymentRefundId: claim.attempt.id,
    newlyCancelled: claim.newlyCancelled,
    sideEffects: completion as Record<FinalizationSideEffect, "COMPLETED">,
  }
}
