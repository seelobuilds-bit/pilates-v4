import { roundCurrency } from "./metrics"

export type StoreRevenueOrderLike = {
  id: string
  orderNumber?: string | null
  paymentStatus: string
  total: number | null
  studioEarnings?: number | null
  paidAt?: Date | null
  createdAt: Date
  store?: {
    storeName?: string | null
  } | null
  payment?: {
    status?: string | null
    refundedAmount?: number | null
    currency?: string | null
    stripeConnectedAccountId?: string | null
  } | null
}

export function storeRevenueDate(order: StoreRevenueOrderLike) {
  return order.paidAt || order.createdAt
}

export function resolveStoreOrderRevenue(order: StoreRevenueOrderLike) {
  if (order.paymentStatus.toLowerCase() !== "paid") return 0
  if (order.payment?.status === "REFUNDED" || order.payment?.status === "FAILED") return 0

  const gross = order.total ?? 0
  const refunded = order.payment?.refundedAmount ?? 0
  return roundCurrency(Math.max(0, gross - refunded))
}

export function storeOrderLabel(order: StoreRevenueOrderLike) {
  return order.orderNumber ? `Store order ${order.orderNumber}` : "Store order"
}

export function storeSourceName(order?: StoreRevenueOrderLike | null) {
  return order?.store?.storeName || "Store"
}
