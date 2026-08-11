import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { SquarePaymentProviderAdapter } from "../../src/lib/payments/adapters/square"
import { ProviderHttpError } from "../../src/lib/payments/adapters/http"
import type { ProviderHttpClient, ProviderHttpResponse } from "../../src/lib/payments/adapters/http"
import { DefinitiveProviderPaymentFailure } from "../../src/lib/payments/provider-errors"
import type { ProviderExecutionContext, ProviderPaymentRequest } from "../../src/lib/payments/provider-types"

class JsonResponse implements ProviderHttpResponse {
  ok: boolean
  headers = { get: (name: string) => name.toLowerCase().includes("request-id") ? "request_test" : null }

  constructor(readonly status: number, private readonly value: unknown) {
    this.ok = status >= 200 && status < 300
  }

  async text() { return this.value === undefined ? "" : JSON.stringify(this.value) }
}

const request: ProviderPaymentRequest = {
  localPaymentId: "payment_local_1",
  amountMinor: 2599,
  currency: "EUR",
  idempotencyKey: "current:payment:1",
  description: "Studio membership",
  customerId: "customer_1",
  paymentMethodId: "method_1",
  mandateId: "initial_payment_1",
  storedCredentialUsage: "RECURRING",
  returnUrl: "https://current.test/payments/return",
  cancelUrl: "https://current.test/payments/cancel",
  metadata: { localPaymentId: "payment_local_1" },
}

function accountContext(provider: ProviderExecutionContext["account"]["provider"], overrides: Partial<ProviderExecutionContext> = {}): ProviderExecutionContext {
  return {
    account: {
      providerAccountId: `provider_account_${provider}`,
      provider,
      accountScopeId: `scope_${provider}`,
      externalMerchantAccountId: `merchant_${provider}`,
      ownership: "STUDIO_OWNED",
      connectionType: "API_CREDENTIALS",
      credentialRef: "pcv1:memory:72cff2cc-a457-4aec-8873-005962daf6a1",
      credentialVersion: 1,
      environment: "SANDBOX",
      studioId: "studio_1",
      locationId: "location_1",
    },
    credentials: {},
    ...overrides,
  }
}

