import { randomUUID } from "node:crypto"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { scheduleAutomationJobsForBookingCreated, resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import { findBookingCashAllocationMinor } from "@/lib/booking-cash-allocation"
import {
  upsertClientPackAutoRenewPlanInTransaction,
  upsertClientRecurringBookingPlanInTransaction,
} from "@/lib/client-booking-plans"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { db } from "@/lib/db"
import { lockClassSession } from "@/lib/db-locks"
import { decrementClientCredit, grantClientCredits } from "@/lib/location-scoped-credits"
import {
  executeReservedPaymentRefund,
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  reservePaymentRefundAttempt,
} from "@/lib/payment-refund-service"
import { readRyftCheckoutContext } from "@/lib/ryft-payment-safety"
import {
  expireWaitlistHolds,
  getClassAvailabilityWithWaitlist,
  getValidWaitlistClaim,
} from "@/lib/waitlist"

const COMMITTED_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
] as const

function requiredString(context: Record<string, unknown>, key: string) {
  const value = context[key]
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Ryft booking context is missing ${key}`)
  }
  return value.trim()
}

function optionalString(context: Record<string, unknown>, key: string) {
  const value = context[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function positiveInteger(value: unknown, fallback: number) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

function nonNegativeInteger(value: unknown, fallback = 0) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback
}

function nonNegativeMoney(value: unknown, fallback: number) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

function optionalDate(value: unknown) {
  if (typeof value !== "string" || !value) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function bookingRollbackOperationKey(paymentId: string) {
  return `booking-confirm:${paymentId}:rollback:v1`
}

function parseBookingContext(value: unknown) {
  const context = readRyftCheckoutContext(value)
  if (context.kind !== "booking") throw new Error("Payment is not a booking checkout")
  const primarySessionId = requiredString(context, "classSessionId")
  const listedSessionIds = Array.isArray(context.classSessionIds)
    ? context.classSessionIds.filter(
        (entry): entry is string => typeof entry === "string" && Boolean(entry.trim())
      )
    : []
  const classSessionIds = Array.from(
    new Set([primarySessionId, ...listedSessionIds].map((entry) => entry.trim()))
  ).slice(0, 12)
  const seatQuantity = Math.min(10, positiveInteger(context.quantity, 1))
  const quantityBySession = new Map<string, number>()
  if (Array.isArray(context.classSessionQuantities)) {
    for (const entry of context.classSessionQuantities) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
      const row = entry as Record<string, unknown>
      if (typeof row.classSessionId !== "string" || !row.classSessionId.trim()) continue
      quantityBySession.set(
        row.classSessionId.trim(),
        Math.min(10, positiveInteger(row.quantity, seatQuantity))
      )
    }
  }
  const quantities = classSessionIds.map((classSessionId) => ({
    classSessionId,
    quantity: quantityBySession.get(classSessionId) || seatQuantity,
  }))
  const calculatedSeats = quantities.reduce((sum, row) => sum + row.quantity, 0)
  const bookingType = requiredString(context, "bookingType")
  if (!["single", "pack", "intro", "recurring"].includes(bookingType)) {
    throw new Error("Ryft booking context has an invalid booking type")
  }
  return {
    context,
    studioId: requiredString(context, "studioId"),
    clientId: requiredString(context, "clientId"),
    classSessionIds,
    quantities,
    quantityForSession: (id: string) =>
      quantities.find((row) => row.classSessionId === id)?.quantity || seatQuantity,
    seatQuantity,
    totalBookedSeats: positiveInteger(context.totalBookedSeats, calculatedSeats),
    bookingType,
    creditsPurchased: positiveInteger(context.creditsPurchased, 1),
    existingCreditsApplied: nonNegativeInteger(context.existingCreditsApplied),
    offerLabel: requiredString(context, "offerLabel"),
    offerBaseAmountMajor: context.offerBaseAmountMajor,
    autoRenew: context.autoRenew === true || context.autoRenew === "true",
    packExpiresAfterDays: positiveInteger(context.packExpiresAfterDays, 0) || null,
    waitlistClaimId: optionalString(context, "waitlistClaimId"),
    recurringInterval: optionalString(context, "recurringInterval"),
    recurringIntervalCount: positiveInteger(context.recurringIntervalCount, 1),
    currentIntervalStart: optionalDate(context.currentIntervalStart) || new Date(),
    currentIntervalEnd: optionalDate(context.currentIntervalEnd),
    nextChargeAt: optionalDate(context.nextChargeAt),
    trackingCode: optionalString(context, "trackingCode"),
  }
}

async function executeBookingRollback(refundAttemptId: string) {
  const refund = await executeReservedPaymentRefund(refundAttemptId)
  return { refundAttemptId: refund.attempt.id, refundStatus: refund.attempt.status }
}

export async function fulfilRyftBookingPayment(paymentId: string) {
  const initialPayment = await db.payment.findUnique({ where: { id: paymentId } })
  if (!initialPayment) throw new Error("Ryft booking payment not found")
  const parsed = parseBookingContext(initialPayment.checkoutContext)
  if (
    initialPayment.provider !== "RYFT" ||
    initialPayment.status !== "SUCCEEDED" ||
    !initialPayment.providerPaymentSessionId ||
    initialPayment.studioId !== parsed.studioId ||
    initialPayment.clientId !== parsed.clientId
  ) {
    throw new Error("Ryft booking payment is not a captured checkout for this client")
  }

  const runFulfilment = () =>
    db.$transaction(
      async (tx) => {
        for (const id of [...parsed.classSessionIds].sort()) {
          await lockClassSession(tx, id)
        }
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
        )
        const [payment, paymentBookings, rollbackAttempt, committedRefunds] =
          await Promise.all([
            tx.payment.findUnique({
              where: { id: paymentId },
              include: {
                studio: {
                  select: {
                    id: true,
                    subdomain: true,
                    locationScopedCreditsEnabled: true,
                  },
                },
              },
            }),
            tx.booking.findMany({
              where: { paymentId },
              include: {
                classSession: {
                  include: {
                    classType: true,
                    teacher: { include: { user: true } },
                    location: true,
                  },
                },
                client: true,
              },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            }),
            tx.paymentRefund.findFirst({
              where: {
                paymentId,
                source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
              },
              orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
            }),
            tx.paymentRefund.findMany({
              where: {
                paymentId,
                status: { in: [...COMMITTED_REFUND_STATUSES] },
              },
              select: { id: true },
            }),
          ])
        if (!payment) throw new Error("Ryft booking payment disappeared")
        if (
          payment.provider !== "RYFT" ||
          payment.status !== "SUCCEEDED" ||
          !payment.providerPaymentSessionId
        ) {
          throw new Error("Ryft booking payment is no longer fulfillable")
        }
        const invalidBooking = paymentBookings.some(
          (booking) =>
            booking.studioId !== parsed.studioId ||
            booking.clientId !== parsed.clientId ||
            !parsed.classSessionIds.includes(booking.classSessionId)
        )
        const conflictingRefund = committedRefunds.some(
          (refund) => refund.id !== rollbackAttempt?.id
        )
        if (
          invalidBooking ||
          conflictingRefund ||
          (rollbackAttempt && paymentBookings.length > 0)
        ) {
          return { kind: "CONFLICT" as const }
        }

        const reserveRollback = async (reason: string) => {
          const reservation = await reservePaymentRefundAttempt(tx, {
            paymentId,
            amountMinor: Math.trunc(payment.amount),
            operationKey: bookingRollbackOperationKey(paymentId),
            source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
            reason,
          })
          return {
            kind: "ROLLBACK" as const,
            reason,
            refundAttemptId: reservation.attempt.id,
          }
        }
        if (rollbackAttempt) {
          const reservation = await reservePaymentRefundAttempt(tx, {
            paymentId,
            amountMinor: rollbackAttempt.amountMinor,
            operationKey: rollbackAttempt.operationKey,
            source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
            reason: rollbackAttempt.reason,
          })
          return {
            kind: "ROLLBACK" as const,
            reason: rollbackAttempt.reason || "CREATION_ERROR",
            refundAttemptId: reservation.attempt.id,
          }
        }

        const activeBookings = paymentBookings.filter(
          (booking) => booking.status !== "CANCELLED"
        )
        if (activeBookings.length > 0) {
          const expectedSeatCount = parsed.quantities.reduce(
            (sum, entry) => sum + entry.quantity,
            0
          )
          const exactReplay =
            paymentBookings.length === expectedSeatCount &&
            activeBookings.length === expectedSeatCount &&
            parsed.quantities.every(
              (entry) =>
                activeBookings.filter(
                  (booking) => booking.classSessionId === entry.classSessionId
                ).length === entry.quantity
            )
          if (!exactReplay) return { kind: "CONSUMED" as const }
          return {
            kind: "FULFILLED" as const,
            booking: activeBookings[0],
            bookings: activeBookings,
            replayed: true,
          }
        }
        if (paymentBookings.length > 0) return { kind: "CONSUMED" as const }

        const requiresFutureBilling =
          parsed.bookingType === "recurring" ||
          (parsed.bookingType === "pack" && parsed.autoRenew)
        if (requiresFutureBilling) {
          if (
            !payment.providerAccountScopeId ||
            !payment.providerCustomerId ||
            !payment.providerPaymentMethodId ||
            !payment.providerPaymentSessionId
          ) {
            return reserveRollback("STORED_CREDENTIAL_MISSING")
          }
          const usage = parsed.bookingType === "recurring" ? "RECURRING" : "UNSCHEDULED"
          const [method, consent] = await Promise.all([
            tx.paymentMethodReference.findFirst({
              where: {
                provider: "RYFT",
                accountScopeId: payment.providerAccountScopeId,
                providerCustomerId: payment.providerCustomerId,
                providerPaymentMethodId: payment.providerPaymentMethodId,
                studioId: payment.studioId,
                clientId: payment.clientId,
                status: "ACTIVE",
                reusable: true,
              },
              select: { id: true },
            }),
            tx.storedPaymentConsent.findFirst({
              where: {
                provider: "RYFT",
                accountScopeId: payment.providerAccountScopeId,
                providerPaymentMethodId: payment.providerPaymentMethodId,
                initialProviderPaymentId: payment.providerPaymentSessionId,
                studioId: payment.studioId,
                clientId: payment.clientId,
                usage,
                status: "ACTIVE",
              },
              select: { id: true },
            }),
          ])
          if (!method || !consent) return reserveRollback("STORED_CREDENTIAL_MISSING")
        }

        const sessions = await tx.classSession.findMany({
          where: { id: { in: parsed.classSessionIds }, studioId: parsed.studioId },
          include: {
            classType: true,
            teacher: { include: { user: true } },
            location: true,
          },
        })
        const orderedSessions = parsed.classSessionIds
          .map((id) => sessions.find((session) => session.id === id))
          .filter((session): session is NonNullable<typeof session> => Boolean(session))
        const firstSession = orderedSessions[0]
        if (!firstSession || orderedSessions.length !== parsed.classSessionIds.length) {
          return reserveRollback("NOT_FOUND")
        }
        if (orderedSessions.some((session) => session.startTime < new Date())) {
          return reserveRollback("STARTED")
        }
        for (const session of orderedSessions) await expireWaitlistHolds(tx, session.id)
        const waitlistClaim = parsed.waitlistClaimId
          ? await getValidWaitlistClaim(tx, {
              waitlistId: parsed.waitlistClaimId,
              clientId: parsed.clientId,
              studioId: parsed.studioId,
              classSessionId: firstSession.id,
            })
          : null
        if (parsed.waitlistClaimId && !waitlistClaim) {
          return reserveRollback("CLAIM_INVALID")
        }

        const duplicate = await tx.booking.findFirst({
          where: {
            clientId: parsed.clientId,
            classSessionId: { in: parsed.classSessionIds },
            status: { in: ["CONFIRMED", "PENDING"] },
          },
          select: { id: true, paymentId: true },
        })
        if (
          duplicate &&
          duplicate.paymentId !== payment.id &&
          (parsed.classSessionIds.length > 1 || parsed.totalBookedSeats === 1)
        ) {
          return reserveRollback("DUPLICATE")
        }
        if (parsed.bookingType === "intro") {
          const previous = await tx.booking.findFirst({
            where: {
              clientId: parsed.clientId,
              studioId: parsed.studioId,
              status: { not: "CANCELLED" },
            },
            select: { id: true },
          })
          if (previous) return reserveRollback("INTRO_INELIGIBLE")
        }
        for (const session of orderedSessions) {
          const availability = await getClassAvailabilityWithWaitlist(tx, session.id, {
            ignoreWaitlistId: waitlistClaim?.id || null,
          })
          if (!availability || availability.spotsLeft < parsed.quantityForSession(session.id)) {
            return reserveRollback("FULL")
          }
        }

        const paidAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
        const unitAmount = paidAmount / parsed.totalBookedSeats
        const groupId =
          parsed.totalBookedSeats > 1 ? `bg_${randomUUID().replace(/-/g, "")}` : null
        const bookings = []
        let globalSeat = 0
        for (const session of orderedSessions) {
          const quantity = parsed.quantityForSession(session.id)
          for (let seat = 0; seat < quantity; seat += 1) {
            globalSeat += 1
            const creditFunded =
              parsed.bookingType === "single"
                ? globalSeat <= parsed.existingCreditsApplied
                : globalSeat <= parsed.creditsPurchased + parsed.existingCreditsApplied
            const allocation = findBookingCashAllocationMinor(
              payment.bookingCashAllocations,
              session.id,
              seat + 1
            )
            const booking = await tx.booking.create({
              data: {
                clientId: parsed.clientId,
                classSessionId: session.id,
                studioId: parsed.studioId,
                status: "CONFIRMED",
                paymentId: payment.id,
                paidAmount: unitAmount,
                cashPaidAmountMinor:
                  allocation ??
                  (creditFunded
                    ? 0
                    : parsed.totalBookedSeats === 1
                      ? Math.trunc(payment.amount)
                      : null),
                bookingGroupId: groupId,
                seatNumber: seat + 1,
                attendeeName: seat === 0 ? null : `Guest ${seat + 1}`,
                isPrimarySeat: globalSeat === 1,
              },
              include: {
                classSession: {
                  include: {
                    classType: true,
                    teacher: { include: { user: true } },
                    location: true,
                  },
                },
                client: true,
              },
            })
            bookings.push(booking)
          }
        }
        const booking = bookings[0]
        let grantId: string | null = null
        if (["pack", "recurring", "intro"].includes(parsed.bookingType)) {
          const packExpiry = parsed.packExpiresAfterDays
            ? new Date(Date.now() + parsed.packExpiresAfterDays * 86_400_000)
            : null
          const grant = await grantClientCredits(tx, {
            studio: payment.studio,
            studioId: parsed.studioId,
            clientId: parsed.clientId,
            locationId: firstSession.location.id,
            amount: parsed.creditsPurchased,
            ledger: {
              reason:
                parsed.bookingType === "recurring"
                  ? "membership_initial_grant"
                  : "pack_purchase",
              source: "ryft",
              bookingId: booking.id,
              paymentId: payment.id,
            },
            grant: {
              kind:
                parsed.bookingType === "recurring"
                  ? ClientCreditGrantKind.MEMBERSHIP
                  : ClientCreditGrantKind.PACK,
              title: parsed.offerLabel,
              startsAt:
                parsed.bookingType === "recurring"
                  ? parsed.currentIntervalStart
                  : new Date(),
              expiresAt:
                parsed.bookingType === "recurring"
                  ? parsed.currentIntervalEnd
                  : packExpiry,
              amountPaid: nonNegativeMoney(parsed.offerBaseAmountMajor, paidAmount),
              currency: payment.currency,
            },
          })
          grantId = grant.grantId
          for (const booked of bookings.slice(0, parsed.creditsPurchased)) {
            const debit = await decrementClientCredit(tx, {
              studio: payment.studio,
              studioId: parsed.studioId,
              clientId: parsed.clientId,
              locationId: firstSession.location.id,
              ledger: {
                reason:
                  parsed.bookingType === "recurring"
                    ? "membership_booking"
                    : "pack_booking",
                source: "ryft",
                bookingId: booked.id,
                paymentId: payment.id,
              },
            })
            if (!debit.ok) throw new Error("Unable to apply purchased booking credit")
          }
          for (const booked of bookings.slice(
            parsed.creditsPurchased,
            parsed.creditsPurchased + parsed.existingCreditsApplied
          )) {
            const debit = await decrementClientCredit(tx, {
              studio: payment.studio,
              studioId: parsed.studioId,
              clientId: parsed.clientId,
              locationId: firstSession.location.id,
              ledger: {
                reason:
                  parsed.bookingType === "recurring"
                    ? "membership_booking"
                    : "pack_booking",
                source: "existing_credit",
                bookingId: booked.id,
                paymentId: payment.id,
              },
            })
            if (!debit.ok) throw new Error("Unable to apply existing booking credit")
          }
        } else {
          for (const booked of bookings.slice(0, parsed.existingCreditsApplied)) {
            const debit = await decrementClientCredit(tx, {
              studio: payment.studio,
              studioId: parsed.studioId,
              clientId: parsed.clientId,
              locationId: booked.classSession.location.id,
              ledger: {
                reason: "booking",
                source: "existing_credit",
                bookingId: booked.id,
                paymentId: payment.id,
              },
            })
            if (!debit.ok) throw new Error("Unable to apply existing booking credit")
          }
        }

        let planId: string | null = null
        if (parsed.bookingType === "pack" && parsed.autoRenew) {
          const plan = await upsertClientPackAutoRenewPlanInTransaction(tx, {
            studioId: parsed.studioId,
            clientId: parsed.clientId,
            classTypeName: firstSession.classType.name,
            teacherName: `${firstSession.teacher.user.firstName} ${firstSession.teacher.user.lastName}`,
            locationName: firstSession.location.name,
            locationId: firstSession.location.id,
            creditsPerRenewal: parsed.creditsPurchased,
            pricePerCycle: nonNegativeMoney(parsed.offerBaseAmountMajor, paidAmount),
            currency: payment.currency,
            paymentProvider: "RYFT",
            providerAccountScopeId: payment.providerAccountScopeId,
            providerCustomerId: payment.providerCustomerId,
            providerPaymentMethodId: payment.providerPaymentMethodId,
            initialProviderPaymentId: payment.providerPaymentSessionId,
            expiresAfterDays: parsed.packExpiresAfterDays,
          })
          planId = plan.id
        } else if (parsed.bookingType === "recurring") {
          const intervalEnd =
            parsed.currentIntervalEnd || parsed.nextChargeAt || parsed.currentIntervalStart
          const plan = await upsertClientRecurringBookingPlanInTransaction(tx, {
            studioId: parsed.studioId,
            clientId: parsed.clientId,
            classTypeName: firstSession.classType.name,
            teacherName: `${firstSession.teacher.user.firstName} ${firstSession.teacher.user.lastName}`,
            locationName: firstSession.location.name,
            locationId: firstSession.location.id,
            pricePerCycle: nonNegativeMoney(parsed.offerBaseAmountMajor, paidAmount),
            currency: payment.currency,
            paymentProvider: "RYFT",
            providerAccountScopeId: payment.providerAccountScopeId,
            providerCustomerId: payment.providerCustomerId,
            providerPaymentMethodId: payment.providerPaymentMethodId,
            initialProviderPaymentId: payment.providerPaymentSessionId,
            nextChargeAt: parsed.nextChargeAt || intervalEnd,
            title: parsed.offerLabel,
            description: `${parsed.creditsPurchased} class credit${parsed.creditsPurchased === 1 ? "" : "s"} per billing period.`,
            billingInterval: parsed.recurringInterval === "month" ? "month" : "week",
            billingIntervalCount: parsed.recurringIntervalCount,
            creditsPerInterval: parsed.creditsPurchased,
            currentIntervalStart: parsed.currentIntervalStart,
            currentIntervalEnd: intervalEnd,
          })
          planId = plan.id
        }
        if (grantId && planId) {
          await tx.clientCreditGrant.update({
            where: { id: grantId },
            data: { clientBookingPlanId: planId },
          })
          await tx.clientCreditLedger.updateMany({
            where: { clientCreditGrantId: grantId },
            data: { clientBookingPlanId: planId },
          })
        }
        if (waitlistClaim) {
          await tx.waitlist.update({
            where: { id: waitlistClaim.id },
            data: { status: "CLAIMED", expiresAt: null },
          })
        }
        return {
          kind: "FULFILLED" as const,
          booking,
          bookings,
          replayed: false,
        }
      },
      { maxWait: 10_000, timeout: 30_000 }
    )

  let decision
  try {
    decision = await runFulfilment()
  } catch (error) {
    console.error("[RYFT] Captured booking fulfilment transaction failed:", error)
    decision = await db.$transaction(async (tx) => {
      for (const id of [...parsed.classSessionIds].sort()) await lockClassSession(tx, id)
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
      )
      const [bookings, rollback] = await Promise.all([
        tx.booking.findMany({
          where: { paymentId, status: { not: "CANCELLED" } },
          include: {
            classSession: {
              include: {
                classType: true,
                teacher: { include: { user: true } },
                location: true,
              },
            },
            client: true,
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
        tx.paymentRefund.findFirst({
          where: {
            paymentId,
            source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          },
          orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
        }),
      ])
      if (bookings.length > 0) {
        return {
          kind: "FULFILLED" as const,
          booking: bookings[0],
          bookings,
          replayed: true,
        }
      }
      const reservation = await reservePaymentRefundAttempt(tx, {
        paymentId,
        amountMinor: rollback?.amountMinor || Math.trunc(initialPayment.amount),
        operationKey: rollback?.operationKey || bookingRollbackOperationKey(paymentId),
        source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
        reason: rollback?.reason || "CREATION_ERROR",
      })
      return {
        kind: "ROLLBACK" as const,
        reason: rollback?.reason || "CREATION_ERROR",
        refundAttemptId: reservation.attempt.id,
      }
    })
  }

  if (decision.kind === "ROLLBACK") {
    const refund = await executeBookingRollback(decision.refundAttemptId)
    return { ...decision, refund }
  }
  if (decision.kind !== "FULFILLED") return decision
  for (const booking of decision.bookings) {
    await scheduleAutomationJobsForBookingCreated(booking.id)
  }
  await resyncMembershipExpiringAutomationJobsForClient(
    parsed.studioId,
    parsed.clientId
  )
  return {
    ...decision,
    trackingCode: parsed.trackingCode,
    requestedQuantity: parsed.seatQuantity,
  }
}
