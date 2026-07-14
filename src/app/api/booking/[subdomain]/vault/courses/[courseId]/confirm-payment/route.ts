import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { fulfilVaultCoursePayment, parseCommercePaymentCheckoutContext } from "@/lib/commerce-payment-fulfillment"
import { confirmAndFulfilCapturedRyftCheckout } from "@/lib/ryft-captured-fulfillment"
import { getStripeRequestOptions, getStripeRuntime } from "@/lib/stripe-payment-processor"

type ConfirmationProvider = "STRIPE" | "RYFT"

function requiredString(value: unknown, field: string) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} is required`)
  return value.trim()
}

function parseConfirmation(body: Record<string, unknown>) {
  const provider = requiredString(body.provider, "provider").toUpperCase()
  if (provider !== "RYFT" && provider !== "STRIPE") {
    throw new Error("Unsupported payment provider")
  }
  const paymentId = requiredString(body.paymentId, "paymentId")
  const aliases =
    provider === "RYFT"
      ? [body.providerPaymentId, body.paymentReference, body.paymentSessionId]
      : [body.providerPaymentId, body.paymentReference, body.paymentIntentId]
  const references = aliases
    .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
    .map((value) => value.trim())
  if (references.length === 0) throw new Error("Provider payment reference is required")
  if (new Set(references).size !== 1) throw new Error("Provider payment references do not match")
  return {
    provider: provider as ConfirmationProvider,
    paymentId,
    providerPaymentId: references[0],
  }
}

function stripeObjectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id || null
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string; courseId: string }> }
) {
  try {
    const { subdomain, courseId } = await params
    const raw = await request.json()
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return NextResponse.json({ error: "Invalid confirmation request" }, { status: 400 })
    }
    const confirmation = parseConfirmation(raw as Record<string, unknown>)
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in before confirming payment" }, { status: 401 })
    }

    const payment = await db.payment.findFirst({
      where: {
        id: confirmation.paymentId,
        studioId: studio.id,
        clientId: decoded.clientId,
      },
    })
    if (!payment) return NextResponse.json({ error: "Vault payment not found" }, { status: 404 })
    if (payment.provider !== confirmation.provider) {
      return NextResponse.json({ error: "Payment provider does not match" }, { status: 409 })
    }
    const context = parseCommercePaymentCheckoutContext(payment.checkoutContext)
    if (context.kind !== "vault_course" || context.courseId !== courseId) {
      return NextResponse.json({ error: "Payment does not match this course" }, { status: 409 })
    }

    if (confirmation.provider === "RYFT") {
      if (
        payment.providerPaymentSessionId &&
        payment.providerPaymentSessionId !== confirmation.providerPaymentId
      ) {
        return NextResponse.json({ error: "Payment Session does not match" }, { status: 409 })
      }
      const fulfilment = await confirmAndFulfilCapturedRyftCheckout({
        paymentId: payment.id,
        paymentSessionId: confirmation.providerPaymentId,
      })
      if (fulfilment.kind !== "vault_course") {
        return NextResponse.json({ error: "Payment context mismatch" }, { status: 409 })
      }
      if (fulfilment.outcome === "ROLLED_BACK") {
        return NextResponse.json(
          {
            error: "The course purchase could not be safely completed and the captured payment has been rolled back.",
            refundStatus: fulfilment.refund.refundStatus,
          },
          { status: 409 },
        )
      }
      return NextResponse.json({
        success: true,
        provider: confirmation.provider,
        enrollment: fulfilment.result,
      })
    } else {
      if (
        !payment.stripePaymentIntentId ||
        payment.stripePaymentIntentId !== confirmation.providerPaymentId
      ) {
        return NextResponse.json({ error: "PaymentIntent does not match" }, { status: 409 })
      }
      const runtime = getStripeRuntime(payment.stripeProcessor, payment.stripeConnectedAccountId)
      const intent = await runtime.stripe.paymentIntents.retrieve(
        confirmation.providerPaymentId,
        { expand: ["latest_charge"] },
        getStripeRequestOptions(runtime)
      )
      if (
        intent.status !== "succeeded" ||
        intent.amount !== payment.amount ||
        intent.amount_received !== payment.amount ||
        normalizeCurrencyCode(intent.currency) !== normalizeCurrencyCode(payment.currency)
      ) {
        throw new Error("Stripe payment has not succeeded for the exact amount and currency")
      }
      if (
        intent.metadata.paymentId !== payment.id ||
        intent.metadata.studioId !== studio.id ||
        intent.metadata.clientId !== decoded.clientId ||
        intent.metadata.courseId !== courseId
      ) {
        throw new Error("Stripe payment metadata does not match this Vault purchase")
      }
      const chargeId = stripeObjectId(intent.latest_charge)
      if (!chargeId) throw new Error("Succeeded Stripe payment has no charge")

      await db.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`)
        const current = await tx.payment.findUnique({
          where: { id: payment.id },
          include: {
            refunds: {
              where: { status: { in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"] } },
              select: { id: true },
              take: 1,
            },
          },
        })
        if (!current || current.provider !== "STRIPE") {
          throw new Error("Vault payment ownership changed during confirmation")
        }
        if (current.refunds.length > 0 || current.status === "REFUNDED" || current.status === "PARTIALLY_REFUNDED") {
          throw new Error("Refunded payment cannot grant Vault access")
        }
        await tx.payment.update({
          where: { id: current.id },
          data: {
            status: "SUCCEEDED",
            stripeChargeId: chargeId,
            providerTransactionId: chargeId,
            netAmount: payment.amount,
            failureMessage: null,
          },
        })
        await tx.paymentOperation.upsert({
          where: {
            provider_accountScopeId_operationKey: {
              provider: "STRIPE",
              accountScopeId: payment.stripeConnectedAccountId || "platform",
              operationKey: `vault-confirm:${payment.id}`,
            },
          },
          create: {
            provider: "STRIPE",
            accountScopeId: payment.stripeConnectedAccountId || "platform",
            operationKey: `vault-confirm:${payment.id}`,
            type: "CONFIRM_PAYMENT",
            status: "SUCCEEDED",
            requestFingerprint: confirmation.providerPaymentId,
            providerResourceId: confirmation.providerPaymentId,
            amountMinor: payment.amount,
            currency: payment.currency,
            attemptCount: 1,
            lastAttemptAt: new Date(),
            completedAt: new Date(),
            studioId: studio.id,
            paymentId: payment.id,
          },
          update: {
            status: "SUCCEEDED",
            providerResourceId: payment.stripePaymentIntentId,
            completedAt: new Date(),
          },
        })
      })
    }

    const enrollment = await fulfilVaultCoursePayment(payment.id)
    return NextResponse.json({ success: true, provider: confirmation.provider, enrollment })
  } catch (error) {
    console.error("Failed to confirm Vault payment:", error)
    const message = error instanceof Error ? error.message : "Failed to confirm payment"
    const status = /sign in/i.test(message)
      ? 401
      : /not found/i.test(message)
        ? 404
        : /required|invalid|unsupported|does not match|not succeeded|not captured|refunded/i.test(message)
          ? 400
          : 500
    return NextResponse.json({ error: message }, { status })
  }
}
