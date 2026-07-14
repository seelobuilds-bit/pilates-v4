import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
} from "@/lib/payment-refund-service"
import { readRyftCheckoutContext } from "@/lib/ryft-payment-safety"
import { revokeRyftStoredPaymentConsentLineage } from "@/lib/ryft-consent-service"
import { createRyftClient } from "@/lib/ryft/client"
import { assertRyftPaymentIdentity } from "@/lib/ryft/state"

export const PAYMENT_REFUND_SOURCE_RYFT_CHECKOUT_ROLLBACK =
  "RYFT_CHECKOUT_CONFIRMATION_ROLLBACK" as const

function rollbackOperationKey(paymentId: string) {
  return `ryft-checkout:${paymentId}:rollback:v1`
}

/**
 * Resolve a captured Ryft checkout that cannot safely be fulfilled. The full
 * amount is durably reserved before provider I/O and ambiguous results never
 * issue a blind second refund.
 */
export async function rollbackCapturedRyftCheckout(input: {
  paymentId: string
  reason: string
}) {
  const initialPayment = await db.payment.findUnique({ where: { id: input.paymentId } })
  if (
    !initialPayment ||
    initialPayment.provider !== "RYFT" ||
    !initialPayment.providerAccountScopeId ||
    !initialPayment.providerPaymentSessionId
  ) {
    throw new Error("Captured Ryft checkout rollback has no immutable payment origin")
  }
  let providerCaptureVerified = initialPayment.status === "SUCCEEDED"
  if (
    !providerCaptureVerified &&
    initialPayment.status !== "REFUNDED" &&
    initialPayment.status !== "PARTIALLY_REFUNDED"
  ) {
    const session = await createRyftClient().paymentSessions.get(
      initialPayment.providerPaymentSessionId,
      { accountId: initialPayment.providerAccountScopeId },
    )
    assertRyftPaymentIdentity(session, {
      id: initialPayment.providerPaymentSessionId,
      amount: Math.trunc(initialPayment.amount),
      currency: initialPayment.currency,
    })
    if (session.status !== "Captured") {
      throw new Error("Only a captured Ryft checkout may use this rollback policy")
    }
    providerCaptureVerified = true
  }

  const reservation = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE`
    )
    const payment = await tx.payment.findUnique({ where: { id: input.paymentId } })
    if (
      !payment ||
      payment.provider !== "RYFT" ||
      !payment.providerAccountScopeId ||
      !payment.providerPaymentSessionId
    ) {
      throw new Error("Captured Ryft checkout rollback has no immutable payment origin")
    }
    const context = readRyftCheckoutContext(payment.checkoutContext)
    const supportedKinds = new Set([
      "booking",
      "credits_only",
      "vault_subscription",
      "store_order",
      "vault_course",
      "mobile_booking",
    ])
    if (!supportedKinds.has(context.kind)) {
      throw new Error("This Ryft checkout is not eligible for automatic rollback")
    }
    if (
      payment.status !== "SUCCEEDED" &&
      payment.status !== "REFUNDED" &&
      payment.status !== "PARTIALLY_REFUNDED" &&
      !providerCaptureVerified
    ) {
      throw new Error("Only a captured Ryft checkout may use this rollback policy")
    }
    if (payment.status !== "REFUNDED" && payment.status !== "PARTIALLY_REFUNDED") {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCEEDED",
          failureMessage: input.reason.slice(0, 1_000),
        },
      })
    }
    if (
      context.requiresStoredCredential === true &&
      (context.storedCredentialUsage === "RECURRING" ||
        context.storedCredentialUsage === "UNSCHEDULED") &&
      payment.providerPaymentMethodId
    ) {
      await revokeRyftStoredPaymentConsentLineage(tx, {
        accountScopeId: payment.providerAccountScopeId,
        providerPaymentMethodId: payment.providerPaymentMethodId,
        usage: context.storedCredentialUsage,
        initialProviderPaymentId: payment.providerPaymentSessionId,
        studioId: payment.studioId,
        clientId: payment.clientId,
      })
    }
    return reservePaymentRefundAttempt(tx, {
      paymentId: payment.id,
      amountMinor: Math.trunc(payment.amount),
      operationKey: rollbackOperationKey(payment.id),
      source: PAYMENT_REFUND_SOURCE_RYFT_CHECKOUT_ROLLBACK,
      reason: input.reason,
    })
  })

  const result = await executeReservedPaymentRefund(reservation.attempt.id)
  return {
    refundAttemptId: result.attempt.id,
    refundStatus: result.attempt.status,
    aggregate: result.aggregate,
  }
}
