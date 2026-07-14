import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { buildNextVaultBillingDate } from "@/lib/commerce-payment-fulfillment"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { chargeRyftStoredPaymentMethod } from "@/lib/provider-off-session-payments"
import {
  resolveVaultRebillingAttempt,
  resolveVaultSubscriptionPrice,
  VAULT_REBILL_MAX_ATTEMPTS,
} from "@/lib/vault-rebilling-logic"
import {
  isVaultEnrollmentRenewalAuthorized,
  isVaultSubscriberRenewalAuthorized,
  refundCapturedRyftRebillingPayment,
} from "@/lib/ryft-rebilling-cancellation"

const VAULT_REBILL_RETRY_MS = 24 * 60 * 60 * 1_000
const VAULT_REBILL_STALE_MS = 30 * 60 * 1_000

function disabledBillingStudios() {
  return new Set(
    (process.env.INTERNAL_REBILLING_DISABLED_STUDIOS ?? "reformed")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
  )
}

function isStudioRebillingDisabled(studio: { id: string; subdomain: string | null }) {
  const disabled = disabledBillingStudios()
  return (
    disabled.has(studio.id.toLowerCase()) ||
    Boolean(studio.subdomain && disabled.has(studio.subdomain.toLowerCase()))
  )
}

function nextRetry(now: Date, attemptNumber: number) {
  return attemptNumber >= VAULT_REBILL_MAX_ATTEMPTS
    ? null
    : new Date(now.getTime() + VAULT_REBILL_RETRY_MS)
}

function daysBetween(start: Date, end: Date) {
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000))
}

