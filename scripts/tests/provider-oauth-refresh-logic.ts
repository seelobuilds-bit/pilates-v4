import assert from "node:assert/strict"
import {
  InMemoryPaymentCredentialBackend,
  PaymentProviderCredentialVault,
} from "../../src/lib/payments/credential-vault"
import {
  PROVIDER_OAUTH_REFRESH_SKEW_MS,
  ProviderOAuthRefreshError,
  parseSquareOAuthRefreshResponse,
  parseSumUpOAuthRefreshResponse,
  providerOAuthCredentialNeedsRefresh,
  refreshSquareOAuthCredential,
  refreshSumUpOAuthCredential,
} from "../../src/lib/payments/provider-oauth-refresh"

const now = new Date("2030-01-01T12:00:00.000Z")

assert.equal(
  providerOAuthCredentialNeedsRefresh({
    accessTokenExpiresAt: new Date(
      now.getTime() + PROVIDER_OAUTH_REFRESH_SKEW_MS
    ).toISOString(),
    now,
  }),
  true
)
assert.equal(
  providerOAuthCredentialNeedsRefresh({
    accessTokenExpiresAt: new Date(
      now.getTime() + PROVIDER_OAUTH_REFRESH_SKEW_MS + 1
    ).toISOString(),
    now,
  }),
  false
)
assert.deepEqual(
  parseSumUpOAuthRefreshResponse({
    value: {
      access_token: "new_access",
      token_type: "Bearer",
      expires_in: 3599,
    },
    previousRefreshToken: "old_refresh",
    now,
  }),
  {
    accessToken: "new_access",
    refreshToken: "old_refresh",
    tokenType: "Bearer",
    accessTokenExpiresAt: "2030-01-01T12:59:59.000Z",
  }
)
assert.throws(
  () =>
    parseSumUpOAuthRefreshResponse({
      value: { access_token: "new_access", expires_in: 0 },
      previousRefreshToken: "old_refresh",
      now,
    }),
  ProviderOAuthRefreshError
)
assert.deepEqual(
  parseSquareOAuthRefreshResponse({
    value: {
      access_token: "square_new_access",
      refresh_token: "square_rotated_refresh",
      token_type: "bearer",
      expires_at: "2030-02-01T12:00:00.000Z",
      refresh_token_expires_at: "2030-04-01T12:00:00.000Z",
    },
    previousRefreshToken: "square_old_refresh",
    now,
  }),
  {
    accessToken: "square_new_access",
    refreshToken: "square_rotated_refresh",
    tokenType: "Bearer",
    accessTokenExpiresAt: "2030-02-01T12:00:00.000Z",
    refreshTokenExpiresAt: "2030-04-01T12:00:00.000Z",
  }
)
assert.throws(
  () =>
    parseSquareOAuthRefreshResponse({
      value: {
        access_token: "square_new_access",
        expires_at: "2030-01-01T12:00:30.000Z",
      },
      previousRefreshToken: "square_old_refresh",
      now,
    }),
  ProviderOAuthRefreshError
)

