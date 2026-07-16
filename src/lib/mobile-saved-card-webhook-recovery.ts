import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import type Stripe from "stripe"
import { db } from "./db"
import { lockClassSession } from "./db-locks"
import {
  normalizeCurrencyCode,
  toMajorCurrencyAmount,
} from "./currency-minor-units"
import { findBookingCashAllocationMinor } from "./booking-cash-allocation"
import {
  decrementClientCredit,
  grantClientCredits,
} from "./location-scoped-credits"
import {
  executeReservedPaymentRefund,
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  reservePaymentRefundAttempt,
  syncPaymentBackedClientPlan,
} from "./payment-refund-service"
import {
  resyncClientBookingPlanAutomationsForClient,
  upsertClientPackAutoRenewPlan,
} from "./client-booking-plans"
import { sendBookingConfirmationEmail } from "./email"
import { scheduleAutomationJobsForBookingCreated } from "./automation-jobs"
import {
  parseMobileSavedCardRecoveryMetadata,
  type MobileSavedCardRecoveryMetadata,
} from "./mobile-saved-card-recovery-metadata"
import type { StripeProcessor } from "./stripe-payment-processor"

const BLOCKING_REFUND_STATUSES = new Set([
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
])

function rollbackOperationKey(paymentId: string) {
  return `booking-confirm:${paymentId}:rollback:v1`
}

function stripeObjectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id || null
}

function assertExactProviderIdentity(
  paymentIntent: Stripe.PaymentIntent,
  payment: {
    id: string
    amount: number
    currency: string
    stripePaymentIntentId: string | null
    stripeChargeId: string | null
  }
) {
  if (paymentIntent.status !== "succeeded") {
    throw new Error("Saved-card PaymentIntent is not succeeded")
  }
  if (
    !Number.isSafeInteger(payment.amount) ||
    payment.amount <= 0 ||
    paymentIntent.amount !== payment.amount ||
    paymentIntent.amount_received !== payment.amount
  ) {
    throw new Error("Saved-card PaymentIntent amount does not match its Payment")
  }
  if (
    normalizeCurrencyCode(paymentIntent.currency) !==
    normalizeCurrencyCode(payment.currency)
  ) {
    throw new Error("Saved-card PaymentIntent currency does not match its Payment")
  }
  if (
    payment.stripePaymentIntentId &&
    payment.stripePaymentIntentId !== paymentIntent.id
  ) {
    throw new Error("Saved-card Payment is already pinned to another PaymentIntent")
  }

  const chargeId = stripeObjectId(paymentIntent.latest_charge)
  if (!chargeId) {
    throw new Error("Succeeded saved-card PaymentIntent has no charge")
  }
  if (payment.stripeChargeId && payment.stripeChargeId !== chargeId) {
    throw new Error("Saved-card Payment is already pinned to another charge")
  }

  return chargeId
}

function exactPaymentProviderData(
  paymentIntent: Stripe.PaymentIntent,
  chargeId: string,
  processor: StripeProcessor,
  accountScopeId: string,
  currentReceiptUrl: string | null
) {
  const expandedCharge =
    typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
      ? paymentIntent.latest_charge
      : null
  return {
    stripePaymentIntentId: paymentIntent.id,
    stripeChargeId: chargeId,
    stripeConnectedAccountId: accountScopeId,
    stripeProcessor: processor,
    netAmount: paymentIntent.amount_received,
    receiptUrl: expandedCharge?.receipt_url || currentReceiptUrl,
  }
}

