import { createHash, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS } from "@/lib/membership-dunning"
import {
  assertPaymentOperationReplayMatches,
  buildPaymentOperationKey,
  buildProviderIdempotencyKey,
  fingerprintPaymentOperation,
} from "./payment-operations"
import { resolvePaymentRouteFromDatabase } from "./payment-routing-service"
import { paymentProviderAccountHasUsableCredential } from "./payment-routing"
import { resolveProviderPaymentMethodSetup } from "./provider-adapter"
import {
  getPaymentProviderExecutionResolver,
  paymentProviderRuntimeEnvironment,
} from "./provider-platform-runtime"
import {
  PROVIDER_RECURRING_CONSENT_VERSION,
  isProviderRecurringConsentRequest,
} from "./provider-recurring-consent"
import { providerRecurringConsentTermsHash } from "./provider-recurring-checkout"
import {
  recordVerifiedStoredPaymentAuthority,
} from "./provider-recurring-billing-service"
import {
  PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY,
  planBillingAgreementSwitch,
  providerAccountSettlementTransition,
} from "./provider-switch-safety"
import { storedProviderAccountTransitionMode } from "./provider-switch-operation"
import { supersedeStoredMandateOnlyWhenUnshared } from "./provider-mandate-supersession"
import {
  LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
  localAuthorityActivationMarker,
  parseCanonicalSetupAuthorityEvidence,
  parseSetupRecoveryRequestIdentity,
} from "./provider-setup-authority-recovery"
import type {
  ProviderCheckoutPresentation,
  ProviderPaymentMethod,
  PaymentProviderEnvironment,
  PaymentProviderName,
} from "./provider-types"
import { fingerprintProviderSetupMetadata, matchesProviderSetupFingerprint } from "./provider-types"
import { assertHostedCheckoutUrl } from "./checkout-contract"
import { providerHostedOrigins } from "./provider-hosted-origins"
import { ensureMembershipReauthorizationPlaceholder, parseMembershipReauthorizationMarker } from "./provider-membership-reauthorization"

const RECOVERY_PURPOSE = "PLAN_PAYMENT_METHOD_REPLACEMENT"
const ACCOUNT_LOSS_RECOVERY_KIND = "ACCOUNT_LOSS" as const
const STANDARD_RECOVERY_KIND = "STANDARD" as const
export const PLAN_PAYMENT_METHOD_SETUP_LEASE_MS = 2 * 60 * 1000
const RECOVERABLE_PLAN_STATUSES = [
  "payment_method_required",
  "authentication_required",
  "paused",
  "manual_review",
] as const
const UNSETTLED_OPERATION_STATUSES = [
  "RESERVED",
  "IN_PROGRESS",
  "REQUIRES_ACTION",
  "RETRYABLE_FAILED",
  "OUTCOME_UNKNOWN",
] as const

function planSetupPresentationIsSupported(input: {
  presentation: ProviderCheckoutPresentation
  provider: Parameters<typeof providerHostedOrigins>[0]["provider"]
  environment: PaymentProviderEnvironment
}) {
  if (input.presentation.kind === "EMBEDDED_WEB") {
    const config = input.presentation.providerConfig
    if (
      input.presentation.sdk !== input.provider ||
      !input.presentation.clientSecret ||
      input.presentation.clientSecret.length > 16_384 ||
      input.presentation.publicKey.length > 4_096 ||
      !input.presentation.sessionId ||
      input.presentation.sessionId.length > 4_096 ||
      (config !== undefined &&
        (!config ||
          typeof config !== "object" ||
          Array.isArray(config) ||
          JSON.stringify(config).length > 16_384))
    ) {
      return false
    }
    if (!input.presentation.fallbackUrl) return true
    try {
      assertHostedCheckoutUrl({
        provider: input.provider,
        url: input.presentation.fallbackUrl,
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

type StoredPlanSetupPresentation = Readonly<{
  version: 1
  purpose: typeof RECOVERY_PURPOSE
  provider: PaymentProviderName
  providerSetupId: string
  presentation: ProviderCheckoutPresentation
}>

type EmbeddedPlanSetupPresentation = Extract<
  ProviderCheckoutPresentation,
  { kind: "EMBEDDED_WEB" }
>

function isEmbeddedPlanSetupSdk(
  value: unknown
): value is EmbeddedPlanSetupPresentation["sdk"] {
  return (
    value === "STRIPE" ||
    value === "SUMUP" ||
    value === "SQUARE" ||
    value === "REVOLUT" ||
    value === "MOLLIE" ||
    value === "PAYPAL"
  )
}

export function storedProviderPlanRecoverySetupPresentation(input: {
  value: unknown
  provider: PaymentProviderName
  providerSetupId: string
  environment: PaymentProviderEnvironment
}) {
  const record = jsonRecord(input.value)
  if (
    record?.version !== 1 ||
    record.purpose !== RECOVERY_PURPOSE ||
    record.provider !== input.provider ||
    record.providerSetupId !== input.providerSetupId ||
    !record.presentation ||
    typeof record.presentation !== "object" ||
    Array.isArray(record.presentation)
  ) {
    return null
  }
  const raw = record.presentation as Record<string, unknown>
  let presentation: ProviderCheckoutPresentation
  if (raw.kind === "HOSTED_REDIRECT" && typeof raw.url === "string") {
    presentation = { kind: "HOSTED_REDIRECT", url: raw.url }
  } else if (
    raw.kind === "EMBEDDED_WEB" &&
    isEmbeddedPlanSetupSdk(raw.sdk) &&
    raw.sdk === input.provider &&
    typeof raw.clientSecret === "string" &&
    typeof raw.publicKey === "string" &&
    typeof raw.sessionId === "string" &&
    (raw.providerConfig === undefined ||
      (raw.providerConfig !== null &&
        typeof raw.providerConfig === "object" &&
        !Array.isArray(raw.providerConfig))) &&
    (raw.fallbackUrl === undefined ||
      raw.fallbackUrl === null ||
      typeof raw.fallbackUrl === "string")
  ) {
    presentation = {
      kind: "EMBEDDED_WEB",
      sdk: raw.sdk,
      clientSecret: raw.clientSecret,
      publicKey: raw.publicKey,
      sessionId: raw.sessionId,
      ...(raw.providerConfig
        ? { providerConfig: raw.providerConfig as Record<string, unknown> }
        : {}),
      ...(raw.fallbackUrl !== undefined
        ? { fallbackUrl: raw.fallbackUrl as string | null }
        : {}),
    }
  } else {
    return null
  }
  return planSetupPresentationIsSupported({
    presentation,
    provider: input.provider,
    environment: input.environment,
  })
    ? presentation
    : null
}

export class ProviderPlanPaymentMethodRecoveryError extends Error {
  constructor(
    readonly code:
      | "INVALID_REQUEST"
      | "PLAN_NOT_ELIGIBLE"
      | "CONSENT_REQUIRED"
      | "ROUTE_UNAVAILABLE"
      | "PROVIDER_UNSUPPORTED"
      | "MANUAL_REVIEW_REQUIRED"
      | "SETUP_NOT_CONFIRMED"
      | "RECOVERY_CONFLICT",
    message: string,
    readonly requiresManualReview = false
  ) {
    super(message)
    this.name = "ProviderPlanPaymentMethodRecoveryError"
  }
}

type RecoveryConsent = Readonly<{
  version: typeof PROVIDER_RECURRING_CONSENT_VERSION
  source: "web_account_payment_recovery"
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

type ProviderPlanPaymentRecoveryKind =
  | typeof ACCOUNT_LOSS_RECOVERY_KIND
  | typeof STANDARD_RECOVERY_KIND

type SafeRecoveryBoundary = Readonly<{
  recoveryKind: ProviderPlanPaymentRecoveryKind
  oldAgreementAction:
    | "SUPERSEDE_AT_BOUNDARY"
    | "PRESERVE_BROKEN_ACCOUNT_LOSS_LINEAGE"
  newAgreementAction: "ACTIVATE_AT_BOUNDARY"
  effectiveAt: Date | null
  switchBoundary: typeof PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY | null
  preserveOldAgreement: boolean
}>

type FinalMembershipBillingAttemptEvidence = Readonly<{
  providerBillingAgreementId: string | null
  billingPeriodStart: Date
  billingPeriodEnd: Date | null
  attemptNumber: number
  status: string
  retryDecision: string | null
  completedAt: Date | null
  resolvedAt: Date | null
}>

export function planProviderPaymentRecoverySetupClaimDecision(input: {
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
  // Rows written before setup leases existed have no lease expiry. They can
  // only be reclaimed after the same full lease window has elapsed since the
  // recorded attempt, preventing an immediate duplicate provider request
  // during a rolling deployment.
  if (
    !input.leaseExpiresAt &&
    input.lastAttemptAt &&
    input.lastAttemptAt.getTime() + PLAN_PAYMENT_METHOD_SETUP_LEASE_MS <=
      input.now.getTime()
  ) {
    return "RECLAIM_EXPIRED" as const
  }
  return "BLOCKED" as const
}

export function planProviderPaymentRecoveryReplay(input: {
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

export function exactSetupAttemptForCompletion(input: {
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
      throw new ProviderPlanPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The successful setup operation has no matching successful attempt.",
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
    throw new ProviderPlanPaymentMethodRecoveryError(
      "RECOVERY_CONFLICT",
      "The latest setup attempt does not match the processor confirmation.",
      true
    )
  }
  return latest
}

function safeReference(value: unknown, label: string) {
  const normalized = typeof value === "string" ? value.trim() : ""
  if (!normalized || normalized.length > 255 || /\p{Cc}/u.test(normalized)) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "RECOVERY_CONFLICT",
      `${label} is invalid. The studio must review this billing plan.`,
      true
    )
  }
  return normalized
}

function jsonRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function mergeMetadata(
  current: Prisma.JsonValue | null,
  recovery: Prisma.InputJsonObject
): Prisma.InputJsonObject {
  const prior = jsonRecord(current) || {}
  return { ...prior, paymentMethodRecovery: recovery } as Prisma.InputJsonObject
}

function recoveryTermsUrl() {
  const configured = process.env.PAYMENT_CHECKOUT_BASE_URL?.trim()
  if (!configured) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "Secure recurring-payment terms are not configured. Please contact the studio.",
      true
    )
  }
  let url: URL
  try {
    url = new URL("/terms-of-service", configured)
  } catch {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "Secure recurring-payment terms are not configured. Please contact the studio.",
      true
    )
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "Secure recurring-payment terms are not configured. Please contact the studio.",
      true
    )
  }
  return url.toString()
}

function createRecoveryConsent(request: unknown, now: Date): RecoveryConsent {
  if (!isProviderRecurringConsentRequest(request)) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "CONSENT_REQUIRED",
      "Please accept the recurring-payment authorisation before continuing."
    )
  }
  return {
    version: PROVIDER_RECURRING_CONSENT_VERSION,
    source: "web_account_payment_recovery",
    termsTextHash: providerRecurringConsentTermsHash(),
    termsUrl: recoveryTermsUrl(),
    consentedAt: now,
  }
}

async function loadRecoveryPlan(input: {
  studioId: string
  clientId: string
  planId: string
}) {
  const plan = await db.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      kind: { in: ["MEMBERSHIP", "PACK"] },
      stripeProcessor: "PROVIDER_NEUTRAL",
      status: { in: [...RECOVERABLE_PLAN_STATUSES] },
    },
    include: {
      studio: { select: { subdomain: true } },
      client: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
        },
      },
      billingAttempts: {
        orderBy: [{ createdAt: "desc" }, { attemptNumber: "desc" }],
        take: 1,
        select: {
          providerBillingAgreementId: true,
          billingPeriodStart: true,
          billingPeriodEnd: true,
          attemptNumber: true,
          status: true,
          retryDecision: true,
          completedAt: true,
          resolvedAt: true,
        },
      },
      providerBillingAgreements: {
        where: {
          status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
        },
        orderBy: { version: "desc" },
        take: 2,
        include: {
          providerAccount: {
            select: {
              id: true,
              studioId: true,
              ownership: true,
              connectionType: true,
              status: true,
              acceptsNewPayments: true,
              disabledAt: true,
              metadata: true,
            },
          },
        },
      },
    },
  })
  if (!plan) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "PLAN_NOT_ELIGIBLE",
      "This membership or credit pack is not eligible for payment-method recovery."
    )
  }
  if (plan.providerBillingAgreements.length !== 1) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The billing history is not clear enough to switch automatically. The studio must review it before billing can resume.",
      true
    )
  }
  return { plan, oldAgreement: plan.providerBillingAgreements[0] }
}

