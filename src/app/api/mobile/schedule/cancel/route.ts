import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { releaseFreeClassPromotionForCancelledBooking } from "@/lib/promotions"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"
import { sendBookingCancellationEmail, sendWaitlistNotificationEmail } from "@/lib/email"
import {
  type CancellationRefundStatus,
  classifyBookingFunding,
  getClassCancellationHours,
  resolveBookingCancellationOutcome,
} from "@/lib/cancellation-policy"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { getStudioFeatureValue } from "@/lib/studio-features/store"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { formatCurrency } from "@/lib/utils"
import { processWaitlistQueue } from "@/lib/waitlist"
import { buildWaitlistClaimUrl } from "@/lib/studio-links"
import {
  type CreditNotRestoredReason,
  grantDirectPaymentCancellationCredit,
  isCreditPaymentSnapshotEligible,
  reverseClientCreditDebitForBooking,
} from "@/lib/location-scoped-credits"
import { isLegacyBenefitPaymentAllocationAmbiguous } from "@/lib/booking-cash-allocation"
import {
  EXPIRED_CREDIT_REPLACEMENT_DAYS,
  grantExpiredCreditReplacement,
} from "@/lib/expired-credit-replacement"
import { buildBookingCancellationRefundOperationKey } from "@/lib/stripe-refunds"
import {
  PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION,
  PaymentRefundRequestError,
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
} from "@/lib/payment-refund-service"
import { finalizeSucceededBookingCancellationRefund } from "@/lib/refunded-booking-cancellation"
import { finalizeProviderBookingCancellationRefund } from "@/lib/payments/provider-booking-refund-finalization"
import { lockClassSession } from "@/lib/db-locks"
import {
  hasCustomerCancellationCreditRefundConflict,
  hasCommittedUnmappedRefund,
  isPaymentSafelySettledForCancellation,
} from "@/lib/customer-booking-cancellation-safety"
import { resolveKnownStripeCurrencyFromStudio } from "@/lib/studio-stripe-accounts"
import { formatLocalDateTime } from "@/lib/date-locale"

