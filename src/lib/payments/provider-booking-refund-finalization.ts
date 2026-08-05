import { db } from "@/lib/db"
import {
  PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION,
  PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING,
} from "@/lib/payment-refund-service"
import { finalizeSucceededBookingCancellationRefund } from "@/lib/refunded-booking-cancellation"

const FINALIZATION_RETRY_MS = 15 * 60 * 1000

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function jsonRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {}
}

/**
 * Finish the exact booking named by an already-succeeded provider refund.
 * This function never creates or retries a refund. If booking finalization or
 * one of its durable side effects fails, the succeeded refund operation is
 * marked for a later local-only retry.
 */
export async function finalizeProviderBookingCancellationRefund(input: {
  paymentRefundId: string
  now?: Date
}) {
  const now = input.now || new Date()
  const refund = await db.paymentRefund.findUnique({
    where: { id: input.paymentRefundId },
    select: {
      id: true,
      source: true,
      status: true,
      bookingId: true,
      provider: true,
      providerAccountId: true,
      providerRefundId: true,
      paymentOperations: {
        where: { type: "CREATE_REFUND" },
        select: {
          id: true,
          providerAccountId: true,
          status: true,
          responseMetadata: true,
        },
      },
    },
  })
  if (
    !refund ||
    refund.source !== PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION ||
    refund.status !== "SUCCEEDED" ||
    !refund.bookingId ||
    !refund.provider ||
    !refund.providerAccountId ||
    !refund.providerRefundId
  ) {
    return { kind: "NOT_APPLICABLE" as const }
  }
  if (
    refund.paymentOperations.length !== 1 ||
    refund.paymentOperations[0].providerAccountId !==
      refund.providerAccountId ||
    refund.paymentOperations[0].status !== "SUCCEEDED"
  ) {
    throw new Error(
      "Succeeded provider refund has no exact succeeded operation for booking finalization"
    )
  }
  const operation = refund.paymentOperations[0]

  try {
    const finalization = await finalizeSucceededBookingCancellationRefund(
      refund.id
    )
    const completed = await db.paymentOperation.updateMany({
      where: {
        id: operation.id,
        refundId: refund.id,
        type: "CREATE_REFUND",
        status: "SUCCEEDED",
      },
      data: {
        responseMetadata: {
          ...jsonRecord(operation.responseMetadata),
          bookingCancellationFinalization: {
            version: 1,
            status: "COMPLETED",
            completedAt: now.toISOString(),
            ignored: finalization.ignored,
          },
        },
        lastErrorCode: null,
        lastErrorMessage: null,
        nextRetryAt: null,
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    })
    if (completed.count !== 1) {
      throw new Error(
        "Succeeded provider refund operation changed during booking finalization"
      )
    }
    return {
      kind: "FINALIZED" as const,
      ignored: finalization.ignored,
    }
  } catch (error) {
    const scheduled = await db.paymentOperation.updateMany({
      where: {
        id: operation.id,
        refundId: refund.id,
        providerAccountId: refund.providerAccountId,
        type: "CREATE_REFUND",
        status: "SUCCEEDED",
      },
      data: {
        responseMetadata: {
          ...jsonRecord(operation.responseMetadata),
          bookingCancellationFinalization: {
            version: 1,
            status: "PENDING",
            attemptedAt: now.toISOString(),
          },
        },
        lastErrorCode: PROVIDER_BOOKING_REFUND_FINALIZATION_PENDING,
        lastErrorMessage: `The refund succeeded, but its exact booking cancellation still needs finalization: ${errorMessage(error)}`,
        nextRetryAt: new Date(now.getTime() + FINALIZATION_RETRY_MS),
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    })
    if (scheduled.count !== 1) {
      throw new Error(
        "Succeeded provider refund has no exact operation for booking finalization retry",
        { cause: error }
      )
    }
    return {
      kind: "RETRY_SCHEDULED" as const,
      error: errorMessage(error),
    }
  }
}
