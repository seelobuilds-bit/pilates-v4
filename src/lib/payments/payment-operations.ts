import { createHash } from "node:crypto"

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

export type PaymentOperationLifecycleStatus =
  | "RESERVED"
  | "IN_PROGRESS"
  | "REQUIRES_ACTION"
  | "SUCCEEDED"
  | "RETRYABLE_FAILED"
  | "TERMINAL_FAILED"
  | "CANCELED"
  | "OUTCOME_UNKNOWN"

export type PaymentOperationReservation = {
  providerAccountId: string
  operationKey: string
  requestFingerprint: string
}

export type PaymentOperationIdentity = Omit<
  PaymentOperationReservation,
  "providerAccountId"
>

export type LeasedPaymentOperation = {
  status: PaymentOperationLifecycleStatus
  requestFingerprint: string
  leaseOwner?: string | null
  leaseExpiresAt?: Date | null
  nextRetryAt?: Date | null
}

export type ProviderWriteFailureDisposition =
  | "SAFE_TO_RETRY"
  | "OUTCOME_UNKNOWN"
  | "TERMINAL_FAILURE"

export class PaymentOperationConflictError extends Error {
  readonly code = "PAYMENT_OPERATION_CONFLICT"

  constructor(message: string) {
    super(message)
    this.name = "PaymentOperationConflictError"
  }
}

function canonicalize(value: JsonValue): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new PaymentOperationConflictError("Operation fingerprints cannot contain non-finite numbers")
    }
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`

  const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalize(item)}`)
    .join(",")}}`
}

export function fingerprintPaymentOperation(payload: JsonValue): string {
  return createHash("sha256").update(canonicalize(payload)).digest("hex")
}

function requiredKeyPart(value: unknown, label: string) {
  const normalized = typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : ""
  if (!normalized || /[\r\n\0]/.test(normalized)) {
    throw new PaymentOperationConflictError(`${label} cannot be empty or contain control characters`)
  }
  return normalized
}

export function buildPaymentOperationKey(input: {
  type: string
  studioId: string
  resourceId: string
  sequence?: string | number
}): string {
  const parts = [
    requiredKeyPart(input.type, "type"),
    requiredKeyPart(input.studioId, "studioId"),
    requiredKeyPart(input.resourceId, "resourceId"),
  ]
  if (input.sequence !== undefined) {
    parts.push(requiredKeyPart(input.sequence, "sequence"))
  }

  const readable = parts.join(":")
  if (readable.length <= 180) return readable
  return `${parts[0]}:${createHash("sha256").update(readable).digest("hex")}`
}

export function buildProviderIdempotencyKey(operationKey: string, maxLength = 120) {
  const normalized = requiredKeyPart(operationKey, "operationKey")
  if (!Number.isSafeInteger(maxLength) || maxLength < 32) {
    throw new PaymentOperationConflictError("maxLength must be an integer of at least 32")
  }
  if (normalized.length <= maxLength) return normalized
  const digest = createHash("sha256").update(normalized).digest("hex")
  const prefixLength = Math.max(1, maxLength - digest.length - 1)
  return `${normalized.slice(0, prefixLength)}:${digest}`
}

export function createPaymentOperationReservation(input: {
  providerAccountId: string
  operationKey: string
  request: JsonValue
}): PaymentOperationReservation {
  const providerAccountId = requiredKeyPart(input.providerAccountId, "providerAccountId")
  return {
    providerAccountId,
    ...createPaymentOperationIdentity(input),
  }
}

export function createPaymentOperationIdentity(input: {
  operationKey: string
  request: JsonValue
}): PaymentOperationIdentity {
  const operationKey = requiredKeyPart(input.operationKey, "operationKey")
  if (operationKey.length > 200) {
    throw new PaymentOperationConflictError("Payment operation key cannot exceed 200 characters")
  }
  return {
    operationKey,
    requestFingerprint: fingerprintPaymentOperation(input.request),
  }
}

export function assertPaymentOperationReplayMatches(
  existingFingerprint: string,
  requestedFingerprint: string
) {
  if (!/^[a-f0-9]{64}$/.test(existingFingerprint) || existingFingerprint !== requestedFingerprint) {
    throw new PaymentOperationConflictError(
      "Operation key was already reserved with a different request"
    )
  }
}

export function canClaimPaymentOperation(operation: LeasedPaymentOperation, now = new Date()) {
  if (
    operation.status === "SUCCEEDED" ||
    operation.status === "TERMINAL_FAILED" ||
    operation.status === "CANCELED" ||
    operation.status === "IN_PROGRESS" ||
    operation.status === "REQUIRES_ACTION" ||
    operation.status === "OUTCOME_UNKNOWN"
  ) {
    return false
  }
  if (operation.nextRetryAt && operation.nextRetryAt.getTime() > now.getTime()) return false
  return !operation.leaseExpiresAt || operation.leaseExpiresAt.getTime() <= now.getTime()
}

export function createPaymentOperationLease(input: {
  workerId: string
  now?: Date
  leaseDurationMs?: number
}) {
  const workerId = requiredKeyPart(input.workerId, "workerId")
  const now = input.now || new Date()
  const leaseDurationMs = input.leaseDurationMs ?? 30_000
  if (!Number.isSafeInteger(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new PaymentOperationConflictError("leaseDurationMs must be a positive integer")
  }
  return {
    leaseOwner: workerId,
    leaseExpiresAt: new Date(now.getTime() + leaseDurationMs),
    lastAttemptAt: now,
  }
}

export function operationRetryDelayMs(
  attempt: number,
  options: { baseMs?: number; maxMs?: number } = {}
) {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new PaymentOperationConflictError("attempt must be a positive integer")
  }
  const baseMs = options.baseMs ?? 1_000
  const maxMs = options.maxMs ?? 15 * 60_000
  if (!Number.isSafeInteger(baseMs) || baseMs <= 0 || !Number.isSafeInteger(maxMs) || maxMs < baseMs) {
    throw new PaymentOperationConflictError("Retry delay bounds are invalid")
  }
  return Math.min(maxMs, baseMs * 2 ** Math.min(attempt - 1, 20))
}

export function classifyProviderWriteFailure(input: {
  providerConfirmedNoWrite: boolean
  requestMayHaveReachedProvider: boolean
  retryable: boolean
}): ProviderWriteFailureDisposition {
  if (input.providerConfirmedNoWrite) {
    return input.retryable ? "SAFE_TO_RETRY" : "TERMINAL_FAILURE"
  }
  if (input.requestMayHaveReachedProvider) return "OUTCOME_UNKNOWN"
  return input.retryable ? "SAFE_TO_RETRY" : "TERMINAL_FAILURE"
}
