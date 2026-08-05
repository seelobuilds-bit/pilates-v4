import type { PaymentProviderName, ProviderPaymentResult } from "./provider-types"
import {
  classifyMembershipPaymentFailure,
  decideMembershipFailureAction,
  MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
  MEMBERSHIP_RETRY_WINDOW_HOURS,
  type MembershipBillingAttemptNumber,
} from "../membership-dunning"

export class ProviderRecurringBillingSafetyError extends Error {
  readonly code = "PROVIDER_RECURRING_BILLING_UNSAFE"

  constructor(message: string) {
    super(message)
    this.name = "ProviderRecurringBillingSafetyError"
  }
}

const MEMBERSHIP_RENEWAL_CANCELLATION_BLOCKING_STATUSES = new Set([
  "IN_PROGRESS",
  "REQUIRES_ACTION",
  "OUTCOME_UNKNOWN",
])

/**
 * Once a saved-method renewal reaches the provider-write boundary, a local
 * cancellation must not claim that no payment is in flight. A RESERVED or
 * RETRYABLE_FAILED operation is still before that boundary: cancellation may
 * win the plan lock and the worker will then close that operation without a
 * provider call.
 */
export function providerMembershipRenewalBlocksCancellation(status: string) {
  return MEMBERSHIP_RENEWAL_CANCELLATION_BLOCKING_STATUSES.has(status)
}

export type StoredPaymentConsentEvidence = Readonly<{
  version: number
  source: string
  termsTextHash: string
  consentedAt: Date
  termsUrl?: string | null
}>

export function assertStoredPaymentConsent(
  consent: StoredPaymentConsentEvidence,
  now = new Date()
) {
  if (!Number.isSafeInteger(consent.version) || consent.version < 1) {
    throw new ProviderRecurringBillingSafetyError("Consent version is invalid")
  }
  if (!consent.source.trim() || consent.source.length > 100) {
    throw new ProviderRecurringBillingSafetyError("Consent source is invalid")
  }
  if (!/^[a-f0-9]{64}$/.test(consent.termsTextHash)) {
    throw new ProviderRecurringBillingSafetyError("Consent terms hash is invalid")
  }
  if (
    Number.isNaN(consent.consentedAt.getTime()) ||
    consent.consentedAt.getTime() > now.getTime()
  ) {
    throw new ProviderRecurringBillingSafetyError("Consent timestamp is invalid")
  }
  if (consent.termsUrl) {
    let parsed: URL
    try {
      parsed = new URL(consent.termsUrl)
    } catch {
      throw new ProviderRecurringBillingSafetyError("Consent terms URL is invalid")
    }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      throw new ProviderRecurringBillingSafetyError("Consent terms URL must be HTTPS")
    }
  }
  return consent
}

export function assertRecurringAgreementShape(input: {
  billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
  providerAccountId: string
  providerCustomerRefId: string
  providerPaymentMethodRefId: string | null
  storedPaymentMandateId: string | null
  externalSubscriptionId: string | null
}) {
  if (!input.providerAccountId || !input.providerCustomerRefId) {
    throw new ProviderRecurringBillingSafetyError("Provider account and customer are required")
  }
  if (!input.providerPaymentMethodRefId || !input.storedPaymentMandateId) {
    throw new ProviderRecurringBillingSafetyError(
      "A reusable payment method with explicit recurring consent is required"
    )
  }
  if (input.billingMode === "CURRENT_SCHEDULED" && input.externalSubscriptionId) {
    throw new ProviderRecurringBillingSafetyError(
      "Current-scheduled billing cannot claim a provider-managed subscription"
    )
  }
  if (input.billingMode === "PROVIDER_MANAGED" && !input.externalSubscriptionId) {
    throw new ProviderRecurringBillingSafetyError(
      "Provider-managed billing requires a verified external subscription"
    )
  }
  return input
}

export type RecurringAgreementParentActivationInput =
  | Readonly<{
      kind: "CLIENT_BOOKING_PLAN"
      status: string
      autoRenew: boolean
      source: string | null
      stripeProcessor: string
      stripeSubscriptionId: string | null
      stripeConnectedAccountId: string | null
      canceledAt: Date | null
      activationIntentOwned: boolean
      intendedProviderAccountId: string | null
      expectedProviderAccountId: string
    }>
  | Readonly<{
      kind: "VAULT_SUBSCRIBER"
      status: string
      stripeProcessor: string
      stripeConnectedAccountId: string | null
      canceledAt: Date | null
      currentPeriodEnd: Date
      expectedProviderAccountId: string
      now: Date
    }>

/**
 * A successful checkout can finish after the customer has already cancelled
 * its pending local parent. The parent row lock serializes those operations;
 * this decision is the mandatory re-check after that lock and before an
 * agreement may be created or reactivated.
 */
export function recurringAgreementParentAllowsActivation(
  input: RecurringAgreementParentActivationInput
) {
  if (input.kind === "CLIENT_BOOKING_PLAN") {
    if (
      input.stripeProcessor !== "PROVIDER_NEUTRAL" ||
      input.stripeSubscriptionId !== null ||
      input.stripeConnectedAccountId !== null ||
      input.canceledAt !== null ||
      !input.activationIntentOwned ||
      input.intendedProviderAccountId !== input.expectedProviderAccountId
    ) {
      return false
    }
    return (
      (input.status === "pending_payment" &&
        !input.autoRenew &&
        input.source === "provider_neutral_setup") ||
      (input.status === "active" &&
        input.autoRenew &&
        input.source === "provider_neutral")
    )
  }

  return (
    input.stripeProcessor === "PROVIDER_NEUTRAL" &&
    input.stripeConnectedAccountId === input.expectedProviderAccountId &&
    input.canceledAt === null &&
    input.currentPeriodEnd > input.now &&
    (input.status === "pending_payment" || input.status === "active")
  )
}

