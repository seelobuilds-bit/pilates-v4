import { Prisma } from "@prisma/client"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isDemoStudioId } from "@/lib/demo-studio"
import {
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
} from "@/lib/payment-refund-service"
import {
  assessOwnerUnsettledPaymentRefund,
  OWNER_UNSETTLED_REFUND_CONFIRMATION,
  OWNER_UNSETTLED_REFUND_SOURCE,
  ownerUnsettledRefundOperationKey,
  type OwnerUnsettledLocalPayment,
  type OwnerUnsettledProviderPayment,
} from "@/lib/owner-unsettled-payment-refund"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { privateJson } from "@/lib/private-api-response"
import {
  getStripeRequestOptions,
  getStripeRuntime,
} from "@/lib/stripe-payment-processor"
import { requirePinnedPaymentRefundScope } from "@/lib/stripe-refunds"

type RouteContext = {
  params: Promise<{ clientId: string; paymentId: string }>
}

const paymentSelect = {
  id: true,
  amount: true,
  currency: true,
  status: true,
  origin: true,
  stripeProcessor: true,
  stripePaymentIntentId: true,
  stripeConnectedAccountId: true,
  refunds: {
    select: {
      status: true,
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

function providerResponse(
  payment: ScopedPayment,
  provider: OwnerUnsettledProviderPayment
) {
  const local = localPaymentSnapshot(payment)
  const assessment = assessOwnerUnsettledPaymentRefund(local, provider)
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
  if (body?.confirmation !== OWNER_UNSETTLED_REFUND_CONFIRMATION) {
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
