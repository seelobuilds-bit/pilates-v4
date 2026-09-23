export const MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS = 3
export const MEMBERSHIP_BILLING_MAX_RETRIES = 2
export const MEMBERSHIP_RETRY_WINDOW_HOURS = 24

export const MEMBERSHIP_RETRY_OFFSETS_DAYS = {
  2: 3,
  3: 5,
} as const

export type MembershipBillingAttemptNumber = 1 | 2 | 3
export type MembershipFailureBucket = "BLOCKED" | "PERMANENT" | "SOFT"
export type MembershipRetryDecision =
  | "MANUAL_REVIEW_REQUIRED"
  | "PAYMENT_METHOD_REQUIRED"
  | "AUTHENTICATION_REQUIRED"
  | "RETRY_SCHEDULED"
  | "SUBSCRIPTION_PAUSED"
  | "RETRY_WINDOW_SKIPPED"

const BLOCKED_DECLINE_CODES = new Set([
  "fraudulent",
  "merchant_blacklist",
  "lost_card",
  "stolen_card",
  "pickup_card",
  "restricted_card",
  "revocation_of_authorization",
  "revocation_of_all_authorizations",
  "stop_payment_order",
  // Revolut/Square/Mollie equivalents of the same blocked card states.
  "pick_up_card",
  "capture_card",
  "possible_fraud",
  "high_risk",
  // Account/request failures are definitely not charges, but retrying every
  // member will not repair a disconnected or misconfigured studio account.
  "provider_request_rejected",
  "authentication_failure",
  "not_authorized",
  "unauthorized",
  "forbidden",
  "invalid_request",
  "unprocessable_entity",
  "card_processing_not_enabled",
  "merchant_profile_restricted",
  "invalid_location",
  // Stripe documents this risk level as a blocked payment that should not be
  // retried without a studio review, even when no decline_code is present.
  "highest_risk_level",
])

const PERMANENT_DECLINE_CODES = new Set([
  "invalid_account",
  "no_account",
  "account_closed",
  "expired_card",
  "incorrect_number",
  "invalid_number",
  "incorrect_cvc",
  "invalid_cvc",
  "invalid_expiry_month",
  "invalid_expiry_year",
  "card_not_supported",
  "currency_not_supported",
  "pin_try_exceeded",
  "authentication_required",
  "authentication_not_handled",
  // Stripe documents transaction_not_allowed as a hard decline. Treating it
  // as permanent is safer than the source specification's soft-retry mapping.
  "transaction_not_allowed",
  "transaction_not_allowed_for_cardholder",
  "card_expired",
  "invalid_card_number",
  "invalid_card_holder_name",
  "invalid_card_type",
  "inactive_card",
  "authentication_failed",
  "card_declined_verification_required",
  "card_not_supported",
  "cvv_failure",
  "expiration_failure",
  "invalid_card",
  "invalid_card_data",
  "invalid_expiration",
  "invalid_expiration_date",
  "invalid_expiration_year",
  "pan_failure",
  "invalid_mandate",
  "mandate_invalid",
  "mandate_revoked",
  "payer_action_required",
  "three_d_secure_authentication_failed",
  "payment_source_info_cannot_be_verified",
])

const SOFT_DECLINE_CODES = new Set([
  "insufficient_funds",
  "generic_decline",
  "do_not_honor",
  "try_again_later",
  "processing_error",
  "issuer_not_available",
  "approve_with_id",
  "reenter_transaction",
  "service_not_allowed",
  "card_velocity_exceeded",
  "do_not_honour",
  "refused_by_issuer",
  "card_declined",
  "technical_error",
  "temporary_error",
  "transaction_limit",
  "payment_denied",
  "instrument_declined",
])

function normalizeProviderValue(value: string | null | undefined) {
  const normalized = value?.trim().toLowerCase()
  return normalized || null
}

