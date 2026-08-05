import {
  Prisma,
  type PaymentOperationStatus,
  type ProviderBillingAgreementStatus,
} from "@prisma/client"
import { db } from "@/lib/db"
import {
  internalRebillingSafetyConfig,
  resolveInternalRebillingAccess,
} from "@/lib/client-booking-plans"
import { toMinorCurrencyAmount, toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
  MEMBERSHIP_RETRY_WINDOW_HOURS,
} from "@/lib/membership-dunning"
import {
  chargeCurrentScheduledProviderAgreement,
  ProviderRecurringChargeError,
} from "./provider-recurring-charge-service"
import { planProviderNeutralMembershipFailure } from "./provider-recurring-billing-safety"
import { normalizePaymentCurrency } from "./provider-types"
import { boundedRecurringBillingProviderCallBudget } from "./recurring-billing-provider-call-budget"
import { providerPaymentInfrastructureEnabled } from "./provider-infrastructure-rollout"
import {
  clearProviderSettlementRetryRequired,
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
} from "./provider-settlement-retry"
import { providerAccountSettlementTransition } from "./provider-switch-safety"
import {
  hashProviderVaultRenewalPlan,
  parseProviderVaultRenewalPlan,
  vaultRenewalPeriodEnd,
  type ProviderVaultRenewalPlan,
} from "./provider-vault-renewal-plan"

export {
  hashProviderVaultRenewalPlan,
  parseProviderVaultRenewalPlan,
  vaultRenewalPeriodEnd,
} from "./provider-vault-renewal-plan"
export type { ProviderVaultRenewalPlan } from "./provider-vault-renewal-plan"

export class ProviderVaultRenewalError extends Error {
  constructor(
    readonly code:
      | "VAULT_RENEWAL_PLAN_INVALID"
      | "VAULT_RENEWAL_IDENTITY_CHANGED"
      | "VAULT_RENEWAL_REFUND_CONFLICT"
      | "VAULT_RENEWAL_NOT_DUE",
    message: string
  ) {
    super(message)
    this.name = "ProviderVaultRenewalError"
  }
}

export function buildProviderVaultRetryPlan(input: {
  previous: ProviderVaultRenewalPlan
  scheduledFor: Date
  originalFailureAt: Date
}) {
  if (
    input.previous.attemptNumber >= MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS ||
    Number.isNaN(input.scheduledFor.getTime()) ||
    Number.isNaN(input.originalFailureAt.getTime())
  ) {
    throw new ProviderVaultRenewalError(
      "VAULT_RENEWAL_PLAN_INVALID",
      "Vault renewal retry lineage is exhausted or invalid"
    )
  }
  return parseProviderVaultRenewalPlan({
    ...input.previous,
    attemptNumber: input.previous.attemptNumber + 1,
    scheduledFor: input.scheduledFor.toISOString(),
    originalFailureAt: input.originalFailureAt.toISOString(),
  })
}

function operationKey(plan: ProviderVaultRenewalPlan) {
  return [
    "vault-renewal",
    plan.vaultSubscriberId,
    plan.periodStart,
    `attempt-${plan.attemptNumber}`,
  ].join(":")
}

function configuredPrice(
  plan: {
    monthlyPrice: number
    quarterlyPrice: number | null
    yearlyPrice: number | null
  },
  interval: "monthly" | "quarterly" | "yearly"
) {
  return interval === "monthly"
    ? plan.monthlyPrice
    : interval === "quarterly"
      ? plan.quarterlyPrice
      : plan.yearlyPrice
}

function jsonRecord(value: Prisma.JsonValue | null | undefined) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Prisma.JsonValue>)
    : {}
}

const DELAYED_VAULT_SUCCESS_PAUSE_REASONS = new Set([
  "RECURRING_CHARGE_OUTCOME_UNKNOWN",
  "PROVIDER_WRITE_PERSISTENCE_OUTCOME_UNKNOWN",
  "PROVIDER_RESULT_OUTCOME_UNKNOWN",
  "PROVIDER_RESULT_REQUIRES_ACTION",
  "PROVIDER_RESULT_CANCELED",
  "VAULT_SUCCESS_LOCAL_SETTLEMENT_REQUIRED",
])

const PROVIDER_VAULT_STALE_WRITE_LEASE_MS = 5 * 60_000
const PROVIDER_VAULT_LOCAL_SUCCESS_MARKER = "COMPLETED"

export type ProviderVaultLocalRecoveryAction =
  | "SETTLE_SUCCESS"
  | "SETTLE_DEFINITIVE_FAILURE"
  | "PAUSE_UNRESOLVED"
  | "SKIP"

/**
 * Pure fail-closed classification for the zero-provider-call Vault recovery
 * lane. RETRYABLE_FAILED and RESERVED remain eligible for their original
 * idempotent write path; they are deliberately not treated as provider
 * outcomes. An IN_PROGRESS row is ambiguous only after its write lease is
 * demonstrably stale.
 */
export function providerVaultLocalRecoveryAction(input: {
  status: string
  nextRetryAt?: Date | null
  attemptCount?: number
  leaseExpiresAt?: Date | null
  lastAttemptAt?: Date | null
  now: Date
}): ProviderVaultLocalRecoveryAction {
  if (input.status === "SUCCEEDED") return "SETTLE_SUCCESS"
  if (input.status === "TERMINAL_FAILED") {
    return input.nextRetryAt ? "SKIP" : "SETTLE_DEFINITIVE_FAILURE"
  }
  if (
    input.status === "CANCELED" ||
    input.status === "REQUIRES_ACTION" ||
    input.status === "OUTCOME_UNKNOWN"
  ) {
    return "PAUSE_UNRESOLVED"
  }
  if (input.status !== "IN_PROGRESS" || (input.attemptCount || 0) < 1) {
    return "SKIP"
  }
  const staleBefore =
    input.now.getTime() - PROVIDER_VAULT_STALE_WRITE_LEASE_MS
  const expiredLease = Boolean(
    input.leaseExpiresAt &&
      input.leaseExpiresAt.getTime() <= input.now.getTime()
  )
  const missingLeaseIsStale = Boolean(
    !input.leaseExpiresAt &&
      input.lastAttemptAt &&
      input.lastAttemptAt.getTime() <= staleBefore
  )
  return expiredLease || missingLeaseIsStale
    ? "PAUSE_UNRESOLVED"
    : "SKIP"
}

