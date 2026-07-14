import type { Prisma } from "@prisma/client"
import { normalizeCurrencyCode } from "./currency-minor-units"
import { db } from "./db"
import {
  getPaymentProviderRolloutConfig,
  resolvePaymentProviderForStudio,
} from "./payments/config"
import {
  getRyftPublicConfig,
  getRyftServerConfig,
} from "./ryft/config"

type RyftReadinessEnvironment = Record<string, string | undefined>
type RyftReadinessDatabase = Pick<
  Prisma.TransactionClient,
  | "studio"
  | "paymentCustomer"
  | "paymentMethodReference"
  | "storedPaymentConsent"
  | "paymentWebhookEvent"
  | "paymentOperation"
  | "payment"
  | "clientBookingPlan"
  | "vaultSubscriber"
  | "vaultEnrollment"
>

export type RyftReadinessAccount = {
  id: string
  providerAccountId: string
  locationId: string | null
  currency: string
  isDefault: boolean
  status: string
  chargesEnabled: boolean
  payoutsEnabled: boolean
  detailsSubmitted: boolean
  onboardingComplete: boolean
  disabledAt: Date | null
}

export type RyftMigrationSnapshot = {
  configuration: {
    enabled: boolean
    environment: string
    publicEnvironment?: string
    hasSecretKey: boolean
    hasPublicKey: boolean
    hasWebhookSecret: boolean
    productionWritesEnabled: boolean
    validationErrors?: readonly string[]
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
    unprocessedWebhooks: number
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

export class RyftMigrationReadinessError extends Error {
  readonly assessment: RyftMigrationAssessment

  constructor(assessment: RyftMigrationAssessment) {
    super(
      `Ryft cannot be activated before readiness blockers are cleared: ${assessment.blockers.join(
        "; "
      )}`
    )
    this.name = "RyftMigrationReadinessError"
    this.assessment = assessment
  }
}

function activeAccount(account: RyftReadinessAccount) {
  return (
    account.status === "ACTIVE" &&
    account.chargesEnabled &&
    account.payoutsEnabled &&
    account.detailsSubmitted &&
    account.onboardingComplete &&
    !account.disabledAt &&
    /^ac_/i.test(account.providerAccountId)
  )
}

export function resolveRyftReadinessCurrency(accounts: RyftReadinessAccount[]) {
  const readyGlobalAccounts = accounts.filter(
    (account) => account.locationId === null && activeAccount(account)
  )
  return (
    readyGlobalAccounts.find((account) => account.isDefault) ||
    readyGlobalAccounts[0] ||
    null
  )?.currency || null
}

export function assessRyftMigrationReadiness(
  snapshot: RyftMigrationSnapshot
): RyftMigrationAssessment {
  const blockers: string[] = []
  const warnings: string[] = []
  const addBlocker = (message: string) => {
    if (!blockers.includes(message)) blockers.push(message)
  }

  if (!snapshot.configuration.enabled) addBlocker("RYFT_ENABLED is not true")
  if (!snapshot.configuration.hasSecretKey) addBlocker("RYFT_SECRET_KEY is missing")
  if (!snapshot.configuration.hasPublicKey) {
    addBlocker("NEXT_PUBLIC_RYFT_PUBLIC_KEY is missing")
  }
  if (!snapshot.configuration.hasWebhookSecret) addBlocker("RYFT_WEBHOOK_SECRET is missing")
  if (!new Set(["sandbox", "production"]).has(snapshot.configuration.environment)) {
    addBlocker("RYFT_ENVIRONMENT must be sandbox or production")
  }
  if (
    snapshot.configuration.publicEnvironment &&
    snapshot.configuration.publicEnvironment !== snapshot.configuration.environment
  ) {
    addBlocker("NEXT_PUBLIC_RYFT_ENVIRONMENT must match RYFT_ENVIRONMENT")
  }
  if (
    snapshot.configuration.environment === "production" &&
    !snapshot.configuration.productionWritesEnabled
  ) {
    addBlocker("RYFT_PRODUCTION_WRITES_ENABLED is not true")
  }
  for (const error of snapshot.configuration.validationErrors || []) {
    addBlocker(error)
  }

  const activeAccounts = snapshot.accounts.filter(activeAccount)
  const configuredDefaults = snapshot.accounts.filter(
    (account) => account.isDefault && !account.disabledAt
  )
  const readyDefaults = configuredDefaults.filter(activeAccount)
  if (activeAccounts.length === 0) addBlocker("No charge-ready Ryft account is active")
  if (configuredDefaults.length !== 1 || readyDefaults.length !== 1) {
    addBlocker("Exactly one charge-ready default Ryft account is required")
  }
  const defaultAccount = readyDefaults.length === 1 ? readyDefaults[0] : null
  if (defaultAccount?.locationId) {
    addBlocker(
      "The default Ryft account must be global and cannot be assigned to a location"
    )
  }

  for (const locationId of snapshot.studio.activeLocationIds) {
    const assigned = snapshot.accounts.filter((account) => account.locationId === locationId)
    const enabledAssigned = assigned.filter((account) => !account.disabledAt)
    if (enabledAssigned.length > 1) {
      addBlocker(
        `Location ${locationId} has ${enabledAssigned.length} enabled Ryft accounts; exactly one location route is allowed`
      )
    }
    const unready = assigned.filter((account) => !activeAccount(account))
    if (unready.length > 0) {
      addBlocker(
        `Location ${locationId} has ${unready.length} assigned Ryft account(s) that are not charge-ready`
      )
    }
  }

  if (snapshot.counts.deadLetterWebhooks > 0) {
    addBlocker(`${snapshot.counts.deadLetterWebhooks} Ryft webhook event(s) are dead-lettered`)
  }
  if (snapshot.counts.retryableWebhooks > 0) {
    addBlocker(`${snapshot.counts.retryableWebhooks} Ryft webhook event(s) await retry`)
  }
  if (snapshot.counts.unprocessedWebhooks > 0) {
    addBlocker(
      `${snapshot.counts.unprocessedWebhooks} Ryft webhook event(s) have not finished processing`
    )
  }
  if (snapshot.counts.ambiguousOperations > 0) {
    addBlocker(
      `${snapshot.counts.ambiguousOperations} Ryft write operation(s) are unresolved and need reconciliation`
    )
  }
  if (snapshot.counts.staleProcessingPayments > 0) {
    addBlocker(`${snapshot.counts.staleProcessingPayments} Ryft payment(s) are stale in processing`)
  }
  if (snapshot.counts.orphanedPendingPayments > 0) {
    addBlocker(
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

export function assertRyftMigrationReady(snapshot: RyftMigrationSnapshot) {
  const assessment = assessRyftMigrationReadiness(snapshot)
  if (!assessment.readyForActivation) throw new RyftMigrationReadinessError(assessment)
  return assessment
}

function configured(value: string | undefined) {
  return Boolean(value?.trim())
}

function enabled(value: string | undefined) {
  const normalized = value?.trim().toLowerCase()
  return normalized === "true" || normalized === "1"
}

function configurationErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Ryft configuration is invalid"
}

function buildRyftReadinessConfiguration(input: {
  studio: { id: string; subdomain: string }
  env: RyftReadinessEnvironment
}): RyftMigrationSnapshot["configuration"] {
  const environment = (input.env.RYFT_ENVIRONMENT || "sandbox").trim().toLowerCase()
  const publicEnvironment = (
    input.env.NEXT_PUBLIC_RYFT_ENVIRONMENT || input.env.RYFT_ENVIRONMENT || "sandbox"
  )
    .trim()
    .toLowerCase()
  const validationErrors = new Set<string>()

  if (configured(input.env.RYFT_SECRET_KEY)) {
    try {
      getRyftServerConfig(input.env)
    } catch (error) {
      validationErrors.add(configurationErrorMessage(error))
    }
  }
  try {
    getRyftPublicConfig(input.env)
  } catch (error) {
    validationErrors.add(configurationErrorMessage(error))
  }
  try {
    const rollout = getPaymentProviderRolloutConfig(input.env)
    resolvePaymentProviderForStudio(
      {
        id: input.studio.id,
        subdomain: input.studio.subdomain,
        paymentProvider: "RYFT",
      },
      rollout
    )
  } catch (error) {
    validationErrors.add(configurationErrorMessage(error))
  }

  return {
    enabled: enabled(input.env.RYFT_ENABLED),
    environment,
    publicEnvironment,
    hasSecretKey: configured(input.env.RYFT_SECRET_KEY),
    hasPublicKey: configured(input.env.NEXT_PUBLIC_RYFT_PUBLIC_KEY),
    hasWebhookSecret: configured(input.env.RYFT_WEBHOOK_SECRET),
    productionWritesEnabled:
      environment !== "production" || enabled(input.env.RYFT_PRODUCTION_WRITES_ENABLED),
    validationErrors: [...validationErrors],
  }
}

export async function loadStudioRyftMigrationSnapshot(
  studioId: string,
  options: {
    database?: RyftReadinessDatabase
    env?: RyftReadinessEnvironment
    staleBefore?: Date
  } = {}
): Promise<RyftMigrationSnapshot> {
  const database = options.database || db
  const env = options.env || process.env
  const staleBefore = options.staleBefore || new Date(Date.now() - 15 * 60_000)
  const studio = await database.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      subdomain: true,
      paymentProvider: true,
      locations: {
        where: { isActive: true },
        select: { id: true },
      },
      paymentAccounts: {
        where: { provider: "RYFT" },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        select: {
          id: true,
          providerAccountId: true,
          locationId: true,
          currency: true,
          isDefault: true,
          status: true,
          chargesEnabled: true,
          payoutsEnabled: true,
          detailsSubmitted: true,
          onboardingComplete: true,
          disabledAt: true,
        },
      },
    },
  })
  if (!studio) throw new Error("Studio not found")

  const accountScopeIds = studio.paymentAccounts
    .map((account) => account.providerAccountId)
    .filter((accountId) => /^ac_/i.test(accountId))
  const webhookScope = {
    OR: [
      { studioId: studio.id },
      { studioId: null, accountScopeId: { in: accountScopeIds } },
    ],
  }
  const [
    ryftCustomers,
    reusableRyftMethods,
    activeRecurringConsents,
    activeUnscheduledConsents,
    processedWebhooks,
    unprocessedWebhooks,
    deadLetterWebhooks,
    retryableWebhooks,
    ambiguousOperations,
    staleProcessingPayments,
    orphanedPendingPayments,
    legacyStripeBookingPlans,
    legacyStripeVaultSubscribers,
    legacyStripeVaultEnrollments,
  ] = await Promise.all([
    database.paymentCustomer.count({ where: { studioId: studio.id, provider: "RYFT" } }),
    database.paymentMethodReference.count({
      where: { studioId: studio.id, provider: "RYFT", status: "ACTIVE", reusable: true },
    }),
    database.storedPaymentConsent.count({
      where: { studioId: studio.id, provider: "RYFT", usage: "RECURRING", status: "ACTIVE" },
    }),
    database.storedPaymentConsent.count({
      where: { studioId: studio.id, provider: "RYFT", usage: "UNSCHEDULED", status: "ACTIVE" },
    }),
    database.paymentWebhookEvent.count({
      where: { provider: "RYFT", status: "PROCESSED", ...webhookScope },
    }),
    database.paymentWebhookEvent.count({
      where: {
        provider: "RYFT",
        status: { in: ["RECEIVED", "PROCESSING"] },
        ...webhookScope,
      },
    }),
    database.paymentWebhookEvent.count({
      where: { provider: "RYFT", status: "DEAD_LETTER", ...webhookScope },
    }),
    database.paymentWebhookEvent.count({
      where: { provider: "RYFT", status: "RETRYABLE_FAILED", ...webhookScope },
    }),
    database.paymentOperation.count({
      where: {
        studioId: studio.id,
        provider: "RYFT",
        status: { in: ["RESERVED", "IN_PROGRESS", "REQUIRES_ACTION", "RETRYABLE_FAILED"] },
      },
    }),
    database.payment.count({
      where: {
        studioId: studio.id,
        provider: "RYFT",
        status: "PROCESSING",
        updatedAt: { lt: staleBefore },
      },
    }),
    database.payment.count({
      where: {
        studioId: studio.id,
        provider: "RYFT",
        status: "PENDING",
        providerPaymentSessionId: null,
        updatedAt: { lt: staleBefore },
        providerOperations: { none: {} },
      },
    }),
    database.clientBookingPlan.count({
      where: {
        studioId: studio.id,
        paymentProvider: "STRIPE",
        autoRenew: true,
        status: { in: ["active", "past_due"] },
      },
    }),
    database.vaultSubscriber.count({
      where: {
        plan: { studioId: studio.id },
        paymentProvider: "STRIPE",
        status: { in: ["active", "past_due"] },
        // Free/admin Vault access rows predate provider-neutral billing and
        // often carry the legacy schema default without ever creating a
        // Stripe agreement. Only provider-bound recurring records belong in
        // the migration tail.
        OR: [
          { stripeSubscriptionId: { not: null } },
          { providerAccountScopeId: { not: null } },
          { providerPaymentMethodId: { not: null } },
          { initialProviderPaymentId: { not: null } },
        ],
      },
    }),
    database.vaultEnrollment.count({
      where: {
        course: { studioId: studio.id },
        paymentProvider: "STRIPE",
        subscriptionStatus: { in: ["active", "past_due", "trialing"] },
        OR: [
          { subscriptionId: { not: null } },
          { providerAccountScopeId: { not: null } },
          { providerPaymentMethodId: { not: null } },
          { initialProviderPaymentId: { not: null } },
        ],
      },
    }),
  ])

  return {
    configuration: buildRyftReadinessConfiguration({
      studio: { id: studio.id, subdomain: studio.subdomain },
      env,
    }),
    studio: {
      id: studio.id,
      paymentProvider: studio.paymentProvider,
      currency: resolveRyftReadinessCurrency(studio.paymentAccounts),
      activeLocationIds: studio.locations.map((location) => location.id),
    },
    accounts: studio.paymentAccounts,
    counts: {
      ryftCustomers,
      reusableRyftMethods,
      activeRecurringConsents,
      activeUnscheduledConsents,
      processedWebhooks,
      unprocessedWebhooks,
      deadLetterWebhooks,
      retryableWebhooks,
      ambiguousOperations,
      staleProcessingPayments,
      orphanedPendingPayments,
      legacyStripeBookingPlans,
      legacyStripeVaultSubscribers,
      legacyStripeVaultEnrollments,
    },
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
