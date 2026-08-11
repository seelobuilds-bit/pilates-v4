import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "../db"
import { toMinorCurrencyAmount } from "../currency-minor-units"
import {
  restoreVariantStock,
  type StockReservation,
} from "../store/inventory-reservations"
import { normalizePaymentCurrency } from "./provider-types"
import {
  storeOrderFullRefundInventoryAction,
  storeOrderRefundUpdate,
} from "./provider-store-refund"
import { verifyAndPersistCustomerSavedMethod } from "./provider-booking-finalization"

export type ProviderStoreOrderPlanItem = Readonly<{
  studioProductId: string
  variantId: string | null
  quantity: number
  unitPriceMinor: number
  totalPriceMinor: number
}>

export type ProviderStoreOrderPlan = Readonly<{
  version: 1
  kind: "provider_store_order"
  orderId: string
  orderNumber: string
  storeId: string
  studioId: string
  clientId: string
  locationId: string | null
  currency: string
  subtotalMinor: number
  shippingMinor: number
  taxMinor: number
  discountMinor: number
  totalMinor: number
  fulfillmentMethod: "SHIPPING" | "IN_STUDIO"
  items: readonly ProviderStoreOrderPlanItem[]
}>

export class ProviderStoreOrderError extends Error {
  constructor(
    readonly code:
      | "STORE_PLAN_INVALID"
      | "STORE_CHECKOUT_NOT_FOUND"
      | "STORE_CHECKOUT_IDENTITY_MISMATCH"
      | "STORE_CHECKOUT_NOT_TERMINAL"
      | "STORE_CHECKOUT_MANUAL_REVIEW",
    message: string
  ) {
    super(message)
    this.name = "ProviderStoreOrderError"
  }
}

function requiredString(value: unknown, field: string) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 255 ||
    /[\r\n\0]/.test(value)
  ) {
    throw new ProviderStoreOrderError("STORE_PLAN_INVALID", `${field} is invalid`)
  }
  return value.trim()
}

function minor(value: unknown, field: string) {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new ProviderStoreOrderError("STORE_PLAN_INVALID", `${field} is invalid`)
  }
  return value as number
}

function canonicalItems(items: readonly ProviderStoreOrderPlanItem[]) {
  return [...items].sort((left, right) => {
    const leftKey = `${left.studioProductId}:${left.variantId || ""}:${left.quantity}:${left.unitPriceMinor}:${left.totalPriceMinor}`
    const rightKey = `${right.studioProductId}:${right.variantId || ""}:${right.quantity}:${right.unitPriceMinor}:${right.totalPriceMinor}`
    return leftKey.localeCompare(rightKey)
  })
}

export function buildProviderStoreOrderPlan(input: Omit<ProviderStoreOrderPlan, "version" | "kind">) {
  return parseProviderStoreOrderPlan({
    version: 1,
    kind: "provider_store_order",
    ...input,
    items: canonicalItems(input.items),
  })
}

