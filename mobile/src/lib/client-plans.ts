import type { MobileClientPlan } from "../types/mobile"

export function planCadenceLabel(plan: MobileClientPlan) {
  if (plan.failedBillingAt || plan.billingFailureMessage) return "Payment needs attention"
  if (plan.kind === "MEMBERSHIP") {
    const interval = plan.billingInterval?.toLowerCase() || "billing period"
    const count = Math.max(1, plan.billingIntervalCount || 1)
    return plan.status === "active" ? `Renews every ${count === 1 ? interval : count + " " + interval + "s"}` : "Membership ending"
  }
  if (plan.kind === "WEEKLY") return "Renews every week"
  if (plan.autoRenew) return "Auto-renews when credits run out"
  return "One-off class pack"
}

export function planCreditLabel(plan: MobileClientPlan) {
  if (typeof plan.remainingCredits === "number") {
    return typeof plan.currentIntervalCreditAllowance === "number"
      ? `${plan.remainingCredits} of ${plan.currentIntervalCreditAllowance} credits remaining`
      : `${plan.remainingCredits} credits remaining`
  }
  const allowance = plan.creditsPerInterval ?? plan.creditsPerRenewal
  return typeof allowance === "number" ? `${allowance} credits per cycle` : null
}

export function planCancellationText(plan: MobileClientPlan) {
  return plan.kind === "MEMBERSHIP" || plan.kind === "WEEKLY"
    ? "This keeps the current billing period active, then stops future membership charges."
    : "This stops future pack renewals. Any credits already on your account stay available."
}
