import { randomUUID } from "node:crypto"
import type { PaymentProviderCredentialStatus, PrismaClient } from "@prisma/client"
import type {
  PaymentProviderCredentialPayload,
} from "./credential-vault"
import type { ProviderCredentialVaultPort } from "./provider-account-service"

export const PROVIDER_OAUTH_REFRESH_SKEW_MS = 5 * 60 * 1000
export const PROVIDER_OAUTH_REFRESH_LEASE_MS = 60 * 1000

type OAuthRefreshHttpResponse = Readonly<{
  ok: boolean
  status: number
  text(): Promise<string>
}>

export type OAuthRefreshHttpClient = (
  url: string,
  init: Readonly<{
    method: "POST"
    headers: Readonly<Record<string, string>>
    body: string
  }>
) => Promise<OAuthRefreshHttpResponse>

const defaultOAuthRefreshHttpClient: OAuthRefreshHttpClient = (url, init) =>
  fetch(url, init)

export class ProviderOAuthRefreshError extends Error {
  constructor(
    readonly code:
      | "OAUTH_REFRESH_UNAVAILABLE"
      | "OAUTH_REAUTHORISATION_REQUIRED"
      | "OAUTH_REFRESH_CONFLICT",
    message: string
  ) {
    super(message)
    this.name = "ProviderOAuthRefreshError"
  }
}

