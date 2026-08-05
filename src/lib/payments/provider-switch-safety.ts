import type { PaymentProviderName } from "./provider-types"

export const PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY =
  "NEXT_ZERO_CREDIT_REFILL" as const

export function providerPackZeroCreditSwitchEvidence(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const metadata = value as Record<string, unknown>
  const recovery = metadata.paymentMethodRecovery
  if (!recovery || typeof recovery !== "object" || Array.isArray(recovery)) {
    return null
  }
  const record = recovery as Record<string, unknown>
  if (
    metadata.switchBoundary !== PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY ||
    metadata.switchBoundaryVersion !== 1 ||
    record.action !== "ACTIVATE_AT_BOUNDARY" ||
    record.effectiveAt !== null ||
    record.switchBoundary !== PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY ||
    record.noChargeCreated !== true ||
    typeof record.oldAgreementId !== "string" ||
    !record.oldAgreementId.trim() ||
    typeof record.setupPaymentOperationId !== "string" ||
    !record.setupPaymentOperationId.trim()
  ) {
    return null
  }
  return {
    oldAgreementId: record.oldAgreementId.trim(),
    setupPaymentOperationId: record.setupPaymentOperationId.trim(),
  }
}

export type ProviderIdentity = {
  provider: PaymentProviderName
  providerAccountId: string
}

export const PROVIDER_ACCOUNT_SETTLEMENT_TRANSITION_REASONS = [
  "NEW_PAYMENT_DETAILS_REQUIRED_FOR_PROVIDER_SWITCH",
  "LOCATION_PROVIDER_SWITCH_NEW_PAYMENT_DETAILS_REQUIRED",
  "PROVIDER_ACCOUNT_LOST",
] as const

export type ProviderAccountSettlementTransitionReason =
  (typeof PROVIDER_ACCOUNT_SETTLEMENT_TRANSITION_REASONS)[number]

/**
 * Identifies the exact local pause written when a studio stops or loses a
 * provider account. A late, already-successful payment still owns its paid
 * entitlement, but this marker must survive settlement so billing is not
 * silently reactivated against the unavailable account.
 */
export function providerAccountSettlementTransition(input: {
  agreementStatus: string
  agreementMetadata: unknown
}): ProviderAccountSettlementTransitionReason | null {
  if (
    !input.agreementMetadata ||
    typeof input.agreementMetadata !== "object" ||
    Array.isArray(input.agreementMetadata)
  ) {
    return null
  }
  const transition = (input.agreementMetadata as Record<string, unknown>)
    .providerTransition
  if (!transition || typeof transition !== "object" || Array.isArray(transition)) {
    return null
  }
  const reason = (transition as Record<string, unknown>).transitionReason
  if (
    (reason === "NEW_PAYMENT_DETAILS_REQUIRED_FOR_PROVIDER_SWITCH" ||
      reason ===
        "LOCATION_PROVIDER_SWITCH_NEW_PAYMENT_DETAILS_REQUIRED") &&
    input.agreementStatus === "PAUSED"
  ) {
    return reason
  }
  if (
    reason === "PROVIDER_ACCOUNT_LOST" &&
    input.agreementStatus === "BROKEN"
  ) {
    return reason
  }
  return null
}

export class ProviderSwitchSafetyError extends Error {
  readonly code = "PROVIDER_SWITCH_SAFETY_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "ProviderSwitchSafetyError"
  }
}

export function assertPinnedProviderIdentity(input: {
  original: ProviderIdentity
  attempted: ProviderIdentity
  operation: "PAYMENT" | "REFUND" | "DISPUTE" | "SUBSCRIPTION"
}) {
  if (
    input.original.provider !== input.attempted.provider ||
    input.original.providerAccountId !== input.attempted.providerAccountId
  ) {
    throw new ProviderSwitchSafetyError(
      `${input.operation} must remain on its original provider account`
    )
  }
  return input.original
}

