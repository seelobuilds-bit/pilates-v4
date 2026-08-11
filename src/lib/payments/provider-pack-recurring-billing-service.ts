import { randomUUID } from "node:crypto"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  internalRebillingSafetyConfig,
  resolveInternalRebillingAccess,
} from "@/lib/client-booking-plans"
import {
  getClientCreditBalance,
  grantClientCredits,
  usesLocationScopedCredits,
} from "@/lib/location-scoped-credits"
import {
  normalizeCurrencyCode,
  toMinorCurrencyAmount,
} from "@/lib/currency-minor-units"
import { createPaymentOperationReservation } from "./payment-operations"
import {
  ProviderRecurringChargeError,
  chargeCurrentScheduledProviderAgreement,
} from "./provider-recurring-charge-service"
import {
  buildProviderPackRenewalPlan,
  parseProviderPackRenewalRequestMetadata,
  providerPackRenewalOperationKey,
  providerPackRenewalRequestPayload,
  type ProviderPackRenewalPlan,
} from "./provider-pack-renewal-plan"
import { normalizePaymentCurrency } from "./provider-types"
import { providerPackZeroCreditSwitchEvidence } from "./provider-switch-safety"
import { boundedRecurringBillingProviderCallBudget } from "./recurring-billing-provider-call-budget"
import { isBackupStripeRequestedForStudio } from "../stripe-payment-processor"
import {
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
  markProviderSettlementRetryRequired,
} from "./provider-settlement-retry"

const PACK_SETTLEMENT_REVIEW_MESSAGE =
  "The provider confirmed this pack refill, but its credit identity could not be verified. Automatic refill was stopped for manual review."
const PACK_OUTCOME_UNKNOWN_MESSAGE =
  "The provider may have accepted this pack refill. No second payment is allowed until the original attempt is reconciled."
const PACK_CREDITS_REPLENISHED_BEFORE_PROVIDER_WRITE =
  "PACK_CREDITS_REPLENISHED_BEFORE_PROVIDER_WRITE"
const PACK_IDENTITY_CHANGED_BEFORE_PROVIDER_WRITE =
  "PACK_IDENTITY_CHANGED_BEFORE_PROVIDER_WRITE"
const PROVIDER_PACK_ZERO_CREDIT_BOUNDARY_METADATA_KEY =
  "providerPackZeroCreditBoundaryAt"
export const PROVIDER_PACK_PRE_OPERATION_LEASE_MS = 2 * 60 * 1000

export function providerPackPreOperationClaimDecision(input: {
  planStatus: string
  metadataMatches: boolean
  operationStatus: string | null
  operationAttemptCount: number | null
  leaseExpiresAt: Date | null
  now: Date
}) {
  if (input.planStatus === "active") return "NEW_CLAIM" as const
  if (input.planStatus !== "billing" || !input.metadataMatches) {
    return "BLOCKED" as const
  }
  if (input.operationStatus !== null) {
    return input.operationStatus === "RESERVED" &&
      input.operationAttemptCount === 0
      ? ("RESUME_RESERVED" as const)
      : ("REPLAY_ONLY" as const)
  }
  return input.leaseExpiresAt &&
    input.leaseExpiresAt.getTime() <= input.now.getTime()
    ? ("RECLAIM_BEFORE_RESERVATION" as const)
    : ("LEASED" as const)
}

function exactIsoDate(value: unknown) {
  if (typeof value !== "string") return null
  const parsed = new Date(value)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value
    ? parsed
    : null
}

function jsonRecord(value: Prisma.JsonValue | null | undefined) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value }
    : {}
}

function metadataNumber(
  value: Prisma.JsonValue | null | undefined,
  key: string
) {
  const record = jsonRecord(value)
  const number = Number(record[key])
  return Number.isSafeInteger(number) && number > 0 ? number : null
}

function providerPackCycleAnchor(input: {
  lastRenewedAt: Date | null
  metadata: Prisma.JsonValue | null | undefined
}) {
  const rawBoundary = jsonRecord(input.metadata)[
    PROVIDER_PACK_ZERO_CREDIT_BOUNDARY_METADATA_KEY
  ]
  const parsedBoundary =
    typeof rawBoundary === "string" ? new Date(rawBoundary) : null
  const metadataBoundary =
    parsedBoundary &&
    !Number.isNaN(parsedBoundary.getTime()) &&
    parsedBoundary.toISOString() === rawBoundary
      ? parsedBoundary
      : null
  const latestBoundary = [input.lastRenewedAt, metadataBoundary].reduce<Date | null>(
    (latest, candidate) =>
      candidate && (!latest || candidate > latest) ? candidate : latest,
    null
  )
  return latestBoundary?.toISOString() || null
}

function addDays(start: Date, days: number | null) {
  if (!days) return null
  const result = new Date(start)
  result.setDate(result.getDate() + days)
  return result
}

function exactDate(left: Date | null, right: Date | null) {
  return (left?.getTime() || null) === (right?.getTime() || null)
}

function providerPackCreditScopeKey(input: {
  studioId: string
  clientId: string
  locationId: string | null
  locationScopedCreditsEnabled?: boolean | null
}) {
  return [
    "credit-grant-transition",
    input.studioId,
    input.clientId,
    input.locationScopedCreditsEnabled
      ? input.locationId || "missing-location"
      : "global",
  ].join(":")
}

async function markProviderPackSettlementReview(
  tx: Prisma.TransactionClient,
  renewalPlan: ProviderPackRenewalPlan,
  message = PACK_SETTLEMENT_REVIEW_MESSAGE
) {
  await tx.clientBookingPlan.updateMany({
    where: {
      id: renewalPlan.planId,
      studioId: renewalPlan.studioId,
      clientId: renewalPlan.clientId,
      status: { notIn: ["cancelled", "ending"] },
    },
    data: {
      status: "manual_review",
      autoRenew: false,
      nextChargeAt: null,
      failedBillingAt: new Date(),
      billingFailureMessage: message,
    },
  })
}

async function recordProviderPackLocalSettlementDisposition(
  tx: Prisma.TransactionClient,
  input: {
    operation: {
      id: string
      responseMetadata: Prisma.JsonValue | null
      lastErrorCode: string | null
    }
    renewalPlan: ProviderPackRenewalPlan
    paymentId: string
    state: "SETTLED" | "REVIEW_REQUIRED"
  }
) {
  const recordedAt = new Date()
  await tx.paymentOperation.update({
    where: { id: input.operation.id },
    data: {
      responseMetadata: {
        ...jsonRecord(input.operation.responseMetadata),
        providerPackLocalSettlement: {
          version: 1,
          state: input.state,
          planId: input.renewalPlan.planId,
          cycleAnchor: input.renewalPlan.cycleAnchor,
          paymentId: input.paymentId,
          recordedAt: recordedAt.toISOString(),
        },
      },
      ...(input.operation.lastErrorCode ===
      PROVIDER_SETTLEMENT_RETRY_REQUIRED
        ? {
            nextRetryAt: null,
            lastErrorCode: null,
            lastErrorMessage: null,
          }
        : {}),
    },
  })
}

export function isProviderNeutralPackBillingIdentity(input: {
  stripeProcessor?: string | null
  source?: string | null
  metadata?: Prisma.JsonValue | null
  providerAgreementCount?: number
}) {
  const metadata = jsonRecord(input.metadata)
  return (
    input.stripeProcessor === "PROVIDER_NEUTRAL" ||
    input.source === "provider_neutral" ||
    input.source === "provider_neutral_setup" ||
    metadata.billingOwner === "PROVIDER_NEUTRAL" ||
    Number(input.providerAgreementCount || 0) > 0
  )
}

