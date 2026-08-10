import assert from "node:assert/strict"
import { PrismaPaymentProviderExecutionResolver } from "../../src/lib/payments/provider-execution-resolver"

function account(overrides: Record<string, unknown> = {}) {
  return {
    id: "acct_local",
    studioId: "studio_1",
    provider: "STRIPE",
    environment: "SANDBOX",
    externalMerchantAccountId: "acct_provider",
    ownership: "STUDIO_OWNED",
    connectionType: "API_CREDENTIALS",
    status: "ACTIVE",
    acceptsNewPayments: true,
    credentialVersions: [
      {
        id: "credential_1",
        version: 1,
        authScheme: "API_KEY",
        credentialRef: "pcv1:memory:00000000-0000-4000-8000-000000000001",
        publicConfig: { publishableKey: "pk_test_example" },
        status: "ACTIVE",
        validFrom: new Date("2026-01-01T00:00:00.000Z"),
        expiresAt: null,
        revokedAt: null,
      },
    ],
    capabilities: [{ capability: "PAYMENTS", status: "AVAILABLE" }],
    ...overrides,
  }
}

function resolverFor(
  row: ReturnType<typeof account>,
  payload: {
    authScheme?: string
    secrets?: Record<string, string>
  } = {}
) {
  const adapter = { provider: "STRIPE", capabilities: new Set(["PAYMENTS"]) }
  const reads: unknown[] = []
  const database = {
    paymentProviderAccount: {
      findFirst: async () => row,
    },
  }
  const vault = {
    read: async (reference: unknown, expected: unknown) => {
      reads.push({ reference, expected })
      return {
        authScheme: payload.authScheme || "API_KEY",
        secrets: payload.secrets || { secretKey: "secret" },
      }
    },
  }
  const registry = {
    get: () => adapter,
    requireCapability: () => adapter,
  }
  return {
    resolver: new PrismaPaymentProviderExecutionResolver(
      database as never,
      vault as never,
      registry as never
    ),
    reads,
  }
}

