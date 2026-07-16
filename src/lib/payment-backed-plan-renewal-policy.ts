import {
  normalizeStripeProcessor,
  STRIPE_PROCESSOR_BACKUP,
  type StripeProcessor,
} from "./stripe-payment-processor"

export const BACKUP_ONE_TIME_PLAN_SOURCE = "backup_stripe_one_time"
export const BACKUP_ONE_TIME_PLAN_MESSAGE =
  "Temporary backup Stripe purchases are one-time and never renew automatically."

export function resolvePaymentBackedPlanRenewalPolicy(input: {
  stripeProcessor?: StripeProcessor | null
  kind: "PACK" | "MEMBERSHIP"
  nextChargeAt: Date | null
}) {
  const stripeProcessor = normalizeStripeProcessor(input.stripeProcessor)
  const isEmergencyBackup = stripeProcessor === STRIPE_PROCESSOR_BACKUP
  return {
    stripeProcessor,
    isEmergencyBackup,
    status:
      isEmergencyBackup && input.kind === "MEMBERSHIP"
        ? ("ending" as const)
        : ("active" as const),
    autoRenew: !isEmergencyBackup,
    nextChargeAt: isEmergencyBackup ? null : input.nextChargeAt,
    source: isEmergencyBackup ? BACKUP_ONE_TIME_PLAN_SOURCE : undefined,
  }
}