export function parseProviderStoreOrderPlan(value: unknown): ProviderStoreOrderPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProviderStoreOrderError("STORE_PLAN_INVALID", "Store settlement plan is invalid")
  }
  const record = value as Record<string, unknown>
  const expectedKeys = new Set([
    "version",
    "kind",
    "orderId",
    "orderNumber",
    "storeId",
    "studioId",
    "clientId",
    "locationId",
    "currency",
    "subtotalMinor",
    "shippingMinor",
    "taxMinor",
    "discountMinor",
    "totalMinor",
    "fulfillmentMethod",
    "items",
  ])
  if (
    Object.keys(record).some((key) => !expectedKeys.has(key)) ||
    record.version !== 1 ||
    record.kind !== "provider_store_order" ||
    (record.locationId !== null && typeof record.locationId !== "string") ||
    (record.fulfillmentMethod !== "SHIPPING" && record.fulfillmentMethod !== "IN_STUDIO") ||
    !Array.isArray(record.items) ||
    record.items.length === 0 ||
    record.items.length > 100
  ) {
    throw new ProviderStoreOrderError("STORE_PLAN_INVALID", "Store settlement plan has unknown or invalid fields")
  }

  const currency = normalizePaymentCurrency(record.currency)
  const items = canonicalItems(record.items.map((candidate, index) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new ProviderStoreOrderError("STORE_PLAN_INVALID", `Store item ${index + 1} is invalid`)
    }
    const item = candidate as Record<string, unknown>
    const itemKeys = new Set([
      "studioProductId",
      "variantId",
      "quantity",
      "unitPriceMinor",
      "totalPriceMinor",
    ])
    if (
      Object.keys(item).some((key) => !itemKeys.has(key)) ||
      (item.variantId !== null && typeof item.variantId !== "string") ||
      !Number.isSafeInteger(item.quantity) ||
      (item.quantity as number) < 1 ||
      (item.quantity as number) > 25
    ) {
      throw new ProviderStoreOrderError("STORE_PLAN_INVALID", `Store item ${index + 1} is invalid`)
    }
    const unitPriceMinor = minor(item.unitPriceMinor, "Store item price")
    const totalPriceMinor = minor(item.totalPriceMinor, "Store item total")
    if (totalPriceMinor !== unitPriceMinor * (item.quantity as number)) {
      throw new ProviderStoreOrderError("STORE_PLAN_INVALID", "Store item total does not reconcile")
    }
    return {
      studioProductId: requiredString(item.studioProductId, "Store product"),
      variantId: item.variantId === null ? null : requiredString(item.variantId, "Store variant"),
      quantity: item.quantity as number,
      unitPriceMinor,
      totalPriceMinor,
    }
  }))

  const subtotalMinor = minor(record.subtotalMinor, "Store subtotal")
  const shippingMinor = minor(record.shippingMinor, "Store shipping")
  const taxMinor = minor(record.taxMinor, "Store tax")
  const discountMinor = minor(record.discountMinor, "Store discount")
  const totalMinor = minor(record.totalMinor, "Store total")
  if (
    items.reduce((sum, item) => sum + item.totalPriceMinor, 0) !== subtotalMinor ||
    subtotalMinor + shippingMinor + taxMinor - discountMinor !== totalMinor ||
    totalMinor <= 0
  ) {
    throw new ProviderStoreOrderError("STORE_PLAN_INVALID", "Store totals do not reconcile")
  }

  return Object.freeze({
    version: 1,
    kind: "provider_store_order",
    orderId: requiredString(record.orderId, "Store order"),
    orderNumber: requiredString(record.orderNumber, "Store order number"),
    storeId: requiredString(record.storeId, "Store"),
    studioId: requiredString(record.studioId, "Studio"),
    clientId: requiredString(record.clientId, "Client"),
    locationId: record.locationId === null ? null : requiredString(record.locationId, "Location"),
    currency,
    subtotalMinor,
    shippingMinor,
    taxMinor,
    discountMinor,
    totalMinor,
    fulfillmentMethod: record.fulfillmentMethod,
    items: Object.freeze(items),
  })
}

export function hashProviderStoreOrderPlan(plan: ProviderStoreOrderPlan) {
  return createHash("sha256").update(JSON.stringify(parseProviderStoreOrderPlan(plan))).digest("hex")
}

export function providerStoreOrderContext(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProviderStoreOrderError("STORE_PLAN_INVALID", "Store checkout context is invalid")
  }
  const record = value as Record<string, unknown>
  const plan = parseProviderStoreOrderPlan(record.providerStoreOrderPlan)
  const planHash = requiredString(record.providerStoreOrderPlanHash, "Store settlement plan hash")
  if (!/^[a-f0-9]{64}$/.test(planHash) || hashProviderStoreOrderPlan(plan) !== planHash) {
    throw new ProviderStoreOrderError("STORE_PLAN_INVALID", "Store settlement plan hash does not match")
  }
  return { plan, planHash }
}

function operationContext(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProviderStoreOrderError("STORE_PLAN_INVALID", "Store checkout metadata is invalid")
  }
  return providerStoreOrderContext((value as Record<string, unknown>).context)
}

