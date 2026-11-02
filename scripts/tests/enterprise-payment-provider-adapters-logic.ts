import assert from "node:assert/strict"
import type { ProviderHttpClient, ProviderHttpResponse } from "../../src/lib/payments/adapters/http"
import { SumUpPaymentProviderAdapter } from "../../src/lib/payments/adapters/sumup"
import {
  DefinitiveProviderPaymentFailure,
  DefinitiveProviderRefundFailure,
} from "../../src/lib/payments/provider-errors"
import type { ProviderExecutionContext, ProviderPaymentRequest } from "../../src/lib/payments/provider-types"

class JsonResponse implements ProviderHttpResponse {
  ok: boolean
  headers = { get: (name: string) => name.toLowerCase().includes("request") ? "request_test" : null }

  constructor(readonly status: number, private readonly value: unknown) {
    this.ok = status >= 200 && status < 300
  }

  async text() { return this.value === undefined ? "" : JSON.stringify(this.value) }
}

function context(
  provider: ProviderExecutionContext["account"]["provider"],
  credentials: Record<string, string>,
  externalMerchantAccountId: string,
  publicConfig?: Readonly<Record<string, unknown>>
): ProviderExecutionContext {
  return {
    account: {
      providerAccountId: `account_${provider}`,
      provider,
      accountScopeId: `scope_${provider}`,
      externalMerchantAccountId,
      ownership: "STUDIO_OWNED",
      connectionType: "API_CREDENTIALS",
      credentialRef: "pcv1:memory:72cff2cc-a457-4aec-8873-005962daf6a1",
      credentialVersion: 1,
      publicConfig,
      environment: "SANDBOX",
      studioId: "studio_1",
      locationId: "location_1",
    },
    credentials,
  }
}

const paymentRequest: ProviderPaymentRequest = {
  localPaymentId: "payment_local_1",
  amountMinor: 2599,
  currency: "EUR",
  idempotencyKey: "current:payment:1",
  description: "Studio membership",
  customerId: "client_current_1",
  paymentMethodId: "stored_method_1",
  mandateId: "current_mandate_1",
  storedCredentialUsage: "RECURRING",
  returnUrl: "https://current.test/payments/return",
  cancelUrl: "https://current.test/payments/cancel",
  metadata: { localPaymentId: "payment_local_1" },
}