export function resolveSucceededVaultRenewalLifecycle(input: {
  paymentOperationId: string
  agreementStatus: ProviderBillingAgreementStatus
  agreementCancelAtPeriodEnd: boolean
  agreementMetadata: unknown
  subscriberStatus: string
}): {
  agreementStatus: ProviderBillingAgreementStatus
  subscriberStatus: "active" | "cancelled" | "payment_method_required"
  cancelAfterPaidPeriod: boolean
} | null {
  const cancelAfterPaidPeriod =
    input.agreementCancelAtPeriodEnd || input.agreementStatus === "CANCELED"

  if (
    (input.agreementStatus === "ACTIVE" ||
      input.agreementStatus === "CANCELED") &&
    (input.subscriberStatus === "active" ||
      input.subscriberStatus === "past_due")
  ) {
    return {
      agreementStatus: input.agreementStatus,
      subscriberStatus: cancelAfterPaidPeriod ? "cancelled" : "active",
      cancelAfterPaidPeriod,
    }
  }

  // A local CURRENT_SCHEDULED cancellation has no provider subscription to
  // cancel. It deliberately pauses billing and marks the subscriber cancelled.
  // If that transition wins after the exact charge was persisted SUCCEEDED,
  // the caller's payment/operation identity checks still permit the paid
  // period to advance, but billing and access remain cancelled afterwards.
  if (
    input.agreementStatus === "PAUSED" &&
    input.agreementCancelAtPeriodEnd &&
    input.subscriberStatus === "cancelled"
  ) {
    return {
      agreementStatus: "PAUSED",
      subscriberStatus: "cancelled",
      cancelAfterPaidPeriod: true,
    }
  }

  const metadata =
    input.agreementMetadata &&
    typeof input.agreementMetadata === "object" &&
    !Array.isArray(input.agreementMetadata)
      ? (input.agreementMetadata as Record<string, unknown>)
      : null
  const accountTransition = providerAccountSettlementTransition({
    agreementStatus: input.agreementStatus,
    agreementMetadata: input.agreementMetadata,
  })
  if (accountTransition) {
    if (
      !cancelAfterPaidPeriod &&
      input.subscriberStatus === "payment_method_required"
    ) {
      return {
        agreementStatus: input.agreementStatus,
        subscriberStatus: "payment_method_required",
        cancelAfterPaidPeriod: false,
      }
    }
    if (cancelAfterPaidPeriod && input.subscriberStatus === "cancelled") {
      return {
        agreementStatus: input.agreementStatus,
        subscriberStatus: "cancelled",
        cancelAfterPaidPeriod: true,
      }
    }
    return null
  }
  const exactAmbiguousPause =
    input.agreementStatus === "PAUSED" &&
    metadata?.source === "provider_vault_rebilling" &&
    metadata.paymentOperationId === input.paymentOperationId &&
    typeof metadata.pauseReason === "string" &&
    DELAYED_VAULT_SUCCESS_PAUSE_REASONS.has(metadata.pauseReason)
  if (!exactAmbiguousPause) return null

  if (
    !cancelAfterPaidPeriod &&
    input.subscriberStatus === "paused"
  ) {
    return {
      agreementStatus: "ACTIVE",
      subscriberStatus: "active",
      cancelAfterPaidPeriod: false,
    }
  }
  if (
    cancelAfterPaidPeriod &&
    (input.subscriberStatus === "paused" ||
      input.subscriberStatus === "cancelled")
  ) {
    return {
      agreementStatus: "PAUSED",
      subscriberStatus: "cancelled",
      cancelAfterPaidPeriod: true,
    }
  }
  return null
}

