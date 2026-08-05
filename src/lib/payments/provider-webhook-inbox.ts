import { createHash } from "node:crypto"
import type { PaymentProviderName, ProviderWebhookEvent } from "./provider-types"

export type ProviderWebhookInboxStatus =
  | "RECEIVED"
  | "PROCESSING"
  | "PROCESSED"
  | "RETRYABLE_FAILED"
  | "DEAD_LETTER"
  | "IGNORED"

export class ProviderWebhookInboxError extends Error {
  readonly code = "PROVIDER_WEBHOOK_INBOX_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "ProviderWebhookInboxError"
  }
}

function requiredIdentifier(value: unknown, field: string) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 300 ||
    /[\r\n\0]/.test(value)
  ) {
    throw new ProviderWebhookInboxError(`${field} is invalid`)
  }
  return value.trim()
}

export function assertVerifiedWebhookEventScope(input: {
  accountProvider: PaymentProviderName
  externalMerchantAccountId: string
  event: ProviderWebhookEvent
}) {
  if (input.event.provider !== input.accountProvider) {
    throw new ProviderWebhookInboxError("Webhook provider does not match its endpoint account")
  }
  const expectedScope = requiredIdentifier(
    input.externalMerchantAccountId,
    "External merchant account ID"
  )
  if (requiredIdentifier(input.event.accountScopeId, "Webhook account scope") !== expectedScope) {
    throw new ProviderWebhookInboxError("Webhook account scope does not match its endpoint account")
  }
  requiredIdentifier(input.event.providerEventId, "Provider event ID")
  requiredIdentifier(input.event.eventType, "Provider event type")
  return input.event
}

export function serializeProviderWebhookPayload(payload: Record<string, unknown>) {
  let serialized: string
  try {
    serialized = JSON.stringify(payload)
  } catch {
    throw new ProviderWebhookInboxError("Webhook payload is not serializable")
  }
  if (Buffer.byteLength(serialized, "utf8") > 512 * 1024) {
    throw new ProviderWebhookInboxError("Webhook payload exceeds the safe inbox limit")
  }
  return JSON.parse(serialized) as Record<string, unknown>
}

export function buildSyntheticProviderEventId(input: {
  provider: PaymentProviderName
  providerAccountId: string
  resourceType: string
  resourceId: string
  version: string | number
}) {
  const canonical = [
    input.provider,
    requiredIdentifier(input.providerAccountId, "Provider account ID"),
    requiredIdentifier(input.resourceType, "Resource type"),
    requiredIdentifier(input.resourceId, "Resource ID"),
    requiredIdentifier(String(input.version), "Resource version"),
  ].join(":")
  return `synthetic:${createHash("sha256").update(canonical).digest("hex")}`
}

export function canClaimProviderWebhookEvent(input: {
  status: ProviderWebhookInboxStatus
  nextAttemptAt?: Date | null
  leaseExpiresAt?: Date | null
}, now = new Date()) {
  if (
    input.status === "PROCESSED" ||
    input.status === "DEAD_LETTER" ||
    input.status === "IGNORED"
  ) {
    return false
  }
  if (input.nextAttemptAt && input.nextAttemptAt.getTime() > now.getTime()) return false
  return !input.leaseExpiresAt || input.leaseExpiresAt.getTime() <= now.getTime()
}

export function providerWebhookRetryDelayMs(
  attempt: number,
  options: { baseMs?: number; maxMs?: number } = {}
) {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new ProviderWebhookInboxError("Webhook attempt must be a positive integer")
  }
  const baseMs = options.baseMs ?? 5_000
  const maxMs = options.maxMs ?? 60 * 60_000
  return Math.min(maxMs, baseMs * 2 ** Math.min(attempt - 1, 20))
}

export function providerEventIsNewer(input: {
  currentProviderCreatedAt?: Date | null
  currentProviderEventId?: string | null
  incomingProviderCreatedAt?: Date | null
  incomingProviderEventId: string
}) {
  const incomingId = requiredIdentifier(input.incomingProviderEventId, "Incoming event ID")
  if (!input.currentProviderCreatedAt) return true
  if (!input.incomingProviderCreatedAt) return false
  const currentTime = input.currentProviderCreatedAt.getTime()
  const incomingTime = input.incomingProviderCreatedAt.getTime()
  if (incomingTime !== currentTime) return incomingTime > currentTime
  return incomingId > String(input.currentProviderEventId || "")
}

const TERMINAL_SUCCESS_STATES = new Set(["SUCCEEDED", "REFUNDED", "PARTIALLY_REFUNDED"])

export function providerStatusTransitionIsSafe(currentStatus: string, incomingStatus: string) {
  const current = currentStatus.trim().toUpperCase()
  const incoming = incomingStatus.trim().toUpperCase()
  if (current === incoming) return true
  if (TERMINAL_SUCCESS_STATES.has(current)) {
    return incoming === "REFUNDED" || incoming === "PARTIALLY_REFUNDED"
  }
  return true
}
