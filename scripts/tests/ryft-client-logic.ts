import assert from "node:assert/strict"
import {
  RyftApiError,
  RyftClient,
  RyftProductionWriteDisabledError,
} from "../../src/lib/ryft/client"
import { createHostedRyftPortalAccessLink } from "../../src/lib/ryft/portal-link"

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status || 200,
    headers: { "content-type": "application/json", ...(init.headers || {}) },
  })
}

async function main() {
  const requests: Array<{ url: string; init?: RequestInit }> = []
  const client = new RyftClient({
    secretKey: "sk_sandbox_test",
    baseUrl: "https://sandbox-api.ryftpay.com/v1",
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), init })
      return jsonResponse({
        id: "ps_test",
        amount: 2500,
        currency: "GBP",
        status: "PendingPayment",
        clientSecret: "secret_test",
      })
    }) as typeof fetch,
  })

  await client.paymentSessions.create(
    {
      amount: 2500,
      currency: "GBP",
      customerEmail: "client@example.com",
      metadata: { paymentId: "payment_1" },
    },
    { accountId: "ac_subaccount" }
  )
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, "https://sandbox-api.ryftpay.com/v1/payment-sessions")
  const headers = new Headers(requests[0].init?.headers)
  assert.equal(headers.get("Authorization"), "sk_sandbox_test")
  assert.equal(headers.get("Account"), "ac_subaccount")
  assert.equal(requests[0].init?.method, "POST")

  await client.accountPayoutMethods.list("ac_subaccount")
  assert.equal(
    requests[1].url,
    "https://sandbox-api.ryftpay.com/v1/accounts/ac_subaccount/payout-methods"
  )
  assert.equal(requests[1].init?.method, "GET")

  const registeredPortalRequests: Array<{ url: string; body: unknown }> = []
  const registeredPortalClient = new RyftClient({
    secretKey: "sk_sandbox_test",
    baseUrl: "https://sandbox-api.ryftpay.com/v1",
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      registeredPortalRequests.push({
        url: String(url),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      })
      return jsonResponse({
        url: "https://sandbox-dash.ryftpay.com/signin?atl=test",
        createdTimestamp: 1_720_000_000,
        expiresTimestamp: 1_720_007_200,
      })
    }) as typeof fetch,
  })
  const registeredPortalLink = await createHostedRyftPortalAccessLink({
    client: registeredPortalClient,
    accountId: "ac_registered",
    email: "owner@example.com",
    redirectUrl: "https://preview.example.com/studio/payments/ryft",
  })
  assert.equal(registeredPortalLink.expiresTimestamp, 1_720_007_200)
  assert.equal(registeredPortalLink.mode, "authorize")
  assert.deepEqual(registeredPortalRequests, [
    {
      url: "https://sandbox-api.ryftpay.com/v1/accounts/authorize",
      body: {
        email: "owner@example.com",
        redirectUrl: "https://preview.example.com/studio/payments/ryft",
      },
    },
  ])

  const unregisteredPortalRequests: string[] = []
  const unregisteredPortalClient = new RyftClient({
    secretKey: "sk_sandbox_test",
    baseUrl: "https://sandbox-api.ryftpay.com/v1",
    fetch: (async (url: string | URL | Request) => {
      unregisteredPortalRequests.push(String(url))
      if (unregisteredPortalRequests.length === 1) {
        return jsonResponse(
          { requestId: "req_unregistered", errors: [{ message: "Account not found" }] },
          { status: 404 },
        )
      }
      return jsonResponse({
        url: "https://sandbox-dash.ryftpay.com/register?atl=test",
        createdTimestamp: 1_720_000_000,
        expiresTimestamp: 1_720_007_200,
      })
    }) as typeof fetch,
  })
  await createHostedRyftPortalAccessLink({
    client: unregisteredPortalClient,
    accountId: "ac_unregistered",
    email: "new-owner@example.com",
    redirectUrl: "https://preview.example.com/studio/payments/ryft",
  })
  assert.deepEqual(unregisteredPortalRequests, [
    "https://sandbox-api.ryftpay.com/v1/accounts/authorize",
    "https://sandbox-api.ryftpay.com/v1/account-links",
  ])

  const documentedUnregisteredRequests: string[] = []
  const documentedUnregisteredClient = new RyftClient({
    secretKey: "sk_sandbox_test",
    baseUrl: "https://sandbox-api.ryftpay.com/v1",
    fetch: (async (url: string | URL | Request) => {
      documentedUnregisteredRequests.push(String(url))
      if (documentedUnregisteredRequests.length === 1) {
        return jsonResponse(
          {
            code: "400",
            errors: [{
              code: "not_found",
              message: "The given sub account has not yet been registered - please use /v1/account-links to create a registration link",
            }],
          },
          { status: 400 },
        )
      }
      return jsonResponse({
        url: "https://sandbox-dash.ryftpay.com/register?atl=test",
      })
    }) as typeof fetch,
  })
  const documentedUnregisteredLink = await createHostedRyftPortalAccessLink({
    client: documentedUnregisteredClient,
    accountId: "ac_unregistered",
    email: "new-owner@example.com",
    redirectUrl: "https://preview.example.com/studio/payments/ryft",
  })
  assert.equal(documentedUnregisteredLink.mode, "onboarding")
  assert.equal(documentedUnregisteredLink.expiresTimestamp, null)
  assert.equal(documentedUnregisteredRequests.length, 2)

  let unrelatedBadRequestCount = 0
  const unrelatedBadRequestClient = new RyftClient({
    secretKey: "sk_sandbox_test",
    fetch: (async () => {
      unrelatedBadRequestCount += 1
      return jsonResponse(
        { errors: [{ code: "invalid_request", message: "Invalid redirect URL" }] },
        { status: 400 },
      )
    }) as typeof fetch,
  })
  await assert.rejects(
    () => createHostedRyftPortalAccessLink({
      client: unrelatedBadRequestClient,
      accountId: "ac_registered",
      email: "owner@example.com",
      redirectUrl: "https://preview.example.com/studio/payments/ryft",
    }),
    (error: unknown) => error instanceof RyftApiError && error.status === 400,
  )
  assert.equal(unrelatedBadRequestCount, 1)

  let failedAuthorizationRequests = 0
  const failedAuthorizationClient = new RyftClient({
    secretKey: "sk_sandbox_test",
    fetch: (async () => {
      failedAuthorizationRequests += 1
      return jsonResponse(
        { requestId: "req_failed_auth", errors: [{ message: "Service unavailable" }] },
        { status: 503 },
      )
    }) as typeof fetch,
  })
  await assert.rejects(
    () => createHostedRyftPortalAccessLink({
      client: failedAuthorizationClient,
      accountId: "ac_registered",
      email: "owner@example.com",
      redirectUrl: "https://preview.example.com/studio/payments/ryft",
    }),
    (error: unknown) => error instanceof RyftApiError && error.status === 503,
  )
  assert.equal(
    failedAuthorizationRequests,
    1,
    "provider failures other than the documented 404 must not create an onboarding link",
  )

  let readAttempts = 0
  const delays: number[] = []
  const retryingClient = new RyftClient({
    secretKey: "sk_sandbox_test",
    maxReadRetries: 2,
    random: () => 0,
    sleep: async (delay) => {
      delays.push(delay)
    },
    fetch: (async () => {
      readAttempts += 1
      if (readAttempts === 1) {
        return jsonResponse(
          { requestId: "req_1", code: "rate_limited", errors: [{ message: "Slow down" }] },
          { status: 429, headers: { "retry-after": "0" } }
        )
      }
      return jsonResponse({ id: "ps_test", amount: 2500, currency: "GBP", status: "Captured" })
    }) as typeof fetch,
  })
  const retrieved = await retryingClient.paymentSessions.get("ps_test", {
    accountId: "platform",
  })
  assert.equal(retrieved.status, "Captured")
  assert.equal(readAttempts, 2)
  assert.deepEqual(delays, [0])

  let writeAttempts = 0
  const noWriteRetryClient = new RyftClient({
    secretKey: "sk_sandbox_test",
    maxReadRetries: 8,
    fetch: (async () => {
      writeAttempts += 1
      return jsonResponse(
        {
          requestId: "req_write",
          code: "service_unavailable",
          errors: [{ code: "temporary", message: "Try later" }],
        },
        { status: 503 }
      )
    }) as typeof fetch,
  })
  await assert.rejects(
    () =>
      noWriteRetryClient.customers.create({
        email: "client@example.com",
      }),
    (error: unknown) => {
      assert.ok(error instanceof RyftApiError)
      assert.equal(error.status, 503)
      assert.equal(error.requestId, "req_write")
      assert.equal(error.retryable, true)
      return true
    }
  )
  assert.equal(writeAttempts, 1, "non-idempotent writes must never retry automatically")

  let productionFetches = 0
  const productionClient = new RyftClient({
    secretKey: "sk_live_test",
    environment: "production",
    allowProductionWrites: false,
    fetch: (async () => {
      productionFetches += 1
      return jsonResponse({})
    }) as typeof fetch,
  })
  await assert.rejects(
    () => productionClient.paymentSessions.refund("ps_test", { amount: 100 }),
    RyftProductionWriteDisabledError
  )
  assert.equal(productionFetches, 0)

  await assert.rejects(
    () =>
      client.paymentSessions.create({
        amount: 100,
        currency: "GBP",
        metadata: Object.fromEntries(
          Array.from({ length: 11 }, (_, index) => [`key${index}`, "value"])
        ),
      }),
    /more than 10 entries/
  )

  console.log("Ryft client checks passed")
}

void main()
