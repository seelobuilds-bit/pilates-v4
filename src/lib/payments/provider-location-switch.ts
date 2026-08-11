import type {
  PaymentProviderEnvironment,
  PaymentProviderName,
} from "./provider-types"

export const PROVIDER_LOCATION_SWITCH_CONFIRMATION_PREFIX =
  "SWITCH LOCATION" as const

export const PROVIDER_MANAGED_LOCATION_SWITCH_BLOCKER_MESSAGE =
  "This entire location switch is blocked because processor-managed subscriptions may still charge outside CURRENT. Audit every external schedule, then migrate it or confirm its cancellation with the processor before previewing the switch again." as const

export type ProviderLocationSwitchSnapshot = Readonly<{
  sourceProvider: PaymentProviderName
  sourceProviderAccountId: string
  replacementProvider: PaymentProviderName
  replacementProviderAccountId: string
  locationId: string
  currency: string
  environment: PaymentProviderEnvironment
  sourceActiveRoutes: number
  replacementOffSessionRoutes: number
  replacementSavedMethodSetupRoutes: number
  currentScheduledAgreements: number
  providerManagedAgreements: number
  membershipPlans: number
  packPlans: number
  clientsRequiringNewAuthority: number
  openOperations: number
  outcomeUnknownOperations: number
  scheduledOrProcessingAttempts: number
  succeededUnsettledRenewals: number
  ambiguousBillingAuthorities: number
  unsafeFutureMembershipReservations: number
  releasableFutureMembershipReservations: number
  unaffectedOtherLocationAgreements: number
  unaffectedVaultAgreements: number
}>

const SNAPSHOT_IDENTITIES = new Set([
  "sourceProvider",
  "sourceProviderAccountId",
  "replacementProvider",
  "replacementProviderAccountId",
  "locationId",
  "currency",
  "environment",
])

export type ProviderLocationSwitchBlocker =
  | "SOURCE_ROUTES_STILL_ACTIVE"
  | "REPLACEMENT_OFF_SESSION_ROUTE_MISSING"
  | "REPLACEMENT_SAVED_METHOD_SETUP_ROUTE_MISSING"
  | "OPEN_PROVIDER_OPERATIONS_REQUIRE_RECONCILIATION"
  | "UNKNOWN_PROVIDER_OUTCOMES_REQUIRE_RECONCILIATION"
  | "BILLING_ATTEMPTS_STILL_RUNNING"
  | "SUCCEEDED_RENEWALS_MUST_SETTLE_FIRST"
  | "AMBIGUOUS_BILLING_AUTHORITY_REQUIRES_REVIEW"
  | "PROVIDER_MANAGED_SUBSCRIPTIONS_BLOCK_LOCATION_SWITCH_UNTIL_EXTERNAL_AUDIT_MIGRATION_OR_CANCELLATION"
  | "FUTURE_MEMBERSHIP_RESERVATIONS_CANNOT_BE_RELEASED_SAFELY"