function formatStartTime(value: Date) {
  return formatLocalDateTime(value, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded

    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Only clients can cancel bookings" }, { status: 403 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studio.id },
      select: {
        id: true,
        name: true,
        subdomain: true,
        ownerId: true,
        stripeAccountId: true,
        stripeChargesEnabled: true,
        stripePayoutsEnabled: true,
        stripeOnboardingComplete: true,
        stripeCurrency: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        stripeAccounts: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            label: true,
            stripeAccountId: true,
            currency: true,
            locationId: true,
            isDefault: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
            status: true,
          },
        },
        nonRefundableCancellationHours: true,
        locationScopedCreditsEnabled: true,
      },
    })

    if (!studio || studio.subdomain !== auth.studio.subdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const bookingId = String(body?.bookingId || "").trim()

    if (!bookingId) {
      return NextResponse.json({ error: "bookingId is required" }, { status: 400 })
    }

    const clientId = decoded.clientId || decoded.sub

    const booking = await db.booking.findFirst({
      where: {
        id: bookingId,
        studioId: studio.id,
        clientId,
      },
      select: {
        id: true,
        status: true,
        notes: true,
        paidAmount: true,
        cashPaidAmountMinor: true,
        paymentId: true,
        createdAt: true,
        payment: {
          include: {
            _count: {
              select: {
                bookings: true,
                creditGrants: { where: { kind: { not: "REFUND" } } },
              },
            },
            refunds: {
              select: {
                amountMinor: true,
                currency: true,
                status: true,
                source: true,
                bookingId: true,
              },
            },
          },
        },
        creditLedger: {
          where: {
            OR: [
              { delta: { lt: 0 } },
              { reason: "membership_future_booking" },
            ],
          },
          select: { id: true, delta: true, reason: true },
        },
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        classSession: {
          select: {
            id: true,
            startTime: true,
            endTime: true,
            timezone: true,
            classType: {
              select: {
                name: true,
                bookingFlowConfig: true,
              },
            },
            teacher: {
              select: {
                userId: true,
                user: {
                  select: {
                    firstName: true,
                    lastName: true,
                  },
                },
              },
            },
                location: {
                  select: {
                    id: true,
                    name: true,
                    timezone: true,
                  },
            },
          },
        },
      },
    })

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 })
    }

    const refundOperationKey = buildBookingCancellationRefundOperationKey(
      booking.id,
      "client-cancellation-policy-v1"
    )
    const existingRefundAttempt = booking.paymentId
      ? await db.paymentRefund.findFirst({
          where: {
            paymentId: booking.paymentId,
            operationKey: refundOperationKey,
            source: PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION,
            bookingId: booking.id,
          },
          orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
        })
      : null

    if (booking.status === "CANCELLED") {
      return NextResponse.json({ success: true, bookingId: booking.id, status: booking.status })
    }

    if (booking.classSession.startTime < new Date() && !existingRefundAttempt) {
      return NextResponse.json({ error: "Cannot cancel a past class booking" }, { status: 400 })
    }

    const now = new Date()
    const hoursUntilClass = (booking.classSession.startTime.getTime() - now.getTime()) / (1000 * 60 * 60)
    const isEvent = classEventSettingsFromConfig(booking.classSession.classType.bookingFlowConfig).isEvent
    const nonRefundableCancellationHours = getClassCancellationHours({
      nonRefundableCancellationHours: studio.nonRefundableCancellationHours,
      eventCancellationHours: isEvent
        ? await getStudioFeatureValue(studio.id, "booking.eventCancellationHours")
        : null,
      isEvent,
    })
    const funding = classifyBookingFunding({
      paymentId: booking.paymentId,
      hasPaymentRecord: Boolean(booking.payment),
      paidAmount: booking.paidAmount,
      creditLedger: booking.creditLedger,
    })
    const bookingCurrency = resolveKnownStripeCurrencyFromStudio(studio, {
      locationId: booking.classSession.location.id,
      paymentCurrency: booking.payment?.currency,
    })
    if (
      !bookingCurrency &&
      (Boolean(existingRefundAttempt) || funding.kind === "DIRECT_PAYMENT")
    ) {
      return NextResponse.json(
        {
          error:
            "The booking currency could not be verified, so cancellation cannot continue safely. Please contact the studio.",
          code: "CURRENCY_UNRESOLVED",
        },
        { status: 409 }
      )
    }
    const hasAmbiguousLegacyBenefitPayment = Boolean(
      booking.payment &&
        isLegacyBenefitPaymentAllocationAmbiguous({
          cashPaidAmountMinor: booking.cashPaidAmountMinor,
          paymentCreditGrantCount: booking.payment._count.creditGrants,
          hasSpentCreditLedger: funding.hasSpentCreditLedger,
        })
    )
    if (
      hasAmbiguousLegacyBenefitPayment &&
      existingRefundAttempt?.status !== "SUCCEEDED"
    ) {
      return NextResponse.json(
        {
          error:
            "This older membership or pack booking needs studio review before it can be cancelled safely.",
          code: "BENEFIT_PAYMENT_ALLOCATION_UNKNOWN",
        },
        { status: 409 }
      )
    }
    const isUnsettledFutureReservation = funding.isUnsettledFutureCreditReservation
    const hasRestorableUntrackedCreditBooking = false
    const isLegacyPaidAmountCredit =
      !funding.hasLinkedPayment && (booking.paidAmount || 0) > 0
    const isCreditBooking =
      funding.isCreditFundedBooking ||
      isLegacyPaidAmountCredit ||
      hasRestorableUntrackedCreditBooking
    const policyPaidAmount = booking.paidAmount
    const outcome = resolveBookingCancellationOutcome({
      hoursUntilClass,
      nonRefundableCancellationHours,
      isEvent,
      paidAmount: policyPaidAmount,
      isCreditBooking,
      hasDirectPayment: funding.kind === "DIRECT_PAYMENT",
    })

    let cancellationType = outcome.cancellationType
    let refundAmount = outcome.refundAmount
    let lateFeePercent = outcome.lateFeePercent
    let refundStatus: CancellationRefundStatus = outcome.refundStatus
    let message = outcome.message
    let refundReference: string | null = null

    if (isUnsettledFutureReservation) {
      message = "Booking cancelled successfully. Your next membership credit was not used."
      refundStatus = "NONE"
    }

    const persistedCancellationType = existingRefundAttempt?.reason?.match(
      /^CLIENT_(FREE|LATE|NO_REFUND)_V1$/
    )?.[1] as typeof cancellationType | undefined
    if (persistedCancellationType) {
      cancellationType = persistedCancellationType
      lateFeePercent = persistedCancellationType === "LATE" ? 50 : persistedCancellationType === "NO_REFUND" ? 100 : 0
    }

    if (existingRefundAttempt && funding.kind !== "DIRECT_PAYMENT") {
      return NextResponse.json(
        {
          error: "We can't cancel this booking online because its payment needs checking first. Nothing has changed. Please contact the studio.",
          code: "REFUND_FUNDING_CONFLICT",
        },
        { status: 409 }
      )
    }

    if (existingRefundAttempt && funding.kind === "DIRECT_PAYMENT" && booking.payment) {
      refundAmount = toMajorCurrencyAmount(
        existingRefundAttempt.amountMinor,
        booking.payment.currency
      )
    }

    if (
      booking.payment &&
      !isPaymentSafelySettledForCancellation(booking.payment.status)
    ) {
      return NextResponse.json(
        {
          error:
            "This payment is still being finalized, so the booking cannot be cancelled yet. Please try again shortly.",
          code: "PAYMENT_NOT_SETTLED",
        },
        { status: 409 }
      )
    }

    if (
      !existingRefundAttempt &&
      funding.kind === "DIRECT_PAYMENT" &&
      booking.payment &&
      (!isCreditPaymentSnapshotEligible(booking.payment) ||
        hasCustomerCancellationCreditRefundConflict({
          bookingId: booking.id,
          paymentStatus: booking.payment.status,
          refunds: booking.payment.refunds,
        }))
    ) {
      return NextResponse.json(
        {
          error:
            "This payment has already been refunded or has a refund in progress, so a cancellation credit cannot be added automatically. Please contact the studio.",
          code: "PAYMENT_NOT_CREDIT_ELIGIBLE",
        },
        { status: 409 }
      )
    }

    // New customer cancellations never create a payment-provider refund. This branch is
    // retained only to finish an immutable refund attempt created before the
    // account-credit policy was introduced.
    if (existingRefundAttempt) {
      if (!booking.payment || !booking.paymentId) {
        return NextResponse.json(
          { error: "We can't cancel this booking online because we can't find its payment. Nothing has changed. Please contact the studio." },
          { status: 400 }
        )
      }
      const refundPaymentId = booking.payment.id

      try {
          const refundAmountMinor = existingRefundAttempt.amountMinor
          const reservationDecision = await db.$transaction(async (tx) => {
            await lockClassSession(tx, booking.classSession.id)
            await tx.$queryRaw(
              Prisma.sql`SELECT id FROM "Booking" WHERE id = ${booking.id} FOR UPDATE`
            )
            const current = await tx.booking.findUnique({
              where: { id: booking.id },
              select: {
                status: true,
                classSessionId: true,
                paymentId: true,
                paidAmount: true,
                cashPaidAmountMinor: true,
                creditLedger: {
                  where: {
                    OR: [{ delta: { lt: 0 } }, { reason: "membership_future_booking" }],
                  },
                  select: { delta: true, reason: true },
                },
              },
            })
            if (!current || current.status === "CANCELLED") {
              return { kind: "ALREADY_CANCELLED" as const }
            }
            if (
              current.classSessionId !== booking.classSession.id ||
              current.paymentId !== refundPaymentId
            ) {
              throw new Error("Booking identity changed before the refund could be reserved")
            }

            await tx.$queryRaw(
              Prisma.sql`SELECT id FROM "Payment" WHERE id = ${refundPaymentId} FOR UPDATE`
            )
            const currentPayment = await tx.payment.findUnique({
              where: { id: refundPaymentId },
              include: {
                _count: {
                  select: {
                    bookings: true,
                    creditGrants: { where: { kind: { not: "REFUND" } } },
                  },
                },
              },
            })
            if (
              !currentPayment ||
              !isPaymentSafelySettledForCancellation(currentPayment.status)
            ) {
              return { kind: "PAYMENT_NOT_SETTLED" as const }
            }

            const currentFunding = classifyBookingFunding({
              paymentId: current.paymentId,
              hasPaymentRecord: true,
              paidAmount: current.paidAmount,
              creditLedger: current.creditLedger,
            })
            if (currentFunding.kind !== "DIRECT_PAYMENT") {
              throw new Error("Booking funding changed before the refund could be reserved")
            }

            const [currentExactAttempt, committedRefunds] = await Promise.all([
              tx.paymentRefund.findFirst({
                where: {
                  paymentId: refundPaymentId,
                  operationKey: refundOperationKey,
                  source: PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION,
                  bookingId: booking.id,
                },
                orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
              }),
              tx.paymentRefund.findMany({
                where: {
                  paymentId: refundPaymentId,
                  status: {
                    in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"],
                  },
                },
                select: { status: true, source: true, bookingId: true },
              }),
            ])
            if (
              isLegacyBenefitPaymentAllocationAmbiguous({
                cashPaidAmountMinor: current.cashPaidAmountMinor,
                paymentCreditGrantCount: currentPayment._count.creditGrants,
                hasSpentCreditLedger: currentFunding.hasSpentCreditLedger,
              }) &&
              currentExactAttempt?.status !== "SUCCEEDED"
            ) {
              return { kind: "BENEFIT_PAYMENT_ALLOCATION_UNKNOWN" as const }
            }
            const mayStillCreateProviderRefund =
              !currentExactAttempt ||
              currentExactAttempt.status === "FAILED" ||
              currentExactAttempt.status === "CANCELED" ||
              (currentExactAttempt.status === "REQUESTING" &&
                !currentExactAttempt.stripeRefundId &&
                !currentExactAttempt.providerRefundId)
            if (
              mayStillCreateProviderRefund &&
              (hasCommittedUnmappedRefund({
                refunds: committedRefunds,
              }) ||
                ((currentPayment.status === "PARTIALLY_REFUNDED" ||
                  currentPayment.status === "REFUNDED") &&
                  committedRefunds.length === 0))
            ) {
              return { kind: "UNMAPPED_SHARED_REFUND" as const }
            }

            const reservation = await reservePaymentRefundAttempt(tx, {
              paymentId: refundPaymentId,
              bookingId: booking.id,
              amountMinor: currentExactAttempt?.amountMinor ?? refundAmountMinor,
              operationKey: refundOperationKey,
              source: PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION,
              reason:
                currentExactAttempt?.reason || `CLIENT_${cancellationType}_V1`,
            })
            return { kind: "RESERVED" as const, reservation }
          }, { maxWait: 10_000, timeout: 30_000 })
          if (reservationDecision.kind === "ALREADY_CANCELLED") {
            return NextResponse.json({
              success: true,
              bookingId: booking.id,
              status: "CANCELLED",
              bookingCancelled: true,
              refundAmount: 0,
              refundStatus: "NONE",
              message: "Booking was already cancelled. No duplicate refund was issued.",
            })
          }
          if (reservationDecision.kind === "PAYMENT_NOT_SETTLED") {
            return NextResponse.json(
              {
                error:
                  "This payment is still being finalized, so the booking remains active. Please try again shortly.",
                code: "PAYMENT_NOT_SETTLED",
              },
              { status: 409 }
            )
          }
          if (reservationDecision.kind === "UNMAPPED_SHARED_REFUND") {
            return NextResponse.json(
              {
                error:
                  "This payment already has a refund that is not mapped to this booking's cancellation policy. The studio must review it before another refund can be issued.",
                code: "REFUND_BOOKING_UNVERIFIED",
              },
              { status: 409 }
            )
          }
          if (reservationDecision.kind === "BENEFIT_PAYMENT_ALLOCATION_UNKNOWN") {
            return NextResponse.json(
              {
                error:
                  "This older membership or pack booking needs studio review before it can be cancelled safely.",
                code: "BENEFIT_PAYMENT_ALLOCATION_UNKNOWN",
              },
              { status: 409 }
            )
          }
          {
            const reservation = reservationDecision.reservation
            const result = await executeReservedPaymentRefund(reservation.attempt.id)

            if (
              result.attempt.status === "PENDING" ||
              result.attempt.status === "REQUESTING" ||
              result.attempt.status === "REQUIRES_ACTION"
            ) {
              const requiresAction = result.attempt.status === "REQUIRES_ACTION"
              return NextResponse.json(
                {
                  error: requiresAction
                    ? "The refund needs additional action before this booking can be cancelled. Please contact the studio."
                    : "Your refund is pending with the payment provider, so the booking remains active for now. We will complete the cancellation automatically when the provider confirms it.",
                  code: requiresAction ? "REFUND_REQUIRES_ACTION" : "REFUND_PENDING",
                  refundStatus: result.attempt.status,
                },
                { status: 409 }
              )
            }
            if (
              result.attempt.status === "FAILED" ||
              result.attempt.status === "CANCELED"
            ) {
              return NextResponse.json(
                {
                  error: "The payment provider did not complete the refund. The booking remains active.",
                  code: "REFUND_FAILED",
                },
                { status: 502 }
              )
            }

            refundReference =
              result.attempt.providerRefundId || result.attempt.stripeRefundId
            refundStatus = existingRefundAttempt?.status === "SUCCEEDED"
              ? "ALREADY_REFUNDED"
              : "PROCESSED"
            refundAmount = toMajorCurrencyAmount(
              result.attempt.amountMinor,
              booking.payment.currency
            )
            message = `Booking cancelled successfully. Your ${formatCurrency(
              refundAmount,
              booking.payment.currency
            )} refund has been processed.`

            try {
              if (
                result.attempt.provider &&
                result.attempt.providerAccountId
              ) {
                const finalization =
                  await finalizeProviderBookingCancellationRefund({
                    paymentRefundId: result.attempt.id,
                  })
                if (finalization.kind !== "FINALIZED") {
                  throw new Error(
                    "Provider refund booking finalization is still pending"
                  )
                }
              } else {
                const finalization =
                  await finalizeSucceededBookingCancellationRefund(
                    result.attempt.id
                  )
                if (finalization.ignored) {
                  throw new Error(finalization.reason)
                }
              }
            } catch (finalizationError) {
              console.error(
                "Mobile refund succeeded but booking cancellation finalization is still retrying:",
                finalizationError
              )
              const latestBooking = await db.booking.findUnique({
                where: { id: booking.id },
                select: { status: true },
              })
              const bookingCancelled = latestBooking?.status === "CANCELLED"
              return NextResponse.json(
                {
                  success: bookingCancelled,
                  bookingId: booking.id,
                  bookingCancelled,
                  status: bookingCancelled ? "CANCELLED" : booking.status,
                  cancellationType,
                  refundAmount,
                  refundStatus,
                  refundReference,
                  lateFeePercent,
                  error: bookingCancelled
                    ? undefined
                    : "Your refund was processed, but the booking is still active while cancellation is finalized. Please try again shortly or contact the studio.",
                  message:
                    bookingCancelled
                      ? "Your refund and booking cancellation are complete. Some follow-up notifications are still being finalized automatically."
                      : "Your refund was processed, but the booking is still active while cancellation is finalized. Please try again shortly or contact the studio.",
                  finalizationPending: true,
                },
                { status: bookingCancelled ? 202 : 409 }
              )
            }

            return NextResponse.json({
              success: true,
              bookingId: booking.id,
              status: "CANCELLED",
              bookingCancelled: true,
              cancellationType,
              hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
              refundAmount,
              refundStatus,
              refundReference,
              lateFeePercent,
              message,
              waitlistProcessed: true,
            })
          }
        } catch (refundError) {
          const details =
            refundError instanceof Error ? refundError.message : "Unknown refund error"
          await db.payment.update({
            where: { id: booking.payment.id },
            data: {
              failureMessage: `Refund failed during mobile cancellation: ${details}`,
            },
          })
          return NextResponse.json(
            {
              error:
                refundError instanceof PaymentRefundRequestError &&
                refundError.kind === "AMBIGUOUS_RESULT"
                  ? "The payment provider has not confirmed the refund result yet. The booking remains active; please try again shortly."
                  : "Failed to process refund. Cancellation was not completed.",
              code:
                refundError instanceof PaymentRefundRequestError
                  ? refundError.kind === "AMBIGUOUS_RESULT"
                    ? "REFUND_RESULT_UNCERTAIN"
                    : "REFUND_FAILED"
                  : "REFUND_FAILED",
            },
            { status: 502 }
          )
      }
    }

    const buildCancellationAudit = (input: {
      isCreditBooking: boolean
      isUnsettledFutureReservation: boolean
      // What really happened to the credit, once known (the note must match it).
      refundStatus?: CancellationRefundStatus
      creditNotRestoredReason?: CreditNotRestoredReason | null
      expiredCreditReplaced?: boolean
    }) =>
      [
        `Client cancelled via mobile (${cancellationType})`,
        `hoursUntilClass=${Math.round(hoursUntilClass * 10) / 10}`,
        `nonRefundableWindowHours=${nonRefundableCancellationHours}`,
        `refundStatus=${input.refundStatus || refundStatus}`,
        `refundAmount=${refundAmount.toFixed(2)}`,
        input.isCreditBooking ? "creditBooking=true" : null,
        hasRestorableUntrackedCreditBooking ? "untrackedImportedCreditBooking=true" : null,
        input.isUnsettledFutureReservation ? "membershipFutureReservation=true" : null,
        refundReference ? `refundReference=${refundReference}` : null,
        input.expiredCreditReplaced ? "expiredCreditReplaced=true" : null,
        input.creditNotRestoredReason
          ? `creditNotRestoredReason=${input.creditNotRestoredReason}`
          : null,
      ]
        .filter(Boolean)
        .join("; ")

    const cancellationResult = await db.$transaction(async (tx) => {
      await lockClassSession(tx, booking.classSession.id)
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Booking" WHERE id = ${booking.id} FOR UPDATE`
      )
      const lockedIdentity = await tx.booking.findUnique({
        where: { id: booking.id },
        select: { classSessionId: true, paymentId: true },
      })
      if (!lockedIdentity) throw new Error("Booking disappeared during cancellation")
      if (lockedIdentity.classSessionId !== booking.classSession.id) {
        throw new Error("Booking class changed during cancellation")
      }
      if (lockedIdentity.paymentId) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Payment" WHERE id = ${lockedIdentity.paymentId} FOR UPDATE`
        )
      }
      const currentBooking = await tx.booking.findUnique({
        where: { id: booking.id },
        select: {
          id: true,
          status: true,
          notes: true,
          paidAmount: true,
          paymentId: true,
          payment: {
            select: {
              amount: true,
              currency: true,
              status: true,
              refunds: {
                select: {
                  amountMinor: true,
                  currency: true,
                  status: true,
                  source: true,
                  bookingId: true,
                },
              },
            },
          },
          creditLedger: {
            where: {
              OR: [{ delta: { lt: 0 } }, { reason: "membership_future_booking" }],
            },
            select: { delta: true, reason: true },
          },
        },
      })
      if (!currentBooking) throw new Error("Booking disappeared during cancellation")
      if (currentBooking.status === "CANCELLED") {
        return {
          kind: "CANCELLED" as const,
          booking: currentBooking,
          newlyCancelled: false,
          creditRestored: false,
          expiredCreditReplaced: false,
          directPaymentCreditGranted: false,
          creditNotRestoredReason: null,
          releasedFreeClassCode: null,
        }
      }
      if (
        currentBooking.payment &&
        !isPaymentSafelySettledForCancellation(currentBooking.payment.status)
      ) {
        return { kind: "PAYMENT_NOT_SETTLED" as const }
      }

      const currentFunding = classifyBookingFunding({
        paymentId: currentBooking.paymentId,
        hasPaymentRecord: Boolean(currentBooking.payment),
        paidAmount: currentBooking.paidAmount,
        creditLedger: currentBooking.creditLedger,
      })
      const currentIsCreditBooking =
        currentFunding.isCreditFundedBooking ||
        hasRestorableUntrackedCreditBooking
      const currentOutcome = resolveBookingCancellationOutcome({
        hoursUntilClass,
        nonRefundableCancellationHours,
        isEvent,
        paidAmount: currentBooking.paidAmount,
        isCreditBooking: currentIsCreditBooking,
        hasDirectPayment: currentFunding.kind === "DIRECT_PAYMENT",
      })
      const currentShouldRestoreCredit =
        !currentFunding.isUnsettledFutureCreditReservation &&
        currentOutcome.shouldRestoreCredit
      if (
        currentShouldRestoreCredit &&
        currentFunding.kind === "DIRECT_PAYMENT" &&
        (!currentBooking.payment ||
          !isCreditPaymentSnapshotEligible(currentBooking.payment) ||
          hasCustomerCancellationCreditRefundConflict({
            bookingId: currentBooking.id,
            paymentStatus: currentBooking.payment.status,
            refunds: currentBooking.payment.refunds,
          }))
      ) {
        return { kind: "PAYMENT_NOT_CREDIT_ELIGIBLE" as const }
      }
      const cancellationAuditInput = {
        isCreditBooking:
          currentFunding.isCreditFundedBooking ||
          hasRestorableUntrackedCreditBooking,
        isUnsettledFutureReservation:
          currentFunding.isUnsettledFutureCreditReservation,
      }
      const cancellationAudit = buildCancellationAudit(cancellationAuditInput)
      const cancelledAt = new Date()
      const noteWithAudit = (audit: string) =>
        currentBooking.notes
          ? `${currentBooking.notes}\n[${cancelledAt.toISOString()}] ${audit}`
          : `[${cancelledAt.toISOString()}] ${audit}`

      const updatedBooking = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt,
          cancellationReason: cancellationAudit,
          notes: noteWithAudit(cancellationAudit),
        },
        select: {
          id: true,
          status: true,
        },
      })

      // A class made free by a voucher code gives the code back when cancelled in time (if the code allows it).
      const freeClassCode = await releaseFreeClassPromotionForCancelledBooking(tx, {
        studioId: studio.id,
        bookingId: updatedBooking.id,
        kind: "CLIENT",
        cancelledInTime: currentOutcome.cancellationType === "FREE",
      })

      let creditRestored = false
      let expiredCreditReplaced = false
      let directPaymentCreditGranted = false
      let creditNotRestoredReason: CreditNotRestoredReason | null = null
      if (currentShouldRestoreCredit) {
        if (currentFunding.hasSpentCreditLedger) {
          const reversal = await reverseClientCreditDebitForBooking(tx, {
            studio,
            studioId: studio.id,
            clientId,
            bookingId: booking.id,
            source: "mobile_client_cancellation",
            metadata: { cancellationType },
          })
          if (reversal.kind === "NO_DEBIT") {
            throw new Error("Unable to restore the credit used for this booking")
          }
          creditRestored =
            reversal.kind === "REVERSED" || reversal.kind === "ALREADY_REVERSED"
          if (reversal.kind === "NOT_RESTORED" && reversal.reason === "GRANT_EXPIRED") {
            // Cancelled on time, but the pack or membership period has run out since
            // they booked: give a replacement credit instead of losing it.
            await grantExpiredCreditReplacement(tx, {
              studio,
              studioId: studio.id,
              clientId,
              locationId: booking.classSession.location.id,
              bookingId: booking.id,
              originalGrantId: reversal.grantId,
              source: "mobile_client_cancellation",
            })
            expiredCreditReplaced = true
          } else if (reversal.kind === "NOT_RESTORED") {
            creditNotRestoredReason = reversal.reason
          }
        } else if (
          currentFunding.kind === "DIRECT_PAYMENT" &&
          currentBooking.paymentId &&
          currentBooking.payment
        ) {
          const grant = await grantDirectPaymentCancellationCredit(tx, {
            studio,
            studioId: studio.id,
            clientId,
            bookingId: booking.id,
            paymentId: currentBooking.paymentId,
            locationId: booking.classSession.location.id,
            currency: currentBooking.payment.currency,
            source: "mobile_client_cancellation",
            metadata: { cancellationType },
          })
          directPaymentCreditGranted =
            grant.kind === "GRANTED" || grant.kind === "ALREADY_GRANTED"
        } else {
          creditNotRestoredReason = "LEGACY_SCOPE_UNPROVABLE"
        }
      }

      if (creditNotRestoredReason || expiredCreditReplaced) {
        // The note was written before the credit step; correct it so it says
        // what really happened (credit not given back, or a replacement credit).
        const settledAudit = buildCancellationAudit({
          ...cancellationAuditInput,
          refundStatus: creditNotRestoredReason ? "CREDIT_FORFEITED" : undefined,
          creditNotRestoredReason,
          expiredCreditReplaced,
        })
        await tx.booking.update({
          where: { id: updatedBooking.id },
          data: {
            cancellationReason: settledAudit,
            notes: noteWithAudit(settledAudit),
          },
          select: { id: true },
        })
      }

      return {
        kind: "CANCELLED" as const,
        booking: updatedBooking,
        newlyCancelled: true,
        creditRestored,
        expiredCreditReplaced,
        directPaymentCreditGranted,
        creditNotRestoredReason,
        releasedFreeClassCode: freeClassCode.releasedCodes[0] || null,
      }
    }, { maxWait: 10_000, timeout: 30_000 })
    if (cancellationResult.kind === "PAYMENT_NOT_SETTLED") {
      return NextResponse.json(
        {
          error:
            "This payment is still being finalized, so the booking remains active. Please try again shortly.",
          code: "PAYMENT_NOT_SETTLED",
        },
        { status: 409 }
      )
    }
    if (cancellationResult.kind === "PAYMENT_NOT_CREDIT_ELIGIBLE") {
      return NextResponse.json(
        {
          error:
            "This payment has already been refunded or has a refund in progress, so a cancellation credit cannot be added automatically. The booking remains active.",
          code: "PAYMENT_NOT_CREDIT_ELIGIBLE",
        },
        { status: 409 }
      )
    }
    const cancelled = cancellationResult.booking
    if (!cancellationResult.newlyCancelled) {
      message = "Booking was already cancelled. No duplicate refund or credit was issued."
    } else if (cancellationResult.directPaymentCreditGranted) {
      message =
        "Booking cancelled successfully. One class credit has been added to your account instead of a cash refund."
    } else if (cancellationResult.creditRestored) {
      message = "Booking cancelled successfully. Your class credit has been returned to your account."
    } else if (cancellationResult.expiredCreditReplaced) {
      message = `Booking cancelled successfully. The pack or membership you booked with has expired, so a replacement class credit valid for ${EXPIRED_CREDIT_REPLACEMENT_DAYS} days has been added to your account.`
    } else if (cancellationResult.creditNotRestoredReason) {
      refundStatus = "CREDIT_FORFEITED"
      message =
        "Booking cancelled. We couldn't give the class credit back automatically, so the studio will check it for you."
    }
    if (cancellationResult.releasedFreeClassCode) {
      message = `${message} You can use the code ${cancellationResult.releasedFreeClassCode} again.`
    }

    if (cancellationResult.newlyCancelled) {
      sendBookingCancellationEmail({
        studioId: studio.id,
        studioName: studio.name,
        clientEmail: booking.client.email,
        clientName: booking.client.firstName,
        booking: {
          bookingId: booking.id,
          className: booking.classSession.classType.name,
          teacherName: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
          locationName: booking.classSession.location.name,
          startTime: booking.classSession.startTime,
          endTime: booking.classSession.endTime,
          timeZone: booking.classSession.timezone || booking.classSession.location.timezone || undefined,
          status: cancelled.status,
        },
        refundAmount,
        refundCurrency: bookingCurrency,
        cancellationType,
        creditReturned:
          cancellationResult.creditRestored ||
          cancellationResult.expiredCreditReplaced ||
          cancellationResult.directPaymentCreditGranted,
      }).catch((emailError) => {
        console.error("Failed to send mobile cancellation email:", emailError)
      })
    }

    const waitlistResult = cancellationResult.newlyCancelled
      ? await processWaitlistQueue(db, {
          classSessionId: booking.classSession.id,
          studioId: studio.id,
        }).catch((waitlistError) => {
          // The cancellation/credit transaction is already committed. Keep the
          // financial result successful even if waitlist follow-up must retry
          // operationally.
          console.error(
            "Failed to process waitlist after mobile cancellation:",
            waitlistError
          )
          return { promoted: null, notified: [] }
        })
      : { promoted: null, notified: [] }
    const { notified } = waitlistResult

    if (notified.length > 0) {
      void Promise.all(
        notified.map((entry) =>
          sendWaitlistNotificationEmail({
        studioId: studio.id,
        studioName: studio.name,
        clientId: entry.client.id,
        clientEmail: entry.client.email,
        clientPhone: entry.client.phone,
        clientName: entry.client.firstName,
        className: entry.classSession.classType.name,
        teacherName: `${entry.classSession.teacher.user.firstName} ${entry.classSession.teacher.user.lastName}`,
        locationName: entry.classSession.location.name,
        startTime: entry.classSession.startTime,
        timeZone: entry.classSession.timezone || entry.classSession.location.timezone || undefined,
        position: entry.position,
        claimUrl: buildWaitlistClaimUrl({
          subdomain: studio.subdomain,
          waitlistId: entry.id,
          requestOrigin: request.nextUrl.origin,
        }),
        expiresAt: entry.expiresAt,
        classSessionId: entry.classSession.id,
          })
        )
      ).catch((emailError) => {
        console.error("Failed to send waitlist notification after mobile cancellation:", emailError)
      })
    }

    if (cancellationResult.newlyCancelled) {
      try {
        const targetUserIds = Array.from(new Set([studio.ownerId, booking.classSession.teacher.userId]))
        await sendMobilePushNotification({
          studioId: studio.id,
          userIds: targetUserIds,
          category: "BOOKINGS",
          title: "Booking cancelled",
          body: `${booking.client.firstName} ${booking.client.lastName} cancelled ${booking.classSession.classType.name} (${formatStartTime(booking.classSession.startTime)})`,
          data: {
            type: "mobile_booking_cancelled",
            bookingId: cancelled.id,
            classSessionId: booking.classSession.id,
            clientId: booking.client.id,
          },
        })
      } catch (pushError) {
        console.error("Mobile booking cancellation push failed:", pushError)
      }
    }

    if (cancellationResult.newlyCancelled) {
      void scheduleAutomationJobsForBookingCancelled(cancelled.id).catch((automationError) => {
        console.error("Failed to schedule mobile cancellation automation jobs:", automationError)
      })
    }

    return NextResponse.json({
      success: true,
      bookingId: cancelled.id,
      status: cancelled.status,
      bookingCancelled: true,
      creditRestored:
        cancellationResult.creditRestored ||
        cancellationResult.expiredCreditReplaced ||
        cancellationResult.directPaymentCreditGranted,
      cancellationType,
      hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
      refundAmount,
      refundStatus,
      refundReference,
      lateFeePercent,
      message,
      waitlistNotified: notified.length > 0,
      waitlistNotifiedCount: notified.length,
    })
  } catch (error) {
    console.error("Mobile schedule cancel error:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}
