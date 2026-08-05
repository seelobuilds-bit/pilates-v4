import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { AdyenPaymentProviderAdapter } from "../../src/lib/payments/adapters/adyen"
import type { ProviderHttpClient, ProviderHttpResponse } from "../../src/lib/payments/adapters/http"
import { SumUpPaymentProviderAdapter } from "../../src/lib/payments/adapters/sumup"
import { WorldpayPaymentProviderAdapter } from "../../src/lib/payments/adapters/worldpay"
import { getProviderCatalogEntry } from "../../src/lib/payments/provider-registry"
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
  externalMerchantAccountId: string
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

async function adyenTests() {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: Record<string, unknown> }> = []
  const hmacKey = "44782DEF547AAA06C910C43932B1EB0C71FC68D9D0C057550C48EC2ACF6BA056"
  const ctx = context("ADYEN", { apiKey: "adyen_api_key", webhookSecret: hmacKey }, "CurrentStudioECOM")
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.endsWith("/v72/paymentMethods")) return new JsonResponse(200, { paymentMethods: [{ type: "scheme" }] })
    if (url.endsWith("/v72/payments")) return new JsonResponse(200, {
      pspReference: "881234567890", resultCode: "Authorised", merchantReference: "payment_local_1",
      additionalData: { "recurring.recurringDetailReference": "stored_method_1", networkTxReference: "network_1" },
    })
    if (url.includes("/refunds")) return new JsonResponse(201, {
      merchantAccount: "CurrentStudioECOM", pspReference: "refund_psp_1", status: "received",
    })
    if (url.includes("/storedPaymentMethods?") && init.method === "GET") return new JsonResponse(200, {
      storedPaymentMethods: [{ id: "stored_method_1", type: "scheme", brand: "visa", lastFour: "1111", mandate: { status: "active" } }],
    })
    if (url.includes("/storedPaymentMethods/") && init.method === "DELETE") return new JsonResponse(204, undefined)
    return new JsonResponse(404, {})
  }
  const adapter = new AdyenPaymentProviderAdapter(http)
  assert.equal((await adapter.inspectAccount(ctx)).valid, true)
  assert.equal(adapter.capabilities.has("HOSTED_CHECKOUT"), false)
  assert.equal("createCheckoutSession" in adapter, false)
  assert.equal(getProviderCatalogEntry("ADYEN").hostedCheckoutFallback, false)

  const charged = await adapter.chargeSavedPaymentMethod(ctx, paymentRequest)
  assert.equal(charged.status, "SUCCEEDED")
  const chargeCall = calls.find((call) => call.url.endsWith("/payments"))!
  assert.equal((chargeCall.body?.paymentMethod as { storedPaymentMethodId: string }).storedPaymentMethodId, "stored_method_1")
  assert.equal(chargeCall.body?.shopperInteraction, "ContAuth")
  assert.equal(chargeCall.body?.recurringProcessingModel, "Subscription")

  const refund = await adapter.createRefund(ctx, {
    localPaymentId: "payment_local_1", providerPaymentId: "881234567890", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:adyen:1", metadata: {},
  })
  assert.equal(refund.providerRefundId, "refund_psp_1")
  const methods = await adapter.listPaymentMethods(ctx, "client_current_1")
  assert.equal(methods[0].last4, "1111")
  await adapter.deletePaymentMethod(ctx, methods[0].providerPaymentMethodId)

  const item: Record<string, unknown> = {
    pspReference: "881234567890",
    originalReference: "",
    merchantAccountCode: "CurrentStudioECOM",
    merchantReference: "payment_local_1",
    amount: { value: 2599, currency: "EUR" },
    eventCode: "AUTHORISATION",
    eventDate: "2026-08-04T12:00:00Z",
    success: "true",
    additionalData: {},
  }
  const signed = ["881234567890", "", "CurrentStudioECOM", "payment_local_1", "2599", "EUR", "AUTHORISATION", "true"].join(":")
  ;(item.additionalData as Record<string, unknown>).hmacSignature = createHmac("sha256", Buffer.from(hmacKey, "hex"))
    .update(signed).digest("base64")
  const rawBody = JSON.stringify({ live: "false", notificationItems: [{ NotificationRequestItem: item }] })
  const events = await adapter.verifyAndNormalizeWebhook(ctx, { rawBody, headers: {} })
  assert.equal(events[0].resourceId, "881234567890")
  assert.equal(events[0].normalizedStatus, "SUCCEEDED")
  await assert.rejects(() => adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody: rawBody.replace("payment_local_1", "tampered"), headers: {},
  }), /signature is invalid/)

  const liveContext = { ...ctx, account: { ...ctx.account, environment: "LIVE" as const } }
  await assert.rejects(
    () => adapter.chargeSavedPaymentMethod(liveContext, paymentRequest),
    /liveEndpointPrefix/
  )
}