export function assertProviderNeutralRenewalIsDue(input: {
  agreementStatus: string
  agreementMode: string
  agreementEffectiveFrom: Date | null
  planAutoRenew: boolean
  planStatus: string
  planNextChargeAt: Date | null
  expectedPeriodStart: Date
  billingAttemptNumber?: number
  billingAttemptScheduledFor?: Date | null
  now?: Date
  initialDueWindowHours?: number
  retryWindowHours?: number
}) {
  const now = input.now || new Date()
  const windowHours = input.initialDueWindowHours ?? 24
  const attemptNumber = input.billingAttemptNumber ?? 1
  if (input.agreementStatus !== "ACTIVE" || input.agreementMode !== "CURRENT_SCHEDULED") {
    throw new ProviderRecurringBillingSafetyError(
      "Only an active Current-scheduled agreement can be charged internally"
    )
  }
  if (!input.planAutoRenew || !new Set(["active", "pending_payment", "billing"]).has(input.planStatus)) {
    throw new ProviderRecurringBillingSafetyError("Membership is not eligible for renewal")
  }
  if (
    !input.agreementEffectiveFrom ||
    input.agreementEffectiveFrom.getTime() > input.expectedPeriodStart.getTime()
  ) {
    throw new ProviderRecurringBillingSafetyError(
      "The recurring agreement was not effective for this billing period"
    )
  }
  if (
    !Number.isSafeInteger(attemptNumber) ||
    attemptNumber < 1 ||
    attemptNumber > MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS
  ) {
    throw new ProviderRecurringBillingSafetyError("Renewal attempt number is invalid")
  }

  const dueAt =
    attemptNumber === 1
      ? input.expectedPeriodStart
      : input.billingAttemptScheduledFor
  if (!dueAt || Number.isNaN(dueAt.getTime())) {
    throw new ProviderRecurringBillingSafetyError("Renewal attempt schedule is invalid")
  }
  if (
    !input.planNextChargeAt ||
    input.planNextChargeAt.getTime() !== dueAt.getTime()
  ) {
    throw new ProviderRecurringBillingSafetyError("Billing attempt does not match the membership")
  }
  const allowedWindowHours =
    attemptNumber === 1
      ? windowHours
      : input.retryWindowHours ?? MEMBERSHIP_RETRY_WINDOW_HOURS
  const age = now.getTime() - dueAt.getTime()
  if (age < 0 || age > allowedWindowHours * 60 * 60 * 1000) {
    throw new ProviderRecurringBillingSafetyError(
      attemptNumber === 1
        ? "Old or future billing periods require manual reconciliation"
        : "Retry is outside its permitted billing window"
    )
  }
  return input
}

export function planProviderNeutralMembershipFailure(input: {
  attemptNumber: number
  originalFailureAt: Date
  failureCode?: string | null
  outcomeType?: string | null
}) {
  if (
    !Number.isSafeInteger(input.attemptNumber) ||
    input.attemptNumber < 1 ||
    input.attemptNumber > MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS ||
    Number.isNaN(input.originalFailureAt.getTime())
  ) {
    throw new ProviderRecurringBillingSafetyError(
      "Membership failure retry input is invalid"
    )
  }
  const classification = classifyMembershipPaymentFailure({
    errorCode: input.failureCode,
    outcomeType: input.outcomeType,
  })
  const action = decideMembershipFailureAction({
    classification,
    attemptNumber: input.attemptNumber as MembershipBillingAttemptNumber,
    originalFailureAt: input.originalFailureAt,
  })
  return {
    classification,
    action,
    nextAttemptNumber:
      action.nextRetryAt === null
        ? null
        : ((input.attemptNumber + 1) as 2 | 3 | 4),
  }
}

export function assertSavedMethodChargeResult(input: {
  result: ProviderPaymentResult
  provider: PaymentProviderName
  accountScopeId: string
  amountMinor: number
  currency: string
}) {
  if (
    input.result.provider !== input.provider ||
    input.result.accountScopeId !== input.accountScopeId ||
    input.result.amountMinor !== input.amountMinor ||
    input.result.currency.toLowerCase() !== input.currency.toLowerCase() ||
    !input.result.providerPaymentId
  ) {
    throw new ProviderRecurringBillingSafetyError(
      "Provider renewal identity does not match the reserved payment"
    )
  }
  return input.result
}

export function providerRenewalStatus(status: ProviderPaymentResult["status"]) {
  switch (status) {
    case "SUCCEEDED":
      return { operation: "SUCCEEDED", payment: "SUCCEEDED", retry: false } as const
    case "PROCESSING":
      return { operation: "OUTCOME_UNKNOWN", payment: "PROCESSING", retry: false } as const
    case "REQUIRES_ACTION":
      return { operation: "REQUIRES_ACTION", payment: "PROCESSING", retry: false } as const
    case "FAILED":
      return { operation: "TERMINAL_FAILED", payment: "FAILED", retry: false } as const
    case "CANCELED":
      return { operation: "CANCELED", payment: "FAILED", retry: false } as const
  }
}