async function syncRecoveredPackPlan(input: {
  metadata: MobileSavedCardRecoveryMetadata
  paymentId: string
  creditGrantId: string
  paymentAmount: number
  currency: string
  processor: StripeProcessor
  accountScopeId: string
  stripeCustomerId: string
  stripePaymentMethodId: string
  classTypeName: string
  teacherName: string
  locationName: string
}) {
  if (!input.metadata.autoRenew) return

  const expectedGrant = {
    kind: "PACK" as const,
    title: input.metadata.offerLabel,
    locationId: input.metadata.locationId,
    bookingId: input.metadata.bookingId,
  }
  const syncResult = await syncPaymentBackedClientPlan({
    paymentId: input.paymentId,
    creditGrantId: input.creditGrantId,
    expectedGrant,
    syncPlan: (tx) =>
      upsertClientPackAutoRenewPlan(
        {
          studioId: input.metadata.studioId,
          clientId: input.metadata.clientId,
          classTypeName: input.classTypeName,
          teacherName: input.teacherName,
          locationName: input.locationName,
          locationId: input.metadata.locationId,
          creditsPerRenewal: input.metadata.creditsPurchased,
          pricePerCycle: input.paymentAmount,
          currency: input.currency,
          stripePaymentMethodId: input.stripePaymentMethodId,
          stripeConnectedAccountId: input.accountScopeId,
          stripeCustomerId: input.stripeCustomerId,
          stripeProcessor: input.processor,
          expiresAfterDays: input.metadata.packExpiresAfterDays || undefined,
        },
        { tx }
      ),
  })

  if (syncResult.kind === "SYNCED") {
    await resyncClientBookingPlanAutomationsForClient(
      input.metadata.studioId,
      input.metadata.clientId
    )
  } else if (syncResult.kind === "SKIPPED") {
    console.warn("[WEBHOOK] Recovered saved-card pack plan was not activated", {
      paymentId: input.paymentId,
      reason: syncResult.reason,
    })
  }
}