function safeJson(text: string): Record<string, unknown> {
  if (!text || Buffer.byteLength(text, "utf8") > 64 * 1024) return {}
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function boundedSecret(value: unknown) {
  return typeof value === "string" &&
    value.trim() === value &&
    value.length > 0 &&
    Buffer.byteLength(value, "utf8") <= 32 * 1024 &&
    !/[\u0000-\u001f\u007f]/.test(value)
    ? value
    : null
}

export function providerOAuthCredentialNeedsRefresh(input: {
  accessTokenExpiresAt: string | undefined
  now: Date
}) {
  const expiresAt = input.accessTokenExpiresAt
    ? Date.parse(input.accessTokenExpiresAt)
    : Number.NaN
  return (
    !Number.isFinite(expiresAt) ||
    expiresAt <= input.now.getTime() + PROVIDER_OAUTH_REFRESH_SKEW_MS
  )
}

export function parseSumUpOAuthRefreshResponse(input: {
  value: unknown
  previousRefreshToken: string
  now: Date
}) {
  const value =
    input.value && typeof input.value === "object" && !Array.isArray(input.value)
      ? (input.value as Record<string, unknown>)
      : {}
  const accessToken = boundedSecret(value.access_token)
  const refreshToken =
    boundedSecret(value.refresh_token) || input.previousRefreshToken
  const tokenType = boundedSecret(value.token_type) || "Bearer"
  const expiresIn =
    typeof value.expires_in === "number" ? value.expires_in : Number.NaN
  if (
    !accessToken ||
    !refreshToken ||
    tokenType.toLowerCase() !== "bearer" ||
    !Number.isSafeInteger(expiresIn) ||
    expiresIn < 60 ||
    expiresIn > 86_400
  ) {
    throw new ProviderOAuthRefreshError(
      "OAUTH_REFRESH_UNAVAILABLE",
      "SumUp returned an invalid OAuth refresh response."
    )
  }
  return Object.freeze({
    accessToken,
    refreshToken,
    tokenType: "Bearer",
    accessTokenExpiresAt: new Date(
      input.now.getTime() + expiresIn * 1000
    ).toISOString(),
  })
}

export function parseSquareOAuthRefreshResponse(input: {
  value: unknown
  previousRefreshToken: string
  now: Date
}) {
  const value =
    input.value && typeof input.value === "object" && !Array.isArray(input.value)
      ? (input.value as Record<string, unknown>)
      : {}
  const accessToken = boundedSecret(value.access_token)
  const refreshToken =
    boundedSecret(value.refresh_token) || input.previousRefreshToken
  const tokenType = boundedSecret(value.token_type) || "bearer"
  const rawExpiresAt = boundedSecret(value.expires_at)
  const expiresAt = rawExpiresAt ? new Date(rawExpiresAt) : null
  const rawRefreshExpiresAt = boundedSecret(value.refresh_token_expires_at)
  const refreshTokenExpiresAt = rawRefreshExpiresAt
    ? new Date(rawRefreshExpiresAt)
    : null
  if (
    !accessToken ||
    !refreshToken ||
    tokenType.toLowerCase() !== "bearer" ||
    !expiresAt ||
    !Number.isFinite(expiresAt.getTime()) ||
    expiresAt.getTime() <= input.now.getTime() + 60_000 ||
    expiresAt.getTime() > input.now.getTime() + 35 * 24 * 60 * 60 * 1000 ||
    (refreshTokenExpiresAt &&
      (!Number.isFinite(refreshTokenExpiresAt.getTime()) ||
        refreshTokenExpiresAt <= input.now))
  ) {
    throw new ProviderOAuthRefreshError(
      "OAUTH_REFRESH_UNAVAILABLE",
      "Square returned an invalid OAuth refresh response."
    )
  }
  return Object.freeze({
    accessToken,
    refreshToken,
    tokenType: "Bearer",
    accessTokenExpiresAt: expiresAt.toISOString(),
    refreshTokenExpiresAt: refreshTokenExpiresAt?.toISOString() || null,
  })
}

function requireSumUpRefreshSecrets(payload: PaymentProviderCredentialPayload) {
  const clientId = boundedSecret(payload.secrets.clientId)
  const clientSecret = boundedSecret(payload.secrets.clientSecret)
  const refreshToken = boundedSecret(payload.secrets.refreshToken)
  if (!clientId || !clientSecret || !refreshToken) {
    throw new ProviderOAuthRefreshError(
      "OAUTH_REAUTHORISATION_REQUIRED",
      "SumUp OAuth credentials must be authorised again."
    )
  }
  return { clientId, clientSecret, refreshToken }
}

async function releaseRefreshLease(
  database: PrismaClient,
  input: {
    credentialVersionId: string
    leaseOwner: string
    failedAt?: Date
    failureCode?: string
  }
) {
  await database.paymentProviderCredentialVersion.updateMany({
    where: {
      id: input.credentialVersionId,
      oauthRefreshLeaseOwner: input.leaseOwner,
    },
    data: {
      oauthRefreshLeaseOwner: null,
      oauthRefreshLeaseExpiresAt: null,
      oauthRefreshFailedAt: input.failedAt || null,
      oauthRefreshFailureCode: input.failureCode || null,
    },
  })
}

export async function refreshSumUpOAuthCredential(input: {
  database: PrismaClient
  vault: ProviderCredentialVaultPort
  credentialVersion: {
    id: string
    providerAccountId: string
    credentialRef: string
    status: PaymentProviderCredentialStatus
  }
  payload: PaymentProviderCredentialPayload
  environment: "SANDBOX" | "LIVE"
  now: Date
  http?: OAuthRefreshHttpClient
}) {
  if (
    input.payload.provider !== "SUMUP" ||
    input.payload.authScheme !== "OAUTH2" ||
    input.payload.environment !== input.environment
  ) {
    throw new ProviderOAuthRefreshError(
      "OAUTH_REFRESH_CONFLICT",
      "The OAuth credential does not match this SumUp account."
    )
  }
  if (
    !providerOAuthCredentialNeedsRefresh({
      accessTokenExpiresAt: input.payload.secrets.accessTokenExpiresAt,
      now: input.now,
    })
  ) {
    return input.payload
  }

  const leaseOwner = randomUUID()
  const leaseExpiresAt = new Date(
    input.now.getTime() + PROVIDER_OAUTH_REFRESH_LEASE_MS
  )
  const claimed = await input.database.paymentProviderCredentialVersion.updateMany({
    where: {
      id: input.credentialVersion.id,
      providerAccountId: input.credentialVersion.providerAccountId,
      status: input.credentialVersion.status,
      credentialRef: input.credentialVersion.credentialRef,
      OR: [
        { oauthRefreshLeaseOwner: null },
        { oauthRefreshLeaseExpiresAt: { lte: input.now } },
      ],
    },
    data: {
      oauthRefreshLeaseOwner: leaseOwner,
      oauthRefreshLeaseExpiresAt: leaseExpiresAt,
    },
  })
  if (claimed.count !== 1) {
    const latest = await input.vault.read(input.credentialVersion.credentialRef, {
      provider: "SUMUP",
      environment: input.environment,
      authScheme: "OAUTH2",
    })
    if (
      !providerOAuthCredentialNeedsRefresh({
        accessTokenExpiresAt: latest.secrets.accessTokenExpiresAt,
        now: input.now,
      })
    ) {
      return latest
    }
    throw new ProviderOAuthRefreshError(
      "OAUTH_REFRESH_CONFLICT",
      "SumUp OAuth credentials are already being refreshed."
    )
  }

  let latest = input.payload
  try {
    latest = await input.vault.read(input.credentialVersion.credentialRef, {
      provider: "SUMUP",
      environment: input.environment,
      authScheme: "OAUTH2",
    })
    if (
      !providerOAuthCredentialNeedsRefresh({
        accessTokenExpiresAt: latest.secrets.accessTokenExpiresAt,
        now: input.now,
      })
    ) {
      const expiresAt = new Date(latest.secrets.accessTokenExpiresAt!)
      const released =
        await input.database.paymentProviderCredentialVersion.updateMany({
          where: {
            id: input.credentialVersion.id,
            oauthRefreshLeaseOwner: leaseOwner,
          },
          data: {
            expiresAt,
            oauthRefreshLeaseOwner: null,
            oauthRefreshLeaseExpiresAt: null,
            oauthRefreshedAt: input.now,
            oauthRefreshFailedAt: null,
            oauthRefreshFailureCode: null,
          },
        })
      if (released.count !== 1) {
        throw new ProviderOAuthRefreshError(
          "OAUTH_REFRESH_CONFLICT",
          "SumUp OAuth refresh ownership changed before completion."
        )
      }
      return latest
    }

    const secrets = requireSumUpRefreshSecrets(latest)
    if (
      latest.secrets.refreshTokenExpiresAt &&
      Date.parse(latest.secrets.refreshTokenExpiresAt) <= input.now.getTime()
    ) {
      throw new ProviderOAuthRefreshError(
        "OAUTH_REAUTHORISATION_REQUIRED",
        "SumUp OAuth credentials must be authorised again."
      )
    }
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: secrets.refreshToken,
      client_id: secrets.clientId,
      client_secret: secrets.clientSecret,
    }).toString()
    const response = await (input.http || defaultOAuthRefreshHttpClient)(
      "https://api.sumup.com/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      }
    )
    const responseValue = safeJson(await response.text())
    if (!response.ok) {
      const terminal =
        response.status === 400 && responseValue.error === "invalid_grant"
      throw new ProviderOAuthRefreshError(
        terminal
          ? "OAUTH_REAUTHORISATION_REQUIRED"
          : "OAUTH_REFRESH_UNAVAILABLE",
        terminal
          ? "SumUp OAuth credentials must be authorised again."
          : "SumUp OAuth credentials could not be refreshed."
      )
    }
    const refreshed = parseSumUpOAuthRefreshResponse({
      value: responseValue,
      previousRefreshToken: secrets.refreshToken,
      now: input.now,
    })
    const replacement: PaymentProviderCredentialPayload = {
      ...latest,
      secrets: {
        ...latest.secrets,
        accessToken: refreshed.accessToken,
        accessTokenExpiresAt: refreshed.accessTokenExpiresAt,
        refreshToken: refreshed.refreshToken,
        tokenType: refreshed.tokenType,
      },
    }
    await input.vault.refreshOAuthCredentials({
      credentialRef: input.credentialVersion.credentialRef,
      replacement,
    })
    const persisted =
      await input.database.paymentProviderCredentialVersion.updateMany({
        where: {
          id: input.credentialVersion.id,
          providerAccountId: input.credentialVersion.providerAccountId,
          credentialRef: input.credentialVersion.credentialRef,
          oauthRefreshLeaseOwner: leaseOwner,
        },
        data: {
          expiresAt: new Date(refreshed.accessTokenExpiresAt),
          oauthRefreshLeaseOwner: null,
          oauthRefreshLeaseExpiresAt: null,
          oauthRefreshedAt: input.now,
          oauthRefreshFailedAt: null,
          oauthRefreshFailureCode: null,
        },
      })
    if (persisted.count !== 1) {
      throw new ProviderOAuthRefreshError(
        "OAUTH_REFRESH_CONFLICT",
        "SumUp OAuth refresh ownership changed before completion."
      )
    }
    return replacement
  } catch (error) {
    const refreshError =
      error instanceof ProviderOAuthRefreshError
        ? error
        : new ProviderOAuthRefreshError(
            "OAUTH_REFRESH_UNAVAILABLE",
            "SumUp OAuth credentials could not be refreshed."
          )
    if (refreshError.code === "OAUTH_REAUTHORISATION_REQUIRED") {
      await input.database.$transaction(async (tx) => {
        const expired = await tx.paymentProviderCredentialVersion.updateMany({
          where: {
            id: input.credentialVersion.id,
            providerAccountId: input.credentialVersion.providerAccountId,
            credentialRef: input.credentialVersion.credentialRef,
            oauthRefreshLeaseOwner: leaseOwner,
          },
          data: {
            status: "EXPIRED",
            oauthRefreshLeaseOwner: null,
            oauthRefreshLeaseExpiresAt: null,
            oauthRefreshFailedAt: input.now,
            oauthRefreshFailureCode: refreshError.code,
          },
        })
        if (expired.count === 1 && input.credentialVersion.status === "ACTIVE") {
          await tx.paymentProviderAccount.updateMany({
            where: {
              id: input.credentialVersion.providerAccountId,
              status: { in: ["ACTIVE", "VERIFYING"] },
            },
            data: { status: "RESTRICTED", acceptsNewPayments: false },
          })
        }
      })
    } else {
      await releaseRefreshLease(input.database, {
        credentialVersionId: input.credentialVersion.id,
        leaseOwner,
        failedAt: input.now,
        failureCode: refreshError.code,
      })
    }
    throw refreshError
  }
}