async function processVaultSubscriber(
  subscriber: Awaited<ReturnType<typeof loadDueVaultSubscribers>>[number],
  now: Date
) {
  if (isStudioRebillingDisabled(subscriber.plan.studio)) return "skipped" as const
  const claim = resolveVaultRebillingAttempt(subscriber)
  const claimed = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${subscriber.id} FOR UPDATE`
    )
    const current = await tx.vaultSubscriber.findUnique({ where: { id: subscriber.id } })
    if (
      !current ||
      current.updatedAt.getTime() !== subscriber.updatedAt.getTime() ||
      current.status === "cancelled"
    ) {
      return false
    }
    await tx.vaultSubscriber.update({
      where: { id: current.id },
      data: {
        billingInProgress: true,
        lastBillingAttemptAt: now,
        billingFailureMessage: null,
        ...(claim.shouldIncrement ? { billingAttemptCount: { increment: 1 } } : {}),
      },
    })
    return true
  })
  if (!claimed) return "skipped" as const

  const periodStart = subscriber.currentPeriodEnd
  const paymentId = `vault_subscriber_rebill_${subscriber.id}_${periodStart.getTime()}_${claim.attemptNumber}`
  let definitiveProviderState = false

  try {
    const periodEnd = buildNextVaultBillingDate(subscriber.interval, periodStart)
    const amountMajor = resolveVaultSubscriptionPrice({
      interval: subscriber.interval,
      monthlyPrice: subscriber.plan.monthlyPrice,
      quarterlyPrice: subscriber.plan.quarterlyPrice,
      yearlyPrice: subscriber.plan.yearlyPrice,
    })
    const currency = normalizeCurrencyCode(subscriber.plan.currency)
    const amountMinor = toMinorCurrencyAmount(amountMajor, currency)
    const charge = await chargeRyftStoredPaymentMethod({
      paymentId,
      operationKey: `vault-subscriber:${subscriber.id}:${periodStart.getTime()}:${claim.attemptNumber}`,
      studioId: subscriber.plan.studioId,
      clientId: subscriber.clientId!,
      accountScopeId: subscriber.providerAccountScopeId!,
      providerCustomerId: subscriber.providerCustomerId!,
      providerPaymentMethodId: subscriber.providerPaymentMethodId!,
      initialProviderPaymentId: subscriber.initialProviderPaymentId!,
      usage: "RECURRING",
      amountMinor,
      currency,
      description: `${subscriber.plan.name} subscription renewal`,
      rebillingDetail: {
        amountVariance: "Fixed",
        numberOfDaysBetweenPayments: daysBetween(periodStart, periodEnd),
      },
      checkoutContext: {
        kind: "VAULT_SUBSCRIBER_REBILL",
        subscriberId: subscriber.id,
        planId: subscriber.planId,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
        attemptNumber: claim.attemptNumber,
      },
    })
    if (["PENDING", "PROCESSING", "AUTHORIZED", "UNKNOWN"].includes(charge.state)) {
      await db.vaultSubscriber.updateMany({
        where: { id: subscriber.id, billingInProgress: true, status: { not: "cancelled" } },
        data: {
          billingInProgress: true,
          billingFailureMessage: "Ryft renewal is still processing.",
        },
      })
      return "processing" as const
    }
    if (charge.state !== "SUCCEEDED") {
      definitiveProviderState = true
      throw new Error(`Ryft Vault renewal did not succeed (${charge.state})`)
    }
    const settlement = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${subscriber.id} FOR UPDATE`
      )
      const current = await tx.vaultSubscriber.findUniqueOrThrow({
        where: { id: subscriber.id },
      })
      if (
        current.status === "active" &&
        !current.billingInProgress &&
        current.currentPeriodStart.getTime() === periodStart.getTime() &&
        current.currentPeriodEnd.getTime() === periodEnd.getTime()
      ) {
        return "ALREADY_SETTLED" as const
      }
      if (!isVaultSubscriberRenewalAuthorized(current, periodStart)) {
        return "REFUND" as const
      }
      await tx.vaultSubscriber.update({
        where: { id: current.id },
        data: {
          status: "active",
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          paidAmount: amountMajor,
          billingInProgress: false,
          billingAttemptCount: 0,
          lastBillingAttemptAt: now,
          nextBillingRetryAt: null,
          billingFailureMessage: null,
        },
      })
      return "SETTLED" as const
    })
    if (settlement === "REFUND") {
      try {
        const refund = await refundCapturedRyftRebillingPayment({
          paymentId,
          amountMinor,
          entitlementType: "vault-subscriber",
          entitlementId: subscriber.id,
          cycleKey: `${periodStart.getTime()}:attempt:${claim.attemptNumber}`,
          reason:
            "Vault subscription was cancelled before the captured Ryft renewal could settle.",
        })
        return refund.attempt.status === "SUCCEEDED"
          ? ("refunded" as const)
          : ("processing" as const)
      } catch (refundError) {
        console.error("Failed to refund raced Ryft Vault subscription renewal:", refundError)
        return "processing" as const
      }
    }
    return settlement === "SETTLED" ? "charged" as const : "skipped" as const
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ryft Vault renewal failed"
    const payment = await db.payment.findUnique({
      where: { id: paymentId },
      select: { status: true },
    })
    if (
      !definitiveProviderState &&
      payment &&
      ["PROCESSING", "SUCCEEDED"].includes(payment.status)
    ) {
      await db.vaultSubscriber.updateMany({
        where: { id: subscriber.id, billingInProgress: true, status: { not: "cancelled" } },
        data: {
          billingInProgress: true,
          billingFailureMessage: `${message} Safe reconciliation is pending.`,
        },
      })
      return "processing" as const
    }
    await db.vaultSubscriber.updateMany({
      where: { id: subscriber.id, billingInProgress: true, status: { not: "cancelled" } },
      data: {
        status: "past_due",
        billingInProgress: false,
        nextBillingRetryAt: nextRetry(now, claim.attemptNumber),
        billingFailureMessage: message.slice(0, 1_000),
      },
    })
    return claim.attemptNumber >= VAULT_REBILL_MAX_ATTEMPTS
      ? "exhausted" as const
      : "failed" as const
  }
}

async function loadDueVaultSubscribers(now: Date, limit: number) {
  const stale = new Date(now.getTime() - VAULT_REBILL_STALE_MS)
  return db.vaultSubscriber.findMany({
    where: {
      paymentProvider: "RYFT",
      clientId: { not: null },
      providerAccountScopeId: { not: null },
      providerCustomerId: { not: null },
      providerPaymentMethodId: { not: null },
      initialProviderPaymentId: { not: null },
      OR: [
        {
          billingInProgress: true,
          currentPeriodEnd: { lte: now },
          OR: [{ lastBillingAttemptAt: null }, { lastBillingAttemptAt: { lte: stale } }],
        },
        {
          billingInProgress: false,
          status: "active",
          currentPeriodEnd: { lte: now },
        },
        {
          billingInProgress: false,
          status: "past_due",
          nextBillingRetryAt: { lte: now },
          billingAttemptCount: { lt: VAULT_REBILL_MAX_ATTEMPTS },
        },
      ],
    },
    include: {
      plan: { include: { studio: { select: { id: true, subdomain: true } } } },
    },
    orderBy: { currentPeriodEnd: "asc" },
    take: limit,
  })
}