function orderPlanFromRecord(input: {
  order: {
    id: string
    orderNumber: string
    storeId: string
    clientId: string | null
    subtotal: number
    shippingCost: number
    taxAmount: number
    discount: number
    total: number
    fulfillmentMethod: "SHIPPING" | "IN_STUDIO"
    items: Array<{
      studioProductId: string
      variantId: string | null
      quantity: number
      unitPrice: number
      totalPrice: number
    }>
  }
  studioId: string
  locationId: string | null
  currency: string
}) {
  const currency = normalizePaymentCurrency(input.currency)
  if (!input.order.clientId) {
    throw new ProviderStoreOrderError("STORE_CHECKOUT_IDENTITY_MISMATCH", "Store order has no client")
  }
  return buildProviderStoreOrderPlan({
    orderId: input.order.id,
    orderNumber: input.order.orderNumber,
    storeId: input.order.storeId,
    studioId: input.studioId,
    clientId: input.order.clientId,
    locationId: input.locationId,
    currency,
    subtotalMinor: toMinorCurrencyAmount(input.order.subtotal, currency),
    shippingMinor: toMinorCurrencyAmount(input.order.shippingCost, currency),
    taxMinor: toMinorCurrencyAmount(input.order.taxAmount, currency),
    discountMinor: toMinorCurrencyAmount(input.order.discount, currency),
    totalMinor: toMinorCurrencyAmount(input.order.total, currency),
    fulfillmentMethod: input.order.fulfillmentMethod,
    items: input.order.items.map((item) => ({
      studioProductId: item.studioProductId,
      variantId: item.variantId,
      quantity: item.quantity,
      unitPriceMinor: toMinorCurrencyAmount(item.unitPrice, currency),
      totalPriceMinor: toMinorCurrencyAmount(item.totalPrice, currency),
    })),
  })
}

async function loadStoreOperation(operationId: string) {
  return db.paymentOperation.findUnique({
    where: { id: operationId },
    include: {
      providerAccount: {
        select: { id: true, provider: true, studioId: true },
      },
      payment: {
        include: {
          merchOrder: {
            include: {
              store: { select: { studioId: true } },
              items: {
                select: {
                  studioProductId: true,
                  variantId: true,
                  quantity: true,
                  unitPrice: true,
                  totalPrice: true,
                },
              },
            },
          },
          refunds: { select: { status: true } },
        },
      },
    },
  })
}

function assertStoreIdentity(operation: NonNullable<Awaited<ReturnType<typeof loadStoreOperation>>>) {
  const payment = operation.payment
  const order = payment?.merchOrder
  if (
    !payment ||
    !order ||
    (operation.type !== "CREATE_PAYMENT" && operation.type !== "CHARGE_SAVED_METHOD")
  ) {
    throw new ProviderStoreOrderError("STORE_CHECKOUT_NOT_FOUND", "Store checkout was not found")
  }
  const { plan, planHash } = operationContext(operation.requestMetadata)
  const currentPlan = orderPlanFromRecord({
    order,
    studioId: payment.studioId,
    locationId: payment.locationId,
    currency: payment.currency,
  })
  if (
    order.store.studioId !== payment.studioId ||
    order.clientId !== payment.clientId ||
    order.paymentId !== payment.id ||
    payment.studioId !== operation.studioId ||
    payment.studioId !== operation.providerAccount.studioId ||
    payment.provider !== operation.providerAccount.provider ||
    payment.providerAccountId !== operation.providerAccount.id ||
    payment.amountMinor !== operation.amountMinor ||
    operation.amountMinor !== payment.amount ||
    operation.currency?.toLowerCase() !== payment.currency.toLowerCase() ||
    plan.orderId !== order.id ||
    plan.studioId !== payment.studioId ||
    plan.clientId !== payment.clientId ||
    plan.locationId !== payment.locationId ||
    plan.totalMinor !== payment.amount ||
    plan.currency !== payment.currency.toLowerCase() ||
    hashProviderStoreOrderPlan(currentPlan) !== planHash
  ) {
    throw new ProviderStoreOrderError(
      "STORE_CHECKOUT_IDENTITY_MISMATCH",
      "Store order does not match its pinned payment and settlement plan"
    )
  }
  return { payment, order, plan }
}

