import { Prisma, type PrismaClient } from "@prisma/client"
import {
  PaymentProviderAccountError,
  preserveProviderAccountNewPaymentAcceptance,
  type InternalProviderAccount,
  type PaymentProviderAccountRepository,
  type ProviderCapabilityWrite,
  type ProviderHealthWrite,
  type PublicProviderAccount,
} from "./provider-account-service"
import type {
  PaymentProviderCapability,
  PaymentProviderEnvironment,
  PaymentProviderName,
} from "./provider-types"
import { preserveVerifiedProviderWebhookCapability } from "./provider-webhook-readiness"
import { assessProviderAccountDeactivation } from "./provider-switch-safety"
import { storedProviderAccountTransitionMode } from "./provider-switch-operation"

const PUBLIC_ACCOUNT_SELECT = {
  id: true,
  provider: true,
  environment: true,
  externalMerchantAccountId: true,
  label: true,
  ownership: true,
  connectionType: true,
  status: true,
  acceptsNewPayments: true,
  defaultCurrency: true,
  supportedCurrencies: true,
  lastValidatedAt: true,
  lastHealthAt: true,
  disabledAt: true,
  createdAt: true,
  updatedAt: true,
  credentialVersions: {
    orderBy: { version: "desc" as const },
    select: {
      id: true,
      version: true,
      authScheme: true,
      publicConfig: true,
      status: true,
      validFrom: true,
      expiresAt: true,
      revokedAt: true,
      lastValidatedAt: true,
      createdAt: true,
    },
  },
  capabilities: {
    orderBy: { capability: "asc" as const },
    select: {
      capability: true,
      status: true,
      verifiedAt: true,
    },
  },
} as const

type PublicAccountRow = Prisma.PaymentProviderAccountGetPayload<{
  select: typeof PUBLIC_ACCOUNT_SELECT
}>

const INTERNAL_ACCOUNT_SELECT = {
  id: true,
  studioId: true,
  provider: true,
  environment: true,
  externalMerchantAccountId: true,
  label: true,
  ownership: true,
  connectionType: true,
  status: true,
  metadata: true,
  credentialVersions: {
    orderBy: { version: "desc" as const },
    select: {
      id: true,
      version: true,
      authScheme: true,
      credentialRef: true,
      publicConfig: true,
      status: true,
    },
  },
} as const

type InternalAccountRow = Prisma.PaymentProviderAccountGetPayload<{
  select: typeof INTERNAL_ACCOUNT_SELECT
}>

function publicConfig(value: Prisma.JsonValue | null) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  return Object.freeze({ ...(value as Record<string, unknown>) })
}

function toPublicAccount(row: PublicAccountRow): PublicProviderAccount {
  return Object.freeze({
    ...row,
    provider: row.provider as PaymentProviderName,
    environment: row.environment as PaymentProviderEnvironment,
    supportedCurrencies: Object.freeze([...row.supportedCurrencies]),
    credentialVersions: Object.freeze(
      row.credentialVersions.map((credential) =>
        Object.freeze({ ...credential, publicConfig: publicConfig(credential.publicConfig) })
      )
    ),
    capabilities: Object.freeze(
      row.capabilities.map((capability) =>
        Object.freeze({
          ...capability,
          capability: capability.capability as PaymentProviderCapability,
        })
      )
    ),
  }) as PublicProviderAccount
}

function toInternalAccount(row: InternalAccountRow): InternalProviderAccount {
  return Object.freeze({
    ...row,
    provider: row.provider as PaymentProviderName,
    environment: row.environment as PaymentProviderEnvironment,
    metadata: publicConfig(row.metadata),
    credentialVersions: Object.freeze(
      row.credentialVersions.map((credential) =>
        Object.freeze({ ...credential, publicConfig: publicConfig(credential.publicConfig) })
      )
    ),
  }) as InternalProviderAccount
}

function jsonValue(value: Readonly<Record<string, unknown>> | readonly string[] | null) {
  if (value === null) return undefined
  return value as Prisma.InputJsonValue
}

