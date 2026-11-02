import { db } from "@/lib/db"
import {
  paymentAttemptRetryKeyPrefix,
  planCustomerPaymentAttempt,
} from "./payment-attempt-keys"

async function loadCustomerPaymentAttempts(input: {
  studioId: string
  baseKey: string
}) {
  return db.paymentOperation.findMany({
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
      operationKey: true,
      status: true,
      updatedAt: true,
      payment: { select: { bookingSettlementPlan: true } },
    },
  })
}

/**
 * Picks the operation key for a customer checkout whose attempt id the
 * browser or app keeps between tries (see planCustomerPaymentAttempt), and
 * returns the stored settlement plan when that key is an existing attempt so
 * time-based plan fields can be reused and an identical request replays.
 * moveOnFromClosed is false when a discount or offer hold may still be tied
 * to the closed checkout.
 */
export async function resolveCustomerPaymentAttempt(input: {
  studioId: string
  baseKey: string
  moveOnFromClosed?: boolean
}) {
  const existing = await loadCustomerPaymentAttempts(input)
  const operationKey = planCustomerPaymentAttempt({
    baseKey: input.baseKey,
    existing,
    now: new Date(),
    moveOnFromClosed: input.moveOnFromClosed,
  })
  const reused = existing.find(
    (operation) => operation.operationKey === operationKey
  )
  return {
    operationKey,
    storedSettlementPlan: reused?.payment?.bookingSettlementPlan ?? null,
  }
}

export async function resolveCustomerPaymentAttemptKey(input: {
  studioId: string
  baseKey: string
  moveOnFromClosed?: boolean
}) {
  return (await resolveCustomerPaymentAttempt(input)).operationKey
}
