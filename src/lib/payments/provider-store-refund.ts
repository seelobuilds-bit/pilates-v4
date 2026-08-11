import type { PaymentStatus } from "@prisma/client"

/**
 * Store inventory was consumed when the order was paid. A refund changes the
 * commerce/reporting state only; it must never put shipped or handed-over
 * merchandise back into available stock automatically.
 */
export function storeOrderRefundUpdate(
  paymentStatus: PaymentStatus
): { paymentStatus: "refunded"; status: "REFUNDED" } | null {
  if (paymentStatus !== "REFUNDED") return null
  return { paymentStatus: "refunded", status: "REFUNDED" }
}

/**
 * Provider-hosted store checkout reserves stock before the remote payment is
 * complete. If that payment is fully refunded before local fulfilment wins
 * its lock, the reservation must be released exactly once. Paid/processing or
 * fulfilled orders are deliberately not restocked automatically.
 */
export function storeOrderFullRefundInventoryAction(input: {
  paymentStatus: PaymentStatus
  orderPaymentStatus: string
  orderStatus: string
}): "RESTORE_RESERVED_STOCK" | "DO_NOT_RESTORE" | null {
  if (input.paymentStatus !== "REFUNDED") return null
  if (
    input.orderPaymentStatus === "pending" &&
    input.orderStatus === "PENDING"
  ) {
    return "RESTORE_RESERVED_STOCK"
  }
  return "DO_NOT_RESTORE"
}