async function squareTests() {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: Record<string, unknown> }> = []
  const context = accountContext("SQUARE", {
    account: {
      ...accountContext("SQUARE").account,
      externalMerchantAccountId: "L_STUDIO_1",
      publicConfig: {
        applicationId: "sandbox-sq0idb-currentstudio",
        merchantCountry: "IE",
        webhookNotificationUrl: "https://current.test/api/webhooks/square/endpoint_1",
      },
    },
    credentials: { accessToken: "square_access", webhookSecret: "square_webhook" },
  })
  const payment = {
    id: "sq_payment_1", status: "COMPLETED", amount_money: { amount: 2599, currency: "EUR" },
    location_id: "L_STUDIO_1", customer_id: "customer_1", created_at: "2026-08-01T12:00:00Z",
    order_id: "order_1", refund_ids: ["refund_1"],
  }
  let setupReference = ""
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.includes("/v2/locations/")) return new JsonResponse(200, { location: {
      id: "L_STUDIO_1", status: "ACTIVE", capabilities: ["CREDIT_CARD_PROCESSING"],
      business_name: "Square Studio", country: "IE", currency: "EUR",
    } })
    if (url.endsWith("/v2/online-checkout/payment-links") && init.method === "POST") return new JsonResponse(200, { payment_link: {
      id: "link_1", order_id: "order_1", url: "https://sandbox.square.link/u/test",
    } })
    if (url.endsWith("/v2/orders") && init.method === "POST") return new JsonResponse(200, { order: {
      id: "order_1",
      location_id: "L_STUDIO_1",
      total_money: { amount: 2599, currency: "EUR" },
      state: "OPEN",
    } })
    if (url.includes("/v2/online-checkout/payment-links?") && init.method === "GET") return new JsonResponse(200, {
      payment_links: [{
        id: "link_pending",
        order_id: "order_pending",
        payment_note: "payment_local_1",
        url: "https://sandbox.square.link/u/pending",
        created_at: "2026-08-01T12:05:00Z",
      }],
    })
    if (url.endsWith("/v2/orders/batch-retrieve") && init.method === "POST") return new JsonResponse(200, {
      orders: [{
        id: "order_pending",
        location_id: "L_STUDIO_1",
        state: "OPEN",
        total_money: { amount: 2599, currency: "EUR" },
        tenders: [],
      }],
    })
    if (url.endsWith("/v2/orders/order_1")) return new JsonResponse(200, { order: {
      id: "order_1", location_id: "L_STUDIO_1",
      total_money: { amount: 2599, currency: "EUR" },
      tenders: [{ payment_id: "sq_payment_1" }],
    } })
    if (url.endsWith("/v2/payments") && init.method === "POST") return new JsonResponse(200, { payment })
    if (url.endsWith("/v2/payments/sq_failed")) return new JsonResponse(200, { payment: {
      ...payment,
      id: "sq_failed",
      status: "FAILED",
      card_details: {
        errors: [{ code: "CARD_EXPIRED", detail: "The card is expired." }],
      },
    } })
    if (url.includes("/v2/payments/sq_payment_1")) return new JsonResponse(200, { payment })
    if (url.endsWith("/v2/refunds") && init.method === "POST") return new JsonResponse(200, { refund: {
      id: "refund_1", payment_id: "sq_payment_1", status: "COMPLETED",
      amount_money: { amount: 500, currency: "EUR" }, created_at: "2026-08-01T13:00:00Z",
      location_id: "L_STUDIO_1", reason: JSON.parse(init.body || "{}").reason,
    } })
    if (url.endsWith("/v2/refunds/refund_1") && init.method === "GET") return new JsonResponse(200, { refund: {
      id: "refund_1", payment_id: "sq_payment_1", status: "PENDING",
      amount_money: { amount: 500, currency: "EUR" }, created_at: "2026-08-01T13:00:00Z",
      location_id: "L_STUDIO_1", reason: "[CURRENT_REFUND:refund_attempt_1] Customer request",
    } })
    if (url.endsWith("/v2/cards") && init.method === "POST") {
      const body = init.body ? JSON.parse(init.body) : {}
      setupReference = body.card?.reference_id || ""
      return new JsonResponse(200, { card: {
        id: "card_1", customer_id: "customer_1", enabled: true, card_brand: "VISA", last_4: "1111",
        exp_month: 12, exp_year: 2030, reference_id: setupReference,
      } })
    }
    if (url.includes("/v2/cards?")) return new JsonResponse(200, { cards: [{
      id: "card_1", customer_id: "customer_1", enabled: true, card_brand: "VISA", last_4: "1111",
      exp_month: 12, exp_year: 2030,
      ...(url.includes("reference_id=") ? { reference_id: setupReference } : {}),
    }] })
    if (url.includes("/disable")) return new JsonResponse(200, { card: { id: "card_1", enabled: false } })
    if (url.includes("/v2/customers")) return new JsonResponse(200, { customer: { id: "customer_new", email_address: "member@test.ie" } })
    if (url.includes("/v2/refunds?") || url.includes("/v2/payments?")) return new JsonResponse(200, {})
    return new JsonResponse(404, {})
  }
  const adapter = new SquarePaymentProviderAdapter(http)
  const health = await adapter.inspectAccount(context)
  assert.equal(health.valid, true)
  assert.equal(health.merchantId, "L_STUDIO_1")

  const hosted = await adapter.createCheckoutSession(context, request)
  assert.equal(hosted.presentation.kind, "HOSTED_REDIRECT")
  assert.equal(hosted.providerPaymentId, "sq-order:order_1")
  const paymentLinkCall = calls.find((call) => call.url.endsWith("/payment-links"))!
  assert.equal(paymentLinkCall.body?.payment_note, "payment_local_1")
  assert.equal((paymentLinkCall.body?.quick_pay as { location_id: string }).location_id, "L_STUDIO_1")
  const embedded = await adapter.createCheckoutSession(context, {
    ...request,
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(embedded.presentation.kind, "EMBEDDED_WEB")
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB" ? embedded.presentation.sdk : null,
    "SQUARE"
  )
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB"
      ? embedded.presentation.providerConfig?.locationId
      : null,
    "L_STUDIO_1"
  )
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB"
      ? embedded.presentation.providerConfig?.merchantCountry
      : null,
    "IE"
  )
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB" ? embedded.presentation.fallbackUrl : "unexpected",
    null,
    "Square embedded checkout must not reuse a Payment Link-owned order as its fallback"
  )
  const embeddedOrderCall = calls.find((call) =>
    call.url.endsWith("/v2/orders") && call.method === "POST"
  )!
  assert.equal((embeddedOrderCall.body?.order as { location_id: string }).location_id, "L_STUDIO_1")
  assert.equal(
    ((embeddedOrderCall.body?.order as { line_items: Array<{ base_price_money: { amount: number } }> })
      .line_items[0].base_price_money.amount),
    2599
  )
  const embeddedPayment = await adapter.completeEmbeddedCheckout(
    context,
    embedded.providerPaymentId,
    "browser_card_nonce_1",
    { ...request, presentationPreference: "EMBEDDED_WEB" }
  )
  assert.equal(embeddedPayment.providerPaymentId, "sq_payment_1")
  const embeddedPaymentCall = calls.find((call) =>
    call.url.endsWith("/v2/payments") &&
    call.method === "POST" &&
    call.body?.source_id === "browser_card_nonce_1"
  )!
  assert.equal(embeddedPaymentCall.body?.order_id, "order_1")
  assert.equal(embeddedPaymentCall.body?.reference_id, "payment_local_1")
  assert.equal(embeddedPaymentCall.body?.location_id, "L_STUDIO_1")
  const customerSavedPayment = await adapter.completeEmbeddedCheckout(
    context,
    embedded.providerPaymentId,
    "browser_customer_card_nonce",
    {
      ...request,
      paymentMethodId: null,
      mandateId: null,
      storedCredentialUsage: null,
      savePaymentMethod: true,
      savePaymentMethodFor: "CUSTOMER",
      presentationPreference: "EMBEDDED_WEB",
    }
  )
  assert.equal(customerSavedPayment.paymentMethodId, "card_1")
  const customerCardCreate = calls.find((call) =>
    call.url.endsWith("/v2/cards") &&
    call.method === "POST" &&
    call.body?.source_id === "sq_payment_1"
  )!
  assert.equal(
    (customerCardCreate.body?.card as { customer_id: string }).customer_id,
    "customer_1"
  )
  const walletConfirmation = JSON.stringify({
    version: 1,
    sourceId: "browser_wallet_nonce_1",
    verificationToken: "wallet_verification_1",
  })
  await adapter.completeEmbeddedCheckout(
    context,
    embedded.providerPaymentId,
    walletConfirmation,
    { ...request, presentationPreference: "EMBEDDED_WEB" }
  )
  const walletPaymentCall = calls.find((call) =>
    call.url.endsWith("/v2/payments") &&
    call.method === "POST" &&
    call.body?.source_id === "browser_wallet_nonce_1"
  )!
  assert.equal(walletPaymentCall.body?.verification_token, "wallet_verification_1")
  await assert.rejects(
    () => adapter.completeEmbeddedCheckout(
      context,
      embedded.providerPaymentId,
      JSON.stringify({ version: 1, sourceId: "wallet", unexpected: true }),
      { ...request, presentationPreference: "EMBEDDED_WEB" }
    ),
    /payment token is invalid/
  )
  const transitioned = await adapter.retrievePayment(context, hosted.providerPaymentId)
  assert.equal(transitioned.providerPaymentId, "sq_payment_1")
  assert.equal(transitioned.rawReference?.orderId, "order_1")
  const reconciled = await adapter.reconcile(context, {
    from: new Date("2026-08-01T12:00:00Z"),
    to: new Date("2026-08-01T12:10:00Z"),
    limit: 100,
  })
  const pendingLink = reconciled.payments.find(
    (value) => value.providerPaymentId === "sq-order:order_pending"
  )
  assert.equal(pendingLink?.status, "REQUIRES_ACTION")
  assert.equal(pendingLink?.requiresActionUrl, "https://sandbox.square.link/u/pending")
  assert.equal(pendingLink?.rawReference?.localPaymentId, "payment_local_1")
  await assert.rejects(
    () => adapter.createCheckoutSession(context, { ...request, amountMinor: 0 }),
    /positive integer/
  )
  await assert.rejects(
    () => adapter.inspectAccount({
      ...context,
      account: { ...context.account, ownership: "LEGACY_PLATFORM_MANAGED" },
    }),
    /Platform-managed/
  )

  const charged = await adapter.chargeSavedPaymentMethod(context, request)
  assert.equal(charged.status, "SUCCEEDED")
  const customerReuse = await adapter.completeCustomerInitiatedSavedPayment(
    context,
    embedded.providerPaymentId,
    {
      ...request,
      paymentMethodId: "card_1",
      mandateId: null,
      storedCredentialUsage: null,
    }
  )
  assert.equal(customerReuse.status, "SUCCEEDED")
  assert.equal(customerReuse.paymentMethodId, "card_1")
  const customerReuseCall = calls.findLast((call) =>
    call.url.endsWith("/v2/payments") &&
    call.method === "POST" &&
    call.body?.source_id === "card_1"
  )!
  assert.equal(
    (customerReuseCall.body?.customer_details as { customer_initiated: boolean })
      .customer_initiated,
    true
  )
  const declinedAdapter = new SquarePaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/v2/payments") && init.method === "POST") {
      return new JsonResponse(402, {
        errors: [{
          category: "PAYMENT_METHOD_ERROR",
          code: "INSUFFICIENT_FUNDS",
          detail: "The card has insufficient funds.",
        }],
      })
    }
    return new JsonResponse(404, {})
  })
  await assert.rejects(
    () => declinedAdapter.chargeSavedPaymentMethod(context, request),
    (error: unknown) => {
      assert.ok(error instanceof DefinitiveProviderPaymentFailure)
      assert.equal(error.failureCode, "INSUFFICIENT_FUNDS")
      assert.equal(error.providerRequestId, "request_test")
      return true
    }
  )
  const ambiguousAdapter = new SquarePaymentProviderAdapter(async () =>
    new JsonResponse(503, {
      errors: [{ code: "TEMPORARY_ERROR", detail: "Try again safely with the same key." }],
    })
  )
  await assert.rejects(
    () => ambiguousAdapter.chargeSavedPaymentMethod(context, request),
    (error: unknown) => {
      assert.ok(error instanceof ProviderHttpError)
      assert.equal(error.status, 503)
      assert.equal(error.payload?.errors instanceof Array, true)
      return true
    }
  )
  const failedPayment = await adapter.retrievePayment(context, "sq_failed")
  assert.equal(failedPayment.status, "FAILED")
  assert.equal(failedPayment.failureCode, "CARD_EXPIRED")
  assert.equal(failedPayment.failureMessage, "The card is expired.")
  const paymentCall = calls.find((call) =>
    call.url.endsWith("/v2/payments") &&
    call.method === "POST" &&
    call.body?.source_id === "method_1"
  )!
  assert.equal(paymentCall.body?.source_id, "method_1")
  assert.equal(paymentCall.body?.location_id, "L_STUDIO_1")
  assert.ok(paymentCall.headers.Authorization.includes("square_access"))

  const refund = await adapter.createRefund(context, {
    localPaymentId: "payment_local_1", providerPaymentId: "sq_payment_1", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:1", reason: "Customer request",
    metadata: { refundAttemptId: "refund_attempt_1" },
  })
  assert.equal(refund.status, "SUCCEEDED")
  assert.equal(refund.rawReference?.refundAttemptId, "refund_attempt_1")
  const refundCreateCall = calls.find((call) => call.url.endsWith("/v2/refunds") && call.method === "POST")!
  assert.equal(refundCreateCall.body?.reason, "[CURRENT_REFUND:refund_attempt_1] Customer request")
  const retrievedRefund = await adapter.retrieveRefund(context, {
    providerPaymentId: "sq_payment_1",
    providerRefundId: "refund_1",
  })
  assert.equal(retrievedRefund.status, "PROCESSING")
  assert.equal(retrievedRefund.providerPaymentId, "sq_payment_1")
  assert.ok(calls.some((call) =>
    call.method === "GET" && call.url.endsWith("/v2/refunds/refund_1")
  ))
  const paymentRefunds = await adapter.listPaymentRefunds(context, "sq_payment_1")
  assert.equal(paymentRefunds.length, 1)
  assert.equal(paymentRefunds[0]?.rawReference?.refundAttemptId, "refund_attempt_1")
  let crossLocationRefundWrites = 0
  const crossLocationRefundAdapter = new SquarePaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/v2/payments/sq_payment_other") && init.method === "GET") {
      return new JsonResponse(200, { payment: {
        ...payment,
        id: "sq_payment_other",
        location_id: "L_OTHER",
      } })
    }
    if (url.endsWith("/v2/refunds") && init.method === "POST") {
      crossLocationRefundWrites += 1
    }
    return new JsonResponse(404, {})
  })
  await assert.rejects(
    () => crossLocationRefundAdapter.createRefund(context, {
      localPaymentId: "payment_other",
      providerPaymentId: "sq_payment_other",
      amountMinor: 500,
      currency: "EUR",
      idempotencyKey: "refund:other",
      metadata: { refundAttemptId: "refund_attempt_other" },
    }),
    /different location/
  )
  assert.equal(crossLocationRefundWrites, 0, "a cross-location Square refund must fail before the write")
  const otherLocationAdapter = new SquarePaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/v2/refunds/refund_1") && init.method === "GET") {
      return new JsonResponse(200, { refund: {
        id: "refund_1", payment_id: "sq_payment_1", status: "COMPLETED",
        amount_money: { amount: 500, currency: "EUR" },
        location_id: "L_OTHER",
      } })
    }
    return new JsonResponse(404, {})
  })
  await assert.rejects(
    () => otherLocationAdapter.retrieveRefund(context, {
      providerPaymentId: "sq_payment_1",
      providerRefundId: "refund_1",
    }),
    /different location/
  )
  const differentOrderAdapter = new SquarePaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/v2/orders/order_1") && init.method === "GET") {
      return new JsonResponse(200, { order: {
        id: "order_1", location_id: "L_STUDIO_1",
        total_money: { amount: 2599, currency: "EUR" },
        tenders: [{ payment_id: "sq_payment_1" }],
      } })
    }
    if (url.endsWith("/v2/payments/sq_payment_1") && init.method === "GET") {
      return new JsonResponse(200, { payment: { ...payment, order_id: "order_2" } })
    }
    return new JsonResponse(404, {})
  })
  await assert.rejects(
    () => differentOrderAdapter.retrievePayment(context, "sq-order:order_1"),
    /different order/,
    "a Square order alias must never transition to a payment from another order"
  )
  const differentPaymentAdapter = new SquarePaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/v2/payments/sq_payment_1") && init.method === "GET") {
      return new JsonResponse(200, { payment: { ...payment, id: "sq_payment_other" } })
    }
    return new JsonResponse(404, {})
  })
  await assert.rejects(
    () => differentPaymentAdapter.retrievePayment(context, "sq_payment_1"),
    /different payment/,
    "a direct Square payment read must return the exact requested payment"
  )
  assert.equal((await adapter.listPaymentMethods(context, "customer_1"))[0].last4, "1111")

  const setupRequest = {
    localClientId: "client_1",
    providerCustomerId: "customer_1",
    currency: "EUR",
    usage: "RECURRING" as const,
    returnUrl: "https://current.test/account",
    idempotencyKey: "setup:square:1",
    consentVersion: 1,
    consentTextHash: "a".repeat(64),
    metadata: { localClientId: "client_1" },
  }
  const setup = await adapter.createPaymentMethodSetup(context, setupRequest)
  assert.equal(setup.presentation?.kind, "EMBEDDED_WEB")
  assert.equal(setup.presentation?.publicKey, "sandbox-sq0idb-currentstudio")
  const verifiedSetup = await adapter.completePaymentMethodSetup(
    context,
    setup.providerSetupId,
    "browser_card_nonce_1",
    setupRequest
  )
  assert.equal(verifiedSetup.status, "SUCCEEDED")
  assert.equal(verifiedSetup.providerMandateId, "card_1")
  const setupCardCall = calls.find((call) =>
    call.url.endsWith("/v2/cards") &&
    call.method === "POST" &&
    call.body?.source_id === "browser_card_nonce_1"
  )!
  assert.equal(setupCardCall.body?.source_id, "browser_card_nonce_1")
  assert.equal((setupCardCall.body?.card as { customer_id: string }).customer_id, "customer_1")
  const recoveredSetup = await adapter.retrievePaymentMethodSetup(context, setup.providerSetupId)
  assert.equal(recoveredSetup.providerMandateId, "card_1")

  const body = JSON.stringify({
    merchant_id: "square_merchant", event_id: "square_event_1", type: "payment.updated",
    created_at: "2026-08-01T12:00:00Z", data: { object: { payment } },
  })
  const notificationUrl = String(context.account.publicConfig?.webhookNotificationUrl)
  const signature = createHmac("sha256", "square_webhook").update(`${notificationUrl}${body}`).digest("base64")
  const events = await adapter.verifyAndNormalizeWebhook(context, {
    rawBody: body, headers: { "x-square-hmacsha256-signature": signature },
  })
  assert.equal(events[0].resourceId, "sq_payment_1")
  assert.equal(events[0].payload.orderId, "order_1")
  const refundWebhookBody = JSON.stringify({
    merchant_id: "square_merchant", event_id: "square_refund_event_1", type: "refund.updated",
    created_at: "2026-08-01T13:00:00Z", data: { object: { refund: {
      id: "refund_1", payment_id: "sq_payment_1", status: "COMPLETED",
      amount_money: { amount: 500, currency: "EUR" }, location_id: "L_STUDIO_1",
      reason: "[CURRENT_REFUND:refund_attempt_1] Customer request",
    } } },
  })
  const refundWebhookSignature = createHmac("sha256", "square_webhook")
    .update(`${notificationUrl}${refundWebhookBody}`).digest("base64")
  const refundEvents = await adapter.verifyAndNormalizeWebhook(context, {
    rawBody: refundWebhookBody,
    headers: { "x-square-hmacsha256-signature": refundWebhookSignature },
  })
  assert.equal(refundEvents[0].resourceType, "REFUND")
  assert.equal(refundEvents[0].payload.refundAttemptId, "refund_attempt_1")
  const mismatchedLocationBody = JSON.stringify({
    merchant_id: "square_merchant", event_id: "square_event_2", type: "payment.updated",
    created_at: "2026-08-01T12:00:00Z",
    data: { object: { payment: { ...payment, location_id: "L_OTHER" } } },
  })
  const mismatchedLocationSignature = createHmac("sha256", "square_webhook")
    .update(`${notificationUrl}${mismatchedLocationBody}`).digest("base64")
  await assert.rejects(() => adapter.verifyAndNormalizeWebhook(context, {
    rawBody: mismatchedLocationBody,
    headers: { "x-square-hmacsha256-signature": mismatchedLocationSignature },
  }), /different location/)
  const missingLocationBody = JSON.stringify({
    merchant_id: "square_merchant", event_id: "square_event_3", type: "payment.updated",
    created_at: "2026-08-01T12:00:00Z",
    data: { object: { payment: { ...payment, location_id: undefined } } },
  })
  const missingLocationSignature = createHmac("sha256", "square_webhook")
    .update(`${notificationUrl}${missingLocationBody}`).digest("base64")
  await assert.rejects(() => adapter.verifyAndNormalizeWebhook(context, {
    rawBody: missingLocationBody,
    headers: { "x-square-hmacsha256-signature": missingLocationSignature },
  }), /missing its location/)
  await assert.rejects(() => adapter.verifyAndNormalizeWebhook(context, {
    rawBody: body, headers: { "x-square-hmacsha256-signature": "invalid" },
  }), /invalid/)
}


async function main() {
  await squareTests()
  console.log("Square payment provider adapter logic passed")
}

void main()
