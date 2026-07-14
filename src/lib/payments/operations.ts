import { createHash } from "node:crypto"
import {
  createPaymentProviderScope,
  normalizePaymentAccountScope,
  parsePaymentProvider,
  type PaymentProviderName,
} from "./provider"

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

export interface PaymentOperationReservation {
  provider: PaymentProviderName
  accountScopeId: string
  operationKey: string
  requestFingerprint: string
}

export interface LeasedPaymentOperation {
  status: PaymentOperationLifecycleStatus
  requestFingerprint: string
  leaseOwner?: string | null
  leaseExpiresAt?: Date | null
  nextRetryAt?: Date | null
}

export class PaymentOperationConflictError extends Error {
  readonly code = "PAYMENT_OPERATION_CONFLICT"

  constructor(message: string) {
    super(message)
    this.name = "PaymentOperationConflictError"
  }
}

function canonicalize(value: JsonValue): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`

  const entries = Object.entries(value).sort(([left], [right]) =>
    left.localeCompare(right)
  )
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalize(item)}`)
    .join(",")}}`
}

export function fingerprintPaymentOperation(payload: JsonValue): string {
  return createHash("sha256").update(canonicalize(payload)).digest("hex")
}

export function buildPaymentOperationKey(input: {
  type: string
  studioId: string
  resourceId: string
  sequence?: string | number
}): string {
  const parts = [input.type, input.studioId, input.resourceId, input.sequence]
    .filter((part): part is string | number => part !== undefined)
    .map((part) => String(part).trim())

  if (parts.some((part) => !part)) {
    throw new PaymentOperationConflictError("Payment operation key parts cannot be empty")
  }

  const readable = parts.join(":")
  if (readable.length <= 180) return readable

  const digest = createHash("sha256").update(readable).digest("hex")
  return `${parts[0]}:${digest}`
}

export function createPaymentOperationReservation(input: {
  provider: unknown
  accountScopeId: unknown
  operationKey: string
  request: JsonValue
}): PaymentOperationReservation {
  const scope = createPaymentProviderScope({
    provider: input.provider,
    accountScopeId: input.accountScopeId,
  })
  const operationKey = input.operationKey.trim()
  if (!operationKey || operationKey.length > 200) {
    throw new PaymentOperationConflictError(
      "Payment operation key must be between 1 and 200 characters"
    )
  }

  return {
    ...scope,
    operationKey,
    requestFingerprint: fingerprintPaymentOperation(input.request),
  }
}

export function assertPaymentOperationReplayMatches(
  existingFingerprint: string,
  requestedFingerprint: string
): void {
  if (existingFingerprint !== requestedFingerprint) {
    throw new PaymentOperationConflictError(
      "Operation key was already reserved with a different request"
    )
  }
}

export function canClaimPaymentOperation(
  operation: LeasedPaymentOperation,
  now = new Date()
): boolean {
  if (
    operation.status === "SUCCEEDED" ||
    operation.status === "TERMINAL_FAILED" ||
    operation.status === "CANCELED" ||
    operation.status === "REQUIRES_ACTION"
  ) {
    return false
  }
  if (operation.nextRetryAt && operation.nextRetryAt.getTime() > now.getTime()) {
    return false
  }
  return !operation.leaseExpiresAt || operation.leaseExpiresAt.getTime() <= now.getTime()
}

export function createPaymentOperationLease(input: {
  provider: unknown
  accountScopeId: unknown
  workerId: string
  now?: Date
  leaseDurationMs?: number
}) {
  const provider = parsePaymentProvider(input.provider)
  const accountScopeId = normalizePaymentAccountScope(input.accountScopeId)
  const workerId = input.workerId.trim()
  const now = input.now || new Date()
  const leaseDurationMs = input.leaseDurationMs ?? 30_000

  if (!workerId) throw new PaymentOperationConflictError("workerId cannot be empty")
  if (!Number.isSafeInteger(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new PaymentOperationConflictError("leaseDurationMs must be a positive integer")
  }

  return {
    provider,
    accountScopeId,
    leaseOwner: workerId,
    leaseExpiresAt: new Date(now.getTime() + leaseDurationMs),
    lastAttemptAt: now,
  }
}

export function operationRetryDelayMs(
  attempt: number,
  options: { baseMs?: number; maxMs?: number } = {}
): number {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new PaymentOperationConflictError("attempt must be a positive integer")
  }
  const baseMs = options.baseMs ?? 1_000
  const maxMs = options.maxMs ?? 15 * 60_000
  return Math.min(maxMs, baseMs * 2 ** Math.min(attempt - 1, 20))
}