async function processVaultEnrollment(
  enrollment: Awaited<ReturnType<typeof loadDueVaultEnrollments>>[number],
  now: Date
) {
  if (isStudioRebillingDisabled(enrollment.course.studio)) return "skipped" as const
  const claim = resolveVaultRebillingAttempt(enrollment)
  const claimed = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "VaultEnrollment" WHERE id = ${enrollment.id} FOR UPDATE`
    )
    const current = await tx.vaultEnrollment.findUnique({ where: { id: enrollment.id } })
    if (
      !current ||
      current.updatedAt.getTime() !== enrollment.updatedAt.getTime() ||
      current.status !== "ACTIVE" ||
      current.subscriptionStatus === "cancelled"
    ) {
      return false
    }
    await tx.vaultEnrollment.update({
      where: { id: current.id },
      data: {
        billingInProgress: true,
        lastBillingAttemptAt: now,
        billingFailureMessage: null,
        ...(claim.shouldIncrement ? { billingAttemptCount: { increment: 1 } } : {}),
      },
    })
    return true
  })
  if (!claimed) return "skipped" as const

  const periodStart = enrollment.nextBillingDate!
  const paymentId = `vault_enrollment_rebill_${enrollment.id}_${periodStart.getTime()}_${claim.attemptNumber}`
  let definitiveProviderState = false
  try {
    const periodEnd = buildNextVaultBillingDate(
      enrollment.course.subscriptionInterval,
      periodStart
    )
    const amountMajor = enrollment.course.subscriptionPrice ?? enrollment.course.price
    const currency = normalizeCurrencyCode(enrollment.course.currency)
    const amountMinor = toMinorCurrencyAmount(amountMajor, currency)
    const charge = await chargeRyftStoredPaymentMethod({
      paymentId,
      operationKey: `vault-enrollment:${enrollment.id}:${periodStart.getTime()}:${claim.attemptNumber}`,
      studioId: enrollment.course.studioId,
      clientId: enrollment.clientId!,
      accountScopeId: enrollment.providerAccountScopeId!,
      providerCustomerId: enrollment.providerCustomerId!,
      providerPaymentMethodId: enrollment.providerPaymentMethodId!,
      initialProviderPaymentId: enrollment.initialProviderPaymentId!,
      usage: "RECURRING",
      amountMinor,
      currency,
      description: `${enrollment.course.title} subscription renewal`,
      rebillingDetail: {
        amountVariance: "Fixed",
        numberOfDaysBetweenPayments: daysBetween(periodStart, periodEnd),
      },
      checkoutContext: {
        kind: "VAULT_ENROLLMENT_REBILL",
        enrollmentId: enrollment.id,
        courseId: enrollment.courseId,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
        attemptNumber: claim.attemptNumber,
      },
    })
    if (["PENDING", "PROCESSING", "AUTHORIZED", "UNKNOWN"].includes(charge.state)) {
      await db.vaultEnrollment.updateMany({
        where: {
          id: enrollment.id,
          billingInProgress: true,
          subscriptionStatus: { not: "cancelled" },
        },
        data: {
          billingInProgress: true,
          billingFailureMessage: "Ryft renewal is still processing.",
        },
      })
      return "processing" as const
    }
    if (charge.state !== "SUCCEEDED") {
      definitiveProviderState = true
      throw new Error(`Ryft Vault course renewal did not succeed (${charge.state})`)
    }
    const settlement = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "VaultEnrollment" WHERE id = ${enrollment.id} FOR UPDATE`
      )
      const current = await tx.vaultEnrollment.findUniqueOrThrow({
        where: { id: enrollment.id },
      })
      if (
        current.status === "ACTIVE" &&
        current.subscriptionStatus === "active" &&
        !current.billingInProgress &&
        current.nextBillingDate?.getTime() === periodEnd.getTime() &&
        current.transactionId === charge.providerPaymentSessionId
      ) {
        return "ALREADY_SETTLED" as const
      }
      if (!isVaultEnrollmentRenewalAuthorized(current, periodStart)) {
        return "REFUND" as const
      }
      await tx.vaultEnrollment.update({
        where: { id: current.id },
        data: {
          status: "ACTIVE",
          subscriptionStatus: "active",
          nextBillingDate: periodEnd,
          paidAmount: amountMajor,
          paidAt: now,
          transactionId: charge.providerPaymentSessionId,
          billingInProgress: false,
          billingAttemptCount: 0,
          lastBillingAttemptAt: now,
          nextBillingRetryAt: null,
          billingFailureMessage: null,
        },
      })
      return "SETTLED" as const
    })
    if (settlement === "REFUND") {
      try {
        const refund = await refundCapturedRyftRebillingPayment({
          paymentId,
          amountMinor,
          entitlementType: "vault-enrollment",
          entitlementId: enrollment.id,
          cycleKey: `${periodStart.getTime()}:attempt:${claim.attemptNumber}`,
          reason:
            "Vault course subscription was cancelled before the captured Ryft renewal could settle.",
        })
        return refund.attempt.status === "SUCCEEDED"
          ? ("refunded" as const)
          : ("processing" as const)
      } catch (refundError) {
        console.error("Failed to refund raced Ryft Vault course renewal:", refundError)
        return "processing" as const
      }
    }
    return settlement === "SETTLED" ? "charged" as const : "skipped" as const
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ryft Vault course renewal failed"
    const payment = await db.payment.findUnique({
      where: { id: paymentId },
      select: { status: true },
    })
    if (
      !definitiveProviderState &&
      payment &&
      ["PROCESSING", "SUCCEEDED"].includes(payment.status)
    ) {
      await db.vaultEnrollment.updateMany({
        where: {
          id: enrollment.id,
          billingInProgress: true,
          subscriptionStatus: { not: "cancelled" },
        },
        data: {
          billingInProgress: true,
          billingFailureMessage: `${message} Safe reconciliation is pending.`,
        },
      })
      return "processing" as const
    }
    const exhausted = claim.attemptNumber >= VAULT_REBILL_MAX_ATTEMPTS
    await db.vaultEnrollment.updateMany({
      where: {
        id: enrollment.id,
        billingInProgress: true,
        subscriptionStatus: { not: "cancelled" },
      },
      data: {
        subscriptionStatus: "past_due",
        ...(exhausted ? { status: "EXPIRED", expiresAt: now } : {}),
        billingInProgress: false,
        nextBillingRetryAt: nextRetry(now, claim.attemptNumber),
        billingFailureMessage: message.slice(0, 1_000),
      },
    })
    return exhausted ? "exhausted" as const : "failed" as const
  }
}

