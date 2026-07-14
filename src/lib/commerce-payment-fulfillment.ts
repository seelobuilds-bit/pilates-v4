import { Prisma, type PaymentProvider } from "@prisma/client"
import { db } from "@/lib/db"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  canReactivateVaultEnrollment,
  parseCommercePaymentCheckoutContext,
  type CommercePaymentCheckoutContext,
} from "@/lib/commerce-payment-context"
import {
  reserveVariantStock,
  restoreVariantStock,
  type StockReservation,
} from "@/lib/store/inventory-reservations"

export * from "@/lib/commerce-payment-context"

const COMMITTED_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
] as const

export class StoreOrderUnavailableError extends Error {
  constructor(message = "Store order is no longer available for fulfilment") {
    super(message)
    this.name = "StoreOrderUnavailableError"
  }
}

export type VaultCourseUnavailableReason =
  | "COURSE_UNAVAILABLE"
  | "ENROLLMENT_ALREADY_FULFILLED"
  | "REUSABLE_PAYMENT_ORIGIN_MISSING"
  | "STORED_CREDENTIAL_AUTHORITY_MISSING"

/**
 * A deterministic post-capture Vault conflict. These failures must not leave
 * money captured without access, so the Ryft coordinator converts them into
 * the checkout's idempotent full-refund policy.
 */
export class VaultCourseUnavailableError extends Error {
  readonly reason: VaultCourseUnavailableReason

  constructor(reason: VaultCourseUnavailableReason, message: string) {
    super(message)
    this.name = "VaultCourseUnavailableError"
    this.reason = reason
  }
}

export function vaultCoursePurchaseLockKey(input: {
  studioId: string
  courseId: string
  clientId: string
}) {
  return `vault-course-purchase:${input.studioId}:${input.courseId}:${input.clientId}`
}

type StoreOrderStockItem = {
  variantId: string | null
  variantName: string | null
  quantity: number
  variant: { productId: string; stockQuantity: number | null } | null
}

function stockReservationsForOrder(items: StoreOrderStockItem[]): StockReservation[] {
  const byVariant = new Map<string, StockReservation>()
  for (const item of items) {
    if (!item.variantId || !item.variant || item.variant.stockQuantity === null) continue
    const existing = byVariant.get(item.variantId)
    const quantity = (existing?.quantity || 0) + item.quantity
    byVariant.set(item.variantId, {
      variantId: item.variantId,
      productId: item.variant.productId,
      variantName: item.variantName || "selected option",
      quantity,
      // Restoration does not use the original available count; retaining the
      // field keeps this value compatible with the inventory reservation type.
      availableQuantity: item.variant.stockQuantity,
    })
  }
  return [...byVariant.values()]
}

/**
 * Atomically fails an unfulfilled store payment and returns its reserved stock.
 * Locking the Payment row serializes this with capture fulfilment. A capture
 * that arrives after cancellation is rejected by fulfilStorePayment and is
 * automatically refunded by the Ryft captured-fulfilment coordinator.
 */