export function providerPlanPaymentRecoveryRoutesMatch(input: {
  studioId: string
  locationId: string | null
  currency: string
  environment: PaymentProviderEnvironment
  offSessionRoute: {
    routeId: string
    providerAccountId: string
    studioId: string
    locationId: string | null
    currency: string
    environment: string
    purpose: string
  }
  setupRoute: {
    routeId: string
    providerAccountId: string
    studioId: string
    locationId: string | null
    currency: string
    environment: string
    purpose: string
  }
}) {
  const currency = input.currency.trim().toLowerCase()
  return (
    input.offSessionRoute.routeId !== input.setupRoute.routeId &&
    input.offSessionRoute.providerAccountId ===
      input.setupRoute.providerAccountId &&
    input.offSessionRoute.studioId === input.studioId &&
    input.setupRoute.studioId === input.studioId &&
    input.offSessionRoute.locationId === input.locationId &&
    input.setupRoute.locationId === input.locationId &&
    input.offSessionRoute.currency === currency &&
    input.setupRoute.currency === currency &&
    input.offSessionRoute.environment === input.environment &&
    input.setupRoute.environment === input.environment &&
    input.offSessionRoute.purpose === "OFF_SESSION" &&
    input.setupRoute.purpose === "SAVED_METHOD_SETUP"
  )
}

async function resolveProviderPlanPaymentRecoveryRoutes(input: {
  studioId: string
  locationId: string | null
  currency: string
  now: Date
}) {
  const environment = paymentProviderRuntimeEnvironment()
  const [offSessionRoute, setupRoute] = await Promise.all([
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: input.locationId,
      currency: input.currency,
      purpose: "OFF_SESSION",
      environment,
      at: input.now,
    }),
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: input.locationId,
      currency: input.currency,
      purpose: "SAVED_METHOD_SETUP",
      environment,
      at: input.now,
    }),
  ]).catch(() => {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "ROUTE_UNAVAILABLE",
      "The studio must activate both saved-method setup and recurring-charge routes on one replacement account for this plan's location and currency.",
      true
    )
  })
  if (
    !providerPlanPaymentRecoveryRoutesMatch({
      studioId: input.studioId,
      locationId: input.locationId,
      currency: input.currency,
      environment,
      offSessionRoute,
      setupRoute,
    })
  ) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "ROUTE_UNAVAILABLE",
      "Saved-method setup and recurring charges must use the same active studio-owned account for this plan's location and currency.",
      true
    )
  }
  return { environment, offSessionRoute, setupRoute }
}