async function applyCapabilities(
  tx: Prisma.TransactionClient,
  providerAccountId: string,
  capabilities: readonly ProviderCapabilityWrite[]
) {
  const currentCapabilities = capabilities.map((capability) => capability.capability)
  await tx.paymentProviderAccountCapability.updateMany({
    where: {
      providerAccountId,
      ...(currentCapabilities.length > 0
        ? { capability: { notIn: currentCapabilities } }
        : {}),
    },
    data: { status: "UNAVAILABLE", verifiedAt: null },
  })
  for (const capability of capabilities) {
    await tx.paymentProviderAccountCapability.upsert({
      where: {
        providerAccountId_capability: {
          providerAccountId,
          capability: capability.capability,
        },
      },
      create: {
        providerAccountId,
        capability: capability.capability,
        status: capability.status,
        verifiedAt: capability.verifiedAt,
      },
      update: {
        status: capability.status,
        verifiedAt: capability.verifiedAt,
      },
    })
  }
}

function healthData(
  health: ProviderHealthWrite,
  currentlyAcceptsNewPayments = false
) {
  return {
    status: health.status,
    acceptsNewPayments: preserveProviderAccountNewPaymentAcceptance({
      currentlyAcceptsNewPayments,
      nextStatus: health.status,
    }),
    defaultCurrency: health.defaultCurrency,
    supportedCurrencies: [...health.supportedCurrencies],
    rawCapabilities: jsonValue(health.rawCapabilities),
    lastValidatedAt: health.lastValidatedAt,
    lastHealthAt: health.lastHealthAt,
  }
}

export function providerHealthWithCurrencyFallback(
  health: ProviderHealthWrite,
  fallback: Readonly<{
    defaultCurrency: string | null
    supportedCurrencies: readonly string[]
  }>
): ProviderHealthWrite {
  const defaultCurrency = health.defaultCurrency || fallback.defaultCurrency
  const supportedCurrencies =
    health.supportedCurrencies.length > 0
      ? health.supportedCurrencies
      : fallback.supportedCurrencies.length > 0
        ? fallback.supportedCurrencies
        : defaultCurrency
          ? [defaultCurrency]
          : []
  return Object.freeze({
    ...health,
    defaultCurrency,
    supportedCurrencies: Object.freeze([...supportedCurrencies]),
  })
}

async function findPublic(
  client: Pick<Prisma.TransactionClient, "paymentProviderAccount">,
  studioId: string,
  accountId: string
) {
  const row = await client.paymentProviderAccount.findFirst({
    where: { id: accountId, studioId },
    select: PUBLIC_ACCOUNT_SELECT,
  })
  if (!row) throw new PaymentProviderAccountError("ACCOUNT_NOT_FOUND")
  return toPublicAccount(row)
}

type ProviderAccountDeactivationClient = Pick<
  Prisma.TransactionClient,
  | "paymentRoute"
  | "paymentOperation"
  | "providerBillingAgreement"
  | "paymentRefund"
  | "paymentDispute"
  | "providerWebhookEvent"
  | "providerWebhookEndpoint"
  | "providerPaymentMethod"
  | "storedPaymentMandate"
>

