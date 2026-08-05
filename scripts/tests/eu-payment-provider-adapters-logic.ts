import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { MolliePaymentProviderAdapter } from "../../src/lib/payments/adapters/mollie"
import { RevolutPaymentProviderAdapter } from "../../src/lib/payments/adapters/revolut"
import { RyftPaymentProviderAdapter } from "../../src/lib/payments/adapters/ryft"
import type { ProviderHttpClient } from "../../src/lib/payments/adapters/http"
import { normalizeProviderDisputeWebhookEvent } from "../../src/lib/payments/provider-dispute-ledger"
import type { ProviderExecutionContext, ProviderPaymentRequest } from "../../src/lib/payments/provider-types"

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => body === undefined ? "" : JSON.stringify(body),
  }
}

function context(provider: "MOLLIE" | "REVOLUT" | "RYFT", overrides: Partial<ProviderExecutionContext["account"]> = {}): ProviderExecutionContext {
  return {
    account: {
      providerAccountId: `${provider.toLowerCase()}_account`,
      provider,
      accountScopeId: `${provider.toLowerCase()}_scope`,
      externalMerchantAccountId: provider === "MOLLIE" ? "pfl_studio" : `${provider.toLowerCase()}_merchant`,
      ownership: "STUDIO_OWNED",
      connectionType: "API_CREDENTIALS",
      credentialRef: "pcv1:memory:00000000-0000-4000-8000-000000000001",
      credentialVersion: 1,
      environment: "SANDBOX",
      studioId: "studio_1",
      locationId: "location_1",
      ...overrides,
    },
    credentials: { apiKey: `${provider.toLowerCase()}_secret`, webhookSecret: `${provider.toLowerCase()}_webhook` },
  }
}

const paymentRequest: ProviderPaymentRequest = {
  localPaymentId: "payment_1",
  amountMinor: 2500,
  currency: "EUR",
  idempotencyKey: "payment:create:1",
  description: "Reformer class",
  returnUrl: "https://current.test/payments/return",
  cancelUrl: "https://current.test/payments/cancel",
  metadata: { localPaymentId: "payment_1" },
}