async function loadCompletedProviderPlanPaymentRecovery(input: {
  studioId: string
  clientId: string
  planId: string
}) {
  const plan = await db.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      kind: { in: ["MEMBERSHIP", "PACK"] },
      stripeProcessor: "PROVIDER_NEUTRAL",
      status: "active",
      autoRenew: true,
    },
    include: {
      providerBillingAgreements: {
        where: { status: "ACTIVE" },
        orderBy: { version: "desc" },
        take: 2,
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
                    include: {
                      providerAccount: {
                        select: {
                          id: true,
                          studioId: true,
                          ownership: true,
                          connectionType: true,
                          status: true,
                          acceptsNewPayments: true,
                          disabledAt: true,
                          metadata: true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  })
  if (!plan || plan.providerBillingAgreements.length !== 1) return null
  const agreement = plan.providerBillingAgreements[0]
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
  const oldAgreement = operation?.providerBillingAgreement
  const oldAccount = oldAgreement?.providerAccount
  const oldAgreementMetadata = jsonRecord(oldAgreement?.metadata)
  const oldRecoveryMetadata = jsonRecord(
    oldAgreementMetadata?.paymentMethodRecovery
  )
  const oldProviderTransition = jsonRecord(
    oldAgreementMetadata?.providerTransition
  )
  const recoveryKind = recoveryMetadata?.recoveryKind
  const completedOldAuthorityMatches =
    recoveryKind === ACCOUNT_LOSS_RECOVERY_KIND
      ? Boolean(
          oldAgreement &&
            oldAccount &&
            oldAgreement.billingMode === "CURRENT_SCHEDULED" &&
            oldAgreement.status === "SUPERSEDED" &&
            oldAgreement.externalSubscriptionId === null &&
            oldProviderTransition?.transitionReason ===
              "PROVIDER_ACCOUNT_LOST" &&
            oldRecoveryMetadata?.recoveryKind ===
              ACCOUNT_LOSS_RECOVERY_KIND &&
            oldRecoveryMetadata.originalStatus === "BROKEN" &&
            oldRecoveryMetadata.replacementAgreementId === agreement.id &&
            oldRecoveryMetadata.replacementSetupOperationId === operation.id &&
            oldRecoveryMetadata.auditLineagePreserved === true &&
            oldRecoveryMetadata.chargingAuthorityTerminalized === true &&
            oldAccount.id === recoveryMetadata?.oldProviderAccountId &&
            oldAccount.studioId === input.studioId &&
            oldAccount.ownership === "STUDIO_OWNED" &&
            oldAccount.connectionType !== "LEGACY_CONNECT" &&
            oldAccount.status === "DISABLED" &&
            oldAccount.acceptsNewPayments === false &&
            oldAccount.disabledAt !== null &&
            storedProviderAccountTransitionMode(oldAccount.metadata) ===
              "ACCOUNT_LOST" &&
            oldAccount.id !== account.id &&
            recoveryMetadata?.oldAgreementPreserved === true
        )
      : recoveryKind === STANDARD_RECOVERY_KIND &&
        oldAgreement?.status === "SUPERSEDED"
  if (
    agreement.billingMode !== "CURRENT_SCHEDULED" ||
    agreement.clientBookingPlanId !== plan.id ||
    agreement.vaultSubscriberId ||
    agreement.vaultBundleSubscriptionId ||
    account.studioId !== input.studioId ||
    account.ownership !== "STUDIO_OWNED" ||
    account.connectionType === "LEGACY_CONNECT" ||
    account.status !== "ACTIVE" ||
    !account.acceptsNewPayments ||
    !method ||
    !mandate ||
    !operation ||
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
    mandate.providerAccountId !== account.id ||
    mandate.providerCustomerId !== customer.id ||
    mandate.providerPaymentMethodId !== method.id ||
    mandate.studioId !== input.studioId ||
    mandate.clientId !== input.clientId ||
    mandate.status !== "ACTIVE" ||
    mandate.usage !== "RECURRING" ||
    mandate.initialPaymentId !== null ||
    mandate.initialProviderTransactionId !== null ||
    mandate.setupPaymentOperationId !== operation.id ||
    operation.type !== "SETUP_PAYMENT_METHOD" ||
    operation.status !== "SUCCEEDED" ||
    operation.studioId !== input.studioId ||
    operation.providerAccountId !== account.id ||
    !operation.providerResourceId ||
    operation.credentialVersion?.providerAccountId !== account.id ||
    oldAgreement?.id !== recoveryMetadata?.oldAgreementId ||
    !completedOldAuthorityMatches ||
    recoveryMetadata?.setupPaymentOperationId !== operation.id ||
    recoveryMetadata?.setupRouteId !== requestMetadata?.setupRouteId ||
    recoveryMetadata?.offSessionRouteId !==
      requestMetadata?.offSessionRouteId ||
    recoveryMetadata.noChargeCreated !== true ||
    requestMetadata?.purpose !== RECOVERY_PURPOSE ||
    requestMetadata.studioId !== input.studioId ||
    requestMetadata.clientId !== input.clientId ||
    requestMetadata.planId !== plan.id ||
    requestMetadata.oldAgreementId !== recoveryMetadata.oldAgreementId ||
    requestMetadata.oldProviderAccountId !==
      recoveryMetadata.oldProviderAccountId ||
    requestMetadata.recoveryKind !== recoveryKind ||
    requestMetadata.providerAccountId !== account.id ||
    requestMetadata.setupRouteId !== requestMetadata.routeId ||
    typeof requestMetadata.offSessionRouteId !== "string" ||
    typeof requestMetadata.environment !== "string" ||
    requestMetadata.externalCustomerId !== customer.externalCustomerId ||
    operation.operationKey !==
      buildPaymentOperationKey({
        type: "plan-method-replacement",
        studioId: input.studioId,
        resourceId: plan.id,
        sequence: `${requestMetadata.oldAgreementId}:${account.id}`,
      }) ||
    responseMetadata?.canonicalReadVerified !== true ||
    responseMetadata.provider !== account.provider ||
    responseMetadata.accountScopeId !== account.externalMerchantAccountId ||
    responseMetadata.providerSetupId !== operation.providerResourceId ||
    responseMetadata.providerCustomerId !== customer.externalCustomerId ||
    responseMetadata.providerPaymentMethodId !==
      method.externalPaymentMethodId ||
    responseMetadata.providerMandateId !== mandate.externalMandateId ||
    responseMetadata.usage !== "RECURRING" ||
    responseMetadata.methodStatus !== "ACTIVE" ||
    responseMetadata.methodReusable !== true ||
    responseMetadata.consentVersion !== mandate.consentVersion ||
    responseMetadata.consentTextHash !== mandate.termsTextHash ||
    responseMetadata.recoveryKind !== recoveryKind ||
    responseMetadata.oldAgreementId !== recoveryMetadata.oldAgreementId ||
    responseMetadata.oldProviderAccountId !==
      recoveryMetadata.oldProviderAccountId ||
    responseMetadata.setupRouteId !== recoveryMetadata.setupRouteId ||
    responseMetadata.offSessionRouteId !==
      recoveryMetadata.offSessionRouteId ||
    responseMetadata.environment !== requestMetadata.environment
  ) {
    return null
  }
  return { plan, agreement, operation }
}

export function isExactProviderAccountLossRecoveryLineage(input: {
  studioId: string
  planStatus: string
  planAutoRenew: boolean
  planNextChargeAt: Date | null
  planCurrentIntervalEnd: Date | null
  oldAgreement: {
    id: string
    providerAccountId: string
    billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
    status: string
    externalSubscriptionId: string | null
    effectiveUntil: Date | null
    currentPeriodEnd: Date | null
    cancelAtPeriodEnd: boolean
    canceledAt: Date | null
    metadata: unknown
  }
  oldAccount: {
    id: string
    studioId: string
    ownership: string
    connectionType: string
    status: string
    acceptsNewPayments: boolean
    disabledAt: Date | null
    metadata: unknown
  }
  replacementAccountId: string
}) {
  const membershipBoundaryMatches =
    input.planCurrentIntervalEnd === null
      ? input.oldAgreement.currentPeriodEnd === null
      : input.oldAgreement.currentPeriodEnd !== null &&
        input.planCurrentIntervalEnd.getTime() ===
          input.oldAgreement.currentPeriodEnd.getTime()
  return (
    new Set(["payment_method_required", "manual_review"]).has(
      input.planStatus
    ) &&
    input.planAutoRenew === false &&
    input.planNextChargeAt === null &&
    input.oldAgreement.providerAccountId === input.oldAccount.id &&
    input.oldAgreement.billingMode === "CURRENT_SCHEDULED" &&
    input.oldAgreement.status === "BROKEN" &&
    input.oldAgreement.externalSubscriptionId === null &&
    input.oldAgreement.effectiveUntil === null &&
    input.oldAgreement.cancelAtPeriodEnd === false &&
    input.oldAgreement.canceledAt === null &&
    membershipBoundaryMatches &&
    providerAccountSettlementTransition({
      agreementStatus: input.oldAgreement.status,
      agreementMetadata: input.oldAgreement.metadata,
    }) === "PROVIDER_ACCOUNT_LOST" &&
    input.oldAccount.studioId === input.studioId &&
    input.oldAccount.ownership === "STUDIO_OWNED" &&
    input.oldAccount.connectionType !== "LEGACY_CONNECT" &&
    input.oldAccount.status === "DISABLED" &&
    input.oldAccount.acceptsNewPayments === false &&
    input.oldAccount.disabledAt !== null &&
    storedProviderAccountTransitionMode(input.oldAccount.metadata) ===
      "ACCOUNT_LOST" &&
    input.replacementAccountId !== input.oldAccount.id
  )
}

export function planProviderPaymentRecoveryBoundary(input: {
  studioId: string
  planKind: string
  planStatus: string
  planAutoRenew: boolean
  planNextChargeAt: Date | null
  planCurrentIntervalEnd: Date | null
  oldAgreement: {
    id: string
    providerAccountId: string
    billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
    status: string
    externalSubscriptionId: string | null
    effectiveUntil: Date | null
    currentPeriodEnd: Date | null
    cancelAtPeriodEnd: boolean
    canceledAt: Date | null
    metadata: unknown
  }
  oldAccount: {
    id: string
    studioId: string
    ownership: string
    connectionType: string
    status: string
    acceptsNewPayments: boolean
    disabledAt: Date | null
    metadata: unknown
  }
  replacementAccountId: string
  replacementAccountStatus: string
  finalMembershipBillingAttempt?: FinalMembershipBillingAttemptEvidence | null
  expiredPaidMembershipSetup?: {
    agreementId: string
    paidPeriodEnd: Date
  } | null
  now: Date
}): SafeRecoveryBoundary | null {
  if (isExactProviderAccountLossRecoveryLineage(input)) {
    if (input.replacementAccountStatus !== "ACTIVE") return null
    if (input.planKind === "PACK") {
      return {
        recoveryKind: ACCOUNT_LOSS_RECOVERY_KIND,
        oldAgreementAction: "PRESERVE_BROKEN_ACCOUNT_LOSS_LINEAGE",
        newAgreementAction: "ACTIVATE_AT_BOUNDARY",
        effectiveAt: null,
        switchBoundary: PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY,
        preserveOldAgreement: true,
      }
    }
    if (
      input.planKind === "MEMBERSHIP" &&
      input.oldAgreement.currentPeriodEnd &&
      input.oldAgreement.currentPeriodEnd.getTime() > input.now.getTime()
    ) {
      return {
        recoveryKind: ACCOUNT_LOSS_RECOVERY_KIND,
        oldAgreementAction: "PRESERVE_BROKEN_ACCOUNT_LOSS_LINEAGE",
        newAgreementAction: "ACTIVATE_AT_BOUNDARY",
        effectiveAt: new Date(input.oldAgreement.currentPeriodEnd),
        switchBoundary: null,
        preserveOldAgreement: true,
      }
    }
    return null
  }

  // An initial purchase can be fully settled while reusable-card setup is
  // unfinished. Once its paid period ends, restart at verification time rather
  // than requiring a future date that the customer can no longer reach. The
  // caller revalidates the original payment and entitlement under the same
  // locks as activation; this does not authorize collecting a missed period.
  if (
    input.expiredPaidMembershipSetup?.agreementId === input.oldAgreement.id &&
    input.planKind === "MEMBERSHIP" &&
    new Set(["manual_review", "payment_method_required"]).has(input.planStatus) &&
    input.planAutoRenew === false &&
    input.planNextChargeAt === null &&
    input.planCurrentIntervalEnd !== null &&
    input.planCurrentIntervalEnd.getTime() <= input.now.getTime() &&
    input.expiredPaidMembershipSetup.paidPeriodEnd.getTime() === input.planCurrentIntervalEnd.getTime() &&
    input.oldAgreement.currentPeriodEnd?.getTime() === input.planCurrentIntervalEnd.getTime() &&
    input.oldAgreement.billingMode === "CURRENT_SCHEDULED" &&
    input.oldAgreement.status === "PAUSED" &&
    input.oldAgreement.externalSubscriptionId === null &&
    input.oldAgreement.effectiveUntil === null &&
    input.oldAgreement.cancelAtPeriodEnd === false &&
    input.oldAgreement.canceledAt === null &&
    input.replacementAccountStatus === "ACTIVE"
  ) {
    return {
      recoveryKind: STANDARD_RECOVERY_KIND,
      oldAgreementAction: "SUPERSEDE_AT_BOUNDARY",
      newAgreementAction: "ACTIVATE_AT_BOUNDARY",
      effectiveAt: new Date(input.now),
      switchBoundary: null,
      preserveOldAgreement: false,
    }
  }

  const finalMembershipAttempt = input.finalMembershipBillingAttempt
  const exhaustedMembershipCanRestartNow =
    input.planKind === "MEMBERSHIP" &&
    input.planStatus === "paused" &&
    input.planAutoRenew === true &&
    input.planNextChargeAt === null &&
    input.planCurrentIntervalEnd !== null &&
    input.planCurrentIntervalEnd.getTime() <= input.now.getTime() &&
    input.oldAgreement.billingMode === "CURRENT_SCHEDULED" &&
    new Set(["ACTIVE", "PAUSED"]).has(input.oldAgreement.status) &&
    input.oldAgreement.externalSubscriptionId === null &&
    input.oldAgreement.effectiveUntil === null &&
    input.oldAgreement.currentPeriodEnd !== null &&
    input.oldAgreement.currentPeriodEnd.getTime() ===
      input.planCurrentIntervalEnd.getTime() &&
    input.oldAgreement.cancelAtPeriodEnd === false &&
    input.oldAgreement.canceledAt === null &&
    input.replacementAccountStatus === "ACTIVE" &&
    finalMembershipAttempt !== null &&
    finalMembershipAttempt !== undefined &&
    finalMembershipAttempt.providerBillingAgreementId ===
      input.oldAgreement.id &&
    finalMembershipAttempt.billingPeriodStart.getTime() ===
      input.oldAgreement.currentPeriodEnd.getTime() &&
    finalMembershipAttempt.billingPeriodEnd !== null &&
    finalMembershipAttempt.billingPeriodEnd.getTime() >
      finalMembershipAttempt.billingPeriodStart.getTime() &&
    finalMembershipAttempt.attemptNumber >= 1 &&
    finalMembershipAttempt.attemptNumber <=
      MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS &&
    new Set(["FAILED", "SKIPPED"]).has(finalMembershipAttempt.status) &&
    finalMembershipAttempt.retryDecision === "SUBSCRIPTION_PAUSED" &&
    finalMembershipAttempt.completedAt !== null &&
    finalMembershipAttempt.resolvedAt === null
  if (exhaustedMembershipCanRestartNow) {
    return {
      recoveryKind: STANDARD_RECOVERY_KIND,
      oldAgreementAction: "SUPERSEDE_AT_BOUNDARY",
      newAgreementAction: "ACTIVATE_AT_BOUNDARY",
      effectiveAt: new Date(input.now),
      switchBoundary: null,
      preserveOldAgreement: false,
    }
  }

  const switchPlan = planBillingAgreementSwitch({
    oldBillingMode: input.oldAgreement.billingMode,
    oldStatus: input.oldAgreement.status,
    currentPeriodEnd: input.oldAgreement.currentPeriodEnd,
    newMandateStatus: "ACTIVE",
    newAccountStatus: input.replacementAccountStatus,
    now: input.now,
  })
  if (
    input.planKind === "PACK" &&
    input.oldAgreement.billingMode === "CURRENT_SCHEDULED" &&
    new Set(["ACTIVE", "PAUSED"]).has(input.oldAgreement.status) &&
    input.replacementAccountStatus === "ACTIVE"
  ) {
    return {
      recoveryKind: STANDARD_RECOVERY_KIND,
      oldAgreementAction: "SUPERSEDE_AT_BOUNDARY" as const,
      newAgreementAction: "ACTIVATE_AT_BOUNDARY" as const,
      effectiveAt: null,
      switchBoundary: PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY,
      preserveOldAgreement: false,
    }
  }
  if (
    input.oldAgreement.billingMode !== "CURRENT_SCHEDULED" ||
    switchPlan.newAgreementAction !== "ACTIVATE_AT_BOUNDARY" ||
    switchPlan.oldAgreementAction !== "SUPERSEDE_AT_BOUNDARY" ||
    !switchPlan.effectiveAt
  ) {
    return null
  }
  return {
    recoveryKind: STANDARD_RECOVERY_KIND,
    oldAgreementAction: switchPlan.oldAgreementAction,
    newAgreementAction: switchPlan.newAgreementAction,
    effectiveAt: switchPlan.effectiveAt,
    switchBoundary: null,
    preserveOldAgreement: false,
  }
}

function assertSafeBoundary(
  input: Parameters<typeof planProviderPaymentRecoveryBoundary>[0]
) {
  const boundary = planProviderPaymentRecoveryBoundary(input)
  if (!boundary) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      input.oldAgreement.billingMode === "PROVIDER_MANAGED"
        ? "This subscription is still managed by the previous processor. The studio must reconcile and cancel it at the provider before billing can move."
        : input.oldAgreement.status === "BROKEN"
          ? "The broken billing agreement does not have exact account-loss evidence or a safe future billing boundary. The studio must review it before billing can resume."
          : "A safe future billing boundary could not be verified. The studio must review this plan before billing can resume.",
      true
    )
  }
  return boundary
}

