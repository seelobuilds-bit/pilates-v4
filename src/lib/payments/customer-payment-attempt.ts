import { db } from "@/lib/db"
import {
  fingerprintPaymentOperation,
  type JsonValue,
} from "./payment-operations"
import {
  paymentAttemptRetryKeyPrefix,
  planCustomerPaymentAttempt,
} from "./payment-attempt-keys"
import { abandonProviderCheckoutOperation } from "./payment-operation-service"

/**
 * Picks the operation key for a customer checkout whose attempt id the
 * browser or app keeps between tries. See planCustomerPaymentAttempt.
 * replaceOpenCheckout is only for flows with no discount-code hold on the
 * checkout, because closing it would release that hold.
 */
export async function resolveCustomerPaymentAttemptKey(input: {
  studioId: string
  baseKey: string
  request: JsonValue
  replaceOpenCheckout?: boolean
}) {
  const existing = await db.paymentOperation.findMany({
    where: {
      studioId: input.studioId,
      OR: [
        { operationKey: input.baseKey },
        {
          operationKey: {
            startsWith: paymentAttemptRetryKeyPrefix(input.baseKey),
          },
        },
      ],
    },
    select: {
      id: true,
      operationKey: true,
      status: true,
      requestFingerprint: true,
    },
  })
  const plan = planCustomerPaymentAttempt({
    baseKey: input.baseKey,
    requestFingerprint: fingerprintPaymentOperation(input.request),
    existing,
  })
  if (!plan.replaceOperationId) return plan.operationKey
  if (!input.replaceOpenCheckout) {
    // Leave the open checkout alone: replaying it gives the same answer as
    // before this helper existed.
    return (
      existing.find((operation) => operation.id === plan.replaceOperationId)
        ?.operationKey ?? plan.operationKey
    )
  }

  // Same step as a customer closing the checkout page: only a checkout still
  // waiting for card details is closed, and a late provider webhook can still
  // record money that moved on it.
  const replaced = await abandonProviderCheckoutOperation({
    operationId: plan.replaceOperationId,
  })
  if (replaced.changed) return plan.operationKey
  const previous = await db.paymentOperation.findUnique({
    where: { id: plan.replaceOperationId },
    select: { operationKey: true, status: true },
  })
  if (
    !previous ||
    previous.status === "CANCELED" ||
    previous.status === "TERMINAL_FAILED"
  ) {
    return plan.operationKey
  }
  // It moved on (for example to confirmation) in the meantime: replay it so
  // checkout reports that state instead of opening a second payment.
  return previous.operationKey
}
