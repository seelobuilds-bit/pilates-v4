import { createHash } from "node:crypto"
import {
  normalizePaymentCurrency,
  type PaymentProviderName,
  type ProviderRefundResult,
} from "./provider-types"

export const PROVIDER_REFUND_RECONCILABLE_OPERATION_STATUSES = [
  "OUTCOME_UNKNOWN",
  "IN_PROGRESS",
] as const

export function isProviderRefundReconciliationOperationStatus(
  status: string
) {
  return PROVIDER_REFUND_RECONCILABLE_OPERATION_STATUSES.includes(
    status as (typeof PROVIDER_REFUND_RECONCILABLE_OPERATION_STATUSES)[number]
  )
}

const MAX_REFERENCE_LENGTH = 255
const MAX_REFERENCE_SCAN_DEPTH = 8
const MAX_REFERENCE_SCAN_NODES = 512

export type ProviderRefundExactReferences = Readonly<{
  attemptIds: readonly string[]
  idempotencyKeys: readonly string[]
  providerReferences: readonly string[]
}>

export type ProviderRefundReconciliationCandidate = Readonly<{
  operationId: string
  refundAttemptId: string
  paymentId: string
  provider: PaymentProviderName
  accountScopeId: string
  providerPaymentId: string
  amountMinor: number
  currency: string
  idempotencyKey: string | null
  providerRefundId: string | null
}>

export type ProviderRefundReconciliationMatch =
  | { kind: "NO_MATCH" }
  | { kind: "AMBIGUOUS"; providerRefundIds: string[] }
  | { kind: "IDENTITY_MISMATCH"; providerRefundId: string }
  | { kind: "MATCH"; result: ProviderRefundResult }

export type ProviderRefundWebhookCandidate = Readonly<{
  refundAttemptId: string
  provider: PaymentProviderName
  providerRefundId: string | null
  idempotencyKey: string | null
  operationIdempotencyKey: string | null
}>

export type ProviderRefundWebhookMatch =
  | { kind: "NO_MATCH" }
  | { kind: "AMBIGUOUS"; refundAttemptIds: string[] }
  | { kind: "IDENTITY_CONFLICT"; refundAttemptIds: string[] }
  | { kind: "MATCH"; candidate: ProviderRefundWebhookCandidate }

export class ProviderRefundWebhookIdentityError extends Error {
  readonly code = "PROVIDER_REFUND_WEBHOOK_IDENTITY_MISMATCH"

  constructor(message: string) {
    super(message)
    this.name = "ProviderRefundWebhookIdentityError"
  }
}

function boundedString(value: unknown) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_REFERENCE_LENGTH
    ? value
    : null
}

function normalizedReferenceKey(value: string) {
  return value.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()
}

const ATTEMPT_REFERENCE_KEYS = new Set([
  "refundattemptid",
  "localrefundattemptid",
  "currentrefundattemptid",
])

const IDEMPOTENCY_REFERENCE_KEYS = new Set([
  "refundidempotencykey",
  "idempotencykey",
])

const PROVIDER_REFERENCE_KEYS = new Set([
  "merchantreference",
])

/**
 * Extracts only immutable identifiers that CURRENT deliberately sends to a
 * provider. Amount, customer, date, reason and payment reference are never
 * considered: they are not unique enough to prove which refund was created.
 */
export function extractProviderRefundExactReferences(
  value: unknown
): ProviderRefundExactReferences {
  const attemptIds = new Set<string>()
  const idempotencyKeys = new Set<string>()
  const providerReferences = new Set<string>()
  const pending: Array<{ value: unknown; depth: number }> = [
    { value, depth: 0 },
  ]
  let visited = 0

  while (pending.length > 0 && visited < MAX_REFERENCE_SCAN_NODES) {
    const current = pending.pop()!
    visited += 1
    if (
      current.depth > MAX_REFERENCE_SCAN_DEPTH ||
      !current.value ||
      typeof current.value !== "object"
    ) {
      continue
    }
    if (Array.isArray(current.value)) {
      for (const child of current.value) {
        pending.push({ value: child, depth: current.depth + 1 })
      }
      continue
    }
    for (const [key, child] of Object.entries(
      current.value as Record<string, unknown>
    )) {
      const reference = boundedString(child)
      const normalizedKey = normalizedReferenceKey(key)
      if (reference && ATTEMPT_REFERENCE_KEYS.has(normalizedKey)) {
        attemptIds.add(reference)
      } else if (
        reference &&
        IDEMPOTENCY_REFERENCE_KEYS.has(normalizedKey)
      ) {
        idempotencyKeys.add(reference)
      } else if (
        reference &&
        PROVIDER_REFERENCE_KEYS.has(normalizedKey)
      ) {
        providerReferences.add(reference)
      }
      if (child && typeof child === "object") {
        pending.push({ value: child, depth: current.depth + 1 })
      }
    }
  }

  return {
    attemptIds: [...attemptIds].sort(),
    idempotencyKeys: [...idempotencyKeys].sort(),
    providerReferences: [...providerReferences].sort(),
  }
}