async function pauseVaultAgreement(input: {
  agreementId: string
  subscriberId: string
  reason: string
  now: Date
  operationId?: string | null
  expectedOperationStatuses?: PaymentOperationStatus[]
  staleOperationBefore?: Date
}) {
  return db.$transaction(async (tx) => {
    if (input.operationId && input.expectedOperationStatuses?.length) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
      )
      const operation = await tx.paymentOperation.findFirst({
        where: {
          id: input.operationId,
          type: "CHARGE_SAVED_METHOD",
          providerBillingAgreementId: input.agreementId,
          status: { in: input.expectedOperationStatuses },
        },
        select: {
          status: true,
          attemptCount: true,
          leaseExpiresAt: true,
          lastAttemptAt: true,
        },
      })
      if (!operation) return false
      if (
        operation.status === "IN_PROGRESS" &&
        (!input.staleOperationBefore ||
          (operation.leaseExpiresAt
            ? operation.leaseExpiresAt > input.now
            : !operation.lastAttemptAt ||
              operation.lastAttemptAt > input.staleOperationBefore) ||
          operation.attemptCount < 1)
      ) {
        return false
      }
    }
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${input.subscriberId} FOR UPDATE`
    )
    const agreement = await tx.providerBillingAgreement.findFirst({
      where: {
        id: input.agreementId,
        vaultSubscriberId: input.subscriberId,
        billingMode: "CURRENT_SCHEDULED",
        status: { in: ["ACTIVE", "PAUSED"] },
      },
      select: { id: true, status: true, metadata: true },
    })
    if (!agreement) return false
    const existingMetadata = jsonRecord(agreement.metadata)
    const alreadyPausedForExactOperation =
      agreement.status === "PAUSED" &&
      existingMetadata.source === "provider_vault_rebilling" &&
      existingMetadata.pauseReason === input.reason &&
      existingMetadata.paymentOperationId === (input.operationId || null)
    await tx.providerBillingAgreement.updateMany({
      where: {
        id: agreement.id,
        vaultSubscriberId: input.subscriberId,
        status: { in: ["ACTIVE", "PAUSED"] },
      },
      data: alreadyPausedForExactOperation
        ? { status: "PAUSED" }
        : {
            status: "PAUSED",
            metadata: {
              ...existingMetadata,
              version: 1,
              source: "provider_vault_rebilling",
              pauseReason: input.reason,
              pausedAt: input.now.toISOString(),
              paymentOperationId: input.operationId || null,
            },
          },
    })
    await tx.vaultSubscriber.updateMany({
      where: {
        id: input.subscriberId,
        status: { in: ["active", "past_due", "paused"] },
      },
      data: { status: "paused" },
    })
    if (input.operationId) {
      await tx.paymentOperation.updateMany({
        where: { id: input.operationId },
        data: { nextRetryAt: null },
      })
    }
    return true
  })
}

export async function settleSucceededProviderVaultRenewal(operationId: string) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: operationId },
    include: {
      payment: { include: { refunds: { select: { status: true } } } },
      providerBillingAgreement: true,
      providerAccount: { select: { id: true, studioId: true, provider: true } },
    },
  })
  const payment = operation?.payment
  if (!operation || !payment || !operation.providerBillingAgreement) {
    throw new ProviderVaultRenewalError(
      "VAULT_RENEWAL_IDENTITY_CHANGED",
      "Vault renewal operation was not found"
    )
  }
  const plan = parseProviderVaultRenewalPlan(payment.bookingSettlementPlan)
  const planHash = hashProviderVaultRenewalPlan(plan)
  if (
    operation.type !== "CHARGE_SAVED_METHOD" ||
    operation.status !== "SUCCEEDED" ||
    payment.status !== "SUCCEEDED" ||
    !payment.providerTransactionId ||
    operation.providerResourceId !== payment.providerTransactionId ||
    operation.providerBillingAgreementId !== plan.providerBillingAgreementId ||
    operation.providerAccountId !== plan.providerAccountId ||
    operation.studioId !== plan.studioId ||
    operation.amountMinor !== plan.amountMinor ||
    normalizePaymentCurrency(operation.currency) !== plan.currency ||
    payment.studioId !== plan.studioId ||
    payment.clientId !== plan.clientId ||
    payment.providerAccountId !== plan.providerAccountId ||
    payment.locationId !== null ||
    payment.amountMinor !== plan.amountMinor ||
    payment.amount !== plan.amountMinor ||
    normalizePaymentCurrency(payment.currency) !== plan.currency ||
    payment.bookingSettlementPlanHash !== planHash ||
    operation.providerAccount.studioId !== plan.studioId ||
    operation.providerAccount.provider !== payment.provider ||
    payment.refunds.some(
      (refund) => refund.status !== "FAILED" && refund.status !== "CANCELED"
    )
  ) {
    throw new ProviderVaultRenewalError(
      payment.refunds.length > 0
        ? "VAULT_RENEWAL_REFUND_CONFLICT"
        : "VAULT_RENEWAL_IDENTITY_CHANGED",
      "Vault renewal payment, operation, or settlement identity changed"
    )
  }

  return db.$transaction(async (tx) => {
    // Account transitions take this same lock first. This prevents settlement
    // from observing a paused agreement with a not-yet-paused subscriber (or
    // the inverse) while an already-successful payment is being finalized.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${plan.providerAccountId} AND "studioId" = ${plan.studioId} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
    )
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${plan.vaultSubscriberId} FOR UPDATE`
    )
    const [currentPayment, subscriber, agreement] = await Promise.all([
      tx.payment.findFirst({
        where: {
          id: payment.id,
          studioId: plan.studioId,
          clientId: plan.clientId,
          status: "SUCCEEDED",
          providerAccountId: plan.providerAccountId,
          providerTransactionId: payment.providerTransactionId,
          bookingSettlementPlanHash: planHash,
        },
        include: {
          refunds: {
            where: { status: { notIn: ["FAILED", "CANCELED"] } },
            take: 1,
            select: { id: true },
          },
        },
      }),
      tx.vaultSubscriber.findFirst({
        where: {
          id: plan.vaultSubscriberId,
          clientId: plan.clientId,
          teacherId: null,
          userId: null,
          planId: plan.vaultPlanId,
          interval: plan.interval,
          stripeConnectedAccountId: plan.providerAccountId,
          stripeProcessor: "PROVIDER_NEUTRAL",
        },
      }),
      tx.providerBillingAgreement.findFirst({
        where: {
          id: plan.providerBillingAgreementId,
          studioId: plan.studioId,
          vaultSubscriberId: plan.vaultSubscriberId,
          clientBookingPlanId: null,
          vaultBundleSubscriptionId: null,
          providerAccountId: plan.providerAccountId,
          billingMode: "CURRENT_SCHEDULED",
        },
      }),
    ])
    if (!currentPayment || currentPayment.refunds.length > 0) {
      throw new ProviderVaultRenewalError(
        "VAULT_RENEWAL_REFUND_CONFLICT",
        "Vault renewal is being refunded or is no longer successful"
      )
    }
    if (!subscriber || !agreement) {
      throw new ProviderVaultRenewalError(
        "VAULT_RENEWAL_IDENTITY_CHANGED",
        "Vault subscriber or recurring agreement identity changed"
      )
    }
    const lifecycle = resolveSucceededVaultRenewalLifecycle({
      paymentOperationId: operation.id,
      agreementStatus: agreement.status,
      agreementCancelAtPeriodEnd: agreement.cancelAtPeriodEnd,
      agreementMetadata: agreement.metadata,
      subscriberStatus: subscriber.status,
    })
    if (!lifecycle) {
      throw new ProviderVaultRenewalError(
        "VAULT_RENEWAL_IDENTITY_CHANGED",
        "Vault renewal lifecycle changed before settlement"
      )
    }
    const periodStart = new Date(plan.periodStart)
    const periodEnd = new Date(plan.periodEnd)
    const alreadySettled =
      subscriber.currentPeriodStart.getTime() === periodStart.getTime() &&
      subscriber.currentPeriodEnd.getTime() === periodEnd.getTime()
    if (alreadySettled) {
      return {
        kind: "ALREADY_SETTLED" as const,
        subscriberId: subscriber.id,
        paymentId: payment.id,
        periodStart,
        periodEnd,
      }
    }
    const alreadyAdvancedPastThisPaidPeriod =
      subscriber.currentPeriodStart.getTime() >= periodEnd.getTime() &&
      subscriber.currentPeriodEnd.getTime() > periodEnd.getTime() &&
      agreement.currentPeriodStart !== null &&
      agreement.currentPeriodStart.getTime() >= periodEnd.getTime() &&
      agreement.currentPeriodEnd !== null &&
      agreement.currentPeriodEnd.getTime() > periodEnd.getTime()
    if (alreadyAdvancedPastThisPaidPeriod) {
      return {
        kind: "ALREADY_SUPERSEDED" as const,
        subscriberId: subscriber.id,
        paymentId: payment.id,
        periodStart,
        periodEnd,
      }
    }
    if (
      subscriber.currentPeriodEnd.getTime() !== periodStart.getTime() ||
      agreement.currentPeriodEnd?.getTime() !== periodStart.getTime()
    ) {
      throw new ProviderVaultRenewalError(
        "VAULT_RENEWAL_IDENTITY_CHANGED",
        "Vault subscription period changed before renewal settlement"
      )
    }
    const updatedAgreement = await tx.providerBillingAgreement.updateMany({
      where: {
        id: agreement.id,
        currentPeriodEnd: periodStart,
        providerAccountId: plan.providerAccountId,
        status: agreement.status,
        cancelAtPeriodEnd: agreement.cancelAtPeriodEnd,
      },
      data: {
        status: lifecycle.agreementStatus,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        canceledAt: lifecycle.cancelAfterPaidPeriod
          ? agreement.canceledAt || new Date()
          : null,
      },
    })
    const updatedSubscriber = await tx.vaultSubscriber.updateMany({
      where: {
        id: subscriber.id,
        currentPeriodEnd: periodStart,
        status: subscriber.status,
      },
      data: {
        status: lifecycle.subscriberStatus,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelledAt: lifecycle.cancelAfterPaidPeriod
          ? subscriber.cancelledAt || new Date()
          : null,
        paidAmount: toMajorCurrencyAmount(plan.amountMinor, plan.currency),
      },
    })
    if (updatedAgreement.count !== 1 || updatedSubscriber.count !== 1) {
      throw new ProviderVaultRenewalError(
        "VAULT_RENEWAL_IDENTITY_CHANGED",
        "Vault renewal could not be applied exactly once"
      )
    }
    return {
      kind: "SETTLED" as const,
      subscriberId: subscriber.id,
      paymentId: payment.id,
      periodStart,
      periodEnd,
    }
  })
}