async function main() {
  const active = resolverFor(account())
  const resolved = await active.resolver.resolve({
    providerAccountId: "acct_local",
    expectedStudioId: "studio_1",
    locationId: "location_1",
    purpose: "NEW_PAYMENT",
    requiredCapability: "PAYMENTS",
    now: new Date("2026-08-04T00:00:00.000Z"),
  })
  assert.equal(resolved.context.account.locationId, "location_1")
  assert.equal(resolved.context.credentials.secretKey, "secret")
  assert.equal(active.reads.length, 1)

  const expiredOAuthAccount = account({
    connectionType: "OAUTH",
    credentialVersions: [
      {
        ...account().credentialVersions[0],
        authScheme: "OAUTH2",
        expiresAt: null,
      },
    ],
  })
  await assert.rejects(
    () =>
      resolverFor(expiredOAuthAccount, {
        authScheme: "OAUTH2",
        secrets: {
          accessToken: "expired",
          accessTokenExpiresAt: "2026-08-03T23:59:59.000Z",
        },
      }).resolver.resolve({
        providerAccountId: "acct_local",
        expectedStudioId: "studio_1",
        purpose: "NEW_PAYMENT",
        now: new Date("2026-08-04T00:00:00.000Z"),
      }),
    /OAuth credential has expired/
  )

  const legacyBraintreeOAuth = resolverFor(
    account({
      provider: "PAYPAL_BRAINTREE",
      externalMerchantAccountId: "merchant_eur",
      connectionType: "OAUTH",
      credentialVersions: [
        {
          ...account().credentialVersions[0],
          authScheme: "OAUTH2",
        },
      ],
    }),
    { authScheme: "OAUTH2", secrets: { accessToken: "legacy_oauth" } }
  )
  await assert.rejects(
    () =>
      legacyBraintreeOAuth.resolver.resolve({
        providerAccountId: "acct_local",
        expectedStudioId: "studio_1",
        purpose: "NEW_PAYMENT",
      }),
    /credential type is no longer supported/
  )
  assert.equal(
    legacyBraintreeOAuth.reads.length,
    0,
    "unsupported Braintree OAuth must fail before the credential vault is read"
  )

  await assert.rejects(
    () =>
      resolverFor(account({ status: "DISABLED", acceptsNewPayments: false })).resolver.resolve({
        providerAccountId: "acct_local",
        purpose: "NEW_PAYMENT",
      }),
    /unavailable/
  )

  const historicalCredential = account({
    status: "DISABLED",
    acceptsNewPayments: false,
    credentialVersions: [
      {
        ...account().credentialVersions[0],
        status: "HISTORICAL",
      },
    ],
  })
  const refund = await resolverFor(historicalCredential).resolver.resolve({
    providerAccountId: "acct_local",
    credentialVersionId: "credential_1",
    purpose: "REFUND",
  })
  assert.equal(refund.credentialVersionId, "credential_1")

  await assert.rejects(
    () =>
      resolverFor(account({ ownership: "LEGACY_PLATFORM_MANAGED" })).resolver.resolve({
        providerAccountId: "acct_local",
        purpose: "NEW_PAYMENT",
      }),
    /studio-owned/
  )

  await assert.rejects(
    () =>
      resolverFor(account({ capabilities: [{ capability: "PAYMENTS", status: "PENDING" }] })).resolver.resolve({
        providerAccountId: "acct_local",
        purpose: "NEW_PAYMENT",
        requiredCapability: "PAYMENTS",
      }),
    /has not verified/
  )

  const sumUpRow = account({
    provider: "SUMUP",
    externalMerchantAccountId: "merchant_sumup",
    connectionType: "OAUTH",
    credentialVersions: [
      {
        ...account().credentialVersions[0],
        authScheme: "OAUTH2",
        expiresAt: new Date("2026-08-03T23:59:59.000Z"),
      },
    ],
  })
  const sumUpPayload = {
    schemaVersion: 1 as const,
    provider: "SUMUP" as const,
    environment: "SANDBOX" as const,
    authScheme: "OAUTH2" as const,
    secrets: {
      accessToken: "expired",
      accessTokenExpiresAt: "2026-08-03T23:59:59.000Z",
      clientId: "sumup_client",
      clientSecret: "sumup_secret",
      refreshToken: "sumup_refresh",
    },
  }
  let refreshCalls = 0
  const sumUpResolver = new PrismaPaymentProviderExecutionResolver(
    {
      paymentProviderAccount: { findFirst: async () => sumUpRow },
    } as never,
    { read: async () => sumUpPayload } as never,
    {
      get: () => ({ provider: "SUMUP", capabilities: new Set(["PAYMENTS"]) }),
      requireCapability: () => ({
        provider: "SUMUP",
        capabilities: new Set(["PAYMENTS"]),
      }),
    } as never,
    async (refreshInput) => {
      refreshCalls += 1
      return {
        ...refreshInput.payload,
        secrets: {
          ...refreshInput.payload.secrets,
          accessToken: "refreshed",
          accessTokenExpiresAt: "2026-08-04T01:00:00.000Z",
        },
      }
    }
  )
  const refreshedSumUp = await sumUpResolver.resolve({
    providerAccountId: "acct_local",
    purpose: "NEW_PAYMENT",
    now: new Date("2026-08-04T00:00:00.000Z"),
  })
  assert.equal(refreshCalls, 1)
  assert.equal(refreshedSumUp.context.credentials.accessToken, "refreshed")

  const sumUpApiKeyRow = account({
    provider: "SUMUP",
    externalMerchantAccountId: "merchant_sumup_api_key",
    connectionType: "API_CREDENTIALS",
    credentialVersions: [
      {
        ...account().credentialVersions[0],
        authScheme: "API_KEY",
        expiresAt: null,
      },
    ],
  })
  const sumUpApiKeyResolver = new PrismaPaymentProviderExecutionResolver(
    {
      paymentProviderAccount: { findFirst: async () => sumUpApiKeyRow },
    } as never,
    {
      read: async () => ({
        schemaVersion: 1 as const,
        provider: "SUMUP" as const,
        environment: "SANDBOX" as const,
        authScheme: "API_KEY" as const,
        secrets: { apiKey: "sumup_studio_api_key" },
      }),
    } as never,
    {
      get: () => ({ provider: "SUMUP", capabilities: new Set(["PAYMENTS"]) }),
      requireCapability: () => ({
        provider: "SUMUP",
        capabilities: new Set(["PAYMENTS"]),
      }),
    } as never,
    async () => {
      throw new Error("API-key credentials must never enter OAuth refresh")
    }
  )
  const apiKeySumUp = await sumUpApiKeyResolver.resolve({
    providerAccountId: "acct_local",
    purpose: "NEW_PAYMENT",
    now: new Date("2026-08-04T00:00:00.000Z"),
  })
  assert.equal(apiKeySumUp.context.credentials.apiKey, "sumup_studio_api_key")

  console.log("payment provider execution resolver logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