export function assertPaymentOperationRetryIsSafe(input: {
  originalProviderAccountId: string
  retryProviderAccountId: string
  operationStatus: string
}) {
  if (input.originalProviderAccountId !== input.retryProviderAccountId) {
    throw new ProviderSwitchSafetyError(
      "A payment operation cannot be retried through a replacement provider account"
    )
  }
  if (input.operationStatus === "OUTCOME_UNKNOWN") {
    throw new ProviderSwitchSafetyError(
      "An ambiguous payment operation must be reconciled before another write"
    )
  }
}

export type BillingAgreementSwitchPlan = {
  oldAgreementAction: "KEEP_ACTIVE_UNTIL_BOUNDARY" | "SUPERSEDE_AT_BOUNDARY"
  newAgreementAction: "BLOCKED" | "ACTIVATE_AT_BOUNDARY"
  effectiveAt: Date | null
  reason: string | null
}

export function planBillingAgreementSwitch(input: {
  oldBillingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
  oldStatus: string
  currentPeriodEnd: Date | null
  newMandateStatus: string | null
  newAccountStatus: string
  now?: Date
}): BillingAgreementSwitchPlan {
  const now = input.now || new Date()
  if (input.newAccountStatus !== "ACTIVE") {
    return {
      oldAgreementAction: "KEEP_ACTIVE_UNTIL_BOUNDARY",
      newAgreementAction: "BLOCKED",
      effectiveAt: null,
      reason: "NEW_ACCOUNT_NOT_ACTIVE",
    }
  }
  if (input.newMandateStatus !== "ACTIVE") {
    return {
      oldAgreementAction: "KEEP_ACTIVE_UNTIL_BOUNDARY",
      newAgreementAction: "BLOCKED",
      effectiveAt: null,
      reason: "NEW_CUSTOMER_MANDATE_REQUIRED",
    }
  }
  if (!input.currentPeriodEnd || input.currentPeriodEnd.getTime() <= now.getTime()) {
    return {
      oldAgreementAction: "KEEP_ACTIVE_UNTIL_BOUNDARY",
      newAgreementAction: "BLOCKED",
      effectiveAt: null,
      reason: "BILLING_BOUNDARY_REQUIRES_RECONCILIATION",
    }
  }
  if (!new Set(["ACTIVE", "PAUSED"]).has(input.oldStatus)) {
    return {
      oldAgreementAction: "KEEP_ACTIVE_UNTIL_BOUNDARY",
      newAgreementAction: "BLOCKED",
      effectiveAt: null,
      reason: "OLD_AGREEMENT_STATE_REQUIRES_REVIEW",
    }
  }
  return {
    oldAgreementAction: "SUPERSEDE_AT_BOUNDARY",
    newAgreementAction: "ACTIVATE_AT_BOUNDARY",
    effectiveAt: new Date(input.currentPeriodEnd),
    reason: input.oldBillingMode === "PROVIDER_MANAGED"
      ? "CANCEL_OLD_PROVIDER_SUBSCRIPTION_AT_BOUNDARY"
      : null,
  }
}

export type AccountDeactivationBlockers = {
  activeRoutes: number
  inFlightOperations: number
  outcomeUnknownOperations: number
  activeBillingAgreements: number
  pendingRefunds: number
  openDisputes: number
  activeWebhookEndpoints: number
  activeSavedMethods: number
  activeMandates: number
}

export function assessProviderAccountDeactivation(blockers: AccountDeactivationBlockers) {
  for (const value of Object.values(blockers)) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new ProviderSwitchSafetyError("Account dependency counts are invalid")
    }
  }
  const blockingReasons = Object.entries(blockers)
    .filter(([, count]) => count > 0)
    .map(([reason]) => reason)
  return {
    canStopNewPayments: true,
    canDeleteAccount: false,
    canRevokeCredentials: blockingReasons.length === 0,
    blockingReasons,
  }
}

export function providerSwitchCreditPolicy() {
  return {
    retainExistingCredits: true as const,
    recreateCredits: false as const,
    preserveOriginalPaymentLineage: true as const,
    revokeOnlyAfterVerifiedRefundOrReversal: true as const,
  }
}