export function providerPackResultLifecycle(status: string) {
  switch (status) {
    case "SUCCEEDED":
      return { status: "billing", autoRenew: true, reason: "succeeded" } as const
    case "TERMINAL_FAILED":
      return {
        status: "payment_method_required",
        autoRenew: false,
        reason: "payment_method_required",
      } as const
    case "REQUIRES_ACTION":
      return {
        status: "authentication_required",
        autoRenew: false,
        reason: "requires_action",
      } as const
    case "CANCELED":
      return { status: "cancelled", autoRenew: false, reason: "canceled" } as const
    default:
      return {
        status: "manual_review",
        autoRenew: false,
        reason: "provider_outcome_unknown",
      } as const
  }
}

async function claimProviderNeutralPackRefill(
  planId: string,
  requestedNow?: Date
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${planId} FOR UPDATE`
    )
    // Observe the default clock only after the plan lock. A concurrent caller
    // must not carry a slightly older timestamp and reject authority that the
    // lock winner activated while this transaction was waiting.
    const now = requestedNow || new Date()
    const plan = await tx.clientBookingPlan.findUnique({
      where: { id: planId },
      include: {
        studio: {
          select: {
            id: true,
            subdomain: true,
            backupStripeEnabled: true,
            locationScopedCreditsEnabled: true,
          },
        },
        providerBillingAgreements: {
          where: { status: "ACTIVE", billingMode: "CURRENT_SCHEDULED" },
          orderBy: [{ version: "desc" }, { createdAt: "desc" }],
          include: {
            providerAccount: {
              select: {
                id: true,
                ownership: true,
                status: true,
                acceptsNewPayments: true,
              },
            },
            providerPaymentMethod: {
              select: {
                id: true,
                providerAccountId: true,
                providerCustomerId: true,
                status: true,
                reusable: true,
              },
            },
            storedPaymentMandate: {
              select: {
                id: true,
                providerAccountId: true,
                providerCustomerId: true,
                providerPaymentMethodId: true,
                status: true,
                usage: true,
                setupPaymentOperationId: true,
              },
            },
          },
        },
      },
    })
    if (!plan || plan.kind !== "PACK") {
      return { kind: "SKIPPED" as const, reason: "plan_missing" as const }
    }
    if (
      !isProviderNeutralPackBillingIdentity({
        stripeProcessor: plan.stripeProcessor,
        source: plan.source,
        metadata: plan.metadata,
        providerAgreementCount: plan.providerBillingAgreements.length,
      })
    ) {
      return { kind: "SKIPPED" as const, reason: "legacy_stripe_plan" as const }
    }
    if (
      !new Set(["active", "billing"]).has(plan.status) ||
      !plan.autoRenew ||
      plan.stripeProcessor !== "PROVIDER_NEUTRAL"
    ) {
      return { kind: "SKIPPED" as const, reason: "plan_not_eligible" as const }
    }
    if (isBackupStripeRequestedForStudio(plan.studio)) {
      return {
        kind: "SKIPPED" as const,
        reason: "emergency_backup_active" as const,
      }
    }
    if (plan.providerBillingAgreements.length !== 1) {
      return {
        kind: "UNSAFE" as const,
        studioId: plan.studioId,
        clientId: plan.clientId,
        planId: plan.id,
        agreementId: null,
        reason: "An exact active pack billing agreement was not found.",
      }
    }
    const agreement = plan.providerBillingAgreements[0]
    const zeroCreditSwitch = providerPackZeroCreditSwitchEvidence(
      agreement.metadata
    )
    const dateBoundaryIsEffective = Boolean(
      agreement.effectiveFrom && agreement.effectiveFrom <= now
    )
    const zeroCreditBoundaryIsDormant = Boolean(
      zeroCreditSwitch &&
        agreement.effectiveFrom === null &&
        agreement.currentPeriodStart === null &&
        agreement.currentPeriodEnd === null
    )
    const zeroCreditBoundaryIsActivated = Boolean(
      zeroCreditSwitch &&
        agreement.effectiveFrom &&
        agreement.effectiveFrom <= now
    )
    const agreementBoundaryIsEffective = zeroCreditSwitch
      ? zeroCreditBoundaryIsDormant || zeroCreditBoundaryIsActivated
      : dateBoundaryIsEffective
    const method = agreement.providerPaymentMethod
    const mandate = agreement.storedPaymentMandate
    if (
      agreement.studioId !== plan.studioId ||
      agreement.clientBookingPlanId !== plan.id ||
      agreement.vaultSubscriberId ||
      agreement.vaultBundleSubscriptionId ||
      !method ||
      !mandate ||
      agreement.providerAccount.ownership !== "STUDIO_OWNED" ||
      agreement.providerAccount.status !== "ACTIVE" ||
      !agreement.providerAccount.acceptsNewPayments ||
      method.providerAccountId !== agreement.providerAccountId ||
      method.providerCustomerId !== agreement.providerCustomerId ||
      method.status !== "ACTIVE" ||
      !method.reusable ||
      mandate.providerAccountId !== agreement.providerAccountId ||
      mandate.providerCustomerId !== agreement.providerCustomerId ||
      mandate.providerPaymentMethodId !== method.id ||
      mandate.status !== "ACTIVE" ||
      mandate.usage !== "RECURRING" ||
      !agreementBoundaryIsEffective ||
      (zeroCreditSwitch &&
        mandate.setupPaymentOperationId !==
          zeroCreditSwitch.setupPaymentOperationId)
    ) {
      return {
        kind: "UNSAFE" as const,
        studioId: plan.studioId,
        clientId: plan.clientId,
        planId: plan.id,
        agreementId: agreement.id,
        reason: "The pack billing agreement identity is incomplete.",
      }
    }
    if (zeroCreditSwitch) {
      const unsettledOldOperations = await tx.paymentOperation.count({
        where: {
          providerBillingAgreementId: zeroCreditSwitch.oldAgreementId,
          type: {
            in: [
              "CHARGE_SAVED_METHOD",
              "CREATE_SUBSCRIPTION",
              "CANCEL_SUBSCRIPTION",
            ],
          },
          status: {
            in: [
              "RESERVED",
              "IN_PROGRESS",
              "REQUIRES_ACTION",
              "RETRYABLE_FAILED",
              "OUTCOME_UNKNOWN",
            ],
          },
        },
      })
      if (unsettledOldOperations > 0) {
        return {
          kind: "UNSAFE" as const,
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          agreementId: agreement.id,
          reason:
            "A previous-account payment operation still requires reconciliation.",
        }
      }
    }
    const access = resolveInternalRebillingAccess(plan.studio)
    if (!access.ok) {
      return { kind: "SKIPPED" as const, reason: access.reason }
    }
    const creditScopeKey = providerPackCreditScopeKey({
      studioId: plan.studioId,
      clientId: plan.clientId,
      locationId: plan.locationId,
      locationScopedCreditsEnabled: usesLocationScopedCredits(plan.studio),
    })
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${creditScopeKey}, 0))::text AS "lockAcquired"`
    )
    const balance = await getClientCreditBalance(tx, {
      studio: plan.studio,
      studioId: plan.studioId,
      clientId: plan.clientId,
      locationId: plan.locationId,
    })
    if (balance > 0) {
      return { kind: "SKIPPED" as const, reason: "credits_remaining" as const }
    }
    const cycleAnchor = providerPackCycleAnchor(plan)
    if (
      !cycleAnchor ||
      !plan.pricePerCycle ||
      plan.pricePerCycle <= 0 ||
      !plan.creditsPerRenewal ||
      plan.creditsPerRenewal <= 0
    ) {
      return {
        kind: "UNSAFE" as const,
        studioId: plan.studioId,
        clientId: plan.clientId,
        planId: plan.id,
        agreementId: agreement.id,
        reason: "The pack price, credits, or refill cycle is incomplete.",
      }
    }
    const currency = normalizePaymentCurrency(plan.currency)
    const amountMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)
    if (amountMinor > internalRebillingSafetyConfig().maxAmountMinor) {
      return {
        kind: "UNSAFE" as const,
        studioId: plan.studioId,
        clientId: plan.clientId,
        planId: plan.id,
        agreementId: agreement.id,
        reason: "The pack refill exceeds the configured automatic charge cap.",
      }
    }
    if (zeroCreditBoundaryIsDormant && zeroCreditSwitch) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${agreement.id} FOR UPDATE`
      )
      const lockedAgreement = await tx.providerBillingAgreement.findFirst({
        where: {
          id: agreement.id,
          studioId: plan.studioId,
          clientBookingPlanId: plan.id,
          providerAccountId: agreement.providerAccountId,
          providerCustomerId: agreement.providerCustomerId,
          providerPaymentMethodId: agreement.providerPaymentMethodId,
          storedPaymentMandateId: agreement.storedPaymentMandateId,
          status: "ACTIVE",
          billingMode: "CURRENT_SCHEDULED",
          effectiveFrom: null,
          currentPeriodStart: null,
          currentPeriodEnd: null,
        },
        select: { id: true, metadata: true },
      })
      const lockedSwitch = providerPackZeroCreditSwitchEvidence(
        lockedAgreement?.metadata
      )
      if (
        !lockedAgreement ||
        lockedSwitch?.oldAgreementId !== zeroCreditSwitch.oldAgreementId ||
        lockedSwitch.setupPaymentOperationId !==
          zeroCreditSwitch.setupPaymentOperationId
      ) {
        return {
          kind: "UNSAFE" as const,
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          agreementId: agreement.id,
          reason:
            "The zero-credit provider switch changed before it could become effective.",
        }
      }
      const observedAt = new Date()
      const activatedAt = now <= observedAt ? now : observedAt
      await tx.providerBillingAgreement.update({
        where: { id: lockedAgreement.id },
        data: {
          effectiveFrom: activatedAt,
          currentPeriodStart: activatedAt,
          metadata: {
            ...jsonRecord(lockedAgreement.metadata),
            providerPackZeroCreditSwitchActivation: {
              version: 1,
              activatedAt: activatedAt.toISOString(),
              planId: plan.id,
              setupPaymentOperationId:
                zeroCreditSwitch.setupPaymentOperationId,
            },
          },
        },
      })
    }
    const renewalPlan = buildProviderPackRenewalPlan({
      studioId: plan.studioId,
      clientId: plan.clientId,
      planId: plan.id,
      providerBillingAgreementId: agreement.id,
      locationId: plan.locationId,
      cycleAnchor,
      amountMinor,
      currency,
      credits: plan.creditsPerRenewal,
      expiresAfterDays: metadataNumber(plan.metadata, "expiresAfterDays"),
    })
    const operationKey = providerPackRenewalOperationKey(renewalPlan)
    const refill = jsonRecord(plan.metadata).providerPackRefill
    const refillRecord =
      refill && typeof refill === "object" && !Array.isArray(refill)
        ? (refill as Record<string, unknown>)
        : null
    const storedLeaseExpiry = exactIsoDate(refillRecord?.claimExpiresAt)
    const legacyLeaseExpiry = plan.lastBillingAttemptAt
      ? new Date(
          plan.lastBillingAttemptAt.getTime() +
            PROVIDER_PACK_PRE_OPERATION_LEASE_MS
        )
      : null
    const refillMetadataBaseMatches = Boolean(
      refillRecord &&
        refillRecord.state === "RESERVED" &&
        refillRecord.operationKey === operationKey &&
        refillRecord.cycleAnchor === renewalPlan.cycleAnchor &&
        refillRecord.providerBillingAgreementId === agreement.id &&
        (refillRecord.providerAccountId === undefined ||
          refillRecord.providerAccountId === agreement.providerAccount.id)
    )
    const existingOperation = await tx.paymentOperation.findFirst({
      where: { studioId: plan.studioId, operationKey },
      select: {
        id: true,
        status: true,
        attemptCount: true,
        providerAccountId: true,
        providerBillingAgreementId: true,
      },
    })
    const refillMetadataMatches = Boolean(
      refillMetadataBaseMatches &&
        (existingOperation
          ? refillRecord?.paymentOperationId === undefined ||
            refillRecord.paymentOperationId === existingOperation.id
          : refillRecord?.paymentOperationId === undefined)
    )
    const claimDecision = providerPackPreOperationClaimDecision({
      planStatus: plan.status,
      metadataMatches: refillMetadataMatches,
      operationStatus: existingOperation?.status || null,
      operationAttemptCount: existingOperation?.attemptCount ?? null,
      leaseExpiresAt: storedLeaseExpiry || legacyLeaseExpiry,
      now,
    })
    if (existingOperation) {
      if (
        !refillMetadataMatches ||
        existingOperation.providerAccountId !== agreement.providerAccount.id ||
        existingOperation.providerBillingAgreementId !== agreement.id
      ) {
        return {
          kind: "UNSAFE" as const,
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          agreementId: agreement.id,
          reason: "The reserved pack refill operation identity changed.",
        }
      }
      return {
        kind: "REPLAY" as const,
        operationId: existingOperation.id,
        operationStatus: existingOperation.status,
        attemptCount: existingOperation.attemptCount,
        renewalPlan,
        operationKey,
        title: plan.title,
        agreementId: agreement.id,
        resumeReserved: claimDecision === "RESUME_RESERVED",
      }
    }
    if (plan.status === "billing") {
      if (claimDecision === "LEASED") {
        return {
          kind: "SKIPPED" as const,
          reason: "refill_claim_in_progress" as const,
        }
      }
      if (claimDecision !== "RECLAIM_BEFORE_RESERVATION") {
        return {
          kind: "UNSAFE" as const,
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          agreementId: agreement.id,
          reason: "The pending pack refill claim identity is incomplete.",
        }
      }
    }

    const claimOwner = randomUUID()
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        status: "billing",
        lastBillingAttemptAt: now,
        billingFailureMessage: "Pack refill payment is being verified.",
        metadata: {
          ...jsonRecord(plan.metadata),
          providerPackRefill: {
            version: 1,
            operationKey,
            cycleAnchor: renewalPlan.cycleAnchor,
            providerBillingAgreementId: agreement.id,
            providerAccountId: agreement.providerAccount.id,
            state: "RESERVED",
            claimOwner,
            claimedAt: now.toISOString(),
            claimExpiresAt: new Date(
              now.getTime() + PROVIDER_PACK_PRE_OPERATION_LEASE_MS
            ).toISOString(),
          },
        },
      },
    })
    return {
      kind: "CLAIMED" as const,
      renewalPlan,
      operationKey,
      title: plan.title,
      agreementId: agreement.id,
    }
  }, { maxWait: 10_000, timeout: 30_000 })
}

async function verifyProviderPackZeroCreditOperationClaim(
  tx: Prisma.TransactionClient,
  renewalPlan: ProviderPackRenewalPlan,
  operation: {
    id: string
    studioId: string
    paymentId: string | null
    providerAccountId: string
    providerBillingAgreementId: string | null
    operationKey: string
  }
) {
  const seed = await tx.clientBookingPlan.findFirst({
    where: {
      id: renewalPlan.planId,
      studioId: renewalPlan.studioId,
      clientId: renewalPlan.clientId,
      kind: "PACK",
    },
    select: {
      locationId: true,
      studio: { select: { locationScopedCreditsEnabled: true } },
    },
  })
  if (!seed) {
    return {
      claim: false as const,
      errorCode: PACK_IDENTITY_CHANGED_BEFORE_PROVIDER_WRITE,
      errorMessage: "The pack refill plan disappeared before provider billing.",
    }
  }
  const preliminaryCreditScopeKey = providerPackCreditScopeKey({
    studioId: renewalPlan.studioId,
    clientId: renewalPlan.clientId,
    locationId: seed.locationId,
    locationScopedCreditsEnabled:
      seed.studio.locationScopedCreditsEnabled,
  })
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${preliminaryCreditScopeKey}, 0))::text AS "lockAcquired"`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${renewalPlan.planId} FOR UPDATE`
  )
  const plan = await tx.clientBookingPlan.findFirst({
    where: {
      id: renewalPlan.planId,
      studioId: renewalPlan.studioId,
      clientId: renewalPlan.clientId,
      kind: "PACK",
    },
    include: {
      studio: {
        select: { id: true, locationScopedCreditsEnabled: true },
      },
      providerBillingAgreements: {
        where: {
          id: renewalPlan.providerBillingAgreementId,
          status: "ACTIVE",
          billingMode: "CURRENT_SCHEDULED",
        },
        select: { id: true, effectiveFrom: true, metadata: true },
      },
    },
  })
  const refill = jsonRecord(plan?.metadata).providerPackRefill
  const refillRecord =
    refill && typeof refill === "object" && !Array.isArray(refill)
      ? refill as Record<string, unknown>
      : null
  const currentCreditScopeKey = plan
    ? providerPackCreditScopeKey({
        studioId: plan.studioId,
        clientId: plan.clientId,
        locationId: plan.locationId,
        locationScopedCreditsEnabled:
          plan.studio.locationScopedCreditsEnabled,
      })
    : null
  const identityMatches = Boolean(
    plan &&
      operation.studioId === renewalPlan.studioId &&
      Boolean(operation.paymentId) &&
      operation.operationKey === providerPackRenewalOperationKey(renewalPlan) &&
      operation.providerBillingAgreementId ===
        renewalPlan.providerBillingAgreementId &&
      plan.locationId === renewalPlan.locationId &&
      plan.status === "billing" &&
      plan.autoRenew &&
      plan.stripeProcessor === "PROVIDER_NEUTRAL" &&
      providerPackCycleAnchor(plan) === renewalPlan.cycleAnchor &&
      plan.creditsPerRenewal === renewalPlan.credits &&
      Boolean(plan.pricePerCycle && plan.pricePerCycle > 0) &&
      toMinorCurrencyAmount(plan.pricePerCycle!, plan.currency) ===
        renewalPlan.amountMinor &&
      normalizeCurrencyCode(plan.currency) === renewalPlan.currency &&
      metadataNumber(plan.metadata, "expiresAfterDays") ===
        renewalPlan.expiresAfterDays &&
      plan.providerBillingAgreements.length === 1 &&
      plan.providerBillingAgreements[0].effectiveFrom !== null &&
      plan.providerBillingAgreements[0].effectiveFrom! <= new Date() &&
      preliminaryCreditScopeKey === currentCreditScopeKey &&
      refillRecord?.state === "RESERVED" &&
      refillRecord.operationKey ===
        providerPackRenewalOperationKey(renewalPlan) &&
      refillRecord.cycleAnchor === renewalPlan.cycleAnchor &&
      refillRecord.providerBillingAgreementId ===
        renewalPlan.providerBillingAgreementId
  )
  if (!identityMatches || !plan) {
    await markProviderPackSettlementReview(
      tx,
      renewalPlan,
      "Pack refill stopped before provider billing because its plan, cycle, or credit scope changed."
    )
    return {
      claim: false as const,
      errorCode: PACK_IDENTITY_CHANGED_BEFORE_PROVIDER_WRITE,
      errorMessage:
        "Pack refill identity changed before the provider write. No payment was attempted.",
    }
  }

  const balance = await getClientCreditBalance(tx, {
    studio: plan.studio,
    studioId: plan.studioId,
    clientId: plan.clientId,
    locationId: plan.locationId,
  })
  if (balance > 0) {
    const now = new Date()
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        status: "active",
        lastBillingAttemptAt: now,
        failedBillingAt: null,
        billingFailureMessage: null,
        metadata: {
          ...jsonRecord(plan.metadata),
          // This advances the next zero-credit event without pretending that a
          // renewal payment succeeded. It prevents this canceled operation from
          // blocking a later refill after the intervening credits are consumed.
          [PROVIDER_PACK_ZERO_CREDIT_BOUNDARY_METADATA_KEY]: now.toISOString(),
          providerPackRefill: {
            ...refillRecord,
            state: "SKIPPED_CREDITS_REPLENISHED",
            skippedAt: now.toISOString(),
          },
        },
      },
    })
    return {
      claim: false as const,
      errorCode: PACK_CREDITS_REPLENISHED_BEFORE_PROVIDER_WRITE,
      errorMessage:
        "Pack refill skipped because credits were added before provider billing began.",
    }
  }
  if (balance !== 0) {
    await markProviderPackSettlementReview(
      tx,
      renewalPlan,
      "Pack refill stopped because the exact credit balance could not be verified as zero."
    )
    return {
      claim: false as const,
      errorCode: PACK_IDENTITY_CHANGED_BEFORE_PROVIDER_WRITE,
      errorMessage:
        "Pack refill credit balance was unsafe before the provider write. No payment was attempted.",
    }
  }
  return { claim: true as const }
}

async function stopProviderNeutralPackRefill(input: {
  renewalPlan: ProviderPackRenewalPlan
  operationId?: string | null
  operationStatus?: string | null
  message: string
}) {
  const lifecycle = providerPackResultLifecycle(input.operationStatus || "UNKNOWN")
  const now = new Date()
  return db.$transaction(async (tx) => {
    if (input.operationId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
      )
    }
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.renewalPlan.planId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${input.renewalPlan.providerBillingAgreementId} FOR UPDATE`
    )
    const [plan, agreement, operation] = await Promise.all([
      tx.clientBookingPlan.findFirst({
        where: {
          id: input.renewalPlan.planId,
          studioId: input.renewalPlan.studioId,
          clientId: input.renewalPlan.clientId,
          kind: "PACK",
        },
        select: { status: true, autoRenew: true, metadata: true },
      }),
      tx.providerBillingAgreement.findFirst({
        where: {
          id: input.renewalPlan.providerBillingAgreementId,
          studioId: input.renewalPlan.studioId,
          clientBookingPlanId: input.renewalPlan.planId,
        },
        select: {
          id: true,
          status: true,
          metadata: true,
          providerAccountId: true,
          providerCustomerId: true,
          providerPaymentMethodId: true,
          storedPaymentMandateId: true,
          billingMode: true,
          vaultSubscriberId: true,
          vaultBundleSubscriptionId: true,
        },
      }),
      input.operationId
        ? tx.paymentOperation.findUnique({
            where: { id: input.operationId },
            include: { payment: true },
          })
        : null,
    ])
    if (!plan || plan.status === "cancelled" || plan.status === "ending") {
      return { kind: "PLAN_TERMINAL" as const }
    }
    if (!agreement) {
      throw new Error("Pack refill agreement disappeared during failure settlement")
    }
    const refill = jsonRecord(plan.metadata).providerPackRefill
    const refillRecord =
      refill && typeof refill === "object" && !Array.isArray(refill)
        ? refill as Record<string, unknown>
        : null
    if (
      refillRecord?.cycleAnchor !== input.renewalPlan.cycleAnchor ||
      refillRecord.providerBillingAgreementId !==
        input.renewalPlan.providerBillingAgreementId
    ) {
      throw new Error("Pack refill claim identity changed before failure settlement")
    }
    if (input.operationId) {
      if (!operation) {
        throw new Error("Pack refill operation disappeared during failure settlement")
      }
      if (
        operation.status !== input.operationStatus &&
        operation.status === "SUCCEEDED"
      ) {
        return {
          kind: "OPERATION_SUCCEEDED" as const,
          operationId: operation.id,
        }
      }
      const parsed = parseProviderPackRenewalRequestMetadata(
        operation.requestMetadata
      )
      const requestPayload = providerPackRenewalRequestPayload(
        input.renewalPlan
      )
      const expectedFingerprint =
        agreement.providerPaymentMethodId && agreement.storedPaymentMandateId
          ? createPaymentOperationReservation({
              providerAccountId: agreement.providerAccountId,
              operationKey: providerPackRenewalOperationKey(input.renewalPlan),
              request: {
                payload: requestPayload,
                providerBillingAgreementId: agreement.id,
                providerCustomerRefId: agreement.providerCustomerId,
                providerPaymentMethodRefId: agreement.providerPaymentMethodId,
                storedPaymentMandateId: agreement.storedPaymentMandateId,
                usage: "RECURRING",
              },
            }).requestFingerprint
          : null
      const expectedPaymentStatus = new Set([
        "TERMINAL_FAILED",
        "CANCELED",
      ]).has(operation.status)
        ? "FAILED"
        : "PROCESSING"
      const exactOperation = Boolean(
        parsed &&
          parsed.planHash === requestPayload.planHash &&
          expectedFingerprint &&
          operation.type === "CHARGE_SAVED_METHOD" &&
          operation.status === input.operationStatus &&
          operation.studioId === input.renewalPlan.studioId &&
          operation.providerAccountId === agreement.providerAccountId &&
          operation.providerBillingAgreementId === agreement.id &&
          operation.operationKey ===
            providerPackRenewalOperationKey(input.renewalPlan) &&
          operation.requestFingerprint === expectedFingerprint &&
          operation.amountMinor === input.renewalPlan.amountMinor &&
          normalizeCurrencyCode(operation.currency || "") ===
            input.renewalPlan.currency &&
          operation.payment &&
          operation.payment.status === expectedPaymentStatus &&
          operation.payment.studioId === input.renewalPlan.studioId &&
          operation.payment.clientId === input.renewalPlan.clientId &&
          operation.payment.locationId === input.renewalPlan.locationId &&
          operation.payment.providerAccountId === agreement.providerAccountId &&
          operation.payment.origin === "CREDIT_PURCHASE" &&
          operation.payment.collectionMethod === "CARD_ON_FILE" &&
          operation.payment.amountMinor === input.renewalPlan.amountMinor &&
          normalizeCurrencyCode(operation.payment.currency) ===
            input.renewalPlan.currency &&
          agreement.billingMode === "CURRENT_SCHEDULED" &&
          !agreement.vaultSubscriberId &&
          !agreement.vaultBundleSubscriptionId
      )
      if (!exactOperation) {
        throw new Error("Pack refill operation identity changed before failure settlement")
      }
    }
    await tx.clientBookingPlan.update({
      where: { id: input.renewalPlan.planId },
      data: {
        status: lifecycle.status,
        autoRenew: lifecycle.autoRenew,
        nextChargeAt: null,
        failedBillingAt: now,
        lastBillingAttemptAt: now,
        cancelledAt: lifecycle.status === "cancelled" ? now : undefined,
        billingFailureMessage: input.message,
        metadata: {
          ...jsonRecord(plan.metadata),
          providerPackRefill: {
            ...refillRecord,
            state: lifecycle.reason,
            paymentOperationId: input.operationId || null,
            stoppedAt: now.toISOString(),
          },
        },
      },
    })
    if (agreement?.status === "ACTIVE") {
      await tx.providerBillingAgreement.update({
        where: { id: agreement.id },
        data: {
          status: lifecycle.status === "cancelled" ? "CANCELED" : "PAUSED",
          canceledAt: lifecycle.status === "cancelled" ? now : undefined,
          metadata: {
            ...jsonRecord(agreement.metadata),
            pauseReason:
              lifecycle.reason === "provider_outcome_unknown"
                ? "PROVIDER_PACK_OUTCOME_UNKNOWN"
                : "PROVIDER_PACK_PAYMENT_STOPPED",
            paymentOperationId: input.operationId || null,
            cycleAnchor: input.renewalPlan.cycleAnchor,
            pausedAt: now.toISOString(),
          },
        },
      })
    }
    return { kind: "STOPPED" as const }
  }, { maxWait: 10_000, timeout: 30_000 })
}

