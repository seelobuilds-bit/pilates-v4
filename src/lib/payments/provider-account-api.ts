import { NextResponse, type NextRequest } from "next/server"
import type { OwnerStudioAuthResult } from "@/lib/owner-auth"
import { PaymentCredentialVaultError } from "./credential-vault"
import {
  PaymentProviderAccountError,
  type PaymentProviderAccountService,
  type PublicProviderAccount,
} from "./provider-account-service"

const MAX_REQUEST_BYTES = 128 * 1024
const NO_STORE_HEADERS = { "Cache-Control": "no-store" }

type ProviderAccountApiService = Pick<
  PaymentProviderAccountService,
  "catalog" | "listAccounts" | "create" | "rotate" | "revalidate" | "disable"
>

export type ProviderAccountApiDependencies = Readonly<{
  authorize: () => Promise<OwnerStudioAuthResult>
  service: () => ProviderAccountApiService
  logSafeError?: (event: Readonly<{ operation: string; code: string }>) => void
}>

function iso(value: Date | null) {
  return value?.toISOString() || null
}

export function serializePublicProviderAccount(account: PublicProviderAccount) {
  return {
    id: account.id,
    provider: account.provider,
    environment: account.environment,
    externalMerchantAccountId: account.externalMerchantAccountId,
    label: account.label,
    ownership: account.ownership,
    connectionType: account.connectionType,
    status: account.status,
    acceptsNewPayments: account.acceptsNewPayments,
    defaultCurrency: account.defaultCurrency,
    supportedCurrencies: [...account.supportedCurrencies],
    lastValidatedAt: iso(account.lastValidatedAt),
    lastHealthAt: iso(account.lastHealthAt),
    disabledAt: iso(account.disabledAt),
    createdAt: account.createdAt.toISOString(),
    updatedAt: account.updatedAt.toISOString(),
    credentialVersions: account.credentialVersions.map((credential) => ({
      id: credential.id,
      version: credential.version,
      authScheme: credential.authScheme,
      publicConfig: credential.publicConfig,
      status: credential.status,
      validFrom: credential.validFrom.toISOString(),
      expiresAt: iso(credential.expiresAt),
      revokedAt: iso(credential.revokedAt),
      lastValidatedAt: iso(credential.lastValidatedAt),
      createdAt: credential.createdAt.toISOString(),
    })),
    capabilities: account.capabilities.map((capability) => ({
      capability: capability.capability,
      status: capability.status,
      verifiedAt: iso(capability.verifiedAt),
    })),
  }
}

function safeAccountId(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 100 ||
    /\p{Cc}/u.test(value)
  ) {
    throw new PaymentProviderAccountError("INVALID_INPUT")
  }
  return value.trim()
}

async function readBody(request: NextRequest) {
  const rawLength = request.headers.get("content-length")
  if (rawLength) {
    const length = Number(rawLength)
    if (!Number.isSafeInteger(length) || length < 0 || length > MAX_REQUEST_BYTES) {
      throw new PaymentProviderAccountError("INVALID_INPUT")
    }
  }
  try {
    const body = await request.text()
    if (!body || new TextEncoder().encode(body).byteLength > MAX_REQUEST_BYTES) {
      throw new PaymentProviderAccountError("INVALID_INPUT")
    }
    return JSON.parse(body) as unknown
  } catch {
    throw new PaymentProviderAccountError("INVALID_INPUT")
  }
}

function errorStatus(error: PaymentProviderAccountError) {
  switch (error.code) {
    case "INVALID_INPUT":
      return 400
    case "ACCOUNT_NOT_FOUND":
      return 404
    case "ACCOUNT_CONFLICT":
    case "ACCOUNT_STATE_CONFLICT":
    case "ACCOUNT_DEPENDENCIES_ACTIVE":
      return 409
    case "PROVIDER_NOT_AVAILABLE":
    case "ACCOUNT_VALIDATION_FAILED":
      return 422
    default:
      return 500
  }
}

function safeErrorResponse(
  error: unknown,
  operation: string,
  logSafeError?: ProviderAccountApiDependencies["logSafeError"]
) {
  if (error instanceof PaymentProviderAccountError) {
    logSafeError?.({ operation, code: error.code })
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: errorStatus(error), headers: NO_STORE_HEADERS }
    )
  }
  if (error instanceof PaymentCredentialVaultError) {
    logSafeError?.({ operation, code: error.code })
    const status =
      error.code === "PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE" ||
      error.code === "PAYMENT_CREDENTIAL_BACKEND_FAILURE"
        ? 503
        : 400
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status, headers: NO_STORE_HEADERS }
    )
  }
  logSafeError?.({ operation, code: "INTERNAL_ERROR" })
  return NextResponse.json(
    { error: "The payment provider account request could not be completed.", code: "INTERNAL_ERROR" },
    { status: 500, headers: NO_STORE_HEADERS }
  )
}

async function withOwner(
  dependencies: ProviderAccountApiDependencies,
  operation: string,
  action: (identity: { studioId: string; userId: string }, service: ProviderAccountApiService) => Promise<NextResponse>
) {
  const auth = await dependencies.authorize()
  if ("error" in auth) return auth.error
  try {
    return await action(auth, dependencies.service())
  } catch (error) {
    return safeErrorResponse(error, operation, dependencies.logSafeError)
  }
}

export function createProviderAccountApi(dependencies: ProviderAccountApiDependencies) {
  return {
    catalog: () =>
      withOwner(dependencies, "catalog", async (auth, service) =>
        NextResponse.json(
          { providers: await service.catalog(auth.studioId) },
          { headers: NO_STORE_HEADERS }
        )
      ),

    listAccounts: () =>
      withOwner(dependencies, "list", async (auth, service) =>
        NextResponse.json(
          {
            accounts: (await service.listAccounts(auth.studioId)).map(
              serializePublicProviderAccount
            ),
          },
          { headers: NO_STORE_HEADERS }
        )
      ),

    createAccount: (request: NextRequest) =>
      withOwner(dependencies, "create", async (auth, service) => {
        const account = await service.create(
          auth.studioId,
          auth.userId,
          await readBody(request)
        )
        return NextResponse.json(
          { account: serializePublicProviderAccount(account) },
          { status: 201, headers: NO_STORE_HEADERS }
        )
      }),

    rotateCredentials: (request: NextRequest, accountId: unknown) =>
      withOwner(dependencies, "rotate", async (auth, service) => {
        const account = await service.rotate(
          auth.studioId,
          auth.userId,
          safeAccountId(accountId),
          await readBody(request)
        )
        return NextResponse.json(
          { account: serializePublicProviderAccount(account) },
          { headers: NO_STORE_HEADERS }
        )
      }),

    revalidate: (accountId: unknown) =>
      withOwner(dependencies, "revalidate", async (auth, service) => {
        const account = await service.revalidate(auth.studioId, safeAccountId(accountId))
        return NextResponse.json(
          { account: serializePublicProviderAccount(account) },
          { headers: NO_STORE_HEADERS }
        )
      }),

    disable: (accountId: unknown) =>
      withOwner(dependencies, "disable", async (auth, service) => {
        const account = await service.disable(auth.studioId, safeAccountId(accountId))
        return NextResponse.json(
          { account: serializePublicProviderAccount(account) },
          { headers: NO_STORE_HEADERS }
        )
      }),
  }
}