function fakeDatabase() {
  const state = {
    credentialStatus: "ACTIVE",
    leaseOwner: null as string | null,
    leaseExpiresAt: null as Date | null,
    expiresAt: new Date("2030-01-01T11:59:00.000Z"),
    refreshedAt: null as Date | null,
    failedAt: null as Date | null,
    failureCode: null as string | null,
    accountStatus: "ACTIVE",
    acceptsNewPayments: true,
  }
  const credential = {
    updateMany: async ({ where, data }: {
      where: Record<string, unknown>
      data: Record<string, unknown>
    }) => {
      const expectedOwner = where.oauthRefreshLeaseOwner
      if (
        typeof expectedOwner === "string" &&
        state.leaseOwner !== expectedOwner
      ) {
        return { count: 0 }
      }
      if (typeof data.oauthRefreshLeaseOwner === "string") {
        const leaseExpired =
          state.leaseExpiresAt !== null && state.leaseExpiresAt <= now
        if (state.leaseOwner !== null && !leaseExpired) return { count: 0 }
      }
      if ("oauthRefreshLeaseOwner" in data) {
        state.leaseOwner = data.oauthRefreshLeaseOwner as string | null
      }
      if ("oauthRefreshLeaseExpiresAt" in data) {
        state.leaseExpiresAt = data.oauthRefreshLeaseExpiresAt as Date | null
      }
      if ("expiresAt" in data) state.expiresAt = data.expiresAt as Date
      if ("oauthRefreshedAt" in data) {
        state.refreshedAt = data.oauthRefreshedAt as Date | null
      }
      if ("oauthRefreshFailedAt" in data) {
        state.failedAt = data.oauthRefreshFailedAt as Date | null
      }
      if ("oauthRefreshFailureCode" in data) {
        state.failureCode = data.oauthRefreshFailureCode as string | null
      }
      if ("status" in data) state.credentialStatus = data.status as string
      return { count: 1 }
    },
  }
  const account = {
    updateMany: async ({ data }: { data: Record<string, unknown> }) => {
      if ("status" in data) state.accountStatus = data.status as string
      if ("acceptsNewPayments" in data) {
        state.acceptsNewPayments = data.acceptsNewPayments as boolean
      }
      return { count: 1 }
    },
  }
  const database = {
    paymentProviderCredentialVersion: credential,
    paymentProviderAccount: account,
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        paymentProviderCredentialVersion: credential,
        paymentProviderAccount: account,
      }),
  }
  return { database, state }
}

async function storedVault(id: string) {
  const vault = new PaymentProviderCredentialVault(
    new InMemoryPaymentCredentialBackend(() => id)
  )
  const stored = await vault.store({
    schemaVersion: 1,
    provider: "SUMUP",
    environment: "SANDBOX",
    authScheme: "OAUTH2",
    secrets: {
      accessToken: "old_access",
      accessTokenExpiresAt: "2030-01-01T11:59:00.000Z",
      clientId: "sumup_client",
      clientSecret: "sumup_secret",
      refreshToken: "old_refresh",
      tokenType: "Bearer",
    },
  })
  return { vault, stored }
}

async function storedSquareVault(id: string) {
  const vault = new PaymentProviderCredentialVault(
    new InMemoryPaymentCredentialBackend(() => id)
  )
  const stored = await vault.store({
    schemaVersion: 1,
    provider: "SQUARE",
    environment: "SANDBOX",
    authScheme: "OAUTH2",
    secrets: {
      accessToken: "square_old_access",
      accessTokenExpiresAt: "2030-01-01T11:59:00.000Z",
      clientId: "square_client",
      clientSecret: "square_secret",
      refreshToken: "square_old_refresh",
      tokenType: "Bearer",
    },
  })
  return { vault, stored }
}

