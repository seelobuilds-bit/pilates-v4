import assert from "node:assert/strict"
import {
  RyftApiError,
  RyftClient,
  RyftProductionWriteDisabledError,
} from "../../src/lib/ryft/client"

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
