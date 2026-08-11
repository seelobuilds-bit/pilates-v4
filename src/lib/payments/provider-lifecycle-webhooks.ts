import type {
  ProviderSubscriptionResult,
  ProviderSubscriptionStatus,
} from "./provider-types"

export class ProviderLifecycleWebhookError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = "ProviderLifecycleWebhookError"
  }
}

export function providerSubscriptionLifecycle(status: ProviderSubscriptionStatus) {
  switch (status) {
    case "PENDING":
      return {
        agreementStatus: "PENDING" as const,
        bookingPlanStatus: "pending_payment",
        vaultStatus: "past_due",
      }
    case "ACTIVE":
      return {
        agreementStatus: "ACTIVE" as const,
        bookingPlanStatus: "active",
        vaultStatus: "active",
      }
    case "PAST_DUE":
      return {
        agreementStatus: "PAUSED" as const,
        bookingPlanStatus: "payment_method_required",
        vaultStatus: "past_due",
      }
    case "PAUSED":
      return {
        agreementStatus: "PAUSED" as const,
        bookingPlanStatus: "paused",
        vaultStatus: "paused",
      }
    case "CANCELED":
    case "ENDED":
      return {
        agreementStatus: "CANCELED" as const,
        bookingPlanStatus: "cancelled",
        vaultStatus: "cancelled",
      }
  }
}

export type ProviderSubscriptionOperationAction =
  | "CREATE"
  | "CANCEL"
  | "RESUME"

/**
 * A lifecycle read can only settle the exact provider operation whose target
 * state it proves. In particular, ACTIVE without cancel-at-period-end is a
 * resume confirmation, not a cancellation confirmation.
 */
export function providerSubscriptionOperationConfirmed(
  action: ProviderSubscriptionOperationAction,
  result: Pick<ProviderSubscriptionResult, "status" | "cancelAtPeriodEnd">
) {
  if (action === "CANCEL") {
    return (
      result.cancelAtPeriodEnd ||
      result.status === "CANCELED" ||
      result.status === "ENDED"
    )
  }
  if (action === "RESUME") {
    return result.status === "ACTIVE" && !result.cancelAtPeriodEnd
  }
  return result.status === "ACTIVE"
}

export function providerPaymentMethodLifecycle(value: string) {
  const status = value.trim().toUpperCase().replace(/[.\s-]+/g, "_")
  if (!status) throw new ProviderLifecycleWebhookError("PAYMENT_METHOD_STATUS_MISSING")
  if (
    status === "DELETED" ||
    status.endsWith("_DELETED") ||
    status === "REMOVED" ||
    status.endsWith("_REMOVED")
  ) {
    return { status: "DELETED" as const, invalidatesAuthority: true }
  }
  if (status === "EXPIRED" || status.endsWith("_EXPIRED")) {
    return { status: "EXPIRED" as const, invalidatesAuthority: true }
  }
  if (
    status === "REVOKED" ||
    status.endsWith("_REVOKED") ||
    status === "DETACHED" ||
    status.endsWith("_DETACHED") ||
    status === "DISABLED" ||
    status.endsWith("_DISABLED") ||
    status === "INACTIVE"
  ) {
    return { status: "REVOKED" as const, invalidatesAuthority: true }
  }
  if (
    status === "ACTIVE" ||
    status === "VERIFIED" ||
    status === "SUCCEEDED" ||
    status === "UPDATED"
  ) {
    return { status: "ACTIVE" as const, invalidatesAuthority: false }
  }
  throw new ProviderLifecycleWebhookError("PAYMENT_METHOD_STATUS_UNSUPPORTED")
}

/**
 * Reads only the normalized, signature-verified inbox envelope. It is used as
 * a durable tombstone when a provider deleted/revoked a method before CURRENT
 * managed to persist the customer's saved-payment consent.
 */
export function providerPaymentMethodWebhookInvalidatesAuthority(input: {
  payload: unknown
  eventType: string
  externalPaymentMethodId: string
}) {
  if (!input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) {
    return false
  }
  const current = (input.payload as Record<string, unknown>)._current
  if (!current || typeof current !== "object" || Array.isArray(current)) {
    return false
  }
  const normalized = current as Record<string, unknown>
  if (
    normalized.version !== 1 ||
    normalized.resourceType !== "PAYMENT_METHOD" ||
    normalized.resourceId !== input.externalPaymentMethodId
  ) {
    return false
  }
  const status =
    typeof normalized.normalizedStatus === "string" &&
    normalized.normalizedStatus.trim()
      ? normalized.normalizedStatus
      : input.eventType
  try {
    return providerPaymentMethodLifecycle(status).invalidatesAuthority
  } catch {
    return false
  }
}
