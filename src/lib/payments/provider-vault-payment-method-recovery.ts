import { createHash, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  assertPaymentOperationReplayMatches,
  buildPaymentOperationKey,
  buildProviderIdempotencyKey,
  fingerprintPaymentOperation,
} from "./payment-operations"
import {
  paymentLocationScopeKey,
  paymentProviderAccountHasUsableCredential,
} from "./payment-routing"
import { resolvePaymentRouteFromDatabase } from "./payment-routing-service"
import { resolveProviderPaymentMethodSetup } from "./provider-adapter"
import { resolveSingleProviderBillingAuthority } from "./provider-billing-authority"
import { providerPaymentMethodAuthorityLockKey } from "./provider-payment-method-authority-lock"
import {
  getPaymentProviderExecutionResolver,
  paymentProviderRuntimeEnvironment,
} from "./provider-platform-runtime"
import {
  PROVIDER_RECURRING_CONSENT_VERSION,
  isProviderRecurringConsentRequest,
} from "./provider-recurring-consent"
import { providerRecurringConsentTermsHash } from "./provider-recurring-checkout"
import { recordVerifiedStoredPaymentAuthority } from "./provider-recurring-billing-service"
import { providerAccountSettlementTransition } from "./provider-switch-safety"
import { supersedeStoredMandateOnlyWhenUnshared } from "./provider-mandate-supersession"
import {
  LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
  localAuthorityActivationMarker,
  parseCanonicalSetupAuthorityEvidence,
  parseSetupRecoveryRequestIdentity,
} from "./provider-setup-authority-recovery"
import { assertStoredPaymentAuthority } from "./stored-payment-authority"
import { parseProviderVaultRenewalPlan } from "./provider-vault-renewal-plan"
import type {
  PaymentProviderEnvironment,
  ProviderCheckoutPresentation,
  ProviderPaymentMethod,
} from "./provider-types"
import { fingerprintProviderSetupMetadata, matchesProviderSetupFingerprint } from "./provider-types"
import { assertHostedCheckoutUrl } from "./checkout-contract"
import { providerHostedOrigins } from "./provider-hosted-origins"

export const VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE =
  "VAULT_PAYMENT_METHOD_REPLACEMENT" as const
export const VAULT_PAYMENT_METHOD_SETUP_LEASE_MS = 2 * 60 * 1000

/**
 * Bundle subscriptions do not yet carry enough provider-neutral ownership and
 * renewal-period identity to replace their payment authority safely. Keep the
 * path explicit and fail closed until that model is migrated.
 */
export function vaultBundlePaymentRecoveryDecision() {
  return {
    eligible: false,
    reason: "BUNDLE_RECOVERY_UNSUPPORTED",
    message:
      "Vault bundle billing cannot be moved automatically yet. Billing stays stopped until the studio reconciles the old processor and creates a verified replacement subscription.",
  } as const
}

const RECOVERABLE_VAULT_STATUSES = [
  "payment_method_required",
  "broken",
  "paused",
  "manual_review",
  "past_due",
] as const

const UNSETTLED_OPERATION_STATUSES = [
  "RESERVED",
  "IN_PROGRESS",
  "REQUIRES_ACTION",
  "RETRYABLE_FAILED",
  "OUTCOME_UNKNOWN",
] as const

function vaultSetupPresentationIsSupported(input: {
  presentation: ProviderCheckoutPresentation
  provider: Parameters<typeof providerHostedOrigins>[0]["provider"]
  environment: PaymentProviderEnvironment
}) {
  if (input.presentation.kind === "EMBEDDED_WEB") return true
  if (input.presentation.kind !== "HOSTED_REDIRECT") return false
  try {
    assertHostedCheckoutUrl({
      provider: input.provider,
      url: input.presentation.url,
      allowedOrigins: providerHostedOrigins({
        provider: input.provider,
        environment: input.environment,
      }),
    })
    return true
  } catch {
    return false
  }
}

type RecoveryConsent = Readonly<{
  version: typeof PROVIDER_RECURRING_CONSENT_VERSION
  source: "web_vault_payment_recovery"
  termsTextHash: string
  termsUrl: string
  consentedAt: Date
}>

type PreparedRecovery = Readonly<{
  completed: false
  operationId: string
  providerSetupId: string
  provider: string
  presentation: ProviderCheckoutPresentation
}>

export class ProviderVaultPaymentMethodRecoveryError extends Error {
  constructor(
    readonly code:
      | "INVALID_REQUEST"
      | "SUBSCRIPTION_NOT_ELIGIBLE"
      | "CONSENT_REQUIRED"
      | "ROUTE_UNAVAILABLE"
      | "PROVIDER_UNSUPPORTED"
      | "PROVIDER_MANAGED_REQUIRES_RECONCILIATION"
      | "MANUAL_REVIEW_REQUIRED"
      | "SETUP_NOT_CONFIRMED"
      | "RECOVERY_CONFLICT",
    message: string,
    readonly requiresManualReview = false
  ) {
    super(message)
    this.name = "ProviderVaultPaymentMethodRecoveryError"
  }
}

export type VaultPaymentRecoveryBoundaryInput = Readonly<{
  billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
  externalSubscriptionId: string | null
  agreementStatus: string
  agreementCancelAtPeriodEnd: boolean
  agreementCanceledAt: Date | null
  agreementCurrentPeriodStart: Date | null
  agreementCurrentPeriodEnd: Date | null
  agreementTransitionReason: string | null
  subscriberStatus: string
  subscriberCanceledAt: Date | null
  subscriberCurrentPeriodStart: Date
  subscriberCurrentPeriodEnd: Date
  now: Date
}>

export function vaultPaymentRecoveryBoundary(
  input: VaultPaymentRecoveryBoundaryInput
):
  | Readonly<{ eligible: true; effectiveAt: Date }>
  | Readonly<{
      eligible: false
      reason:
        | "PROVIDER_MANAGED"
        | "INVALID_AGREEMENT_SHAPE"
        | "CANCELED"
        | "INVALID_STATE"
        | "ACCOUNT_LOST_MARKER_REQUIRED"
        | "PERIOD_IDENTITY_CHANGED"
        | "PERIOD_ENDED"
    }> {
  if (input.billingMode === "PROVIDER_MANAGED") {
    return { eligible: false, reason: "PROVIDER_MANAGED" }
  }
  if (input.externalSubscriptionId) {
    return { eligible: false, reason: "INVALID_AGREEMENT_SHAPE" }
  }
  if (
    input.agreementCancelAtPeriodEnd ||
    input.agreementCanceledAt ||
    input.subscriberCanceledAt
  ) {
    return { eligible: false, reason: "CANCELED" }
  }
  if (
    !RECOVERABLE_VAULT_STATUSES.includes(
      input.subscriberStatus as (typeof RECOVERABLE_VAULT_STATUSES)[number]
    ) ||
    (input.agreementStatus !== "PAUSED" &&
      input.agreementStatus !== "BROKEN")
  ) {
    return { eligible: false, reason: "INVALID_STATE" }
  }
  if (
    input.agreementStatus === "BROKEN" &&
    input.agreementTransitionReason !== "PROVIDER_ACCOUNT_LOST"
  ) {
    return { eligible: false, reason: "ACCOUNT_LOST_MARKER_REQUIRED" }
  }
  if (
    !input.agreementCurrentPeriodStart ||
    !input.agreementCurrentPeriodEnd ||
    input.agreementCurrentPeriodStart.getTime() !==
      input.subscriberCurrentPeriodStart.getTime() ||
    input.agreementCurrentPeriodEnd.getTime() !==
      input.subscriberCurrentPeriodEnd.getTime()
  ) {
    return { eligible: false, reason: "PERIOD_IDENTITY_CHANGED" }
  }
  if (input.subscriberCurrentPeriodEnd.getTime() <= input.now.getTime()) {
    return { eligible: false, reason: "PERIOD_ENDED" }
  }
  return {
    eligible: true,
    effectiveAt: new Date(input.subscriberCurrentPeriodEnd),
  }
}

export function vaultProviderPaymentRecoveryReplay(input: {
  operationStatus: string
  providerResourceId: string | null
  exactActiveAgreementExists: boolean
}) {
  if (input.operationStatus === "SUCCEEDED") {
    if (input.exactActiveAgreementExists) return "COMPLETE" as const
    return input.providerResourceId
      ? ("RESUME_CANONICAL_FINALIZATION" as const)
      : ("MANUAL_REVIEW" as const)
  }
  if (
    ["OUTCOME_UNKNOWN", "TERMINAL_FAILED", "CANCELED"].includes(
      input.operationStatus
    )
  ) {
    return "MANUAL_REVIEW" as const
  }
  return "CONTINUE_SETUP" as const
}

export function vaultProviderPaymentRecoverySetupClaimDecision(input: {
  status: string
  leaseExpiresAt: Date | null
  lastAttemptAt: Date | null
  now: Date
}) {
  if (
    new Set(["RESERVED", "REQUIRES_ACTION", "RETRYABLE_FAILED"]).has(
      input.status
    )
  ) {
    return "CLAIM" as const
  }
  if (input.status !== "IN_PROGRESS") return "BLOCKED" as const
  if (
    input.leaseExpiresAt &&
    input.leaseExpiresAt.getTime() <= input.now.getTime()
  ) {
    return "RECLAIM_EXPIRED" as const
  }
  // Old rows created before setup leases existed can only be reclaimed after
  // one full lease window. The same fixed provider idempotency key is reused.
  if (
    !input.leaseExpiresAt &&
    input.lastAttemptAt &&
    input.lastAttemptAt.getTime() + VAULT_PAYMENT_METHOD_SETUP_LEASE_MS <=
      input.now.getTime()
  ) {
    return "RECLAIM_EXPIRED" as const
  }
  return "BLOCKED" as const
}