export async function settleFailedProviderNeutralPackRenewalOperation(input: {
  paymentOperationId: string
}) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: input.paymentOperationId },
    select: { status: true, requestMetadata: true },
  })
  const parsed = parseProviderPackRenewalRequestMetadata(
    operation?.requestMetadata
  )
  if (!operation || !parsed) {
    throw new Error("Failed provider pack operation has no settlement plan")
  }
  if (operation.status === "SUCCEEDED") {
    const settlement =
      await settleSucceededProviderNeutralPackRenewalOperation(input)
    return { kind: "SUCCEEDED" as const, settlement }
  }
  if (
    !["TERMINAL_FAILED", "CANCELED", "REQUIRES_ACTION"].includes(
      operation.status
    )
  ) {
    throw new Error("Provider pack operation is not locally finalizable")
  }
  const stopped = await stopProviderNeutralPackRefill({
    renewalPlan: parsed.plan,
    operationId: input.paymentOperationId,
    operationStatus: operation.status,
    message:
      operation.status === "REQUIRES_ACTION"
        ? "The pack refill requires customer authentication. Automatic refill was stopped for studio review."
        : "The pack refill did not complete. Update the saved payment method before enabling auto-renew again.",
  })
  if (stopped.kind === "OPERATION_SUCCEEDED") {
    const settlement =
      await settleSucceededProviderNeutralPackRenewalOperation(input)
    return { kind: "SUCCEEDED" as const, settlement }
  }
  return {
    kind:
      stopped.kind === "PLAN_TERMINAL"
        ? ("ALREADY_STOPPED" as const)
        : ("STOPPED" as const),
    operationStatus: operation.status,
  }
}