export async function loadExpiredPaidMembershipSetup(
  client: typeof db | Prisma.TransactionClient,
  plan: Prisma.ClientBookingPlanGetPayload<Record<string, never>>,
  agreement: Prisma.ProviderBillingAgreementGetPayload<Record<string, never>>,
  now: Date
) {
  const metadata = jsonRecord(agreement.metadata)
  const planMetadata = jsonRecord(plan.metadata)
  if (
    plan.kind !== "MEMBERSHIP" || plan.cancelledAt !== null ||
    !plan.currentIntervalStart || !plan.currentIntervalEnd ||
    plan.currentIntervalEnd > now || agreement.version !== 1 ||
    agreement.providerPaymentMethodId !== null ||
    agreement.storedPaymentMandateId !== null ||
    metadata?.noChargeAuthority !== true || metadata.version !== 1 ||
    agreement.currentPeriodStart?.getTime() !== plan.currentIntervalStart.getTime()
  ) return null

  const initialPurchase =
    metadata.source === "provider_initial_recurring_setup_pending" &&
    metadata.planKind === "MEMBERSHIP" &&
    typeof metadata.initialPaymentId === "string" &&
    typeof metadata.settlementPlanHash === "string" &&
    planMetadata?.initialPaymentId === metadata.initialPaymentId &&
    planMetadata.bookingSettlementPlanHash === metadata.settlementPlanHash
  const marker = parseMembershipReauthorizationMarker(plan.metadata)
  const rawMarker = jsonRecord(planMetadata?.paymentReauthorization)
  const original = jsonRecord(rawMarker?.original)
  const paidBackupReauthorization =
    metadata.source === "legacy_membership_reauthorization_pending" &&
    plan.source === "backup_stripe_one_time" && marker !== null &&
    metadata.reauthorizationBatchId === marker.batchId &&
    rawMarker?.oldProviderChargingStoppedConfirmed === true &&
    original?.stripeProcessor === "BACKUP" && original.autoRenew === false &&
    original.nextChargeAt === null && original.stripeSubscriptionId === null &&
    typeof original.stripeConnectedAccountId === "string" &&
    plan.stripeSubscriptionId === null
  if (!initialPurchase && !paidBackupReauthorization) return null

  const [grants, attempts, charges] = await Promise.all([
    client.clientCreditGrant.findMany({
      where: { clientBookingPlanId: plan.id },
      select: { paymentId: true, totalCredits: true, startsAt: true, expiresAt: true, status: true },
    }),
    client.membershipBillingAttempt.count({ where: { clientBookingPlanId: plan.id } }),
    client.paymentOperation.count({
      where: {
        providerBillingAgreement: { clientBookingPlanId: plan.id },
        type: { in: ["CHARGE_SAVED_METHOD", "CREATE_SUBSCRIPTION", "CANCEL_SUBSCRIPTION"] },
      },
    }),
  ])
  const grant = grants[0]
  if (
    attempts !== 0 || charges !== 0 || grants.length !== 1 || !grant.paymentId ||
    !new Set(["ACTIVE", "USED", "EXPIRED"]).has(grant.status) ||
    grant.totalCredits !== plan.creditsPerInterval ||
    grant.startsAt?.getTime() !== plan.currentIntervalStart.getTime() ||
    grant.expiresAt?.getTime() !== plan.currentIntervalEnd.getTime() ||
    (initialPurchase && grant.paymentId !== metadata.initialPaymentId)
  ) return null
  const payment = await client.payment.findFirst({
    where: {
      id: grant.paymentId,
      studioId: plan.studioId, clientId: plan.clientId,
      status: "SUCCEEDED", refundedAt: null,
      OR: [{ refundedAmount: null }, { refundedAmount: 0 }],
      refunds: { none: {} }, disputes: { none: {} },
      ...(initialPurchase ? {
        providerAccountId: agreement.providerAccountId,
        providerCustomerRefId: agreement.providerCustomerId,
        bookingSettlementPlanHash: metadata.settlementPlanHash as string,
        providerTransactionId: { not: null },
      } : {
        stripeProcessor: "BACKUP",
        stripeConnectedAccountId: original?.stripeConnectedAccountId as string,
        stripePaymentIntentId: { not: null },
      }),
    },
    select: { id: true },
  })
  if (!payment) return null
  return { agreementId: agreement.id, paidPeriodEnd: plan.currentIntervalEnd }
}

export function succeededProviderPlanRecoveryOperationIsSettled(input: {
  planKind: string
  planId: string
  operationType: string
  paymentId: string | null
  paymentStatus: string | null
  membershipAttempt: {
    status: string
    paymentId: string | null
    clientBookingPlanId: string
  } | null
  matchingPackGrantCount: number
  matchingPackLedgerCount: number
}) {
  if (input.operationType !== "CHARGE_SAVED_METHOD" || !input.paymentId) {
    return false
  }
  if (input.paymentStatus !== "SUCCEEDED") return false
  if (input.planKind === "MEMBERSHIP") {
    return Boolean(
      input.membershipAttempt?.status === "SUCCEEDED" &&
        input.membershipAttempt.paymentId === input.paymentId &&
        input.membershipAttempt.clientBookingPlanId === input.planId
    )
  }
  if (input.planKind === "PACK") {
    return (
      input.matchingPackGrantCount === 1 &&
      input.matchingPackLedgerCount === 1
    )
  }
  return false
}