export async function recoverMobileSavedCardBookingPayment(input: {
  paymentIntent: Stripe.PaymentIntent
  paymentId: string
  processor: StripeProcessor
  accountScopeId: string | null
}) {
  const { paymentIntent, processor } = input
  const metadata = parseMobileSavedCardRecoveryMetadata(
    paymentIntent.metadata,
    processor
  )
  if (metadata.paymentId !== input.paymentId) {
    throw new Error("Saved-card metadata does not identify the resolved Payment")
  }
  if (!input.accountScopeId) {
    throw new Error("Saved-card webhook has no verified Stripe account scope")
  }
  const accountScopeId = input.accountScopeId
  const stripeCustomerId = stripeObjectId(paymentIntent.customer)
  const stripePaymentMethodId = stripeObjectId(paymentIntent.payment_method)
  if (!stripeCustomerId || !stripePaymentMethodId) {
    throw new Error("Saved-card PaymentIntent customer or payment method is missing")
  }

  const result = await db.$transaction(async (tx) => {
    // Match the API completion lock order so a delayed response and its
    // webhook cannot both confirm or grant the same reservation.
    await lockClassSession(tx, metadata.classSessionId)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Booking" WHERE id = ${metadata.bookingId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${metadata.paymentId} FOR UPDATE`
    )

    const [
      payment,
      booking,
      paymentBookings,
      refunds,
      studio,
      classSession,
      customerMapping,
      paymentGrants,
      paymentLedger,
    ] = await Promise.all([
      tx.payment.findUnique({ where: { id: metadata.paymentId } }),
      tx.booking.findUnique({
        where: { id: metadata.bookingId },
        select: {
          id: true,
          status: true,
          studioId: true,
          clientId: true,
          classSessionId: true,
          paymentId: true,
          paidAmount: true,
          cashPaidAmountMinor: true,
          createdAt: true,
        },
      }),
      tx.booking.findMany({
        where: { paymentId: metadata.paymentId },
        select: { id: true, status: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      tx.paymentRefund.findMany({
        where: { paymentId: metadata.paymentId },
        orderBy: [{ attemptNumber: "asc" }, { createdAt: "asc" }],
      }),
      tx.studio.findUnique({
        where: { id: metadata.studioId },
        select: {
          id: true,
          name: true,
          subdomain: true,
          locationScopedCreditsEnabled: true,
        },
      }),
      tx.classSession.findFirst({
        where: { id: metadata.classSessionId, studioId: metadata.studioId },
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      }),
      tx.clientStripeCustomer.findUnique({
        where: {
          clientId_stripeConnectedAccountId: {
            clientId: metadata.clientId,
            stripeConnectedAccountId: accountScopeId,
          },
        },
        select: {
          studioId: true,
          stripeCustomerId: true,
          stripeProcessor: true,
        },
      }),
      tx.clientCreditGrant.findMany({
        where: { paymentId: metadata.paymentId },
        select: { id: true },
        take: 2,
      }),
      tx.clientCreditLedger.findMany({
        where: { paymentId: metadata.paymentId },
        select: { id: true },
        take: 2,
      }),
    ])

    if (!payment || !booking || !studio || !classSession) {
      throw new Error("Saved-card recovery records are missing")
    }
    if (
      payment.origin !== "BOOKING" ||
      payment.collectionMethod !== "CARD_ON_FILE" ||
      payment.cardPresent ||
      payment.studioId !== metadata.studioId ||
      payment.clientId !== metadata.clientId ||
      payment.stripeProcessor !== processor ||
      payment.stripeConnectedAccountId !== accountScopeId
    ) {
      throw new Error("Saved-card Payment identity or provider scope does not match")
    }
    const chargeId = assertExactProviderIdentity(paymentIntent, payment)
    if (
      booking.paymentId !== payment.id ||
      booking.studioId !== metadata.studioId ||
      booking.clientId !== metadata.clientId ||
      booking.classSessionId !== metadata.classSessionId ||
      classSession.classTypeId !== metadata.classTypeId ||
      classSession.locationId !== metadata.locationId
    ) {
      throw new Error("Saved-card booking metadata does not match its reservation")
    }
    if (
      !customerMapping ||
      customerMapping.studioId !== metadata.studioId ||
      customerMapping.stripeProcessor !== processor ||
      customerMapping.stripeCustomerId !== stripeCustomerId
    ) {
      throw new Error("Saved-card PaymentIntent customer does not match its client/account")
    }
    if (
      paymentBookings.length !== 1 ||
      paymentBookings[0]?.id !== booking.id
    ) {
      throw new Error("Saved-card Payment has an unexpected booking set")
    }

    const expectedCashMinor = metadata.bookingType === "single" ? payment.amount : 0
    let allocatedCashMinor: number | null
    try {
      allocatedCashMinor = findBookingCashAllocationMinor(
        payment.bookingCashAllocations,
        metadata.classSessionId,
        1
      )
    } catch {
      throw new Error("Saved-card booking cash allocation is invalid")
    }
    const expectedPaidAmount =
      toMajorCurrencyAmount(payment.amount, payment.currency) /
      metadata.creditsPurchased
    if (
      booking.cashPaidAmountMinor !== expectedCashMinor ||
      allocatedCashMinor !== expectedCashMinor ||
      booking.paidAmount === null ||
      Math.abs(booking.paidAmount - expectedPaidAmount) > 0.000001
    ) {
      throw new Error("Saved-card booking amount allocation does not match metadata")
    }

    const existingRollback = refunds
      .filter(
        (refund) =>
          refund.source ===
            PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK &&
          refund.operationKey === rollbackOperationKey(payment.id)
      )
      .at(-1)
    const blockingRefund = refunds.find((refund) =>
      BLOCKING_REFUND_STATUSES.has(refund.status)
    )
    const providerData = exactPaymentProviderData(
      paymentIntent,
      chargeId,
      processor,
      accountScopeId,
      payment.receiptUrl
    )

    const stopPendingBooking = async (reason: string) => {
      if (booking.status !== "PENDING") return
      await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: reason,
        },
      })
    }
    const reserveRollback = async (reason: string) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          ...providerData,
          status: "SUCCEEDED",
          failureMessage: reason,
        },
      })
      await stopPendingBooking(
        "Saved-card payment completed but its reservation could not be confirmed"
      )
      const rollback = await reservePaymentRefundAttempt(tx, {
        paymentId: payment.id,
        amountMinor: existingRollback?.amountMinor ?? payment.amount,
        operationKey:
          existingRollback?.operationKey || rollbackOperationKey(payment.id),
        source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
        reason: existingRollback?.reason || reason,
      })
      return {
        kind: "ROLLBACK_RESERVED" as const,
        refundAttemptId: rollback.attempt.id,
      }
    }

    if (
      payment.status === "REFUNDED" ||
      payment.status === "PARTIALLY_REFUNDED" ||
      blockingRefund
    ) {
      // Pin the provider identity without reviving refunded local state. This
      // gives the existing refund lifecycle the exact charge it owns.
      await tx.payment.update({
        where: { id: payment.id },
        data: providerData,
      })
      await stopPendingBooking(
        "Saved-card reservation stopped because its payment has a refund"
      )
      if (
        existingRollback &&
        BLOCKING_REFUND_STATUSES.has(existingRollback.status)
      ) {
        return {
          kind: "ROLLBACK_COMMITTED" as const,
          refundAttemptId: existingRollback.id,
        }
      }
      return { kind: "REFUND_CONFLICT" as const }
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        ...providerData,
        status: "SUCCEEDED",
        failureMessage: null,
      },
    })

    if (booking.status === "CONFIRMED" || booking.status === "COMPLETED") {
      if (metadata.bookingType !== "pack" || !metadata.autoRenew) {
        return { kind: "PAYMENT_REPLAY" as const }
      }

      // The API commits the booking and payment-backed grant before it links an
      // auto-renew plan. If the process stops in that small post-commit window,
      // a webhook replay must repair the null plan link without granting again.
      const replayGrants = await tx.clientCreditGrant.findMany({
        where: {
          paymentId: payment.id,
          studioId: metadata.studioId,
          clientId: metadata.clientId,
          kind: ClientCreditGrantKind.PACK,
          title: metadata.offerLabel,
          locationId: metadata.locationId,
          status: { in: ["ACTIVE", "USED"] },
          ledger: {
            some: {
              bookingId: booking.id,
              paymentId: payment.id,
              studioId: metadata.studioId,
              clientId: metadata.clientId,
            },
          },
        },
        orderBy: [{ grantedAt: "asc" }, { id: "asc" }],
        take: 2,
        select: { id: true },
      })
      if (
        paymentGrants.length !== 1 ||
        replayGrants.length !== 1 ||
        paymentGrants[0]?.id !== replayGrants[0]?.id
      ) {
        console.warn(
          "[WEBHOOK] Replayed saved-card pack plan was not synchronized: expected one payment-backed grant",
          {
            paymentId: payment.id,
            bookingId: booking.id,
            paymentGrantCount: paymentGrants.length,
            matchingGrantCount: replayGrants.length,
          }
        )
        return { kind: "PAYMENT_REPLAY" as const }
      }

      return {
        kind: "PAYMENT_REPLAY" as const,
        creditGrantId: replayGrants[0].id,
        classTypeName: classSession.classType.name,
        teacherName:
          `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`.trim(),
        locationName: classSession.location.name,
        paymentAmount: toMajorCurrencyAmount(payment.amount, payment.currency),
        currency: normalizeCurrencyCode(payment.currency),
      }
    }
    if (booking.status === "CANCELLED" || booking.status === "NO_SHOW") {
      return reserveRollback("MOBILE_SAVED_CARD_BOOKING_ALREADY_STOPPED")
    }
    if (booking.status !== "PENDING") {
      return reserveRollback("MOBILE_SAVED_CARD_BOOKING_STATUS_UNSAFE")
    }
    if (booking.createdAt >= classSession.startTime) {
      return reserveRollback("MOBILE_SAVED_CARD_RESERVATION_CREATED_AFTER_START")
    }
    if (paymentGrants.length > 0 || paymentLedger.length > 0) {
      return reserveRollback("MOBILE_SAVED_CARD_ENTITLEMENT_STATE_AMBIGUOUS")
    }

    const confirmedBooking = await tx.booking.update({
      where: { id: booking.id },
      data: { status: "CONFIRMED" },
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

    let creditGrantId: string | null = null
    if (metadata.bookingType === "pack") {
      const startsAt = payment.createdAt
      const expiresAt = metadata.packExpiresAfterDays
        ? new Date(
            startsAt.getTime() +
              metadata.packExpiresAfterDays * 24 * 60 * 60 * 1000
          )
        : null
      const creditGrant = await grantClientCredits(tx, {
        studio,
        studioId: metadata.studioId,
        clientId: metadata.clientId,
        locationId: metadata.locationId,
        amount: metadata.creditsPurchased,
        ledger: {
          reason: "pack_purchase",
          source: "stripe",
          bookingId: booking.id,
          paymentId: payment.id,
        },
        grant: {
          kind: ClientCreditGrantKind.PACK,
          title: metadata.offerLabel,
          startsAt,
          expiresAt,
          amountPaid: toMajorCurrencyAmount(payment.amount, payment.currency),
          currency: normalizeCurrencyCode(payment.currency),
        },
      })
      if (!creditGrant.grantId) {
        throw new Error("Recovered pack credit grant was not created")
      }
      creditGrantId = creditGrant.grantId

      const debit = await decrementClientCredit(tx, {
        studio,
        studioId: metadata.studioId,
        clientId: metadata.clientId,
        locationId: metadata.locationId,
        ledger: {
          reason: "pack_booking",
          source: "mobile_card_on_file_booking",
          bookingId: booking.id,
          paymentId: payment.id,
        },
      })
      if (!debit.ok) {
        throw new Error("Recovered pack credit could not be applied")
      }
    }

    return {
      kind: "BOOKED" as const,
      booking: confirmedBooking,
      creditGrantId,
      studio,
      classTypeName: classSession.classType.name,
      teacherName:
        `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`.trim(),
      locationName: classSession.location.name,
      paymentAmount: toMajorCurrencyAmount(payment.amount, payment.currency),
      currency: normalizeCurrencyCode(payment.currency),
    }
  }, {
    maxWait: 10_000,
    timeout: 30_000,
  })

  if (
    result.kind === "ROLLBACK_RESERVED" ||
    result.kind === "ROLLBACK_COMMITTED"
  ) {
    await executeReservedPaymentRefund(result.refundAttemptId)
    return result
  }
  if (
    metadata.bookingType === "pack" &&
    "creditGrantId" in result &&
    result.creditGrantId
  ) {
    try {
      await syncRecoveredPackPlan({
        metadata,
        paymentId: metadata.paymentId,
        creditGrantId: result.creditGrantId,
        paymentAmount: result.paymentAmount,
        currency: result.currency,
        processor,
        accountScopeId,
        stripeCustomerId,
        stripePaymentMethodId,
        classTypeName: result.classTypeName,
        teacherName: result.teacherName,
        locationName: result.locationName,
      })
    } catch (error) {
      // Booking, payment and credits are already committed atomically. The
      // payment-linked grant is a durable marker, so a later replay can safely
      // repair a never-linked auto-renew plan without issuing more credits.
      console.error("[WEBHOOK] Failed to sync recovered saved-card pack plan", {
        paymentId: metadata.paymentId,
        error,
      })
    }
  }

  if (result.kind !== "BOOKED") {
    console.log("[WEBHOOK] Mobile saved-card booking recovery skipped", {
      paymentId: metadata.paymentId,
      paymentIntentId: paymentIntent.id,
      outcome: result.kind,
    })
    return result
  }

  const baseUrl = (process.env.NEXTAUTH_URL || "https://thecurrent.app").replace(
    /\/$/,
    ""
  )
  const manageBookingUrl = result.studio.subdomain
    ? `${baseUrl}/${result.studio.subdomain}/account`
    : `${baseUrl}/account`
  try {
    await sendBookingConfirmationEmail({
      studioId: metadata.studioId,
      studioName: result.studio.name,
      clientEmail: result.booking.client.email,
      clientName: result.booking.client.firstName,
      booking: {
        bookingId: result.booking.id,
        className: result.booking.classSession.classType.name,
        teacherName:
          `${result.booking.classSession.teacher.user.firstName} ${result.booking.classSession.teacher.user.lastName}`.trim(),
        locationName: result.booking.classSession.location.name,
        locationAddress:
          result.booking.classSession.location.address || undefined,
        startTime: result.booking.classSession.startTime,
        endTime: result.booking.classSession.endTime,
        timeZone:
          result.booking.classSession.timezone ||
          result.booking.classSession.location.timezone ||
          undefined,
        amount: result.paymentAmount,
        status: result.booking.status,
      },
      manageBookingUrl,
    })
  } catch (error) {
    console.error(
      "[WEBHOOK] Failed to send recovered saved-card booking confirmation",
      error
    )
  }

  void scheduleAutomationJobsForBookingCreated(result.booking.id).catch(
    (error) => {
      console.error(
        "[WEBHOOK] Failed to schedule recovered saved-card booking automation",
        error
      )
    }
  )
  console.log("[WEBHOOK] Recovered mobile saved-card booking", {
    paymentId: metadata.paymentId,
    paymentIntentId: paymentIntent.id,
    bookingId: result.booking.id,
  })
  return result
}
