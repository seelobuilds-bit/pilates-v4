import { normalizeCurrencyCode } from "./currency-minor-units"

export type RyftReadinessAccount = {
  id: string
  providerAccountId: string
  locationId: string | null
  currency: string
  isDefault: boolean
  status: string
  chargesEnabled: boolean
  payoutsEnabled: boolean
  onboardingComplete: boolean
  disabledAt: Date | null
}

export type RyftMigrationSnapshot = {
  configuration: {
    enabled: boolean
    environment: string
    hasSecretKey: boolean
    hasPublicKey: boolean
    hasWebhookSecret: boolean
    productionWritesEnabled: boolean
  }
  studio: {
    id: string
    paymentProvider: string
    currency: string | null
    activeLocationIds: string[]
  }
  accounts: RyftReadinessAccount[]
  counts: {
    ryftCustomers: number
    reusableRyftMethods: number
    activeRecurringConsents: number
    activeUnscheduledConsents: number
    processedWebhooks: number
    deadLetterWebhooks: number
    retryableWebhooks: number
    ambiguousOperations: number
    staleProcessingPayments: number
    orphanedPendingPayments: number
    legacyStripeBookingPlans: number
    legacyStripeVaultSubscribers: number
    legacyStripeVaultEnrollments: number
  }
}

export type RyftMigrationAssessment = {
  readyForActivation: boolean
  readyToRetireStripe: boolean
  blockers: string[]
  warnings: string[]
}

function activeAccount(account: RyftReadinessAccount) {
  return (
    account.status === "ACTIVE" &&
    account.chargesEnabled &&
    account.payoutsEnabled &&
    account.onboardingComplete &&
    !account.disabledAt &&
    /^ac_/i.test(account.providerAccountId)
  )
}

export function assessRyftMigrationReadiness(
  snapshot: RyftMigrationSnapshot
): RyftMigrationAssessment {
  const blockers: string[] = []
  const warnings: string[] = []

  if (!snapshot.configuration.enabled) blockers.push("RYFT_ENABLED is not true")
  if (!snapshot.configuration.hasSecretKey) blockers.push("RYFT_SECRET_KEY is missing")
  if (!snapshot.configuration.hasPublicKey) {
    blockers.push("NEXT_PUBLIC_RYFT_PUBLIC_KEY is missing")
  }
  if (!snapshot.configuration.hasWebhookSecret) blockers.push("RYFT_WEBHOOK_SECRET is missing")
  if (!new Set(["sandbox", "production"]).has(snapshot.configuration.environment)) {
    blockers.push("RYFT_ENVIRONMENT must be sandbox or production")
  }
  if (
    snapshot.configuration.environment === "production" &&
    !snapshot.configuration.productionWritesEnabled
  ) {
    blockers.push("RYFT_PRODUCTION_WRITES_ENABLED is not true")
  }

  const activeAccounts = snapshot.accounts.filter(activeAccount)
  const defaultAccounts = activeAccounts.filter((account) => account.isDefault)
  if (activeAccounts.length === 0) blockers.push("No charge-ready Ryft account is active")
  if (defaultAccounts.length !== 1) {
    blockers.push("Exactly one charge-ready default Ryft account is required")
  }

  const studioCurrency = snapshot.studio.currency
    ? normalizeCurrencyCode(snapshot.studio.currency)
    : null
  if (
    studioCurrency &&
    !activeAccounts.some(
      (account) => normalizeCurrencyCode(account.currency) === studioCurrency
    )
  ) {
    blockers.push(`No active Ryft account accepts ${studioCurrency.toUpperCase()}`)
  }

  for (const locationId of snapshot.studio.activeLocationIds) {
    const assigned = snapshot.accounts.filter((account) => account.locationId === locationId)
    if (assigned.length > 0 && !assigned.some(activeAccount)) {
      blockers.push(`Location ${locationId} is assigned only to a non-chargeable Ryft account`)
    }
  }

  if (snapshot.counts.deadLetterWebhooks > 0) {
    blockers.push(`${snapshot.counts.deadLetterWebhooks} Ryft webhook event(s) are dead-lettered`)
  }
  if (snapshot.counts.retryableWebhooks > 0) {
    blockers.push(`${snapshot.counts.retryableWebhooks} Ryft webhook event(s) await retry`)
  }
  if (snapshot.counts.ambiguousOperations > 0) {
    blockers.push(`${snapshot.counts.ambiguousOperations} Ryft write operation(s) need reconciliation`)
  }
  if (snapshot.counts.staleProcessingPayments > 0) {
    blockers.push(`${snapshot.counts.staleProcessingPayments} Ryft payment(s) are stale in processing`)
  }
  if (snapshot.counts.orphanedPendingPayments > 0) {
    blockers.push(
      `${snapshot.counts.orphanedPendingPayments} pending Ryft payment(s) have no provider session or durable operation`
    )
  }

  if (snapshot.counts.processedWebhooks === 0) {
    warnings.push("No successfully processed Ryft webhook has been observed")
  }
  if (snapshot.counts.ryftCustomers === 0) warnings.push("No Ryft customer has been synchronized")
  if (snapshot.counts.reusableRyftMethods === 0) {
    warnings.push("No reusable Ryft payment method has been captured")
  }
  if (snapshot.counts.activeRecurringConsents === 0) {
    warnings.push("No active Ryft recurring-payment consent is recorded")
  }
  if (snapshot.studio.paymentProvider !== "RYFT") {
    warnings.push("The studio is still routed to Stripe; activation remains reversible")
  }

  const legacyRecurring =
    snapshot.counts.legacyStripeBookingPlans +
    snapshot.counts.legacyStripeVaultSubscribers +
    snapshot.counts.legacyStripeVaultEnrollments
  if (legacyRecurring > 0) {
    warnings.push(
      `${legacyRecurring} active Stripe recurring agreement(s) must remain on Stripe or be re-authorized by the customer in Ryft`
    )
  }

  return {
    readyForActivation: blockers.length === 0,
    readyToRetireStripe: blockers.length === 0 && legacyRecurring === 0,
    blockers,
    warnings,
  }
}

export type LocalRyftPaymentProjection = {
  id: string
  amountMinor: number
  currency: string
  status: string
  providerPaymentSessionId: string
}

export type RemoteRyftPaymentProjection = {
  id: string
  amount: number
  currency: string
  status: string
  localPaymentId: string | null
}

export function compareRyftPaymentProjection(input: {
  local: LocalRyftPaymentProjection
  remote: RemoteRyftPaymentProjection
}) {
  const drift: string[] = []
  const { local, remote } = input
  if (remote.id !== local.providerPaymentSessionId) drift.push("payment-session-id")
  if (remote.localPaymentId !== local.id) drift.push("local-payment-metadata")
  if (remote.amount !== local.amountMinor) drift.push("amount")
  if (normalizeCurrencyCode(remote.currency) !== normalizeCurrencyCode(local.currency)) {
    drift.push("currency")
  }

  const expectedLocalStatus =
    remote.status === "Captured"
      ? "SUCCEEDED"
      : remote.status === "Failed" || remote.status === "Voided"
        ? "FAILED"
        : remote.status === "Processing" ||
            remote.status === "Approved" ||
            remote.status === "PendingAction"
          ? "PROCESSING"
          : "PENDING"
  if (local.status !== expectedLocalStatus) drift.push("status")
  return { expectedLocalStatus, drift }
}
