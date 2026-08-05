import { Prisma } from "@prisma/client"
import { normalizeCurrencyCode, toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { db } from "@/lib/db"
import {
  buildVaultPaymentReference,
  revokeVaultAccessForFullyRefundedPayment,
} from "@/lib/vault-subscription-safety"

export type VerifiedVaultPaymentSuccess = {
  paymentId: string
  paymentIntentId: string
  chargeId: string
  amountMinor: number
  amountReceivedMinor: number
  currency: string
  studioId: string
  clientId: string
  planId: string
  interval: "monthly" | "yearly"
  accountScopeId: string
  processor: string
  receiptUrl?: string | null
}

export type FinalizeVaultPaymentResult =
  | {
      kind: "CONFIRMED"
      subscription: {
        id: string
        interval: string
        currentPeriodEnd: Date
        plan: { id: string; name: string; audience: string }
      }
    }
  | {
      kind:
        | "PAYMENT_MISSING"
        | "PAYMENT_MISMATCH"
        | "PAYMENT_REFUNDED"
        | "PAYMENT_REFUND_CONFLICT"
        | "PAYMENT_STATE_CONFLICT"
        | "PLAN_MISSING"
        | "ENTITLEMENT_REFERENCE_CONFLICT"
        | "ENTITLEMENT_REVOKED"
    }

function isExactPositiveMinorAmount(value: number) {
  return Number.isSafeInteger(value) && value > 0
}

/**
 * Finalize a provider-verified one-time Vault plan payment.
 *
 * Browser confirmation and provider webhooks call this same transaction. The
 * Payment row and namespaced Payment reference serialize refunds, retries, and
 * duplicate delivery so a successful charge creates at most one entitlement.
 */
export async function finalizeVerifiedVaultPaymentSuccess(
  input: VerifiedVaultPaymentSuccess
): Promise<FinalizeVaultPaymentResult> {
  if (
    !input.paymentId ||
    !input.paymentIntentId ||
    !input.chargeId ||
    !input.studioId ||
    !input.clientId ||
    !input.planId ||
    !input.accountScopeId ||
    !input.processor ||
    !isExactPositiveMinorAmount(input.amountMinor) ||
    input.amountReceivedMinor !== input.amountMinor
  ) {
    return { kind: "PAYMENT_MISMATCH" }
  }

  const paymentReference = buildVaultPaymentReference(input.paymentId)
  const paidAmount = toMajorCurrencyAmount(input.amountMinor, input.currency)

  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE`
    )
    const lockedPayment = await tx.payment.findFirst({
      where: {
        id: input.paymentId,
        studioId: input.studioId,
        clientId: input.clientId,
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        createdAt: true,
        stripePaymentIntentId: true,
        stripeChargeId: true,
        stripeConnectedAccountId: true,
        stripeProcessor: true,
        receiptUrl: true,
        refunds: {
          where: { status: { notIn: ["FAILED", "CANCELED"] } },
          orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
          take: 1,
          select: { id: true, status: true },
        },
      },
    })

    if (!lockedPayment) return { kind: "PAYMENT_MISSING" as const }
    if (
      (lockedPayment.stripePaymentIntentId &&
        lockedPayment.stripePaymentIntentId !== input.paymentIntentId) ||
      lockedPayment.stripeConnectedAccountId !== input.accountScopeId ||
      lockedPayment.stripeProcessor !== input.processor ||
      lockedPayment.amount !== input.amountMinor ||
      normalizeCurrencyCode(lockedPayment.currency) !==
        normalizeCurrencyCode(input.currency) ||
      (lockedPayment.stripeChargeId && lockedPayment.stripeChargeId !== input.chargeId)
    ) {
      return { kind: "PAYMENT_MISMATCH" as const }
    }

    if (
      lockedPayment.status === "REFUNDED" ||
      lockedPayment.status === "PARTIALLY_REFUNDED"
    ) {
      if (lockedPayment.status === "REFUNDED") {
        await revokeVaultAccessForFullyRefundedPayment(tx, lockedPayment.id)
      }
      return { kind: "PAYMENT_REFUNDED" as const }
    }
    if (lockedPayment.refunds.length > 0) {
      return { kind: "PAYMENT_REFUND_CONFLICT" as const }
    }
    if (
      lockedPayment.status !== "PENDING" &&
      lockedPayment.status !== "PROCESSING" &&
      lockedPayment.status !== "SUCCEEDED"
    ) {
      return { kind: "PAYMENT_STATE_CONFLICT" as const }
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${paymentReference}))`
    )

    const plan = await tx.vaultSubscriptionPlan.findFirst({
      where: {
        id: input.planId,
        studioId: input.studioId,
        audience: { in: ["CLIENTS", "ALL"] },
      },
      include: { communityChat: true },
    })
    if (!plan) return { kind: "PLAN_MISSING" as const }

    const referencedSubscriptions = await tx.vaultSubscriber.findMany({
      where: { stripeSubscriptionId: paymentReference },
      include: {
        chatMembership: true,
        plan: {
          select: { id: true, name: true, audience: true },
        },
      },
      take: 2,
    })
    if (referencedSubscriptions.length > 1) {
      return { kind: "ENTITLEMENT_REFERENCE_CONFLICT" as const }
    }

    let subscription = referencedSubscriptions[0] || null
    if (
      subscription &&
      (subscription.clientId !== input.clientId ||
        subscription.planId !== plan.id ||
        subscription.stripeConnectedAccountId !== input.accountScopeId ||
        subscription.stripeProcessor !== input.processor)
    ) {
      return { kind: "ENTITLEMENT_REFERENCE_CONFLICT" as const }
    }
    if (subscription?.status === "refunded") {
      return { kind: "ENTITLEMENT_REVOKED" as const }
    }

    // Adopt exactly one pre-reference row created by the old browser-only
    // confirmation path. Ambiguous candidates fail closed.
    if (!subscription) {
      const legacyCandidates = await tx.vaultSubscriber.findMany({
        where: {
          clientId: input.clientId,
          planId: plan.id,
          stripeSubscriptionId: null,
          stripeConnectedAccountId: input.accountScopeId,
          stripeProcessor: input.processor,
          paidAmount,
          createdAt: { gte: lockedPayment.createdAt },
        },
        include: {
          chatMembership: true,
          plan: {
            select: { id: true, name: true, audience: true },
          },
        },
        orderBy: { createdAt: "asc" },
        take: 2,
      })
      if (legacyCandidates.length === 1) {
        subscription = await tx.vaultSubscriber.update({
          where: { id: legacyCandidates[0].id },
          data: { stripeSubscriptionId: paymentReference },
          include: {
            chatMembership: true,
            plan: {
              select: { id: true, name: true, audience: true },
            },
          },
        })
      } else if (legacyCandidates.length > 1) {
        return { kind: "ENTITLEMENT_REFERENCE_CONFLICT" as const }
      }
    }

    const now = new Date()
    if (!subscription) {
      const periodEnd = new Date(now)
      if (input.interval === "monthly") periodEnd.setMonth(periodEnd.getMonth() + 1)
      else periodEnd.setFullYear(periodEnd.getFullYear() + 1)

      subscription = await tx.vaultSubscriber.create({
        data: {
          clientId: input.clientId,
          planId: plan.id,
          interval: input.interval,
          status: "active",
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          paidAmount,
          stripeSubscriptionId: paymentReference,
          stripeConnectedAccountId: input.accountScopeId,
          stripeProcessor: input.processor,
        },
        include: {
          chatMembership: true,
          plan: {
            select: { id: true, name: true, audience: true },
          },
        },
      })
    }

    if (
      subscription.status === "active" &&
      subscription.currentPeriodEnd > now &&
      plan.communityChat?.isEnabled &&
      !subscription.chatMembership
    ) {
      await tx.vaultSubscriptionChatMember.create({
        data: {
          chatId: plan.communityChat.id,
          subscriberId: subscription.id,
          role: "member",
        },
      })
    }

    await tx.payment.update({
      where: { id: lockedPayment.id },
      data: {
        status: "SUCCEEDED",
        stripeChargeId: input.chargeId,
        stripePaymentIntentId: input.paymentIntentId,
        stripeConnectedAccountId: input.accountScopeId,
        stripeProcessor: input.processor,
        netAmount: input.amountReceivedMinor,
        receiptUrl: input.receiptUrl || lockedPayment.receiptUrl,
        failureMessage: null,
      },
    })

    return { kind: "CONFIRMED" as const, subscription }
  }, { maxWait: 10_000, timeout: 30_000 })
}
