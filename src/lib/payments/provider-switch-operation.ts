import type { PaymentProviderName } from "./provider-types"

export type ProviderAccountTransitionMode = "PLANNED_SWITCH" | "ACCOUNT_LOST"

export function storedProviderAccountTransitionMode(
  value: unknown
): ProviderAccountTransitionMode | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const transition = (value as Record<string, unknown>).providerTransition
  if (!transition || typeof transition !== "object" || Array.isArray(transition)) {
    return null
  }
  const mode = (transition as Record<string, unknown>).mode
  return mode === "PLANNED_SWITCH" || mode === "ACCOUNT_LOST" ? mode : null
}

export function providerAccountTransitionExecutionKind(input: {
  accountStatus: string
  existingMode: ProviderAccountTransitionMode | null
  requestedMode: ProviderAccountTransitionMode
}) {
  if (input.accountStatus !== "DISABLED") return "APPLY" as const
  if (!input.existingMode) return "REPAIR_PARTIAL_DISABLE" as const
  if (input.existingMode === input.requestedMode) return "REPLAY" as const
  if (
    input.existingMode === "PLANNED_SWITCH" &&
    input.requestedMode === "ACCOUNT_LOST"
  ) {
    return "ESCALATE_TO_ACCOUNT_LOST" as const
  }
  return "REFUSE_ACCOUNT_LOST_DOWNGRADE" as const
}

export type ProviderAccountTransitionSnapshot = Readonly<{
  provider: PaymentProviderName
  providerAccountId: string
  activeRoutes: number
  inFlightOperations: number
  outcomeUnknownOperations: number
  currentScheduledAgreements: number
  providerManagedAgreements: number
  activeSavedMethods: number
  activeMandates: number
  affectedMemberships: number
  affectedVaultSubscriptions: number
}>

export function buildProviderAccountTransitionPlan(input: {
  mode: ProviderAccountTransitionMode
  snapshot: ProviderAccountTransitionSnapshot
}) {
  for (const [key, value] of Object.entries(input.snapshot)) {
    if (
      !new Set(["provider", "providerAccountId"]).has(key) &&
      (!Number.isSafeInteger(value) || Number(value) < 0)
    ) {
      throw new Error("Provider account transition counts are invalid")
    }
  }
  const snapshot = input.snapshot
  const warnings: string[] = []
  if (snapshot.inFlightOperations > 0) {
    warnings.push("IN_FLIGHT_OPERATIONS_STAY_PINNED_TO_OLD_ACCOUNT")
  }
  if (snapshot.outcomeUnknownOperations > 0) {
    warnings.push("UNKNOWN_OUTCOMES_REQUIRE_RECONCILIATION")
  }
  if (snapshot.providerManagedAgreements > 0) {
    warnings.push(
      input.mode === "ACCOUNT_LOST"
        ? "PROVIDER_SUBSCRIPTIONS_REQUIRE_EXTERNAL_RECONCILIATION"
        : "PROVIDER_SUBSCRIPTIONS_MUST_BE_CANCELED_AT_AN_EXPLICIT_BOUNDARY"
    )
  }
  if (snapshot.activeSavedMethods > 0 || snapshot.activeMandates > 0) {
    warnings.push("SAVED_PAYMENT_DETAILS_CANNOT_BE_MOVED_TO_A_REPLACEMENT_ACCOUNT")
  }
  return {
    mode: input.mode,
    snapshot,
    actions: {
      stopNewRoutes: true as const,
      stopAcceptingNewPayments: true as const,
      keepTransactionsPinned: true as const,
      keepCredits: true as const,
      recreateCredits: false as const,
      copySavedPaymentMethods: false as const,
      requireNewCustomerConsent: true as const,
      currentScheduledAgreements:
        snapshot.currentScheduledAgreements > 0
          ? ("PAUSE_AND_COLLECT_NEW_MANDATE" as const)
          : ("NONE" as const),
      providerManagedAgreements:
        input.mode === "ACCOUNT_LOST"
          ? ("MARK_BROKEN_AND_RECONCILE" as const)
          : ("KEEP_ON_OLD_ACCOUNT_UNTIL_EXPLICIT_CANCELLATION" as const),
    },
    warnings,
    destructive: false as const,
  }
}

export function assertProviderAccountTransitionConfirmation(input: {
  mode: ProviderAccountTransitionMode
  confirmation: string
}) {
  const expected =
    input.mode === "ACCOUNT_LOST" ? "MARK ACCOUNT LOST" : "STOP NEW PAYMENTS"
  if (input.confirmation !== expected) {
    throw new Error(`Confirmation must exactly match: ${expected}`)
  }
  return expected
}