async function assertNoUnsettledOldAgreementPeriod(
  client: typeof db | Prisma.TransactionClient,
  input: {
    agreementId: string
    planId: string
    planKind: string
  }
) {
  const [unsettled, inFlightMembershipAttempts, succeededOperations] =
    await Promise.all([
      client.paymentOperation.count({
        where: {
          providerBillingAgreementId: input.agreementId,
          type: {
            in: [
              "CHARGE_SAVED_METHOD",
              "CREATE_SUBSCRIPTION",
              "CANCEL_SUBSCRIPTION",
            ],
          },
          status: { in: [...UNSETTLED_OPERATION_STATUSES] },
        },
      }),
      client.membershipBillingAttempt.count({
        where: {
          providerBillingAgreementId: input.agreementId,
          status: { in: ["SCHEDULED", "PROCESSING"] },
        },
      }),
      client.paymentOperation.findMany({
        where: {
          providerBillingAgreementId: input.agreementId,
          type: {
            in: [
              "CHARGE_SAVED_METHOD",
              "CREATE_SUBSCRIPTION",
              "CANCEL_SUBSCRIPTION",
            ],
          },
          status: "SUCCEEDED",
        },
        select: {
          type: true,
          paymentId: true,
          membershipBillingAttempt: {
            select: {
              status: true,
              paymentId: true,
              clientBookingPlanId: true,
            },
          },
          payment: {
            select: {
              status: true,
              creditGrants: {
                where: { clientBookingPlanId: input.planId },
                select: { id: true },
              },
              creditLedger: {
                where: {
                  clientBookingPlanId: input.planId,
                  delta: { gt: 0 },
                },
                select: { id: true },
              },
            },
          },
        },
      }),
    ])
  const succeededButUnsettled = succeededOperations.some((operation) =>
    !succeededProviderPlanRecoveryOperationIsSettled({
      planKind: input.planKind,
      planId: input.planId,
      operationType: operation.type,
      paymentId: operation.paymentId,
      paymentStatus: operation.payment?.status || null,
      membershipAttempt: operation.membershipBillingAttempt,
      matchingPackGrantCount: operation.payment?.creditGrants.length || 0,
      matchingPackLedgerCount: operation.payment?.creditLedger.length || 0,
    })
  )
  if (
    unsettled > 0 ||
    inFlightMembershipAttempts > 0 ||
    succeededButUnsettled
  ) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "A payment period or subscription change is still in flight, ambiguous, or paid but not fully settled on the previous account. The studio must review it before billing can move.",
      true
    )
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
      throw new ProviderPlanPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "The replacement processor customer does not match this member. The studio must review the account.",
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
  planId: string
  oldAgreementId: string
  oldAgreementVersion: number
  oldAgreementStatus: string
  oldProviderAccountId: string
  recoveryKind: ProviderPlanPaymentRecoveryKind
  providerAccountId: string
  credentialVersionId: string
  setupRouteId: string
  offSessionRouteId: string
  environment: PaymentProviderEnvironment
  externalCustomerId: string
  consent: RecoveryConsent
}) {
  const operationKey = buildPaymentOperationKey({
    type: "plan-method-replacement",
    studioId: input.studioId,
    resourceId: input.planId,
    sequence: `${input.oldAgreementId}:${input.providerAccountId}`,
  })
  const requestMetadata = {
    version: 1,
    purpose: RECOVERY_PURPOSE,
    studioId: input.studioId,
    clientId: input.clientId,
    planId: input.planId,
    oldAgreementId: input.oldAgreementId,
    oldAgreementVersion: input.oldAgreementVersion,
    oldAgreementStatus: input.oldAgreementStatus,
    oldProviderAccountId: input.oldProviderAccountId,
    recoveryKind: input.recoveryKind,
    providerAccountId: input.providerAccountId,
    routeId: input.setupRouteId,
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
      const reservedMetadata = jsonRecord(existing.requestMetadata)
      const exactExistingConsent =
        reservedMetadata?.purpose === RECOVERY_PURPOSE &&
        reservedMetadata.studioId === input.studioId &&
        reservedMetadata.clientId === input.clientId &&
        reservedMetadata.planId === input.planId &&
        reservedMetadata.oldAgreementId === input.oldAgreementId &&
        reservedMetadata.oldAgreementVersion === input.oldAgreementVersion &&
        reservedMetadata.oldAgreementStatus === input.oldAgreementStatus &&
        reservedMetadata.oldProviderAccountId === input.oldProviderAccountId &&
        reservedMetadata.recoveryKind === input.recoveryKind &&
        reservedMetadata.providerAccountId === input.providerAccountId &&
        reservedMetadata.routeId === input.setupRouteId &&
        reservedMetadata.setupRouteId === input.setupRouteId &&
        reservedMetadata.offSessionRouteId === input.offSessionRouteId &&
        reservedMetadata.environment === input.environment &&
        reservedMetadata.externalCustomerId === input.externalCustomerId &&
        reservedMetadata.usage === "RECURRING" &&
        reservedMetadata.consentVersion === input.consent.version &&
        reservedMetadata.consentTextHash === input.consent.termsTextHash &&
        reservedMetadata.consentSource === input.consent.source &&
        reservedMetadata.termsUrl === input.consent.termsUrl &&
        typeof reservedMetadata.consentedAt === "string"
      if (!exactExistingConsent) {
        assertPaymentOperationReplayMatches(
          existing.requestFingerprint,
          fingerprint
        )
      }
      if (
        existing.providerAccountId !== input.providerAccountId ||
        existing.credentialVersionId !== input.credentialVersionId ||
        existing.type !== "SETUP_PAYMENT_METHOD"
      ) {
        throw new ProviderPlanPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "This recovery attempt is pinned to a different payment account. The studio must review it.",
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

export async function prepareProviderPlanPaymentMethodRecovery(input: {
  studioId: string
  clientId: string
  planId: string
  consentRequest: unknown
  returnUrl?: string
  now?: Date
}): Promise<PreparedRecovery | { completed: true; message: string }> {
  const completedRecovery = await loadCompletedProviderPlanPaymentRecovery(
    input
  )
  if (completedRecovery) {
    return {
      completed: true,
      message:
        completedRecovery.plan.kind === "PACK" &&
        !completedRecovery.agreement.effectiveFrom
          ? "The replacement payment method is verified. Automatic refill can resume the next time your credits reach zero. No charge was made today."
          : "The replacement payment method has already been verified. No new setup or charge was created.",
    }
  }
  const now = input.now || new Date()
  const consent = createRecoveryConsent(input.consentRequest, now)
  await ensureMembershipReauthorizationPlaceholder({
    studioId: input.studioId,
    clientId: input.clientId,
    planId: input.planId,
    now,
  }).catch((error) => {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      error instanceof Error
        ? error.message
        : "The membership could not be prepared for secure card re-authorisation.",
      true
    )
  })
  const { plan, oldAgreement } = await loadRecoveryPlan(input)
  const { environment, offSessionRoute, setupRoute } =
    await resolveProviderPlanPaymentRecoveryRoutes({
    studioId: input.studioId,
    locationId: plan.locationId,
    currency: plan.currency,
    now,
  })
  const routedAccount = await db.paymentProviderAccount.findFirst({
    where: {
      id: setupRoute.providerAccountId,
      studioId: input.studioId,
      ownership: "STUDIO_OWNED",
      connectionType: { not: "LEGACY_CONNECT" },
      status: "ACTIVE",
      acceptsNewPayments: true,
      disabledAt: null,
    },
    select: { id: true, status: true },
  })
  if (!routedAccount) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "ROUTE_UNAVAILABLE",
      "The payment account for this plan is not active. The studio must finish configuring it first.",
      true
    )
  }
  const recoveryBoundary = assertSafeBoundary({
    studioId: input.studioId,
    planKind: plan.kind,
    planStatus: plan.status,
    planAutoRenew: plan.autoRenew,
    planNextChargeAt: plan.nextChargeAt,
    planCurrentIntervalEnd: plan.currentIntervalEnd,
    oldAgreement,
    oldAccount: oldAgreement.providerAccount,
    replacementAccountId: routedAccount.id,
    replacementAccountStatus: routedAccount.status,
    finalMembershipBillingAttempt: plan.billingAttempts[0] || null,
    expiredPaidMembershipSetup: await loadExpiredPaidMembershipSetup(db, plan, oldAgreement, now),
    now,
  })
  await assertNoUnsettledOldAgreementPeriod(db, {
    agreementId: oldAgreement.id,
    planId: plan.id,
    planKind: plan.kind,
  })

  const execution = await getPaymentProviderExecutionResolver()
    .resolve({
      providerAccountId: setupRoute.providerAccountId,
      expectedStudioId: input.studioId,
      locationId: plan.locationId,
      purpose: "NEW_PAYMENT",
      requiredCapability: "OFF_SESSION_PAYMENTS",
      now,
    })
    .catch(() => {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "PROVIDER_UNSUPPORTED",
        "The replacement payment account cannot securely save and verify a recurring payment method.",
        true
      )
    })
  if (
    !execution.adapter.createCustomer ||
    !execution.adapter.createPaymentMethodSetup ||
    !execution.adapter.retrievePaymentMethodSetup ||
    !execution.adapter.chargeSavedPaymentMethod
  ) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "This processor cannot securely verify a replacement recurring payment method yet. No billing change was made.",
      true
    )
  }

  let providerCustomer = await db.providerCustomer.findUnique({
    where: {
      providerAccountId_clientId: {
        providerAccountId: setupRoute.providerAccountId,
        clientId: plan.clientId,
      },
    },
  })
  if (providerCustomer) {
    if (
      providerCustomer.studioId !== input.studioId ||
      providerCustomer.status !== "ACTIVE"
    ) {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "The replacement processor customer identity is unavailable. The studio must review it.",
        true
      )
    }
  } else {
    const result = await execution.adapter.createCustomer(execution.context, {
      localClientId: plan.client.id,
      idempotencyKey: buildProviderIdempotencyKey(
        `replacement-customer:${setupRoute.providerAccountId}:${plan.client.id}`
      ),
      email: plan.client.email.trim().toLowerCase(),
      firstName: plan.client.firstName,
      lastName: plan.client.lastName,
      phone: plan.client.phone || null,
      metadata: {
        studioId: input.studioId,
        clientId: plan.client.id,
        purpose: RECOVERY_PURPOSE,
      },
    })
    const externalCustomerId = safeReference(
      result.providerCustomerId,
      "Provider customer"
    )
    providerCustomer = await persistExactCustomer({
      studioId: input.studioId,
      clientId: plan.client.id,
      providerAccountId: setupRoute.providerAccountId,
      externalCustomerId,
      email: plan.client.email.trim().toLowerCase(),
    })
  }

  const operation = await reserveSetupOperation({
    studioId: input.studioId,
    clientId: input.clientId,
    planId: plan.id,
    oldAgreementId: oldAgreement.id,
    oldAgreementVersion: oldAgreement.version,
    oldAgreementStatus: oldAgreement.status,
    oldProviderAccountId: oldAgreement.providerAccountId,
    recoveryKind: recoveryBoundary.recoveryKind,
    providerAccountId: setupRoute.providerAccountId,
    credentialVersionId: execution.credentialVersionId,
    setupRouteId: setupRoute.routeId,
    offSessionRouteId: offSessionRoute.routeId,
    environment,
    externalCustomerId: providerCustomer.externalCustomerId,
    consent,
  })
  const completedAgreement = operation.status === "SUCCEEDED"
    ? await db.providerBillingAgreement.findFirst({
      where: {
        clientBookingPlanId: plan.id,
        providerAccountId: operation.providerAccountId,
        status: "ACTIVE",
        storedPaymentMandate: {
          is: {
            setupPaymentOperationId: operation.id,
            status: "ACTIVE",
          },
        },
        metadata: {
          path: ["paymentMethodRecovery", "setupPaymentOperationId"],
          equals: operation.id,
        },
      },
      select: { id: true, effectiveFrom: true },
    })
    : null
  const replayPlan = planProviderPaymentRecoveryReplay({
    operationStatus: operation.status,
    providerResourceId: operation.providerResourceId,
    exactActiveAgreementExists: Boolean(completedAgreement),
  })
  if (replayPlan === "COMPLETE") {
    return {
      completed: true,
      message:
        plan.kind === "PACK" && !completedAgreement?.effectiveFrom
          ? "The replacement payment method is verified. Automatic refill can resume the next time your credits reach zero. No charge was made today."
          : "The replacement payment method has already been verified. Refresh the page to see the updated billing status.",
    }
  }
  if (replayPlan === "RESUME_CANONICAL_FINALIZATION") {
    // New canonical successes carry all evidence needed for a local-only
    // replay. Older rows must use the exact canonical provider read once to
    // upgrade that evidence; neither path creates a setup or charge.
    const finalized =
      operation.lastErrorCode === LOCAL_AUTHORITY_ACTIVATION_REQUIRED
        ? await replaySucceededProviderPlanPaymentMethodAuthorityActivation({
            operationId: operation.id,
            now,
          })
        : await confirmProviderPlanPaymentMethodRecovery({
            studioId: input.studioId,
            clientId: input.clientId,
            planId: plan.id,
            operationId: operation.id,
            providerSetupId: operation.providerResourceId as string,
            now,
          })
    return {
      completed: true,
      message: finalized.message,
    }
  }
  if (replayPlan === "MANUAL_REVIEW") {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "A previous payment-method setup could not be safely resolved. The studio must review it before another attempt.",
      true
    )
  }

  const resumedPresentation =
    operation.status === "REQUIRES_ACTION" && operation.providerResourceId
      ? storedProviderPlanRecoverySetupPresentation({
          value: operation.responseMetadata,
          provider: execution.context.account.provider,
          providerSetupId: operation.providerResourceId,
          environment,
        })
      : null
  if (resumedPresentation && operation.providerResourceId) {
    return {
      completed: false,
      operationId: operation.id,
      providerSetupId: operation.providerResourceId,
      provider: execution.context.account.provider,
      presentation: resumedPresentation,
    }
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
      throw new ProviderPlanPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The setup operation identity changed before it could be opened. The studio must review it.",
        true
      )
    }
    const decision = planProviderPaymentRecoverySetupClaimDecision({
      status: current.status,
      leaseExpiresAt: current.leaseExpiresAt,
      lastAttemptAt: current.lastAttemptAt,
      now,
    })
    if (decision === "BLOCKED") {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The secure payment-method form is already being opened. Please wait briefly, then refresh."
      )
    }
    if (decision === "RECLAIM_EXPIRED") {
      await tx.paymentOperationAttempt.updateMany({
        where: { operationId: current.id, status: "IN_PROGRESS" },
        data: {
          status: "OUTCOME_UNKNOWN",
          completedAt: now,
          errorCode: "SETUP_LEASE_EXPIRED_RECLAIMED",
          errorMessage:
            "The prior setup request did not persist a local result before its lease expired.",
        },
      })
    }
    const leaseOwner = randomUUID()
    const leaseExpiresAt = new Date(
      now.getTime() + PLAN_PAYMENT_METHOD_SETUP_LEASE_MS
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
      throw new ProviderPlanPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The payment-method recovery changed while it was being opened. Please refresh and try again."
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
      reclaimed: decision === "RECLAIM_EXPIRED",
    }
  })

  let setup
  try {
    setup = await execution.adapter.createPaymentMethodSetup(
      execution.context,
      {
        localClientId: plan.clientId,
        providerCustomerId: providerCustomer.externalCustomerId,
        customerName: [plan.client.firstName, plan.client.lastName]
          .map((value) => value.trim())
          .filter(Boolean)
          .join(" "),
        customerEmail: plan.client.email.trim().toLowerCase(),
        currency: plan.currency,
        usage: "RECURRING",
        idempotencyKey: setupClaim.idempotencyKey,
        returnUrl: (() => {
          if (input.returnUrl) {
            let exact: URL
            try {
              exact = new URL(input.returnUrl)
            } catch {
              throw new ProviderPlanPaymentMethodRecoveryError(
                "INVALID_REQUEST",
                "The payment-method return URL is invalid."
              )
            }
            if (
              exact.protocol !== "https:" ||
              exact.username ||
              exact.password ||
              exact.origin !== new URL(consent.termsUrl).origin
            ) {
              throw new ProviderPlanPaymentMethodRecoveryError(
                "INVALID_REQUEST",
                "The payment-method return URL is not allowed."
              )
            }
            exact.searchParams.set("billingReturn", "provider-setup")
            exact.searchParams.set("billingOperation", operation.id)
            return exact.toString()
          }
          const url = new URL(
            `/${encodeURIComponent(plan.studio.subdomain)}/account`,
            consent.termsUrl
          )
          url.searchParams.set("tab", "subscriptions")
          url.searchParams.set("billingReturn", "provider-setup")
          url.searchParams.set("billingOwner", "provider-neutral")
          url.searchParams.set("billingAction", plan.id)
          url.searchParams.set("billingOperation", operation.id)
          return url.toString()
        })(),
        consentVersion: consent.version,
        consentTextHash: consent.termsTextHash,
        metadata: {
          purpose: RECOVERY_PURPOSE,
          studioId: input.studioId,
          clientId: plan.clientId,
          bookingPlanId: plan.id,
          billingAgreementId: oldAgreement.id,
          paymentOperationId: operation.id,
          routeId: setupRoute.routeId,
          offSessionRouteId: offSessionRoute.routeId,
          environment,
          recoveryKind: recoveryBoundary.recoveryKind,
          oldProviderAccountId: oldAgreement.providerAccountId,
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
        throw new ProviderPlanPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The setup lease changed while the provider request was running. Please refresh before trying again."
        )
      }
    })
    throw new ProviderPlanPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "The secure payment-method form could not be opened. No charge was made. Please try again."
    )
  }
  const providerSetupId = safeReference(
    setup.providerSetupId,
    "Provider setup"
  )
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
        throw new ProviderPlanPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The setup lease changed while its provider identity was being checked. Please refresh."
        )
      }
    })
    throw new ProviderPlanPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The processor returned a different setup for the same recovery request. No charge was made; the studio must review it.",
      true
    )
  }
  if (!planSetupPresentationIsSupported({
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
        throw new ProviderPlanPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The setup lease changed while its presentation was being checked. Please refresh."
        )
      }
    })
    throw new ProviderPlanPaymentMethodRecoveryError(
      "PROVIDER_UNSUPPORTED",
      "This processor's secure replacement-card form is not supported yet. No charge was made.",
      true
    )
  }
  const storedSetupPresentation: StoredPlanSetupPresentation = {
    version: 1,
    purpose: RECOVERY_PURPOSE,
    provider: execution.context.account.provider,
    providerSetupId,
    presentation: setup.presentation,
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
        responseMetadata:
          storedSetupPresentation as unknown as Prisma.InputJsonObject,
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
      throw new ProviderPlanPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The setup lease changed before the provider result could be saved. Please refresh."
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

function parseOperationConsent(value: unknown): RecoveryConsent | null {
  const metadata = jsonRecord(value)
  if (
    metadata?.purpose !== RECOVERY_PURPOSE ||
    metadata.consentVersion !== PROVIDER_RECURRING_CONSENT_VERSION ||
    metadata.consentTextHash !== providerRecurringConsentTermsHash() ||
    metadata.consentSource !== "web_account_payment_recovery" ||
    typeof metadata.consentedAt !== "string" ||
    typeof metadata.termsUrl !== "string"
  ) {
    return null
  }
  const consentedAt = new Date(metadata.consentedAt)
  if (Number.isNaN(consentedAt.getTime())) return null
  return {
    version: PROVIDER_RECURRING_CONSENT_VERSION,
    source: "web_account_payment_recovery",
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
  planId: string
  oldAgreementId: string
  externalCustomerId: string
}) {
  const requestMetadata = jsonRecord(input.operation.requestMetadata)
  const method = input.setup.paymentMethod
  const expectedProviderMetadata = {
    purpose: RECOVERY_PURPOSE,
    studioId: input.studioId,
    clientId: input.clientId,
    bookingPlanId: input.planId,
    billingAgreementId: input.oldAgreementId,
    paymentOperationId: input.operation.id,
    routeId: String(requestMetadata?.routeId || ""),
    offSessionRouteId: String(requestMetadata?.offSessionRouteId || ""),
    environment: String(requestMetadata?.environment || ""),
    recoveryKind: String(requestMetadata?.recoveryKind || ""),
    oldProviderAccountId: String(requestMetadata?.oldProviderAccountId || ""),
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
    ))
  ) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "SETUP_NOT_CONFIRMED",
      "The processor has not confirmed this exact recurring payment method. No billing change was made."
    )
  }
  const expiryBoundary =
    method.expiryYear && method.expiryMonth
      ? new Date(Date.UTC(method.expiryYear, method.expiryMonth, 1))
      : null
  if (expiryBoundary && expiryBoundary <= new Date()) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "SETUP_NOT_CONFIRMED",
      "This payment method is expired. Please enter another card."
    )
  }
  return method
}

