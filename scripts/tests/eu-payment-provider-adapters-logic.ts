import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { MolliePaymentProviderAdapter } from "../../src/lib/payments/adapters/mollie"
import {
  RevolutPaymentProviderAdapter,
  revolutProviderIdempotencyKey,
} from "../../src/lib/payments/adapters/revolut"
import type { ProviderHttpClient } from "../../src/lib/payments/adapters/http"
import { DefinitiveProviderPaymentFailure } from "../../src/lib/payments/provider-errors"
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

function context(provider: "MOLLIE" | "REVOLUT", overrides: Partial<ProviderExecutionContext["account"]> = {}): ProviderExecutionContext {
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
      publicConfig: provider === "REVOLUT"
        ? { publicToken: "pk_revolut_public" }
        : undefined,
      ...overrides,
    },
    credentials: {
      apiKey: provider === "MOLLIE" ? "test_mollie_secret" : `${provider.toLowerCase()}_secret`,
      webhookSecret: `${provider.toLowerCase()}_webhook`,
    },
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
  let setupMandateScopes = ["customer-not-present"]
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
    if (url.endsWith("/payments") && init.method === "POST") {
      const body = JSON.parse(init.body || "{}")
      if (body.amount?.value === "0.00") {
        return response({
          ...payment,
          id: "tr_setup",
          amount: { value: "0.00", currency: "EUR" },
          customerId: "cst_1",
          metadata: body.metadata,
          _links: { checkout: { href: "https://www.mollie.com/checkout/tr_setup" } },
        }, 201)
      }
      if (body.storeCredentials === true) {
        return response({
          ...payment,
          status: "paid",
          customerId: "cst_1",
          mandateId: "mdt_2",
          metadata: body.metadata,
        }, 201)
      }
      if (body.mandateId === "mdt_2" && body.sequenceType === "oneoff") {
        return response({
          ...payment,
          customerId: "cst_1",
          mandateId: "mdt_2",
          metadata: body.metadata,
        }, 201)
      }
      return response({ ...payment, metadata: body.metadata }, 201)
    }
    if (url.includes("/payments/tr_payment/refunds/re_refund")) return response({
      id: "re_refund", paymentId: "tr_payment", status: "refunded",
      amount: { value: "5.00", currency: "EUR" },
      metadata: { refundAttemptId: "refund_attempt_1" },
    })
    if (url.includes("/payments/tr_payment/refunds?") && init.method === "GET") return response({
      _embedded: { refunds: [{
        id: "re_refund", paymentId: "tr_payment", status: "refunded",
        amount: { value: "5.00", currency: "EUR" },
        metadata: { refundAttemptId: "refund_attempt_1" },
      }] },
    })
    if (url.includes("/payments/tr_failed")) return response({
      ...payment,
      id: "tr_failed",
      status: "failed",
      details: {
        failureReason: "card_expired",
        failureMessage: "This card has expired.",
      },
    })
    if (url.includes("/payments/tr_payment") && !url.includes("/refunds")) return response({ ...payment, status: "paid" })
    if (url.includes("/payments/tr_setup")) return response({
      ...payment,
      id: "tr_setup",
      status: "paid",
      amount: { value: "0.00", currency: "EUR" },
      customerId: "cst_1",
      mandateId: "mdt_1",
      metadata: { localClientId: "client_1", usage: "RECURRING" },
    })
    if (url.includes("/customers/cst_1/mandates/mdt_1")) return response({
      id: "mdt_1", status: "valid", method: "creditcard", scopes: setupMandateScopes,
      details: { cardLabel: "Visa", cardNumber: "****1111" },
    })
    if (url.includes("/customers/cst_1/mandates?")) return response({
      _embedded: { mandates: [
        { id: "mdt_1", status: "valid", method: "creditcard", scopes: ["customer-not-present"] },
        { id: "mdt_2", status: "valid", method: "creditcard", scopes: ["customer-present"] },
      ] },
    })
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
  assert.ok(calls.some((call) => call.url.endsWith("/profiles/me")))
  const unverifiedAdapter = new MolliePaymentProviderAdapter(async (url) => {
    assert.ok(url.endsWith("/profiles/me"))
    return response({ id: "pfl_studio", name: "Studio", status: "unverified" })
  })
  const unverifiedHealth = await unverifiedAdapter.inspectAccount(ctx)
  assert.equal(unverifiedHealth.valid, true)
  assert.equal(unverifiedHealth.chargesEnabled, true)
  assert.equal(unverifiedHealth.payoutsEnabled, null)
  await assert.rejects(
    () => adapter.inspectAccount({
      ...ctx,
      credentials: { apiKey: "live_wrong_environment" },
    }),
    /does not match the configured Sandbox or Live environment/
  )
  const checkout = await adapter.createCheckoutSession(ctx, paymentRequest)
  assert.equal(checkout.presentation.kind, "HOSTED_REDIRECT")
  const embedded = await adapter.createCheckoutSession(ctx, {
    ...paymentRequest,
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(embedded.presentation.kind, "EMBEDDED_WEB")
  assert.equal(embedded.presentation.kind === "EMBEDDED_WEB" ? embedded.presentation.sdk : null, "MOLLIE")
  assert.equal(embedded.providerPaymentId, "mollie-pending:payment_1")
  const handedOff = await adapter.replaceUntouchedEmbeddedCheckoutWithHosted(
    ctx,
    embedded.providerPaymentId,
    { ...paymentRequest, presentationPreference: "EMBEDDED_WEB" }
  )
  assert.equal(handedOff.presentation.kind, "HOSTED_REDIRECT")
  const handoffCreate = [...calls].reverse().find(
    (call) => call.url.endsWith("/payments") &&
      call.headers["Idempotency-Key"] === paymentRequest.idempotencyKey
  )
  const handoffBody = JSON.parse(handoffCreate?.body || "{}")
  assert.equal("method" in handoffBody, false)
  assert.equal("cardToken" in handoffBody, false)
  await assert.rejects(
    () => adapter.replaceUntouchedEmbeddedCheckoutWithHosted(
      ctx,
      "tr_already_created",
      { ...paymentRequest, presentationPreference: "EMBEDDED_WEB" }
    ),
    /already created a provider payment/
  )
  const embeddedPayment = await adapter.completeEmbeddedCheckout(
    ctx,
    embedded.providerPaymentId,
    "card-token-test",
    { ...paymentRequest, presentationPreference: "EMBEDDED_WEB" }
  )
  assert.equal(embeddedPayment.providerPaymentId, "tr_payment")
  const embeddedCreate = [...calls].reverse().find((call) => call.url.endsWith("/payments") && call.body?.includes("card-token-test"))
  const embeddedBody = JSON.parse(embeddedCreate?.body || "{}")
  assert.equal(embeddedBody.method, "creditcard")
  assert.equal(embeddedBody.cardToken, "card-token-test")
  const customerSave = await adapter.completeEmbeddedCheckout(
    ctx,
    embedded.providerPaymentId,
    "customer-card-token",
    {
      ...paymentRequest,
      customerId: "cst_1",
      savePaymentMethod: true,
      savePaymentMethodFor: "CUSTOMER",
      presentationPreference: "EMBEDDED_WEB",
    }
  )
  assert.equal(customerSave.status, "SUCCEEDED")
  assert.equal(customerSave.paymentMethodId, "cst_1:mdt_2")
  const customerSaveBody = JSON.parse(
    [...calls].reverse().find((call) =>
      call.url.endsWith("/payments") && call.body?.includes("customer-card-token")
    )?.body || "{}"
  )
  assert.equal(customerSaveBody.sequenceType, "oneoff")
  assert.equal(customerSaveBody.storeCredentials, true)
  await assert.rejects(
    () => adapter.createCheckoutSession(ctx, { ...paymentRequest, amountMinor: 0 }),
    /positive integer/
  )
  const createCall = calls.find((call) => call.url.endsWith("/payments") && call.body)
  assert.equal(createCall?.headers["Idempotency-Key"], paymentRequest.idempotencyKey)
  const createBody = JSON.parse(createCall?.body || "{}")
  assert.equal(createBody.webhookUrl, "https://current.test/api/payments/webhooks/MOLLIE/mollie_account")
  assert.equal("profileId" in createBody, false)
  assert.equal("testmode" in createBody, false)
  const refund = await adapter.createRefund(ctx, {
    localPaymentId: "payment_1", providerPaymentId: "tr_payment", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:1",
    metadata: { refundAttemptId: "refund_attempt_1" },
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
  const paymentRefunds = await adapter.listPaymentRefunds(ctx, "tr_payment")
  assert.equal(paymentRefunds.length, 1)
  assert.equal(paymentRefunds[0]?.rawReference?.refundAttemptId, "refund_attempt_1")
  assert.ok(calls.some((call) =>
    call.url.includes("/payments/tr_payment/refunds?limit=250")
  ))
  const webhook = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody: "id=tr_payment",
    headers: { "content-type": "application/x-www-form-urlencoded" },
  })
  assert.equal(webhook[0].normalizedStatus, "SUCCEEDED")
  const failedPayment = await adapter.retrievePayment(ctx, "tr_failed")
  assert.equal(failedPayment.status, "FAILED")
  assert.equal(failedPayment.failureCode, "card_expired")
  assert.equal(failedPayment.failureMessage, "This card has expired.")
  const rejectedRecurringAdapter = new MolliePaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/payments") && init.method === "POST") {
      return response({
        status: 422,
        title: "Unprocessable Entity",
        detail: "The mandate is no longer valid.",
        field: "mandateId",
      }, 422)
    }
    throw new Error(`Unexpected rejected Mollie request ${init.method} ${url}`)
  })
  await assert.rejects(
    () => rejectedRecurringAdapter.chargeSavedPaymentMethod(ctx, {
      ...paymentRequest,
      customerId: "cst_1",
      paymentMethodId: "cst_1:mdt_1",
      mandateId: "mdt_1",
    }),
    (error: unknown) => {
      assert.ok(error instanceof DefinitiveProviderPaymentFailure)
      assert.equal(error.failureCode, "INVALID_MANDATE")
      return true
    }
  )
  await assert.rejects(() => adapter.retrievePayment(ctx, "tr_foreign"), /different payment profile/)

  const longSetupIdempotencyKey = `plan-method-replacement:${"x".repeat(120)}`
  const setup = await adapter.createPaymentMethodSetup(ctx, {
    localClientId: "client_1",
    providerCustomerId: "cst_1",
    customerName: "Test Member",
    customerEmail: "member@test.ie",
    currency: "EUR",
    usage: "RECURRING",
    returnUrl: "https://current.test/account",
    idempotencyKey: longSetupIdempotencyKey,
    consentVersion: 1,
    consentTextHash: "a".repeat(64),
    metadata: { localClientId: "client_1" },
  })
  const setupCreateCall = [...calls].reverse().find((call) =>
    call.url.endsWith("/payments") && call.body?.includes('"value":"0.00"')
  )
  const mollieSetupIdempotencyKey = setupCreateCall?.headers["Idempotency-Key"]
  assert.equal(mollieSetupIdempotencyKey?.length, 72)
  assert.ok(mollieSetupIdempotencyKey?.startsWith("current:"))
  assert.notEqual(mollieSetupIdempotencyKey, longSetupIdempotencyKey)
  const repeatedSetup = await adapter.createPaymentMethodSetup(ctx, {
    localClientId: "client_1",
    providerCustomerId: "cst_1",
    customerName: "Test Member",
    customerEmail: "member@test.ie",
    currency: "EUR",
    usage: "RECURRING",
    returnUrl: "https://current.test/account",
    idempotencyKey: longSetupIdempotencyKey,
    consentVersion: 1,
    consentTextHash: "a".repeat(64),
    metadata: { localClientId: "client_1" },
  })
  assert.equal(repeatedSetup.providerSetupId, setup.providerSetupId)
  const repeatedSetupCreateCall = [...calls].reverse().find((call) =>
    call !== setupCreateCall &&
    call.url.endsWith("/payments") &&
    call.body?.includes('"value":"0.00"')
  )
  assert.equal(
    repeatedSetupCreateCall?.headers["Idempotency-Key"],
    mollieSetupIdempotencyKey
  )
  const activeSetup = await adapter.retrievePaymentMethodSetup(ctx, setup.providerSetupId)
  assert.equal(activeSetup.paymentMethod?.reusable, true)
  setupMandateScopes = ["customer-present"]
  const nonReusableSetup = await adapter.retrievePaymentMethodSetup(ctx, setup.providerSetupId)
  assert.equal(nonReusableSetup.paymentMethod?.reusable, false)
  assert.equal(nonReusableSetup.paymentMethod?.status, "INACTIVE")
  const mandates = await adapter.listPaymentMethods(ctx, "cst_1")
  assert.deepEqual(mandates.map((method) => method.reusable), [true, true])
  assert.deepEqual(
    mandates.map((method) => method.customerInitiatedReusable),
    [false, true]
  )
  const customerReuse = await adapter.completeCustomerInitiatedSavedPayment(
    ctx,
    embedded.providerPaymentId,
    {
      ...paymentRequest,
      customerId: "cst_1",
      paymentMethodId: "cst_1:mdt_2",
      presentationPreference: "EMBEDDED_WEB",
    }
  )
  assert.equal(customerReuse.status, "REQUIRES_ACTION")
  assert.equal(customerReuse.customerId, "cst_1")
  assert.equal(customerReuse.paymentMethodId, "cst_1:mdt_2")
  assert.equal(
    customerReuse.requiresActionUrl,
    "https://www.mollie.com/checkout/tr_payment"
  )
  const customerReuseBody = JSON.parse(
    [...calls].reverse().find((call) =>
      call.url.endsWith("/payments") &&
      call.body?.includes('"customerId":"cst_1"') &&
      call.body?.includes('"mandateId":"mdt_2"') &&
      call.body?.includes('"sequenceType":"oneoff"') &&
      !call.body?.includes('"storeCredentials":true')
    )?.body || "{}"
  )
  assert.equal(customerReuseBody.sequenceType, "oneoff")
  assert.equal(customerReuseBody.customerId, "cst_1")
  assert.equal(customerReuseBody.method, "creditcard")
  assert.equal(customerReuseBody.mandateId, "mdt_2")
  const customerReuseCall = [...calls].reverse().find((call) =>
    call.url.endsWith("/payments") &&
    call.body === JSON.stringify(customerReuseBody)
  )
  assert.ok(customerReuseCall?.headers["Idempotency-Key"])

  const interruptedCalls: Array<{
    url: string
    method: string
    body?: string
  }> = []
  const interruptedAdapter = new MolliePaymentProviderAdapter(
    async (url, init) => {
      interruptedCalls.push({ url, method: init.method, body: init.body })
      if (url.endsWith("/payments") && init.method === "POST") {
        throw new Error("simulated interrupted Mollie response")
      }
      if (
        url.includes("/customers/cst_1/payments?") &&
        init.method === "GET"
      ) {
        return response({
          _embedded: {
            payments: [{
              ...payment,
              customerId: "cst_1",
              mandateId: "mdt_2",
              metadata: { localPaymentId: "payment_1" },
            }],
          },
        })
      }
      throw new Error(`Unexpected recovery request ${init.method} ${url}`)
    },
    () => "https://current.test"
  )
  await assert.rejects(
    () => interruptedAdapter.completeCustomerInitiatedSavedPayment(
      ctx,
      "mollie-pending:payment_1",
      {
        ...paymentRequest,
        customerId: "cst_1",
        paymentMethodId: "cst_1:mdt_2",
        presentationPreference: "EMBEDDED_WEB",
      }
    ),
    /simulated interrupted Mollie response/
  )
  assert.equal(
    interruptedCalls.filter((call) => call.method === "POST").length,
    1
  )
  assert.equal(
    interruptedCalls.filter((call) => call.method === "GET").length,
    0
  )
  const recoveredReuse =
    await interruptedAdapter.recoverCustomerInitiatedSavedPayment(
      ctx,
      "mollie-pending:payment_1",
      {
        ...paymentRequest,
        customerId: "cst_1",
        paymentMethodId: "cst_1:mdt_2",
        presentationPreference: "EMBEDDED_WEB",
      }
    )
  assert.ok(recoveredReuse)
  assert.equal(recoveredReuse.providerPaymentId, "tr_payment")
  assert.equal(recoveredReuse.paymentMethodId, "cst_1:mdt_2")
  assert.equal(
    interruptedCalls.filter((call) => call.method === "POST").length,
    1
  )
  assert.equal(
    interruptedCalls.filter((call) => call.method === "GET").length,
    1
  )

  let definitiveSavedCardCalls = 0
  const definitiveSavedCardAdapter = new MolliePaymentProviderAdapter(
    async () => {
      definitiveSavedCardCalls += 1
      return response({ title: "Unprocessable Entity" }, 422)
    },
    () => "https://current.test"
  )
  await assert.rejects(
    () => definitiveSavedCardAdapter.completeCustomerInitiatedSavedPayment(
      ctx,
      "mollie-pending:payment_1",
      {
        ...paymentRequest,
        customerId: "cst_1",
        paymentMethodId: "cst_1:mdt_2",
        presentationPreference: "EMBEDDED_WEB",
      }
    ),
    (error: unknown) => {
      assert.ok(error instanceof DefinitiveProviderPaymentFailure)
      assert.equal(error.failureCode, "SAVED_CARD_REJECTED")
      assert.equal(error.message, "Unprocessable Entity")
      return true
    }
  )
  assert.equal(definitiveSavedCardCalls, 1)

  const oauthCtx: ProviderExecutionContext = {
    account: { ...ctx.account, connectionType: "OAUTH" },
    credentials: { accessToken: "mollie_access" },
  }
  assert.equal((await adapter.inspectAccount(oauthCtx)).valid, true)
  assert.ok(calls.some((call) =>
    call.url.endsWith("/profiles/pfl_studio?testmode=true") &&
    call.headers.Authorization === "Bearer mollie_access"
  ))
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
  await assert.rejects(() => adapter.createCheckoutSession(ctx, { ...paymentRequest, presentationPreference: "NATIVE_SDK" }), /native checkout/)
  await assert.rejects(() => adapter.createCheckoutSession(ctx, { ...paymentRequest, captureMode: "MANUAL" }), /manual capture/)
}