async function loadDueVaultEnrollments(now: Date, limit: number) {
  const stale = new Date(now.getTime() - VAULT_REBILL_STALE_MS)
  return db.vaultEnrollment.findMany({
    where: {
      paymentProvider: "RYFT",
      clientId: { not: null },
      nextBillingDate: { lte: now },
      providerAccountScopeId: { not: null },
      providerCustomerId: { not: null },
      providerPaymentMethodId: { not: null },
      initialProviderPaymentId: { not: null },
      course: { pricingType: "SUBSCRIPTION" },
      OR: [
        {
          billingInProgress: true,
          OR: [{ lastBillingAttemptAt: null }, { lastBillingAttemptAt: { lte: stale } }],
        },
        {
          billingInProgress: false,
          subscriptionStatus: "active",
          status: "ACTIVE",
        },
        {
          billingInProgress: false,
          subscriptionStatus: "past_due",
          status: "ACTIVE",
          nextBillingRetryAt: { lte: now },
          billingAttemptCount: { lt: VAULT_REBILL_MAX_ATTEMPTS },
        },
      ],
    },
    include: {
      course: { include: { studio: { select: { id: true, subdomain: true } } } },
    },
    orderBy: { nextBillingDate: "asc" },
    take: limit,
  })
}

export async function processDueRyftVaultRebilling(limit = 50) {
  const now = new Date()
  const take = Math.max(1, Math.min(100, Math.trunc(limit)))
  if (process.env.INTERNAL_REBILLING_ENABLED !== "true") {
    return {
      processed: 0,
      charged: 0,
      refunded: 0,
      processing: 0,
      failed: 0,
      exhausted: 0,
      skipped: 0,
    }
  }
  const [subscribers, enrollments] = await Promise.all([
    loadDueVaultSubscribers(now, take),
    loadDueVaultEnrollments(now, take),
  ])
  const results = {
    processed: 0,
    charged: 0,
    refunded: 0,
    processing: 0,
    failed: 0,
    exhausted: 0,
    skipped: 0,
  }
  for (const subscriber of subscribers) {
    results.processed += 1
    try {
      const result = await processVaultSubscriber(subscriber, now)
      results[result] += 1
    } catch (error) {
      results.failed += 1
      console.error("Unexpected Ryft Vault subscriber rebilling error:", error)
    }
  }
  for (const enrollment of enrollments) {
    results.processed += 1
    try {
      const result = await processVaultEnrollment(enrollment, now)
      results[result] += 1
    } catch (error) {
      results.failed += 1
      console.error("Unexpected Ryft Vault enrollment rebilling error:", error)
    }
  }
  return results
}