export async function failStorePaymentAndReleaseInventory(
  paymentId: string,
  failureMessage: string,
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`)
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        merchOrder: {
          include: {
            items: {
              select: {
                variantId: true,
                variantName: true,
                quantity: true,
                variant: { select: { productId: true, stockQuantity: true } },
              },
            },
          },
        },
      },
    })
    if (!payment) throw new Error("Payment not found")
    const context = parseCommercePaymentCheckoutContext(payment.checkoutContext)
    if (context.kind !== "store_order") {
      throw new Error("Payment is not a store checkout")
    }
    const order = payment.merchOrder
    if (
      !order ||
      order.id !== context.orderId ||
      order.paymentId !== payment.id ||
      order.clientId !== payment.clientId
    ) {
      throw new Error("Store order does not match its payment")
    }
    if (
      payment.status === "SUCCEEDED" ||
      payment.status === "REFUNDED" ||
      payment.status === "PARTIALLY_REFUNDED" ||
      order.paymentStatus === "paid" ||
      order.paymentStatus === "refunded"
    ) {
      return { released: false as const, reason: "PAYMENT_ALREADY_COMMITTED" as const }
    }
    if (order.paymentStatus === "failed" || order.status === "CANCELLED") {
      return { released: false as const, reason: "ALREADY_RELEASED" as const }
    }

    const reservations = stockReservationsForOrder(order.items)
    if (context.inventoryReservationMode === "CHECKOUT" && reservations.length > 0) {
      await restoreVariantStock(tx, reservations)
    }
    await tx.merchOrder.update({
      where: { id: order.id },
      data: {
        paymentStatus: "failed",
        status: "CANCELLED",
        notes: `${failureMessage} Inventory restored.`,
      },
    })
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: "FAILED", failureMessage },
    })
    return {
      released: true as const,
      reason: "INVENTORY_RELEASED" as const,
      reservationCount:
        context.inventoryReservationMode === "CHECKOUT" ? reservations.length : 0,
    }
  })
}

function assertPaymentCanFulfil(input: {
  payment: {
    status: string
    studioId: string
    clientId: string
    provider: PaymentProvider
    providerPaymentSessionId: string | null
    stripePaymentIntentId: string | null
  }
  context: CommercePaymentCheckoutContext
}) {
  if (input.payment.status !== "SUCCEEDED") {
    throw new Error("Payment has not been captured")
  }
  if (
    input.context.studioId !== input.payment.studioId ||
    input.context.clientId !== input.payment.clientId
  ) {
    throw new Error("Payment checkout context does not match its owner")
  }
  const providerPaymentId =
    input.payment.provider === "RYFT"
      ? input.payment.providerPaymentSessionId
      : input.payment.stripePaymentIntentId
  if (!providerPaymentId) {
    throw new Error("Captured payment has no provider payment identifier")
  }
  return providerPaymentId
}

/**
 * Converts a captured provider payment into a fulfilment state exactly once.
 * The Payment row lock serialises browser confirmation and webhook recovery.
 */
export async function fulfilStorePayment(paymentId: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`)
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        merchOrder: {
          include: {
            items: {
              select: {
                variantId: true,
                variantName: true,
                quantity: true,
                variant: { select: { productId: true, stockQuantity: true } },
              },
            },
          },
        },
        refunds: {
          where: { status: { in: [...COMMITTED_REFUND_STATUSES] } },
          select: { id: true },
          take: 1,
        },
      },
    })
    if (!payment) throw new Error("Payment not found")
    const context = parseCommercePaymentCheckoutContext(payment.checkoutContext)
    if (context.kind !== "store_order") throw new Error("Payment is not a store checkout")
    const providerPaymentId = assertPaymentCanFulfil({ payment, context })
    const order = payment.merchOrder
    if (
      !order ||
      order.id !== context.orderId ||
      order.paymentId !== payment.id ||
      order.clientId !== payment.clientId
    ) {
      throw new Error("Store order does not match its payment")
    }
    if (payment.refunds.length > 0 || order.paymentStatus === "refunded") {
      throw new Error("A refunded payment cannot fulfil a store order")
    }
    if (order.paymentStatus === "failed" || order.status === "CANCELLED") {
      throw new StoreOrderUnavailableError()
    }
    if (order.paymentStatus !== "paid") {
      if (context.inventoryReservationMode === "CAPTURE") {
        const reservations = stockReservationsForOrder(order.items)
        try {
          if (reservations.length > 0) await reserveVariantStock(tx, reservations)
        } catch (error) {
          throw new StoreOrderUnavailableError(
            error instanceof Error ? error.message : "Store inventory is no longer available",
          )
        }
      }
      await tx.merchOrder.update({
        where: { id: order.id },
        data: {
          paymentStatus: "paid",
          paymentMethod: payment.provider,
          paidAt: new Date(),
          status: "PROCESSING",
          notes: `Payment captured by ${payment.provider}; inventory reserved for fulfilment`,
        },
      })
    }
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.paymentStatus === "paid" ? order.status : "PROCESSING",
      paymentStatus: "paid",
      paymentId: payment.id,
      provider: payment.provider,
      providerPaymentId,
    }
  })
}

