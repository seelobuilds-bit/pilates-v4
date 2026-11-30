import { NextRequest, NextResponse } from "next/server"
import { releaseFreeClassPromotionForCancelledBooking } from "@/lib/promotions"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { sendBookingCancellationEmail, sendWaitlistNotificationEmail } from "@/lib/email"
import {
  type CancellationRefundStatus,
  classifyBookingFunding,
  getClassCancellationHours,
  resolveBookingCancellationOutcome,
} from "@/lib/cancellation-policy"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { getStudioFeatureValue } from "@/lib/studio-features/store"
import { formatCurrency } from "@/lib/utils"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { processWaitlistQueue } from "@/lib/waitlist"
import { buildWaitlistClaimUrl } from "@/lib/studio-links"
import { scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"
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
import { resolveStripeCurrencyFromStudio } from "@/lib/studio-stripe-accounts"

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string; bookingId: string }> }
) {
  try {
    const { subdomain, bookingId } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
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

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const booking = await db.booking.findFirst({
      where: {
        id: bookingId,
        clientId: decoded.clientId,
        studioId: studio.id
      },
      include: {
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
        classSession: {
          include: {
            classType: true,
            location: true,
          }
        }
      }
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

    // Check if already cancelled
    if (booking.status === "CANCELLED") {
      return NextResponse.json({ error: "Booking is already cancelled" }, { status: 400 })
    }

    // Check if class has already happened
    const classStartTime = new Date(booking.classSession.startTime)
    const now = new Date()
    
    if (classStartTime < now && !existingRefundAttempt) {
      return NextResponse.json({ 
        error: "Cannot cancel a class that has already started",
        classStartTime: classStartTime.toISOString()
      }, { status: 400 })
    }

    // Calculate hours until class
    const hoursUntilClass = (classStartTime.getTime() - now.getTime()) / (1000 * 60 * 60)
    
    const isEvent = classEventSettingsFromConfig(booking.classSession.classType.bookingFlowConfig).isEvent
    const nonRefundableCancellationHours = getClassCancellationHours({
      nonRefundableCancellationHours: studio.nonRefundableCancellationHours,
      eventCancellationHours: isEvent
        ? await getStudioFeatureValue(studio.id, "booking.eventCancellationHours")
        : null,
      isEvent,
    })

    let refundReference: string | null = null
    const funding = classifyBookingFunding({
      paymentId: booking.paymentId,
      hasPaymentRecord: Boolean(booking.payment),
      paidAmount: booking.paidAmount,
      creditLedger: booking.creditLedger,
    })
    const bookingCurrency =
      booking.payment?.currency ||
      resolveStripeCurrencyFromStudio(studio, {
        locationId: booking.classSession.location.id,
      })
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

    if (isUnsettledFutureReservation) {
      message = "Booking cancelled successfully. Your next membership credit was not used."
      refundStatus = "NONE"
    }

    // The portal sends the outcome it showed the client. If that was "credit returned"
    // but the free-cancellation time has since passed (a tab left open, a slow
    // confirm), stop and show the real outcome instead of silently keeping the credit.
    const expectedCancellationType = request.nextUrl.searchParams.get("expected")
    if (
      expectedCancellationType === "FREE" &&
      cancellationType !== "FREE" &&
      !isUnsettledFutureReservation &&
      !existingRefundAttempt
    ) {
      const previewOutcome = resolveBookingCancellationOutcome({
        hoursUntilClass,
        nonRefundableCancellationHours,
        isEvent,
        paidAmount: policyPaidAmount,
        isCreditBooking,
        hasDirectPayment: funding.kind === "DIRECT_PAYMENT",
        preview: true,
      })
      return NextResponse.json(
        {
          error: `The free cancellation time for this class has passed. ${previewOutcome.message}`,
          code: "CANCELLATION_OUTCOME_CHANGED",
          cancellationInfo: previewOutcome.message,
          cancellationPolicy: {
            type: previewOutcome.cancellationType,
            lateFeePercent: previewOutcome.lateFeePercent,
            refundAmount: previewOutcome.refundAmount,
            refundCurrency: bookingCurrency,
            refundStatus: previewOutcome.refundStatus,
            creditRestored: previewOutcome.shouldRestoreCredit,
          },
        },
        { status: 409 }
      )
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
            await lockClassSession(tx, booking.classSessionId)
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
              current.classSessionId !== booking.classSessionId ||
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
                "Refund succeeded but booking cancellation finalization is still retrying:",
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
              bookingCancelled: true,
              cancellationType,
              hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
              originalAmount: policyPaidAmount || 0,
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
          if (booking.payment?.id) {
            await db.payment.update({
              where: { id: booking.payment.id },
              data: {
                failureMessage: `Refund failed during client cancellation: ${details}`,
              },
            })
          }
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
        `Client cancelled (${cancellationType})`,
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
      await lockClassSession(tx, booking.classSessionId)
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Booking" WHERE id = ${booking.id} FOR UPDATE`
      )
      const lockedIdentity = await tx.booking.findUnique({
        where: { id: booking.id },
        select: { classSessionId: true, paymentId: true },
      })
      if (!lockedIdentity) throw new Error("Booking disappeared during cancellation")
      if (lockedIdentity.classSessionId !== booking.classSessionId) {
        throw new Error("Booking class changed during cancellation")
      }
      if (lockedIdentity.paymentId) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Payment" WHERE id = ${lockedIdentity.paymentId} FOR UPDATE`
        )
      }
      const currentBooking = await tx.booking.findUnique({
        where: { id: booking.id },
        include: {
          payment: {
            include: {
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

      const nextBooking = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt,
          cancellationReason: cancellationAudit,
          notes: noteWithAudit(cancellationAudit),
        },
        include: {
          client: true,
          classSession: {
            include: {
              classType: true,
              teacher: { include: { user: true } },
              location: true
            }
          }
        }
      })

      // A class made free by a voucher code gives the code back when cancelled in time (if the code allows it).
      const freeClassCode = await releaseFreeClassPromotionForCancelledBooking(tx, {
        studioId: studio.id,
        bookingId: nextBooking.id,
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
            clientId: booking.clientId,
            bookingId: nextBooking.id,
            source: "client_cancellation",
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
              clientId: booking.clientId,
              locationId: currentBooking.classSession.location.id,
              bookingId: nextBooking.id,
              originalGrantId: reversal.grantId,
              source: "client_cancellation",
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
            clientId: booking.clientId,
            bookingId: nextBooking.id,
            paymentId: currentBooking.paymentId,
            locationId: currentBooking.classSession.location.id,
            currency: currentBooking.payment.currency,
            source: "client_cancellation",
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
          where: { id: nextBooking.id },
          data: {
            cancellationReason: settledAudit,
            notes: noteWithAudit(settledAudit),
          },
          select: { id: true },
        })
      }

      return {
        kind: "CANCELLED" as const,
        booking: nextBooking,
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
    const updatedBooking = cancellationResult.booking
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

    // Send cancellation confirmation email (don't await)
    if (cancellationResult.newlyCancelled) {
      sendBookingCancellationEmail({
        studioId: studio.id,
        studioName: studio.name,
        clientEmail: updatedBooking.client.email,
        clientName: updatedBooking.client.firstName,
        booking: {
          bookingId: updatedBooking.id,
          className: updatedBooking.classSession.classType.name,
          teacherName: `${updatedBooking.classSession.teacher.user.firstName} ${updatedBooking.classSession.teacher.user.lastName}`,
          locationName: updatedBooking.classSession.location.name,
          startTime: updatedBooking.classSession.startTime,
          endTime: updatedBooking.classSession.endTime,
          timeZone: updatedBooking.classSession.timezone || updatedBooking.classSession.location.timezone || undefined,
          status: updatedBooking.status,
        },
        refundAmount,
        refundCurrency: bookingCurrency,
        cancellationType,
        creditReturned:
          cancellationResult.creditRestored ||
          cancellationResult.expiredCreditReplaced ||
          cancellationResult.directPaymentCreditGranted,
      }).catch((error) => console.error("Failed to send cancellation email:", error))
    }

    const waitlistResult = cancellationResult.newlyCancelled
      ? await processWaitlistQueue(db, {
          classSessionId: booking.classSessionId,
          studioId: studio.id,
        }).catch((waitlistError) => {
          // The booking and any exact credit restoration are already committed.
          // A notification failure must not make the client think cancellation
          // failed and retry a completed financial operation.
          console.error("Failed to process waitlist after cancellation:", waitlistError)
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
          subdomain,
          waitlistId: entry.id,
          requestOrigin: request.nextUrl.origin,
        }),
        expiresAt: entry.expiresAt,
        classSessionId: entry.classSession.id,
          })
        )
      ).catch(err => console.error('Failed to send waitlist notification:', err))
    }

    if (cancellationResult.newlyCancelled) {
      void scheduleAutomationJobsForBookingCancelled(updatedBooking.id).catch((automationError) => {
        console.error("Failed to schedule cancellation automation jobs:", automationError)
      })
    }

    return NextResponse.json({ 
      success: true,
      bookingCancelled: true,
      cancellationType,
      hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
      originalAmount: policyPaidAmount || 0,
      refundAmount,
      refundStatus,
      creditRestored:
        cancellationResult.creditRestored ||
        cancellationResult.expiredCreditReplaced ||
        cancellationResult.directPaymentCreditGranted,
      refundReference,
      lateFeePercent,
      message,
      waitlistNotified: notified.length > 0,
      waitlistNotifiedCount: notified.length,
    })
  } catch (error) {
    console.error("Cancellation error:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}
