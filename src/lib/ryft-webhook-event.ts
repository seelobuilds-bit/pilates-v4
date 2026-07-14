import type { RyftPayoutMethodReadinessEvidence } from "@/lib/ryft-account-state"

export type RyftEventFamily =
  | "account"
  | "customer"
  | "dispute"
  | "payment"
  | "payout"
  | "refund"
  | "subscription"
  | "other"

function normalizeEventCurrency(value: string) {
  return value.trim().toLowerCase()
}

export type RyftWebhookEvent = {
  id: string
  eventType: string
  data: Record<string, unknown>
  accountId: string | null
  createdTimestamp: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

export function parseRyftWebhookEvent(rawBody: string): RyftWebhookEvent {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    throw new Error("Ryft webhook body is not valid JSON")
  }

  if (!isRecord(parsed)) throw new Error("Ryft webhook body must be an object")
  if (typeof parsed.id !== "string" || !parsed.id.startsWith("ev_")) {
    throw new Error("Ryft webhook event id is missing or invalid")
  }
  if (typeof parsed.eventType !== "string" || !parsed.eventType.includes(".")) {
    throw new Error("Ryft webhook event type is missing or invalid")
  }
  if (!isRecord(parsed.data)) throw new Error("Ryft webhook event data must be an object")
  if (parsed.accountId !== null && parsed.accountId !== undefined && typeof parsed.accountId !== "string") {
    throw new Error("Ryft webhook account id is invalid")
  }
  if (
    typeof parsed.createdTimestamp !== "number" ||
    !Number.isSafeInteger(parsed.createdTimestamp) ||
    parsed.createdTimestamp <= 0
  ) {
    throw new Error("Ryft webhook created timestamp is missing or invalid")
  }

  return {
    id: parsed.id,
    eventType: parsed.eventType,
    data: parsed.data,
    accountId: typeof parsed.accountId === "string" ? parsed.accountId : null,
    createdTimestamp: parsed.createdTimestamp,
  }
}

export function classifyRyftEvent(eventType: string): RyftEventFamily {
  if (eventType.startsWith("Account.") || eventType.startsWith("Person.") || eventType.startsWith("PayoutMethod.")) {
    return "account"
  }
  if (eventType.startsWith("PaymentSession.") && eventType.includes("refund")) return "refund"
  if (eventType.startsWith("PaymentSession.") || eventType.startsWith("PlatformFee.")) return "payment"
  if (eventType.startsWith("Customer.") || eventType.startsWith("PaymentMethod.")) return "customer"
  if (eventType.startsWith("Subscription.")) return "subscription"
  if (eventType.startsWith("Payout.") || eventType.startsWith("Transfer.")) return "payout"
  if (eventType.startsWith("Dispute.")) return "dispute"
  return "other"
}

export function getRyftEventResourceId(event: RyftWebhookEvent) {
  return typeof event.data.id === "string" ? event.data.id : null
}

export function ryftEventOccurredAt(event: RyftWebhookEvent) {
  return new Date(event.createdTimestamp * 1000)
}

export const RYFT_PLATFORM_ACCOUNT_SCOPE = "platform"

export function getRyftEventAccountScope(event: Pick<RyftWebhookEvent, "accountId">) {
  return event.accountId || RYFT_PLATFORM_ACCOUNT_SCOPE
}

export function getRyftPayoutMethodReadinessEvidence(
  event: RyftWebhookEvent,
  accountCurrency: string,
  knownEvidence: RyftPayoutMethodReadinessEvidence | null = null,
): RyftPayoutMethodReadinessEvidence | null {
  if (
    event.eventType !== "PayoutMethod.created" &&
    event.eventType !== "PayoutMethod.updated" &&
    event.eventType !== "PayoutMethod.deleted"
  ) {
    return null
  }
  const providerPayoutMethodId = getRyftEventResourceId(event)
  const deleted = event.eventType === "PayoutMethod.deleted"
  const currency =
    typeof event.data.currency === "string"
      ? normalizeEventCurrency(event.data.currency)
      : providerPayoutMethodId &&
          knownEvidence?.providerPayoutMethodId === providerPayoutMethodId
        ? normalizeEventCurrency(knownEvidence.currency)
        : deleted
          ? normalizeEventCurrency(accountCurrency)
          : null
  if (
    !providerPayoutMethodId?.startsWith("pm_") ||
    !currency ||
    currency !== normalizeEventCurrency(accountCurrency)
  ) {
    return null
  }

  const status = typeof event.data.status === "string" ? event.data.status : null
  if (!deleted && !status) return null

  return {
    providerPayoutMethodId,
    currency,
    hasValidPayoutMethod: !deleted && status === "Valid",
    providerEventId: event.id,
    providerEventType: event.eventType,
    providerCreatedTimestamp: event.createdTimestamp,
  }
}

export function mapRyftPaymentEventStatus(eventType: string) {
  switch (eventType) {
    case "PaymentSession.captured":
      return "SUCCEEDED" as const
    case "PaymentSession.declined":
    case "PaymentSession.capture_failed":
    case "PaymentSession.voided":
      return "FAILED" as const
    case "PaymentSession.approved":
    case "PaymentSession.requires_action":
    case "PaymentSession.void_failed":
      return "PROCESSING" as const
    default:
      return null
  }
}

export function resolveRyftPaymentProjectionStatus(
  current: "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "REFUNDED" | "PARTIALLY_REFUNDED",
  incoming: "PROCESSING" | "SUCCEEDED" | "FAILED"
) {
  if (current === "REFUNDED" || current === "PARTIALLY_REFUNDED") return current
  if (current === "SUCCEEDED") return current
  if (current === "FAILED" && incoming === "PROCESSING") return current
  return incoming
}

export function getRyftWebhookRetryDelayMs(attemptNumber: number) {
  return Math.min(60 * 60 * 1000, 30_000 * 2 ** Math.max(0, attemptNumber - 1))
}