async function stopUnsafeProviderNeutralPackPlan(input: {
  studioId: string
  clientId: string
  planId: string
  agreementId: string | null
  message: string
}) {
  const now = new Date()
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
    )
    if (input.agreementId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${input.agreementId} FOR UPDATE`
      )
    }
    const plan = await tx.clientBookingPlan.findFirst({
      where: {
        id: input.planId,
        studioId: input.studioId,
        clientId: input.clientId,
        kind: "PACK",
      },
      select: { status: true, metadata: true },
    })
    if (plan && plan.status !== "cancelled" && plan.status !== "ending") {
      await tx.clientBookingPlan.update({
        where: { id: input.planId },
        data: {
          status: "payment_method_required",
          autoRenew: false,
          nextChargeAt: null,
          failedBillingAt: now,
          lastBillingAttemptAt: now,
          billingFailureMessage: input.message,
          metadata: {
            ...jsonRecord(plan.metadata),
            providerPackSafetyStop: {
              version: 1,
              reason: "PROVIDER_AUTHORITY_UNAVAILABLE",
              message: input.message,
              stoppedAt: now.toISOString(),
            },
          },
        },
      })
    }
    if (!input.agreementId) return
    const agreement = await tx.providerBillingAgreement.findFirst({
      where: {
        id: input.agreementId,
        studioId: input.studioId,
        clientBookingPlanId: input.planId,
      },
      select: { id: true, status: true, metadata: true },
    })
    if (agreement?.status !== "ACTIVE") return
    await tx.providerBillingAgreement.update({
      where: { id: agreement.id },
      data: {
        status: "PAUSED",
        metadata: {
          ...jsonRecord(agreement.metadata),
          pauseReason: "PROVIDER_PACK_AUTHORITY_UNAVAILABLE",
          pausedAt: now.toISOString(),
        },
      },
    })
  }, { maxWait: 10_000, timeout: 30_000 })
}

function settlementTimestamp(
  responseMetadata: Prisma.JsonValue | null,
  completedAt: Date
) {
  const value = jsonRecord(responseMetadata).providerCreatedAt
  if (typeof value !== "string") return completedAt
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value
    ? completedAt
    : parsed
}

export async function settleSucceededProviderNeutralPackRenewalOperation(input: {
  paymentOperationId: string
}) {
  return db.$transaction(async (tx) => {
    const seed = await tx.paymentOperation.findUnique({
      where: { id: input.paymentOperationId },
      select: {
        paymentId: true,
        providerAccountId: true,
        requestMetadata: true,
      },
    })
    const parsed = parseProviderPackRenewalRequestMetadata(seed?.requestMetadata)
    if (!seed?.paymentId || !parsed) {
      throw new Error("Succeeded provider pack operation has no settlement plan")
    }
    const renewalPlan = parsed.plan
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${seed.providerAccountId} AND "studioId" = ${renewalPlan.studioId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${seed.paymentId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.paymentOperationId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE "paymentId" = ${seed.paymentId} ORDER BY id FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${renewalPlan.planId} FOR UPDATE`
    )
    const operation = await tx.paymentOperation.findUnique({
      where: { id: input.paymentOperationId },
      include: {
        providerAccount: true,
        payment: {
          include: {
            refunds: {
              where: {
                status: {
                  in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"],
                },
              },
              select: { id: true },
            },
          },
        },
        providerBillingAgreement: true,
      },
    })
    const payment = operation?.payment
    const agreement = operation?.providerBillingAgreement
    const plan = await tx.clientBookingPlan.findUnique({
      where: { id: renewalPlan.planId },
      include: {
        studio: {
          select: { id: true, locationScopedCreditsEnabled: true },
        },
      },
    })
    if (!operation || !payment || !agreement || !plan) {
      throw new Error("Succeeded provider pack settlement identity is missing")
    }
    const requestPayload = providerPackRenewalRequestPayload(renewalPlan)
    const expectedFingerprint = createPaymentOperationReservation({
      providerAccountId: operation.providerAccountId,
      operationKey: providerPackRenewalOperationKey(renewalPlan),
      request: {
        payload: requestPayload,
        providerBillingAgreementId: agreement.id,
        providerCustomerRefId: agreement.providerCustomerId,
        providerPaymentMethodRefId: agreement.providerPaymentMethodId!,
        storedPaymentMandateId: agreement.storedPaymentMandateId!,
        usage: "RECURRING",
      },
    }).requestFingerprint
    const identityMatches =
      operation.type === "CHARGE_SAVED_METHOD" &&
      operation.status === "SUCCEEDED" &&
      Boolean(operation.completedAt) &&
      operation.operationKey === providerPackRenewalOperationKey(renewalPlan) &&
      operation.requestFingerprint === expectedFingerprint &&
      operation.paymentId === payment.id &&
      operation.providerBillingAgreementId === agreement.id &&
      operation.providerResourceId === payment.providerTransactionId &&
      operation.amountMinor === renewalPlan.amountMinor &&
      normalizeCurrencyCode(operation.currency || "") === renewalPlan.currency &&
      operation.providerAccountId === agreement.providerAccountId &&
      operation.providerAccount.studioId === renewalPlan.studioId &&
      operation.providerAccount.ownership === "STUDIO_OWNED" &&
      payment.studioId === renewalPlan.studioId &&
      payment.clientId === renewalPlan.clientId &&
      payment.locationId === renewalPlan.locationId &&
      payment.origin === "CREDIT_PURCHASE" &&
      payment.collectionMethod === "CARD_ON_FILE" &&
      payment.provider === operation.providerAccount.provider &&
      payment.providerAccountId === operation.providerAccountId &&
      payment.providerCustomerRefId === agreement.providerCustomerId &&
      payment.providerPaymentMethodRefId === agreement.providerPaymentMethodId &&
      payment.amount === renewalPlan.amountMinor &&
      payment.amountMinor === renewalPlan.amountMinor &&
      normalizeCurrencyCode(payment.currency) === renewalPlan.currency &&
      agreement.id === renewalPlan.providerBillingAgreementId &&
      agreement.studioId === renewalPlan.studioId &&
      agreement.clientBookingPlanId === renewalPlan.planId &&
      !agreement.vaultSubscriberId &&
      !agreement.vaultBundleSubscriptionId &&
      agreement.billingMode === "CURRENT_SCHEDULED" &&
      Boolean(agreement.providerPaymentMethodId) &&
      Boolean(agreement.storedPaymentMandateId) &&
      plan.kind === "PACK" &&
      plan.studioId === renewalPlan.studioId &&
      plan.clientId === renewalPlan.clientId &&
      plan.locationId === renewalPlan.locationId &&
      plan.stripeProcessor === "PROVIDER_NEUTRAL" &&
      plan.creditsPerRenewal === renewalPlan.credits &&
      Boolean(plan.pricePerCycle && plan.pricePerCycle > 0) &&
      toMinorCurrencyAmount(plan.pricePerCycle!, plan.currency) ===
        renewalPlan.amountMinor &&
      normalizeCurrencyCode(plan.currency) === renewalPlan.currency &&
      metadataNumber(plan.metadata, "expiresAfterDays") ===
        renewalPlan.expiresAfterDays

    if (!identityMatches) {
      await markProviderPackSettlementReview(tx, renewalPlan)
      await recordProviderPackLocalSettlementDisposition(tx, {
        operation,
        renewalPlan,
        paymentId: payment.id,
        state: "REVIEW_REQUIRED",
      })
      return { kind: "IDENTITY_MISMATCH" as const }
    }
    if (
      payment.status === "REFUNDED" ||
      payment.status === "PARTIALLY_REFUNDED" ||
      payment.refunds.length > 0
    ) {
      await markProviderPackSettlementReview(
        tx,
        renewalPlan,
        "Pack refill credits were not issued because its payment has a refund or unresolved refund request."
      )
      await recordProviderPackLocalSettlementDisposition(tx, {
        operation,
        renewalPlan,
        paymentId: payment.id,
        state: "REVIEW_REQUIRED",
      })
      return { kind: "REFUND_CONFLICT" as const }
    }
    if (payment.status !== "SUCCEEDED") {
      await markProviderPackSettlementReview(tx, renewalPlan)
      await recordProviderPackLocalSettlementDisposition(tx, {
        operation,
        renewalPlan,
        paymentId: payment.id,
        state: "REVIEW_REQUIRED",
      })
      return { kind: "IDENTITY_MISMATCH" as const }
    }

    const completedAt = settlementTimestamp(
      operation.responseMetadata,
      operation.completedAt!
    )
    const expectedExpiry = addDays(completedAt, renewalPlan.expiresAfterDays)
    const grants = await tx.clientCreditGrant.findMany({
      where: { paymentId: payment.id },
      orderBy: { id: "asc" },
    })
    const positiveLedgers = await tx.clientCreditLedger.findMany({
      where: { paymentId: payment.id, delta: { gt: 0 } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
    if (grants.length > 1 || positiveLedgers.length > 1) {
      await markProviderPackSettlementReview(tx, renewalPlan)
      await recordProviderPackLocalSettlementDisposition(tx, {
        operation,
        renewalPlan,
        paymentId: payment.id,
        state: "REVIEW_REQUIRED",
      })
      return { kind: "IDENTITY_MISMATCH" as const }
    }
    const existingGrant = grants[0]
    const existingLedger = positiveLedgers[0]
    if (existingGrant || existingLedger) {
      const exactExisting =
        Boolean(existingGrant && existingLedger) &&
        existingGrant!.kind === ClientCreditGrantKind.PACK &&
        existingGrant!.studioId === renewalPlan.studioId &&
        existingGrant!.clientId === renewalPlan.clientId &&
        existingGrant!.locationId === renewalPlan.locationId &&
        existingGrant!.clientBookingPlanId === renewalPlan.planId &&
        existingGrant!.totalCredits === renewalPlan.credits &&
        existingGrant!.startsAt.getTime() === completedAt.getTime() &&
        exactDate(existingGrant!.expiresAt, expectedExpiry) &&
        existingLedger!.delta === renewalPlan.credits &&
        existingLedger!.reason === "pack_auto_renew" &&
        existingLedger!.source === "provider_pack_auto_renew" &&
        existingLedger!.clientCreditGrantId === existingGrant!.id &&
        existingLedger!.clientBookingPlanId === renewalPlan.planId
      if (!exactExisting) {
        await markProviderPackSettlementReview(tx, renewalPlan)
        await recordProviderPackLocalSettlementDisposition(tx, {
          operation,
          renewalPlan,
          paymentId: payment.id,
          state: "REVIEW_REQUIRED",
        })
        return { kind: "IDENTITY_MISMATCH" as const }
      }
      await recordProviderPackLocalSettlementDisposition(tx, {
        operation,
        renewalPlan,
        paymentId: payment.id,
        state: "SETTLED",
      })
      return { kind: "ALREADY_SETTLED" as const }
    }

    const conflictingCycleGrant = await tx.clientCreditGrant.findFirst({
      where: {
        studioId: renewalPlan.studioId,
        clientId: renewalPlan.clientId,
        clientBookingPlanId: renewalPlan.planId,
        paymentId: { not: payment.id },
        metadata: {
          path: ["providerPackCycleAnchor"],
          equals: renewalPlan.cycleAnchor,
        },
      },
      select: { id: true },
    })
    if (conflictingCycleGrant) {
      await markProviderPackSettlementReview(tx, renewalPlan)
      await recordProviderPackLocalSettlementDisposition(tx, {
        operation,
        renewalPlan,
        paymentId: payment.id,
        state: "REVIEW_REQUIRED",
      })
      return { kind: "IDENTITY_MISMATCH" as const }
    }

    const grant = await grantClientCredits(tx, {
      studio: plan.studio,
      studioId: renewalPlan.studioId,
      clientId: renewalPlan.clientId,
      locationId: renewalPlan.locationId,
      amount: renewalPlan.credits,
      ledger: {
        reason: "pack_auto_renew",
        source: "provider_pack_auto_renew",
        paymentId: payment.id,
        clientBookingPlanId: renewalPlan.planId,
      },
      grant: {
        kind: ClientCreditGrantKind.PACK,
        title: plan.title,
        startsAt: completedAt,
        expiresAt: expectedExpiry,
        amountPaid: plan.pricePerCycle,
        currency: plan.currency,
        metadata: {
          providerPackCycleAnchor: renewalPlan.cycleAnchor,
          provider: operation.providerAccount.provider,
          providerAccountId: operation.providerAccountId,
          providerTransactionId: payment.providerTransactionId,
          paymentOperationId: operation.id,
          providerBillingAgreementId: agreement.id,
        },
      },
    })
    if (!grant.grantId) {
      throw new Error("Provider-neutral pack refill credit grant was not created")
    }

    const canContinue =
      plan.autoRenew &&
      (plan.status === "billing" || plan.status === "active") &&
      agreement.status === "ACTIVE"
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        ...(canContinue ? { status: "active", autoRenew: true } : {}),
        lastRenewedAt: completedAt,
        lastBillingAttemptAt: completedAt,
        ...(canContinue
          ? {
              failedBillingAt: null,
              billingFailureMessage: null,
            }
          : {}),
        metadata: {
          ...jsonRecord(plan.metadata),
          providerPackRefill: {
            version: 1,
            operationKey: operation.operationKey,
            paymentOperationId: operation.id,
            cycleAnchor: renewalPlan.cycleAnchor,
            providerBillingAgreementId: agreement.id,
            state: "SETTLED",
            settledAt: completedAt.toISOString(),
          },
        },
      },
    })
    await tx.providerBillingAgreement.update({
      where: { id: agreement.id },
      data: {
        currentPeriodStart: completedAt,
        currentPeriodEnd: expectedExpiry,
      },
    })
    await recordProviderPackLocalSettlementDisposition(tx, {
      operation,
      renewalPlan,
      paymentId: payment.id,
      state: "SETTLED",
    })
    return { kind: "SETTLED" as const }
  }, { maxWait: 10_000, timeout: 30_000 })
}

