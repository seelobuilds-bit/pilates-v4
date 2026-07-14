import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import {
  upsertClientPackAutoRenewPlanInTransaction,
  upsertClientRecurringBookingPlanInTransaction,
} from "@/lib/client-booking-plans"
import { buildNextVaultBillingDate } from "@/lib/commerce-payment-fulfillment"
import {
  fulfilStorePayment,
  fulfilVaultCoursePayment,
  StoreOrderUnavailableError,
  VaultCourseUnavailableError,
} from "@/lib/commerce-payment-fulfillment"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { db } from "@/lib/db"
import { grantClientCredits } from "@/lib/location-scoped-credits"
import { readRyftCheckoutContext } from "@/lib/ryft-payment-safety"
import { rollbackCapturedRyftCheckout } from "@/lib/ryft-checkout-rollback"
import { fulfilRyftBookingPayment } from "@/lib/ryft-booking-fulfillment"
import {
  confirmRyftCheckoutPayment,
  RyftPaymentOperationError,
} from "@/lib/ryft-payment-service"

const COMMITTED_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
] as const

export class RyftFulfillmentRollbackRequired extends Error {
  readonly reason: string

  constructor(reason: string) {
    super(`Captured Ryft checkout requires rollback: ${reason}`)
    this.name = "RyftFulfillmentRollbackRequired"
    this.reason = reason
  }
}

export type RecoverableRyftCheckoutKind =
  | "booking"
  | "credits_only"
  | "vault_subscription"
  | "store_order"
  | "vault_course"

export function recoverableRyftCheckoutKind(value: unknown): RecoverableRyftCheckoutKind | null {
  let kind: string
  try {
    kind = readRyftCheckoutContext(value).kind
  } catch {
    return null
  }
  return [
    "booking",
    "credits_only",
    "vault_subscription",
    "store_order",
    "vault_course",
  ].includes(kind)
    ? (kind as RecoverableRyftCheckoutKind)
    : null
}

/** Confirm provider capture, then converge browser and webhook fulfilment. */
export async function confirmAndFulfilCapturedRyftCheckout(input: {
  paymentId: string
  paymentSessionId: string
}) {
  const payment = await db.payment.findUnique({ where: { id: input.paymentId } })
  if (!payment || payment.provider !== "RYFT") {
    throw new Error("Ryft checkout payment not found")
  }
  const kind = recoverableRyftCheckoutKind(payment.checkoutContext)
  if (!kind) throw new Error("Ryft checkout context is not recoverable")
  try {
    await confirmRyftCheckoutPayment({
      studioId: payment.studioId,
      clientId: payment.clientId,
      paymentId: payment.id,
      paymentSessionId: input.paymentSessionId,
      expectedContextKind: kind,
    })
  } catch (error) {
    if (
      error instanceof RyftPaymentOperationError &&
      error.code === "RYFT_STORED_CREDENTIAL_MISSING"
    ) {
      const refund = await rollbackCapturedRyftCheckout({
        paymentId: payment.id,
        reason: "STORED_CREDENTIAL_MISSING",
      })
      return { kind, outcome: "ROLLED_BACK" as const, refund }
    }
    throw error
  }

  try {
    switch (kind) {
      case "booking":
        {
          const result = await fulfilRyftBookingPayment(payment.id)
          if (result.kind === "ROLLBACK") {
            return { kind, outcome: "ROLLED_BACK" as const, refund: result.refund, result }
          }
          if (result.kind === "CONSUMED") {
            return { kind, outcome: "ALREADY_CONSUMED" as const, result }
          }
          if (result.kind !== "FULFILLED") {
            throw new Error(`Ryft booking fulfilment conflict (${result.kind})`)
          }
          return { kind, outcome: "FULFILLED" as const, result }
        }
      case "credits_only":
        return {
          kind,
          outcome: "FULFILLED" as const,
          result: await fulfilRyftCreditsPayment(payment.id),
        }
      case "vault_subscription": {
        const result = await fulfilRyftVaultSubscriptionPayment(payment.id)
        return result.kind === "ROLLED_BACK"
          ? { kind, outcome: "ROLLED_BACK" as const, refund: result.refund, result }
          : { kind, outcome: "FULFILLED" as const, result }
      }
      case "store_order":
        return {
          kind,
          outcome: "FULFILLED" as const,
          result: await fulfilStorePayment(payment.id),
        }
      case "vault_course":
        return {
          kind,
          outcome: "FULFILLED" as const,
          result: await fulfilVaultCoursePayment(payment.id),
        }
    }
  } catch (error) {
    if (error instanceof StoreOrderUnavailableError) {
      const refund = await rollbackCapturedRyftCheckout({
        paymentId: payment.id,
        reason: "STORE_ORDER_UNAVAILABLE",
      })
      return { kind, outcome: "ROLLED_BACK" as const, refund }
    }
    if (error instanceof VaultCourseUnavailableError) {
      const refund = await rollbackCapturedRyftCheckout({
        paymentId: payment.id,
        reason: `VAULT_COURSE_${error.reason}`,
      })
      return { kind, outcome: "ROLLED_BACK" as const, refund }
    }
    if (error instanceof RyftFulfillmentRollbackRequired) {
      const refund = await rollbackCapturedRyftCheckout({
        paymentId: payment.id,
        reason: error.reason,
      })
      return { kind, outcome: "ROLLED_BACK" as const, refund }
    }
    throw error
  }
}