// Failures about the studio's own payment account, not the member's card. When
// one of these happens every member fails at once, so it is the studio's
// problem to fix and must never be treated as a member who stopped paying.
const STUDIO_ACCOUNT_FAILURE_CODES = new Set([
  "provider_request_rejected",
  "authentication_failure",
  "not_authorized",
  "unauthorized",
  "forbidden",
  "invalid_request",
  "unprocessable_entity",
  "card_processing_not_enabled",
  "merchant_profile_restricted",
  "invalid_location",
])

/**
 * True when a renewal stopped for good because of the member's card (declined
 * after the retries, expired, needs a bank check, lost or stolen), so the
 * membership can end if they never fix it. False for studio account problems,
 * missing decline codes and anything still in progress.
 */
export function membershipRenewalFailureIsMemberSide(attempt: {
  status: string
  retryDecision: string | null
  errorCode: string | null
} | null) {
  if (!attempt || !["FAILED", "SKIPPED"].includes(attempt.status)) return false
  if (
    attempt.retryDecision === "SUBSCRIPTION_PAUSED" ||
    attempt.retryDecision === "PAYMENT_METHOD_REQUIRED" ||
    attempt.retryDecision === "AUTHENTICATION_REQUIRED"
  ) {
    return true
  }
  const code = normalizeProviderValue(attempt.errorCode)
  return (
    attempt.retryDecision === "MANUAL_REVIEW_REQUIRED" &&
    code !== null &&
    !STUDIO_ACCOUNT_FAILURE_CODES.has(code)
  )
}

export type MembershipFailureClassification = {
  bucket: MembershipFailureBucket
  declineCode: string | null
  errorCode: string | null
  outcomeType: string | null
  unrecognizedCode: boolean
  decision:
    | "MANUAL_REVIEW_REQUIRED"
    | "PAYMENT_METHOD_REQUIRED"
    | "AUTHENTICATION_REQUIRED"
    | "RETRY_SCHEDULED"
}

export function classifyMembershipPaymentFailure(input: {
  declineCode?: string | null
  errorCode?: string | null
  outcomeType?: string | null
  warn?: (message: string, context: Record<string, string | null>) => void
}): MembershipFailureClassification {
  const declineCode = normalizeProviderValue(input.declineCode)
  const errorCode = normalizeProviderValue(input.errorCode)
  const outcomeType = normalizeProviderValue(input.outcomeType)
  const providerCode = declineCode || errorCode

  if (outcomeType === "blocked" || (providerCode && BLOCKED_DECLINE_CODES.has(providerCode))) {
    return {
      bucket: "BLOCKED",
      declineCode,
      errorCode,
      outcomeType,
      unrecognizedCode: false,
      decision: "MANUAL_REVIEW_REQUIRED",
    }
  }

  if (providerCode && PERMANENT_DECLINE_CODES.has(providerCode)) {
    const authenticationFailure = new Set([
      "authentication_required",
      "authentication_not_handled",
      "payer_action_required",
      "three_d_secure_authentication_failed",
    ]).has(providerCode)
    return {
      bucket: "PERMANENT",
      declineCode,
      errorCode,
      outcomeType,
      unrecognizedCode: false,
      decision: authenticationFailure ? "AUTHENTICATION_REQUIRED" : "PAYMENT_METHOD_REQUIRED",
    }
  }

  const recognizedSoftCode = Boolean(
    providerCode && SOFT_DECLINE_CODES.has(providerCode)
  )
  if (!recognizedSoftCode) {
    input.warn?.("Unrecognized or missing membership decline code; stopping automatic retries for manual review.", {
      declineCode,
      errorCode,
      outcomeType,
    })
    return {
      bucket: "BLOCKED",
      declineCode,
      errorCode,
      outcomeType,
      unrecognizedCode: true,
      decision: "MANUAL_REVIEW_REQUIRED",
    }
  }
  return {
    bucket: "SOFT",
    declineCode,
    errorCode,
    outcomeType,
    unrecognizedCode: false,
    decision: "RETRY_SCHEDULED",
  }
}