export async function triggerProviderNeutralPackAutoRenew(
  planId: string,
  options: {
    now?: Date
    onProviderCallStarted?: () => void
  } = {}
) {
  const claimed = await claimProviderNeutralPackRefill(
    planId,
    options.now
  )
  if (claimed.kind === "SKIPPED") {
    return { renewed: false, reason: claimed.reason }
  }
  if (claimed.kind === "UNSAFE") {
    await stopUnsafeProviderNeutralPackPlan({
      studioId: claimed.studioId,
      clientId: claimed.clientId,
      planId: claimed.planId,
      agreementId: claimed.agreementId,
      message: claimed.reason,
    })
    return { renewed: false, reason: "provider_authority_unavailable" as const }
  }
  if (claimed.kind === "REPLAY") {
    if (claimed.operationStatus === "SUCCEEDED") {
      const settlement =
        await settleSucceededProviderNeutralPackRenewalOperation({
          paymentOperationId: claimed.operationId,
        })
      return {
        renewed:
          settlement.kind === "SETTLED" ||
          settlement.kind === "ALREADY_SETTLED",
        reason:
          settlement.kind === "SETTLED" ||
          settlement.kind === "ALREADY_SETTLED"
            ? "succeeded" as const
            : "manual_review" as const,
      }
    }
    if (
      claimed.operationStatus === "OUTCOME_UNKNOWN" ||
      claimed.operationStatus === "IN_PROGRESS"
    ) {
      return {
        renewed: false,
        reason: "provider_outcome_unknown" as const,
      }
    }
    if (
      ["TERMINAL_FAILED", "CANCELED", "REQUIRES_ACTION"].includes(
        claimed.operationStatus
      )
    ) {
      const settlement =
        await settleFailedProviderNeutralPackRenewalOperation({
          paymentOperationId: claimed.operationId,
        })
      if (settlement.kind === "SUCCEEDED") {
        return {
          renewed:
            settlement.settlement.kind === "SETTLED" ||
            settlement.settlement.kind === "ALREADY_SETTLED",
          reason: "succeeded" as const,
        }
      }
      return {
        renewed: false,
        reason: providerPackResultLifecycle(claimed.operationStatus).reason,
      }
    }
    if (claimed.resumeReserved) {
      // The operation was durably reserved but no provider attempt started.
      // Re-entering the generic charge path reuses the exact operation key,
      // request fingerprint, account, and provider idempotency key.
    } else if (claimed.attemptCount >= 1) {
      return { renewed: false, reason: "retry_cap_reached" as const }
    } else {
      return {
        renewed: false,
        reason: "payment_not_completed" as const,
      }
    }
  }

  const requestPayload = providerPackRenewalRequestPayload(claimed.renewalPlan)
  let charged: Awaited<
    ReturnType<typeof chargeCurrentScheduledProviderAgreement>
  >
  try {
    // The scheduled recovery worker uses this boundary to enforce its assigned
    // share of the global recurring provider-call budget. Generic operation
    // replay may still resolve locally, so this is intentionally conservative.
    options.onProviderCallStarted?.()
    charged = await chargeCurrentScheduledProviderAgreement({
      agreementId: claimed.agreementId,
      operationKey: claimed.operationKey,
      amountMinor: claimed.renewalPlan.amountMinor,
      currency: claimed.renewalPlan.currency,
      description: `${claimed.title} auto-renew`,
      origin: "CREDIT_PURCHASE",
      locationId: claimed.renewalPlan.locationId,
      requestFingerprintPayload: requestPayload,
      metadata: {
        type: "class_pack_auto_renew",
        bookingPlanId: claimed.renewalPlan.planId,
        cycleAnchor: claimed.renewalPlan.cycleAnchor,
        creditsPurchased: String(claimed.renewalPlan.credits),
        packRenewalPlanHash: requestPayload.planHash,
      },
      localMetadata: {
        version: 1,
        purpose: "PROVIDER_PACK_RENEWAL",
        plan: claimed.renewalPlan,
        planHash: requestPayload.planHash,
      },
      beforeOperationClaim: (tx, operation) =>
        verifyProviderPackZeroCreditOperationClaim(
          tx,
          claimed.renewalPlan,
          operation
        ),
    })
  } catch (error) {
    const outcomeUnknown =
      error instanceof ProviderRecurringChargeError &&
      error.code === "RECURRING_CHARGE_OUTCOME_UNKNOWN"
    await stopProviderNeutralPackRefill({
      renewalPlan: claimed.renewalPlan,
      operationId:
        error instanceof ProviderRecurringChargeError
          ? error.paymentOperationId || null
          : null,
      operationStatus: outcomeUnknown ? "OUTCOME_UNKNOWN" : "TERMINAL_FAILED",
      message: outcomeUnknown
        ? PACK_OUTCOME_UNKNOWN_MESSAGE
        : error instanceof Error
          ? error.message.slice(0, 500)
          : "The provider pack refill could not be started safely.",
    })
    return {
      renewed: false,
      reason: outcomeUnknown
        ? "provider_outcome_unknown" as const
        : "provider_authority_unavailable" as const,
    }
  }

  if (
    charged.status === "CANCELED" &&
    charged.errorCode === PACK_CREDITS_REPLENISHED_BEFORE_PROVIDER_WRITE
  ) {
    return { renewed: false, reason: "credits_remaining" as const }
  }
  if (
    charged.status === "CANCELED" &&
    charged.errorCode === PACK_IDENTITY_CHANGED_BEFORE_PROVIDER_WRITE
  ) {
    return { renewed: false, reason: "manual_review" as const }
  }
  if (charged.status === "IN_PROGRESS") {
    // Another caller owns the live operation lease and may already be between
    // the durable claim and the provider response. Never pause the agreement
    // or stop the plan underneath that legitimate provider write.
    return { renewed: false, reason: "provider_outcome_unknown" as const }
  }
  if (charged.status === "SUCCEEDED") {
    try {
      const settlement =
        await settleSucceededProviderNeutralPackRenewalOperation({
          paymentOperationId: charged.operationId,
        })
      return {
        renewed:
          settlement.kind === "SETTLED" ||
          settlement.kind === "ALREADY_SETTLED",
        reason:
          settlement.kind === "SETTLED" ||
          settlement.kind === "ALREADY_SETTLED"
            ? "succeeded" as const
            : "manual_review" as const,
      }
    } catch {
      // The charge is already durable and must never enter payment-failure
      // handling. Keep the plan's exact RESERVED refill identity intact so the
      // scheduled local-only worker can settle credits without another call.
      try {
        await markProviderSettlementRetryRequired({
          operation: {
            id: charged.operationId,
            status: "SUCCEEDED",
          },
        })
      } catch {
        // The billing/RESERVED plan state independently remains discoverable.
      }
      return { renewed: false, reason: "settlement_pending" as const }
    }
  }
  const lifecycle = providerPackResultLifecycle(charged.status)
  await stopProviderNeutralPackRefill({
    renewalPlan: claimed.renewalPlan,
    operationId: charged.operationId,
    operationStatus: charged.status,
    message:
      lifecycle.reason === "provider_outcome_unknown"
        ? PACK_OUTCOME_UNKNOWN_MESSAGE
        : "The pack refill did not complete. Update the saved payment method before enabling auto-renew again.",
  })
  return { renewed: false, reason: lifecycle.reason }
}