async function main() {
  const first = await storedVault("00000000-0000-4000-8000-000000000011")
  const successDb = fakeDatabase()
  let refreshCalls = 0
  const refreshed = await refreshSumUpOAuthCredential({
    database: successDb.database as never,
    vault: first.vault,
    credentialVersion: {
      id: "credential_1",
      providerAccountId: "account_1",
      credentialRef: first.stored.credentialRef,
      status: "ACTIVE",
    },
    payload: await first.vault.read(first.stored.credentialRef),
    environment: "SANDBOX",
    now,
    http: async (_url, request) => {
      refreshCalls += 1
      const form = new URLSearchParams(request.body)
      assert.equal(form.get("grant_type"), "refresh_token")
      assert.equal(form.get("client_id"), "sumup_client")
      assert.equal(form.get("client_secret"), "sumup_secret")
      assert.equal(form.get("refresh_token"), "old_refresh")
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: "new_access",
            refresh_token: "rotated_refresh",
            token_type: "Bearer",
            expires_in: 3599,
          }),
      }
    },
  })
  assert.equal(refreshCalls, 1)
  assert.equal(refreshed.secrets.accessToken, "new_access")
  assert.equal(refreshed.secrets.refreshToken, "rotated_refresh")
  assert.equal(
    (await first.vault.read(first.stored.credentialRef)).secrets.refreshToken,
    "rotated_refresh"
  )
  assert.equal(successDb.state.leaseOwner, null)
  assert.equal(successDb.state.refreshedAt?.toISOString(), now.toISOString())

  const second = await storedVault("00000000-0000-4000-8000-000000000012")
  const terminalDb = fakeDatabase()
  const secondPayload = await second.vault.read(second.stored.credentialRef)
  await assert.rejects(
    () =>
      refreshSumUpOAuthCredential({
        database: terminalDb.database as never,
        vault: second.vault,
        credentialVersion: {
          id: "credential_2",
          providerAccountId: "account_2",
          credentialRef: second.stored.credentialRef,
          status: "ACTIVE",
        },
        payload: secondPayload,
        environment: "SANDBOX",
        now,
        http: async () => ({
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ error: "invalid_grant" }),
        }),
      }),
    (error: unknown) =>
      error instanceof ProviderOAuthRefreshError &&
      error.code === "OAUTH_REAUTHORISATION_REQUIRED"
  )
  assert.equal(terminalDb.state.credentialStatus, "EXPIRED")
  assert.equal(terminalDb.state.accountStatus, "RESTRICTED")
  assert.equal(terminalDb.state.acceptsNewPayments, false)
  assert.equal(terminalDb.state.leaseOwner, null)

  const square = await storedSquareVault(
    "00000000-0000-4000-8000-000000000013"
  )
  const squareDb = fakeDatabase()
  let squareRefreshCalls = 0
  const squareRefreshed = await refreshSquareOAuthCredential({
    database: squareDb.database as never,
    vault: square.vault,
    credentialVersion: {
      id: "credential_square_1",
      providerAccountId: "account_square_1",
      credentialRef: square.stored.credentialRef,
      status: "ACTIVE",
    },
    payload: await square.vault.read(square.stored.credentialRef),
    environment: "SANDBOX",
    now,
    http: async (url, request) => {
      squareRefreshCalls += 1
      assert.equal(url, "https://connect.squareupsandbox.com/oauth2/token")
      assert.equal(request.headers["Content-Type"], "application/json")
      assert.deepEqual(JSON.parse(request.body), {
        client_id: "square_client",
        client_secret: "square_secret",
        grant_type: "refresh_token",
        refresh_token: "square_old_refresh",
      })
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: "square_new_access",
            refresh_token: "square_rotated_refresh",
            token_type: "bearer",
            expires_at: "2030-02-01T12:00:00.000Z",
            refresh_token_expires_at: "2030-04-01T12:00:00.000Z",
          }),
      }
    },
  })
  assert.equal(squareRefreshCalls, 1)
  assert.equal(squareRefreshed.secrets.accessToken, "square_new_access")
  assert.equal(squareRefreshed.secrets.refreshToken, "square_rotated_refresh")
  assert.equal(
    (await square.vault.read(square.stored.credentialRef)).secrets.refreshToken,
    "square_rotated_refresh"
  )
  assert.equal(squareDb.state.leaseOwner, null)
  assert.equal(squareDb.state.refreshedAt?.toISOString(), now.toISOString())

  const squareTerminal = await storedSquareVault(
    "00000000-0000-4000-8000-000000000014"
  )
  const squareTerminalDb = fakeDatabase()
  const squareTerminalPayload = await squareTerminal.vault.read(
    squareTerminal.stored.credentialRef
  )
  await assert.rejects(
    () =>
      refreshSquareOAuthCredential({
        database: squareTerminalDb.database as never,
        vault: squareTerminal.vault,
        credentialVersion: {
          id: "credential_square_2",
          providerAccountId: "account_square_2",
          credentialRef: squareTerminal.stored.credentialRef,
          status: "ACTIVE",
        },
        payload: squareTerminalPayload,
        environment: "SANDBOX",
        now,
        http: async () => ({
          ok: false,
          status: 400,
          text: async () =>
            JSON.stringify({ errors: [{ code: "INVALID_GRANT" }] }),
        }),
      }),
    (error: unknown) =>
      error instanceof ProviderOAuthRefreshError &&
      error.code === "OAUTH_REAUTHORISATION_REQUIRED"
  )
  assert.equal(squareTerminalDb.state.credentialStatus, "EXPIRED")
  assert.equal(squareTerminalDb.state.accountStatus, "RESTRICTED")
  assert.equal(squareTerminalDb.state.acceptsNewPayments, false)
  assert.equal(squareTerminalDb.state.leaseOwner, null)
}

void main().then(() =>
  console.log("Square and SumUp OAuth refresh rotates securely and fails closed")
)
