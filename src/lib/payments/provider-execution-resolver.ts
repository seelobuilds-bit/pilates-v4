import type { Prisma, PrismaClient } from "@prisma/client"
import {
  paymentProviderCredentialAuthSchemeIsSupported,
  type PaymentCredentialAuthScheme,
} from "./credential-vault"
import type { ProviderCredentialVaultPort } from "./provider-account-service"
import type { PaymentProviderRegistry } from "./provider-registry"
import type {
  PaymentProviderCapability,
  ProviderExecutionContext,
} from "./provider-types"
import { providerAccountRetirementBlocksExecution } from "./provider-account-retirement"
import {
  providerOAuthCredentialNeedsRefresh,
  refreshPaymentProviderOAuthCredential,
} from "./provider-oauth-refresh"

export type ProviderExecutionPurpose =
  | "NEW_PAYMENT"
  | "PINNED_OPERATION"
  | "REFUND"
  | "RECONCILIATION"
  | "WEBHOOK"

export type ResolvedProviderExecution = Readonly<{
  adapter: ReturnType<PaymentProviderRegistry["get"]>
  context: ProviderExecutionContext
  credentialVersionId: string
}>

export class ProviderExecutionResolutionError extends Error {
  readonly code = "PAYMENT_PROVIDER_EXECUTION_UNAVAILABLE"

  constructor(message: string) {
    super(message)
    this.name = "ProviderExecutionResolutionError"
  }
}

function jsonObject(value: Prisma.JsonValue | null) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? ({ ...value } as Readonly<Record<string, unknown>>)
    : undefined
}

function canUseAccount(status: string, purpose: ProviderExecutionPurpose) {
  if (purpose === "NEW_PAYMENT") return status === "ACTIVE"
  // A studio may retire an account for new sales while refunds, reconciliation,
  // and already-pinned operations continue against their original merchant.
  return status === "ACTIVE" || status === "RESTRICTED" || status === "DISABLED"
}

function canUseCredential(status: string, purpose: ProviderExecutionPurpose) {
  if (purpose === "NEW_PAYMENT") return status === "ACTIVE"
  return status === "ACTIVE" || status === "ROTATING" || status === "HISTORICAL"
}

export class PrismaPaymentProviderExecutionResolver {
  constructor(
    private readonly database: PrismaClient,
    private readonly vault: ProviderCredentialVaultPort,
    private readonly registry: PaymentProviderRegistry,
    private readonly refreshOAuth: typeof refreshPaymentProviderOAuthCredential =
      refreshPaymentProviderOAuthCredential
  ) {}

  async resolve(input: {
    providerAccountId: string
    credentialVersionId?: string | null
    expectedStudioId?: string | null
    locationId?: string | null
    purpose: ProviderExecutionPurpose
    requiredCapability?: PaymentProviderCapability
    now?: Date
  }): Promise<ResolvedProviderExecution> {
    const now = input.now || new Date()
    const account = await this.database.paymentProviderAccount.findFirst({
      where: {
        id: input.providerAccountId,
        ...(input.expectedStudioId ? { studioId: input.expectedStudioId } : {}),
      },
      include: {
        credentialVersions: {
          where: input.credentialVersionId
            ? { id: input.credentialVersionId }
            : { status: "ACTIVE" },
          orderBy: { version: "desc" },
        },
        capabilities: {
          select: { capability: true, status: true },
        },
      },
    })
    if (!account) {
      throw new ProviderExecutionResolutionError("Payment provider account was not found")
    }
    if (
      account.ownership !== "STUDIO_OWNED" ||
      account.connectionType === "LEGACY_CONNECT" ||
      !canUseAccount(account.status, input.purpose) ||
      providerAccountRetirementBlocksExecution(account.metadata) ||
      (input.purpose === "NEW_PAYMENT" && !account.acceptsNewPayments)
    ) {
      throw new ProviderExecutionResolutionError(
        "The studio-owned payment provider account is unavailable for this operation"
      )
    }

    const credential = account.credentialVersions[0]
    const oauthCredentialCanRefresh =
      (account.provider === "SUMUP" || account.provider === "SQUARE") &&
      credential?.authScheme === "OAUTH2"
    if (
      !credential ||
      !canUseCredential(credential.status, input.purpose) ||
      credential.validFrom > now ||
      (credential.expiresAt &&
        credential.expiresAt <= now &&
        !oauthCredentialCanRefresh) ||
      credential.revokedAt
    ) {
      throw new ProviderExecutionResolutionError(
        "The pinned payment provider credential is unavailable"
      )
    }

    const authScheme = credential.authScheme as PaymentCredentialAuthScheme
    if (
      !paymentProviderCredentialAuthSchemeIsSupported(account.provider, authScheme)
    ) {
      throw new ProviderExecutionResolutionError(
        "The pinned payment provider credential type is no longer supported"
      )
    }

    const adapter = input.requiredCapability
      ? this.registry.requireCapability(account.provider, input.requiredCapability)
      : this.registry.get(account.provider)
    if (input.requiredCapability) {
      const available = account.capabilities.some(
        (entry) =>
          entry.capability === input.requiredCapability &&
          entry.status === "AVAILABLE"
      )
      if (!available) {
        throw new ProviderExecutionResolutionError(
          "The connected merchant account has not verified the required payment capability"
        )
      }
    }

    let payload = await this.vault.read(credential.credentialRef, {
      provider: account.provider,
      environment: account.environment,
      authScheme,
    })
    if (
      (account.provider === "SUMUP" ||
        (account.provider === "SQUARE" &&
          Boolean(payload.secrets.refreshToken))) &&
      payload.authScheme === "OAUTH2" &&
      providerOAuthCredentialNeedsRefresh({
        accessTokenExpiresAt: payload.secrets.accessTokenExpiresAt,
        now,
      })
    ) {
      try {
        payload = await this.refreshOAuth({
          database: this.database,
          vault: this.vault,
          credentialVersion: {
            id: credential.id,
            providerAccountId: account.id,
            credentialRef: credential.credentialRef,
            status: credential.status,
          },
          payload,
          environment: account.environment,
          now,
        })
      } catch {
        throw new ProviderExecutionResolutionError(
          `The pinned ${account.provider} OAuth credential could not be refreshed`
        )
      }
    }
    const accessTokenExpiresAt = payload.secrets.accessTokenExpiresAt
    if (
      payload.authScheme === "OAUTH2" &&
      accessTokenExpiresAt &&
      new Date(accessTokenExpiresAt).getTime() <= now.getTime()
    ) {
      throw new ProviderExecutionResolutionError(
        "The pinned payment provider OAuth credential has expired"
      )
    }
    const context: ProviderExecutionContext = {
      account: {
        providerAccountId: account.id,
        provider: account.provider,
        accountScopeId: account.externalMerchantAccountId,
        externalMerchantAccountId: account.externalMerchantAccountId,
        ownership: account.ownership,
        connectionType: account.connectionType,
        credentialRef: credential.credentialRef,
        credentialVersion: credential.version,
        publicConfig: jsonObject(credential.publicConfig),
        environment: account.environment,
        studioId: account.studioId,
        locationId: input.locationId?.trim() || null,
      },
      credentials: payload.secrets,
    }
    return Object.freeze({
      adapter,
      context,
      credentialVersionId: credential.id,
    })
  }
}
