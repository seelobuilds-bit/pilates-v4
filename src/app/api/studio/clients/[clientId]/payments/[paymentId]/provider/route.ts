import { Prisma } from "@prisma/client"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isDemoStudioId } from "@/lib/demo-studio"
import {
  executeReservedPaymentRefund,
  PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION,
  requestPaymentRefund,
  reservePaymentRefundAttempt,
} from "@/lib/payment-refund-service"
import {
  assessOwnerSettledStripePaymentRefund,
  assessOwnerUnsettledPaymentRefund,
  OWNER_SETTLED_STRIPE_REFUND_CONFIRMATION,
  OWNER_SETTLED_STRIPE_REFUND_SOURCE,
  OWNER_UNSETTLED_REFUND_CONFIRMATION,
  OWNER_UNSETTLED_REFUND_SOURCE,
  ownerSettledStripeRefundOperationKey,
  ownerUnsettledRefundOperationKey,
  type OwnerUnsettledLocalPayment,
  type OwnerUnsettledProviderPayment,
} from "@/lib/owner-unsettled-payment-refund"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { privateJson } from "@/lib/private-api-response"
import { finalizeSucceededBookingCancellationRefund } from "@/lib/refunded-booking-cancellation"
import {
  getStripeRequestOptions,
  getStripeRuntime,
} from "@/lib/stripe-payment-processor"
import { requirePinnedPaymentRefundScope } from "@/lib/stripe-refunds"
import { getPaymentProviderExecutionResolver } from "@/lib/payments/provider-platform-runtime"
import { finalizeProviderBookingCancellationRefund } from "@/lib/payments/provider-booking-refund-finalization"

type RouteContext = {
  params: Promise<{ clientId: string; paymentId: string }>
}

const paymentSelect = {
  id: true,
  studioId: true,
  amount: true,
  amountMinor: true,
  currency: true,
  status: true,
  origin: true,
  stripeProcessor: true,
  stripePaymentIntentId: true,
  stripeConnectedAccountId: true,
  provider: true,
  providerAccountId: true,
  providerTransactionId: true,
  providerSessionId: true,
  locationId: true,
  refunds: {
    select: {
      status: true,
      amountMinor: true,
    },
  },
  creditGrants: {
    select: {
      status: true,
      totalCredits: true,
      remainingCredits: true,
    },
  },
  _count: {
    select: {
      bookings: true,
      creditGrants: true,
      creditLedger: true,
    },
  },
} satisfies Prisma.PaymentSelect

type ScopedPayment = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>

const OWNER_PROVIDER_NEUTRAL_REFUND_CONFIRMATION =
  "REFUND_FULL_PROVIDER_PAYMENT" as const
const OWNER_PROVIDER_NEUTRAL_REFUND_SOURCE =
  "OWNER_PROVIDER_NEUTRAL_FULL_REFUND" as const
const OWNER_PROVIDER_NEUTRAL_REFUND_REASON =
  "OWNER_FULL_REFUND_V1" as const
const BLOCKING_PROVIDER_REFUND_STATUSES = new Set([
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
])

function isProviderNeutralPayment(payment: ScopedPayment) {
  return Boolean(
    payment.provider ||
      payment.providerAccountId ||
      payment.providerTransactionId ||
      payment.providerSessionId
  )
}

function localPaymentSnapshot(payment: ScopedPayment): OwnerUnsettledLocalPayment {
  return {
    id: payment.id,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    origin: payment.origin,
    stripeProcessor: payment.stripeProcessor,
    stripePaymentIntentId: payment.stripePaymentIntentId,
    stripeConnectedAccountId: payment.stripeConnectedAccountId,
    bookingCount: payment._count.bookings,
    creditGrantCount: payment._count.creditGrants,
    creditLedgerCount: payment._count.creditLedger,
    refunds: payment.refunds,
  }
}

async function loadScopedPayment(input: {
  studioId: string
  clientId: string
  paymentId: string
}) {
  return db.payment.findFirst({
    where: {
      id: input.paymentId,
      studioId: input.studioId,
      clientId: input.clientId,
    },
    select: paymentSelect,
  })
}