export async function refreshSquareOAuthCredential(input: {
  database: PrismaClient
  vault: ProviderCredentialVaultPort
  credentialVersion: {
    id: string
    providerAccountId: string
    credentialRef: string
    status: import("@prisma/client").PaymentProviderCredentialStatus
  }
  payload: PaymentProviderCredentialPayload
  environment: "SANDBOX" | "LIVE"
  now: Date
  http?: OAuthRefreshHttpClient
}) {
  if (
    input.payload.provider !== "SQUARE" ||
    input.payload.authScheme !== "OAUTH2" ||
    input.payload.environment !== input.environment
  ) {
    throw new ProviderOAuthRefreshError(
      "OAUTH_REFRESH_CONFLICT",
      "The OAuth credential does not match this Square account."
    )
  }
  if (
    !providerOAuthCredentialNeedsRefresh({
      accessTokenExpiresAt: input.payload.secrets.accessTokenExpiresAt,
      now: input.now,
    })
  ) {
    return input.payload
  }
  const clientId = boundedSecret(input.payload.secrets.clientId)
  const clientSecret = boundedSecret(input.payload.secrets.clientSecret)
  const refreshToken = boundedSecret(input.payload.secrets.refreshToken)
  if (!clientId || !clientSecret || !refreshToken) {
    throw new ProviderOAuthRefreshError(
      "OAUTH_REAUTHORISATION_REQUIRED",
      "Square OAuth credentials must be authorised again."
    )
  }

  const leaseOwner = randomUUID()
  const leaseExpiresAt = new Date(
    input.now.getTime() + PROVIDER_OAUTH_REFRESH_LEASE_MS
  )
  const claimed = await input.database.paymentProviderCredentialVersion.updateMany({
    where: {
      id: input.credentialVersion.id,
      providerAccountId: input.credentialVersion.providerAccountId,
      status: input.credentialVersion.status,
      credentialRef: input.credentialVersion.credentialRef,
      OR: [
        { oauthRefreshLeaseOwner: null },
        { oauthRefreshLeaseExpiresAt: { lte: input.now } },
      ],
    },
    data: {
      oauthRefreshLeaseOwner: leaseOwner,
      oauthRefreshLeaseExpiresAt: leaseExpiresAt,
    },
  })
  if (claimed.count !== 1) {
    const latest = await input.vault.read(input.credentialVersion.credentialRef, {
      provider: "SQUARE",
      environment: input.environment,
      authScheme: "OAUTH2",
    })
    if (
      !providerOAuthCredentialNeedsRefresh({
        accessTokenExpiresAt: latest.secrets.accessTokenExpiresAt,
        now: input.now,
      })
    ) {
      return latest
    }
    throw new ProviderOAuthRefreshError(
      "OAUTH_REFRESH_CONFLICT",
      "Square OAuth credentials are already being refreshed."
    )
  }

  try {
    const latest = await input.vault.read(input.credentialVersion.credentialRef, {
      provider: "SQUARE",
      environment: input.environment,
      authScheme: "OAUTH2",
    })
    if (
      !providerOAuthCredentialNeedsRefresh({
        accessTokenExpiresAt: latest.secrets.accessTokenExpiresAt,
        now: input.now,
      })
    ) {
      const released =
        await input.database.paymentProviderCredentialVersion.updateMany({
          where: {
            id: input.credentialVersion.id,
            oauthRefreshLeaseOwner: leaseOwner,
          },
          data: {
            expiresAt: new Date(latest.secrets.accessTokenExpiresAt!),
            oauthRefreshLeaseOwner: null,
            oauthRefreshLeaseExpiresAt: null,
            oauthRefreshedAt: input.now,
            oauthRefreshFailedAt: null,
            oauthRefreshFailureCode: null,
          },
        })
      if (released.count !== 1) {
        throw new ProviderOAuthRefreshError(
          "OAUTH_REFRESH_CONFLICT",
          "Square OAuth refresh ownership changed before completion."
        )
      }
      return latest
    }
    const latestClientId = boundedSecret(latest.secrets.clientId)
    const latestClientSecret = boundedSecret(latest.secrets.clientSecret)
    const latestRefreshToken = boundedSecret(latest.secrets.refreshToken)
    if (!latestClientId || !latestClientSecret || !latestRefreshToken) {
      throw new ProviderOAuthRefreshError(
        "OAUTH_REAUTHORISATION_REQUIRED",
        "Square OAuth credentials must be authorised again."
      )
    }
    if (
      latest.secrets.refreshTokenExpiresAt &&
      Date.parse(latest.secrets.refreshTokenExpiresAt) <= input.now.getTime()
    ) {
      throw new ProviderOAuthRefreshError(
        "OAUTH_REAUTHORISATION_REQUIRED",
        "Square OAuth credentials must be authorised again."
      )
    }
    const response = await (input.http || defaultOAuthRefreshHttpClient)(
      input.environment === "SANDBOX"
        ? "https://connect.squareupsandbox.com/oauth2/token"
        : "https://connect.squareup.com/oauth2/token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Square-Version": "2026-07-15",
        },
        body: JSON.stringify({
          client_id: latestClientId,
          client_secret: latestClientSecret,
          grant_type: "refresh_token",
          refresh_token: latestRefreshToken,
        }),
      }
    )
    const responseValue = safeJson(await response.text())
    if (!response.ok) {
      const errors = Array.isArray(responseValue.errors)
        ? responseValue.errors.filter(
            (value): value is Record<string, unknown> =>
              Boolean(value) && typeof value === "object" && !Array.isArray(value)
          )
        : []
      const terminal = errors.some((error) =>
        new Set([
          "ACCESS_TOKEN_REVOKED",
          "UNAUTHORIZED",
          "INVALID_GRANT",
        ]).has(String(error.code || "").toUpperCase())
      )
      throw new ProviderOAuthRefreshError(
        terminal
          ? "OAUTH_REAUTHORISATION_REQUIRED"
          : "OAUTH_REFRESH_UNAVAILABLE",
        terminal
          ? "Square OAuth credentials must be authorised again."
          : "Square OAuth credentials could not be refreshed."
      )
    }
    const refreshed = parseSquareOAuthRefreshResponse({
      value: responseValue,
      previousRefreshToken: latestRefreshToken,
      now: input.now,
    })
    const replacement: PaymentProviderCredentialPayload = {
      ...latest,
      secrets: {
        ...latest.secrets,
        accessToken: refreshed.accessToken,
        accessTokenExpiresAt: refreshed.accessTokenExpiresAt,
        refreshToken: refreshed.refreshToken,
        tokenType: refreshed.tokenType,
        ...(refreshed.refreshTokenExpiresAt
          ? { refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt }
          : {}),
      },
    }
    await input.vault.refreshOAuthCredentials({
      credentialRef: input.credentialVersion.credentialRef,
      replacement,
    })
    const persisted =
      await input.database.paymentProviderCredentialVersion.updateMany({
        where: {
          id: input.credentialVersion.id,
          providerAccountId: input.credentialVersion.providerAccountId,
          credentialRef: input.credentialVersion.credentialRef,
          oauthRefreshLeaseOwner: leaseOwner,
        },
        data: {
          expiresAt: new Date(refreshed.accessTokenExpiresAt),
          oauthRefreshLeaseOwner: null,
          oauthRefreshLeaseExpiresAt: null,
          oauthRefreshedAt: input.now,
          oauthRefreshFailedAt: null,
          oauthRefreshFailureCode: null,
        },
      })
    if (persisted.count !== 1) {
      throw new ProviderOAuthRefreshError(
        "OAUTH_REFRESH_CONFLICT",
        "Square OAuth refresh ownership changed before completion."
      )
    }
    return replacement
  } catch (error) {
    const refreshError =
      error instanceof ProviderOAuthRefreshError
        ? error
        : new ProviderOAuthRefreshError(
            "OAUTH_REFRESH_UNAVAILABLE",
            "Square OAuth credentials could not be refreshed."
          )
    if (refreshError.code === "OAUTH_REAUTHORISATION_REQUIRED") {
      await input.database.$transaction(async (tx) => {
        const expired = await tx.paymentProviderCredentialVersion.updateMany({
          where: {
            id: input.credentialVersion.id,
            providerAccountId: input.credentialVersion.providerAccountId,
            credentialRef: input.credentialVersion.credentialRef,
            oauthRefreshLeaseOwner: leaseOwner,
          },
          data: {
            status: "EXPIRED",
            oauthRefreshLeaseOwner: null,
            oauthRefreshLeaseExpiresAt: null,
            oauthRefreshFailedAt: input.now,
            oauthRefreshFailureCode: refreshError.code,
          },
        })
        if (expired.count === 1 && input.credentialVersion.status === "ACTIVE") {
          await tx.paymentProviderAccount.updateMany({
            where: {
              id: input.credentialVersion.providerAccountId,
              status: { in: ["ACTIVE", "VERIFYING"] },
            },
            data: { status: "RESTRICTED", acceptsNewPayments: false },
          })
        }
      })
    } else {
      await releaseRefreshLease(input.database, {
        credentialVersionId: input.credentialVersion.id,
        leaseOwner,
        failedAt: input.now,
        failureCode: refreshError.code,
      })
    }
    throw refreshError
  }
}

export async function refreshPaymentProviderOAuthCredential(
  input: Parameters<typeof refreshSumUpOAuthCredential>[0]
) {
  if (input.payload.provider === "SUMUP") {
    return refreshSumUpOAuthCredential(input)
  }
  if (input.payload.provider === "SQUARE") {
    return refreshSquareOAuthCredential(input)
  }
  throw new ProviderOAuthRefreshError(
    "OAUTH_REFRESH_UNAVAILABLE",
    "Automatic OAuth refresh is not implemented for this provider."
  )
}