async function loadExactProviderVaultRenewalOutcome(operationId: string) {
  const operation = await db.paymentOperation.findUnique({
    where: { id: operationId },
    include: {
      payment: true,
      providerAccount: { select: { id: true, studioId: true, provider: true } },
      providerBillingAgreement: {
        include: {
          vaultSubscriber: {
            select: {
              id: true,
              clientId: true,
              teacherId: true,
              userId: true,
              planId: true,
              interval: true,
              stripeProcessor: true,
              stripeConnectedAccountId: true,
            },
          },
        },
      },
    },
  })
  const payment = operation?.payment
  const agreement = operation?.providerBillingAgreement
  const subscriber = agreement?.vaultSubscriber
  if (!operation || !payment || !agreement || !subscriber) {
    throw new ProviderVaultRenewalError(
      "VAULT_RENEWAL_IDENTITY_CHANGED",
      "Vault renewal outcome was not found"
    )
  }
  const plan = parseProviderVaultRenewalPlan(payment.bookingSettlementPlan)
  const planHash = hashProviderVaultRenewalPlan(plan)
  const parentCount =
    Number(Boolean(agreement.clientBookingPlanId)) +
    Number(Boolean(agreement.vaultSubscriberId)) +
    Number(Boolean(agreement.vaultBundleSubscriptionId))
  if (
    operation.type !== "CHARGE_SAVED_METHOD" ||
    operation.providerBillingAgreementId !== plan.providerBillingAgreementId ||
    operation.providerAccountId !== plan.providerAccountId ||
    operation.studioId !== plan.studioId ||
    operation.amountMinor !== plan.amountMinor ||
    normalizePaymentCurrency(operation.currency) !== plan.currency ||
    payment.studioId !== plan.studioId ||
    payment.clientId !== plan.clientId ||
    payment.providerAccountId !== plan.providerAccountId ||
    payment.locationId !== null ||
    payment.amountMinor !== plan.amountMinor ||
    payment.amount !== plan.amountMinor ||
    normalizePaymentCurrency(payment.currency) !== plan.currency ||
    payment.bookingSettlementPlanHash !== planHash ||
    operation.providerAccount.studioId !== plan.studioId ||
    operation.providerAccount.provider !== payment.provider ||
    agreement.id !== plan.providerBillingAgreementId ||
    agreement.studioId !== plan.studioId ||
    agreement.providerAccountId !== plan.providerAccountId ||
    agreement.billingMode !== "CURRENT_SCHEDULED" ||
    parentCount !== 1 ||
    agreement.clientBookingPlanId !== null ||
    agreement.vaultSubscriberId !== plan.vaultSubscriberId ||
    agreement.vaultBundleSubscriptionId !== null ||
    subscriber.id !== plan.vaultSubscriberId ||
    subscriber.clientId !== plan.clientId ||
    subscriber.teacherId !== null ||
    subscriber.userId !== null ||
    subscriber.planId !== plan.vaultPlanId ||
    subscriber.interval !== plan.interval ||
    subscriber.stripeProcessor !== "PROVIDER_NEUTRAL" ||
    subscriber.stripeConnectedAccountId !== plan.providerAccountId
  ) {
    throw new ProviderVaultRenewalError(
      "VAULT_RENEWAL_IDENTITY_CHANGED",
      "Vault renewal outcome identity changed"
    )
  }
  return { operation, payment, agreement, subscriber, plan, planHash }
}

function providerVaultFailureCode(input: {
  lastErrorCode: string | null
  responseMetadata: Prisma.JsonValue | null
}) {
  const metadata = jsonRecord(input.responseMetadata)
  return typeof metadata.providerFailureCode === "string"
    ? metadata.providerFailureCode
    : typeof metadata.failureCode === "string"
      ? metadata.failureCode
      : input.lastErrorCode
}