async function providerPaymentSnapshot(payment: ScopedPayment) {
  const scope = requirePinnedPaymentRefundScope(payment)
  const runtime = getStripeRuntime(scope.processor, scope.accountScopeId)
  if (!payment.stripePaymentIntentId) {
    throw new Error("Payment is missing its Stripe PaymentIntent")
  }
  const paymentIntent = await runtime.stripe.paymentIntents.retrieve(
    payment.stripePaymentIntentId,
    { expand: ["latest_charge"] },
    getStripeRequestOptions(runtime)
  )
  const expandedCharge =
    paymentIntent.latest_charge && typeof paymentIntent.latest_charge === "object"
      ? paymentIntent.latest_charge as unknown as {
          id?: string
          amount?: number
          amount_refunded?: number
          currency?: string
          status?: string
          paid?: boolean
          captured?: boolean
        }
      : null
  const expandedAmountRefunded = expandedCharge?.amount_refunded

  if (paymentIntent.status !== "succeeded") {
    return {
      id: paymentIntent.id,
      status: paymentIntent.status,
      amount: paymentIntent.amount,
      amountReceived: paymentIntent.amount_received,
      currency: paymentIntent.currency,
      chargeId: null,
      amountRefunded: 0,
      hasRefundInFlight: false,
    } satisfies OwnerUnsettledProviderPayment
  }

  if (
    !expandedCharge?.id ||
    expandedCharge.status !== "succeeded" ||
    expandedCharge.paid !== true ||
    expandedCharge.captured !== true ||
    expandedCharge.amount !== paymentIntent.amount ||
    expandedCharge.currency?.toLowerCase() !== paymentIntent.currency.toLowerCase() ||
    !Number.isSafeInteger(expandedAmountRefunded) ||
    typeof expandedAmountRefunded !== "number" ||
    expandedAmountRefunded < 0
  ) {
    throw new Error("Stripe did not return a complete captured charge snapshot")
  }
  const providerRefunds = await runtime.stripe.refunds.list(
    { payment_intent: paymentIntent.id, limit: 100 },
    getStripeRequestOptions(runtime)
  )
  if (providerRefunds.has_more) {
    throw new Error("Stripe refund history exceeded the safe review limit")
  }

  return {
    id: paymentIntent.id,
    status: paymentIntent.status,
    amount: paymentIntent.amount,
    amountReceived: paymentIntent.amount_received,
    currency: paymentIntent.currency,
    chargeId: expandedCharge.id,
    amountRefunded: expandedAmountRefunded,
    hasRefundInFlight: providerRefunds.data.some((refund) =>
      refund.status === "pending" || refund.status === "requires_action"
    ),
  } satisfies OwnerUnsettledProviderPayment
}