async function testMollie() {
  const calls: Array<{ url: string; headers: Record<string, string>; body?: string }> = []
  const payment = {
    id: "tr_payment",
    profileId: "pfl_studio",
    status: "open",
    amount: { value: "25.00", currency: "EUR" },
    createdAt: "2026-08-04T10:00:00.000Z",
    _links: { checkout: { href: "https://www.mollie.com/checkout/tr_payment" } },
  }
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body })
    if (url.includes("/profiles/")) return response({ id: "pfl_studio", name: "Studio", status: "verified" })
    if (url.endsWith("/payments") && init.method === "POST") return response(payment, 201)
    if (url.includes("/payments/tr_payment/refunds/re_refund")) return response({
      id: "re_refund", paymentId: "tr_payment", status: "refunded",
      amount: { value: "5.00", currency: "EUR" },
      metadata: { refundAttemptId: "refund_attempt_1" },
    })
    if (url.includes("/payments/tr_payment") && !url.includes("/refunds")) return response({ ...payment, status: "paid" })
    if (url.includes("/payments/tr_foreign")) return response({ ...payment, id: "tr_foreign", profileId: "pfl_other", status: "paid" })
    if (url.endsWith("/payments/tr_payment/refunds")) return response({ id: "re_refund", paymentId: "tr_payment", status: "pending", amount: { value: "5.00", currency: "EUR" } }, 201)
    if (url.includes("/customers/cst_1/subscriptions") && init.method === "POST") {
      return response({ id: "sub_1", profileId: "pfl_studio", status: "active", startDate: "2026-08-05" }, 201)
    }
    throw new Error(`Unexpected Mollie request ${init.method} ${url}`)
  }
  const adapter = new MolliePaymentProviderAdapter(http, () => "https://current.test")
  const ctx = context("MOLLIE")
  assert.equal((await adapter.inspectAccount(ctx)).valid, true)
  const checkout = await adapter.createCheckoutSession(ctx, paymentRequest)
  assert.equal(checkout.presentation.kind, "HOSTED_REDIRECT")
  const createCall = calls.find((call) => call.url.endsWith("/payments") && call.body)
  assert.equal(createCall?.headers["Idempotency-Key"], paymentRequest.idempotencyKey)
  const createBody = JSON.parse(createCall?.body || "{}")
  assert.equal(createBody.webhookUrl, "https://current.test/api/payments/webhooks/MOLLIE/mollie_account")
  assert.equal("profileId" in createBody, false)
  assert.equal("testmode" in createBody, false)
  const refund = await adapter.createRefund(ctx, {
    localPaymentId: "payment_1", providerPaymentId: "tr_payment", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:1", metadata: {},
  })
  assert.equal(refund.status, "PROCESSING")
  const retrievedRefund = await adapter.retrieveRefund(ctx, {
    providerPaymentId: "tr_payment",
    providerRefundId: "re_refund",
  })
  assert.equal(retrievedRefund.status, "SUCCEEDED")
  assert.equal(retrievedRefund.providerPaymentId, "tr_payment")
  assert.ok(calls.some((call) =>
    call.url.includes("/payments/tr_payment/refunds/re_refund")
  ))
  const webhook = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody: "id=tr_payment",
    headers: { "content-type": "application/x-www-form-urlencoded" },
  })
  assert.equal(webhook[0].normalizedStatus, "SUCCEEDED")
  await assert.rejects(() => adapter.retrievePayment(ctx, "tr_foreign"), /different payment profile/)

  const oauthCtx: ProviderExecutionContext = {
    account: { ...ctx.account, connectionType: "OAUTH" },
    credentials: { accessToken: "mollie_access" },
  }
  await adapter.createCheckoutSession(oauthCtx, { ...paymentRequest, idempotencyKey: "payment:create:oauth" })
  const oauthCreateCall = calls.find((call) =>
    call.headers.Authorization === "Bearer mollie_access" && call.url.endsWith("/payments")
  )
  const oauthCreateBody = JSON.parse(oauthCreateCall?.body || "{}")
  assert.equal(oauthCreateBody.profileId, "pfl_studio")
  assert.equal(oauthCreateBody.testmode, true)
  const subscription = await adapter.createSubscription(oauthCtx, {
    localSubscriptionId: "membership_1",
    providerCustomerId: "cst_1",
    providerPaymentMethodId: "mdt_1",
    amountMinor: 2500,
    currency: "EUR",
    interval: "MONTH",
    intervalCount: 1,
    startsAt: new Date("2026-08-05T00:00:00.000Z"),
    description: "Monthly membership",
    idempotencyKey: "subscription:create:1",
    metadata: {},
  })
  assert.equal(subscription.providerSubscriptionId, "pfl_studio:cst_1:sub_1")
  const subscriptionCall = calls.find((call) => call.url.includes("/customers/cst_1/subscriptions") && call.body)
  const subscriptionBody = JSON.parse(subscriptionCall?.body || "{}")
  assert.equal(subscriptionBody.profileId, "pfl_studio")
  assert.equal(subscriptionBody.testmode, true)
  assert.equal(subscriptionBody.webhookUrl, "https://current.test/api/payments/webhooks/MOLLIE/mollie_account")
  await assert.rejects(
    () => adapter.retrieveSubscription(oauthCtx, "pfl_other:cst_1:sub_1"),
    /different payment profile/
  )
  await assert.rejects(() => adapter.createCheckoutSession(ctx, { ...paymentRequest, presentationPreference: "NATIVE_SDK" }), /hosted checkout/)
  await assert.rejects(() => adapter.createCheckoutSession(ctx, { ...paymentRequest, captureMode: "MANUAL" }), /manual capture/)
}