function boundedIdempotencyReference(value: string, maximum: number) {
  return value.length <= maximum
    ? value
    : createHash("sha256").update(value, "utf8").digest("hex").slice(0, maximum)
}

function exactProviderReferences(candidate: ProviderRefundReconciliationCandidate) {
  if (!candidate.idempotencyKey) return new Set<string>()
  const values = new Set([candidate.idempotencyKey])
  switch (candidate.provider) {
    case "PAYPAL_BRAINTREE":
      values.add(
        `current-${createHash("sha256")
          .update(candidate.idempotencyKey)
          .digest("hex")
          .slice(0, 32)}`
      )
      break
    case "SQUARE":
      values.add(boundedIdempotencyReference(candidate.idempotencyKey, 45))
      break
    case "ADYEN":
      values.add(boundedIdempotencyReference(candidate.idempotencyKey, 80))
      break
    default:
      break
  }
  return values
}

function resultReferenceDisposition(
  candidate: ProviderRefundReconciliationCandidate,
  result: ProviderRefundResult
) {
  const references = extractProviderRefundExactReferences(result.rawReference)
  const providerIdMatches = Boolean(
    candidate.providerRefundId &&
      candidate.providerRefundId === result.providerRefundId
  )
  const expectedProviderReferences = exactProviderReferences(candidate)
  const braintreeOrderId =
    candidate.provider === "PAYPAL_BRAINTREE"
      ? boundedString(result.rawReference?.orderId)
      : null
  const localReferenceCount =
    references.attemptIds.length +
    references.idempotencyKeys.length +
    (candidate.provider === "ADYEN" ? references.providerReferences.length : 0)
  const localReferenceMatches =
    references.attemptIds.includes(candidate.refundAttemptId) ||
    Boolean(
      candidate.idempotencyKey &&
        references.idempotencyKeys.includes(candidate.idempotencyKey)
    ) ||
    (candidate.provider === "ADYEN" &&
      references.providerReferences.some((reference) =>
        expectedProviderReferences.has(reference)
      )) ||
    Boolean(
      braintreeOrderId && expectedProviderReferences.has(braintreeOrderId)
    )

  if (providerIdMatches && localReferenceCount > 0 && !localReferenceMatches) {
    return "CONFLICT" as const
  }
  if (
    localReferenceMatches &&
    candidate.providerRefundId &&
    candidate.providerRefundId !== result.providerRefundId
  ) {
    return "CONFLICT" as const
  }
  if (providerIdMatches || localReferenceMatches) return "MATCH" as const
  return "NONE" as const
}

function resultIdentityMatches(
  candidate: ProviderRefundReconciliationCandidate,
  result: ProviderRefundResult
) {
  return (
    result.provider === candidate.provider &&
    result.accountScopeId === candidate.accountScopeId &&
    result.providerPaymentId === candidate.providerPaymentId &&
    result.amountMinor === candidate.amountMinor &&
    normalizePaymentCurrency(result.currency) ===
      normalizePaymentCurrency(candidate.currency)
  )
}

/**
 * Finds one provider refund from an exact provider id, local refund-attempt id,
 * or idempotency reference. It deliberately never considers amount/date/
 * customer proximity as identity evidence.
 */
export function matchProviderReconciliationRefund(
  candidate: ProviderRefundReconciliationCandidate,
  results: readonly ProviderRefundResult[]
): ProviderRefundReconciliationMatch {
  const conflicts = results.filter(
    (result) => resultReferenceDisposition(candidate, result) === "CONFLICT"
  )
  if (conflicts.length > 0) {
    return {
      kind: "IDENTITY_MISMATCH",
      providerRefundId: conflicts[0]!.providerRefundId,
    }
  }
  const exact = results.filter(
    (result) => resultReferenceDisposition(candidate, result) === "MATCH"
  )
  const unique = new Map(
    exact.map((result) => [result.providerRefundId, result])
  )
  if (unique.size === 0) return { kind: "NO_MATCH" }
  if (unique.size > 1) {
    return {
      kind: "AMBIGUOUS",
      providerRefundIds: [...unique.keys()].sort(),
    }
  }
  const result = [...unique.values()][0]!
  if (!resultIdentityMatches(candidate, result)) {
    return {
      kind: "IDENTITY_MISMATCH",
      providerRefundId: result.providerRefundId,
    }
  }
  return { kind: "MATCH", result }
}

