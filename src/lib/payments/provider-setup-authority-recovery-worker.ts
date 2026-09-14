import { db } from "@/lib/db"
import type { Prisma } from "@prisma/client"
import {
  AGED_SETUP_CANONICAL_READ_DELAY_MS,
  LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
  LOCAL_AUTHORITY_ACTIVATION_REVIEW_REQUIRED,
  parseSetupRecoveryRequestIdentity,
  runBoundedSetupAuthorityRecovery,
} from "./provider-setup-authority-recovery"

const DEFAULT_CANONICAL_READ_LIMIT = 3

function boundedCanonicalReadLimit(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed)
    ? Math.min(10, Math.max(0, Math.floor(parsed)))
    : DEFAULT_CANONICAL_READ_LIMIT
}

/**
 * Recovers payment-method setup liveness before any recurring charge lane.
 * SUCCEEDED rows are completed from their persisted canonical evidence only.
 * The separately bounded REQUIRES_ACTION lane can perform one exact canonical
 * setup retrieval; it never creates a setup, customer, payment, or charge.
 */
export async function processDueProviderSetupAuthorityRecovery(
  limit = 50,
  options: { now?: Date; maxCanonicalReads?: number; operationId?: string } = {}
) {
  const now = options.now || new Date()
  const boundedLimit = Math.min(100, Math.max(1, Math.floor(limit)))
  const canonicalReadLimit = boundedCanonicalReadLimit(
    options.maxCanonicalReads ??
      process.env.PROVIDER_SETUP_RECOVERY_MAX_CANONICAL_READS_PER_RUN
  )
  const agedBefore = new Date(
    now.getTime() - AGED_SETUP_CANONICAL_READ_DELAY_MS
  )
  const operations = await db.paymentOperation.findMany({
    where: {
      ...(options.operationId ? { id: options.operationId } : {}),
      type: "SETUP_PAYMENT_METHOD",
      paymentId: null,
      providerResourceId: { not: null },
      credentialVersionId: { not: null },
      OR: [
        {
          status: "SUCCEEDED",
          lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
          ...(options.operationId ? {} : { nextRetryAt: { lte: now } }),
        },
        {
          status: "REQUIRES_ACTION",
          updatedAt: { lte: agedBefore },
          ...(options.operationId ? {} : {
            OR: [
              { lastErrorCode: null },
              {
                lastErrorCode: {
                  not: LOCAL_AUTHORITY_ACTIVATION_REVIEW_REQUIRED,
                },
              },
            ],
          }),
        },
      ],
    },
    orderBy: [{ nextRetryAt: "asc" }, { updatedAt: "asc" }, { id: "asc" }],
    take: boundedLimit + canonicalReadLimit,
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
      updatedAt: true,
    },
  })
  const statusById = new Map(
    operations.map((operation) => [operation.id, operation.status])
  )
  const identityById = new Map(
    operations.map((operation) => [
      operation.id,
      parseSetupRecoveryRequestIdentity(operation),
    ])
  )

  return runBoundedSetupAuthorityRecovery({
    items: operations,
    now,
    localLimit: boundedLimit,
    canonicalReadLimit,
    replayLocal: async (identity) => {
      if (identity.target === "PLAN") {
        const { replaySucceededProviderPlanPaymentMethodAuthorityActivation } =
          await import("./provider-plan-payment-method-recovery")
        await replaySucceededProviderPlanPaymentMethodAuthorityActivation({
          operationId: identity.operationId,
          now,
        })
        return
      }
      const { replaySucceededProviderVaultPaymentMethodAuthorityActivation } =
        await import("./provider-vault-payment-method-recovery")
      await replaySucceededProviderVaultPaymentMethodAuthorityActivation({
        operationId: identity.operationId,
        now,
      })
    },
    retrieveCanonicalRead: async (identity) => {
      // The target-specific confirm functions resolve the operation's pinned
      // account and credential and invoke only retrievePaymentMethodSetup.
      if (identity.target === "PLAN") {
        const { confirmProviderPlanPaymentMethodRecovery } = await import(
          "./provider-plan-payment-method-recovery"
        )
        await confirmProviderPlanPaymentMethodRecovery({
          studioId: identity.studioId,
          clientId: identity.clientId,
          planId: identity.parentId,
          operationId: identity.operationId,
          providerSetupId: identity.providerSetupId,
          now,
        })
        return
      }
      const { confirmProviderVaultPaymentMethodRecovery } = await import(
        "./provider-vault-payment-method-recovery"
      )
      await confirmProviderVaultPaymentMethodRecovery({
        studioId: identity.studioId,
        clientId: identity.clientId,
        vaultSubscriberId: identity.parentId,
        operationId: identity.operationId,
        providerSetupId: identity.providerSetupId,
        now,
      })
    },
    markReview: async (operationId, reason) => {
      const status = statusById.get(operationId)
      if (status === "SUCCEEDED") {
        // Keep the activation marker as the durable discoverability signal.
        // A null due time means automation will not churn on a changed route,
        // account, credential, or invalidated method; the exact item remains
        // visible to operators until they resolve it.
        await db.paymentOperation.updateMany({
          where: {
            id: operationId,
            status: "SUCCEEDED",
            lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
          },
          data: {
            nextRetryAt: null,
            lastErrorMessage: `OWNER_REVIEW_REQUIRED: ${reason}`.slice(0, 500),
          },
        })
      } else {
        await db.paymentOperation.updateMany({
          where: {
            id: operationId,
            status: "REQUIRES_ACTION",
          },
          data: {
            nextRetryAt: null,
            lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REVIEW_REQUIRED,
            lastErrorMessage: `OWNER_REVIEW_REQUIRED: ${reason}`.slice(0, 500),
          },
        })
      }

      // Also move the exact parent into its existing owner-facing review
      // state. The operation remains the immutable evidence even if this
      // secondary projection cannot be updated.
      const identity = identityById.get(operationId)
      if (!identity) return
      try {
        if (identity.target === "PLAN") {
          const { holdProviderPlanForPaymentRecoveryReview } = await import(
            "./provider-plan-payment-method-recovery"
          )
          await holdProviderPlanForPaymentRecoveryReview({
            studioId: identity.studioId,
            clientId: identity.clientId,
            planId: identity.parentId,
            message: `Payment-method activation needs owner review: ${reason}`,
          })
          return
        }
        const { holdProviderVaultForPaymentRecoveryReview } = await import(
          "./provider-vault-payment-method-recovery"
        )
        await holdProviderVaultForPaymentRecoveryReview({
          studioId: identity.studioId,
          clientId: identity.clientId,
          vaultSubscriberId: identity.parentId,
        })
      } catch {
        // The durable operation marker/backlog is authoritative. Parent review
        // projection failure must not erase it or cause a provider retry.
      }
    },
  })
}

