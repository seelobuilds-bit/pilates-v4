import type {
  PaymentProviderName,
  ProviderRefundResult,
  ProviderRefundStatus,
} from "./provider-types"
import { normalizePaymentCurrency } from "./provider-types"

export class ProviderRefundSafetyError extends Error {
  readonly code = "PROVIDER_REFUND_SAFETY_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "ProviderRefundSafetyError"
  }
}

/**
 * A booking cancellation owns one logical refund operation key forever. This
 * prevents a shared payment from refunding the same booking twice under two
 * keys while still allowing another booking, or a same-key retry, to proceed.
 */
export function bookingCancellationRefundOperationConflict(input: {
  source: string
  bookingId: string | null
  operationKey: string
  priorAttempts: ReadonlyArray<{
    source: string
    bookingId: string | null
    operationKey: string
  }>
}) {
  if (input.source !== "BOOKING_CANCELLATION" || !input.bookingId) return null
  const owner = input.priorAttempts.find(
    (attempt) =>
      attempt.source === "BOOKING_CANCELLATION" &&
      attempt.bookingId === input.bookingId
  )
  return owner && owner.operationKey !== input.operationKey
    ? owner.operationKey
    : null
}

export function assessProviderNeutralPartialRefund(input: {
  paymentAmountMinor: number
  succeededAmountMinor: number
  inFlightAmountMinor: number
  requestedAmountMinor: number
  linkedCreditGrantCount: number
  bookingId: string | null
  bookingCashAllocationMinor: number | null
}) {
  for (const [field, value] of Object.entries(input)) {
    if (
      field !== "bookingId" &&
      field !== "bookingCashAllocationMinor" &&
      (!Number.isSafeInteger(value) || Number(value) < 0)
    ) {
      throw new ProviderRefundSafetyError(`${field} is invalid`)
    }
  }
  const resultingCommittedMinor =
    input.succeededAmountMinor +
    input.inFlightAmountMinor +
    input.requestedAmountMinor
  if (resultingCommittedMinor > input.paymentAmountMinor) {
    return { allowed: false as const, reason: "REFUND_EXCEEDS_PAYMENT" as const }
  }
  if (resultingCommittedMinor === input.paymentAmountMinor) {
    return { allowed: true as const, reason: null }
  }
  if (input.bookingId) {
    if (input.bookingCashAllocationMinor !== input.requestedAmountMinor) {
      return {
        allowed: false as const,
        reason: "BOOKING_CASH_ALLOCATION_MISMATCH" as const,
      }
    }
    return { allowed: true as const, reason: null }
  }
  if (input.linkedCreditGrantCount > 0) {
    return {
      allowed: false as const,
      reason: "CREDIT_ENTITLEMENT_ALLOCATION_REQUIRED" as const,
    }
  }
  return { allowed: true as const, reason: null }
}

export function assertProviderRefundResultIdentity(input: {
  result: ProviderRefundResult
  provider: PaymentProviderName
  accountScopeId: string
  providerPaymentId: string
  amountMinor: number
  currency: string
}) {
  if (
    input.result.provider !== input.provider ||
    input.result.accountScopeId !== input.accountScopeId ||
    input.result.providerPaymentId !== input.providerPaymentId ||
    input.result.amountMinor !== input.amountMinor ||
    normalizePaymentCurrency(input.result.currency) !==
      normalizePaymentCurrency(input.currency)
  ) {
    throw new ProviderRefundSafetyError(
      "Provider refund result does not match the pinned payment, account, amount, or currency"
    )
  }
  return input.result
}

export function normalizeProviderRefundWebhookStatus(value: string): ProviderRefundStatus {
  const status = value.trim().toUpperCase().replace(/[.\s-]+/g, "_")
  if (!status) throw new ProviderRefundSafetyError("REFUND_WEBHOOK_STATUS_MISSING")
  if (
    status.includes("FAILED") ||
    status.includes("FAILURE") ||
    status.includes("DECLINED") ||
    status.includes("REJECTED") ||
    status === "ERROR"
  ) {
    return "FAILED"
  }
  if (
    status.includes("CANCELLED") ||
    status.includes("CANCELED") ||
    status.includes("VOIDED")
  ) {
    return "CANCELED"
  }
  if (
    status === "SUCCEEDED" ||
    status === "SUCCESS" ||
    status === "COMPLETED" ||
    status === "REFUNDED" ||
    status === "DONE" ||
    status === "APPROVED" ||
    status === "SETTLED" ||
    status.endsWith("_APPROVED") ||
    status.endsWith("_COMPLETED") ||
    status.endsWith("_SUCCEEDED")
  ) {
    return "SUCCEEDED"
  }
  if (
    status === "PROCESSING" ||
    status === "PENDING" ||
    status === "CREATED" ||
    status === "REQUESTED" ||
    status === "SUBMITTED" ||
    status === "RECEIVED" ||
    status === "QUEUED" ||
    status.endsWith("_PENDING") ||
    status.endsWith("_PROCESSING")
  ) {
    return "PROCESSING"
  }
  throw new ProviderRefundSafetyError("REFUND_WEBHOOK_STATUS_UNSUPPORTED")
}