async function deactivationBlockersForAccount(
  client: ProviderAccountDeactivationClient,
  providerAccountId: string
) {
  const [
    activeRoutes,
    inFlightOperations,
    outcomeUnknownOperations,
    activeBillingAgreements,
    pendingRefunds,
    openLedgerDisputes,
    unresolvedDisputeEvents,
    activeWebhookEndpoints,
    activeSavedMethods,
    activeMandates,
  ] = await Promise.all([
    client.paymentRoute.count({
      where: { providerAccountId, status: "ACTIVE" },
    }),
    client.paymentOperation.count({
      where: {
        providerAccountId,
        status: {
          in: ["RESERVED", "IN_PROGRESS", "REQUIRES_ACTION", "RETRYABLE_FAILED"],
        },
      },
    }),
    client.paymentOperation.count({
      where: { providerAccountId, status: "OUTCOME_UNKNOWN" },
    }),
    client.providerBillingAgreement.count({
      where: {
        providerAccountId,
        status: { in: ["PENDING", "ACTIVE", "PAUSED"] },
      },
    }),
    client.paymentRefund.count({
      where: {
        providerAccountId,
        status: { in: ["REQUESTING", "PENDING", "REQUIRES_ACTION"] },
      },
    }),
    client.paymentDispute.count({
      where: {
        providerAccountId,
        // Only exact provider terminal outcomes release the account. UNKNOWN,
        // unrecognized, and every still-open lifecycle state remain blockers.
        status: { notIn: ["WON", "LOST", "CANCELED"] },
      },
    }),
    client.providerWebhookEvent.count({
      where: {
        providerAccountId,
        status: {
          in: ["RECEIVED", "PROCESSING", "RETRYABLE_FAILED", "DEAD_LETTER"],
        },
        OR: [
          {
            payload: {
              path: ["_current", "resourceType"],
              equals: "DISPUTE",
            },
          },
          {
            eventType: { startsWith: "DISPUTE_", mode: "insensitive" },
          },
        ],
      },
    }),
    client.providerWebhookEndpoint.count({
      where: {
        providerAccountId,
        status: { in: ["PENDING", "ACTIVE", "ROTATING"] },
      },
    }),
    client.providerPaymentMethod.count({
      where: { providerAccountId, status: "ACTIVE", reusable: true },
    }),
    client.storedPaymentMandate.count({
      where: { providerAccountId, status: "ACTIVE" },
    }),
  ])
  return {
    activeRoutes,
    inFlightOperations,
    outcomeUnknownOperations,
    activeBillingAgreements,
    pendingRefunds,
    // A signed dispute that cannot yet be matched to one exact payment is
    // still a liability. Keep it in the same fail-closed blocker count even
    // before a canonical PaymentDispute row can be created.
    openDisputes: openLedgerDisputes + unresolvedDisputeEvents,
    activeWebhookEndpoints,
    activeSavedMethods,
    activeMandates,
  }
}