export async function inspectProviderSetupAuthorityRecoveryBacklog(
  limit = 100
) {
  const boundedLimit = Math.min(500, Math.max(1, Math.floor(limit)))
  const where = {
    type: "SETUP_PAYMENT_METHOD",
    paymentId: null,
    OR: [
      { lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REQUIRED },
      { lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REVIEW_REQUIRED },
    ],
  } satisfies Prisma.PaymentOperationWhereInput
  const [totalCount, operations] = await Promise.all([
    db.paymentOperation.count({ where }),
    db.paymentOperation.findMany({
      where,
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: boundedLimit,
      select: {
        id: true,
        status: true,
        studioId: true,
        providerAccountId: true,
        credentialVersionId: true,
        providerResourceId: true,
        lastErrorCode: true,
        lastErrorMessage: true,
        nextRetryAt: true,
        requestMetadata: true,
        responseMetadata: true,
        updatedAt: true,
      },
    }),
  ])
  return {
    count: totalCount,
    returned: operations.length,
    truncated: totalCount > operations.length,
    items: operations.map((operation) => {
      const identity = parseSetupRecoveryRequestIdentity({
        ...operation,
        type: "SETUP_PAYMENT_METHOD",
      })
      return {
        operationId: operation.id,
        target: identity?.target || "UNKNOWN",
        parentId: identity?.parentId || null,
        studioId: operation.studioId,
        providerAccountId: operation.providerAccountId,
        credentialVersionId: operation.credentialVersionId,
        providerSetupId: operation.providerResourceId,
        status: operation.status,
        marker: operation.lastErrorCode,
        message: operation.lastErrorMessage,
        nextRetryAt: operation.nextRetryAt,
        updatedAt: operation.updatedAt,
      }
    }),
  }
}