/**
 * Recovers a process crash after a zero-credit pack was durably moved to
 * `billing` but before its PaymentOperation (or provider call) completed. The
 * normal booking request is already over at that point, so the recurring cron
 * must discover the expired exact claim and re-enter the idempotent trigger.
 */
export async function processStaleProviderNeutralPackRefillRecovery(
  limit = 50,
  options: { now?: Date; maxProviderCallsPerRun?: number } = {}
) {
  const now = options.now || new Date()
  const take = Math.max(1, Math.min(200, limit))

  // A provider success is already money movement, so its local credit
  // settlement must not depend on whether this studio may make more provider
  // calls. This bounded scan intentionally has no plan-state, studio-allowlist,
  // or provider-call-budget predicate and never enters the charge path.
  const localSettlementCandidates = await db.paymentOperation.findMany({
    where: {
      type: "CHARGE_SAVED_METHOD",
      status: "SUCCEEDED",
      requestMetadata: {
        path: ["context", "purpose"],
        equals: "PROVIDER_PACK_RENEWAL",
      },
      OR: [
        { responseMetadata: { equals: Prisma.AnyNull } },
        {
          responseMetadata: {
            path: ["providerPackLocalSettlement", "state"],
            equals: Prisma.AnyNull,
          },
        },
      ],
    },
    select: { id: true, status: true },
    orderBy: [{ completedAt: "asc" }, { id: "asc" }],
    take,
  })

  let localSettlementsProcessed = 0
  let localSettlementsReviewRequired = 0
  let localSettlementsFailed = 0
  for (const operation of localSettlementCandidates) {
    try {
      const settlement =
        await settleSucceededProviderNeutralPackRenewalOperation({
          paymentOperationId: operation.id,
        })
      if (
        settlement.kind === "SETTLED" ||
        settlement.kind === "ALREADY_SETTLED"
      ) {
        localSettlementsProcessed += 1
      } else {
        localSettlementsReviewRequired += 1
      }
    } catch {
      localSettlementsFailed += 1
      try {
        await markProviderSettlementRetryRequired({ operation, now })
      } catch {
        // A SUCCEEDED operation without the local settlement disposition stays
        // discoverable on the next bounded scan even if this marker also fails.
      }
    }
  }

  const configuredSafety = internalRebillingSafetyConfig()
  const maxProviderCallsPerRun = boundedRecurringBillingProviderCallBudget(
    configuredSafety.maxProviderCallsPerRun,
    options.maxProviderCallsPerRun
  )
  const staleBefore = new Date(
    now.getTime() - PROVIDER_PACK_PRE_OPERATION_LEASE_MS
  )
  const allowedStudioKeys = [...configuredSafety.allowedStudios]
  const studioScope = configuredSafety.allowAllStudios
    ? {}
    : {
        OR: [
          { id: { in: allowedStudioKeys } },
          { subdomain: { in: allowedStudioKeys } },
        ],
      }
  const candidates = await db.clientBookingPlan.findMany({
    where: {
      kind: "PACK",
      status: "billing",
      autoRenew: true,
      stripeProcessor: "PROVIDER_NEUTRAL",
      lastBillingAttemptAt: { lte: staleBefore },
      metadata: {
        path: ["providerPackRefill", "state"],
        equals: "RESERVED",
      },
      studio: studioScope,
    },
    select: { id: true },
    orderBy: [{ lastBillingAttemptAt: "asc" }, { id: "asc" }],
    take,
  })

  let processed = 0
  let renewed = 0
  let skipped = 0
  let failed = 0
  let providerCallsStarted = 0
  for (const [index, candidate] of candidates.entries()) {
    if (providerCallsStarted >= maxProviderCallsPerRun) {
      skipped += candidates.length - index
      break
    }
    let candidateProviderCallStarted = false
    try {
      const result = await triggerProviderNeutralPackAutoRenew(candidate.id, {
        now,
        onProviderCallStarted: () => {
          if (candidateProviderCallStarted) return
          candidateProviderCallStarted = true
          providerCallsStarted += 1
        },
      })
      processed += 1
      if (result.renewed) renewed += 1
      else skipped += 1
    } catch {
      failed += 1
    }
  }
  if (providerCallsStarted > maxProviderCallsPerRun) {
    throw new Error("Pack refill recovery exceeded its provider-call budget")
  }
  return {
    candidates: candidates.length,
    localSettlementCandidates: localSettlementCandidates.length,
    localSettlementsProcessed,
    localSettlementsReviewRequired,
    localSettlementsFailed,
    processed,
    renewed,
    skipped,
    failed,
    providerCallsStarted,
  }
}