async function activateReplacementAtBoundary(input: {
  studioId: string
  clientId: string
  planId: string
  oldAgreementId: string
  oldAgreementVersion: number
  oldAgreementStatus: string
  oldProviderAccountId: string
  recoveryKind: ProviderPlanPaymentRecoveryKind
  operationId: string
  setupRouteId: string
  offSessionRouteId: string
  environment: PaymentProviderEnvironment
  mandateId: string
  providerAccountId: string
  providerCustomerId: string
  providerPaymentMethodId: string
  now: Date
}) {
  return db.$transaction(async (tx) => {
    const lockKey = `plan-payment-recovery:${input.planId}`
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))::text AS "lock"`
    )
    const accountIds = [
      input.oldProviderAccountId,
      input.providerAccountId,
    ].sort()
    for (const accountId of accountIds) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${accountId} AND "studioId" = ${input.studioId} FOR UPDATE`
      )
    }
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${input.oldAgreementId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "StoredPaymentMandate" WHERE id = ${input.mandateId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderCustomer" WHERE id = ${input.providerCustomerId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderPaymentMethod" WHERE id = ${input.providerPaymentMethodId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentRoute" WHERE id IN (${input.setupRouteId}, ${input.offSessionRouteId}) ORDER BY id FOR UPDATE`
    )
    const [
      plan,
      oldAgreement,
      account,
      oldAccount,
      customer,
      paymentMethod,
      mandate,
      operation,
      authorityAgreements,
    ] = await Promise.all([
      tx.clientBookingPlan.findFirst({
        where: {
          id: input.planId,
          studioId: input.studioId,
          clientId: input.clientId,
          kind: { in: ["MEMBERSHIP", "PACK"] },
          stripeProcessor: "PROVIDER_NEUTRAL",
          status: { in: [...RECOVERABLE_PLAN_STATUSES, "active"] },
        },
        include: {
          billingAttempts: {
            orderBy: [{ createdAt: "desc" }, { attemptNumber: "desc" }],
            take: 1,
            select: {
              providerBillingAgreementId: true,
              billingPeriodStart: true,
              billingPeriodEnd: true,
              attemptNumber: true,
              status: true,
              retryDecision: true,
              completedAt: true,
              resolvedAt: true,
            },
          },
        },
      }),
      tx.providerBillingAgreement.findFirst({
        where: {
          id: input.oldAgreementId,
          studioId: input.studioId,
          clientBookingPlanId: input.planId,
        },
        include: {
          providerPaymentMethod: { select: { id: true, status: true } },
          storedPaymentMandate: { select: { id: true, status: true } },
        },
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
            orderBy: { version: "desc" },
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
      tx.paymentProviderAccount.findFirst({
        where: {
          id: input.oldProviderAccountId,
          studioId: input.studioId,
        },
      }),
      tx.providerCustomer.findFirst({
        where: {
          id: input.providerCustomerId,
          studioId: input.studioId,
          clientId: input.clientId,
          providerAccountId: input.providerAccountId,
          status: "ACTIVE",
        },
      }),
      tx.providerPaymentMethod.findFirst({
        where: {
          id: input.providerPaymentMethodId,
          studioId: input.studioId,
          clientId: input.clientId,
          providerAccountId: input.providerAccountId,
          providerCustomerId: input.providerCustomerId,
          status: "ACTIVE",
          reusable: true,
        },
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
          initialPaymentId: null,
          initialProviderTransactionId: null,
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
      tx.providerBillingAgreement.findMany({
        where: {
          clientBookingPlanId: input.planId,
          status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
        },
        orderBy: { version: "desc" },
      }),
    ])
    const existing = await tx.providerBillingAgreement.findFirst({
      where: {
        clientBookingPlanId: input.planId,
        storedPaymentMandateId: input.mandateId,
        providerAccountId: input.providerAccountId,
      },
      orderBy: { version: "desc" },
    })
    const existingMetadata = jsonRecord(existing?.metadata)
    const existingRecovery = jsonRecord(
      existingMetadata?.paymentMethodRecovery
    )
    if (
      operation &&
      existing?.status === "ACTIVE" &&
      plan?.status === "active" &&
      plan.autoRenew === true &&
      plan.source === "provider_neutral" &&
      plan.nextChargeAt?.getTime() === existing.effectiveFrom?.getTime() &&
      oldAgreement?.status === "SUPERSEDED" &&
      authorityAgreements.length === 1 &&
      authorityAgreements[0]?.id === existing.id &&
      existing.billingMode === "CURRENT_SCHEDULED" &&
      existing.studioId === input.studioId &&
      existing.clientBookingPlanId === input.planId &&
      existing.providerCustomerId === input.providerCustomerId &&
      existing.providerPaymentMethodId === input.providerPaymentMethodId &&
      existingRecovery?.oldAgreementId === input.oldAgreementId &&
      existingRecovery.setupPaymentOperationId === input.operationId &&
      existingRecovery.recoveryKind === input.recoveryKind &&
      existingRecovery.noChargeCreated === true
    ) {
      if (operation.lastErrorCode === LOCAL_AUTHORITY_ACTIVATION_REQUIRED) {
        const cleared = await tx.paymentOperation.updateMany({
          where: {
            id: input.operationId,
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
          throw new ProviderPlanPaymentMethodRecoveryError(
            "RECOVERY_CONFLICT",
            "The local authority activation marker changed during replay.",
            true
          )
        }
      } else if (operation.lastErrorCode !== null) {
        throw new ProviderPlanPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The completed local authority has an unexpected operation marker.",
          true
        )
      }
      return existing
    }
    if (
      !plan ||
      !oldAgreement ||
      !account ||
      !oldAccount ||
      !customer ||
      !paymentMethod ||
      !mandate ||
      !operation ||
      operation.lastErrorCode !== LOCAL_AUTHORITY_ACTIVATION_REQUIRED ||
      plan.status === "active"
    ) {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "The plan or payment authority changed while the card was being verified. The studio must review it.",
        true
      )
    }
    const activeScopedRoutes = await tx.paymentRoute.findMany({
      where: {
        studioId: input.studioId,
        locationId: plan.locationId,
        currency: plan.currency.toLowerCase(),
        environment: input.environment,
        purpose: { in: ["OFF_SESSION", "SAVED_METHOD_SETUP"] },
        status: "ACTIVE",
        effectiveFrom: { lte: input.now },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: input.now } }],
      },
    })
    const available = new Set(
      account.capabilities
        .filter((entry) => entry.status === "AVAILABLE")
        .map((entry) => entry.capability)
    )
    const requestMetadata = jsonRecord(operation.requestMetadata)
    const responseMetadata = jsonRecord(operation.responseMetadata)
    if (
      input.recoveryKind !== requestMetadata?.recoveryKind ||
      input.oldAgreementId !== requestMetadata.oldAgreementId ||
      input.oldAgreementVersion !== requestMetadata.oldAgreementVersion ||
      input.oldAgreementStatus !== requestMetadata.oldAgreementStatus ||
      input.oldProviderAccountId !== requestMetadata.oldProviderAccountId ||
      input.providerAccountId !== requestMetadata.providerAccountId ||
      input.setupRouteId !== requestMetadata.setupRouteId ||
      input.setupRouteId !== requestMetadata.routeId ||
      input.offSessionRouteId !== requestMetadata.offSessionRouteId ||
      input.environment !== requestMetadata.environment ||
      input.providerCustomerId !== mandate.providerCustomerId ||
      input.providerPaymentMethodId !== mandate.providerPaymentMethodId ||
      customer.externalCustomerId !== requestMetadata.externalCustomerId ||
      operation.providerResourceId !== responseMetadata?.providerSetupId ||
      responseMetadata.canonicalReadVerified !== true ||
      responseMetadata.accountScopeId !== account.externalMerchantAccountId ||
      responseMetadata.providerCustomerId !== customer.externalCustomerId ||
      responseMetadata.providerPaymentMethodId !==
        paymentMethod.externalPaymentMethodId ||
      responseMetadata.providerMandateId !== mandate.externalMandateId ||
      responseMetadata.usage !== "RECURRING" ||
      responseMetadata.methodStatus !== "ACTIVE" ||
      responseMetadata.methodReusable !== true ||
      responseMetadata.consentVersion !== mandate.consentVersion ||
      responseMetadata.consentTextHash !== mandate.termsTextHash ||
      mandate.consentVersion !== requestMetadata.consentVersion ||
      mandate.termsTextHash !== requestMetadata.consentTextHash ||
      mandate.consentSource !== requestMetadata.consentSource ||
      !mandate.consentedAt ||
      mandate.consentedAt.toISOString() !== requestMetadata.consentedAt ||
      !operation.credentialVersionId ||
      !paymentProviderAccountHasUsableCredential(account, input.now) ||
      !account.credentialVersions.some(
        (credential) => credential.id === operation.credentialVersionId
      ) ||
      !available.has("SAVED_PAYMENT_METHODS") ||
      !available.has("OFF_SESSION_PAYMENTS")
    ) {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "The replacement payment account is no longer ready for recurring billing. The studio must review it.",
        true
      )
    }
    const offSessionRoute = activeScopedRoutes.find(
      (route) => route.id === input.offSessionRouteId
    )
    const setupRoute = activeScopedRoutes.find(
      (route) => route.id === input.setupRouteId
    )
    if (
      activeScopedRoutes.length !== 2 ||
      !offSessionRoute ||
      !setupRoute ||
      !providerPlanPaymentRecoveryRoutesMatch({
        studioId: input.studioId,
        locationId: plan.locationId,
        currency: plan.currency,
        environment: input.environment,
        offSessionRoute: {
          routeId: offSessionRoute.id,
          providerAccountId: offSessionRoute.providerAccountId,
          studioId: offSessionRoute.studioId,
          locationId: offSessionRoute.locationId,
          currency: offSessionRoute.currency,
          environment: offSessionRoute.environment,
          purpose: offSessionRoute.purpose,
        },
        setupRoute: {
          routeId: setupRoute.id,
          providerAccountId: setupRoute.providerAccountId,
          studioId: setupRoute.studioId,
          locationId: setupRoute.locationId,
          currency: setupRoute.currency,
          environment: setupRoute.environment,
          purpose: setupRoute.purpose,
        },
      }) ||
      offSessionRoute.providerAccountId !== account.id
    ) {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "The plan's saved-method or recurring-charge route changed while the card was being verified. The studio must review it.",
        true
      )
    }
    if (
      authorityAgreements.length !== 1 ||
      authorityAgreements[0]?.id !== oldAgreement.id ||
      oldAgreement.version !== input.oldAgreementVersion ||
      oldAgreement.status !== input.oldAgreementStatus ||
      oldAgreement.providerAccountId !== input.oldProviderAccountId
    ) {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "Another billing agreement appeared or the old authority changed while the card was being verified. The studio must review it before billing can move.",
        true
      )
    }
    await assertNoUnsettledOldAgreementPeriod(tx, {
      agreementId: oldAgreement.id,
      planId: plan.id,
      planKind: plan.kind,
    })
    const switchPlan = assertSafeBoundary({
      studioId: input.studioId,
      planKind: plan.kind,
      planStatus: plan.status,
      planAutoRenew: plan.autoRenew,
      planNextChargeAt: plan.nextChargeAt,
      planCurrentIntervalEnd: plan.currentIntervalEnd,
      oldAgreement,
      oldAccount,
      replacementAccountId: account.id,
      replacementAccountStatus: account.status,
      finalMembershipBillingAttempt: plan.billingAttempts[0] || null,
      expiredPaidMembershipSetup: await loadExpiredPaidMembershipSetup(tx, plan, oldAgreement, input.now),
      now: input.now,
    })
    if (
      switchPlan.recoveryKind !== input.recoveryKind ||
      (switchPlan.recoveryKind === ACCOUNT_LOSS_RECOVERY_KIND &&
        ((oldAgreement.providerPaymentMethodId &&
          oldAgreement.providerPaymentMethod?.status === "ACTIVE") ||
          (oldAgreement.storedPaymentMandateId &&
            oldAgreement.storedPaymentMandate?.status === "ACTIVE")))
    ) {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "The previous account still has usable local payment authority or its recovery lineage changed. The studio must review it before billing can move.",
        true
      )
    }
    const latest = await tx.providerBillingAgreement.findFirst({
      where: { clientBookingPlanId: plan.id },
      orderBy: { version: "desc" },
      select: { version: true },
    })
    const boundary = switchPlan.effectiveAt
    const zeroCreditBoundary =
      switchPlan.switchBoundary === PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY
    const replacementAgreementId = randomUUID()
    const oldMandateDisposition =
      await supersedeStoredMandateOnlyWhenUnshared(tx, {
        studioId: input.studioId,
        clientId: input.clientId,
        oldAgreementId: oldAgreement.id,
        oldMandateId: oldAgreement.storedPaymentMandateId,
        replacementMandateId: mandate.id,
      })
    // The database enforces one ACTIVE agreement per plan. Terminalize the old
    // authority before inserting the replacement inside this same transaction;
    // a later failure rolls both writes back atomically, so callers can never
    // observe either a gap or two charging authorities.
    await tx.providerBillingAgreement.update({
      where: { id: oldAgreement.id },
      data: {
        status: "SUPERSEDED",
        effectiveUntil: switchPlan.preserveOldAgreement
          ? oldAgreement.effectiveUntil
          : boundary,
        metadata: mergeMetadata(oldAgreement.metadata, {
          version: 2,
          recoveryKind: switchPlan.recoveryKind,
          originalStatus: oldAgreement.status,
          action: switchPlan.oldAgreementAction,
          effectiveAt: boundary?.toISOString() || null,
          switchBoundary: switchPlan.switchBoundary,
          priorEntitlementPeriodEnd:
            oldAgreement.currentPeriodEnd?.toISOString() || null,
          replacementAgreementId,
          replacementSetupOperationId: operation.id,
          replacementProviderAccountId: account.id,
          setupRouteId: input.setupRouteId,
          offSessionRouteId: input.offSessionRouteId,
          environment: input.environment,
          auditLineagePreserved: true,
          chargingAuthorityTerminalized: true,
          oldMandateDisposition,
        }),
      },
    })
    const agreement = await tx.providerBillingAgreement.create({
      data: {
        id: replacementAgreementId,
        studioId: input.studioId,
        clientBookingPlanId: plan.id,
        providerAccountId: account.id,
        providerCustomerId: input.providerCustomerId,
        providerPaymentMethodId: input.providerPaymentMethodId,
        storedPaymentMandateId: mandate.id,
        version: (latest?.version || 0) + 1,
        billingMode: "CURRENT_SCHEDULED",
        status: "ACTIVE",
        effectiveFrom: boundary,
        currentPeriodStart: zeroCreditBoundary
          ? null
          : oldAgreement.currentPeriodStart,
        currentPeriodEnd: zeroCreditBoundary
          ? null
          : oldAgreement.currentPeriodEnd,
        metadata: {
          version: 1,
          switchBoundary: switchPlan.switchBoundary,
          switchBoundaryVersion: zeroCreditBoundary ? 1 : null,
          paymentMethodRecovery: {
            version: 2,
            recoveryKind: switchPlan.recoveryKind,
            action: switchPlan.newAgreementAction,
            effectiveAt: boundary?.toISOString() || null,
            switchBoundary: switchPlan.switchBoundary,
            priorEntitlementPeriodEnd:
              oldAgreement.currentPeriodEnd?.toISOString() || null,
            oldAgreementId: oldAgreement.id,
            oldAgreementVersion: oldAgreement.version,
            oldAgreementStatus: oldAgreement.status,
            oldProviderAccountId: oldAccount.id,
            oldAgreementPreserved: switchPlan.preserveOldAgreement,
            setupPaymentOperationId: operation.id,
            setupRouteId: input.setupRouteId,
            offSessionRouteId: input.offSessionRouteId,
            environment: input.environment,
            noChargeCreated: true,
          },
        },
      },
    })
    await tx.providerPaymentMethod.updateMany({
      where: {
        providerAccountId: account.id,
        clientId: input.clientId,
        id: { not: input.providerPaymentMethodId },
        isDefault: true,
      },
      data: { isDefault: false },
    })
    await tx.providerPaymentMethod.update({
      where: { id: input.providerPaymentMethodId },
      data: { isDefault: true },
    })
    const activated = await tx.clientBookingPlan.updateMany({
      where: {
        id: plan.id,
        studioId: input.studioId,
        clientId: input.clientId,
        status: { in: [...RECOVERABLE_PLAN_STATUSES] },
      },
      data: {
        status: "active",
        autoRenew: true,
        nextChargeAt: boundary,
        failedBillingAt: null,
        billingFailureMessage: null,
        source: "provider_neutral",
        stripeProcessor: "PROVIDER_NEUTRAL",
        stripeSubscriptionId: null,
        stripePaymentMethodId: null,
        stripeConnectedAccountId: null,
        stripeCustomerId: null,
        cancelledAt: null,
      },
    })
    if (activated.count !== 1) {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The plan changed before the safe billing switch could be scheduled.",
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
      throw new ProviderPlanPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The local authority activation marker changed before activation committed.",
        true
      )
    }
    return agreement
  }, { maxWait: 10_000, timeout: 30_000 })
}