export function exactVaultSetupAttemptForCompletion(input: {
  operationStatus: string
  providerSetupId: string
  attempts: Array<{
    id: string
    attemptNumber: number
    status: string
    providerResourceId: string | null
  }>
}) {
  const latest = input.attempts[0]
  if (input.operationStatus === "SUCCEEDED") {
    const succeeded = input.attempts.find(
      (attempt) =>
        attempt.status === "SUCCEEDED" &&
        attempt.providerResourceId === input.providerSetupId
    )
    if (!succeeded) {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The successful Vault setup has no matching successful attempt.",
        true
      )
    }
    return succeeded
  }
  if (
    !latest ||
    latest.status !== "REQUIRES_ACTION" ||
    latest.providerResourceId !== input.providerSetupId
  ) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "RECOVERY_CONFLICT",
      "The latest Vault setup attempt does not match the processor confirmation.",
      true
    )
  }
  return latest
}

function jsonRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function safeReference(value: unknown, label: string) {
  const normalized = typeof value === "string" ? value.trim() : ""
  if (!normalized || normalized.length > 255 || /\p{Cc}/u.test(normalized)) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "RECOVERY_CONFLICT",
      `${label} is invalid. The studio must review this Vault subscription.`,
      true
    )
  }
  return normalized
}

function mergeRecoveryMetadata(
  current: Prisma.JsonValue | null,
  recovery: Prisma.InputJsonObject
): Prisma.InputJsonObject {
  return {
    ...(jsonRecord(current) || {}),
    paymentMethodRecovery: recovery,
  } as Prisma.InputJsonObject
}

function recoveryTermsUrl() {
  const configured = process.env.PAYMENT_CHECKOUT_BASE_URL?.trim()
  if (!configured) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "Secure recurring-payment terms are not configured. Please contact the studio.",
      true
    )
  }
  let url: URL
  try {
    url = new URL("/terms-of-service", configured)
  } catch {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "Secure recurring-payment terms are not configured. Please contact the studio.",
      true
    )
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "Secure recurring-payment terms are not configured. Please contact the studio.",
      true
    )
  }
  return url.toString()
}

function createRecoveryConsent(request: unknown, now: Date): RecoveryConsent {
  if (!isProviderRecurringConsentRequest(request)) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "CONSENT_REQUIRED",
      "Please accept the recurring-payment authorisation before continuing."
    )
  }
  return {
    version: PROVIDER_RECURRING_CONSENT_VERSION,
    source: "web_vault_payment_recovery",
    termsTextHash: providerRecurringConsentTermsHash(),
    termsUrl: recoveryTermsUrl(),
    consentedAt: now,
  }
}

function boundaryForLoadedSubscription(input: {
  subscriber: {
    status: string
    cancelledAt: Date | null
    currentPeriodStart: Date
    currentPeriodEnd: Date
  }
  agreement: {
    billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
    externalSubscriptionId: string | null
    status: string
    cancelAtPeriodEnd: boolean
    canceledAt: Date | null
    currentPeriodStart: Date | null
    currentPeriodEnd: Date | null
    metadata: Prisma.JsonValue | null
  }
  now: Date
}) {
  const transitionReason = providerAccountSettlementTransition({
    agreementStatus: input.agreement.status,
    agreementMetadata: input.agreement.metadata,
  })
  return vaultPaymentRecoveryBoundary({
    billingMode: input.agreement.billingMode,
    externalSubscriptionId: input.agreement.externalSubscriptionId,
    agreementStatus: input.agreement.status,
    agreementCancelAtPeriodEnd: input.agreement.cancelAtPeriodEnd,
    agreementCanceledAt: input.agreement.canceledAt,
    agreementCurrentPeriodStart: input.agreement.currentPeriodStart,
    agreementCurrentPeriodEnd: input.agreement.currentPeriodEnd,
    agreementTransitionReason: transitionReason,
    subscriberStatus: input.subscriber.status,
    subscriberCanceledAt: input.subscriber.cancelledAt,
    subscriberCurrentPeriodStart: input.subscriber.currentPeriodStart,
    subscriberCurrentPeriodEnd: input.subscriber.currentPeriodEnd,
    now: input.now,
  })
}

async function loadRecoverySubscription(input: {
  studioId: string
  clientId: string
  vaultSubscriberId: string
  now: Date
}) {
  const subscriber = await db.vaultSubscriber.findFirst({
    where: {
      id: input.vaultSubscriberId,
      clientId: input.clientId,
      teacherId: null,
      userId: null,
      stripeProcessor: "PROVIDER_NEUTRAL",
      status: { in: [...RECOVERABLE_VAULT_STATUSES] },
      plan: { studioId: input.studioId },
    },
    include: {
      client: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
        },
      },
      plan: {
        select: {
          id: true,
          studioId: true,
          currency: true,
          name: true,
          studio: { select: { subdomain: true } },
        },
      },
      providerBillingAgreements: {
        orderBy: [{ version: "desc" }, { createdAt: "desc" }],
        include: { providerAccount: { select: { id: true, status: true } } },
      },
    },
  })
  if (!subscriber || !subscriber.client) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "SUBSCRIPTION_NOT_ELIGIBLE",
      "This Vault subscription is not eligible for automatic payment-method recovery."
    )
  }
  const authority = resolveSingleProviderBillingAuthority(
    subscriber.providerBillingAgreements
  )
  if (authority.kind === "AMBIGUOUS") {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "This Vault subscription has more than one possible billing authority. The studio must review it before billing can resume.",
      true
    )
  }
  if (authority.kind !== "EXACT") {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "SUBSCRIPTION_NOT_ELIGIBLE",
      "A recoverable Vault billing agreement was not found.",
      true
    )
  }
  const oldAgreement = authority.authority
  const boundary = boundaryForLoadedSubscription({
    subscriber,
    agreement: oldAgreement,
    now: input.now,
  })
  if (!boundary.eligible) {
    if (boundary.reason === "PROVIDER_MANAGED") {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "PROVIDER_MANAGED_REQUIRES_RECONCILIATION",
        "This subscription is still managed by the previous processor. The studio must reconcile or cancel it there before any replacement billing can be created.",
        true
      )
    }
    throw new ProviderVaultPaymentMethodRecoveryError(
      boundary.reason === "CANCELED" || boundary.reason === "PERIOD_ENDED"
        ? "SUBSCRIPTION_NOT_ELIGIBLE"
        : "MANUAL_REVIEW_REQUIRED",
      boundary.reason === "PERIOD_ENDED"
        ? "The paid period has ended, so automatic recovery cannot safely create a new renewal. Please purchase again or contact the studio."
        : "The Vault billing period or agreement state is not safe for automatic recovery. The studio must review it before billing can resume.",
      boundary.reason !== "CANCELED" && boundary.reason !== "PERIOD_ENDED"
    )
  }
  return { subscriber, client: subscriber.client, oldAgreement, boundary }
}

type RecoveryDatabase = Pick<Prisma.TransactionClient, "paymentOperation">

async function assertNoOldAgreementWrites(
  client: RecoveryDatabase,
  input: {
    agreementId: string
    vaultSubscriberId: string
    subscriberCurrentPeriodEnd: Date
    excludedOperationId?: string | null
  }
) {
  const [unsettled, succeededCharges] = await Promise.all([
    client.paymentOperation.count({
      where: {
        providerBillingAgreementId: input.agreementId,
        ...(input.excludedOperationId
          ? { id: { not: input.excludedOperationId } }
          : {}),
        status: { in: [...UNSETTLED_OPERATION_STATUSES] },
      },
    }),
    client.paymentOperation.findMany({
      where: {
        providerBillingAgreementId: input.agreementId,
        type: "CHARGE_SAVED_METHOD",
        status: "SUCCEEDED",
      },
      include: { payment: { select: { status: true, bookingSettlementPlan: true } } },
    }),
  ])
  if (unsettled > 0) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "A payment or subscription change is still being reconciled on the previous account. The studio must review it before billing can move.",
      true
    )
  }
  for (const operation of succeededCharges) {
    if (!operation.payment || operation.payment.status !== "SUCCEEDED") {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "A successful-looking Vault renewal is not fully settled. The studio must reconcile it before billing can move.",
        true
      )
    }
    let renewal
    try {
      renewal = parseProviderVaultRenewalPlan(
        operation.payment.bookingSettlementPlan
      )
    } catch {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "A previous Vault renewal cannot be matched to its paid period. The studio must reconcile it before billing can move.",
        true
      )
    }
    if (
      renewal.vaultSubscriberId !== input.vaultSubscriberId ||
      renewal.providerBillingAgreementId !== input.agreementId ||
      new Date(renewal.periodEnd).getTime() >
        input.subscriberCurrentPeriodEnd.getTime()
    ) {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "A paid Vault renewal has not finished updating access. The studio must reconcile it before billing can move.",
        true
      )
    }
  }
}

async function persistExactCustomer(input: {
  studioId: string
  clientId: string
  providerAccountId: string
  externalCustomerId: string
  email: string
}) {
  const existing = await db.providerCustomer.findUnique({
    where: {
      providerAccountId_clientId: {
        providerAccountId: input.providerAccountId,
        clientId: input.clientId,
      },
    },
  })
  if (existing) {
    if (
      existing.studioId !== input.studioId ||
      existing.externalCustomerId !== input.externalCustomerId ||
      existing.status !== "ACTIVE"
    ) {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "The replacement processor customer does not match this Vault member. The studio must review the account.",
        true
      )
    }
    return existing
  }
  try {
    return await db.providerCustomer.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        providerAccountId: input.providerAccountId,
        externalCustomerId: input.externalCustomerId,
        status: "ACTIVE",
        emailSnapshot: input.email,
      },
    })
  } catch (error) {
    const raced = await db.providerCustomer.findUnique({
      where: {
        providerAccountId_clientId: {
          providerAccountId: input.providerAccountId,
          clientId: input.clientId,
        },
      },
    })
    if (
      raced?.studioId === input.studioId &&
      raced.externalCustomerId === input.externalCustomerId &&
      raced.status === "ACTIVE"
    ) {
      return raced
    }
    throw error
  }
}

