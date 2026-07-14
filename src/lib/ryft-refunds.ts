import type { RyftPaymentSession, RyftPaymentTransaction } from "@/lib/ryft/types"

export type RyftRefundLifecycleStatus = "PENDING" | "SUCCEEDED" | "FAILED"

export type RyftRefundSnapshot = {
  providerRefundId: string
  amountMinor: number
  currency: string
  status: RyftRefundLifecycleStatus
  failureReason: string | null
  completedAt: Date | null
  createdAt: Date | null
}

export class RyftRefundInvariantError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RyftRefundInvariantError"
  }
}

function requiredText(value: unknown, field: string) {
  const normalized = typeof value === "string" ? value.trim() : ""
  if (!normalized) throw new RyftRefundInvariantError(`${field} is required`)
  return normalized
}

function requiredAmount(value: unknown, field: string) {
  if (!Number.isSafeInteger(value) || Number(value) <= 0) {
    throw new RyftRefundInvariantError(`${field} must be a positive integer in minor units`)
  }
  return Number(value)
}

function currencyCode(value: unknown, field: string) {
  const normalized = requiredText(value, field).toUpperCase()
  if (!/^[A-Z]{3}$/.test(normalized)) {
    throw new RyftRefundInvariantError(`${field} must be a three-letter ISO currency code`)
  }
  return normalized
}

export function normalizeRyftRefundTransactionStatus(
  value: unknown
): RyftRefundLifecycleStatus {
  switch (String(value || "").trim().toLowerCase()) {
    case "succeeded":
      return "SUCCEEDED"
    case "failed":
      return "FAILED"
    case "pending":
    default:
      // Ryft can add transaction states without a breaking API version. An
      // unknown state must keep capacity reserved until it is reconciled.
      return "PENDING"
  }
}

export function snapshotRyftRefundTransaction(
  transaction: RyftPaymentTransaction,
  now = new Date()
): RyftRefundSnapshot {
  if (String(transaction.type || "").toLowerCase() !== "refund") {
    throw new RyftRefundInvariantError("Ryft transaction is not a refund")
  }
  const status = normalizeRyftRefundTransactionStatus(transaction.status)
  const createdTimestamp = Number(transaction.createdTimestamp)
  return {
    providerRefundId: requiredText(transaction.id, "Ryft refund transaction id"),
    amountMinor: requiredAmount(transaction.amount, "Ryft refund amount"),
    currency: currencyCode(transaction.currency, "Ryft refund currency"),
    status,
    failureReason:
      status === "FAILED" ? requiredText(transaction.reason || "unknown", "Ryft failure reason") : null,
    completedAt: status === "PENDING" ? null : now,
    createdAt:
      Number.isSafeInteger(createdTimestamp) && createdTimestamp > 0
        ? new Date(createdTimestamp * 1_000)
        : null,
  }
}

export function assertRyftRefundPaymentSession(input: {
  session: Pick<RyftPaymentSession, "id" | "amount" | "currency" | "status" | "refundedAmount">
  expected: { id: string; amountMinor: number; currency: string }
}) {
  const expectedId = requiredText(input.expected.id, "expected Ryft Payment Session id")
  if (input.session.id !== expectedId) {
    throw new RyftRefundInvariantError("Ryft Payment Session does not match the refund payment")
  }
  if (input.session.status !== "Captured") {
    throw new RyftRefundInvariantError("Ryft Payment Session is not captured")
  }
  if (input.session.amount !== input.expected.amountMinor) {
    throw new RyftRefundInvariantError("Ryft Payment Session amount does not match the refund payment")
  }
  if (
    currencyCode(input.session.currency, "Ryft Payment Session currency") !==
    currencyCode(input.expected.currency, "payment currency")
  ) {
    throw new RyftRefundInvariantError("Ryft Payment Session currency does not match the refund payment")
  }
  const refundedAmount = input.session.refundedAmount ?? 0
  if (!Number.isSafeInteger(refundedAmount) || refundedAmount < 0 || refundedAmount > input.session.amount) {
    throw new RyftRefundInvariantError("Ryft Payment Session refunded amount is invalid")
  }
  return { refundedAmount }
}

export function selectRyftRefundReconciliationCandidate(input: {
  transactions: readonly RyftPaymentTransaction[]
  amountMinor: number
  currency: string
  requestedAt: Date
  knownProviderRefundIds?: ReadonlySet<string>
}) {
  const amountMinor = requiredAmount(input.amountMinor, "refund amount")
  const currency = currencyCode(input.currency, "refund currency")
  const earliestTimestamp = Math.floor((input.requestedAt.getTime() - 5_000) / 1_000)
  const knownIds = input.knownProviderRefundIds || new Set<string>()
  const candidates = input.transactions.filter((transaction) => {
    if (String(transaction.type || "").toLowerCase() !== "refund") return false
    if (knownIds.has(transaction.id)) return false
    if (transaction.amount !== amountMinor) return false
    if (currencyCode(transaction.currency, "Ryft refund currency") !== currency) return false
    const createdTimestamp = Number(transaction.createdTimestamp)
    return !Number.isSafeInteger(createdTimestamp) || createdTimestamp >= earliestTimestamp
  })

  if (candidates.length > 1) {
    throw new RyftRefundInvariantError(
      "Multiple Ryft refund transactions could belong to the reserved attempt"
    )
  }
  return candidates[0] || null
}

export function isDefinitiveRyftRefundFailure(error: unknown) {
  if (!error || typeof error !== "object") return false
  const status = Number((error as { status?: unknown }).status)
  if (!Number.isInteger(status) || status < 400 || status >= 500) return false
  return status !== 408 && status !== 409 && status !== 429
}
