import type { PaymentOperationStatus } from "@prisma/client"
import {
  normalizePaymentCurrency,
  type PaymentProviderName,
  type ProviderPaymentResult,
} from "./provider-types"
import { providerPaymentResultMatchesExactReference } from "./provider-payment-reference"

export type ProviderReconciliationCandidate = Readonly<{
  operationId: string
  paymentId: string
  provider: PaymentProviderName
  accountScopeId: string
  amountMinor: number
  currency: string
  idempotencyKey: string | null
  providerResourceId: string | null
  providerSessionId: string | null
  providerTransactionId: string | null
  providerChargeId?: string | null
}>

export type ProviderReconciliationMatch =
  | { kind: "NO_MATCH" }
  | { kind: "AMBIGUOUS"; providerPaymentIds: string[] }
  | { kind: "IDENTITY_MISMATCH"; providerPaymentId: string }
  | { kind: "MATCH"; result: ProviderPaymentResult }

function boundedString(value: unknown) {
  return typeof value === "string" && value.length > 0 && value.length <= 255
    ? value
    : null
}

export function providerPaymentResultHasExactReference(
  candidate: ProviderReconciliationCandidate,
  result: ProviderPaymentResult
) {
  const raw = result.rawReference || {}
  const providerReferences = new Set(
    [
      candidate.providerResourceId,
      candidate.providerTransactionId,
      candidate.providerSessionId,
      candidate.providerChargeId,
    ].filter((value): value is string => Boolean(value))
  )
  if (
    [...providerReferences].some((reference) =>
      providerPaymentResultMatchesExactReference(reference, result)
    )
  ) {
    return true
  }

  // These are references written by CURRENT when the provider object was
  // created. They are safe identifiers; amount/date proximity is not.
  const localPaymentId =
    boundedString(raw.localPaymentId) || boundedString(raw.referenceId)
  if (localPaymentId === candidate.paymentId) return true

  const checkoutReference = boundedString(raw.checkoutReference)
  return Boolean(
    checkoutReference &&
      candidate.idempotencyKey &&
      checkoutReference === candidate.idempotencyKey
  )
}

export function providerPaymentResultIdentityMatches(
  candidate: ProviderReconciliationCandidate,
  result: ProviderPaymentResult
) {
  return (
    result.provider === candidate.provider &&
    result.accountScopeId === candidate.accountScopeId &&
    result.amountMinor === candidate.amountMinor &&
    normalizePaymentCurrency(result.currency) ===
      normalizePaymentCurrency(candidate.currency)
  )
}

/**
 * Finds one exact provider result for one local operation. It intentionally
 * refuses fuzzy matching (same amount, nearby time, or same customer).
 */
export function matchProviderReconciliationPayment(
  candidate: ProviderReconciliationCandidate,
  results: readonly ProviderPaymentResult[]
): ProviderReconciliationMatch {
  const exact = results.filter((result) =>
    providerPaymentResultHasExactReference(candidate, result)
  )
  const unique = new Map(exact.map((result) => [result.providerPaymentId, result]))
  if (unique.size === 0) return { kind: "NO_MATCH" }
  if (unique.size > 1) {
    return {
      kind: "AMBIGUOUS",
      providerPaymentIds: [...unique.keys()].sort(),
    }
  }
  const result = [...unique.values()][0]!
  if (!providerPaymentResultIdentityMatches(candidate, result)) {
    return { kind: "IDENTITY_MISMATCH", providerPaymentId: result.providerPaymentId }
  }
  return { kind: "MATCH", result }
}

export function paymentOperationStatusFromProviderResult(
  result: ProviderPaymentResult
): PaymentOperationStatus {
  switch (result.status) {
    case "SUCCEEDED":
      return "SUCCEEDED"
    case "FAILED":
      return "TERMINAL_FAILED"
    case "CANCELED":
      return "CANCELED"
    case "REQUIRES_ACTION":
      return "REQUIRES_ACTION"
    case "PROCESSING":
      return "IN_PROGRESS"
  }
}