function requiredString(context: Record<string, unknown>, key: string) {
  const value = context[key]
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Ryft checkout context is missing ${key}`)
  }
  return value.trim()
}

function optionalString(context: Record<string, unknown>, key: string) {
  const value = context[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function requiredPositiveInteger(context: Record<string, unknown>, key: string) {
  const value = Number(context[key])
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Ryft checkout context has invalid ${key}`)
  }
  return value
}

function optionalPositiveInteger(context: Record<string, unknown>, key: string) {
  const value = Number(context[key])
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

function requiredDate(context: Record<string, unknown>, key: string) {
  const value = requiredString(context, key)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error(`Ryft checkout context has invalid ${key}`)
  return date
}

function optionalDate(context: Record<string, unknown>, key: string) {
  const value = optionalString(context, key)
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error(`Ryft checkout context has invalid ${key}`)
  return date
}

function contextBoolean(context: Record<string, unknown>, key: string) {
  return context[key] === true || context[key] === "true"
}

function assertCapturedRyftPayment(input: {
  payment: {
    status: string
    provider: string
    studioId: string
    clientId: string
    providerPaymentSessionId: string | null
  }
  context: Record<string, unknown>
  expectedKind: string
}) {
  if (
    input.payment.provider !== "RYFT" ||
    input.payment.status !== "SUCCEEDED" ||
    !input.payment.providerPaymentSessionId
  ) {
    throw new Error("Ryft checkout payment has not been captured")
  }
  if (
    requiredString(input.context, "kind") !== input.expectedKind ||
    requiredString(input.context, "studioId") !== input.payment.studioId ||
    requiredString(input.context, "clientId") !== input.payment.clientId
  ) {
    throw new Error("Ryft checkout context does not match its payment owner")
  }
}

export async function fulfilRyftCreditsPayment(paymentId: string) {
  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`)
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        studio: {
          select: {
            id: true,
            subdomain: true,
            locationScopedCreditsEnabled: true,
          },
        },
        refunds: {
          where: { status: { in: [...COMMITTED_REFUND_STATUSES] } },
          select: { id: true },
          take: 1,
        },
      },
    })
    if (!payment) throw new Error("Ryft credit payment not found")
    const context = readRyftCheckoutContext(payment.checkoutContext)
    assertCapturedRyftPayment({ payment, context, expectedKind: "credits_only" })
    if (payment.refunds.length > 0) {
      throw new Error("A refunded payment cannot grant credits")
    }

    const clientId = requiredString(context, "clientId")
    const locationId = requiredString(context, "locationId")
    const locationName = requiredString(context, "locationName")
    const classTypeName = requiredString(context, "classTypeName")
    const offerLabel = requiredString(context, "offerLabel")
    const creditsPurchased = requiredPositiveInteger(context, "creditsPurchased")
    const bookingType = requiredString(context, "bookingType")
    if (!["pack", "intro", "recurring", "single"].includes(bookingType)) {
      throw new Error("Ryft credit checkout has an invalid booking type")
    }
    const requiresFutureBilling =
      bookingType === "recurring" ||
      (bookingType === "pack" && contextBoolean(context, "autoRenew"))
    const paidAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
    const existingLedger = await tx.clientCreditLedger.findFirst({
      where: { paymentId: payment.id, delta: { gt: 0 } },
      include: {
        clientCreditGrant: {
          include: { clientBookingPlan: true },
        },
      },
      orderBy: { createdAt: "asc" },
    })

    let grantId: string | null
    let balanceAfter: number
    if (existingLedger) {
      if (
        existingLedger.delta !== creditsPurchased ||
        !existingLedger.clientCreditGrant ||
        existingLedger.clientCreditGrant.paymentId !== payment.id ||
        existingLedger.clientCreditGrant.totalCredits !== creditsPurchased
      ) {
        throw new Error("Ryft credit payment has conflicting fulfilment records")
      }
      grantId = existingLedger.clientCreditGrant.id
      balanceAfter = existingLedger.balanceAfter
    } else {
      const intervalStart =
        optionalDate(context, "currentIntervalStart") || new Date()
      const intervalEnd = optionalDate(context, "currentIntervalEnd")
      const expiresAfterDays = optionalPositiveInteger(context, "packExpiresAfterDays")
      const expiresAt =
        bookingType === "recurring"
          ? intervalEnd
          : expiresAfterDays
            ? new Date(Date.now() + expiresAfterDays * 86_400_000)
            : null
      const grant = await grantClientCredits(tx, {
        studio: payment.studio,
        studioId: payment.studioId,
        clientId,
        locationId,
        amount: creditsPurchased,
        ledger: {
          reason: bookingType === "recurring" ? "membership_initial_grant" : "credit_purchase",
          source: "ryft",
          paymentId: payment.id,
          metadata: { purchaseKind: "credits_only", bookingType, offerLabel },
        },
        grant: {
          kind:
            bookingType === "recurring"
              ? ClientCreditGrantKind.MEMBERSHIP
              : ClientCreditGrantKind.PACK,
          title: offerLabel,
          startsAt: intervalStart,
          expiresAt,
          amountPaid: paidAmount,
          currency: payment.currency,
          metadata: {
            purchaseKind: "credits_only",
            bookingType,
            offerId: context.offerId || null,
            locationName,
            classTypeName,
          },
        },
      })
      grantId = grant.grantId
      balanceAfter = grant.balanceAfter
    }

    const existingPlan = existingLedger?.clientCreditGrant?.clientBookingPlan || null
    if (existingPlan) {
      const expectedPlanKind = bookingType === "recurring" ? "MEMBERSHIP" : "PACK"
      if (
        !requiresFutureBilling ||
        existingPlan.kind !== expectedPlanKind ||
        existingPlan.studioId !== payment.studioId ||
        existingPlan.clientId !== payment.clientId ||
        existingPlan.paymentProvider !== "RYFT" ||
        existingPlan.providerAccountScopeId !== payment.providerAccountScopeId ||
        existingPlan.providerCustomerId !== payment.providerCustomerId ||
        existingPlan.providerPaymentMethodId !== payment.providerPaymentMethodId ||
        existingPlan.initialProviderPaymentId !== payment.providerPaymentSessionId
      ) {
        throw new Error("Ryft credit payment has a conflicting recurring plan")
      }
    }

    if (requiresFutureBilling && !existingPlan) {
      if (
        !payment.providerAccountScopeId ||
        !payment.providerCustomerId ||
        !payment.providerPaymentMethodId ||
        !payment.providerPaymentSessionId
      ) {
        if (existingLedger) {
          throw new Error("Fulfilled Ryft credit payment is missing its recurring origin")
        }
        throw new RyftFulfillmentRollbackRequired("STORED_CREDENTIAL_MISSING")
      }
      const [method, consent] = await Promise.all([
        tx.paymentMethodReference.findFirst({
          where: {
            provider: "RYFT",
            accountScopeId: payment.providerAccountScopeId,
            providerCustomerId: payment.providerCustomerId,
            providerPaymentMethodId: payment.providerPaymentMethodId,
            studioId: payment.studioId,
            clientId: payment.clientId,
            status: "ACTIVE",
            reusable: true,
          },
          select: { id: true },
        }),
        tx.storedPaymentConsent.findFirst({
          where: {
            provider: "RYFT",
            accountScopeId: payment.providerAccountScopeId,
            providerPaymentMethodId: payment.providerPaymentMethodId,
            initialProviderPaymentId: payment.providerPaymentSessionId,
            studioId: payment.studioId,
            clientId: payment.clientId,
            usage: bookingType === "recurring" ? "RECURRING" : "UNSCHEDULED",
            status: "ACTIVE",
          },
          select: { id: true },
        }),
      ])
      if (!method || !consent) {
        if (existingLedger) {
          throw new Error("Fulfilled Ryft credit payment lost its stored-payment authority")
        }
        throw new RyftFulfillmentRollbackRequired("STORED_CREDENTIAL_MISSING")
      }
    }

    let planId: string | null = existingPlan?.id || null
    if (requiresFutureBilling && !planId) {
      if (bookingType === "pack") {
        const plan = await upsertClientPackAutoRenewPlanInTransaction(tx, {
          studioId: payment.studioId,
          clientId,
          classTypeName,
          teacherName: "Any teacher",
          locationName,
          creditsPerRenewal: creditsPurchased,
          pricePerCycle: paidAmount,
          currency: payment.currency,
          paymentProvider: "RYFT",
          providerAccountScopeId: payment.providerAccountScopeId,
          providerCustomerId: payment.providerCustomerId,
          providerPaymentMethodId: payment.providerPaymentMethodId,
          initialProviderPaymentId: payment.providerPaymentSessionId,
          locationId,
          expiresAfterDays: optionalPositiveInteger(context, "packExpiresAfterDays"),
        })
        planId = plan.id
      } else {
        const intervalStart = requiredDate(context, "currentIntervalStart")
        const intervalEnd = requiredDate(context, "currentIntervalEnd")
        const recurringInterval = requiredString(context, "recurringInterval")
        const plan = await upsertClientRecurringBookingPlanInTransaction(tx, {
          studioId: payment.studioId,
          clientId,
          classTypeName,
          teacherName: "Any teacher",
          locationName,
          pricePerCycle: paidAmount,
          currency: payment.currency,
          paymentProvider: "RYFT",
          providerAccountScopeId: payment.providerAccountScopeId,
          providerCustomerId: payment.providerCustomerId,
          providerPaymentMethodId: payment.providerPaymentMethodId,
          initialProviderPaymentId: payment.providerPaymentSessionId,
          nextChargeAt: optionalDate(context, "nextChargeAt") || intervalEnd,
          locationId,
          title: offerLabel,
          description: `${creditsPurchased} class credit${creditsPurchased === 1 ? "" : "s"} per billing period.`,
          billingInterval: recurringInterval === "month" ? "month" : "week",
          billingIntervalCount:
            optionalPositiveInteger(context, "recurringIntervalCount") || 1,
          creditsPerInterval: creditsPurchased,
          currentIntervalStart: intervalStart,
          currentIntervalEnd: intervalEnd,
        })
        planId = plan.id
      }
    }

    if (grantId && planId) {
      await tx.clientCreditGrant.update({
        where: { id: grantId },
        data: { clientBookingPlanId: planId },
      })
      await tx.clientCreditLedger.updateMany({
        where: { paymentId: payment.id },
        data: { clientBookingPlanId: planId },
      })
    }

    return {
      paymentId: payment.id,
      studioId: payment.studioId,
      clientId,
      creditsPurchased,
      locationName,
      offerLabel,
      balanceAfter,
      grantId,
      planId,
      replayed: Boolean(existingLedger),
    }
  })

  await resyncMembershipExpiringAutomationJobsForClient(result.studioId, result.clientId)
  return result
}

export async function fulfilRyftVaultSubscriptionPayment(paymentId: string) {
  const decision = await db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`)
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        refunds: {
          where: { status: { in: [...COMMITTED_REFUND_STATUSES] } },
          select: { id: true },
          take: 1,
        },
      },
    })
    if (!payment) throw new Error("Ryft Vault subscription payment not found")
    const context = readRyftCheckoutContext(payment.checkoutContext)
    assertCapturedRyftPayment({ payment, context, expectedKind: "vault_subscription" })
    if (payment.refunds.length > 0) {
      throw new Error("A refunded payment cannot create a Vault subscription")
    }
    if (
      !payment.providerAccountScopeId ||
      !payment.providerCustomerId ||
      !payment.providerPaymentMethodId ||
      !payment.providerPaymentSessionId
    ) {
      throw new Error("Ryft Vault subscription is missing its reusable payment origin")
    }
    const planId = requiredString(context, "planId")
    const interval = requiredString(context, "interval")
    if (interval !== "monthly" && interval !== "yearly") {
      throw new Error("Ryft Vault subscription has an invalid interval")
    }
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Client" WHERE id = ${payment.clientId} FOR UPDATE`
    )

    const exact = await tx.vaultSubscriber.findFirst({
      where: {
        paymentProvider: "RYFT",
        providerAccountScopeId: payment.providerAccountScopeId,
        initialProviderPaymentId: payment.providerPaymentSessionId,
      },
      include: { plan: { select: { id: true, name: true, audience: true } } },
    })
    if (exact) {
      if (exact.clientId !== payment.clientId || exact.planId !== planId) {
        throw new Error("Ryft payment is linked to a conflicting Vault subscription")
      }
      return {
        kind: "FULFILLED" as const,
        subscription: exact,
        replayed: true,
        studioId: payment.studioId,
        clientId: payment.clientId,
      }
    }

    const conflicting = await tx.vaultSubscriber.findFirst({
      where: {
        clientId: payment.clientId,
        planId,
        OR: [
          { status: { in: ["active", "past_due", "paused"] } },
          { status: "cancelled", currentPeriodEnd: { gt: new Date() } },
        ],
      },
      select: { id: true },
    })
    if (conflicting) {
      return { kind: "ROLLBACK" as const, reason: "DUPLICATE_VAULT_SUBSCRIPTION" }
    }

    const [plan, method, consent] = await Promise.all([
      tx.vaultSubscriptionPlan.findFirst({
        where: { id: planId, studioId: payment.studioId, isActive: true },
        include: { communityChat: true },
      }),
      tx.paymentMethodReference.findFirst({
        where: {
          provider: "RYFT",
          accountScopeId: payment.providerAccountScopeId,
          providerCustomerId: payment.providerCustomerId,
          providerPaymentMethodId: payment.providerPaymentMethodId,
          studioId: payment.studioId,
          clientId: payment.clientId,
          status: "ACTIVE",
          reusable: true,
        },
        select: { id: true },
      }),
      tx.storedPaymentConsent.findFirst({
        where: {
          provider: "RYFT",
          accountScopeId: payment.providerAccountScopeId,
          providerPaymentMethodId: payment.providerPaymentMethodId,
          initialProviderPaymentId: payment.providerPaymentSessionId,
          studioId: payment.studioId,
          clientId: payment.clientId,
          usage: "RECURRING",
          status: "ACTIVE",
        },
        select: { id: true },
      }),
    ])
    if (!plan) return { kind: "ROLLBACK" as const, reason: "VAULT_PLAN_UNAVAILABLE" }
    if (!method || !consent) {
      return { kind: "ROLLBACK" as const, reason: "STORED_CREDENTIAL_MISSING" }
    }

    const periodStart = new Date()
    const periodEnd = buildNextVaultBillingDate(interval, periodStart)
    const subscription = await tx.vaultSubscriber.create({
      data: {
        clientId: payment.clientId,
        planId: plan.id,
        interval,
        status: "active",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        paidAmount: toMajorCurrencyAmount(payment.amount, payment.currency),
        paymentProvider: "RYFT",
        providerAccountScopeId: payment.providerAccountScopeId,
        providerCustomerId: payment.providerCustomerId,
        providerPaymentMethodId: payment.providerPaymentMethodId,
        initialProviderPaymentId: payment.providerPaymentSessionId,
      },
      include: { plan: { select: { id: true, name: true, audience: true } } },
    })
    if (plan.communityChat?.isEnabled) {
      await tx.vaultSubscriptionChatMember.create({
        data: {
          chatId: plan.communityChat.id,
          subscriberId: subscription.id,
          role: "member",
        },
      })
    }
    return {
      kind: "FULFILLED" as const,
      subscription,
      replayed: false,
      studioId: payment.studioId,
      clientId: payment.clientId,
    }
  })

  if (decision.kind === "ROLLBACK") {
    const refund = await rollbackCapturedRyftCheckout({
      paymentId,
      reason: decision.reason,
    })
    return { kind: "ROLLED_BACK" as const, reason: decision.reason, refund }
  }
  await resyncMembershipExpiringAutomationJobsForClient(
    decision.studioId,
    decision.clientId
  )
  return decision
}