async function recordDefinitiveFailure(input: {
  operationId: string
  plan: ProviderVaultRenewalPlan
  failureCode?: string | null
  now: Date
}) {
  const operation = await db.paymentOperation.findFirst({
    where: {
      id: input.operationId,
      providerBillingAgreementId: input.plan.providerBillingAgreementId,
      providerAccountId: input.plan.providerAccountId,
      studioId: input.plan.studioId,
      status: "TERMINAL_FAILED",
    },
    select: { id: true, completedAt: true, lastErrorCode: true },
  })
  if (!operation) {
    throw new ProviderVaultRenewalError(
      "VAULT_RENEWAL_IDENTITY_CHANGED",
      "Definitive Vault renewal failure was not found"
    )
  }
  const firstFailureAt = input.plan.originalFailureAt
    ? new Date(input.plan.originalFailureAt)
    : operation.completedAt || input.now
  const providerUnavailableBeforeWrite =
    (input.failureCode || operation.lastErrorCode) ===
    "PROVIDER_UNAVAILABLE_BEFORE_WRITE"
  const failure = providerUnavailableBeforeWrite
    ? null
    : planProviderNeutralMembershipFailure({
        attemptNumber: input.plan.attemptNumber,
        originalFailureAt: firstFailureAt,
        failureCode: input.failureCode || operation.lastErrorCode,
      })
  if (failure?.action.decision === "RETRY_SCHEDULED") {
    const scheduled = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${input.plan.vaultSubscriberId} FOR UPDATE`
      )
      const agreement = await tx.providerBillingAgreement.findFirst({
        where: {
          id: input.plan.providerBillingAgreementId,
          studioId: input.plan.studioId,
          vaultSubscriberId: input.plan.vaultSubscriberId,
          clientBookingPlanId: null,
          vaultBundleSubscriptionId: null,
          providerAccountId: input.plan.providerAccountId,
          status: "ACTIVE",
          billingMode: "CURRENT_SCHEDULED",
          cancelAtPeriodEnd: false,
        },
        select: { id: true },
      })
      if (!agreement) return false
      await tx.paymentOperation.updateMany({
        where: { id: operation.id, status: "TERMINAL_FAILED" },
        data: { nextRetryAt: failure.action.nextRetryAt },
      })
      await tx.vaultSubscriber.updateMany({
        where: {
          id: input.plan.vaultSubscriberId,
          currentPeriodEnd: new Date(input.plan.periodStart),
          status: { in: ["active", "past_due"] },
        },
        data: { status: "past_due" },
      })
      return true
    })
    if (!scheduled) {
      return {
        decision: "MANUAL_REVIEW_REQUIRED" as const,
        nextRetryAt: null,
        nextAttemptNumber: null,
        originalFailureAt: firstFailureAt,
      }
    }
    return {
      decision: failure.action.decision,
      nextRetryAt: failure.action.nextRetryAt,
      nextAttemptNumber: failure.nextAttemptNumber,
      originalFailureAt: firstFailureAt,
    }
  }
  await pauseVaultAgreement({
    agreementId: input.plan.providerBillingAgreementId,
    subscriberId: input.plan.vaultSubscriberId,
    reason: providerUnavailableBeforeWrite
      ? "PROVIDER_UNAVAILABLE_BEFORE_WRITE"
      : failure?.action.decision || "VAULT_RENEWAL_FAILED",
    now: input.now,
    operationId: operation.id,
  })
  return {
    decision: failure?.action.decision || "MANUAL_REVIEW_REQUIRED",
    nextRetryAt: null,
    nextAttemptNumber: null,
    originalFailureAt: firstFailureAt,
  }
}

/**
 * Applies the local dunning/pause side effect for an exact unsuccessful Vault
 * renewal. This function never calls a payment provider and is safe for
 * webhook, reconciliation, and scheduled local recovery to replay.
 */
export async function settleFailedProviderVaultRenewalOperation(input: {
  paymentOperationId: string
  now?: Date
}) {
  const loaded = await loadExactProviderVaultRenewalOutcome(
    input.paymentOperationId
  )
  const now = input.now || new Date()
  if (loaded.operation.status === "TERMINAL_FAILED") {
    const recoveredFailureCode = providerVaultFailureCode(loaded.operation)
    const failure = await recordDefinitiveFailure({
      operationId: loaded.operation.id,
      plan: loaded.plan,
      failureCode: recoveredFailureCode,
      now,
    })
    if (
      loaded.operation.lastErrorCode === PROVIDER_SETTLEMENT_RETRY_REQUIRED
    ) {
      const response = jsonRecord(loaded.operation.responseMetadata)
      await db.paymentOperation.updateMany({
        where: {
          id: loaded.operation.id,
          status: "TERMINAL_FAILED",
          lastErrorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED,
        },
        data: {
          // Restore the provider result after a local-settlement retry marker.
          // The generic marker clearer must not erase the dunning nextRetryAt.
          lastErrorCode: recoveredFailureCode || "VAULT_RENEWAL_FAILED",
          lastErrorMessage:
            typeof response.failureMessage === "string"
              ? response.failureMessage
              : "Vault renewal failed; local dunning was recovered.",
        },
      })
    }
    return failure
  }
  if (
    loaded.operation.status !== "CANCELED" &&
    loaded.operation.status !== "REQUIRES_ACTION"
  ) {
    throw new ProviderVaultRenewalError(
      "VAULT_RENEWAL_IDENTITY_CHANGED",
      "Vault renewal operation is not an unsuccessful terminal outcome"
    )
  }
  await pauseVaultAgreement({
    agreementId: loaded.plan.providerBillingAgreementId,
    subscriberId: loaded.plan.vaultSubscriberId,
    reason: `PROVIDER_RESULT_${loaded.operation.status}`,
    now,
    operationId: loaded.operation.id,
    expectedOperationStatuses: [loaded.operation.status],
  })
  return {
    decision: "MANUAL_REVIEW_REQUIRED" as const,
    nextRetryAt: null,
    nextAttemptNumber: null,
    originalFailureAt: loaded.operation.completedAt || now,
  }
}

async function markProviderVaultLocalSuccessComplete(input: {
  operationId: string
  plan: ProviderVaultRenewalPlan
  now: Date
}) {
  const planHash = hashProviderVaultRenewalPlan(input.plan)
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentOperation" WHERE id = ${input.operationId} FOR UPDATE`
    )
    const operation = await tx.paymentOperation.findFirst({
      where: {
        id: input.operationId,
        type: "CHARGE_SAVED_METHOD",
        status: "SUCCEEDED",
        studioId: input.plan.studioId,
        providerAccountId: input.plan.providerAccountId,
        providerBillingAgreementId: input.plan.providerBillingAgreementId,
        payment: {
          is: {
            studioId: input.plan.studioId,
            clientId: input.plan.clientId,
            providerAccountId: input.plan.providerAccountId,
            bookingSettlementPlanHash: planHash,
          },
        },
      },
      select: { id: true, responseMetadata: true },
    })
    if (!operation) {
      throw new ProviderVaultRenewalError(
        "VAULT_RENEWAL_IDENTITY_CHANGED",
        "Vault renewal success changed before its local recovery marker"
      )
    }
    await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        responseMetadata: {
          ...jsonRecord(operation.responseMetadata),
          providerVaultLocalRecovery: {
            version: 1,
            status: PROVIDER_VAULT_LOCAL_SUCCESS_MARKER,
            planHash,
            periodStart: input.plan.periodStart,
            periodEnd: input.plan.periodEnd,
            completedAt: input.now.toISOString(),
          },
        },
      },
    })
  })
}

function providerVaultUnresolvedPauseReason(status: string) {
  return status === "IN_PROGRESS"
    ? "PROVIDER_WRITE_PERSISTENCE_OUTCOME_UNKNOWN"
    : `PROVIDER_RESULT_${status}`
}

async function providerVaultFailureHasRecordedSuccessor(input: {
  operationId: string
  studioId: string
  providerAccountId: string
  providerBillingAgreementId: string
}) {
  // A retry creates its distinct successor before clearing nextRetryAt on the
  // failed predecessor. Therefore a failed row with no retry date is eligible
  // for local recovery only when no successor points back to it. Reopening a
  // consumed predecessor would repeatedly replay the successor and could make
  // operational reporting claim that an old payment was charged again.
  const successor = await db.paymentOperation.findFirst({
    where: {
      type: "CHARGE_SAVED_METHOD",
      studioId: input.studioId,
      providerAccountId: input.providerAccountId,
      providerBillingAgreementId: input.providerBillingAgreementId,
      requestMetadata: {
        path: ["context", "predecessorOperationId"],
        equals: input.operationId,
      },
    },
    select: { id: true },
  })
  return Boolean(successor)
}

/**
 * Discovers provider outcomes that were committed before this process crashed
 * while applying the local Vault lifecycle. This lane is deliberately local:
 * it neither resolves provider credentials nor invokes an adapter, and it has
 * a scan cap independent of the provider-call budget.
 */