async function providerNeutralPaymentResponse(payment: ScopedPayment) {
  const amountMinor = payment.amountMinor ?? payment.amount
  const amountRefundedMinor = payment.refunds
    .filter((refund) => refund.status === "SUCCEEDED")
    .reduce((sum, refund) => sum + refund.amountMinor, 0)
  let refundBlockedReason: string | null = null

  if (
    !payment.provider ||
    !payment.providerAccountId ||
    !payment.providerTransactionId
  ) {
    refundBlockedReason =
      "This payment does not have a complete pinned processor identity."
  } else if (payment.status !== "SUCCEEDED") {
    refundBlockedReason =
      payment.status === "REFUNDED"
        ? "This payment has already been fully refunded."
        : "Only a fully settled payment can use this refund action."
  } else if (payment._count.bookings > 1) {
    refundBlockedReason =
      "This payment covers more than one booking and needs booking-by-booking review."
  } else if (
    payment.creditGrants.some(
      (grant) =>
        grant.status !== "REFUNDED" &&
        grant.status !== "VOID" &&
        grant.remainingCredits < grant.totalCredits
    )
  ) {
    refundBlockedReason =
      "Some credits from this payment have already been used and need entitlement review before refunding."
  } else if (
    payment.refunds.some((refund) =>
      BLOCKING_PROVIDER_REFUND_STATUSES.has(refund.status)
    )
  ) {
    refundBlockedReason =
      amountRefundedMinor >= amountMinor
        ? "This payment has already been fully refunded."
        : "A refund already exists or is being processed for this payment."
  }

  let providerStatus = "UNKNOWN"
  if (!refundBlockedReason && payment.providerAccountId && payment.providerTransactionId) {
    const execution = await getPaymentProviderExecutionResolver().resolve({
      providerAccountId: payment.providerAccountId,
      expectedStudioId: payment.studioId,
      locationId: payment.locationId,
      purpose: "REFUND",
      requiredCapability: "FULL_REFUNDS",
    })
    if (!execution.adapter.retrievePayment) {
      throw new Error("The processor cannot verify this payment before refunding")
    }
    const providerPayment = await execution.adapter.retrievePayment(
      execution.context,
      payment.providerTransactionId
    )
    providerStatus = providerPayment.status
    if (
      providerPayment.provider !== payment.provider ||
      providerPayment.accountScopeId !== execution.context.account.accountScopeId ||
      providerPayment.providerPaymentId !== payment.providerTransactionId
    ) {
      refundBlockedReason =
        "The processor returned a different payment identity."
    } else if (
      providerPayment.amountMinor !== amountMinor ||
      providerPayment.currency.toLowerCase() !== payment.currency.toLowerCase()
    ) {
      refundBlockedReason =
        "CURRENT and the processor do not agree on the payment amount or currency."
    } else if (providerPayment.status !== "SUCCEEDED") {
      refundBlockedReason =
        "The processor has not confirmed that this payment is settled."
    }
  }

  return {
    localStatus: payment.status,
    providerStatus,
    displayStatus:
      amountRefundedMinor >= amountMinor && amountMinor > 0
        ? "REFUNDED"
        : amountRefundedMinor > 0
          ? "PARTIALLY REFUNDED"
          : providerStatus === "SUCCEEDED" ||
              (providerStatus === "UNKNOWN" && payment.status === "SUCCEEDED")
            ? "CHARGED"
            : providerStatus.replaceAll("_", " "),
    amountMinor,
    amountRefundedMinor,
    currency: payment.currency,
    refundEligible: refundBlockedReason === null,
    refundBlockedReason,
    provider: payment.provider,
  }
}