async function sumupTests() {
  const calls: Array<{ url: string; method: string; authorization?: string; body?: Record<string, unknown> }> = []
  const ctx = context(
    "SUMUP",
    { apiKey: "sumup_studio_api_key" },
    "MH4H92C7",
    {
      recurringPaymentsCertified: false,
      merchantCountry: "IE",
      googlePayMerchantId: "123456789012345678",
      googlePayMerchantName: "Test Pilates Studio",
    }
  )
  const checkout = {
    checkout_reference: "current:payment:1", amount: 25.99, currency: "EUR", merchant_code: "MH4H92C7",
    id: "checkout_1", status: "PENDING", date: "2026-08-04T12:00:00Z",
    valid_until: "2026-08-04T13:00:00Z", hosted_checkout_url: "https://checkout.sumup.com/pay/checkout_1",
    customer_id: "client_current_1",
  }
  const processed = {
    ...checkout, status: "PAID", hosted_checkout_url: undefined, transaction_id: "transaction_1",
    payment_instrument: { token: "token_1" }, mandate: { status: "active", merchant_code: "MH4H92C7" },
    transactions: [{ id: "transaction_1", transaction_code: "TXN1", amount: 25.99, currency: "EUR", status: "SUCCESSFUL" }],
  }
  const transaction = {
    id: "transaction_1", transaction_code: "TXN1", amount: 25.99, currency: "EUR",
    timestamp: "2026-08-04T12:05:00Z", status: "SUCCESSFUL", simple_status: "SUCCESSFUL",
    merchant_code: "MH4H92C7", payment_type: "ECOM",
  }
  let createCount = 0
  let refundPosted = false
  let refundPostCount = 0
  let refundObservationReads = 0
  let instrumentActive = true
  let setupCreateCount = 0
  let setupFingerprint = ""
  const createdCheckouts = new Map<string, Record<string, unknown>>()
  const http: ProviderHttpClient = async (url, init) => {
    const headers = init.headers as Record<string, string>
    calls.push({ url, method: init.method, authorization: headers.Authorization, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.endsWith("/v1/merchants/MH4H92C7")) return new JsonResponse(200, {
      merchant_code: "MH4H92C7", default_currency: "EUR", sandbox: true,
      company: { name: "SumUp Studio", address: { country: "IE" } },
    })
    if (url.includes("/v0.1/checkouts?checkout_reference=") && init.method === "GET") {
      const reference = new URL(url).searchParams.get("checkout_reference") || ""
      const existing = createdCheckouts.get(reference)
      return new JsonResponse(200, existing ? [existing] : [])
    }
    if (url.endsWith("/v0.1/checkouts") && init.method === "POST") {
      const body = init.body ? JSON.parse(init.body) : {}
      if (body.purpose === "SETUP_RECURRING_PAYMENT") {
        assert.ok(body.checkout_reference.length <= 48, "SumUp setup references must fit the widget-tested limit")
        setupCreateCount += 1
        setupFingerprint = body.checkout_reference
        const created = {
          id: "checkout_setup", checkout_reference: setupFingerprint, status: "PENDING",
          amount: 1, currency: "EUR", merchant_code: "MH4H92C7",
          customer_id: "client_current_1", purpose: "SETUP_RECURRING_PAYMENT",
        }
        createdCheckouts.set(body.checkout_reference, created)
        return new JsonResponse(201, created)
      }
      createCount += 1
      const created = createCount === 1
        ? checkout
        : { ...checkout, id: "checkout_2", hosted_checkout_url: undefined }
      createdCheckouts.set(body.checkout_reference, { ...created, purpose: "CHECKOUT" })
      return new JsonResponse(201, created)
    }
    if (url.endsWith("/v0.1/checkouts/checkout_2") && init.method === "PUT") return new JsonResponse(200, { ...processed, id: "checkout_2" })
    if (url.endsWith("/v0.1/checkouts/checkout_1") && init.method === "GET") return new JsonResponse(200, processed)
    if (url.endsWith("/v0.1/checkouts/checkout_setup") && init.method === "GET") return new JsonResponse(200, {
      ...processed,
      id: "checkout_setup",
      checkout_reference: setupFingerprint,
      amount: 1,
      merchant_code: "MH4H92C7",
      customer_id: "client_current_1",
      purpose: "SETUP_RECURRING_PAYMENT",
    })
    if (url.endsWith("/v0.1/me/refund/transaction_1") && init.method === "POST") {
      refundPosted = true
      refundPostCount += 1
      return new JsonResponse(204, undefined)
    }
    if (url.endsWith("/v0.1/customers") && init.method === "POST") return new JsonResponse(201, {
      customer_id: "client_current_1", personal_details: { email: "member@test.ie" },
    })
    if (url.endsWith("/payment-instruments") && init.method === "GET") return new JsonResponse(200, [{
      token: "token_1", active: instrumentActive,
      card: { type: "VISA", last_4_digits: "1111" }, mandate: { status: "active", merchant_code: "MH4H92C7" },
    }])
    if (url.includes("/payment-instruments/") && init.method === "DELETE") return new JsonResponse(204, undefined)
    if (url.includes("/transactions?id=transaction_1")) return new JsonResponse(200, {
      ...transaction,
      transaction_events: refundPosted ? [{
        id: "refund_event_1", event_type: "REFUND", status: "SUCCESSFUL", amount: 5,
        timestamp: "2026-08-04T12:10:00Z",
      }] : [],
    })
    if (url.includes("/transactions/history?") && url.includes("transaction_code=TXN1")) {
      if (refundPosted) refundObservationReads += 1
      return new JsonResponse(200, refundPosted && refundObservationReads > 1 ? [{
        id: "refund_event_1", transaction_id: "transaction_1", transaction_code: "TXN1",
        type: "REFUND", status: "REFUNDED", amount: 5, currency: "EUR",
        timestamp: "2026-08-04T12:10:00Z",
      }] : [])
    }
    if (url.includes("/v2.1/merchants/MH4H92C7/transactions")) return new JsonResponse(200, [transaction])
    throw new Error(`Unexpected SumUp request ${init.method} ${url}`)
  }
  const adapter = new SumUpPaymentProviderAdapter(http, () => "https://current.test")
  assert.equal("hostedCheckoutCanSavePaymentMethod" in adapter, false)
  const approvalPendingHealth = await adapter.inspectAccount(ctx)
  assert.equal(approvalPendingHealth.merchantId, "MH4H92C7")
  assert.equal(approvalPendingHealth.capabilities.includes("PAYMENTS"), true)
  assert.equal(approvalPendingHealth.capabilities.includes("FULL_REFUNDS"), true)
  assert.equal(approvalPendingHealth.capabilities.includes("SAVED_PAYMENT_METHODS"), false)
  assert.equal(approvalPendingHealth.capabilities.includes("OFF_SESSION_PAYMENTS"), false)
  assert.match(approvalPendingHealth.problems.join(" "), /support approval.*off-session charge/i)
  const certifiedCtx = context(
      "SUMUP",
      { apiKey: "sumup_studio_api_key" },
      "MH4H92C7",
      { recurringPaymentsCertified: true }
    )
  const recurringCertifiedHealth = await adapter.inspectAccount(certifiedCtx)
  assert.equal(recurringCertifiedHealth.capabilities.includes("SAVED_PAYMENT_METHODS"), true)
  assert.equal(recurringCertifiedHealth.capabilities.includes("OFF_SESSION_PAYMENTS"), true)
  assert.equal(recurringCertifiedHealth.problems.length, 0)
  assert.equal(calls.at(-1)?.authorization, "Bearer sumup_studio_api_key")
  assert.equal((await adapter.inspectAccount(
    context("SUMUP", { accessToken: "sumup_merchant_user_access_token" }, "MH4H92C7")
  )).merchantId, "MH4H92C7")
  assert.equal(calls.at(-1)?.authorization, "Bearer sumup_merchant_user_access_token")
  const wrongEnvironmentAdapter = new SumUpPaymentProviderAdapter(async () => new JsonResponse(200, {
    merchant_code: "MH4H92C7", default_currency: "EUR", sandbox: false,
  }))
  await assert.rejects(
    () => wrongEnvironmentAdapter.inspectAccount(ctx),
    /does not match the configured Sandbox or Live environment/
  )
  const hosted = await adapter.createCheckoutSession(ctx, paymentRequest)
  assert.equal(hosted.presentation.kind, "HOSTED_REDIRECT")
  const hostedCall = calls.find((call) => call.url.endsWith("/checkouts") && call.body?.hosted_checkout)!
  assert.deepEqual(hostedCall.body?.hosted_checkout, { enabled: true })
  assert.equal(hostedCall.body?.amount, 25.99)
  assert.equal(hostedCall.body?.return_url, "https://current.test/api/payments/webhooks/SUMUP/account_SUMUP")
  const hostedRetry = await adapter.createCheckoutSession(ctx, paymentRequest)
  assert.equal(hostedRetry.providerPaymentId, hosted.providerPaymentId)
  assert.equal(createCount, 1, "SumUp checkout retries must reuse the unique checkout reference")
  const embedded = await adapter.createCheckoutSession(ctx, {
    ...paymentRequest,
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(embedded.providerPaymentId, hosted.providerPaymentId)
  assert.equal(embedded.presentation.kind, "EMBEDDED_WEB")
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB" ? embedded.presentation.sdk : null,
    "SUMUP"
  )
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB" ? embedded.presentation.sessionId : null,
    "checkout_1"
  )
  assert.deepEqual(
    embedded.presentation.kind === "EMBEDDED_WEB"
      ? embedded.presentation.providerConfig
      : null,
    {
      currency: "EUR",
      amountMinor: 2599,
      environment: "SANDBOX",
      merchantCountry: "IE",
      googlePayMerchantId: "123456789012345678",
      googlePayMerchantName: "Test Pilates Studio",
    }
  )
  assert.equal(createCount, 1, "switching the same SumUp checkout to its widget must not create a second charge")
  await assert.rejects(
    () => adapter.createCheckoutSession(ctx, {
      ...paymentRequest,
      customerId: "client_current_1",
      savePaymentMethod: true,
    }),
    /blocked until the studio account is approved and certified/
  )

  const customer = await adapter.createCustomer(ctx, {
    localClientId: "client_current_1", idempotencyKey: "customer:1", email: "member@test.ie",
    firstName: "Current", lastName: "Member", metadata: {},
  })
  assert.equal(customer.providerCustomerId, "client_current_1")
  const methods = await adapter.listPaymentMethods(ctx, "client_current_1")
  assert.equal(methods[0].last4, "1111")
  assert.equal(methods[0].customerInitiatedReusable, false)
  const certifiedMethods = await adapter.listPaymentMethods(
    certifiedCtx,
    "client_current_1"
  )
  assert.equal(certifiedMethods[0].customerInitiatedReusable, true)
  const customerReuse = await adapter.completeCustomerInitiatedSavedPayment(
    certifiedCtx,
    "checkout:checkout_1",
    {
      ...paymentRequest,
      paymentMethodId: certifiedMethods[0].providerPaymentMethodId,
      mandateId: null,
      storedCredentialUsage: null,
    }
  )
  assert.equal(customerReuse.status, "SUCCEEDED")
  assert.equal(
    customerReuse.paymentMethodId,
    certifiedMethods[0].providerPaymentMethodId
  )
  await assert.rejects(
    () => adapter.completeCustomerInitiatedSavedPayment(
      ctx,
      "checkout:checkout_1",
      {
        ...paymentRequest,
        paymentMethodId: methods[0].providerPaymentMethodId,
        mandateId: null,
        storedCredentialUsage: null,
      }
    ),
    /approved and certified/
  )
  instrumentActive = false
  const disabledMethods = await adapter.listPaymentMethods(ctx, "client_current_1")
  assert.equal(disabledMethods[0].reusable, false)
  assert.equal(disabledMethods[0].status, "INACTIVE")
  instrumentActive = true
  const charged = await adapter.chargeSavedPaymentMethod(ctx, {
    ...paymentRequest,
    localPaymentId: "payment_local_saved_1",
    idempotencyKey: "current:payment:saved:1",
    paymentMethodId: methods[0].providerPaymentMethodId,
  })
  assert.equal(charged.providerChargeId, "transaction_1")
  const processCall = calls.find((call) => call.method === "PUT")!
  assert.equal(processCall.body?.token, "token_1")
  const recoveredDeclineAdapter = new SumUpPaymentProviderAdapter(async (url, init) => {
    if (url.includes("/v0.1/checkouts?checkout_reference=") && init.method === "GET") {
      return new JsonResponse(200, [])
    }
    if (url.endsWith("/v0.1/checkouts") && init.method === "POST") {
      return new JsonResponse(201, {
        ...checkout,
        id: "checkout_recovered_decline",
        checkout_reference: "current:payment:sumup:declined",
      })
    }
    if (url.endsWith("/v0.1/checkouts/checkout_recovered_decline") && init.method === "PUT") {
      return new JsonResponse(402, {
        error_code: "INSUFFICIENT_FUNDS",
        message: "The card has insufficient funds.",
      })
    }
    if (url.endsWith("/v0.1/checkouts/checkout_recovered_decline") && init.method === "GET") {
      return new JsonResponse(200, {
        ...checkout,
        id: "checkout_recovered_decline",
        checkout_reference: "current:payment:sumup:declined",
        status: "FAILED",
        failure_code: "INSUFFICIENT_FUNDS",
        failure_message: "The card has insufficient funds.",
      })
    }
    throw new Error(`Unexpected SumUp recovery request ${init.method} ${url}`)
  }, () => "https://current.test", [])
  const recoveredDecline = await recoveredDeclineAdapter.chargeSavedPaymentMethod(ctx, {
    ...paymentRequest,
    localPaymentId: "payment_local_sumup_declined",
    idempotencyKey: "current:payment:sumup:declined",
    paymentMethodId: methods[0].providerPaymentMethodId,
  })
  assert.equal(recoveredDecline.status, "FAILED")
  assert.equal(recoveredDecline.failureCode, "INSUFFICIENT_FUNDS")
  const rejectedBeforeCheckoutAdapter = new SumUpPaymentProviderAdapter(async (url, init) => {
    if (url.includes("/v0.1/checkouts?checkout_reference=") && init.method === "GET") {
      return new JsonResponse(200, [])
    }
    if (url.endsWith("/v0.1/checkouts") && init.method === "POST") {
      return new JsonResponse(422, {
        error_code: "INVALID_CARD",
        message: "The saved card cannot be used.",
      })
    }
    throw new Error(`Unexpected rejected SumUp request ${init.method} ${url}`)
  }, () => "https://current.test")
  await assert.rejects(
    () => rejectedBeforeCheckoutAdapter.chargeSavedPaymentMethod(ctx, {
      ...paymentRequest,
      localPaymentId: "payment_local_sumup_rejected",
      idempotencyKey: "current:payment:sumup:rejected",
      paymentMethodId: methods[0].providerPaymentMethodId,
    }),
    (error: unknown) => {
      assert.ok(error instanceof DefinitiveProviderPaymentFailure)
      assert.equal(error.failureCode, "INVALID_CARD")
      return true
    }
  )
  await adapter.deletePaymentMethod(ctx, methods[0].providerPaymentMethodId)

  const setup = await adapter.createPaymentMethodSetup(ctx, {
    localClientId: "client_current_1", providerCustomerId: "client_current_1",
    currency: "EUR", usage: "RECURRING", returnUrl: "https://current.test/account",
    idempotencyKey: "setup:sumup:1", consentVersion: 1,
    consentTextHash: "a".repeat(64), metadata: { localClientId: "client_current_1" },
  })
  assert.equal(setup.providerSetupId, "checkout:checkout_setup")
  assert.equal(setup.presentation?.kind, "EMBEDDED_WEB")
  const retriedSetup = await adapter.createPaymentMethodSetup(ctx, {
    localClientId: "client_current_1", providerCustomerId: "client_current_1",
    currency: "EUR", usage: "RECURRING", returnUrl: "https://current.test/account",
    idempotencyKey: "setup:sumup:1", consentVersion: 1,
    consentTextHash: "a".repeat(64), metadata: { localClientId: "client_current_1" },
  })
  assert.equal(retriedSetup.providerSetupId, setup.providerSetupId)
  assert.equal(setupCreateCount, 1, "SumUp recurring-setup retries must reuse the unique checkout reference")
  const verifiedSetup = await adapter.retrievePaymentMethodSetup(ctx, setup.providerSetupId)
  assert.equal(verifiedSetup.status, "SUCCEEDED")
  assert.equal(verifiedSetup.providerMandateId, "token_1")
  assert.equal(verifiedSetup.paymentMethod?.last4, "1111")

  const refund = await adapter.createRefund(ctx, {
    localPaymentId: "payment_local_1", providerPaymentId: "checkout:checkout_1", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:sumup:1", metadata: {},
  })
  assert.equal(refund.status, "SUCCEEDED")
  assert.equal(refund.providerRefundId, "refund_event_1")
  assert.equal(refundObservationReads, 2, "SumUp refunds must tolerate a briefly delayed transaction event")
  const refundCall = calls.find((call) => call.url.endsWith("/v0.1/me/refund/transaction_1"))!
  assert.deepEqual(refundCall.body, { amount: 5 })
  assert.equal(
    calls.some((call) => call.url.includes("/v1.0/merchants/") && call.url.includes("/payments/") && call.url.includes("/refunds")),
    false,
    "SumUp refunds must use the documented transaction refund endpoint; its merchant payment-refund endpoint can turn a partial request into a full refund"
  )
  assert.equal((await adapter.retrieveRefund(ctx, {
    providerRefundId: refund.providerRefundId,
    providerPaymentId: refund.providerPaymentId,
  })).amountMinor, 500)
  const listedRefunds = await adapter.listPaymentRefunds(ctx, refund.providerPaymentId)
  assert.deepEqual(listedRefunds.map((item) => item.providerRefundId), ["refund_event_1"])
  await assert.rejects(
    () => adapter.createRefund(ctx, {
      localPaymentId: "payment_local_1", providerPaymentId: "checkout:checkout_1", amountMinor: 500,
      currency: "EUR", idempotencyKey: "refund:sumup:retry", metadata: {},
    }),
    (error: unknown) => {
      assert.ok(error instanceof DefinitiveProviderRefundFailure)
      assert.equal(error.failureCode, "EXTERNAL_REFUND_RECONCILIATION_REQUIRED")
      assert.match(error.message, /matching SumUp refund already exists/)
      return true
    }
  )
  await assert.rejects(
    () => adapter.createRefund(ctx, {
      localPaymentId: "payment_local_1", providerPaymentId: "checkout:checkout_1", amountMinor: 400,
      currency: "EUR", idempotencyKey: "refund:sumup:external-partial", metadata: {},
    }),
    (error: unknown) => {
      assert.ok(error instanceof DefinitiveProviderRefundFailure)
      assert.equal(error.failureCode, "EXTERNAL_REFUND_RECONCILIATION_REQUIRED")
      assert.match(error.message, /provider-side refunds/)
      return true
    }
  )
  assert.equal(refundPostCount, 1, "an uncertain SumUp refund must never be blindly repeated")

  const ambiguousAdapter = new SumUpPaymentProviderAdapter(async (url, init) => {
    if (url.includes("/v0.1/checkouts?checkout_reference=") && init.method === "GET") {
      return new JsonResponse(200, [])
    }
    if (url.endsWith("/v0.1/checkouts/checkout_1")) return new JsonResponse(200, processed)
    if (url.endsWith("/v0.1/me/refund/transaction_1") && init.method === "POST") return new JsonResponse(204, undefined)
    if (url.includes("/transactions?id=transaction_1")) return new JsonResponse(200, transaction)
    if (url.includes("/transactions/history?") && url.includes("transaction_code=TXN1")) return new JsonResponse(200, [])
    return new JsonResponse(404, {})
  }, () => "https://current.test", [])
  await assert.rejects(() => ambiguousAdapter.createRefund(ctx, {
    localPaymentId: "payment_local_1", providerPaymentId: "checkout:checkout_1", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:sumup:ambiguous", metadata: {},
  }), /outcome is unknown and requires manual reconciliation/)
  const webhook = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody: JSON.stringify({ event_type: "CHECKOUT_STATUS_CHANGED", id: "checkout_1" }), headers: {},
  })
  assert.equal(webhook[0].normalizedStatus, "SUCCEEDED")
  assert.equal(webhook[0].resourceId, "checkout:checkout_1")
  const reconciled = await adapter.reconcile(ctx, { from: new Date("2026-08-04T00:00:00Z"), to: new Date("2026-08-05T00:00:00Z"), limit: 50 })
  assert.equal(reconciled.payments[0].providerPaymentId, "transaction:transaction_1")
  assert.ok(calls.some((call) => call.url.includes("transactions/history") && call.url.includes("types%5B%5D=PAYMENT")))
}

