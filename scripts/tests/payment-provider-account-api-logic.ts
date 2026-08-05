import assert from "node:assert/strict"
import { NextRequest, NextResponse } from "next/server"
import { PaymentCredentialVaultError } from "../../src/lib/payments/credential-vault"
import { createProviderAccountApi } from "../../src/lib/payments/provider-account-api"
import {
  PaymentProviderAccountError,
  type PublicProviderAccount,
} from "../../src/lib/payments/provider-account-service"

const secret = "sk_test_must_never_be_returned_or_logged"
const credentialRef = "pcv1:postgres-vault:11111111-1111-4111-8111-111111111111"
const now = new Date("2026-08-04T11:00:00.000Z")

const account = {
  id: "provider-account-1",
  provider: "STRIPE",
  environment: "SANDBOX",
  externalMerchantAccountId: "acct_studio_owned",
  label: "Studio-owned Stripe",
  ownership: "STUDIO_OWNED",
  connectionType: "API_CREDENTIALS",
  status: "ACTIVE",
  acceptsNewPayments: false,
  defaultCurrency: "eur",
  supportedCurrencies: ["eur"],
  lastValidatedAt: now,
  lastHealthAt: now,
  disabledAt: null,
  createdAt: now,
  updatedAt: now,
  credentialVersions: [
    {
      id: "credential-1",
      version: 1,
      authScheme: "API_KEY",
      publicConfig: { publishableKey: "pk_test_studio_owned" },
      status: "ACTIVE",
      validFrom: now,
      expiresAt: null,
      revokedAt: null,
      lastValidatedAt: now,
      createdAt: now,
      credentialRef,
      secretKey: secret,
    },
  ],
  capabilities: [
    { capability: "ACCOUNT_HEALTH", status: "AVAILABLE", verifiedAt: now },
  ],
  credentialRef,
  secretKey: secret,
} as unknown as PublicProviderAccount

function request(body: string, headers: Record<string, string> = {}) {
  return new NextRequest("https://current.test/api/studio/payment-providers/accounts", {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...headers },
  })
}

function service(overrides: Record<string, unknown> = {}) {
  return {
    catalog: async () => [],
    listAccounts: async () => [account],
    create: async () => account,
    rotate: async () => account,
    revalidate: async () => account,
    disable: async () => account,
    ...overrides,
  }
}

async function main() {
  let unauthorizedServiceCalls = 0
  const unauthorizedApi = createProviderAccountApi({
    authorize: async () => ({
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    }),
    service: () => {
      unauthorizedServiceCalls += 1
      return service()
    },
  })
  const unauthorized = await unauthorizedApi.createAccount(request("{}"))
  assert.equal(unauthorized.status, 401)
  assert.equal(unauthorizedServiceCalls, 0)

  const safeLogs: Array<{ operation: string; code: string }> = []
  let createCalls = 0
  const successApi = createProviderAccountApi({
    authorize: async () => ({ studioId: "studio-1", userId: "owner-1" }),
    service: () =>
      service({
        create: async (studioId: string, userId: string, body: unknown) => {
          createCalls += 1
          assert.equal(studioId, "studio-1")
          assert.equal(userId, "owner-1")
          assert.equal(JSON.stringify(body).includes(secret), true)
          return account
        },
      }),
    logSafeError: (event) => safeLogs.push(event),
  })
  const successful = await successApi.createAccount(
    request(JSON.stringify({ credential: { secrets: { secretKey: secret } } }))
  )
  assert.equal(successful.status, 201)
  assert.equal(successful.headers.get("cache-control"), "no-store")
  const successText = await successful.text()
  assert.equal(successText.includes(secret), false)
  assert.equal(successText.includes("credentialRef"), false)
  assert.equal(successText.includes("pcv1:"), false)
  assert.equal(createCalls, 1)

  const listResponse = await successApi.listAccounts()
  const listText = await listResponse.text()
  assert.equal(listText.includes(secret), false)
  assert.equal(listText.includes("credentialRef"), false)

  const malformed = await successApi.createAccount(request("{"))
  assert.equal(malformed.status, 400)
  assert.equal(createCalls, 1)
  const malformedBody = await malformed.json()
  assert.equal(malformedBody.code, "INVALID_INPUT")

  const oversized = await successApi.createAccount(
    request("{}", { "content-length": String(128 * 1024 + 1) })
  )
  assert.equal(oversized.status, 400)
  assert.equal(createCalls, 1)

  const vaultApi = createProviderAccountApi({
    authorize: async () => ({ studioId: "studio-1", userId: "owner-1" }),
    service: () =>
      service({
        create: async () => {
          throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE")
        },
      }),
    logSafeError: (event) => safeLogs.push(event),
  })
  const unavailable = await vaultApi.createAccount(
    request(JSON.stringify({ credential: { secrets: { secretKey: secret } } }))
  )
  assert.equal(unavailable.status, 503)
  const unavailableText = await unavailable.text()
  assert.equal(unavailableText.includes(secret), false)
  assert.equal(unavailableText.includes("credentialRef"), false)
  assert.equal(unavailableText.includes("Secure payment credential storage is unavailable."), true)

  const conflictApi = createProviderAccountApi({
    authorize: async () => ({ studioId: "studio-1", userId: "owner-1" }),
    service: () =>
      service({
        rotate: async () => {
          throw new PaymentProviderAccountError("ACCOUNT_STATE_CONFLICT")
        },
      }),
    logSafeError: (event) => safeLogs.push(event),
  })
  const conflict = await conflictApi.rotateCredentials(request("{}"), "provider-account-1")
  assert.equal(conflict.status, 409)
  assert.equal(JSON.stringify(safeLogs).includes(secret), false)
  assert.equal(JSON.stringify(safeLogs).includes(credentialRef), false)
  assert.deepEqual(safeLogs.at(-1), { operation: "rotate", code: "ACCOUNT_STATE_CONFLICT" })

  const dependenciesApi = createProviderAccountApi({
    authorize: async () => ({ studioId: "studio-1", userId: "owner-1" }),
    service: () =>
      service({
        disable: async () => {
          throw new PaymentProviderAccountError("ACCOUNT_DEPENDENCIES_ACTIVE")
        },
      }),
    logSafeError: (event) => safeLogs.push(event),
  })
  const disableDependencies = await dependenciesApi.disable(
    "provider-account-1"
  )
  assert.equal(disableDependencies.status, 409)
  assert.deepEqual(safeLogs.at(-1), {
    operation: "disable",
    code: "ACCOUNT_DEPENDENCIES_ACTIVE",
  })

  const invalidId = await successApi.revalidate("bad\u0000id")
  assert.equal(invalidId.status, 400)

  console.log("Payment provider account API auth and safety logic passed")
}

void main()
