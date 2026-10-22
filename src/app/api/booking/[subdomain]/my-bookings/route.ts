import { NextRequest } from "next/server"
import { EXPIRED_CREDIT_REPLACEMENT_DAYS } from "@/lib/expired-credit-replacement"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  classifyBookingFunding,
  getClassCancellationHours,
  resolveBookingCancellationOutcome,
} from "@/lib/cancellation-policy"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { getStudioFeatureValue } from "@/lib/studio-features/store"
import {
  getCreditGrantEligibilitySnapshotMap,
  getCreditNotRestoredReason,
  hasRestorableCreditForUntrackedBooking,
  isCreditGrantEligibilitySnapshotEligible,
  isCreditPaymentSnapshotEligible,
} from "@/lib/location-scoped-credits"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { isLegacyBenefitPaymentAllocationAmbiguous } from "@/lib/booking-cash-allocation"
import {
  hasCustomerCancellationCreditRefundConflict,
  isPaymentSafelySettledForCancellation,
} from "@/lib/customer-booking-cancellation-safety"
import { resolveStripeCurrencyFromStudio } from "@/lib/studio-stripe-accounts"
import { privateJson } from "@/lib/private-api-response"
import { publicTeacherSelect } from "@/lib/teacher-public-select"
import { loadBookingPageFeatures } from "@/lib/booking-page-features"
import { loadPaidWithByBooking } from "@/lib/booking-paid-with"
import { MAX_PLACES_PER_CUSTOMER_PER_CLASS } from "@/lib/booking-extra-place"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        nonRefundableCancellationHours: true,
        locationScopedCreditsEnabled: true,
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
      },
    })

    if (!studio) {
      return privateJson({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return privateJson({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return privateJson({ error: "Invalid token" }, { status: 401 })
    }

    const bookings = await db.booking.findMany({
      where: {
        clientId: decoded.clientId,
        studioId: studio.id
      },
      include: {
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
            _count: {
              select: {
                bookings: true,
                creditGrants: { where: { kind: { not: "REFUND" } } },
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
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            delta: true,
            reason: true,
            clientCreditGrantId: true,
          },
        },
        refunds: {
          where: { source: "BOOKING_CANCELLATION" },
          orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
          take: 1,
          select: {
            amountMinor: true,
            reason: true,
            status: true,
          },
        },
        classSession: {
          include: {
            classType: true,
            teacher: { select: publicTeacherSelect },
            location: true
          }
        }
      },
      orderBy: [
        { classSession: { startTime: "asc" } },
        { createdAt: "desc" },
      ]
    })

    // Sprint switches: which balance paid ("choose credits") and "Add a person" on upcoming places.
    const bookingFeatures = await loadBookingPageFeatures(studio.id)
    const eventCancellationHours = await getStudioFeatureValue(studio.id, "booking.eventCancellationHours")
    const paidWithByBooking = bookingFeatures.chooseCredits
      ? await loadPaidWithByBooking(bookings.map((booking) => booking.id))
      : null
    const activePlacesBySession = new Map<string, number>()
    for (const booking of bookings) {
      if (booking.status !== "CONFIRMED" && booking.status !== "PENDING") continue
      activePlacesBySession.set(booking.classSessionId, (activePlacesBySession.get(booking.classSessionId) || 0) + 1)
    }

    const creditGrantEvidenceById = await getCreditGrantEligibilitySnapshotMap(
      db,
      bookings.flatMap((booking) =>
        booking.creditLedger.flatMap((entry) =>
          entry.clientCreditGrantId ? [entry.clientCreditGrantId] : []
        )
      )
    )

    // Add cancellation policy info to each booking
    const bookingsWithPolicy = await Promise.all(bookings.map(async (booking) => {
      const { payment, creditLedger, refunds, ...bookingResponse } = booking
      const existingCancellationRefund = refunds[0] || null
      const classStartTime = new Date(booking.classSession.startTime)
      const now = new Date()
      const hoursUntilClass = (classStartTime.getTime() - now.getTime()) / (1000 * 60 * 60)
      const funding = classifyBookingFunding({
        paymentId: booking.paymentId,
        hasPaymentRecord: Boolean(payment),
        paidAmount: booking.paidAmount,
        creditLedger,
      })
      const isUnsettledFutureReservation = funding.isUnsettledFutureCreditReservation
      const hasAmbiguousLegacyBenefitPayment = Boolean(
        payment &&
          isLegacyBenefitPaymentAllocationAmbiguous({
            cashPaidAmountMinor: booking.cashPaidAmountMinor,
            paymentCreditGrantCount: payment._count.creditGrants,
            hasSpentCreditLedger: funding.hasSpentCreditLedger,
          })
      )
      
      let canCancel = false
      let cancellationInfo = ""
      let cancellationPolicy: {
        type: "FREE" | "LATE" | "NO_REFUND"
        lateFeePercent: number
        refundAmount: number
        refundCurrency: string
        refundStatus: string
        creditRestored: boolean
      } | null = null
      
      if (booking.status === "CANCELLED") {
        cancellationInfo = "Already cancelled"
      } else if (classStartTime < now && !existingCancellationRefund) {
        cancellationInfo = "Class has passed"
      } else {
        const isEvent = classEventSettingsFromConfig(booking.classSession.classType.bookingFlowConfig).isEvent
        const nonRefundableCancellationHours = getClassCancellationHours({
          nonRefundableCancellationHours: studio.nonRefundableCancellationHours,
          eventCancellationHours,
          isEvent,
        })
        if (
          hasAmbiguousLegacyBenefitPayment &&
          existingCancellationRefund?.status !== "SUCCEEDED"
        ) {
          return {
            ...bookingResponse,
            canCancel: false,
            cancellationInfo:
              "This older membership or pack booking needs studio review before it can be cancelled safely.",
            cancellationPolicy: null,
            hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
          }
        }
        if (existingCancellationRefund) {
          const persistedType = existingCancellationRefund.reason?.match(
            /^CLIENT_(FREE|LATE|NO_REFUND)_V1$/
          )?.[1] as "FREE" | "LATE" | "NO_REFUND" | undefined
          const refundCurrency =
            payment?.currency ||
            resolveStripeCurrencyFromStudio(studio, {
              locationId: booking.classSession.location.id,
            })
          if (!persistedType) {
            return {
              ...bookingResponse,
              canCancel: false,
              cancellationInfo:
                "This refund needs studio review before cancellation can continue.",
              cancellationPolicy: null,
              hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
            }
          }
          const cancellationInfoByStatus: Record<string, string> = {
            SUCCEEDED:
              "Your refund succeeded. Continue to finish the booking cancellation.",
            REQUESTING:
              "Your original refund request is being reconciled. Continue to check it safely.",
            PENDING:
              "Your refund is pending with Stripe. Continue to check its status safely.",
            REQUIRES_ACTION:
              "Your refund needs additional action. Continue for the latest status.",
            FAILED:
              "Your original refund did not complete. Continue to retry the same cancellation safely.",
            CANCELED:
              "Your original refund was cancelled. Continue to retry the same cancellation safely.",
          }
          return {
            ...bookingResponse,
            canCancel: true,
            cancellationInfo:
              cancellationInfoByStatus[existingCancellationRefund.status] ||
              "Continue to reconcile your original cancellation.",
            cancellationPolicy: {
              type: persistedType,
              lateFeePercent:
                persistedType === "LATE" ? 50 : persistedType === "NO_REFUND" ? 100 : 0,
              refundAmount: toMajorCurrencyAmount(
                existingCancellationRefund.amountMinor,
                refundCurrency
              ),
              refundCurrency,
              refundStatus: existingCancellationRefund.status,
              creditRestored: false,
            },
            hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
          }
        }
        if (payment && !isPaymentSafelySettledForCancellation(payment.status)) {
          return {
            ...bookingResponse,
            membershipCreditStatus: bookingResponse.membershipCreditStatus,
            canCancel: false,
            cancellationInfo:
              "This payment is still being finalized. You can cancel once payment processing is complete.",
            cancellationPolicy: null,
            hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
          }
        }
        if (
          funding.kind === "DIRECT_PAYMENT" &&
          payment &&
          (!isCreditPaymentSnapshotEligible(payment) ||
            hasCustomerCancellationCreditRefundConflict({
              bookingId: booking.id,
              paymentStatus: payment.status,
              refunds: payment.refunds,
            }))
        ) {
          return {
            ...bookingResponse,
            membershipCreditStatus: bookingResponse.membershipCreditStatus,
            canCancel: false,
            cancellationInfo:
              "This payment has already been refunded or has a refund in progress. Please contact the studio before cancelling.",
            cancellationPolicy: null,
            hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
          }
        }
        const hasRestorableUntrackedCreditBooking =
          !booking.paymentId &&
          !payment &&
          !funding.hasSpentCreditLedger &&
          !isUnsettledFutureReservation &&
          (booking.paidAmount || 0) <= 0
            ? await hasRestorableCreditForUntrackedBooking(db, {
                studio,
                studioId: studio.id,
                clientId: decoded.clientId,
                locationId: booking.classSession.location.id,
                classStartTime: booking.classSession.startTime,
                bookingCreatedAt: booking.createdAt,
              })
            : false
        const isCreditBooking =
          funding.isCreditFundedBooking ||
          hasRestorableUntrackedCreditBooking ||
          // Preserve the legacy imported-booking behaviour: a paidAmount with
          // no Payment row is not safe evidence of a refundable Stripe charge.
          (!funding.hasLinkedPayment && (booking.paidAmount || 0) > 0)
        const originalCreditDebit = creditLedger.find((entry) => entry.delta < 0)
        const originalGrant = originalCreditDebit?.clientCreditGrantId
          ? creditGrantEvidenceById.get(originalCreditDebit.clientCreditGrantId) || null
          : null
        const creditNotRestoredReason = getCreditNotRestoredReason(
          originalGrant
            ? {
                ...originalGrant,
                lineageEligible: isCreditGrantEligibilitySnapshotEligible(
                  originalGrant,
                  creditGrantEvidenceById
                ),
              }
            : null,
          now
        )
        const spentCreditCanBeRestored =
          funding.hasSpentCreditLedger &&
          Boolean(originalCreditDebit) &&
          creditNotRestoredReason === null
        // An expired pack or membership period does not cost the client their credit:
        // an on-time cancel gives a time-limited replacement credit instead.
        const expiredCreditWillBeReplaced =
          funding.hasSpentCreditLedger &&
          Boolean(originalCreditDebit) &&
          creditNotRestoredReason === "GRANT_EXPIRED"
        const refundCurrency =
          payment?.currency ||
          resolveStripeCurrencyFromStudio(studio, {
            locationId: booking.classSession.location.id,
          })
        const policyPaidAmount = booking.paidAmount
        const outcome = resolveBookingCancellationOutcome({
          hoursUntilClass,
          nonRefundableCancellationHours,
          isEvent,
          paidAmount: policyPaidAmount,
          isCreditBooking,
          hasDirectPayment: funding.kind === "DIRECT_PAYMENT",
          preview: true,
        })
        const originalCreditCannotBeRestored =
          outcome.shouldRestoreCredit &&
          ((funding.hasSpentCreditLedger && !spentCreditCanBeRestored && !expiredCreditWillBeReplaced) ||
            funding.kind === "LEGACY_IMPORTED_CREDIT" ||
            hasRestorableUntrackedCreditBooking)

        canCancel = true
        cancellationInfo = isUnsettledFutureReservation
          ? "You can cancel this reserved next-period membership booking. No credit has been used yet."
          : originalCreditCannotBeRestored
            ? "If you cancel this booking, no credit will be restored because the original credit entitlement cannot be safely verified."
            : outcome.shouldRestoreCredit && expiredCreditWillBeReplaced
              ? `The pack or membership you booked with has expired. If you cancel now, a replacement class credit valid for ${EXPIRED_CREDIT_REPLACEMENT_DAYS} days will be added to your account.`
              : outcome.message
        cancellationPolicy = {
          type: outcome.cancellationType,
          lateFeePercent: outcome.lateFeePercent,
          refundAmount: outcome.refundAmount,
          refundCurrency,
          refundStatus: originalCreditCannotBeRestored
            ? "CREDIT_FORFEITED"
            : outcome.refundStatus,
          creditRestored:
            !isUnsettledFutureReservation &&
            outcome.shouldRestoreCredit &&
            !originalCreditCannotBeRestored,
        }
      }

      return {
        ...bookingResponse,
        membershipCreditStatus: isUnsettledFutureReservation ? "RESERVED_NEXT_INTERVAL" : bookingResponse.membershipCreditStatus,
        canCancel,
        cancellationInfo,
        cancellationPolicy,
        hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
        ...(paidWithByBooking ? { paidWith: paidWithByBooking.get(booking.id) || null } : {}),
        ...(bookingFeatures.addPersonLater
          ? {
              canAddPerson:
                booking.status === "CONFIRMED" &&
                !booking.attendeeName &&
                classStartTime > now &&
                (activePlacesBySession.get(booking.classSessionId) || 0) < MAX_PLACES_PER_CUSTOMER_PER_CLASS,
            }
          : {}),
      }
    }))

    return privateJson(bookingsWithPolicy)
  } catch {
    return privateJson({ error: "Failed to fetch bookings" }, { status: 500 })
  }
}