async function testRevolut() {
  const calls: Array<{ url: string; headers: Record<string, string>; body?: string }> = []
  const order = {
    id: "order-1",
    type: "payment",
    state: "pending",
    amount: 2500,
    currency: "EUR",
    checkout_url: "https://checkout.revolut.com/order-1",
    created_at: "2026-08-04T10:00:00.000Z",
    payments: [],
  }
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body })
    if (url.includes("/orders?limit=1")) return response({ orders: [] })
    if (url.endsWith("/orders") && init.method === "POST") return response(order, 201)
    if (url.endsWith("/orders/order-1/payments")) return response({ id: "charge-1", order_id: "order-1", state: "completed" })
    if (url.endsWith("/orders/order-1")) return response({ ...order, state: "completed" })
    if (url.endsWith("/orders/order-missing-amount")) {
      const withoutAmount: Record<string, unknown> = { ...order }
      delete withoutAmount.amount
      return response({ ...withoutAmount, id: "order-missing-amount", state: "completed" })
    }
    throw new Error(`Unexpected Revolut request ${init.method} ${url}`)
  }
  const now = 1_775_296_800_000
  const adapter = new RevolutPaymentProviderAdapter(http, () => now)
  const ctx = context("REVOLUT")
  assert.equal((await adapter.inspectAccount(ctx)).chargesEnabled, true)
  const checkout = await adapter.createCheckoutSession(ctx, paymentRequest)
  assert.equal(checkout.presentation.kind, "HOSTED_REDIRECT")
  const createCall = calls.find((call) => call.url.endsWith("/orders") && call.body)
  assert.equal(createCall?.headers["Idempotency-Key"], paymentRequest.idempotencyKey)
  assert.equal(JSON.parse(createCall?.body || "{}").merchant_order_data.reference, "payment_1")
  await assert.rejects(() => adapter.createCheckoutSession(ctx, { ...paymentRequest, savePaymentMethod: true }), /attached customer/)
  const saved = await adapter.chargeSavedPaymentMethod(ctx, {
    ...paymentRequest,
    customerId: "customer-1",
    paymentMethodId: "customer-1:card:method-1",
    mandateId: "mandate_current_1",
  })
  assert.equal(saved.status, "SUCCEEDED")
  await assert.rejects(() => adapter.retrievePayment(ctx, "order-missing-amount"), /missing amount/)
  const payCall = calls.find((call) => call.url.endsWith("/orders/order-1/payments"))
  assert.equal(JSON.parse(payCall?.body || "{}").saved_payment_method.initiator, "merchant")

  const timestamp = String(now)
  const rawBody = JSON.stringify({ event: "ORDER_COMPLETED", order_id: "order-1", merchant_order_ext_ref: "payment_1" })
  const signature = `v1=${createHmac("sha256", "revolut_webhook").update(`v1.${timestamp}.${rawBody}`).digest("hex")}`
  const events = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody,
    headers: { "Revolut-Request-Timestamp": timestamp, "Revolut-Signature": signature },
  })
  assert.equal(events[0].providerEventId, "ORDER_COMPLETED:order-1")

  const disputeBody = JSON.stringify({
    event: "DISPUTE_WON",
    dispute_id: "dispute-1",
    order_id: "order-1",
    merchant_order_ext_ref: "payment_1",
  })
  const disputeSignature = `v1=${createHmac("sha256", "revolut_webhook").update(`v1.${timestamp}.${disputeBody}`).digest("hex")}`
  const disputeEvents = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody: disputeBody,
    headers: {
      "Revolut-Request-Timestamp": timestamp,
      "Revolut-Signature": disputeSignature,
    },
  })
  assert.equal(disputeEvents[0].resourceType, "DISPUTE")
  assert.equal(disputeEvents[0].resourceId, "dispute-1")
  assert.equal(disputeEvents[0].payload.orderId, "order-1")
  const normalizedDispute = normalizeProviderDisputeWebhookEvent(disputeEvents[0])
  assert.equal(normalizedDispute.providerDisputeId, "dispute-1")
  assert.equal(normalizedDispute.providerPaymentIdHint, "order-1")
  assert.equal(normalizedDispute.localPaymentIdHint, "payment_1")
  assert.equal(normalizedDispute.status, "WON")

  const unidentifiedDisputeBody = JSON.stringify({
    event: "DISPUTE_WON",
    order_id: "order-1",
    merchant_order_ext_ref: "payment_1",
  })
  const unidentifiedDisputeSignature = `v1=${createHmac("sha256", "revolut_webhook").update(`v1.${timestamp}.${unidentifiedDisputeBody}`).digest("hex")}`
  const unidentifiedDisputeEvents = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody: unidentifiedDisputeBody,
    headers: {
      "Revolut-Request-Timestamp": timestamp,
      "Revolut-Signature": unidentifiedDisputeSignature,
    },
  })
  assert.equal(unidentifiedDisputeEvents[0].resourceType, "UNKNOWN")
  assert.equal(unidentifiedDisputeEvents[0].resourceId, null)

  await assert.rejects(() => adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody, headers: { "Revolut-Request-Timestamp": timestamp, "Revolut-Signature": "v1=bad" },
  }), /signature is invalid/)
}

