// Plain-words view of a membership renewal that did not go through, for the
// studio's client page. Pure, so the regression test can pin the wording.

export const MEMBERSHIP_RENEWAL_MAX_TRIES = 3

const REASONS: Array<[readonly string[], string]> = [
  [["insufficient_funds"], "not enough funds on the card"],
  [["expired_card", "expiration_failure", "invalid_expiration", "invalid_expiration_date", "invalid_expiration_year"], "the card has expired"],
  [["lost_card", "stolen_card", "pickup_card", "restricted_card", "card_not_supported"], "the card can't be used any more"],
  [
    ["authentication_required", "authentication_not_handled", "payer_action_required", "three_d_secure_authentication_failed"],
    "the bank wants the member to confirm the payment",
  ],
  [["incorrect_cvc", "incorrect_number", "invalid_card", "invalid_card_data", "cvv_failure", "pan_failure", "invalid_cvc", "invalid_number"], "the card details are no longer valid"],
  [
    ["processing_error", "try_again_later", "issuer_not_available", "temporary_error", "technical_error", "reenter_transaction"],
    "a temporary problem at the bank",
  ],
  [
    ["card_declined", "generic_decline", "do_not_honor", "do_not_honour", "refused_by_issuer", "payment_denied", "instrument_declined", "transaction_limit", "card_velocity_exceeded", "service_not_allowed", "approve_with_id"],
    "the bank declined it",
  ],
]

export function plainRenewalDeclineReason(codes: Array<string | null | undefined>, fallbackMessage?: string | null) {
  for (const raw of codes) {
    const code = raw?.trim().toLowerCase()
    if (!code) continue
    for (const [matches, reason] of REASONS) {
      if (matches.includes(code)) return reason
    }
  }
  const message = fallbackMessage?.trim()
  if (!message) return "the payment was declined"
  // Drop the technical retry schedule the renewal lane appends.
  return message.replace(/\s*(Retry \d+ of \d+ is scheduled for|Automatic retrying has stopped;).*$/i, "").replace(/\.$/, "")
}

export type MembershipRenewalRetryKind =
  | "none"
  | "retry_scheduled"
  | "card_needed"
  | "bank_check_needed"
  | "studio_review"
  | "stopped_after_retries"
  | "processing"

export function membershipRenewalRetryKind(planStatus: string): MembershipRenewalRetryKind {
  switch (planStatus) {
    case "pending_payment":
      return "retry_scheduled"
    case "payment_method_required":
      return "card_needed"
    case "authentication_required":
      return "bank_check_needed"
    case "manual_review":
      return "studio_review"
    case "paused":
      return "stopped_after_retries"
    case "billing":
      return "processing"
    default:
      return "none"
  }
}

/**
 * Whether staff may bring the next automatic try forward to now. Only a try
 * that is already planned for this period can be moved, so staff never add a
 * try the retry rules did not allow, and never while a payment link for the
 * same membership is open (paying that link replaces this membership).
 */
export function membershipRenewalRetryNowBlockedReason(input: {
  planStatus: string
  autoRenew: boolean
  hasActiveScheduledAgreement: boolean
  scheduledAttempt: { scheduledFor: Date; attemptNumber: number } | null
  planNextChargeAt: Date | null
  processingAttempt: boolean
  paymentLinkOpen: boolean
  renewalsRunning: boolean
  now: Date
}): null | "not_waiting" | "no_saved_card" | "processing" | "payment_link_open" | "renewals_off" | "due_now" {
  if (input.planStatus !== "pending_payment" || !input.autoRenew || !input.scheduledAttempt) return "not_waiting"
  if (!input.hasActiveScheduledAgreement) return "no_saved_card"
  if (input.processingAttempt) return "processing"
  if (input.paymentLinkOpen) return "payment_link_open"
  if (!input.renewalsRunning) return "renewals_off"
  if (
    input.planNextChargeAt?.getTime() !== input.scheduledAttempt.scheduledFor.getTime() ||
    input.scheduledAttempt.scheduledFor.getTime() <= input.now.getTime()
  ) {
    // Already due: the automatic run takes it within minutes.
    return "due_now"
  }
  return null
}