async function reserveSetupOperation(input: {
  studioId: string
  clientId: string
  vaultSubscriberId: string
  oldAgreementId: string
  providerAccountId: string
  credentialVersionId: string
  setupRouteId: string
  offSessionRouteId: string
  environment: PaymentProviderEnvironment
  externalCustomerId: string
  consent: RecoveryConsent
}) {
  const operationKey = buildPaymentOperationKey({
    type: "vault-method-replacement",
    studioId: input.studioId,
    resourceId: input.vaultSubscriberId,
    sequence: `${input.oldAgreementId}:${input.providerAccountId}`,
  })
  const requestMetadata = {
    version: 1,
    purpose: VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE,
    studioId: input.studioId,
    clientId: input.clientId,
    vaultSubscriberId: input.vaultSubscriberId,
    oldAgreementId: input.oldAgreementId,
    providerAccountId: input.providerAccountId,
    setupRouteId: input.setupRouteId,
    offSessionRouteId: input.offSessionRouteId,
    environment: input.environment,
    externalCustomerId: input.externalCustomerId,
    usage: "RECURRING",
    consentVersion: input.consent.version,
    consentTextHash: input.consent.termsTextHash,
    consentSource: input.consent.source,
    consentedAt: input.consent.consentedAt.toISOString(),
    termsUrl: input.consent.termsUrl,
  } satisfies Record<string, string | number>
  const fingerprint = fingerprintPaymentOperation(requestMetadata)
  const idempotencyKey = buildProviderIdempotencyKey(operationKey)
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${operationKey}, 0))::text AS "lock"`
    )
    const existing = await tx.paymentOperation.findUnique({
      where: {
        studioId_operationKey: {
          studioId: input.studioId,
          operationKey,
        },
      },
    })
    if (existing) {
      const metadata = jsonRecord(existing.requestMetadata)
      const exactExistingConsent =
        metadata?.purpose === VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE &&
        metadata.studioId === input.studioId &&
        metadata.clientId === input.clientId &&
        metadata.vaultSubscriberId === input.vaultSubscriberId &&
        metadata.oldAgreementId === input.oldAgreementId &&
        metadata.providerAccountId === input.providerAccountId &&
        metadata.setupRouteId === input.setupRouteId &&
        metadata.offSessionRouteId === input.offSessionRouteId &&
        metadata.environment === input.environment &&
        metadata.externalCustomerId === input.externalCustomerId &&
        metadata.usage === "RECURRING" &&
        metadata.consentVersion === input.consent.version &&
        metadata.consentTextHash === input.consent.termsTextHash &&
        metadata.consentSource === input.consent.source &&
        metadata.termsUrl === input.consent.termsUrl &&
        typeof metadata.consentedAt === "string"
      if (!exactExistingConsent) {
        assertPaymentOperationReplayMatches(
          existing.requestFingerprint,
          fingerprint
        )
      }
      if (
        existing.providerAccountId !== input.providerAccountId ||
        existing.credentialVersionId !== input.credentialVersionId ||
        existing.providerBillingAgreementId !== input.oldAgreementId ||
        existing.type !== "SETUP_PAYMENT_METHOD"
      ) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "This Vault recovery is pinned to a different payment account or agreement. The studio must review it.",
          true
        )
      }
      return existing
    }
    return tx.paymentOperation.create({
      data: {
        studioId: input.studioId,
        providerAccountId: input.providerAccountId,
        credentialVersionId: input.credentialVersionId,
        providerBillingAgreementId: input.oldAgreementId,
        operationKey,
        type: "SETUP_PAYMENT_METHOD",
        status: "RESERVED",
        requestFingerprint: fingerprint,
        idempotencyKey,
        requestMetadata,
      },
    })
  })
}

function parseOperationConsent(value: unknown): RecoveryConsent | null {
  const metadata = jsonRecord(value)
  if (
    metadata?.purpose !== VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE ||
    metadata.consentVersion !== PROVIDER_RECURRING_CONSENT_VERSION ||
    metadata.consentTextHash !== providerRecurringConsentTermsHash() ||
    metadata.consentSource !== "web_vault_payment_recovery" ||
    typeof metadata.consentedAt !== "string" ||
    typeof metadata.termsUrl !== "string"
  ) {
    return null
  }
  const consentedAt = new Date(metadata.consentedAt)
  if (Number.isNaN(consentedAt.getTime())) return null
  return {
    version: PROVIDER_RECURRING_CONSENT_VERSION,
    source: "web_vault_payment_recovery",
    termsTextHash: metadata.consentTextHash,
    termsUrl: metadata.termsUrl,
    consentedAt,
  }
}

function assertExactSetup(input: {
  provider: string
  operation: {
    id: string
    providerResourceId: string | null
    requestMetadata: Prisma.JsonValue | null
  }
  setup: {
    providerSetupId: string
    status: string
    providerCustomerId: string | null
    providerMandateId: string | null
    usage: string | null
    paymentMethod: ProviderPaymentMethod | null
    metadata: Record<string, string>
  }
  studioId: string
  clientId: string
  vaultSubscriberId: string
  oldAgreementId: string
  setupRouteId: string
  offSessionRouteId: string
  environment: PaymentProviderEnvironment
  externalCustomerId: string
}) {
  const requestMetadata = jsonRecord(input.operation.requestMetadata)
  const method = input.setup.paymentMethod
  const expectedProviderMetadata = {
    purpose: VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE,
    studioId: input.studioId,
    clientId: input.clientId,
    vaultSubscriberId: input.vaultSubscriberId,
    billingAgreementId: input.oldAgreementId,
    paymentOperationId: input.operation.id,
    setupRouteId: input.setupRouteId,
    offSessionRouteId: input.offSessionRouteId,
    environment: input.environment,
    consentVersion: String(PROVIDER_RECURRING_CONSENT_VERSION),
    consentTextHash: providerRecurringConsentTermsHash(),
    localClientId: input.clientId,
    usage: "RECURRING",
  }
  const expectedSetupFingerprint = `setup_${createHash("sha256")
    .update(fingerprintProviderSetupMetadata(expectedProviderMetadata))
    .digest("hex")}`
  const exactProviderMetadata = Object.entries(expectedProviderMetadata).every(
    ([key, value]) => input.setup.metadata[key] === value
  )
  if (
    input.setup.status !== "SUCCEEDED" ||
    input.setup.providerSetupId !== input.operation.providerResourceId ||
    input.setup.providerCustomerId !== input.externalCustomerId ||
    !input.setup.providerMandateId ||
    input.setup.usage !== "RECURRING" ||
    !method ||
    method.providerCustomerId !== input.externalCustomerId ||
    method.status !== "ACTIVE" ||
    !method.reusable ||
    (!exactProviderMetadata && !matchesProviderSetupFingerprint(
      input.provider, input.setup.metadata.setupFingerprint, expectedSetupFingerprint
    )) ||
    requestMetadata?.setupRouteId !== input.setupRouteId ||
    requestMetadata.offSessionRouteId !== input.offSessionRouteId ||
    requestMetadata.environment !== input.environment
  ) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "SETUP_NOT_CONFIRMED",
      "The processor has not confirmed this exact recurring Vault payment method. No billing change was made."
    )
  }
  const expiryBoundary =
    method.expiryYear && method.expiryMonth
      ? new Date(Date.UTC(method.expiryYear, method.expiryMonth, 1))
      : null
  if (expiryBoundary && expiryBoundary <= new Date()) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "SETUP_NOT_CONFIRMED",
      "This payment method is expired. Please enter another card."
    )
  }
  return method
}

async function loadCompletedVaultPaymentRecovery(input: {
  studioId: string
  clientId: string
  vaultSubscriberId: string
}) {
  const subscriber = await db.vaultSubscriber.findFirst({
    where: {
      id: input.vaultSubscriberId,
      clientId: input.clientId,
      teacherId: null,
      userId: null,
      stripeProcessor: "PROVIDER_NEUTRAL",
      status: "active",
      plan: { studioId: input.studioId },
    },
    include: {
      providerBillingAgreements: {
        orderBy: [{ version: "desc" }, { createdAt: "desc" }],
        include: {
          providerAccount: true,
          providerCustomer: true,
          providerPaymentMethod: true,
          storedPaymentMandate: {
            include: {
              setupPaymentOperation: {
                include: {
                  credentialVersion: {
                    select: { providerAccountId: true },
                  },
                  providerBillingAgreement: {
                    select: { id: true, status: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  })
  if (!subscriber) return null
  const authority = resolveSingleProviderBillingAuthority(
    subscriber.providerBillingAgreements
  )
  if (authority.kind !== "EXACT") return null
  const agreement = authority.authority
  const account = agreement.providerAccount
  const customer = agreement.providerCustomer
  const method = agreement.providerPaymentMethod
  const mandate = agreement.storedPaymentMandate
  const operation = mandate?.setupPaymentOperation
  const agreementMetadata = jsonRecord(agreement.metadata)
  const recoveryMetadata = jsonRecord(
    agreementMetadata?.paymentMethodRecovery
  )
  const requestMetadata = jsonRecord(operation?.requestMetadata)
  const responseMetadata = jsonRecord(operation?.responseMetadata)
  if (
    agreement.billingMode !== "CURRENT_SCHEDULED" ||
    agreement.status !== "ACTIVE" ||
    agreement.vaultSubscriberId !== subscriber.id ||
    agreement.clientBookingPlanId ||
    agreement.vaultBundleSubscriptionId ||
    account.studioId !== input.studioId ||
    account.status !== "ACTIVE" ||
    !account.acceptsNewPayments ||
    !method ||
    !mandate ||
    !operation ||
    subscriber.stripeConnectedAccountId !== account.id ||
    customer.providerAccountId !== account.id ||
    customer.clientId !== input.clientId ||
    customer.status !== "ACTIVE" ||
    method.providerAccountId !== account.id ||
    method.providerCustomerId !== customer.id ||
    method.clientId !== input.clientId ||
    method.status !== "ACTIVE" ||
    !method.reusable ||
    mandate.providerAccountId !== account.id ||
    mandate.providerCustomerId !== customer.id ||
    mandate.providerPaymentMethodId !== method.id ||
    mandate.status !== "ACTIVE" ||
    mandate.initialPaymentId !== null ||
    mandate.setupPaymentOperationId !== operation.id ||
    operation.type !== "SETUP_PAYMENT_METHOD" ||
    operation.status !== "SUCCEEDED" ||
    operation.providerBillingAgreement?.id !== recoveryMetadata?.oldAgreementId ||
    operation.providerBillingAgreement?.status !== "SUPERSEDED" ||
    recoveryMetadata?.setupPaymentOperationId !== operation.id ||
    recoveryMetadata.noChargeCreated !== true ||
    requestMetadata?.purpose !== VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE ||
    requestMetadata.vaultSubscriberId !== subscriber.id ||
    requestMetadata.clientId !== input.clientId ||
    responseMetadata?.canonicalReadVerified !== true ||
    responseMetadata.providerSetupId !== operation.providerResourceId ||
    responseMetadata.providerCustomerId !== customer.externalCustomerId ||
    responseMetadata.providerPaymentMethodId !== method.externalPaymentMethodId
    || responseMetadata.providerMandateId !== mandate.externalMandateId
  ) {
    return null
  }
  try {
    assertStoredPaymentAuthority({
      authority: {
        provider: account.provider,
        providerAccountId: account.id,
        providerAccountScopeId: account.externalMerchantAccountId,
        studioId: input.studioId,
        clientId: input.clientId,
        providerCustomerRefId: customer.id,
        externalProviderCustomerId: customer.externalCustomerId,
        providerPaymentMethodRefId: method.id,
        externalProviderPaymentMethodId: method.externalPaymentMethodId,
        mandateId: mandate.id,
        mandateStatus: mandate.status,
        mandateUsage: mandate.usage,
        consentVersion: mandate.consentVersion,
        termsTextHash: mandate.termsTextHash,
        consentedAt: mandate.consentedAt,
        expiresAt: mandate.expiresAt,
        initialPaymentId: null,
        initialPaymentStatus: null,
        initialProviderTransactionId: null,
        setupPaymentOperationId: operation.id,
        setupOperation: {
          id: operation.id,
          type: operation.type,
          status: operation.status,
          studioId: operation.studioId,
          providerAccountId: operation.providerAccountId,
          providerResourceId: operation.providerResourceId,
          credentialProviderAccountId:
            operation.credentialVersion?.providerAccountId || null,
          requestMetadata: operation.requestMetadata,
          responseMetadata: operation.responseMetadata,
        },
        paymentMethodStatus: method.status,
        paymentMethodReusable: method.reusable,
      },
      expectedProvider: account.provider,
      expectedProviderAccountId: account.id,
      expectedClientId: input.clientId,
      requiredUsage: "RECURRING",
    })
  } catch {
    return null
  }
  return { subscriber, agreement, operation }
}

export async function prepareProviderVaultPaymentMethodRecovery(input: {
  studioId: string
  clientId: string
  vaultSubscriberId: string
  consentRequest: unknown
  now?: Date
}): Promise<PreparedRecovery | { completed: true; message: string }> {
  const completed = await loadCompletedVaultPaymentRecovery(input)
  if (completed) {
    return {
      completed: true,
      message:
        "The replacement Vault payment method has already been verified. No new setup or charge was created.",
    }
  }
  const now = input.now || new Date()
  const consent = createRecoveryConsent(input.consentRequest, now)
  const { subscriber, client, oldAgreement } = await loadRecoverySubscription({
    ...input,
    now,
  })
  const environment = paymentProviderRuntimeEnvironment()
  const [setupRoute, offSessionRoute] = await Promise.all([
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: null,
      currency: subscriber.plan.currency,
      purpose: "SAVED_METHOD_SETUP",
      environment,
      at: now,
    }),
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: null,
      currency: subscriber.plan.currency,
      purpose: "OFF_SESSION",
      environment,
      at: now,
    }),
  ]).catch(() => {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "ROUTE_UNAVAILABLE",
      "No single active payment account is ready to save and later charge a Vault payment method. The studio must finish configuring both routes first.",
      true
    )
  })
  if (setupRoute.providerAccountId !== offSessionRoute.providerAccountId) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "ROUTE_UNAVAILABLE",
      "Vault payment-method setup and renewal are routed to different processor accounts. The studio must correct the routes before billing can resume.",
      true
    )
  }
  await assertNoOldAgreementWrites(db, {
    agreementId: oldAgreement.id,
    vaultSubscriberId: subscriber.id,
    subscriberCurrentPeriodEnd: subscriber.currentPeriodEnd,
  })
  const execution = await getPaymentProviderExecutionResolver()
    .resolve({
      providerAccountId: offSessionRoute.providerAccountId,
      expectedStudioId: input.studioId,
      locationId: null,
      purpose: "NEW_PAYMENT",
      requiredCapability: "OFF_SESSION_PAYMENTS",
      now,
    })
    .catch(() => {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "PROVIDER_UNSUPPORTED",
        "The replacement payment account cannot securely save and verify a recurring Vault payment method.",
        true
      )
    })
  if (
    !execution.adapter.createCustomer ||
    !execution.adapter.createPaymentMethodSetup ||
    !execution.adapter.retrievePaymentMethodSetup ||
    !execution.adapter.chargeSavedPaymentMethod
  ) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "This processor cannot securely verify a replacement recurring payment method yet. No billing change was made.",
      true
    )
  }
  let providerCustomer = await db.providerCustomer.findUnique({
    where: {
      providerAccountId_clientId: {
        providerAccountId: offSessionRoute.providerAccountId,
        clientId: client.id,
      },
    },
  })
  if (providerCustomer) {
    if (
      providerCustomer.studioId !== input.studioId ||
      providerCustomer.status !== "ACTIVE"
    ) {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "The replacement processor customer identity is unavailable. The studio must review it.",
        true
      )
    }
  } else {
    const result = await execution.adapter.createCustomer(execution.context, {
      localClientId: client.id,
      idempotencyKey: buildProviderIdempotencyKey(
        `vault-replacement-customer:${offSessionRoute.providerAccountId}:${client.id}`
      ),
      email: client.email.trim().toLowerCase(),
      firstName: client.firstName,
      lastName: client.lastName,
      phone: client.phone || null,
      metadata: {
        studioId: input.studioId,
        clientId: client.id,
        purpose: VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE,
        vaultSubscriberId: subscriber.id,
      },
    })
    providerCustomer = await persistExactCustomer({
      studioId: input.studioId,
      clientId: client.id,
      providerAccountId: offSessionRoute.providerAccountId,
      externalCustomerId: safeReference(
        result.providerCustomerId,
        "Provider customer"
      ),
      email: client.email.trim().toLowerCase(),
    })
  }
  const operation = await reserveSetupOperation({
    studioId: input.studioId,
    clientId: input.clientId,
    vaultSubscriberId: subscriber.id,
    oldAgreementId: oldAgreement.id,
    providerAccountId: offSessionRoute.providerAccountId,
    credentialVersionId: execution.credentialVersionId,
    setupRouteId: setupRoute.routeId,
    offSessionRouteId: offSessionRoute.routeId,
    environment,
    externalCustomerId: providerCustomer.externalCustomerId,
    consent,
  })
  const completedAgreement =
    operation.status === "SUCCEEDED"
      ? await db.providerBillingAgreement.findFirst({
          where: {
            vaultSubscriberId: subscriber.id,
            providerAccountId: operation.providerAccountId,
            status: "ACTIVE",
            storedPaymentMandate: {
              is: { setupPaymentOperationId: operation.id, status: "ACTIVE" },
            },
            metadata: {
              path: ["paymentMethodRecovery", "setupPaymentOperationId"],
              equals: operation.id,
            },
          },
          select: { id: true },
        })
      : null
  const replay = vaultProviderPaymentRecoveryReplay({
    operationStatus: operation.status,
    providerResourceId: operation.providerResourceId,
    exactActiveAgreementExists: Boolean(completedAgreement),
  })
  if (replay === "COMPLETE") {
    return {
      completed: true,
      message:
        "The replacement Vault payment method has already been verified. Refresh the page to see the updated billing status.",
    }
  }
  if (replay === "RESUME_CANONICAL_FINALIZATION") {
    const finalized =
      operation.lastErrorCode === LOCAL_AUTHORITY_ACTIVATION_REQUIRED
        ? await replaySucceededProviderVaultPaymentMethodAuthorityActivation({
            operationId: operation.id,
            now,
          })
        : await confirmProviderVaultPaymentMethodRecovery({
            studioId: input.studioId,
            clientId: input.clientId,
            vaultSubscriberId: subscriber.id,
            operationId: operation.id,
            providerSetupId: operation.providerResourceId as string,
            now,
          })
    return { completed: true, message: finalized.message }
  }
  if (replay === "MANUAL_REVIEW") {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "A previous Vault payment-method setup could not be safely resolved. The studio must review it before another attempt.",
      true
    )
  }
  const setupClaim = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${operation.id} FOR UPDATE`
    )
    const current = await tx.paymentOperation.findFirst({
      where: {
        id: operation.id,
        studioId: input.studioId,
        providerAccountId: operation.providerAccountId,
        credentialVersionId: operation.credentialVersionId,
        providerBillingAgreementId: oldAgreement.id,
        operationKey: operation.operationKey,
        requestFingerprint: operation.requestFingerprint,
        idempotencyKey: operation.idempotencyKey,
        type: "SETUP_PAYMENT_METHOD",
      },
    })
    if (!current?.idempotencyKey) {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The Vault setup identity changed before it could be opened. The studio must review it.",
        true
      )
    }
    const claimDecision = vaultProviderPaymentRecoverySetupClaimDecision({
      status: current.status,
      leaseExpiresAt: current.leaseExpiresAt,
      lastAttemptAt: current.lastAttemptAt,
      now,
    })
    if (claimDecision === "BLOCKED") {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The secure Vault payment-method form is already being opened. Please wait briefly, then refresh."
      )
    }
    if (claimDecision === "RECLAIM_EXPIRED") {
      await tx.paymentOperationAttempt.updateMany({
        where: { operationId: current.id, status: "IN_PROGRESS" },
        data: {
          status: "OUTCOME_UNKNOWN",
          completedAt: now,
          errorCode: "SETUP_LEASE_EXPIRED_RECLAIMED",
          errorMessage:
            "The prior Vault setup request did not persist a local result before its lease expired.",
        },
      })
    }
    const leaseOwner = randomUUID()
    const leaseExpiresAt = new Date(
      now.getTime() + VAULT_PAYMENT_METHOD_SETUP_LEASE_MS
    )
    const claimed = await tx.paymentOperation.updateMany({
      where: {
        id: current.id,
        status: current.status,
        leaseOwner: current.leaseOwner,
        leaseExpiresAt: current.leaseExpiresAt,
        attemptCount: current.attemptCount,
      },
      data: {
        status: "IN_PROGRESS",
        attemptCount: { increment: 1 },
        lastAttemptAt: now,
        leaseOwner,
        leaseExpiresAt,
        lastErrorCode: null,
        lastErrorMessage: null,
      },
    })
    if (claimed.count !== 1) {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The Vault payment-method recovery changed while it was being opened. Please refresh and try again."
      )
    }
    const attempt = await tx.paymentOperationAttempt.create({
      data: {
        operationId: current.id,
        attemptNumber: current.attemptCount + 1,
        status: "IN_PROGRESS",
      },
    })
    return {
      attempt,
      leaseOwner,
      idempotencyKey: current.idempotencyKey,
      expectedProviderSetupId: current.providerResourceId,
      reclaimed: claimDecision === "RECLAIM_EXPIRED",
    }
  })
  let setup
  try {
    setup = await execution.adapter.createPaymentMethodSetup(
      execution.context,
      {
        localClientId: subscriber.clientId as string,
        providerCustomerId: providerCustomer.externalCustomerId,
        customerName: [
          subscriber.client?.firstName,
          subscriber.client?.lastName,
        ]
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim())
          .filter(Boolean)
          .join(" "),
        customerEmail: subscriber.client?.email.trim().toLowerCase() || "",
        currency: subscriber.plan.currency,
        usage: "RECURRING",
        idempotencyKey: setupClaim.idempotencyKey,
        returnUrl: (() => {
          const url = new URL(
            `/${encodeURIComponent(subscriber.plan.studio.subdomain)}/account`,
            consent.termsUrl
          )
          url.searchParams.set("tab", "subscriptions")
          url.searchParams.set("billingReturn", "provider-setup")
          url.searchParams.set("billingOwner", "provider-neutral")
          url.searchParams.set("billingResource", "vault")
          url.searchParams.set("billingAction", subscriber.id)
          url.searchParams.set("billingOperation", operation.id)
          return url.toString()
        })(),
        consentVersion: consent.version,
        consentTextHash: consent.termsTextHash,
        metadata: {
          purpose: VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE,
          studioId: input.studioId,
          clientId: subscriber.clientId as string,
          vaultSubscriberId: subscriber.id,
          billingAgreementId: oldAgreement.id,
          paymentOperationId: operation.id,
          setupRouteId: setupRoute.routeId,
          offSessionRouteId: offSessionRoute.routeId,
          environment,
          consentVersion: String(consent.version),
          consentTextHash: consent.termsTextHash,
        },
      }
    )
  } catch {
    await db.$transaction(async (tx) => {
      const operationUpdated = await tx.paymentOperation.updateMany({
        where: {
          id: operation.id,
          status: "IN_PROGRESS",
          leaseOwner: setupClaim.leaseOwner,
        },
        data: {
          status: "RETRYABLE_FAILED",
          lastErrorCode: "SETUP_CREATE_FAILED",
          lastErrorMessage: "The provider setup could not be opened.",
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      })
      const attemptUpdated = await tx.paymentOperationAttempt.updateMany({
        where: {
          id: setupClaim.attempt.id,
          operationId: operation.id,
          status: "IN_PROGRESS",
        },
        data: {
          status: "RETRYABLE_FAILED",
          completedAt: new Date(),
          errorCode: "SETUP_CREATE_FAILED",
          errorMessage: "The provider setup could not be opened.",
        },
      })
      if (operationUpdated.count !== 1 || attemptUpdated.count !== 1) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The Vault setup lease changed while the processor request was running. Please refresh before trying again."
        )
      }
    })
    throw new ProviderVaultPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "The secure payment-method form could not be opened. No charge was made. Please try again."
    )
  }
  const providerSetupId = safeReference(setup.providerSetupId, "Provider setup")
  if (
    setupClaim.expectedProviderSetupId &&
    setupClaim.expectedProviderSetupId !== providerSetupId
  ) {
    await db.$transaction(async (tx) => {
      const operationUpdated = await tx.paymentOperation.updateMany({
        where: {
          id: operation.id,
          status: "IN_PROGRESS",
          leaseOwner: setupClaim.leaseOwner,
        },
        data: {
          status: "OUTCOME_UNKNOWN",
          lastErrorCode: "SETUP_IDEMPOTENCY_IDENTITY_CHANGED",
          lastErrorMessage:
            "The provider returned a different setup reference for the same idempotency key.",
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      })
      const attemptUpdated = await tx.paymentOperationAttempt.updateMany({
        where: {
          id: setupClaim.attempt.id,
          operationId: operation.id,
          status: "IN_PROGRESS",
        },
        data: {
          status: "OUTCOME_UNKNOWN",
          providerResourceId: providerSetupId,
          completedAt: new Date(),
          errorCode: "SETUP_IDEMPOTENCY_IDENTITY_CHANGED",
        },
      })
      if (operationUpdated.count !== 1 || attemptUpdated.count !== 1) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The Vault setup lease changed while its processor identity was being checked. Please refresh."
        )
      }
    })
    throw new ProviderVaultPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The processor returned a different setup for the same Vault recovery request. No charge was made; the studio must review it.",
      true
    )
  }
  if (!vaultSetupPresentationIsSupported({
    presentation: setup.presentation,
    provider: execution.context.account.provider,
    environment,
  })) {
    await db.$transaction(async (tx) => {
      const operationUpdated = await tx.paymentOperation.updateMany({
        where: {
          id: operation.id,
          status: "IN_PROGRESS",
          leaseOwner: setupClaim.leaseOwner,
        },
        data: {
          status: "TERMINAL_FAILED",
          providerResourceId: providerSetupId,
          completedAt: new Date(),
          lastErrorCode: "UNSUPPORTED_SETUP_PRESENTATION",
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      })
      const attemptUpdated = await tx.paymentOperationAttempt.updateMany({
        where: {
          id: setupClaim.attempt.id,
          operationId: operation.id,
          status: "IN_PROGRESS",
        },
        data: {
          status: "TERMINAL_FAILED",
          providerResourceId: providerSetupId,
          completedAt: new Date(),
          errorCode: "UNSUPPORTED_SETUP_PRESENTATION",
        },
      })
      if (operationUpdated.count !== 1 || attemptUpdated.count !== 1) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The Vault setup lease changed while its presentation was being checked. Please refresh."
        )
      }
    })
    throw new ProviderVaultPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "This processor's secure replacement-payment form is not supported yet. No charge was made.",
      true
    )
  }
  await db.$transaction(async (tx) => {
    const operationUpdated = await tx.paymentOperation.updateMany({
      where: {
        id: operation.id,
        status: "IN_PROGRESS",
        leaseOwner: setupClaim.leaseOwner,
      },
      data: {
        status: "REQUIRES_ACTION",
        providerResourceId: providerSetupId,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
      },
    })
    const attemptUpdated = await tx.paymentOperationAttempt.updateMany({
      where: {
        id: setupClaim.attempt.id,
        operationId: operation.id,
        status: "IN_PROGRESS",
      },
      data: {
        status: "REQUIRES_ACTION",
        providerResourceId: providerSetupId,
        completedAt: new Date(),
        responseMetadata: {
          setupLeaseReclaimed: setupClaim.reclaimed,
          fixedIdempotencyKeyReused: true,
          noChargeCreated: true,
        },
      },
    })
    if (operationUpdated.count !== 1 || attemptUpdated.count !== 1) {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The Vault setup lease changed before the processor result could be saved. Please refresh."
      )
    }
  })
  return {
    completed: false,
    operationId: operation.id,
    providerSetupId,
    provider: execution.context.account.provider,
    presentation: setup.presentation,
  }
}