async function sumupTests() {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = []
  const ctx = context("SUMUP", { apiKey: "sumup_api_key" }, "MH4H92C7")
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
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.endsWith("/v0.1/merchants/MH4H92C7")) return new JsonResponse(200, {
      merchant_code: "MH4H92C7", default_currency: "EUR", company: { name: "SumUp Studio", address: { country: "IE" } },
    })
    if (url.endsWith("/v0.1/checkouts") && init.method === "POST") {
      createCount += 1
      return new JsonResponse(201, createCount === 1 ? checkout : { ...checkout, id: "checkout_2", hosted_checkout_url: undefined })
    }
    if (url.endsWith("/v0.1/checkouts/checkout_2") && init.method === "PUT") return new JsonResponse(200, { ...processed, id: "checkout_2" })
    if (url.endsWith("/v0.1/checkouts/checkout_1") && init.method === "GET") return new JsonResponse(200, processed)
    if (url.includes("/payments/transaction_1/refunds")) return new JsonResponse(202, {})
    if (url.endsWith("/v0.1/customers") && init.method === "POST") return new JsonResponse(201, {
      customer_id: "client_current_1", personal_details: { email: "member@test.ie" },
    })
    if (url.endsWith("/payment-instruments") && init.method === "GET") return new JsonResponse(200, [{
      token: "token_1", card: { type: "VISA", last_4_digits: "1111" }, mandate: { status: "active", merchant_code: "MH4H92C7" },
    }])
    if (url.includes("/payment-instruments/") && init.method === "DELETE") return new JsonResponse(204, undefined)
    if (url.includes("/v2.1/merchants/MH4H92C7/transactions")) return new JsonResponse(200, [transaction])
    return new JsonResponse(404, {})
  }
  const adapter = new SumUpPaymentProviderAdapter(http, () => "https://current.test")
  assert.equal("hostedCheckoutCanSavePaymentMethod" in adapter, false)
  assert.equal((await adapter.inspectAccount(ctx)).merchantId, "MH4H92C7")
  const hosted = await adapter.createCheckoutSession(ctx, paymentRequest)
  assert.equal(hosted.presentation.kind, "HOSTED_REDIRECT")
  const hostedCall = calls.find((call) => call.url.endsWith("/checkouts") && call.body?.hosted_checkout)!
  assert.deepEqual(hostedCall.body?.hosted_checkout, { enabled: true })
  assert.equal(hostedCall.body?.amount, 25.99)
  assert.equal(hostedCall.body?.return_url, "https://current.test/api/payments/webhooks/SUMUP/account_SUMUP")
  await assert.rejects(
    () => adapter.createCheckoutSession(ctx, {
      ...paymentRequest,
      customerId: "client_current_1",
      savePaymentMethod: true,
    }),
    /embedded Payment Widget consent flow/
  )

  const customer = await adapter.createCustomer(ctx, {
    localClientId: "client_current_1", idempotencyKey: "customer:1", email: "member@test.ie",
    firstName: "Current", lastName: "Member", metadata: {},
  })
  assert.equal(customer.providerCustomerId, "client_current_1")
  const methods = await adapter.listPaymentMethods(ctx, "client_current_1")
  assert.equal(methods[0].last4, "1111")
  const charged = await adapter.chargeSavedPaymentMethod(ctx, { ...paymentRequest, paymentMethodId: methods[0].providerPaymentMethodId })
  assert.equal(charged.providerChargeId, "transaction_1")
  const processCall = calls.find((call) => call.method === "PUT")!
  assert.equal(processCall.body?.token, "token_1")
  await adapter.deletePaymentMethod(ctx, methods[0].providerPaymentMethodId)

  const refund = await adapter.createRefund(ctx, {
    localPaymentId: "payment_local_1", providerPaymentId: "checkout:checkout_1", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:sumup:1", metadata: {},
  })
  assert.equal(refund.status, "PROCESSING")
  const webhook = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody: JSON.stringify({ event_type: "CHECKOUT_STATUS_CHANGED", id: "checkout_1" }), headers: {},
  })
  assert.equal(webhook[0].normalizedStatus, "SUCCEEDED")
  assert.equal(webhook[0].resourceId, "checkout:checkout_1")
  const reconciled = await adapter.reconcile(ctx, { from: new Date("2026-08-04T00:00:00Z"), to: new Date("2026-08-05T00:00:00Z"), limit: 50 })
  assert.equal(reconciled.payments[0].providerPaymentId, "transaction:transaction_1")
  assert.ok(calls.some((call) => call.url.includes("transactions/history") && call.url.includes("types%5B%5D=PAYMENT")))
}