export async function confirmProviderPlanPaymentMethodRecovery(input: {
  studioId: string
  clientId: string
  planId: string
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
    metadata.planId !== input.planId ||
    metadata.providerAccountId !== operation.providerAccountId ||
    typeof metadata.routeId !== "string" ||
    typeof metadata.setupRouteId !== "string" ||
    metadata.setupRouteId !== metadata.routeId ||
    typeof metadata.offSessionRouteId !== "string" ||
    (metadata.environment !== "SANDBOX" && metadata.environment !== "LIVE") ||
    typeof metadata.oldAgreementId !== "string" ||
    typeof metadata.oldAgreementVersion !== "number" ||
    typeof metadata.oldAgreementStatus !== "string" ||
    typeof metadata.oldProviderAccountId !== "string" ||
    (metadata.recoveryKind !== ACCOUNT_LOSS_RECOVERY_KIND &&
      metadata.recoveryKind !== STANDARD_RECOVERY_KIND) ||
    typeof metadata.externalCustomerId !== "string" ||
    !operation.providerBillingAgreement ||
    operation.providerBillingAgreement.id !== metadata.oldAgreementId ||
    operation.providerBillingAgreement.version !==
      metadata.oldAgreementVersion ||
    operation.providerBillingAgreement.providerAccountId !==
      metadata.oldProviderAccountId ||
    (metadata.recoveryKind === ACCOUNT_LOSS_RECOVERY_KIND &&
      operation.providerAccountId === metadata.oldProviderAccountId) ||
    operation.credentialVersion?.providerAccountId !==
      operation.providerAccountId
  ) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "RECOVERY_CONFLICT",
      "This payment-method setup does not match the signed-in member and billing plan.",
      true
    )
  }
  if (operation.status === "SUCCEEDED" && operation.lastErrorCode === null) {
    const completed = await loadCompletedProviderPlanPaymentRecovery({
      studioId: input.studioId,
      clientId: input.clientId,
      planId: input.planId,
    })
    if (
      completed?.operation.id === operation.id &&
      completed.operation.providerResourceId === input.providerSetupId
    ) {
      return {
        success: true,
        message: !completed.agreement.effectiveFrom
          ? "Payment method verified. Automatic refill can resume the next time your credits reach zero. No charge was made today."
          : "Payment method verified. Automatic billing can resume. If your paid membership period has ended, the next payment starts a new period; missed periods are not collected.",
      }
    }
  }
  if (
    operation.providerBillingAgreement.status !== metadata.oldAgreementStatus
  ) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "RECOVERY_CONFLICT",
      "This payment-method setup no longer matches the original billing agreement state.",
      true
    )
  }
  const plan = await db.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      kind: { in: ["MEMBERSHIP", "PACK"] },
      stripeProcessor: "PROVIDER_NEUTRAL",
      status: { in: [...RECOVERABLE_PLAN_STATUSES] },
    },
  })
  if (!plan) {
    const completedAgreement = await db.providerBillingAgreement.findFirst({
      where: {
        clientBookingPlanId: input.planId,
        providerAccountId: operation.providerAccountId,
        metadata: {
          path: ["paymentMethodRecovery", "setupPaymentOperationId"],
          equals: operation.id,
        },
        status: "ACTIVE",
      },
    })
    if (completedAgreement) {
      return {
        success: true,
        message:
          "Payment method verified. Automatic billing can resume. If your paid membership period has ended, the next payment starts a new period; missed periods are not collected.",
      }
    }
    throw new ProviderPlanPaymentMethodRecoveryError(
      "PLAN_NOT_ELIGIBLE",
      "This plan changed before the payment method was confirmed.",
      true
    )
  }
  const currentRoutes = await resolveProviderPlanPaymentRecoveryRoutes({
    studioId: input.studioId,
    locationId: plan.locationId,
    currency: plan.currency,
    now,
  }).catch(() => null)
  if (
    !currentRoutes ||
    currentRoutes.environment !== metadata.environment ||
    currentRoutes.setupRoute.routeId !== metadata.setupRouteId ||
    currentRoutes.offSessionRoute.routeId !== metadata.offSessionRouteId ||
    currentRoutes.setupRoute.providerAccountId !== operation.providerAccountId ||
    currentRoutes.offSessionRoute.providerAccountId !==
      operation.providerAccountId
  ) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The payment route changed while the card form was open. The studio must review the plan before billing can resume.",
      true
    )
  }
  const execution = await getPaymentProviderExecutionResolver().resolve({
    providerAccountId: operation.providerAccountId,
    credentialVersionId: operation.credentialVersionId,
    expectedStudioId: input.studioId,
    locationId: plan.locationId,
    purpose: "NEW_PAYMENT",
    requiredCapability: "OFF_SESSION_PAYMENTS",
    now,
  }).catch(() => null)
  if (!execution?.adapter.retrievePaymentMethodSetup) {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The processor can no longer verify this saved payment method. The studio must review it.",
      true
    )
  }
  const providerSetupMetadata = {
    purpose: RECOVERY_PURPOSE,
    studioId: input.studioId,
    clientId: input.clientId,
    bookingPlanId: input.planId,
    billingAgreementId: metadata.oldAgreementId,
    paymentOperationId: operation.id,
    routeId: metadata.routeId,
    offSessionRouteId: metadata.offSessionRouteId,
    environment: metadata.environment,
    recoveryKind: metadata.recoveryKind,
    oldProviderAccountId: metadata.oldProviderAccountId,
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
      currency: plan.currency,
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
    planId: input.planId,
    oldAgreementId: metadata.oldAgreementId,
    externalCustomerId: metadata.externalCustomerId,
  })
  const canonicalResponse = {
    version: 3,
    canonicalReadVerified: true,
    activationTarget: "PLAN",
    parentId: plan.id,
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
    recoveryKind: metadata.recoveryKind,
    oldAgreementId: metadata.oldAgreementId,
    oldAgreementVersion: metadata.oldAgreementVersion,
    oldAgreementStatus: metadata.oldAgreementStatus,
    oldProviderAccountId: metadata.oldProviderAccountId,
    setupRouteId: metadata.setupRouteId,
    offSessionRouteId: metadata.offSessionRouteId,
    environment: metadata.environment,
    verifiedAt: now.toISOString(),
    noChargeCreated: true,
  } satisfies Prisma.InputJsonObject
  const activationMarker = localAuthorityActivationMarker(now)
  if (operation.status !== "SUCCEEDED") {
    const latestAttempt = exactSetupAttemptForCompletion({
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
        throw new ProviderPlanPaymentMethodRecoveryError(
          "RECOVERY_CONFLICT",
          "The payment-method setup changed while it was being confirmed. Please refresh and try again."
        )
      }
    })
  } else {
    const response = jsonRecord(operation.responseMetadata)
    const succeededAttempt = exactSetupAttemptForCompletion({
      operationStatus: operation.status,
      providerSetupId: setup.providerSetupId,
      attempts: operation.attempts,
    })
    if (
      !succeededAttempt ||
      response?.canonicalReadVerified !== true ||
      response.providerSetupId !== setup.providerSetupId ||
      response.providerCustomerId !== setup.providerCustomerId ||
      response.providerPaymentMethodId !== method.providerPaymentMethodId
    ) {
      throw new ProviderPlanPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The completed setup record does not match the processor. The studio must review it.",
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
      throw new ProviderPlanPaymentMethodRecoveryError(
        "RECOVERY_CONFLICT",
        "The completed setup changed before local authority activation could be queued.",
        true
      )
    }
  }
  return replaySucceededProviderPlanPaymentMethodAuthorityActivation({
    operationId: operation.id,
    now,
  })
}