function addUtcDays(value: Date, days: number) {
  return new Date(value.getTime() + days * 24 * 60 * 60 * 1000)
}

export function membershipRetryScheduledAt(
  originalFailureAt: Date,
  attemptNumber: 2 | 3
) {
  return addUtcDays(originalFailureAt, MEMBERSHIP_RETRY_OFFSETS_DAYS[attemptNumber])
}

export function membershipRetryWindow(input: {
  originalFailureAt: Date
  attemptNumber: 2 | 3
}) {
  const opensAt = membershipRetryScheduledAt(input.originalFailureAt, input.attemptNumber)
  return {
    opensAt,
    closesAt: new Date(opensAt.getTime() + MEMBERSHIP_RETRY_WINDOW_HOURS * 60 * 60 * 1000),
  }
}

export function resolveMembershipBillingPeriodEnd(input: {
  billingPeriodStart: Date
  billingInterval?: string | null
  billingIntervalCount?: number | null
  fallbackEnd?: Date | null
}) {
  const intervalCount = Number(input.billingIntervalCount)
  if (
    input.billingInterval &&
    Number.isFinite(intervalCount) &&
    intervalCount > 0
  ) {
    const next = new Date(input.billingPeriodStart)
    const normalizedCount = Math.round(intervalCount)
    if (input.billingInterval === "month") {
      next.setMonth(next.getMonth() + normalizedCount)
    } else {
      next.setDate(next.getDate() + normalizedCount * 7)
    }
    return next
  }

  if (input.fallbackEnd && input.fallbackEnd > input.billingPeriodStart) {
    return input.fallbackEnd
  }
  return null
}

export type MembershipRetrySweep =
  | {
      kind: "WAIT"
      attemptNumber: 2 | 3
      scheduledAt: Date
      skippedAttemptNumbers: Array<2 | 3>
    }
  | {
      kind: "DUE"
      attemptNumber: 2 | 3
      scheduledAt: Date
      skippedAttemptNumbers: Array<2 | 3>
    }
  | {
      kind: "EXHAUSTED"
      skippedAttemptNumbers: Array<2 | 3>
    }

export function resolveMembershipRetrySweep(input: {
  originalFailureAt: Date
  completedAttemptNumbers: number[]
  now: Date
}): MembershipRetrySweep {
  const completed = new Set(input.completedAttemptNumbers)
  const skippedAttemptNumbers: Array<2 | 3> = []

  for (const attemptNumber of [2, 3] as const) {
    if (completed.has(attemptNumber)) continue
    const window = membershipRetryWindow({
      originalFailureAt: input.originalFailureAt,
      attemptNumber,
    })
    if (input.now < window.opensAt) {
      return {
        kind: "WAIT",
        attemptNumber,
        scheduledAt: window.opensAt,
        skippedAttemptNumbers,
      }
    }
    if (input.now < window.closesAt) {
      return {
        kind: "DUE",
        attemptNumber,
        scheduledAt: window.opensAt,
        skippedAttemptNumbers,
      }
    }
    skippedAttemptNumbers.push(attemptNumber)
  }

  return { kind: "EXHAUSTED", skippedAttemptNumbers }
}

export function decideMembershipFailureAction(input: {
  classification: MembershipFailureClassification
  attemptNumber: MembershipBillingAttemptNumber
  originalFailureAt: Date
}) {
  if (input.classification.bucket !== "SOFT") {
    return {
      decision: input.classification.decision,
      nextRetryAt: null,
    }
  }
  if (input.attemptNumber >= MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS) {
    return {
      decision: "SUBSCRIPTION_PAUSED" as const,
      nextRetryAt: null,
    }
  }
  const nextAttemptNumber = (input.attemptNumber + 1) as 2 | 3
  return {
    decision: "RETRY_SCHEDULED" as const,
    nextRetryAt: membershipRetryScheduledAt(input.originalFailureAt, nextAttemptNumber),
  }
}