async function worldpayTests() {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown>; authorization: string }> = []
  const ctx = context("WORLDPAY", { username: "wp_user", password: "wp_password" }, "Current Studio")
  const recurringUrl = "https://try.access.worldpay.com/payments/authorizations/recurring/token_link_1"
  const queryUrl = "https://try.access.worldpay.com/api/payments/query_link_1"
  const refundUrl = "https://try.access.worldpay.com/api/payments/query_link_1/partialRefunds"
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, authorization: init.headers.Authorization })
    if (url.includes("current-account-validation")) return new JsonResponse(404, {})
    if (url === recurringUrl) return new JsonResponse(201, {
      outcome: "authorized", paymentId: "worldpay_payment_1", _links: { self: { href: queryUrl } },
    })
    if (url === queryUrl) return new JsonResponse(200, {
      lastEvent: "Settled", _actions: { partiallyRefundPayment: { href: refundUrl, method: "POST" } },
    })
    if (url === refundUrl) return new JsonResponse(202, { outcome: "sentForRefund", paymentId: "worldpay_refund_1" })
    return new JsonResponse(404, {})
  }
  const adapter = new WorldpayPaymentProviderAdapter(http)
  assert.equal(getProviderCatalogEntry("WORLDPAY").credentialMode, "BASIC")
  assert.equal((await adapter.inspectAccount(ctx)).valid, true)
  assert.equal(adapter.capabilities.has("HOSTED_CHECKOUT"), false)
  assert.equal(adapter.capabilities.has("WEBHOOKS"), false)

  const charged = await adapter.chargeSavedPaymentMethod(ctx, { ...paymentRequest, paymentMethodId: recurringUrl })
  assert.equal(charged.status, "SUCCEEDED")
  const chargeCall = calls.find((call) => call.url === recurringUrl)!
  assert.equal((chargeCall.body?.merchant as { entity: string }).entity, "Current Studio")
  assert.equal((chargeCall.body?.instruction as { value: { amount: number } }).value.amount, 2599)
  assert.ok(chargeCall.authorization.startsWith("Basic "))
  assert.equal((await adapter.retrievePayment(ctx, charged.providerPaymentId)).status, "SUCCEEDED")

  const refund = await adapter.createRefund(ctx, {
    localPaymentId: "payment_local_1", providerPaymentId: charged.providerPaymentId, amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:worldpay:1", metadata: {},
  })
  assert.equal(refund.providerRefundId, "worldpay_refund_1")
  const refundCall = calls.find((call) => call.url === refundUrl)!
  assert.equal((refundCall.body?.value as { amount: number }).amount, 500)
  await assert.rejects(() => adapter.chargeSavedPaymentMethod(ctx, {
    ...paymentRequest, paymentMethodId: "https://attacker.test/payments/authorizations/recurring/token",
  }), /not allowed/)
}

async function main() {
  await adyenTests()
  await sumupTests()
  await worldpayTests()
  console.log("Enterprise payment provider adapter logic passed")
}

void main()