function providerResponse(
  payment: ScopedPayment,
  provider: OwnerUnsettledProviderPayment
) {
  const local = localPaymentSnapshot(payment)
  const assessment = payment.status === "SUCCEEDED"
    ? assessOwnerSettledStripePaymentRefund(
        { ...local, creditGrants: payment.creditGrants },
        provider
      )
    : assessOwnerUnsettledPaymentRefund(local, provider)
  return {
    localStatus: local.status,
    providerStatus: provider.status,
    displayStatus: assessment.displayStatus,
    amountMinor: provider.amount,
    amountRefundedMinor: provider.amountRefunded,
    currency: provider.currency,
    refundEligible: assessment.refundEligible,
    refundBlockedReason: assessment.refundBlockedReason,
  }
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { clientId, paymentId } = await context.params
  const payment = await loadScopedPayment({
    studioId: auth.studioId,
    clientId,
    paymentId,
  })
  if (!payment) return privateJson({ error: "Payment not found" }, { status: 404 })
  if (isProviderNeutralPayment(payment)) {
    try {
      return privateJson(await providerNeutralPaymentResponse(payment))
    } catch (error) {
      console.error("Failed to verify owner payment with its pinned provider:", error)
      return privateJson(
        { error: "The processor payment status could not be verified" },
        { status: 502 }
      )
    }
  }

  try {
    const provider = await providerPaymentSnapshot(payment)
    return privateJson(providerResponse(payment, provider))
  } catch (error) {
    console.error("Failed to verify owner payment with Stripe:", error)
    return privateJson(
      { error: "Stripe payment status could not be verified" },
      { status: 502 }
    )
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  if (await isDemoStudioId(auth.studioId)) {
    return privateJson({ error: "Demo account is read-only." }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  if (
    body?.confirmation !== OWNER_UNSETTLED_REFUND_CONFIRMATION &&
    body?.confirmation !== OWNER_PROVIDER_NEUTRAL_REFUND_CONFIRMATION &&
    body?.confirmation !== OWNER_SETTLED_STRIPE_REFUND_CONFIRMATION
  ) {
    return privateJson(
      { error: "Explicit full-refund confirmation is required" },
      { status: 400 }
    )
  }

  const { clientId, paymentId } = await context.params
  const payment = await loadScopedPayment({
    studioId: auth.studioId,
    clientId,
    paymentId,
  })
  if (!payment) return privateJson({ error: "Payment not found" }, { status: 404 })
  if (isProviderNeutralPayment(payment)) {
    if (body?.confirmation !== OWNER_PROVIDER_NEUTRAL_REFUND_CONFIRMATION) {
      return privateJson(
        { error: "Explicit provider-payment refund confirmation is required" },
        { status: 400 }
      )
    }
    try {
      const assessment = await providerNeutralPaymentResponse(payment)
      if (!assessment.refundEligible) {
        return privateJson(
          { error: assessment.refundBlockedReason || "Payment is not refundable" },
          { status: 409 }
        )
      }
      const bookings = await db.booking.findMany({
        where: {
          paymentId: payment.id,
          studioId: auth.studioId,
          clientId,
        },
        select: { id: true },
        orderBy: { createdAt: "asc" },
        take: 2,
      })
      if (bookings.length > 1) {
        return privateJson(
          { error: "This payment needs booking-by-booking refund review." },
          { status: 409 }
        )
      }
      const bookingId = bookings[0]?.id || null
      const result = await requestPaymentRefund({
        paymentId: payment.id,
        amountMinor: assessment.amountMinor,
        operationKey: `owner-provider-full-refund:${payment.id}`,
        source: bookingId
          ? PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION
          : OWNER_PROVIDER_NEUTRAL_REFUND_SOURCE,
        bookingId,
        reason: OWNER_PROVIDER_NEUTRAL_REFUND_REASON,
      })
      let bookingCancelled = false
      let finalizationPending = false
      if (result.attempt.status === "SUCCEEDED" && bookingId) {
        const finalization = await finalizeProviderBookingCancellationRefund({
          paymentRefundId: result.attempt.id,
        })
        bookingCancelled =
          finalization.kind === "FINALIZED" && finalization.ignored === false
        finalizationPending = finalization.kind === "RETRY_SCHEDULED"
      }
      const responseStatus =
        result.attempt.status === "FAILED" || result.attempt.status === "CANCELED"
          ? 409
          : result.attempt.status === "SUCCEEDED"
            ? 200
            : 202
      return privateJson(
        {
          paymentId: result.paymentId,
          provider: payment.provider,
          refundStatus: result.attempt.status,
          refundedAmountMinor: result.aggregate.succeededAmountMinor,
          currency: payment.currency,
          bookingCancelled,
          finalizationPending,
        },
        { status: responseStatus }
      )
    } catch (error) {
      console.error("Failed to refund provider-neutral owner payment:", error)
      return privateJson(
        {
          error:
            error instanceof Error
              ? error.message
              : "The refund could not be completed safely",
        },
        { status: 409 }
      )
    }
  }

  if (payment.status === "SUCCEEDED") {
    if (body?.confirmation !== OWNER_SETTLED_STRIPE_REFUND_CONFIRMATION) {
      return privateJson(
        { error: "Explicit Stripe payment refund confirmation is required" },
        { status: 400 }
      )
    }
    try {
      const provider = await providerPaymentSnapshot(payment)
      const assessment = assessOwnerSettledStripePaymentRefund(
        {
          ...localPaymentSnapshot(payment),
          creditGrants: payment.creditGrants,
        },
        provider
      )
      if (!assessment.refundEligible) {
        return privateJson(
          { error: assessment.refundBlockedReason || "Payment is not refundable" },
          { status: 409 }
        )
      }
      const bookings = await db.booking.findMany({
        where: {
          paymentId: payment.id,
          studioId: auth.studioId,
          clientId,
        },
        select: { id: true },
        orderBy: { createdAt: "asc" },
        take: 2,
      })
      if (bookings.length > 1) {
        return privateJson(
          { error: "This payment needs booking-by-booking refund review." },
          { status: 409 }
        )
      }
      const bookingId = bookings[0]?.id || null
      const result = await requestPaymentRefund({
        paymentId: payment.id,
        amountMinor: payment.amount,
        operationKey: ownerSettledStripeRefundOperationKey(payment.id),
        source: bookingId
          ? PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION
          : OWNER_SETTLED_STRIPE_REFUND_SOURCE,
        bookingId,
        reason: "OWNER_FULL_REFUND_V1",
      })
      let bookingCancelled = false
      let finalizationPending = false
      if (result.attempt.status === "SUCCEEDED" && bookingId) {
        try {
          const finalization = await finalizeSucceededBookingCancellationRefund(
            result.attempt.id
          )
          bookingCancelled = finalization.ignored === false
        } catch (error) {
          finalizationPending = true
          console.error(
            "Stripe refund succeeded but booking finalization needs retry:",
            error
          )
        }
      }
      const responseStatus =
        result.attempt.status === "FAILED" || result.attempt.status === "CANCELED"
          ? 409
          : result.attempt.status === "SUCCEEDED"
            ? 200
            : 202
      return privateJson(
        {
          paymentId: result.paymentId,
          provider: "STRIPE",
          refundStatus: result.attempt.status,
          refundedAmountMinor: result.aggregate.succeededAmountMinor,
          currency: payment.currency,
          bookingCancelled,
          finalizationPending,
        },
        { status: responseStatus }
      )
    } catch (error) {
      console.error("Failed to refund settled Stripe owner payment:", error)
      return privateJson(
        {
          error:
            error instanceof Error
              ? error.message
              : "The refund could not be completed safely",
        },
        { status: 409 }
      )
    }
  }

  try {
    const provider = await providerPaymentSnapshot(payment)
    const initialAssessment = assessOwnerUnsettledPaymentRefund(
      localPaymentSnapshot(payment),
      provider
    )
    if (!initialAssessment.refundEligible) {
      return privateJson(
        { error: initialAssessment.refundBlockedReason || "Payment is not refundable" },
        { status: 409 }
      )
    }

    const reservation = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
      )
      const locked = await tx.payment.findFirst({
        where: {
          id: paymentId,
          studioId: auth.studioId,
          clientId,
        },
        select: paymentSelect,
      })
      if (!locked) throw new Error("Payment disappeared before refund reservation")
      const lockedAssessment = assessOwnerUnsettledPaymentRefund(
        localPaymentSnapshot(locked),
        provider
      )
      if (!lockedAssessment.refundEligible) {
        throw new Error(
          lockedAssessment.refundBlockedReason ||
            "Payment changed before refund reservation"
        )
      }
      return reservePaymentRefundAttempt(tx, {
        paymentId: locked.id,
        amountMinor: locked.amount,
        operationKey: ownerUnsettledRefundOperationKey(locked.id),
        source: OWNER_UNSETTLED_REFUND_SOURCE,
        reason: "Owner refunded a Stripe charge that never settled in CURRENT",
      })
    })

    const result = await executeReservedPaymentRefund(reservation.attempt.id)
    return privateJson({
      paymentId: result.paymentId,
      refundStatus: result.attempt.status,
      refundedAmountMinor: result.aggregate.succeededAmountMinor,
      currency: payment.currency,
    })
  } catch (error) {
    console.error("Failed to refund unsettled owner payment:", error)
    return privateJson(
      {
        error:
          error instanceof Error
            ? error.message
            : "The refund could not be completed safely",
      },
      { status: 409 }
    )
  }
}
