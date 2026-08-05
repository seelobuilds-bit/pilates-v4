import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { BraintreePaymentProviderAdapter } from "../../src/lib/payments/adapters/braintree"
import { CheckoutComPaymentProviderAdapter } from "../../src/lib/payments/adapters/checkout-com"
import { SquarePaymentProviderAdapter } from "../../src/lib/payments/adapters/square"
import type { ProviderHttpClient, ProviderHttpResponse } from "../../src/lib/payments/adapters/http"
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
      publicConfig: { webhookNotificationUrl: "https://current.test/api/webhooks/square/endpoint_1" },
    },
    credentials: { accessToken: "square_access", webhookSecret: "square_webhook" },
  })
  const payment = {
    id: "sq_payment_1", status: "COMPLETED", amount_money: { amount: 2599, currency: "EUR" },
    location_id: "L_STUDIO_1", customer_id: "customer_1", created_at: "2026-08-01T12:00:00Z",
    order_id: "order_1",
  }
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.includes("/v2/locations/")) return new JsonResponse(200, { location: {
      id: "L_STUDIO_1", status: "ACTIVE", capabilities: ["CREDIT_CARD_PROCESSING"],
      business_name: "Square Studio", country: "IE", currency: "EUR",
    } })
    if (url.endsWith("/v2/online-checkout/payment-links")) return new JsonResponse(200, { payment_link: {
      id: "link_1", order_id: "order_1", url: "https://square.link/u/test",
    } })
    if (url.endsWith("/v2/orders/order_1")) return new JsonResponse(200, { order: {
      id: "order_1", location_id: "L_STUDIO_1",
      total_money: { amount: 2599, currency: "EUR" },
      tenders: [{ payment_id: "sq_payment_1" }],
    } })
    if (url.endsWith("/v2/payments") && init.method === "POST") return new JsonResponse(200, { payment })
    if (url.includes("/v2/payments/sq_payment_1")) return new JsonResponse(200, { payment })
    if (url.endsWith("/v2/refunds") && init.method === "POST") return new JsonResponse(200, { refund: {
      id: "refund_1", payment_id: "sq_payment_1", status: "COMPLETED",
      amount_money: { amount: 500, currency: "EUR" }, created_at: "2026-08-01T13:00:00Z",
    } })
    if (url.endsWith("/v2/refunds/refund_1") && init.method === "GET") return new JsonResponse(200, { refund: {
      id: "refund_1", payment_id: "sq_payment_1", status: "PENDING",
      amount_money: { amount: 500, currency: "EUR" }, created_at: "2026-08-01T13:00:00Z",
      location_id: "L_STUDIO_1",
    } })
    if (url.includes("/v2/cards?")) return new JsonResponse(200, { cards: [{
      id: "card_1", customer_id: "customer_1", enabled: true, card_brand: "VISA", last_4: "1111",
      exp_month: 12, exp_year: 2030,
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
  const transitioned = await adapter.retrievePayment(context, hosted.providerPaymentId)
  assert.equal(transitioned.providerPaymentId, "sq_payment_1")
  assert.equal(transitioned.rawReference?.orderId, "order_1")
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
  const paymentCall = calls.find((call) => call.url.endsWith("/v2/payments") && call.method === "POST")!
  assert.equal(paymentCall.body?.source_id, "method_1")
  assert.equal(paymentCall.body?.location_id, "L_STUDIO_1")
  assert.ok(paymentCall.headers.Authorization.includes("square_access"))

  const refund = await adapter.createRefund(context, {
    localPaymentId: "payment_local_1", providerPaymentId: "sq_payment_1", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:1", metadata: {},
  })
  assert.equal(refund.status, "SUCCEEDED")
  const retrievedRefund = await adapter.retrieveRefund(context, {
    providerPaymentId: "sq_payment_1",
    providerRefundId: "refund_1",
  })
  assert.equal(retrievedRefund.status, "PROCESSING")
  assert.equal(retrievedRefund.providerPaymentId, "sq_payment_1")
  assert.ok(calls.some((call) =>
    call.method === "GET" && call.url.endsWith("/v2/refunds/refund_1")
  ))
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

async function braintreeTests() {
  const calls: Array<{ query: string; variables: Record<string, unknown>; authorization: string }> = []
  const context = accountContext("PAYPAL_BRAINTREE", {
    account: {
      ...accountContext("PAYPAL_BRAINTREE").account,
      accountScopeId: "merchant_eur",
      externalMerchantAccountId: "merchant_eur",
    },
    credentials: { publicKey: "bt_public", privateKey: "bt_private" },
  })
  const transaction = {
    id: "bt_transaction_1", legacyId: "legacy_bt_1", status: "SETTLED",
    createdAt: "2026-08-01T12:00:00Z", orderId: "payment_local_1", merchantAccountId: "merchant_eur",
    amount: { value: "25.99", currencyCode: "EUR" }, customer: { id: "customer_1" },
    paymentMethod: { id: "method_1" },
  }
  const http: ProviderHttpClient = async (_url, init) => {
    const body = JSON.parse(init.body || "{}") as { query: string; variables: Record<string, unknown> }
    calls.push({ ...body, authorization: init.headers.Authorization })
    if (body.query.includes("InspectMerchant")) return new JsonResponse(200, { data: { merchant: {
      id: "merchant", status: "ACTIVE", companyName: "Braintree Studio", countryName: "Ireland",
      merchantAccounts: { edges: [{ node: { id: "merchant_eur", status: "ACTIVE", currencyCode: "EUR", dbaName: "Studio" } }] },
    } } })
    if (body.query.includes("mutation Charge")) return new JsonResponse(200, { data: { chargePaymentMethod: { transaction } } })
    if (body.query.includes("mutation Refund")) return new JsonResponse(200, { data: { refundTransaction: { refund: {
      id: "bt_refund_1", status: "SUBMITTED_FOR_SETTLEMENT", createdAt: "2026-08-01T13:00:00Z",
      orderId: "current-refund", amount: { value: "5.00", currencyCode: "EUR" },
      refundedTransaction: { id: "bt_transaction_1", merchantAccountId: "merchant_eur" },
    } } } })
    if (body.query.includes("mutation Customer")) return new JsonResponse(200, { data: { createCustomer: { customer: { id: "bt_customer_new", email: "member@test.ie" } } } })
    if (body.query.includes("CustomerPaymentMethods")) return new JsonResponse(200, { data: { node: {
      id: "customer_1", paymentMethods: { edges: [{ node: { id: "method_1", usage: "MULTI_USE", details: {
        __typename: "CreditCardDetails", brandCode: "VISA", last4: "1111", expirationMonth: "12", expirationYear: "2030",
      } } }] },
    } } })
    if (body.query.includes("DeletePaymentMethod")) return new JsonResponse(200, { data: { deletePaymentMethodFromVault: { clientMutationId: "method_1" } } })
    if (body.query.includes("query Transaction")) return new JsonResponse(200, { data: { node: transaction } })
    return new JsonResponse(400, { errors: [{ extensions: { errorType: "validation_error" } }] })
  }
  const adapter = new BraintreePaymentProviderAdapter(http)
  assert.equal((await adapter.inspectAccount(context)).chargesEnabled, true)
  assert.equal(adapter.capabilities.has("HOSTED_CHECKOUT"), false)
  assert.equal("createCheckoutSession" in adapter, false)

  const charged = await adapter.chargeSavedPaymentMethod(context, request)
  assert.equal(charged.amountMinor, 2599)
  const chargeCall = calls.find((call) => call.query.includes("mutation Charge"))!
  const input = chargeCall.variables.input as { apiRequestKey: string; transaction: { merchantAccountId: string; paymentInitiator: string } }
  assert.equal(input.apiRequestKey, "current:payment:1")
  assert.equal(input.transaction.merchantAccountId, "merchant_eur")
  assert.equal(input.transaction.paymentInitiator, "RECURRING")
  assert.ok(chargeCall.authorization.startsWith("Basic "))

  const refund = await adapter.createRefund(context, {
    localPaymentId: "payment_local_1", providerPaymentId: "bt_transaction_1", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:bt:1", metadata: {},
  })
  assert.equal(refund.amountMinor, 500)
  assert.equal(refund.status, "PROCESSING")
  assert.equal((await adapter.listPaymentMethods(context, "customer_1"))[0].reusable, true)

  const xml = "<notification><kind>subscription_went_past_due</kind><timestamp>2026-08-01T12:00:00Z</timestamp><subscription><id>sub_1</id><merchant-account-id>merchant_eur</merchant-account-id><status>Past Due</status></subscription></notification>"
  const payload = Buffer.from(xml).toString("base64")
  const digest = createHmac("sha1", "bt_private").update(payload).digest("hex")
  const webhookBody = new URLSearchParams({ bt_signature: `bt_public|${digest}`, bt_payload: payload }).toString()
  const events = await adapter.verifyAndNormalizeWebhook(context, { rawBody: webhookBody, headers: {} })
  assert.equal(events[0].resourceType, "SUBSCRIPTION")
  assert.equal(events[0].resourceId, "sub_1")
  const disputeXml = "<notification><kind>dispute_won</kind><timestamp>2026-08-02T12:00:00Z</timestamp><dispute><id>dispute_1</id><merchant-account-id>merchant_eur</merchant-account-id><status>Won</status></dispute><transaction><id>bt_transaction_1</id><merchant-account-id>merchant_eur</merchant-account-id><status>SETTLED</status></transaction></notification>"
  const disputePayload = Buffer.from(disputeXml).toString("base64")
  const disputeDigest = createHmac("sha1", "bt_private")
    .update(disputePayload).digest("hex")
  const disputeEvents = await adapter.verifyAndNormalizeWebhook(context, {
    rawBody: new URLSearchParams({
      bt_signature: `bt_public|${disputeDigest}`,
      bt_payload: disputePayload,
    }).toString(),
    headers: {},
  })
  assert.equal(disputeEvents[0].resourceType, "DISPUTE")
  assert.equal(disputeEvents[0].resourceId, "dispute_1")
  assert.equal(disputeEvents[0].normalizedStatus, "Won")
  assert.equal(disputeEvents[0].payload.transactionId, "bt_transaction_1")
  const otherXml = xml.replace("merchant_eur", "merchant_other")
  const otherPayload = Buffer.from(otherXml).toString("base64")
  const otherDigest = createHmac("sha1", "bt_private").update(otherPayload).digest("hex")
  await assert.rejects(() => adapter.verifyAndNormalizeWebhook(context, {
    rawBody: new URLSearchParams({
      bt_signature: `bt_public|${otherDigest}`,
      bt_payload: otherPayload,
    }).toString(),
    headers: {},
  }), /different merchant account/)
  const unboundXml = xml.replace("<merchant-account-id>merchant_eur</merchant-account-id>", "")
  const unboundPayload = Buffer.from(unboundXml).toString("base64")
  const unboundDigest = createHmac("sha1", "bt_private").update(unboundPayload).digest("hex")
  const unbound = await adapter.verifyAndNormalizeWebhook(context, {
    rawBody: new URLSearchParams({
      bt_signature: `bt_public|${unboundDigest}`,
      bt_payload: unboundPayload,
    }).toString(),
    headers: {},
  })
  assert.equal(unbound[0].resourceType, "UNKNOWN")
  assert.equal(unbound[0].resourceId, null)

  const oauthCalls: string[] = []
  const oauthAdapter = new BraintreePaymentProviderAdapter(async (_url, init) => {
    oauthCalls.push(init.body || "")
    return new JsonResponse(500, {})
  })
  await assert.rejects(
    () =>
      oauthAdapter.inspectAccount({
        ...context,
        account: { ...context.account, connectionType: "OAUTH" },
        credentials: { accessToken: "unsupported_braintree_oauth_token" },
      }),
    /OAuth credentials are not supported/
  )
  assert.equal(oauthCalls.length, 0, "Braintree OAuth must fail before a provider request")

  const mismatchedLocalScopeCalls: string[] = []
  const mismatchedLocalScopeAdapter = new BraintreePaymentProviderAdapter(
    async (_url, init) => {
      mismatchedLocalScopeCalls.push(init.body || "")
      return new JsonResponse(500, {})
    }
  )
  await assert.rejects(
    () =>
      mismatchedLocalScopeAdapter.retrievePayment(
        {
          ...context,
          account: { ...context.account, accountScopeId: "merchant_other" },
        },
        "bt_transaction_1"
      ),
    /merchant account and account scope do not match/
  )
  assert.equal(
    mismatchedLocalScopeCalls.length,
    0,
    "an inconsistent local Braintree scope must fail before a provider request"
  )

  const crossMerchantQueries: string[] = []
  const crossMerchantTransaction = {
    ...transaction,
    status: "AUTHORIZED",
    merchantAccountId: "merchant_other",
  }
  const crossMerchantAdapter = new BraintreePaymentProviderAdapter(
    async (_url, init) => {
      const body = JSON.parse(init.body || "{}") as { query: string }
      crossMerchantQueries.push(body.query)
      if (body.query.includes("query Transaction")) {
        return new JsonResponse(200, { data: { node: crossMerchantTransaction } })
      }
      return new JsonResponse(200, { data: {} })
    }
  )
  await assert.rejects(
    () => crossMerchantAdapter.retrievePayment(context, "bt_transaction_1"),
    /different merchant account/
  )
  await assert.rejects(
    () => crossMerchantAdapter.capturePayment(context, "bt_transaction_1", null, "capture:1"),
    /different merchant account/
  )
  await assert.rejects(
    () => crossMerchantAdapter.cancelPayment(context, "bt_transaction_1", "void:1"),
    /different merchant account/
  )
  await assert.rejects(
    () =>
      crossMerchantAdapter.createRefund(context, {
        localPaymentId: "payment_local_1",
        providerPaymentId: "bt_transaction_1",
        amountMinor: 500,
        currency: "EUR",
        idempotencyKey: "refund:cross-merchant",
        metadata: {},
      }),
    /different merchant account/
  )
  assert.equal(
    crossMerchantQueries.some((query) => query.includes("mutation")),
    false,
    "capture, void, and refund must refuse a cross-merchant transaction before mutation"
  )

  const postMutationQueries: string[] = []
  const authorizedTransaction = { ...transaction, status: "AUTHORIZED" }
  const postMutationAdapter = new BraintreePaymentProviderAdapter(async (_url, init) => {
    const body = JSON.parse(init.body || "{}") as { query: string }
    postMutationQueries.push(body.query)
    if (body.query.includes("query Transaction")) {
      return new JsonResponse(200, { data: { node: authorizedTransaction } })
    }
    if (body.query.includes("mutation Capture")) {
      return new JsonResponse(200, {
        data: { captureTransaction: { transaction: crossMerchantTransaction } },
      })
    }
    return new JsonResponse(200, { data: {} })
  })
  await assert.rejects(
    () => postMutationAdapter.capturePayment(context, "bt_transaction_1", null, "capture:2"),
    /different merchant account/,
    "a mismatched mutation response must never be stamped with the configured local scope"
  )
  assert.equal(postMutationQueries.some((query) => query.includes("mutation Capture")), true)
}

async function checkoutTests() {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: Record<string, unknown> }> = []
  const context = accountContext("CHECKOUT_COM", {
    account: {
      ...accountContext("CHECKOUT_COM").account,
      externalMerchantAccountId: "pc_abcdefghijklmnopqrstuvwxyz",
      publicConfig: { merchantCountry: "IE" },
    },
    credentials: { secretKey: "sk_sbox_test", webhookSecret: "cko_webhook" },
  })
  const payment = {
    id: "pay_abcdefghijklmnopqrstuvwxyz", action_id: "act_1", status: "Captured", approved: true,
    amount: 2599, currency: "EUR", processed_on: "2026-08-01T12:00:00Z", reference: "payment_local_1",
    processing_channel_id: "pc_abcdefghijklmnopqrstuvwxyz", customer: { id: "customer_1" }, source: { id: "method_1" },
  }
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.includes("/payments?reference=current_account_validation")) return new JsonResponse(200, { data: [] })
    if (url.endsWith("/hosted-payments") && init.method === "POST") return new JsonResponse(201, {
      id: "hpp_abcdefghijkl", _links: { redirect: { href: "https://pay.checkout.com/hpp_abcdefghijkl" } },
    })
    if (url.endsWith("/payments") && init.method === "POST") return new JsonResponse(201, payment)
    if (url.includes("/refunds") && init.method === "POST") return new JsonResponse(202, { action_id: "act_refund_1" })
    if (url.endsWith("/customers") && init.method === "POST") return new JsonResponse(201, { id: "customer_new", email: "member@test.ie" })
    if (url.includes("/customers/customer_1")) return new JsonResponse(200, { instruments: [{
      id: "method_1", type: "card", scheme: "VISA", last4: "1111", expiry_month: 12, expiry_year: 2030,
    }] })
    if (url.includes("/instruments/")) return new JsonResponse(204, undefined)
    if (url.includes("/payments/pay_")) return new JsonResponse(200, payment)
    return new JsonResponse(404, {})
  }
  const adapter = new CheckoutComPaymentProviderAdapter(http)
  assert.equal((await adapter.inspectAccount(context)).merchantId, "pc_abcdefghijklmnopqrstuvwxyz")
  assert.equal("hostedCheckoutCanSavePaymentMethod" in adapter, false)

  const hosted = await adapter.createCheckoutSession(context, request)
  assert.equal(hosted.presentation.kind, "HOSTED_REDIRECT")
  const hostedCall = calls.find((call) => call.url.endsWith("/hosted-payments"))!
  assert.equal((hostedCall.body?.billing as { address: { country: string } }).address.country, "IE")
  assert.equal(hostedCall.body?.processing_channel_id, "pc_abcdefghijklmnopqrstuvwxyz")
  assert.equal(hostedCall.headers["Cko-Idempotency-Key"], "current:payment:1")
  assert.equal(hostedCall.body?.customer, undefined)
  assert.deepEqual(hostedCall.body?.payment_method_configuration, {
    card: { store_payment_details: "disabled" },
  })
  await assert.rejects(
    () => adapter.createCheckoutSession(context, { ...request, savePaymentMethod: true }),
    /cannot establish a verified reusable payment method/
  )

  const charged = await adapter.chargeSavedPaymentMethod(context, request)
  assert.equal(charged.status, "SUCCEEDED")
  const chargeCall = calls.find((call) => call.url.endsWith("/payments") && call.method === "POST")!
  assert.equal(chargeCall.body?.merchant_initiated, true)
  assert.equal(chargeCall.body?.previous_payment_id, "initial_payment_1")
  assert.equal(chargeCall.body?.payment_type, "Recurring")

  const refund = await adapter.createRefund(context, {
    localPaymentId: "payment_local_1", providerPaymentId: "pay_abcdefghijklmnopqrstuvwxyz",
    amountMinor: 500, currency: "EUR", idempotencyKey: "cko_refund_1", metadata: {},
  })
  assert.equal(refund.status, "PROCESSING")
  assert.equal(refund.providerRefundId, "act_refund_1")
  assert.equal((await adapter.listPaymentMethods(context, "customer_1"))[0].brand, "visa")

  const body = JSON.stringify({ id: "evt_cko_1", type: "payment_captured", created_on: "2026-08-01T12:00:00Z", data: payment })
  const signature = createHmac("sha256", "cko_webhook").update(body).digest("hex")
  const events = await adapter.verifyAndNormalizeWebhook(context, { rawBody: body, headers: { "cko-signature": signature } })
  assert.equal(events[0].resourceType, "PAYMENT")
  assert.equal(events[0].resourceId, "pay_abcdefghijklmnopqrstuvwxyz")
  const refundBody = JSON.stringify({
    id: "evt_cko_refund_1", type: "payment_refunded", created_on: "2026-08-01T13:00:00Z",
    data: { ...payment, action_id: "act_refund_1", amount: 500 },
  })
  const refundSignature = createHmac("sha256", "cko_webhook").update(refundBody).digest("hex")
  const refundEvents = await adapter.verifyAndNormalizeWebhook(context, {
    rawBody: refundBody,
    headers: { "cko-signature": refundSignature },
  })
  assert.equal(refundEvents[0].resourceType, "REFUND")
  assert.equal(refundEvents[0].resourceId, "act_refund_1")
  assert.equal(refundEvents[0].normalizedStatus, "SUCCEEDED")
  assert.equal(refundEvents[0].payload.providerPaymentId, "pay_abcdefghijklmnopqrstuvwxyz")
  const missingChannelBody = JSON.stringify({
    id: "evt_cko_2", type: "payment_captured", data: {
      ...payment, processing_channel_id: undefined,
    },
  })
  const missingChannelSignature = createHmac("sha256", "cko_webhook")
    .update(missingChannelBody).digest("hex")
  await assert.rejects(() => adapter.verifyAndNormalizeWebhook(context, {
    rawBody: missingChannelBody, headers: { "cko-signature": missingChannelSignature },
  }), /missing its processing channel/)
  const otherChannelBody = JSON.stringify({
    id: "evt_cko_3", type: "payment_captured", data: {
      ...payment, processing_channel_id: "pc_otherabcdefghijklmnopqrstuv",
    },
  })
  const otherChannelSignature = createHmac("sha256", "cko_webhook")
    .update(otherChannelBody).digest("hex")
  await assert.rejects(() => adapter.verifyAndNormalizeWebhook(context, {
    rawBody: otherChannelBody, headers: { "cko-signature": otherChannelSignature },
  }), /different processing channel/)
  await assert.rejects(() => adapter.verifyAndNormalizeWebhook(context, {
    rawBody: body, headers: { "cko-signature": "0".repeat(64) },
  }), /invalid/)
}

async function main() {
  await squareTests()
  await braintreeTests()
  await checkoutTests()
  console.log("Square, Braintree, and Checkout.com provider adapter logic passed")
}

void main()