async function testRyft() {
  const calls: Array<{ url: string; body?: string }> = []
  const payment = {
    id: "ps_payment",
    amount: 2500,
    currency: "EUR",
    status: "PendingPayment",
    clientSecret: "ps_payment_secret",
    createdTimestamp: 1_775_296_800,
  }
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, body: init.body })
    if (url.includes("/payment-sessions?limit=1")) return response({ items: [] })
    if (url.endsWith("/payment-sessions") && init.method === "POST") return response(payment)
    if (url.endsWith("/payment-sessions/ps_payment")) return response({ ...payment, status: "Captured" })
    if (url.endsWith("/payment-sessions/ps_failed")) return response({ ...payment, id: "ps_failed", status: "Failed" })
    if (url.endsWith("/payment-sessions/ps_unknown")) return response({ ...payment, id: "ps_unknown", status: "FutureStatus" })
    if (url.includes("/payment-sessions?startTimestamp=")) return response({
      items: [{ ...payment, status: "Captured" }],
      paginationToken: "next_payment_page",
    })
    if (url.includes("/payment-sessions/ps_payment/transactions?")) return response({
      items: [{
        id: "txn_refund_1", paymentSessionId: "ps_payment", amount: 500,
        currency: "EUR", type: "Refund", status: "Succeeded",
        createdTimestamp: 1_775_296_900,
      }],
      paginationToken: null,
    })
    if (url.endsWith("/payment-sessions/ps_payment/transactions/txn_refund_1")) return response({
      id: "txn_refund_1", paymentSessionId: "ps_payment", amount: 500,
      currency: "EUR", type: "Refund", status: "Succeeded",
      createdTimestamp: 1_775_296_900,
    })
    throw new Error(`Unexpected Ryft request ${init.method} ${url}`)
  }
  const adapter = new RyftPaymentProviderAdapter(http)
  const ctx = context("RYFT", { publicConfig: { publicKey: "pk_ryft_studio" } })
  assert.equal((await adapter.inspectAccount(ctx)).valid, true)
  const checkout = await adapter.createCheckoutSession(ctx, { ...paymentRequest, presentationPreference: "NATIVE_SDK" })
  assert.equal(checkout.presentation.kind, "NATIVE_SDK")
  await assert.rejects(() => adapter.createCheckoutSession(ctx, { ...paymentRequest, presentationPreference: "HOSTED_REDIRECT" }), /does not provide hosted checkout/)
  await assert.rejects(() => adapter.createCheckoutSession(ctx, { ...paymentRequest, savePaymentMethod: true }), /attached customer/)
  await assert.rejects(() => adapter.chargeSavedPaymentMethod(ctx, {
    ...paymentRequest, customerId: "cus_1", paymentMethodId: "pmt_1", mandateId: "mandate_current_1",
  }), /initial payment session/)
  await assert.rejects(() => adapter.chargeSavedPaymentMethod(ctx, {
    ...paymentRequest, customerId: "cus_1", paymentMethodId: "pmt_1", mandateId: "ps_ bad",
  }), /initial payment session/)
  const saved = await adapter.chargeSavedPaymentMethod(ctx, {
    ...paymentRequest,
    customerId: "cus_1",
    paymentMethodId: "pmt_1",
    mandateId: "ps_verified_initial",
    metadata: {
      ...paymentRequest.metadata,
      ryftInitialPaymentSessionId: "ps_unverified_metadata",
    },
  })
  assert.equal(saved.providerPaymentId, "ps_payment")
  const recurringCall = calls.find((call) => {
    if (!call.url.endsWith("/payment-sessions") || !call.body) return false
    const body = JSON.parse(call.body) as Record<string, unknown>
    return "previousPayment" in body
  })
  const recurringBody = JSON.parse(recurringCall?.body || "{}") as {
    previousPayment?: { id?: string }
  }
  assert.equal(
    recurringBody.previousPayment?.id,
    "ps_verified_initial",
    "Ryft recurring charges must use the verified mandate/session identity, never caller metadata"
  )
  assert.equal((await adapter.retrievePayment(ctx, "ps_failed")).status, "FAILED")
  assert.equal((await adapter.retrievePayment(ctx, "ps_unknown")).status, "PROCESSING")

  const webhookBody = JSON.stringify({
    id: "ev_1", eventType: "PaymentSession.captured", createdTimestamp: 1_775_296_800,
    data: { id: "ps_payment", status: "Captured", amount: 2500, currency: "EUR", metadata: { localPaymentId: "payment_1" } },
  })
  const signature = createHmac("sha256", "ryft_webhook").update(webhookBody).digest("hex")
  const events = await adapter.verifyAndNormalizeWebhook(ctx, { rawBody: webhookBody, headers: { Signature: signature } })
  assert.equal(events[0].providerEventId, "ev_1")
  assert.equal(events[0].resourceType, "PAYMENT")
  assert.equal(events[0].normalizedStatus, "SUCCEEDED")

  const refundWebhookBody = JSON.stringify({
    id: "ev_refund_1", eventType: "PaymentSession.refunded", createdTimestamp: 1_775_296_900,
    data: { id: "ps_payment", amount: 500, currency: "EUR" },
  })
  const refundWebhookSignature = createHmac("sha256", "ryft_webhook")
    .update(refundWebhookBody).digest("hex")
  const refundEvents = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody: refundWebhookBody, headers: { Signature: refundWebhookSignature },
  })
  assert.equal(refundEvents[0].resourceType, "UNKNOWN")

  const retrievedRefund = await adapter.retrieveRefund(ctx, {
    providerPaymentId: "ps_payment",
    providerRefundId: "txn_refund_1",
  })
  assert.equal(retrievedRefund.status, "SUCCEEDED")
  assert.equal(retrievedRefund.providerPaymentId, "ps_payment")
  assert.ok(calls.some((call) =>
    call.url.endsWith("/payment-sessions/ps_payment/transactions/txn_refund_1")
  ))

  const reconciled = await adapter.reconcile(ctx, {
    from: new Date("2026-04-04T00:00:00Z"),
    to: new Date("2026-04-05T00:00:00Z"),
    limit: 100,
  })
  assert.equal(reconciled.payments[0].status, "SUCCEEDED")
  assert.equal(reconciled.refunds[0].providerRefundId, "txn_refund_1")
  assert.equal(reconciled.refunds[0].status, "SUCCEEDED")
  assert.equal(reconciled.nextCursor, "next_payment_page")
  const reconciliationCall = calls.find((call) => call.url.includes("startTimestamp="))!
  assert.equal(new URL(reconciliationCall.url).searchParams.get("limit"), "50")
  assert.equal(new URL(reconciliationCall.url).searchParams.has("pageSize"), false)
}

async function main() {
  await testMollie()
  await testRevolut()
  await testRyft()
  console.log("EU payment provider adapter logic passed")
}

void main()
