export type MembershipArrangementCheckoutAccess =
  | "START"
  | "RESUME_CUSTOMER_ACTION"
  | "WAIT_FOR_REVIEW"
  | "CLOSED"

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