export async function replaySucceededProviderPlanPaymentMethodAuthorityActivation(input: {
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
    identity?.target === "PLAN"
  ) {
    const completed = await loadCompletedProviderPlanPaymentRecovery({
      studioId: identity.studioId,
      clientId: identity.clientId,
      planId: identity.parentId,
    })
    if (completed) {
      return {
        success: true,
        message:
          "Payment method verified. Automatic billing is already active; this confirmation did not create another payment.",
      }
    }
  }
  const evidence = operation
    ? parseCanonicalSetupAuthorityEvidence(operation, now)
    : null
  if (!operation || !evidence || evidence.target !== "PLAN") {
    throw new ProviderPlanPaymentMethodRecoveryError(
      "MANUAL_REVIEW_REQUIRED",
      "The saved canonical setup evidence is incomplete or no longer exact. The studio must review it.",
      true
    )
  }
  const consent: RecoveryConsent = {
    version: PROVIDER_RECURRING_CONSENT_VERSION,
    source: "web_account_payment_recovery",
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
      version: 3,
      authorityOrigin: "VERIFIED_PAYMENT_METHOD_SETUP",
      setupPaymentOperationId: operation.id,
      providerSetupId: evidence.providerSetupId,
      bookingPlanId: evidence.parentId,
      oldAgreementId: evidence.oldAgreementId,
      oldProviderAccountId: evidence.oldProviderAccountId,
      recoveryKind: evidence.recoveryKind,
      setupRouteId: evidence.setupRouteId,
      offSessionRouteId: evidence.offSessionRouteId,
      environment: evidence.environment,
      noChargeCreated: true,
    },
  })
  const replacementAgreement = await activateReplacementAtBoundary({
    studioId: evidence.studioId,
    clientId: evidence.clientId,
    planId: evidence.parentId,
    oldAgreementId: evidence.oldAgreementId,
    oldAgreementVersion: evidence.oldAgreementVersion as number,
    oldAgreementStatus: evidence.oldAgreementStatus as string,
    oldProviderAccountId: evidence.oldProviderAccountId as string,
    recoveryKind: evidence.recoveryKind as ProviderPlanPaymentRecoveryKind,
    operationId: operation.id,
    setupRouteId: evidence.setupRouteId,
    offSessionRouteId: evidence.offSessionRouteId,
    environment: evidence.environment,
    mandateId: mandate.id,
    providerAccountId: evidence.providerAccountId,
    providerCustomerId: mandate.providerCustomerId,
    providerPaymentMethodId: mandate.providerPaymentMethodId,
    now,
  })
  return {
    success: true,
    message:
      !replacementAgreement.effectiveFrom
        ? "Payment method verified. Automatic refill can resume the next time your credits reach zero. No charge was made today."
        : "Payment method verified. Automatic billing can resume. If your paid membership period has ended, the next payment starts a new period; missed periods are not collected.",
  }
}

export async function holdProviderPlanForPaymentRecoveryReview(input: {
  studioId: string
  clientId: string
  planId: string
  message: string
}) {
  await db.clientBookingPlan.updateMany({
    where: {
      id: input.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      kind: { in: ["MEMBERSHIP", "PACK"] },
      stripeProcessor: "PROVIDER_NEUTRAL",
      status: { notIn: ["cancelled", "ending"] },
    },
    data: {
      status: "manual_review",
      nextChargeAt: null,
      billingFailureMessage: input.message.slice(0, 500),
    },
  })
}