export async function fulfilVaultCoursePayment(paymentId: string) {
  return db.$transaction(async (tx) => {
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
    if (!payment) throw new Error("Payment not found")
    const context = parseCommercePaymentCheckoutContext(payment.checkoutContext)
    if (context.kind !== "vault_course") throw new Error("Payment is not a Vault checkout")
    const providerPaymentId = assertPaymentCanFulfil({ payment, context })
    if (payment.refunds.length > 0) {
      throw new Error("A refunded payment cannot fulfil a Vault enrollment")
    }

    // Payment rows differ when an old/duplicated checkout reaches capture.
    // This shared purchase lock serialises all enrolment decisions for the
    // same client and course, both here and in checkout initiation.
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${vaultCoursePurchaseLockKey({
        studioId: payment.studioId,
        courseId: context.courseId,
        clientId: payment.clientId,
      })}))::text AS "lock"`
    )

    const course = await tx.vaultCourse.findFirst({
      where: { id: context.courseId, studioId: payment.studioId },
      select: {
        id: true,
        title: true,
        affiliateCommission: true,
      },
    })
    if (!course) {
      throw new VaultCourseUnavailableError(
        "COURSE_UNAVAILABLE",
        "Vault course no longer belongs to this studio"
      )
    }

    let existing = await tx.vaultEnrollment.findUnique({
      where: {
        courseId_clientId: {
          courseId: course.id,
          clientId: payment.clientId,
        },
      },
    })
    if (existing) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "VaultEnrollment" WHERE id = ${existing.id} FOR UPDATE`
      )
      existing = await tx.vaultEnrollment.findUniqueOrThrow({ where: { id: existing.id } })
      if (existing.transactionId !== providerPaymentId) {
        if (!canReactivateVaultEnrollment(existing)) {
          throw new VaultCourseUnavailableError(
            "ENROLLMENT_ALREADY_FULFILLED",
            "Client is already enrolled through a different payment"
          )
        }
      } else {
        return {
          id: existing.id,
          courseId: course.id,
          courseTitle: course.title,
          paymentId: payment.id,
          provider: payment.provider,
          providerPaymentId,
        }
      }
    }

    let affiliateLink: {
      id: string
      customCommission: number | null
    } | null = null
    if (context.affiliateLinkId) {
      affiliateLink = await tx.vaultAffiliateLink.findFirst({
        where: {
          id: context.affiliateLinkId,
          courseId: course.id,
          isActive: true,
        },
        select: { id: true, customCommission: true },
      })
    }

    const paidAt = new Date()
    const expiresAt =
      context.accessType === "TIME_LIMITED" && context.accessDays
        ? new Date(paidAt.getTime() + context.accessDays * 24 * 60 * 60 * 1000)
        : null
    const nextBillingDate =
      context.pricingType === "SUBSCRIPTION" && context.nextBillingDate
        ? new Date(context.nextBillingDate)
        : null
    const paidAmount = toMajorCurrencyAmount(payment.amount, payment.currency)

    if (context.pricingType === "SUBSCRIPTION" && payment.provider === "RYFT") {
      if (
        !payment.providerAccountScopeId ||
        !payment.providerCustomerId ||
        !payment.providerPaymentMethodId ||
        !payment.providerPaymentSessionId ||
        !nextBillingDate
      ) {
        throw new VaultCourseUnavailableError(
          "REUSABLE_PAYMENT_ORIGIN_MISSING",
          "Captured Ryft subscription is missing its reusable payment origin"
        )
      }
      const [method, consent] = await Promise.all([
        tx.paymentMethodReference.findFirst({
          where: {
            provider: "RYFT",
            accountScopeId: payment.providerAccountScopeId,
            providerCustomerId: payment.providerCustomerId,
            providerPaymentMethodId: payment.providerPaymentMethodId,
            clientId: payment.clientId,
            studioId: payment.studioId,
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
            clientId: payment.clientId,
            studioId: payment.studioId,
            usage: "RECURRING",
            status: "ACTIVE",
          },
          select: { id: true },
        }),
      ])
      if (!method || !consent) {
        throw new VaultCourseUnavailableError(
          "STORED_CREDENTIAL_AUTHORITY_MISSING",
          "Ryft subscription consent or reusable payment method is missing"
        )
      }
    }

    const enrollmentData = {
        courseId: course.id,
        clientId: payment.clientId,
        status: "ACTIVE",
        enrolledAt: paidAt,
        expiresAt,
        affiliateLinkId: affiliateLink?.id || null,
        paidAmount,
        paidAt,
        paymentMethod: payment.provider,
        transactionId: providerPaymentId,
        subscriptionId: context.pricingType === "SUBSCRIPTION" ? providerPaymentId : null,
        subscriptionStatus: context.pricingType === "SUBSCRIPTION" ? "active" : null,
        nextBillingDate,
        paymentProvider: payment.provider,
        providerAccountScopeId: payment.providerAccountScopeId,
        providerCustomerId: payment.providerCustomerId,
        providerPaymentMethodId: payment.providerPaymentMethodId,
        initialProviderPaymentId:
          payment.provider === "RYFT" ? payment.providerPaymentSessionId : null,
        lastBillingAttemptAt: null,
        billingInProgress: false,
        billingAttemptCount: 0,
        nextBillingRetryAt: null,
        billingFailureMessage: null,
      } satisfies Prisma.VaultEnrollmentUncheckedCreateInput
    const enrollment = existing
      ? await tx.vaultEnrollment.update({
          where: { id: existing.id },
          data: enrollmentData,
        })
      : await tx.vaultEnrollment.create({ data: enrollmentData })

    if (affiliateLink) {
      const commissionRate = affiliateLink.customCommission ?? course.affiliateCommission
      const commissionAmount = (paidAmount * commissionRate) / 100
      await tx.vaultAffiliateSale.create({
        data: {
          affiliateLinkId: affiliateLink.id,
          saleAmount: paidAmount,
          commissionRate,
          commissionAmount,
          enrollmentId: enrollment.id,
          paymentReference: providerPaymentId,
        },
      })
      await tx.vaultAffiliateLink.update({
        where: { id: affiliateLink.id },
        data: {
          conversions: { increment: 1 },
          totalEarnings: { increment: commissionAmount },
        },
      })
    }

    if (!existing) {
      await tx.vaultCourse.update({
        where: { id: course.id },
        data: { enrollmentCount: { increment: 1 } },
      })
    }

    return {
      id: enrollment.id,
      courseId: course.id,
      courseTitle: course.title,
      paymentId: payment.id,
      provider: payment.provider,
      providerPaymentId,
    }
  })
}