export async function finalizeGenericStoreCheckoutSuccess(operationId: string) {
  const loaded = await loadStoreOperation(operationId)
  if (!loaded) {
    throw new ProviderStoreOrderError("STORE_CHECKOUT_NOT_FOUND", "Store checkout was not found")
  }
  const { payment, order } = assertStoreIdentity(loaded)
  if (
    loaded.status !== "SUCCEEDED" ||
    payment.status !== "SUCCEEDED" ||
    !payment.providerTransactionId ||
    loaded.providerResourceId !== payment.providerTransactionId
  ) {
    throw new ProviderStoreOrderError("STORE_CHECKOUT_NOT_TERMINAL", "Store payment has not succeeded")
  }
  if (payment.refunds.some((refund) => ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"].includes(refund.status))) {
    throw new ProviderStoreOrderError("STORE_CHECKOUT_MANUAL_REVIEW", "Store payment has a refund in flight")
  }

  const settledOrder = await db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "MerchOrder" WHERE id = ${order.id} FOR UPDATE`)
    const [currentPayment, currentOrder, committedRefund] = await Promise.all([
      tx.payment.findUnique({ where: { id: payment.id } }),
      tx.merchOrder.findUnique({ where: { id: order.id } }),
      tx.paymentRefund.findFirst({
        where: {
          paymentId: payment.id,
          status: { in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"] },
        },
        select: { id: true },
      }),
    ])
    if (!currentPayment || !currentOrder || currentOrder.paymentId !== currentPayment.id) {
      throw new ProviderStoreOrderError("STORE_CHECKOUT_IDENTITY_MISMATCH", "Store payment link changed")
    }
    if (committedRefund || currentPayment.status !== "SUCCEEDED") {
      throw new ProviderStoreOrderError("STORE_CHECKOUT_MANUAL_REVIEW", "Store payment is not fulfillable")
    }
    if (currentOrder.paymentStatus === "paid") return currentOrder
    if (currentOrder.paymentStatus !== "pending" || currentOrder.status !== "PENDING") {
      throw new ProviderStoreOrderError(
        "STORE_CHECKOUT_MANUAL_REVIEW",
        "Store inventory was already released or the order changed"
      )
    }
    return tx.merchOrder.update({
      where: { id: currentOrder.id },
      data: {
        paymentStatus: "paid",
        paymentMethod: currentOrder.paymentMethod || "ONLINE",
        paidAt: new Date(),
        status: "PROCESSING",
      },
    })
  })
  await verifyAndPersistCustomerSavedMethod({
    operation: {
      id: loaded.id,
      studioId: loaded.studioId,
      credentialVersionId: loaded.credentialVersionId,
      requestMetadata: loaded.requestMetadata,
      responseMetadata: loaded.responseMetadata,
      providerAccount: loaded.providerAccount,
    },
    payment: {
      id: payment.id,
      studioId: payment.studioId,
      clientId: payment.clientId,
      locationId: payment.locationId,
      providerCustomerRefId: payment.providerCustomerRefId,
      providerTransactionId: payment.providerTransactionId,
    },
  }).catch((error) => {
    console.error(
      "[PROVIDER STORE] Payment succeeded but the customer-present saved method was not recorded",
      error
    )
  })
  return settledOrder
}

function stockReservations(order: {
  items: Array<{
    variantId: string | null
    variantName: string | null
    quantity: number
    variant: { productId: string; stockQuantity: number | null } | null
    studioProduct: { productId: string }
  }>
}): StockReservation[] {
  return order.items.flatMap((item) =>
    item.variantId && item.variant && item.variant.stockQuantity !== null
      ? [{
          variantId: item.variantId,
          productId: item.variant?.productId || item.studioProduct.productId,
          variantName: item.variantName || "selected option",
          quantity: item.quantity,
          availableQuantity: item.quantity,
        }]
      : []
  )
}

export async function finalizeStoreOrderFullRefund(
  tx: Prisma.TransactionClient,
  input: { paymentId: string; paymentStatus: "REFUNDED" }
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "MerchOrder" WHERE "paymentId" = ${input.paymentId} FOR UPDATE`
  )
  const order = await tx.merchOrder.findUnique({
    where: { paymentId: input.paymentId },
    include: {
      items: {
        include: {
          variant: { select: { productId: true, stockQuantity: true } },
          studioProduct: { select: { productId: true } },
        },
      },
    },
  })
  if (!order) return null

  const action = storeOrderFullRefundInventoryAction({
    paymentStatus: input.paymentStatus,
    orderPaymentStatus: order.paymentStatus,
    orderStatus: order.status,
  })
  if (action === "RESTORE_RESERVED_STOCK") {
    await restoreVariantStock(tx, stockReservations(order))
  }
  const update = storeOrderRefundUpdate(input.paymentStatus)
  if (!update) return order
  return tx.merchOrder.update({
    where: { id: order.id },
    data: {
      ...update,
      ...(action === "RESTORE_RESERVED_STOCK"
        ? {
            notes:
              "The provider payment was fully refunded before fulfilment; reserved inventory was restored.",
          }
        : {}),
    },
  })
}