/** Resolve a signed refund webhook to one reserved local attempt. */
export function matchProviderRefundWebhookAttempt(
  candidates: readonly ProviderRefundWebhookCandidate[],
  input: {
    providerRefundId: string
    references: ProviderRefundExactReferences
  }
): ProviderRefundWebhookMatch {
  const exact: ProviderRefundWebhookCandidate[] = []
  const conflicts: ProviderRefundWebhookCandidate[] = []
  for (const candidate of candidates) {
    const hasLocalReferences =
      input.references.attemptIds.length > 0 ||
      input.references.idempotencyKeys.length > 0 ||
      (candidate.provider === "ADYEN" &&
        input.references.providerReferences.length > 0)
    const providerIdMatches =
      candidate.providerRefundId === input.providerRefundId
    const localReferenceMatches =
      input.references.attemptIds.includes(candidate.refundAttemptId) ||
      [candidate.idempotencyKey, candidate.operationIdempotencyKey]
        .filter((value): value is string => Boolean(value))
        .some(
          (value) =>
            input.references.idempotencyKeys.includes(value) ||
            (candidate.provider === "ADYEN" &&
              input.references.providerReferences.includes(value))
        )

    if (
      (providerIdMatches && hasLocalReferences && !localReferenceMatches) ||
      (localReferenceMatches &&
        candidate.providerRefundId &&
        candidate.providerRefundId !== input.providerRefundId)
    ) {
      conflicts.push(candidate)
    } else if (providerIdMatches || localReferenceMatches) {
      exact.push(candidate)
    }
  }

  if (conflicts.length > 0) {
    return {
      kind: "IDENTITY_CONFLICT",
      refundAttemptIds: conflicts.map((candidate) => candidate.refundAttemptId).sort(),
    }
  }
  const unique = new Map(
    exact.map((candidate) => [candidate.refundAttemptId, candidate])
  )
  if (unique.size === 0) return { kind: "NO_MATCH" }
  if (unique.size > 1) {
    return {
      kind: "AMBIGUOUS",
      refundAttemptIds: [...unique.keys()].sort(),
    }
  }
  return { kind: "MATCH", candidate: [...unique.values()][0]! }
}

/**
 * Validate normalized, signed webhook identity fields when a provider supplies
 * them. Missing optional fields do not become guessed evidence; conflicting
 * fields always fail closed.
 */
export function assertProviderRefundWebhookPayloadIdentity(
  payload: unknown,
  expected: {
    providerPaymentId: string
    amountMinor: number
    currency: string
  }
) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return
  const record = payload as Record<string, unknown>
  const amountRecord =
    record.amount &&
    typeof record.amount === "object" &&
    !Array.isArray(record.amount)
      ? record.amount as Record<string, unknown>
      : null
  const amount =
    Number.isSafeInteger(record.amountMinor) && Number(record.amountMinor) >= 0
      ? Number(record.amountMinor)
      : Number.isSafeInteger(record.amount) && Number(record.amount) >= 0
        ? Number(record.amount)
        : amountRecord &&
            Number.isSafeInteger(amountRecord.value) &&
            Number(amountRecord.value) >= 0
          ? Number(amountRecord.value)
          : null
  const currency =
    boundedString(record.currency) || boundedString(amountRecord?.currency)
  const providerPaymentId =
    boundedString(record.providerPaymentId) ||
    boundedString(record.paymentIntentId) ||
    boundedString(record.originalReference) ||
    boundedString(record.paymentSessionId)

  if (amount !== null && amount !== expected.amountMinor) {
    throw new ProviderRefundWebhookIdentityError(
      "Signed refund webhook amount does not match the reserved attempt"
    )
  }
  if (
    currency &&
    normalizePaymentCurrency(currency) !==
      normalizePaymentCurrency(expected.currency)
  ) {
    throw new ProviderRefundWebhookIdentityError(
      "Signed refund webhook currency does not match the reserved attempt"
    )
  }
  if (providerPaymentId && providerPaymentId !== expected.providerPaymentId) {
    throw new ProviderRefundWebhookIdentityError(
      "Signed refund webhook payment does not match the reserved attempt"
    )
  }
}