export function buildProviderLocationSwitchPlan(input: {
  snapshot: ProviderLocationSwitchSnapshot
}) {
  const snapshot = input.snapshot
  for (const [key, value] of Object.entries(snapshot)) {
    if (
      !SNAPSHOT_IDENTITIES.has(key) &&
      (!Number.isSafeInteger(value) || Number(value) < 0)
    ) {
      throw new Error("Provider location switch counts are invalid")
    }
  }
  if (
    !snapshot.sourceProviderAccountId.trim() ||
    !snapshot.replacementProviderAccountId.trim() ||
    snapshot.sourceProviderAccountId === snapshot.replacementProviderAccountId ||
    !snapshot.locationId.trim() ||
    !/^[a-z]{3}$/.test(snapshot.currency)
  ) {
    throw new Error("Provider location switch identity is invalid")
  }

  const blockers: ProviderLocationSwitchBlocker[] = []
  if (snapshot.sourceActiveRoutes > 0) {
    blockers.push("SOURCE_ROUTES_STILL_ACTIVE")
  }
  if (snapshot.replacementOffSessionRoutes !== 1) {
    blockers.push("REPLACEMENT_OFF_SESSION_ROUTE_MISSING")
  }
  if (snapshot.replacementSavedMethodSetupRoutes !== 1) {
    blockers.push("REPLACEMENT_SAVED_METHOD_SETUP_ROUTE_MISSING")
  }
  if (snapshot.openOperations > 0) {
    blockers.push("OPEN_PROVIDER_OPERATIONS_REQUIRE_RECONCILIATION")
  }
  if (snapshot.outcomeUnknownOperations > 0) {
    blockers.push("UNKNOWN_PROVIDER_OUTCOMES_REQUIRE_RECONCILIATION")
  }
  if (snapshot.scheduledOrProcessingAttempts > 0) {
    blockers.push("BILLING_ATTEMPTS_STILL_RUNNING")
  }
  if (snapshot.succeededUnsettledRenewals > 0) {
    blockers.push("SUCCEEDED_RENEWALS_MUST_SETTLE_FIRST")
  }
  if (snapshot.ambiguousBillingAuthorities > 0) {
    blockers.push("AMBIGUOUS_BILLING_AUTHORITY_REQUIRES_REVIEW")
  }
  if (snapshot.providerManagedAgreements > 0) {
    blockers.push(
      "PROVIDER_MANAGED_SUBSCRIPTIONS_BLOCK_LOCATION_SWITCH_UNTIL_EXTERNAL_AUDIT_MIGRATION_OR_CANCELLATION"
    )
  }
  if (snapshot.unsafeFutureMembershipReservations > 0) {
    blockers.push(
      "FUTURE_MEMBERSHIP_RESERVATIONS_CANNOT_BE_RELEASED_SAFELY"
    )
  }

  const warnings: string[] = [
    "SAVED_PAYMENT_DETAILS_CANNOT_BE_MOVED_TO_THE_REPLACEMENT_ACCOUNT",
    "EXISTING_CREDITS_AND_FINANCIAL_LINEAGE_STAY_UNCHANGED",
  ]
  if (snapshot.unaffectedOtherLocationAgreements > 0) {
    warnings.push("OTHER_LOCATION_AGREEMENTS_ARE_NOT_CHANGED")
  }
  if (snapshot.unaffectedVaultAgreements > 0) {
    warnings.push("VAULT_AGREEMENTS_ARE_NOT_CHANGED")
  }

  return {
    snapshot,
    canExecute: blockers.length === 0,
    blockers,
    warnings,
    actions: {
      disableSourceAccount: false as const,
      retireOtherLocationRoutes: false as const,
      moveSavedPaymentDetails: false as const,
      recreateOrChangeCredits: false as const,
      changePaymentsOrOperations: false as const,
      currentScheduledAgreements:
        snapshot.currentScheduledAgreements > 0
          ? ("PAUSE_AND_REQUIRE_NEW_AUTHORITY" as const)
          : ("NONE" as const),
      providerManagedAgreements:
        snapshot.providerManagedAgreements > 0
          ? ("BLOCK_LOCATION_SWITCH_UNTIL_EXTERNAL_AUDIT_MIGRATION_OR_CANCELLATION" as const)
          : ("NONE" as const),
      futureMembershipReservations:
        snapshot.releasableFutureMembershipReservations > 0
          ? ("RELEASE_EXACT_UNPAID_PERIOD" as const)
          : ("NONE" as const),
    },
    externalProviderManagedSubscriptions: {
      count: snapshot.providerManagedAgreements,
      blocksEntireLocationSwitch:
        snapshot.providerManagedAgreements > 0,
      requiredAction:
        snapshot.providerManagedAgreements > 0
          ? ("AUDIT_AND_MIGRATE_OR_CANCEL_AT_PROVIDER" as const)
          : ("NONE" as const),
      ownerMessage:
        snapshot.providerManagedAgreements > 0
          ? PROVIDER_MANAGED_LOCATION_SWITCH_BLOCKER_MESSAGE
          : null,
    },
  }
}

export function providerLocationSwitchConfirmation(input: {
  locationId: string
  replacementProviderAccountId: string
}) {
  const locationId = input.locationId.trim()
  const replacementProviderAccountId =
    input.replacementProviderAccountId.trim()
  if (!locationId || !replacementProviderAccountId) {
    throw new Error("Provider location switch identity is invalid")
  }
  return `${PROVIDER_LOCATION_SWITCH_CONFIRMATION_PREFIX} ${locationId} TO ${replacementProviderAccountId}`
}

export function assertProviderLocationSwitchConfirmation(input: {
  locationId: string
  replacementProviderAccountId: string
  confirmation: string
}) {
  const expected = providerLocationSwitchConfirmation(input)
  if (input.confirmation !== expected) {
    throw new Error(`Confirmation must exactly match: ${expected}`)
  }
  return expected
}

export function providerAccountScopeKeys(input: {
  routeLocationIds: Array<string | null>
  agreementLocationIds: Array<string | null>
  hasVaultAgreements: boolean
}) {
  const scopes = new Set<string>()
  for (const locationId of input.routeLocationIds) {
    scopes.add(locationId?.trim() ? `location:${locationId.trim()}` : "studio")
  }
  for (const locationId of input.agreementLocationIds) {
    scopes.add(locationId?.trim() ? `location:${locationId.trim()}` : "studio")
  }
  if (input.hasVaultAgreements) scopes.add("vault")
  return [...scopes].sort()
}

export function providerAccountRequiresLocationScopedSwitch(input: {
  routeLocationIds: Array<string | null>
  agreementLocationIds: Array<string | null>
  hasVaultAgreements: boolean
}) {
  return providerAccountScopeKeys(input).length > 1
}