export async function processProviderNeutralVaultRenewalLocalRecovery(
  limit = 50,
  options: { now?: Date } = {}
) {
  const now = options.now || new Date()
  const take = Math.max(1, Math.min(200, limit))
  const safety = internalRebillingSafetyConfig()
  const disabledResult = (reason: string) => ({
    enabled: false as const,
    reason,
    candidates: 0,
    processed: 0,
    succeeded: 0,
    definitiveFailures: 0,
    paused: 0,
    skipped: 0,
    failed: 0,
    providerCallsStarted: 0,
  })
  if (!providerPaymentInfrastructureEnabled()) {
    return disabledResult("PAYMENT_PROVIDER_INFRASTRUCTURE_DISABLED")
  }
  const allowedStudioKeys = [...safety.allowedStudios]
  const studioScope = safety.allowAllStudios
    ? {}
    : {
        OR: [
          { id: { in: allowedStudioKeys } },
          { subdomain: { in: allowedStudioKeys } },
        ],
      }
  const staleBefore = new Date(
    now.getTime() - PROVIDER_VAULT_STALE_WRITE_LEASE_MS
  )
  const candidates = await db.paymentOperation.findMany({
    where: {
      type: "CHARGE_SAVED_METHOD",
      paymentId: { not: null },
      providerBillingAgreement: {
        is: {
          billingMode: "CURRENT_SCHEDULED",
          clientBookingPlanId: null,
          vaultSubscriberId: { not: null },
          vaultBundleSubscriptionId: null,
        },
      },
      OR: [
        {
          status: "SUCCEEDED",
          OR: [
            { responseMetadata: { equals: Prisma.AnyNull } },
            {
              responseMetadata: {
                path: ["providerVaultLocalRecovery", "status"],
                equals: Prisma.AnyNull,
              },
            },
          ],
        },
        {
          status: "TERMINAL_FAILED",
          nextRetryAt: null,
          providerBillingAgreement: {
            is: { status: "ACTIVE", studio: studioScope },
          },
        },
        {
          status: { in: ["CANCELED", "REQUIRES_ACTION", "OUTCOME_UNKNOWN"] },
          providerBillingAgreement: {
            is: { status: "ACTIVE", studio: studioScope },
          },
        },
        {
          status: "IN_PROGRESS",
          attemptCount: { gt: 0 },
          providerBillingAgreement: {
            is: { status: "ACTIVE", studio: studioScope },
          },
          OR: [
            { leaseExpiresAt: { lte: now } },
            { leaseExpiresAt: null, lastAttemptAt: { lte: staleBefore } },
          ],
        },
      ],
    },
    include: {
      providerBillingAgreement: {
        include: { studio: { select: { id: true, subdomain: true } } },
      },
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take,
  })

  let processed = 0
  let succeeded = 0
  let definitiveFailures = 0
  let paused = 0
  let skipped = 0
  let failed = 0
  for (const candidate of candidates) {
    const agreement = candidate.providerBillingAgreement
    if (!agreement) {
      skipped += 1
      continue
    }
    try {
      const loaded = await loadExactProviderVaultRenewalOutcome(candidate.id)
      const action = providerVaultLocalRecoveryAction({
        status: loaded.operation.status,
        nextRetryAt: loaded.operation.nextRetryAt,
        attemptCount: loaded.operation.attemptCount,
        leaseExpiresAt: loaded.operation.leaseExpiresAt,
        lastAttemptAt: loaded.operation.lastAttemptAt,
        now,
      })
      // A paid entitlement is a liability, not a new billing decision. Always
      // settle an exact persisted success even if recurring billing was later
      // disabled or the studio was removed from the charge allowlist.
      if (
        action !== "SETTLE_SUCCESS" &&
        !resolveInternalRebillingAccess(agreement.studio).ok
      ) {
        skipped += 1
        continue
      }
      if (action === "SKIP") {
        skipped += 1
        continue
      }
      if (
        action === "SETTLE_DEFINITIVE_FAILURE" &&
        (await providerVaultFailureHasRecordedSuccessor({
          operationId: loaded.operation.id,
          studioId: loaded.operation.studioId,
          providerAccountId: loaded.operation.providerAccountId,
          providerBillingAgreementId:
            loaded.plan.providerBillingAgreementId,
        }))
      ) {
        skipped += 1
        continue
      }
      if (action === "SETTLE_SUCCESS") {
        await settleSucceededProviderVaultRenewal(loaded.operation.id)
        await markProviderVaultLocalSuccessComplete({
          operationId: loaded.operation.id,
          plan: loaded.plan,
          now,
        })
        await clearProviderSettlementRetryRequired(loaded.operation)
        succeeded += 1
      } else if (action === "SETTLE_DEFINITIVE_FAILURE") {
        await settleFailedProviderVaultRenewalOperation({
          paymentOperationId: loaded.operation.id,
          now,
        })
        definitiveFailures += 1
      } else {
        const didPause = await pauseVaultAgreement({
          agreementId: loaded.plan.providerBillingAgreementId,
          subscriberId: loaded.plan.vaultSubscriberId,
          reason: providerVaultUnresolvedPauseReason(loaded.operation.status),
          now,
          operationId: loaded.operation.id,
          expectedOperationStatuses: [loaded.operation.status],
          staleOperationBefore:
            loaded.operation.status === "IN_PROGRESS"
              ? staleBefore
              : undefined,
        })
        if (!didPause) {
          skipped += 1
          continue
        }
        paused += 1
      }
      processed += 1
    } catch {
      failed += 1
    }
  }
  return {
    enabled: true as const,
    reason: null,
    candidates: candidates.length,
    processed,
    succeeded,
    definitiveFailures,
    paused,
    skipped,
    failed,
    providerCallsStarted: 0,
  }
}

async function executePlan(
  plan: ProviderVaultRenewalPlan,
  predecessorOperationId?: string | null
) {
  const planHash = hashProviderVaultRenewalPlan(plan)
  let charge
  try {
    charge = await chargeCurrentScheduledProviderAgreement({
      agreementId: plan.providerBillingAgreementId,
      operationKey: operationKey(plan),
      amountMinor: plan.amountMinor,
      currency: plan.currency,
      description: "Vault subscription renewal",
      origin: "IN_APP_PURCHASE",
      locationId: null,
      requestFingerprintPayload: {
        version: 1,
        purpose: "VAULT_SUBSCRIPTION_RENEWAL",
        settlementPlanHash: planHash,
      },
      metadata: {
        type: "vault_subscription_rebill",
        vaultSubscriberId: plan.vaultSubscriberId,
        vaultPlanId: plan.vaultPlanId,
        periodStart: plan.periodStart,
        periodEnd: plan.periodEnd,
        attemptNumber: String(plan.attemptNumber),
      },
      localMetadata: {
        providerVaultRenewalPlanHash: planHash,
        predecessorOperationId: predecessorOperationId || null,
      },
      paymentData: {
        subtotalAmountMinor: plan.amountMinor,
        discountAmountMinor: 0,
        bookingSettlementPlan: plan,
        bookingSettlementPlanHash: planHash,
      },
    })
  } catch (error) {
    if (
      error instanceof ProviderRecurringChargeError &&
      error.code === "RECURRING_CHARGE_OUTCOME_UNKNOWN"
    ) {
      await pauseVaultAgreement({
        agreementId: plan.providerBillingAgreementId,
        subscriberId: plan.vaultSubscriberId,
        reason: error.code,
        now: new Date(),
        operationId: error.paymentOperationId,
      })
      return { status: "OUTCOME_UNKNOWN" as const, replay: false }
    }
    throw error
  }
  if (predecessorOperationId) {
    // The distinct next operation now exists (or replayed), so the predecessor
    // no longer needs to advertise itself as due. A crash before this line is
    // safe: the next run replays the same provider idempotency key.
    await db.paymentOperation.updateMany({
      where: {
        id: predecessorOperationId,
        status: "TERMINAL_FAILED",
      },
      data: { nextRetryAt: null },
    })
  }
  if (charge.status === "SUCCEEDED") {
    try {
      const settlement = await settleSucceededProviderVaultRenewal(
        charge.operationId
      )
      return { ...charge, settlement }
    } catch {
      // The provider outcome and payment are already durably successful. Do
      // not let an outer catch replace this identity with the predecessor (or
      // no operation at all), and never attempt another provider write. The
      // local-only recovery lane can replay settlement for this exact charge.
      try {
        await pauseVaultAgreement({
          agreementId: plan.providerBillingAgreementId,
          subscriberId: plan.vaultSubscriberId,
          reason: "VAULT_SUCCESS_LOCAL_SETTLEMENT_REQUIRED",
          now: new Date(),
          operationId: charge.operationId,
          expectedOperationStatuses: ["SUCCEEDED"],
        })
      } catch {
        // If even the defensive pause cannot be written, the unmarked
        // SUCCEEDED operation remains directly discoverable on the next run.
      }
      return {
        ...charge,
        settlement: { kind: "LOCAL_RECOVERY_REQUIRED" as const },
      }
    }
  }
  if (charge.status === "TERMINAL_FAILED") {
    const failure = await recordDefinitiveFailure({
      operationId: charge.operationId,
      plan,
      failureCode:
        "result" in charge ? charge.result?.failureCode : null,
      now: new Date(),
    })
    return { ...charge, failure }
  }
  if (
    charge.status === "OUTCOME_UNKNOWN" ||
    charge.status === "REQUIRES_ACTION" ||
    charge.status === "CANCELED"
  ) {
    await pauseVaultAgreement({
      agreementId: plan.providerBillingAgreementId,
      subscriberId: plan.vaultSubscriberId,
      reason: `PROVIDER_RESULT_${charge.status}`,
      now: new Date(),
      operationId: charge.operationId,
    })
  }
  return charge
}

/**
 * Processes only exact client Vault agreements that CURRENT schedules. Each
 * definitive soft decline gets a distinct attempt at day 3/5/7. Ambiguous
 * outcomes pause the agreement and can never manufacture another charge.
 */
export async function processDueProviderNeutralVaultRebilling(
  limit = 50,
  options: { now?: Date; maxProviderCallsPerRun?: number } = {}
) {
  const now = options.now || new Date()
  const safety = internalRebillingSafetyConfig()
  const maxProviderCallsPerRun = boundedRecurringBillingProviderCallBudget(
    safety.maxProviderCallsPerRun,
    options.maxProviderCallsPerRun
  )
  const take = Math.max(1, Math.min(200, limit))
  if (!providerPaymentInfrastructureEnabled()) {
    return {
      processed: 0,
      charged: 0,
      failed: 0,
      retryScheduled: 0,
      paused: 0,
      outcomeUnknown: 0,
      missedWindows: 0,
      skipped: 0,
      disabled: 1,
      amountCapBlocked: 0,
      providerCallsStarted: 0,
      maxProviderCallsPerRun,
      configuredMaxProviderCallsPerRun: safety.maxProviderCallsPerRun,
      localRecovery: {
        enabled: false as const,
        reason: "PAYMENT_PROVIDER_INFRASTRUCTURE_DISABLED",
        candidates: 0,
        processed: 0,
        succeeded: 0,
        definitiveFailures: 0,
        paused: 0,
        skipped: 0,
        failed: 0,
        providerCallsStarted: 0,
      },
    }
  }
  // Always repair committed outcomes before looking for a new due charge.
  // This scan is bounded independently and consumes zero provider-call budget.
  const localRecovery =
    await processProviderNeutralVaultRenewalLocalRecovery(take, { now })
  const allowedStudioKeys = [...safety.allowedStudios]
  const studioScope = safety.allowAllStudios
    ? {}
    : {
        OR: [
          { id: { in: allowedStudioKeys } },
          { subdomain: { in: allowedStudioKeys } },
        ],
      }

  const retries = await db.paymentOperation.findMany({
    where: {
      type: "CHARGE_SAVED_METHOD",
      status: "TERMINAL_FAILED",
      nextRetryAt: { lte: now },
      providerBillingAgreement: {
        is: {
          status: "ACTIVE",
          billingMode: "CURRENT_SCHEDULED",
          cancelAtPeriodEnd: false,
          vaultSubscriberId: { not: null },
          studio: studioScope,
        },
      },
      payment: { isNot: null },
    },
    include: {
      payment: { select: { bookingSettlementPlan: true } },
      providerBillingAgreement: {
        include: {
          studio: { select: { id: true, subdomain: true } },
        },
      },
    },
    orderBy: { nextRetryAt: "asc" },
    take,
  })
  const retrySubscriberIds = new Set<string>()
  let processed = 0
  let charged = 0
  let failed = 0
  let retryScheduled = 0
  let paused = 0
  let outcomeUnknown = 0
  let missedWindows = 0
  let skipped = 0
  let disabled = 0
  let amountCapBlocked = 0
  let providerCallsStarted = 0

  for (const candidate of retries) {
    let previous: ProviderVaultRenewalPlan
    try {
      previous = parseProviderVaultRenewalPlan(
        candidate.payment?.bookingSettlementPlan
      )
    } catch {
      skipped += 1
      continue
    }
    retrySubscriberIds.add(previous.vaultSubscriberId)
    const agreement = candidate.providerBillingAgreement
    if (
      !agreement ||
      agreement.id !== previous.providerBillingAgreementId ||
      agreement.vaultSubscriberId !== previous.vaultSubscriberId ||
      previous.attemptNumber >= MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS ||
      !previous.originalFailureAt && previous.attemptNumber > 1
    ) {
      skipped += 1
      continue
    }
    const access = resolveInternalRebillingAccess(agreement.studio)
    if (!access.ok) {
      disabled += 1
      continue
    }
    const scheduledFor = candidate.nextRetryAt
    if (!scheduledFor) {
      skipped += 1
      continue
    }
    if (
      now.getTime() - scheduledFor.getTime() >
      MEMBERSHIP_RETRY_WINDOW_HOURS * 60 * 60 * 1000
    ) {
      await pauseVaultAgreement({
        agreementId: agreement.id,
        subscriberId: previous.vaultSubscriberId,
        reason: "RETRY_WINDOW_SKIPPED",
        now,
        operationId: candidate.id,
      })
      missedWindows += 1
      paused += 1
      continue
    }
    if (providerCallsStarted >= maxProviderCallsPerRun) {
      skipped += 1
      continue
    }
    const firstFailureAt = previous.originalFailureAt
      ? previous.originalFailureAt
      : (candidate.completedAt || now).toISOString()
    const plan = buildProviderVaultRetryPlan({
      previous,
      scheduledFor,
      originalFailureAt: new Date(firstFailureAt),
    })
    providerCallsStarted += 1
    processed += 1
    try {
      const result = await executePlan(plan, candidate.id)
      if ("replay" in result && result.replay) {
        providerCallsStarted = Math.max(0, providerCallsStarted - 1)
      }
      if (result.status === "SUCCEEDED") charged += 1
      else if (result.status === "TERMINAL_FAILED") {
        failed += 1
        if ("failure" in result && result.failure?.nextRetryAt) {
          retryScheduled += 1
        } else {
          paused += 1
        }
      } else if (result.status === "OUTCOME_UNKNOWN") {
        outcomeUnknown += 1
        paused += 1
      } else {
        paused += 1
      }
    } catch {
      await pauseVaultAgreement({
        agreementId: agreement.id,
        subscriberId: previous.vaultSubscriberId,
        reason: "VAULT_RETRY_EXECUTION_FAILED",
        now: new Date(),
        operationId: candidate.id,
      })
      paused += 1
    }
  }

  const remaining = Math.max(0, take - processed)
  const initial = remaining
    ? await db.providerBillingAgreement.findMany({
        where: {
          status: "ACTIVE",
          billingMode: "CURRENT_SCHEDULED",
          cancelAtPeriodEnd: false,
          studio: studioScope,
          vaultSubscriber: {
            is: {
              clientId: { not: null },
              teacherId: null,
              userId: null,
              status: { in: ["active", "past_due"] },
              currentPeriodEnd: { lte: now },
              stripeProcessor: "PROVIDER_NEUTRAL",
            },
          },
        },
        include: {
          studio: { select: { id: true, subdomain: true } },
          providerAccount: { select: { id: true } },
          vaultSubscriber: {
            include: {
              plan: {
                select: {
                  id: true,
                  studioId: true,
                  isActive: true,
                  monthlyPrice: true,
                  quarterlyPrice: true,
                  yearlyPrice: true,
                  currency: true,
                },
              },
            },
          },
        },
        orderBy: { currentPeriodEnd: "asc" },
        take: remaining,
      })
    : []

  for (const agreement of initial) {
    const subscriber = agreement.vaultSubscriber
    if (
      !subscriber ||
      retrySubscriberIds.has(subscriber.id) ||
      !subscriber.clientId ||
      subscriber.plan.studioId !== agreement.studioId ||
      subscriber.stripeConnectedAccountId !== agreement.providerAccountId ||
      (subscriber.interval !== "monthly" &&
        subscriber.interval !== "quarterly" &&
        subscriber.interval !== "yearly")
    ) {
      skipped += 1
      continue
    }
    const access = resolveInternalRebillingAccess(agreement.studio)
    if (!access.ok) {
      disabled += 1
      continue
    }
    const ageMs = now.getTime() - subscriber.currentPeriodEnd.getTime()
    if (ageMs > safety.initialDueWindowHours * 60 * 60 * 1000) {
      await pauseVaultAgreement({
        agreementId: agreement.id,
        subscriberId: subscriber.id,
        reason: "INITIAL_DUE_WINDOW_SKIPPED",
        now,
      })
      missedWindows += 1
      paused += 1
      continue
    }
    const price = configuredPrice(subscriber.plan, subscriber.interval)
    let amountMinor: number
    try {
      if (!subscriber.plan.isActive || !price || price <= 0) {
        throw new Error("Vault renewal price is unavailable")
      }
      amountMinor = toMinorCurrencyAmount(price, subscriber.plan.currency)
    } catch {
      await pauseVaultAgreement({
        agreementId: agreement.id,
        subscriberId: subscriber.id,
        reason: "VAULT_RENEWAL_PRICE_INVALID",
        now,
      })
      paused += 1
      continue
    }
    if (amountMinor > safety.maxAmountMinor) {
      await pauseVaultAgreement({
        agreementId: agreement.id,
        subscriberId: subscriber.id,
        reason: "VAULT_RENEWAL_AMOUNT_CAP_EXCEEDED",
        now,
      })
      amountCapBlocked += 1
      paused += 1
      continue
    }
    if (providerCallsStarted >= maxProviderCallsPerRun) {
      skipped += 1
      continue
    }
    const periodStart = subscriber.currentPeriodEnd
    const periodEnd = vaultRenewalPeriodEnd(
      periodStart,
      subscriber.interval
    )
    const plan = parseProviderVaultRenewalPlan({
      version: 1,
      kind: "provider_vault_renewal",
      studioId: agreement.studioId,
      clientId: subscriber.clientId,
      vaultSubscriberId: subscriber.id,
      providerBillingAgreementId: agreement.id,
      providerAccountId: agreement.providerAccountId,
      vaultPlanId: subscriber.planId,
      interval: subscriber.interval,
      amountMinor,
      currency: normalizePaymentCurrency(subscriber.plan.currency),
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      attemptNumber: 1,
      scheduledFor: periodStart.toISOString(),
      originalFailureAt: null,
    })
    providerCallsStarted += 1
    processed += 1
    try {
      const result = await executePlan(plan)
      if ("replay" in result && result.replay) {
        providerCallsStarted = Math.max(0, providerCallsStarted - 1)
      }
      if (result.status === "SUCCEEDED") charged += 1
      else if (result.status === "TERMINAL_FAILED") {
        failed += 1
        if ("failure" in result && result.failure?.nextRetryAt) {
          retryScheduled += 1
        } else {
          paused += 1
        }
      } else if (result.status === "OUTCOME_UNKNOWN") {
        outcomeUnknown += 1
        paused += 1
      } else {
        paused += 1
      }
    } catch (error) {
      const reason =
        error instanceof ProviderRecurringChargeError
          ? error.code
          : "VAULT_RENEWAL_EXECUTION_FAILED"
      await pauseVaultAgreement({
        agreementId: agreement.id,
        subscriberId: subscriber.id,
        reason,
        now: new Date(),
      })
      paused += 1
    }
  }

  return {
    processed,
    charged,
    failed,
    retryScheduled,
    paused,
    outcomeUnknown,
    missedWindows,
    skipped,
    disabled,
    amountCapBlocked,
    providerCallsStarted,
    maxProviderCallsPerRun,
    configuredMaxProviderCallsPerRun: safety.maxProviderCallsPerRun,
    localRecovery,
  }
}