export class PrismaPaymentProviderAccountRepository
  implements PaymentProviderAccountRepository
{
  constructor(private readonly db: PrismaClient) {}

  async listPublic(studioId: string) {
    const rows = await this.db.paymentProviderAccount.findMany({
      where: { studioId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: PUBLIC_ACCOUNT_SELECT,
    })
    return rows.map(toPublicAccount)
  }

  async findInternal(studioId: string, accountId: string) {
    const row = await this.db.paymentProviderAccount.findFirst({
      where: { id: accountId, studioId },
      select: INTERNAL_ACCOUNT_SELECT,
    })
    return row ? toInternalAccount(row) : null
  }

  async createValidated(input: Parameters<PaymentProviderAccountRepository["createValidated"]>[0]) {
    try {
      return await this.db.$transaction(async (tx) => {
        const existing = await tx.paymentProviderAccount.findFirst({
          where: {
            provider: input.provider,
            environment: input.environment,
            externalMerchantAccountId: input.externalMerchantAccountId,
          },
          select: { id: true },
        })
        if (existing) throw new PaymentProviderAccountError("ACCOUNT_CONFLICT")

        const created = await tx.paymentProviderAccount.create({
          data: {
            studioId: input.studioId,
            provider: input.provider,
            environment: input.environment,
            externalMerchantAccountId: input.externalMerchantAccountId,
            label: input.label,
            ownership: "STUDIO_OWNED",
            connectionType: input.connectionType,
            ...healthData(
              providerHealthWithCurrencyFallback(input.health, {
                defaultCurrency: input.requestedDefaultCurrency,
                supportedCurrencies: input.requestedDefaultCurrency
                  ? [input.requestedDefaultCurrency]
                  : [],
              })
            ),
            credentialVersions: {
              create: {
                version: 1,
                authScheme: input.credential.authScheme,
                credentialRef: input.credential.credentialRef,
                publicConfig: jsonValue(input.publicConfig),
                status: "ACTIVE",
                validFrom: input.health.lastValidatedAt,
                expiresAt: input.credential.expiresAt,
                lastValidatedAt: input.health.lastValidatedAt,
                createdByUserId: input.userId,
              },
            },
          },
          select: { id: true },
        })
        await applyCapabilities(tx, created.id, input.health.capabilities)
        if (input.health.rawCapabilities.includes("WEBHOOKS")) {
          await tx.providerWebhookEndpoint.create({
            data: {
              providerAccountId: created.id,
              externalEndpointId: "current-platform",
              signingSecretRef: input.credential.credentialRef,
              secretVersion: 1,
              status: "PENDING",
              subscribedEvents: [],
              lastVerifiedAt: null,
            },
          })
        }
        return findPublic(tx, input.studioId, created.id)
      })
    } catch (error) {
      if (
        error instanceof PaymentProviderAccountError ||
        (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      ) {
        if (error instanceof PaymentProviderAccountError) throw error
        throw new PaymentProviderAccountError("ACCOUNT_CONFLICT")
      }
      throw error
    }
  }

  async rotateValidated(input: Parameters<PaymentProviderAccountRepository["rotateValidated"]>[0]) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "PaymentProviderAccount"
        WHERE "id" = ${input.accountId} AND "studioId" = ${input.studioId}
        FOR UPDATE
      `
      const account = await tx.paymentProviderAccount.findFirst({
        where: { id: input.accountId, studioId: input.studioId },
        select: {
          id: true,
          status: true,
          acceptsNewPayments: true,
          defaultCurrency: true,
          supportedCurrencies: true,
          ownership: true,
          connectionType: true,
          metadata: true,
          credentialVersions: {
            orderBy: { version: "desc" },
            take: 1,
            select: { version: true },
          },
        },
      })
      if (!account) throw new PaymentProviderAccountError("ACCOUNT_NOT_FOUND")
      if (
        account.ownership !== "STUDIO_OWNED" ||
        account.connectionType === "LEGACY_CONNECT" ||
        account.status === "DISABLED" ||
        account.status === "REVOKED"
      ) {
        throw new PaymentProviderAccountError("ACCOUNT_STATE_CONFLICT")
      }
      const latestVersion = account.credentialVersions[0]?.version || 0
      await tx.paymentProviderCredentialVersion.updateMany({
        where: {
          providerAccountId: account.id,
          status: { in: ["ACTIVE", "ROTATING"] },
        },
        data: { status: "HISTORICAL" },
      })
      await tx.paymentProviderCredentialVersion.create({
        data: {
          providerAccountId: account.id,
          version: latestVersion + 1,
          authScheme: input.credential.authScheme,
          credentialRef: input.credential.credentialRef,
          publicConfig: jsonValue(input.publicConfig),
          status: "ACTIVE",
          validFrom: input.health.lastValidatedAt,
          expiresAt: input.credential.expiresAt,
          lastValidatedAt: input.health.lastValidatedAt,
          createdByUserId: input.userId,
        },
      })
      await tx.paymentProviderAccount.update({
        where: { id: account.id },
        data: healthData(
          providerHealthWithCurrencyFallback(input.health, account),
          account.acceptsNewPayments
        ),
      })
      await tx.providerWebhookEndpoint.updateMany({
        where: {
          providerAccountId: account.id,
          externalEndpointId: "current-platform",
          status: { in: ["PENDING", "ACTIVE", "ROTATING"] },
        },
        data: {
          signingSecretRef: input.credential.credentialRef,
          secretVersion: { increment: 1 },
          status: "ROTATING",
          lastVerifiedAt: null,
          updatedAt: input.health.lastValidatedAt,
        },
      })
      await applyCapabilities(tx, account.id, input.health.capabilities)
      return findPublic(tx, input.studioId, account.id)
    })
  }

  async updateHealth(input: Parameters<PaymentProviderAccountRepository["updateHealth"]>[0]) {
    return this.db.$transaction(async (tx) => {
      const credential = await tx.paymentProviderCredentialVersion.findFirst({
        where: {
          id: input.credentialVersionId,
          providerAccountId: input.accountId,
          providerAccount: { studioId: input.studioId },
          status: "ACTIVE",
        },
        select: {
          id: true,
          credentialRef: true,
          providerAccount: {
            select: {
              acceptsNewPayments: true,
              provider: true,
              defaultCurrency: true,
              supportedCurrencies: true,
            },
          },
        },
      })
      if (!credential) throw new PaymentProviderAccountError("ACCOUNT_STATE_CONFLICT")
      await tx.paymentProviderCredentialVersion.update({
        where: { id: credential.id },
        data: { lastValidatedAt: input.health.lastValidatedAt },
      })
      await tx.paymentProviderAccount.update({
        where: { id: input.accountId },
        data: healthData(
          providerHealthWithCurrencyFallback(
            input.health,
            credential.providerAccount
          ),
          credential.providerAccount.acceptsNewPayments
        ),
      })
      const verifiedEndpoint = await tx.providerWebhookEndpoint.findFirst({
        where: {
          providerAccountId: input.accountId,
          externalEndpointId: "current-platform",
          signingSecretRef: credential.credentialRef,
          status: "ACTIVE",
          lastVerifiedAt: { not: null },
        },
        select: { lastVerifiedAt: true },
      })
      await applyCapabilities(
        tx,
        input.accountId,
        preserveVerifiedProviderWebhookCapability({
          provider: credential.providerAccount.provider as PaymentProviderName,
          capabilities: input.health.capabilities,
          lastVerifiedAt: verifiedEndpoint?.lastVerifiedAt || null,
        })
      )
      return findPublic(tx, input.studioId, input.accountId)
    })
  }

  async disable(studioId: string, accountId: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "PaymentProviderAccount"
        WHERE "id" = ${accountId} AND "studioId" = ${studioId}
        FOR UPDATE
      `
      const owned = await tx.paymentProviderAccount.findFirst({
        where: { id: accountId, studioId },
        select: {
          id: true,
          status: true,
          ownership: true,
          connectionType: true,
          metadata: true,
        },
      })
      if (!owned) return null
      if (
        owned.ownership !== "STUDIO_OWNED" ||
        owned.connectionType === "LEGACY_CONNECT" ||
        owned.status === "REVOKED"
      ) {
        throw new PaymentProviderAccountError("ACCOUNT_STATE_CONFLICT")
      }
      const safelyTransitioned =
        owned.status === "DISABLED" &&
        storedProviderAccountTransitionMode(owned.metadata)
      if (!safelyTransitioned) {
        const assessment = assessProviderAccountDeactivation(
          await deactivationBlockersForAccount(tx, owned.id)
        )
        if (!assessment.canRevokeCredentials) {
          // Raw DELETE/disable is only allowed for an account with nothing left
          // to transition. Accounts with routes, billing, saved authority, or
          // operational liabilities must use the explicit safe transition.
          throw new PaymentProviderAccountError("ACCOUNT_DEPENDENCIES_ACTIVE")
        }
      }
      if (owned.status !== "DISABLED") {
        await tx.paymentProviderAccount.update({
          where: { id: owned.id },
          data: {
            status: "DISABLED",
            acceptsNewPayments: false,
            disabledAt: new Date(),
          },
        })
      }
      return findPublic(tx, studioId, owned.id)
    })
  }

  async deactivationBlockers(studioId: string, accountId: string) {
    const owned = await this.db.paymentProviderAccount.findFirst({
      where: { id: accountId, studioId },
      select: { id: true },
    })
    if (!owned) throw new PaymentProviderAccountError("ACCOUNT_NOT_FOUND")
    return deactivationBlockersForAccount(this.db, owned.id)
  }

}