// "Check connection": SumUp has no dashboard test event, so Current creates a
// checkout nobody pays and replays its notification. It must never charge,
// save a card or point anywhere but Current's own webhook URL.
async function sumupConnectionCheckTests() {
  const posts: Array<{ url: string; body: Record<string, unknown> }> = []
  const adapter = new SumUpPaymentProviderAdapter(async (url, init) => {
    assert.equal(init.method, "POST")
    const body = JSON.parse(init.body || "{}") as Record<string, unknown>
    posts.push({ url, body })
    return new JsonResponse(200, { id: "check_1", merchant_code: "MH4H92C7", status: "PENDING", amount: 1, currency: "EUR" })
  }, () => "https://current.test")
  const result = await adapter.createWebhookConnectionCheck(
    context("SUMUP", { apiKey: "sumup_studio_api_key" }, "MH4H92C7"),
    { currency: "eur" }
  )
  assert.deepEqual(JSON.parse(result.rawBody), { event_type: "CHECKOUT_STATUS_CHANGED", id: "check_1" })
  assert.equal(posts.length, 1)
  assert.match(posts[0].url, /\/v0\.1\/checkouts$/)
  assert.equal(posts[0].body.return_url, "https://current.test/api/payments/webhooks/SUMUP/account_SUMUP")
  assert.equal(posts[0].body.amount, 1)
  assert.equal(posts[0].body.currency, "EUR")
  assert.equal(posts[0].body.customer_id, undefined)
  assert.equal(posts[0].body.redirect_url, undefined)
  assert.match(String(posts[0].body.checkout_reference), /^current-connection-check-[0-9a-f]{16}$/)

  const wrongMerchant = new SumUpPaymentProviderAdapter(
    async () => new JsonResponse(200, { id: "check_2", merchant_code: "OTHER" }),
    () => "https://current.test"
  )
  await assert.rejects(
    wrongMerchant.createWebhookConnectionCheck(
      context("SUMUP", { apiKey: "sumup_studio_api_key" }, "MH4H92C7"),
      { currency: "eur" }
    ),
    /did not create the connection check/
  )
}

async function main() {
  await sumupTests()
  await sumupConnectionCheckTests()
  console.log("SumUp payment provider adapter logic passed")
}

void main()
