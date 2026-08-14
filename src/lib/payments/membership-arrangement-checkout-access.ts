export type MembershipArrangementCheckoutAccess =
  | "START"
  | "RESUME_CUSTOMER_ACTION"
  | "WAIT_FOR_REVIEW"
  | "CLOSED"

export type MembershipArrangementAbandonmentStatus =
  | "CANCELLED"
  | "EXPIRED"
  | null

/**
 * Hidden form state must never change the amount shown or submitted for a
 * plain membership restart. The server still validates the same invariant.
 */
export function membershipArrangementHistoricAmountForAction(input: {
  action: string
  enteredAmountMinor: number
}) {
  if (input.action === "RESTART_MEMBERSHIP") return 0
  if (!Number.isSafeInteger(input.enteredAmountMinor)) return 0
  return Math.max(0, input.enteredAmountMinor)
}

/**
 * Only our explicit, durable checkout-abandonment records may close a
 * membership arrangement. Failed, ambiguous or provider-processing payments
 * remain in manual review and can never be made repayable by this helper.
 */
export function membershipArrangementStatusAfterCheckoutAbandonment(input: {
  operationStatus: string
  lastErrorCode: string | null
  paymentId: string | null
}): MembershipArrangementAbandonmentStatus {
  if (input.operationStatus !== "CANCELED" || !input.paymentId) return null
  if (input.lastErrorCode === "CLIENT_ABANDONED_CHECKOUT") return "CANCELLED"
  if (input.lastErrorCode === "CHECKOUT_EXPIRED") return "EXPIRED"
  return null
}

/**
 * Keep the public page and checkout endpoint on the same fail-closed rule.
 * A PROCESSING arrangement may only be resumed when the durable provider
 * operation explicitly says the customer still has an action to complete.
 * IN_PROGRESS and OUTCOME_UNKNOWN must never be replayed by the customer.
 */
export function membershipArrangementCheckoutAccess(input: {
  arrangementStatus: string
  paymentStatus: string | null
  paymentOperationStatus: string | null
}): MembershipArrangementCheckoutAccess {
  if (input.arrangementStatus === "READY" || input.arrangementStatus === "OPENED") {
    return "START"
  }
  if (input.arrangementStatus !== "PROCESSING") return "CLOSED"
  if (
    input.paymentStatus !== "SUCCEEDED" &&
    input.paymentOperationStatus === "REQUIRES_ACTION"
  ) {
    return "RESUME_CUSTOMER_ACTION"
  }
  return "WAIT_FOR_REVIEW"
}