export async function finalizeGenericStoreCheckoutFailure(operationId: string) {
  const loaded = await loadStoreOperation(operationId)
  if (!loaded) {
    throw new ProviderStoreOrderError("STORE_CHECKOUT_NOT_FOUND", "Store checkout was not found")
  }
  const { payment, order } = assertStoreIdentity(loaded)
  if (loaded.status !== "TERMINAL_FAILED" && loaded.status !== "CANCELED") {
    throw new ProviderStoreOrderError("STORE_CHECKOUT_NOT_TERMINAL", "Store payment is not terminal")
  }

  return db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "MerchOrder" WHERE id = ${order.id} FOR UPDATE`)
    const currentOrder = await tx.merchOrder.findUnique({
      where: { id: order.id },
      include: {
        items: {
          include: {
            variant: { select: { productId: true, stockQuantity: true } },
            studioProduct: { select: { productId: true } },
          },
        },
      },
    })
    const currentPayment = await tx.payment.findUnique({ where: { id: payment.id } })
    if (!currentOrder || !currentPayment || currentOrder.paymentId !== currentPayment.id) {
      throw new ProviderStoreOrderError("STORE_CHECKOUT_IDENTITY_MISMATCH", "Store payment link changed")
    }
    if (currentOrder.paymentStatus === "failed" && currentOrder.status === "CANCELLED") {
      return currentOrder
    }
    if (
      currentOrder.paymentStatus === "paid" ||
      currentPayment.status === "SUCCEEDED" ||
      currentPayment.status === "REFUNDED" ||
      currentPayment.status === "PARTIALLY_REFUNDED"
    ) {
      throw new ProviderStoreOrderError("STORE_CHECKOUT_MANUAL_REVIEW", "A paid store order cannot release stock")
    }
    if (currentOrder.paymentStatus !== "pending" || currentOrder.status !== "PENDING") {
      throw new ProviderStoreOrderError("STORE_CHECKOUT_MANUAL_REVIEW", "Store order changed before stock release")
    }
    await restoreVariantStock(tx, stockReservations(currentOrder))
    return tx.merchOrder.update({
      where: { id: currentOrder.id },
      data: {
        paymentStatus: "failed",
        status: "CANCELLED",
        notes: "Provider payment failed or was cancelled; reserved inventory was restored.",
      },
    })
  })
}

export async function settleGenericStoreCheckout(operationId: string) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: operationId },
    select: { status: true },
  })
  if (!operation) {
    throw new ProviderStoreOrderError("STORE_CHECKOUT_NOT_FOUND", "Store checkout was not found")
  }
  if (operation.status === "SUCCEEDED") {
    return finalizeGenericStoreCheckoutSuccess(operationId)
  }
  if (operation.status === "TERMINAL_FAILED" || operation.status === "CANCELED") {
    return finalizeGenericStoreCheckoutFailure(operationId)
  }
  throw new ProviderStoreOrderError("STORE_CHECKOUT_NOT_TERMINAL", "Store payment is still processing")
}

export async function cancelUnlinkedProviderStoreOrder(orderId: string, reason: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "MerchOrder" WHERE id = ${orderId} FOR UPDATE`)
    const order = await tx.merchOrder.findUnique({
      where: { id: orderId },
      include: {
        items: {
          include: {
            variant: { select: { productId: true, stockQuantity: true } },
            studioProduct: { select: { productId: true } },
          },
        },
      },
    })
    if (!order || order.paymentId || order.paymentStatus !== "pending" || order.status !== "PENDING") {
      return false
    }
    await restoreVariantStock(tx, stockReservations(order))
    await tx.merchOrder.update({
      where: { id: order.id },
      data: {
        paymentStatus: "failed",
        status: "CANCELLED",
        notes: reason.slice(0, 1000),
      },
    })
    return true
  })
}