async function activateVaultReplacementAtBoundary(input: {
  studioId: string
  clientId: string
  vaultSubscriberId: string
  oldAgreementId: string
  operationId: string
  setupRouteId: string
  offSessionRouteId: string
  environment: PaymentProviderEnvironment
  mandateId: string
  providerAccountId: string
  providerCustomerId: string
  providerPaymentMethodId: string
  externalPaymentMethodId: string
  now: Date
}) {
  return db.$transaction(
    async (tx) => {
      const authorityLockKey = providerPaymentMethodAuthorityLockKey({
        providerAccountId: input.providerAccountId,
        externalPaymentMethodId: input.externalPaymentMethodId,
      })
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${authorityLockKey}, 0))::text AS "lock"`
      )
      const recoveryLockKey = `vault-payment-recovery:${input.vaultSubscriberId}`
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${recoveryLockKey}, 0))::text AS "lock"`
      )
      const oldAccountIdentity = await tx.providerBillingAgreement.findUnique({
        where: { id: input.oldAgreementId },
        select: { providerAccountId: true },
      })
      if (!oldAccountIdentity) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The previous Vault agreement disappeared before recovery completed.",
          true
        )
      }
      for (const accountId of [
        ...new Set([
          oldAccountIdentity.providerAccountId,
          input.providerAccountId,
        ]),
      ].sort()) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${accountId} AND "studioId" = ${input.studioId} FOR UPDATE`
        )
      }
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentProviderCredentialVersion" WHERE id = (SELECT "credentialVersionId" FROM "PaymentOperation" WHERE id = ${input.operationId}) FOR UPDATE`
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ProviderCustomer" WHERE id = ${input.providerCustomerId} FOR UPDATE`
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ProviderPaymentMethod" WHERE id = ${input.providerPaymentMethodId} FOR UPDATE`
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "StoredPaymentMandate" WHERE id = ${input.mandateId} FOR UPDATE`
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${input.vaultSubscriberId} FOR UPDATE`
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "vaultSubscriberId" = ${input.vaultSubscriberId} ORDER BY id FOR UPDATE`
      )

      const [subscriber, account, customer, method, mandate, operation, routes] =
        await Promise.all([
          tx.vaultSubscriber.findFirst({
            where: {
              id: input.vaultSubscriberId,
              clientId: input.clientId,
              teacherId: null,
              userId: null,
              stripeProcessor: "PROVIDER_NEUTRAL",
              plan: { studioId: input.studioId },
            },
            include: { plan: { select: { currency: true } } },
          }),
          tx.paymentProviderAccount.findFirst({
            where: {
              id: input.providerAccountId,
              studioId: input.studioId,
              ownership: "STUDIO_OWNED",
              connectionType: { not: "LEGACY_CONNECT" },
              status: "ACTIVE",
              acceptsNewPayments: true,
              disabledAt: null,
              environment: input.environment,
            },
            include: {
              capabilities: { select: { capability: true, status: true } },
              credentialVersions: {
                where: {
                  status: "ACTIVE",
                  validFrom: { lte: input.now },
                  revokedAt: null,
                  OR: [{ expiresAt: null }, { expiresAt: { gt: input.now } }],
                },
                select: {
                  id: true,
                  authScheme: true,
                  status: true,
                  validFrom: true,
                  expiresAt: true,
                  revokedAt: true,
                },
              },
            },
          }),
          tx.providerCustomer.findUnique({
            where: { id: input.providerCustomerId },
          }),
          tx.providerPaymentMethod.findUnique({
            where: { id: input.providerPaymentMethodId },
          }),
          tx.storedPaymentMandate.findFirst({
            where: {
              id: input.mandateId,
              studioId: input.studioId,
              clientId: input.clientId,
              providerAccountId: input.providerAccountId,
              providerCustomerId: input.providerCustomerId,
              providerPaymentMethodId: input.providerPaymentMethodId,
              setupPaymentOperationId: input.operationId,
              usage: "RECURRING",
              status: "ACTIVE",
              supersededById: null,
            },
            include: {
              setupPaymentOperation: {
                include: {
                  credentialVersion: {
                    select: { providerAccountId: true },
                  },
                },
              },
            },
          }),
          tx.paymentOperation.findFirst({
            where: {
              id: input.operationId,
              studioId: input.studioId,
              providerAccountId: input.providerAccountId,
              providerBillingAgreementId: input.oldAgreementId,
              type: "SETUP_PAYMENT_METHOD",
              status: "SUCCEEDED",
            },
          }),
          tx.paymentRoute.findMany({
            where: {
              studioId: input.studioId,
              locationId: null,
              locationScopeKey: paymentLocationScopeKey(null),
              providerAccountId: input.providerAccountId,
              purpose: { in: ["SAVED_METHOD_SETUP", "OFF_SESSION"] },
              environment: input.environment,
              status: "ACTIVE",
              effectiveFrom: { lte: input.now },
              OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: input.now } }],
            },
          }),
        ])
      if (
        !subscriber ||
        !account ||
        !customer ||
        !method ||
        !mandate ||
        !operation
      ) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "MANUAL_REVIEW_REQUIRED",
          "The Vault subscription or replacement authority changed while the payment method was being verified. The studio must review it.",
          true
        )
      }
      const requestMetadata = jsonRecord(operation.requestMetadata)
      const responseMetadata = jsonRecord(operation.responseMetadata)
      const available = new Set(
        account.capabilities
          .filter((entry) => entry.status === "AVAILABLE")
          .map((entry) => entry.capability)
      )
      const exactSetupRoutes = routes.filter(
        (route) => route.purpose === "SAVED_METHOD_SETUP"
      )
      const exactOffSessionRoutes = routes.filter(
        (route) => route.purpose === "OFF_SESSION"
      )
      if (
        !operation.credentialVersionId ||
        !paymentProviderAccountHasUsableCredential(account, input.now) ||
        !account.credentialVersions.some(
          (credential) => credential.id === operation.credentialVersionId
        ) ||
        !available.has("SAVED_PAYMENT_METHODS") ||
        !available.has("OFF_SESSION_PAYMENTS") ||
        customer.providerAccountId !== account.id ||
        customer.studioId !== input.studioId ||
        customer.clientId !== input.clientId ||
        customer.status !== "ACTIVE" ||
        method.providerAccountId !== account.id ||
        method.providerCustomerId !== customer.id ||
        method.studioId !== input.studioId ||
        method.clientId !== input.clientId ||
        method.status !== "ACTIVE" ||
        !method.reusable ||
        method.externalPaymentMethodId !== input.externalPaymentMethodId ||
        requestMetadata?.purpose !== VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE ||
        requestMetadata.vaultSubscriberId !== input.vaultSubscriberId ||
        requestMetadata.oldAgreementId !== input.oldAgreementId ||
        requestMetadata.setupRouteId !== input.setupRouteId ||
        requestMetadata.offSessionRouteId !== input.offSessionRouteId ||
        requestMetadata.environment !== input.environment ||
        responseMetadata?.canonicalReadVerified !== true ||
        responseMetadata.providerSetupId !== operation.providerResourceId ||
        responseMetadata.providerCustomerId !== customer.externalCustomerId ||
        responseMetadata.providerPaymentMethodId !== method.externalPaymentMethodId ||
        responseMetadata.providerMandateId !== mandate.externalMandateId ||
        exactSetupRoutes.length !== 1 ||
        exactSetupRoutes[0].id !== input.setupRouteId ||
        exactSetupRoutes[0].currency !== subscriber.plan.currency.toLowerCase() ||
        exactOffSessionRoutes.length !== 1 ||
        exactOffSessionRoutes[0].id !== input.offSessionRouteId ||
        exactOffSessionRoutes[0].currency !== subscriber.plan.currency.toLowerCase()
      ) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "MANUAL_REVIEW_REQUIRED",
          "The replacement payment account, method, or routes changed before activation. The studio must review it.",
          true
        )
      }
      assertStoredPaymentAuthority({
        authority: {
          provider: account.provider,
          providerAccountId: account.id,
          providerAccountScopeId: account.externalMerchantAccountId,
          studioId: input.studioId,
          clientId: input.clientId,
          providerCustomerRefId: customer.id,
          externalProviderCustomerId: customer.externalCustomerId,
          providerPaymentMethodRefId: method.id,
          externalProviderPaymentMethodId: method.externalPaymentMethodId,
          mandateId: mandate.id,
          mandateStatus: mandate.status,
          mandateUsage: mandate.usage,
          consentVersion: mandate.consentVersion,
          termsTextHash: mandate.termsTextHash,
          consentedAt: mandate.consentedAt,
          expiresAt: mandate.expiresAt,
          initialPaymentId: mandate.initialPaymentId,
          initialPaymentStatus: null,
          initialProviderTransactionId: mandate.initialProviderTransactionId,
          setupPaymentOperationId: mandate.setupPaymentOperationId,
          setupOperation: mandate.setupPaymentOperation
            ? {
                id: mandate.setupPaymentOperation.id,
                type: mandate.setupPaymentOperation.type,
                status: mandate.setupPaymentOperation.status,
                studioId: mandate.setupPaymentOperation.studioId,
                providerAccountId:
                  mandate.setupPaymentOperation.providerAccountId,
                providerResourceId:
                  mandate.setupPaymentOperation.providerResourceId,
                credentialProviderAccountId:
                  mandate.setupPaymentOperation.credentialVersion
                    ?.providerAccountId || null,
                requestMetadata: mandate.setupPaymentOperation.requestMetadata,
                responseMetadata: mandate.setupPaymentOperation.responseMetadata,
              }
            : null,
          paymentMethodStatus: method.status,
          paymentMethodReusable: method.reusable,
        },
        expectedProvider: account.provider,
        expectedProviderAccountId: account.id,
        expectedClientId: input.clientId,
        requiredUsage: "RECURRING",
        now: input.now,
      })
      const agreements = await tx.providerBillingAgreement.findMany({
        where: { vaultSubscriberId: subscriber.id, studioId: input.studioId },
        orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      })
      const recoveryAgreement = agreements.find((agreement) => {
        const metadata = jsonRecord(agreement.metadata)
        const recovery = jsonRecord(metadata?.paymentMethodRecovery)
        return (
          agreement.storedPaymentMandateId === mandate.id &&
          recovery?.setupPaymentOperationId === operation.id
        )
      })
      if (recoveryAgreement) {
        const completedAuthority = resolveSingleProviderBillingAuthority(
          agreements
        )
        if (
          recoveryAgreement.status !== "ACTIVE" ||
          recoveryAgreement.providerAccountId !== account.id ||
          completedAuthority.kind !== "EXACT" ||
          completedAuthority.authority.id !== recoveryAgreement.id ||
          subscriber.status !== "active" ||
          subscriber.stripeConnectedAccountId !== account.id
        ) {
          throw new ProviderVaultPaymentMethodRecoveryError(
            "RECOVERY_CONFLICT",
            "A prior Vault recovery exists but is not an exact active replay.",
            true
          )
        }
        if (operation.lastErrorCode === LOCAL_AUTHORITY_ACTIVATION_REQUIRED) {
          const cleared = await tx.paymentOperation.updateMany({
            where: {
              id: operation.id,
              status: "SUCCEEDED",
              lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
            },
            data: {
              nextRetryAt: null,
              lastErrorCode: null,
              lastErrorMessage: null,
            },
          })
          if (cleared.count !== 1) {
            throw new ProviderVaultPaymentMethodRecoveryError(
              "RECOVERY_CONFLICT",
              "The local Vault authority activation marker changed during replay.",
              true
            )
          }
        } else if (operation.lastErrorCode !== null) {
          throw new ProviderVaultPaymentMethodRecoveryError(
            "RECOVERY_CONFLICT",
            "The completed local Vault authority has an unexpected operation marker.",
            true
          )
        }
        return recoveryAgreement
      }
      const authority = resolveSingleProviderBillingAuthority(agreements)
      if (operation.lastErrorCode !== LOCAL_AUTHORITY_ACTIVATION_REQUIRED) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The local Vault authority activation marker is missing.",
          true
        )
      }
      if (
        authority.kind !== "EXACT" ||
        authority.authority.id !== input.oldAgreementId
      ) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "MANUAL_REVIEW_REQUIRED",
          "Vault billing authority became missing or ambiguous before activation.",
          true
        )
      }
      const oldAgreement = authority.authority
      const boundary = boundaryForLoadedSubscription({
        subscriber,
        agreement: oldAgreement,
        now: input.now,
      })
      if (!boundary.eligible) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "MANUAL_REVIEW_REQUIRED",
          "The paid Vault period or previous billing authority changed before activation.",
          true
        )
      }
      await assertNoOldAgreementWrites(tx, {
        agreementId: oldAgreement.id,
        vaultSubscriberId: subscriber.id,
        subscriberCurrentPeriodEnd: subscriber.currentPeriodEnd,
        excludedOperationId: operation.id,
      })
      const latestVersion = agreements.reduce(
        (maximum, agreement) => Math.max(maximum, agreement.version),
        0
      )
      const oldMandateDisposition =
        await supersedeStoredMandateOnlyWhenUnshared(tx, {
          studioId: input.studioId,
          clientId: input.clientId,
          oldAgreementId: oldAgreement.id,
          oldMandateId: oldAgreement.storedPaymentMandateId,
          replacementMandateId: mandate.id,
        })
      await tx.providerBillingAgreement.update({
        where: { id: oldAgreement.id },
        data: {
          status: "SUPERSEDED",
          effectiveUntil: boundary.effectiveAt,
          metadata: mergeRecoveryMetadata(oldAgreement.metadata, {
            action: "SUPERSEDE_AT_BOUNDARY",
            effectiveAt: boundary.effectiveAt.toISOString(),
            replacementSetupOperationId: operation.id,
            replacementProviderAccountId: account.id,
            noChargeCreated: true,
            oldMandateDisposition,
          }),
        },
      })
      const agreement = await tx.providerBillingAgreement.create({
        data: {
          studioId: input.studioId,
          vaultSubscriberId: subscriber.id,
          providerAccountId: account.id,
          providerCustomerId: customer.id,
          providerPaymentMethodId: method.id,
          storedPaymentMandateId: mandate.id,
          version: latestVersion + 1,
          billingMode: "CURRENT_SCHEDULED",
          status: "ACTIVE",
          effectiveFrom: boundary.effectiveAt,
          currentPeriodStart: subscriber.currentPeriodStart,
          currentPeriodEnd: subscriber.currentPeriodEnd,
          metadata: {
            version: 1,
            source: "provider_vault_payment_method_recovery",
            paymentMethodRecovery: {
              action: "ACTIVATE_AT_BOUNDARY",
              effectiveAt: boundary.effectiveAt.toISOString(),
              oldAgreementId: oldAgreement.id,
              setupPaymentOperationId: operation.id,
              setupRouteId: input.setupRouteId,
              offSessionRouteId: input.offSessionRouteId,
              noChargeCreated: true,
              paidAccessPreserved: true,
            },
          },
        },
      })
      await tx.providerPaymentMethod.updateMany({
        where: {
          providerAccountId: account.id,
          clientId: input.clientId,
          id: { not: method.id },
          isDefault: true,
        },
        data: { isDefault: false },
      })
      await tx.providerPaymentMethod.update({
        where: { id: method.id },
        data: { isDefault: true },
      })
      const activated = await tx.vaultSubscriber.updateMany({
        where: {
          id: subscriber.id,
          clientId: input.clientId,
          status: { in: [...RECOVERABLE_VAULT_STATUSES] },
          currentPeriodStart: subscriber.currentPeriodStart,
          currentPeriodEnd: subscriber.currentPeriodEnd,
          cancelledAt: null,
        },
        data: {
          status: "active",
          stripeProcessor: "PROVIDER_NEUTRAL",
          stripeConnectedAccountId: account.id,
        },
      })
      if (activated.count !== 1) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The Vault subscription changed before the safe billing switch could be scheduled.",
          true
        )
      }
      const cleared = await tx.paymentOperation.updateMany({
        where: {
          id: operation.id,
          status: "SUCCEEDED",
          lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
        },
        data: {
          nextRetryAt: null,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      })
      if (cleared.count !== 1) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The local Vault authority activation marker changed before activation committed.",
          true
        )
      }
      return agreement
    },
    { maxWait: 10_000, timeout: 30_000 }
  )
}

export async function confirmProviderVaultPaymentMethodRecovery(input: {
  studioId: string
  clientId: string
  vaultSubscriberId: string
  operationId: string
  providerSetupId: string
  providerConfirmationToken?: string | null
  now?: Date
}) {
  const now = input.now || new Date()
  const operation = await db.paymentOperation.findFirst({
    where: {
      id: input.operationId,
      studioId: input.studioId,
      type: "SETUP_PAYMENT_METHOD",
      providerResourceId: input.providerSetupId,
      status: { in: ["REQUIRES_ACTION", "SUCCEEDED"] },
    },
    include: {
      providerAccount: true,
      providerBillingAgreement: true,
      credentialVersion: { select: { id: true, providerAccountId: true } },
      attempts: {
        orderBy: { attemptNumber: "desc" },
        take: 2,
        select: {
          id: true,
          attemptNumber: true,
          status: true,
          providerResourceId: true,
        },
      },
    },
  })
  const metadata = jsonRecord(operation?.requestMetadata)
  const consent = parseOperationConsent(operation?.requestMetadata)
  if (
    !operation ||
    !consent ||
    metadata?.studioId !== input.studioId ||
    metadata.clientId !== input.clientId ||
    metadata.vaultSubscriberId !== input.vaultSubscriberId ||
    metadata.providerAccountId !== operation.providerAccountId ||
    typeof metadata.setupRouteId !== "string" ||
    typeof metadata.offSessionRouteId !== "string" ||
    typeof metadata.oldAgreementId !== "string" ||
    typeof metadata.externalCustomerId !== "string" ||
    !operation.providerBillingAgreement ||
    operation.providerBillingAgreement.id !== metadata.oldAgreementId ||
    operation.credentialVersion?.providerAccountId !==
      operation.providerAccountId
  ) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "RECOVERY_CONFLICT",
      "This payment-method setup does not match the signed-in Vault subscriber.",
      true
    )
  }
  const completed = await loadCompletedVaultPaymentRecovery(input)
  if (completed) {
    return {
      success: true,
      message:
        "Payment method verified. Vault billing will resume at the next safe renewal date. No charge was made today.",
    }
  }
  const { subscriber, oldAgreement } = await loadRecoverySubscription({
    ...input,
    now,
  })
  if (oldAgreement.id !== metadata.oldAgreementId) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The Vault billing agreement changed while the payment form was open. The studio must review it.",
      true
    )
  }
  const environment = paymentProviderRuntimeEnvironment()
  const [setupRoute, offSessionRoute] = await Promise.all([
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: null,
      currency: subscriber.plan.currency,
      purpose: "SAVED_METHOD_SETUP",
      environment,
      at: now,
    }),
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: null,
      currency: subscriber.plan.currency,
      purpose: "OFF_SESSION",
      environment,
      at: now,
    }),
  ]).catch(() => [null, null] as const)
  if (
    !setupRoute ||
    !offSessionRoute ||
    setupRoute.routeId !== metadata.setupRouteId ||
    offSessionRoute.routeId !== metadata.offSessionRouteId ||
    setupRoute.providerAccountId !== operation.providerAccountId ||
    offSessionRoute.providerAccountId !== operation.providerAccountId
  ) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The Vault payment routes changed while the secure form was open. The studio must review it before billing can resume.",
      true
    )
  }
  const execution = await getPaymentProviderExecutionResolver()
    .resolve({
      providerAccountId: operation.providerAccountId,
      credentialVersionId: operation.credentialVersionId,
      expectedStudioId: input.studioId,
      locationId: null,
      purpose: "NEW_PAYMENT",
      requiredCapability: "OFF_SESSION_PAYMENTS",
      now,
    })
    .catch(() => null)
  if (!execution?.adapter.retrievePaymentMethodSetup) {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The processor can no longer verify this Vault payment method. The studio must review it.",
      true
    )
  }
  const providerSetupMetadata = {
    purpose: VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE,
    studioId: input.studioId,
    clientId: input.clientId,
    vaultSubscriberId: input.vaultSubscriberId,
    billingAgreementId: metadata.oldAgreementId,
    paymentOperationId: operation.id,
    setupRouteId: metadata.setupRouteId,
    offSessionRouteId: metadata.offSessionRouteId,
    environment,
    consentVersion: String(consent.version),
    consentTextHash: consent.termsTextHash,
  }
  const setup = await resolveProviderPaymentMethodSetup({
    adapter: execution.adapter,
    context: execution.context,
    providerSetupId: input.providerSetupId,
    providerConfirmationToken: input.providerConfirmationToken,
    request: {
      localClientId: input.clientId,
      providerCustomerId: metadata.externalCustomerId,
      currency: subscriber.plan.currency,
      usage: "RECURRING",
      idempotencyKey: operation.idempotencyKey || operation.operationKey,
      returnUrl: consent.termsUrl,
      consentVersion: consent.version,
      consentTextHash: consent.termsTextHash,
      metadata: providerSetupMetadata,
    },
  })
  const method = assertExactSetup({
    provider: execution.context.account.provider,
    operation,
    setup,
    studioId: input.studioId,
    clientId: input.clientId,
    vaultSubscriberId: input.vaultSubscriberId,
    oldAgreementId: metadata.oldAgreementId,
    setupRouteId: metadata.setupRouteId,
    offSessionRouteId: metadata.offSessionRouteId,
    environment,
    externalCustomerId: metadata.externalCustomerId,
  })
  const canonicalResponse = {
    version: 2,
    canonicalReadVerified: true,
    activationTarget: "VAULT",
    parentId: subscriber.id,
    provider: execution.context.account.provider,
    accountScopeId: execution.context.account.accountScopeId,
    providerAccountId: operation.providerAccountId,
    credentialVersionId: operation.credentialVersionId as string,
    providerSetupId: setup.providerSetupId,
    providerCustomerId: setup.providerCustomerId,
    providerPaymentMethodId: method.providerPaymentMethodId,
    providerMandateId: setup.providerMandateId,
    methodType: method.type.trim().toUpperCase(),
    methodBrand: method.brand?.trim().toLowerCase() || null,
    methodLast4: method.last4?.trim() || null,
    methodExpiryMonth: method.expiryMonth || null,
    methodExpiryYear: method.expiryYear || null,
    usage: "RECURRING",
    methodStatus: method.status,
    methodReusable: method.reusable,
    consentVersion: consent.version,
    consentTextHash: consent.termsTextHash,
    consentSource: consent.source,
    consentedAt: consent.consentedAt.toISOString(),
    termsUrl: consent.termsUrl,
    oldAgreementId: metadata.oldAgreementId,
    setupRouteId: metadata.setupRouteId,
    offSessionRouteId: metadata.offSessionRouteId,
    environment,
    verifiedAt: now.toISOString(),
    noChargeCreated: true,
  } satisfies Prisma.InputJsonObject
  const activationMarker = localAuthorityActivationMarker(now)
  if (operation.status !== "SUCCEEDED") {
    const latestAttempt = exactVaultSetupAttemptForCompletion({
      operationStatus: operation.status,
      providerSetupId: setup.providerSetupId,
      attempts: operation.attempts,
    })
    await db.$transaction(async (tx) => {
      const updated = await tx.paymentOperation.updateMany({
        where: {
          id: operation.id,
          status: "REQUIRES_ACTION",
          providerResourceId: setup.providerSetupId,
        },
        data: {
          status: "SUCCEEDED",
          completedAt: now,
          responseMetadata: canonicalResponse,
          ...activationMarker,
        },
      })
      const attemptUpdated = await tx.paymentOperationAttempt.updateMany({
        where: {
          id: latestAttempt.id,
          operationId: operation.id,
          attemptNumber: latestAttempt.attemptNumber,
          status: "REQUIRES_ACTION",
          providerResourceId: setup.providerSetupId,
        },
        data: {
          status: "SUCCEEDED",
          completedAt: now,
          responseMetadata: canonicalResponse,
        },
      })
      if (updated.count !== 1 || attemptUpdated.count !== 1) {
        throw new ProviderVaultPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The Vault payment-method setup changed while it was being confirmed. Please refresh and try again."
        )
      }
    })
  } else {
    const response = jsonRecord(operation.responseMetadata)
    exactVaultSetupAttemptForCompletion({
      operationStatus: operation.status,
      providerSetupId: setup.providerSetupId,
      attempts: operation.attempts,
    })
    if (
      response?.canonicalReadVerified !== true ||
      response.providerSetupId !== setup.providerSetupId ||
      response.providerCustomerId !== setup.providerCustomerId ||
      response.providerPaymentMethodId !== method.providerPaymentMethodId
    ) {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The completed Vault setup record does not match the processor. The studio must review it.",
        true
      )
    }
    const marked = await db.paymentOperation.updateMany({
      where: {
        id: operation.id,
        status: "SUCCEEDED",
        providerResourceId: setup.providerSetupId,
      },
      data: {
        responseMetadata: canonicalResponse,
        ...activationMarker,
      },
    })
    if (marked.count !== 1) {
      throw new ProviderVaultPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The completed Vault setup changed before local authority activation could be queued.",
        true
      )
    }
  }
  return replaySucceededProviderVaultPaymentMethodAuthorityActivation({
    operationId: operation.id,
    now,
  })
}

export async function replaySucceededProviderVaultPaymentMethodAuthorityActivation(input: {
  operationId: string
  now?: Date
}) {
  const now = input.now || new Date()
  const operation = await db.paymentOperation.findFirst({
    where: {
      id: input.operationId,
      type: "SETUP_PAYMENT_METHOD",
      status: "SUCCEEDED",
    },
    select: {
      id: true,
      type: true,
      status: true,
      studioId: true,
      providerAccountId: true,
      credentialVersionId: true,
      providerResourceId: true,
      lastErrorCode: true,
      requestMetadata: true,
      responseMetadata: true,
    },
  })
  const identity = operation
    ? parseSetupRecoveryRequestIdentity(operation)
    : null
  if (
    operation?.lastErrorCode === null &&
    identity?.target === "VAULT"
  ) {
    const completed = await loadCompletedVaultPaymentRecovery({
      studioId: identity.studioId,
      clientId: identity.clientId,
      vaultSubscriberId: identity.parentId,
    })
    if (completed) {
      return {
        success: true,
        message:
          "Payment method verified. The exact local Vault billing authority is already active and no charge was made today.",
      }
    }
  }
  const evidence = operation
    ? parseCanonicalSetupAuthorityEvidence(operation, now)
    : null
  if (!operation || !evidence || evidence.target !== "VAULT") {
    throw new ProviderVaultPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The saved canonical Vault setup evidence is incomplete or no longer exact. The studio must review it.",
      true
    )
  }
  const consent: RecoveryConsent = {
    version: PROVIDER_RECURRING_CONSENT_VERSION,
    source: "web_vault_payment_recovery",
    termsTextHash: evidence.consentTextHash,
    termsUrl: evidence.termsUrl,
    consentedAt: evidence.consentedAt,
  }
  const mandate = await recordVerifiedStoredPaymentAuthority({
    studioId: evidence.studioId,
    clientId: evidence.clientId,
    providerAccountId: evidence.providerAccountId,
    externalCustomerId: evidence.externalCustomerId,
    externalPaymentMethodId: evidence.externalPaymentMethodId,
    paymentMethodType: evidence.methodType,
    brand: evidence.methodBrand,
    last4: evidence.methodLast4,
    expiryMonth: evidence.methodExpiryMonth,
    expiryYear: evidence.methodExpiryYear,
    externalMandateId: evidence.externalMandateId,
    setupPaymentOperationId: operation.id,
    providerSetupId: evidence.providerSetupId,
    usage: "RECURRING",
    consent,
    evidence: {
      version: 2,
      authorityOrigin: "VERIFIED_PAYMENT_METHOD_SETUP",
      purpose: VAULT_PAYMENT_METHOD_RECOVERY_PURPOSE,
      setupPaymentOperationId: operation.id,
      providerSetupId: evidence.providerSetupId,
      vaultSubscriberId: evidence.parentId,
      oldAgreementId: evidence.oldAgreementId,
      setupRouteId: evidence.setupRouteId,
      offSessionRouteId: evidence.offSessionRouteId,
      environment: evidence.environment,
      noChargeCreated: true,
    },
  })
  await activateVaultReplacementAtBoundary({
    studioId: evidence.studioId,
    clientId: evidence.clientId,
    vaultSubscriberId: evidence.parentId,
    oldAgreementId: evidence.oldAgreementId,
    operationId: operation.id,
    setupRouteId: evidence.setupRouteId,
    offSessionRouteId: evidence.offSessionRouteId,
    environment: evidence.environment,
    mandateId: mandate.id,
    providerAccountId: evidence.providerAccountId,
    providerCustomerId: mandate.providerCustomerId,
    providerPaymentMethodId: mandate.providerPaymentMethodId,
    externalPaymentMethodId: evidence.externalPaymentMethodId,
    now,
  })
  return {
    success: true,
    message:
      "Payment method verified. Your paid Vault access is unchanged and billing will resume only at the next renewal date. No charge was made today.",
  }
}

export async function holdProviderVaultForPaymentRecoveryReview(input: {
  studioId: string
  clientId: string
  vaultSubscriberId: string
}) {
  await db.vaultSubscriber.updateMany({
    where: {
      id: input.vaultSubscriberId,
      clientId: input.clientId,
      teacherId: null,
      userId: null,
      stripeProcessor: "PROVIDER_NEUTRAL",
      status: { in: [...RECOVERABLE_VAULT_STATUSES] },
      plan: { studioId: input.studioId },
      providerBillingAgreements: {
        some: {
          billingMode: "CURRENT_SCHEDULED",
          status: { in: ["PAUSED", "BROKEN"] },
        },
      },
    },
    data: { status: "manual_review" },
  })
}
