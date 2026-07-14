import { requestPaymentRefund } from "./payment-refund-service"

export const PAYMENT_REFUND_SOURCE_RYFT_REBILLING_CANCELLATION =
  "RYFT_REBILLING_CANCELLATION_RACE" as const

type BookingPlanRenewalState = {
  kind: string
  status: string
  autoRenew: boolean
  cancelledAt: Date | null
}

type VaultSubscriberRenewalState = {
  status: string
  billingInProgress: boolean
  currentPeriodEnd: Date
}

type VaultEnrollmentRenewalState = {
  status: string
  subscriptionStatus: string | null
  billingInProgress: boolean
  nextBillingDate: Date | null
}

export function isBookingPlanRenewalAuthorized(
  plan: BookingPlanRenewalState,
  expectedKind: "PACK" | "MEMBERSHIP"
) {
  return (
    plan.kind === expectedKind &&
    plan.status === "billing" &&
    plan.autoRenew &&
    plan.cancelledAt === null
  )
}

export function isVaultSubscriberRenewalAuthorized(
  subscriber: VaultSubscriberRenewalState,
  expectedPeriodStart: Date
) {
  return (
    subscriber.status !== "cancelled" &&
    subscriber.billingInProgress &&
    subscriber.currentPeriodEnd.getTime() === expectedPeriodStart.getTime()
  )
}

export function isVaultEnrollmentRenewalAuthorized(
  enrollment: VaultEnrollmentRenewalState,
  expectedPeriodStart: Date
) {
  return (
    enrollment.status === "ACTIVE" &&
    enrollment.subscriptionStatus !== "cancelled" &&
    enrollment.billingInProgress &&
    enrollment.nextBillingDate?.getTime() === expectedPeriodStart.getTime()
  )
}

export function buildRyftRebillingCancellationRefundOperationKey(input: {
  entitlementType: "booking-plan" | "vault-subscriber" | "vault-enrollment"
  entitlementId: string
  cycleKey: string
}) {
  return `ryft-rebilling-cancellation:${input.entitlementType}:${input.entitlementId}:${input.cycleKey}`
}

/**
 * A provider capture that loses the entitlement settlement race must never be
 * converted into access. Reserve and execute one stable full-refund operation;
 * ambiguous provider responses remain durably reserved for webhook recovery.
 */
export async function refundCapturedRyftRebillingPayment(input: {
  paymentId: string
  amountMinor: number
  entitlementType: "booking-plan" | "vault-subscriber" | "vault-enrollment"
  entitlementId: string
  cycleKey: string
  reason: string
}) {
  return requestPaymentRefund({
    paymentId: input.paymentId,
    amountMinor: input.amountMinor,
    operationKey: buildRyftRebillingCancellationRefundOperationKey(input),
    source: PAYMENT_REFUND_SOURCE_RYFT_REBILLING_CANCELLATION,
    reason: input.reason,
  })
}