async function testRevolut() {
  const longProviderKey = revolutProviderIdempotencyKey("refund:" + "x".repeat(180))
  assert.equal(longProviderKey.length, 36)
  assert.match(longProviderKey, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(
    revolutProviderIdempotencyKey("a9cb44c5-859e-44d1-b88c-66c37eadc09e"),
    "a9cb44c5-859e-44d1-b88c-66c37eadc09e"
  )
  assert.notEqual(
    revolutProviderIdempotencyKey("refund:one"),
    revolutProviderIdempotencyKey("refund:two")
  )
  const calls: Array<{ url: string; headers: Record<string, string>; body?: string }> = []
  let setupFingerprint = ""
  let lastSavedPaymentInitiator = ""
  const order = {
    id: "order-1",
    token: "order-token-1",
    type: "payment",
    state: "pending",
    amount: 2500,
    currency: "EUR",
    checkout_url: "https://checkout.revolut.com/order-1",
    created_at: "2026-08-04T10:00:00.000Z",
    payments: [],
  }
  const refundOrder = {
    id: "refund-1",
    type: "refund",
    state: "completed",
    amount: 500,
    currency: "EUR",
    related_order_id: "order-1",
    created_at: "2026-08-04T11:00:00.000Z",
    merchant_order_data: { reference: "refund_attempt_1" },
    metadata: {
      refundAttemptId: "refund_attempt_1",
      refundIdempotencyKey: "refund:revolut:1",
    },
  }
  const http: ProviderHttpClient = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body })
    if (url.endsWith("/orders?limit=1")) return response({ orders: [] })
    if (url.includes("/orders?limit=100&merchant_order_data_reference=refund_attempt_1")) {
      return response({ orders: [{ id: "refund-1", type: "refund" }] })
    }
    if (url.includes("/orders?limit=100&from=")) return response({ orders: [] })
    if (url.endsWith("/orders") && init.method === "POST") {
      const body = JSON.parse(init.body || "{}")
      if (body.amount === 0) {
        setupFingerprint = body.merchant_order_data.reference
        return response({
          id: "order-setup", token: "setup-order-token", type: "payment", state: "pending",
          amount: 0, currency: "EUR", customer: { id: "customer-1" },
          merchant_order_data: { reference: setupFingerprint }, metadata: body.metadata, payments: [],
        }, 201)
      }
      return response(order, 201)
    }
    if (url.endsWith("/orders/order-1/payments")) {
      const body = JSON.parse(init.body || "{}")
      lastSavedPaymentInitiator = body.saved_payment_method?.initiator || ""
      return response({ id: "charge-1", order_id: "order-1", state: "completed" })
    }
    if (url.endsWith("/orders/order-1/refund") && init.method === "POST") {
      const body = JSON.parse(init.body || "{}")
      return response({
        ...refundOrder,
        merchant_order_data: body.merchant_order_data,
        metadata: body.metadata,
      }, 201)
    }
    if (url.endsWith("/orders/order-1")) return response({
      ...order,
      state: "completed",
      customer: { id: "customer-1" },
      payments: [{
        id: "charge-1",
        state: "completed",
        payment_method: { id: "method-1", type: "card" },
      }],
    })
    if (url.endsWith("/orders/order-declined")) return response({
      ...order,
      id: "order-declined",
      state: "pending",
      payments: [{
        id: "payment-declined",
        state: "declined",
        decline_reason: "insufficient_funds",
        bank_message: "Insufficient funds",
      }],
    })
    if (url.endsWith("/orders/order-failed")) return response({
      ...order,
      id: "order-failed",
      state: "pending",
      payments: [{
        id: "payment-failed",
        state: "failed",
        decline_reason: "technical_error",
      }],
    })
    if (url.endsWith("/orders/order-challenge")) return response({
      ...order,
      id: "order-challenge",
      state: "processing",
      payments: [{
        id: "payment-challenge",
        state: "authentication_challenge",
        authentication_challenge: {
          type: "three_ds",
          acs_url: "https://bank.test/3ds/challenge-1",
        },
      }],
    })
    if (url.endsWith("/orders/refund-1")) return response(refundOrder)
    if (url.endsWith("/orders/order-setup")) return response({
      id: "order-setup", type: "payment", state: "completed", amount: 0, currency: "EUR",
      customer: { id: "customer-1" }, merchant_order_data: { reference: setupFingerprint },
      metadata: { localClientId: "client-1", usage: "RECURRING", setupFingerprint },
      payments: [{ payment_method: { id: "method-setup", type: "card" } }],
    })
    if (url.endsWith("/customers/customer-1/payment-methods")) return response({ payment_methods: [
      {
        id: "method-setup", type: "card", brand: "visa", last_four: "1111",
        expiry_month: 12, expiry_year: 2030, saved_for: "merchant",
      },
      {
        id: "method-1", type: "card", brand: "mastercard", last_four: "4242",
        expiry_month: 10, expiry_year: 2031, saved_for: "customer",
      },
    ] })
    if (url.endsWith("/customers") && init.method === "POST") return response({
      id: "customer-1", email: "member@test.ie",
    }, 201)
    if (url.includes("/customers/customer-1/payment-methods/method-setup") && init.method === "DELETE") {
      return response(undefined, 204)
    }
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
  await adapter.createCustomer(ctx, {
    localClientId: "client-1",
    idempotencyKey: "customer:revolut:1",
    email: "member@test.ie",
    firstName: "Test",
    lastName: "Member",
    phone: null,
    metadata: { mustNotReachRevolut: "private-local-metadata" },
  })
  const customerCall = calls.find(
    (call) => call.url.endsWith("/customers") && call.body
  )
  assert.equal(JSON.parse(customerCall?.body || "{}").metadata, undefined)
  assert.equal(customerCall?.headers["Revolut-Api-Version"], "2026-04-20")
  const checkout = await adapter.createCheckoutSession(ctx, paymentRequest)
  assert.equal(checkout.presentation.kind, "HOSTED_REDIRECT")
  const embeddedCheckout = await adapter.createCheckoutSession(ctx, {
    ...paymentRequest,
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(embeddedCheckout.presentation.kind, "EMBEDDED_WEB")
  assert.equal(
    embeddedCheckout.presentation.kind === "EMBEDDED_WEB"
      ? embeddedCheckout.presentation.clientSecret
      : null,
    "order-token-1"
  )
  assert.equal(
    embeddedCheckout.presentation.kind === "EMBEDDED_WEB"
      ? embeddedCheckout.presentation.publicKey
      : null,
    "pk_revolut_public"
  )
  const saveForCustomerCheckout = await adapter.createCheckoutSession(ctx, {
    ...paymentRequest,
    customerId: "customer-1",
    savePaymentMethod: true,
    savePaymentMethodFor: "CUSTOMER",
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(saveForCustomerCheckout.presentation.kind, "EMBEDDED_WEB")
  assert.equal(
    saveForCustomerCheckout.presentation.kind === "EMBEDDED_WEB"
      ? saveForCustomerCheckout.presentation.providerConfig?.savePaymentMethodFor
      : null,
    "customer"
  )
  await assert.rejects(
    () => adapter.createCheckoutSession(ctx, { ...paymentRequest, amountMinor: 0 }),
    /positive integer/
  )
  const createCall = calls.find((call) => call.url.endsWith("/orders") && call.body)
  assert.equal(
    createCall?.headers["Idempotency-Key"],
    revolutProviderIdempotencyKey(paymentRequest.idempotencyKey)
  )
  assert.match(createCall?.headers["Idempotency-Key"] || "", /^[0-9a-f-]{36}$/)
  assert.equal(JSON.parse(createCall?.body || "{}").merchant_order_data.reference, "payment_1")
  await assert.rejects(
    () => adapter.createCheckoutSession(ctx, { ...paymentRequest, savePaymentMethod: true }),
    /Checkout Widget consent flow/
  )
  const saved = await adapter.chargeSavedPaymentMethod(ctx, {
    ...paymentRequest,
    customerId: "customer-1",
    paymentMethodId: "customer-1:card:method-1",
    mandateId: "mandate_current_1",
  })
  assert.equal(saved.status, "SUCCEEDED")
  assert.equal(lastSavedPaymentInitiator, "merchant")
  const customerSaved = await adapter.completeCustomerInitiatedSavedPayment(
    ctx,
    "order-1",
    {
      ...paymentRequest,
      customerId: "customer-1",
      paymentMethodId: "customer-1:card:method-1",
    }
  )
  assert.equal(customerSaved.status, "SUCCEEDED")
  assert.equal(
    customerSaved.paymentMethodId,
    "customer-1:card:method-1"
  )
  assert.equal(lastSavedPaymentInitiator, "customer")
  const customerSavedPayCall = [...calls].reverse().find(
    (call) => call.url.endsWith("/orders/order-1/payments")
  )
  const customerSavedPayBody = JSON.parse(customerSavedPayCall?.body || "{}")
  assert.equal(customerSavedPayBody.browser_url, paymentRequest.cancelUrl)
  assert.equal(customerSavedPayBody.challenge_window_width, 640)
  const recoveredDeclineAdapter = new RevolutPaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/orders") && init.method === "POST") {
      return response({ ...order, id: "order-recovered-decline" }, 201)
    }
    if (url.endsWith("/orders/order-recovered-decline/payments")) {
      return response({ code: "card_declined" }, 402)
    }
    if (url.endsWith("/orders/order-recovered-decline")) {
      return response({
        ...order,
        id: "order-recovered-decline",
        state: "pending",
        payments: [{
          id: "payment-recovered-decline",
          state: "declined",
          decline_reason: "insufficient_funds",
        }],
      })
    }
    throw new Error(`Unexpected recovery request ${init.method} ${url}`)
  })
  const recoveredDecline = await recoveredDeclineAdapter.chargeSavedPaymentMethod(ctx, {
    ...paymentRequest,
    customerId: "customer-1",
    paymentMethodId: "customer-1:card:method-1",
    mandateId: "mandate_current_1",
  })
  assert.equal(recoveredDecline.status, "FAILED")
  assert.equal(recoveredDecline.providerPaymentId, "order-recovered-decline")
  assert.equal(recoveredDecline.failureCode, "insufficient_funds")
  const rejectedBeforeOrderAdapter = new RevolutPaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/orders") && init.method === "POST") {
      return response({ code: "invalid_card", message: "The saved card is invalid." }, 422)
    }
    throw new Error(`Unexpected rejected request ${init.method} ${url}`)
  })
  await assert.rejects(
    () => rejectedBeforeOrderAdapter.chargeSavedPaymentMethod(ctx, {
      ...paymentRequest,
      customerId: "customer-1",
      paymentMethodId: "customer-1:card:method-1",
      mandateId: "mandate_current_1",
    }),
    (error: unknown) => {
      assert.ok(error instanceof DefinitiveProviderPaymentFailure)
      assert.equal(error.failureCode, "invalid_card")
      return true
    }
  )
  const declined = await adapter.retrievePayment(ctx, "order-declined")
  assert.equal(declined.status, "FAILED")
  assert.equal(declined.failureCode, "insufficient_funds")
  assert.equal(declined.failureMessage, "Insufficient funds")
  assert.equal(declined.rawReference?.paymentState, "declined")
  const failed = await adapter.retrievePayment(ctx, "order-failed")
  assert.equal(failed.status, "FAILED")
  assert.equal(failed.failureCode, "technical_error")
  const challenge = await adapter.retrievePayment(ctx, "order-challenge")
  assert.equal(challenge.status, "REQUIRES_ACTION")
  assert.equal(challenge.requiresActionUrl, "https://bank.test/3ds/challenge-1")
  await assert.rejects(() => adapter.retrievePayment(ctx, "order-missing-amount"), /missing amount/)
  const payCall = calls.find((call) => call.url.endsWith("/orders/order-1/payments"))
  assert.equal(JSON.parse(payCall?.body || "{}").saved_payment_method.initiator, "merchant")

  const refund = await adapter.createRefund(ctx, {
    localPaymentId: "payment_1",
    providerPaymentId: "order-1",
    amountMinor: 500,
    currency: "EUR",
    idempotencyKey: "refund:revolut:1",
    reason: "Customer request",
    metadata: {
      refundAttemptId: "refund_attempt_1",
      refundIdempotencyKey: "refund:revolut:1",
    },
  })
  assert.equal(refund.status, "SUCCEEDED")
  assert.equal(refund.rawReference?.refundAttemptId, "refund_attempt_1")
  const refundCall = calls.find((call) => call.url.endsWith("/orders/order-1/refund"))
  assert.equal(
    refundCall?.headers["Idempotency-Key"],
    revolutProviderIdempotencyKey("refund:revolut:1")
  )
  assert.equal(
    JSON.parse(refundCall?.body || "{}").merchant_order_data.reference,
    "refund_attempt_1"
  )
  const retrievedRefund = await adapter.retrieveRefund(ctx, {
    providerPaymentId: "order-1",
    providerRefundId: "refund-1",
  })
  assert.equal(retrievedRefund.providerPaymentId, "order-1")
  const paymentRefunds = await adapter.listPaymentRefunds(ctx, "order-1", {
    refundAttemptId: "refund_attempt_1",
    idempotencyKey: "refund:revolut:1",
  })
  assert.equal(paymentRefunds.length, 1)
  assert.equal(paymentRefunds[0]?.providerRefundId, "refund-1")
  await adapter.reconcile(ctx, {
    from: new Date("2026-08-04T00:00:00.000Z"),
    to: new Date("2026-08-05T00:00:00.000Z"),
    limit: 100,
  })
  const reconciliationCall = calls.find((call) => call.url.includes("/orders?limit=100&from="))
  assert.ok(reconciliationCall?.url.includes("&to="))
  assert.equal(reconciliationCall?.url.includes("from_created_date"), false)

  const setupRequest = {
    localClientId: "client-1",
    providerCustomerId: "customer-1",
    customerName: "Test Member",
    customerEmail: "member@test.ie",
    currency: "EUR",
    usage: "RECURRING" as const,
    returnUrl: "https://current.test/account",
    idempotencyKey: "setup:revolut:1",
    consentVersion: 1,
    consentTextHash: "a".repeat(64),
    metadata: { localClientId: "client-1" },
  }
  const setup = await adapter.createPaymentMethodSetup(ctx, setupRequest)
  assert.equal(setup.providerSetupId, "order-setup")
  assert.equal(setup.presentation?.clientSecret, "setup-order-token")
  assert.deepEqual(setup.presentation?.providerConfig, {
    environment: "SANDBOX",
    setupFingerprint,
    customerName: "Test Member",
    customerEmail: "member@test.ie",
  })
  const verifiedSetup = await adapter.retrievePaymentMethodSetup(ctx, setup.providerSetupId)
  assert.equal(verifiedSetup.status, "SUCCEEDED")
  assert.equal(verifiedSetup.providerMandateId, "order-setup")
  assert.equal(verifiedSetup.paymentMethod?.providerPaymentMethodId, "customer-1:card:method-setup")
  await adapter.deletePaymentMethod(ctx, verifiedSetup.paymentMethod!.providerPaymentMethodId)

  const timestamp = String(now)
  const rawBody = JSON.stringify({ event: "ORDER_COMPLETED", order_id: "order-1", merchant_order_ext_ref: "payment_1" })
  const signature = `v1=${createHmac("sha256", "revolut_webhook").update(`v1.${timestamp}.${rawBody}`).digest("hex")}`
  const events = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody,
    headers: { "Revolut-Request-Timestamp": timestamp, "Revolut-Signature": signature },
  })
  assert.equal(events[0].providerEventId, "ORDER_COMPLETED:order-1")
  assert.equal(events[0].resourceType, "PAYMENT")

  const refundBody = JSON.stringify({
    event: "ORDER_COMPLETED",
    order_id: "refund-1",
    merchant_order_ext_ref: "refund_attempt_1",
  })
  const refundSignature = `v1=${createHmac("sha256", "revolut_webhook").update(`v1.${timestamp}.${refundBody}`).digest("hex")}`
  const refundEvents = await adapter.verifyAndNormalizeWebhook(ctx, {
    rawBody: refundBody,
    headers: {
      "Revolut-Request-Timestamp": timestamp,
      "Revolut-Signature": refundSignature,
    },
  })
  assert.equal(refundEvents[0].resourceType, "REFUND")
  assert.equal(refundEvents[0].resourceId, "refund-1")
  assert.equal(refundEvents[0].payload.refundAttemptId, "refund_attempt_1")
  assert.equal(refundEvents[0].payload.providerPaymentId, "order-1")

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

async function main() {
  await testMollie()
  await testRevolut()
  console.log("Mollie and Revolut payment provider adapter logic passed")
}

void main()
