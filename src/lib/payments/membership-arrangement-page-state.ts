import { membershipArrangementCheckoutAccess } from "@/lib/payments/membership-arrangement-checkout-access"

// What a membership payment link page shows (RRF-048). Worked out from the real
// payment, the expiry date and the member's memberships, not the stored status
// alone, so a link never asks for money it shouldn't. Only "ready" shows the
// pay button, and "resume" only lets the customer finish a payment the bank is
// already waiting on.

export type MembershipArrangementPageState =
  | "ready"
  | "resume"
  | "confirming"
  | "paid_setup_needed"
  | "paid"
  | "closed"
  | "review"
  | "expired"
  | "replaced"
  | "already_member"
  | "membership_changed"
  | "cancelled"

export function resolveMembershipArrangementPageState(input: {
  status: string
  expiresAt: Date
  now: Date
  paymentStatus: string | null
  paymentOperationStatus: string | null
  resultPlanStatus: string | null
  newerLinkExists: boolean
  competingMembershipExists: boolean
  existingPlanChanged: boolean
}): MembershipArrangementPageState {
  if (input.status === "COMPLETED") {
    return input.paymentStatus === "REFUNDED" || input.resultPlanStatus === "cancelled" ? "closed" : "paid"
  }
  if (input.status === "MANUAL_REVIEW") return "review"
  // Money was taken but the link didn't finish (for example a late payment on
  // an expired link): never say "no payment was taken" or offer to pay again.
  const paid = input.paymentStatus === "SUCCEEDED" || input.paymentStatus === "PARTIALLY_REFUNDED"
  if (paid && input.status !== "PROCESSING") return "review"
  if (input.status === "PROCESSING") {
    if (input.paymentStatus === "SUCCEEDED" && input.resultPlanStatus === "manual_review") return "paid_setup_needed"
    // Paid, and the membership was switched on by the renewal set-up repair
    // without the link itself being closed: the customer is sorted.
    if (input.paymentStatus === "SUCCEEDED" && input.resultPlanStatus === "active") return "paid"
    const access = membershipArrangementCheckoutAccess({
      arrangementStatus: input.status,
      paymentStatus: input.paymentStatus,
      paymentOperationStatus: input.paymentOperationStatus,
    })
    return access === "RESUME_CUSTOMER_ACTION" ? "resume" : "confirming"
  }
  const open = input.status === "READY" || input.status === "OPENED"
  const expired = input.status === "EXPIRED" || (open && input.expiresAt.getTime() <= input.now.getTime())
  if (input.newerLinkExists && (expired || input.status === "CANCELLED")) return "replaced"
  if (input.competingMembershipExists && (open || input.status === "CANCELLED" || expired)) return "already_member"
  if (expired) return "expired"
  if (input.status === "CANCELLED") return "cancelled"
  if (open && input.existingPlanChanged) return "membership_changed"
  if (open) return "ready"
  return "cancelled"
}

/** States where the link can no longer be paid and should be closed if it is still open. */
export function membershipArrangementStateClosesLink(state: MembershipArrangementPageState) {
  return state === "already_member" || state === "membership_changed"
}
