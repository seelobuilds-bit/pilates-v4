import assert from "node:assert/strict"
import { PayPalPaymentProviderAdapter } from "../../src/lib/payments/adapters/paypal"
import type { ProviderHttpClient } from "../../src/lib/payments/adapters/http"
import { DefinitiveProviderPaymentFailure } from "../../src/lib/payments/provider-errors"
import type { ProviderExecutionContext, ProviderPaymentRequest } from "../../src/lib/payments/provider-types"

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => body === undefined ? "" : JSON.stringify(body),
  }
}

const context: ProviderExecutionContext = {
  account: {
    providerAccountId: "paypal_account_1",
    provider: "PAYPAL",
    accountScopeId: "paypal_client_id",
    externalMerchantAccountId: "paypal_client_id",
    ownership: "STUDIO_OWNED",
    connectionType: "API_CREDENTIALS",
    credentialRef: "pcv1:memory:00000000-0000-4000-8000-000000000001",
    credentialVersion: 1,
    environment: "SANDBOX",
    studioId: "studio_1",
    locationId: "location_1",
  },
  credentials: {
    clientId: "paypal_client_id",
    clientSecret: "paypal_client_secret",
    webhookId: "paypal_webhook_id",
  },
}

const request: ProviderPaymentRequest = {
  localPaymentId: "payment_local_1",
  amountMinor: 2599,
  currency: "EUR",
  idempotencyKey: "payment:paypal:1",
  description: "Studio membership",
  returnUrl: "https://current.test/payments/return",
  cancelUrl: "https://current.test/payments/cancel",
  metadata: { localPaymentId: "payment_local_1" },
}

function order(input: {
  id: string
  status: string
  capture?: boolean
  captureStatus?: string
  vaultedCardId?: string
  vaultedCustomerId?: string
  approval?: boolean
}) {
  return {
    id: input.id,
    status: input.status,
    create_time: "2026-08-05T10:00:00Z",
    purchase_units: [{
      custom_id: "payment_local_1",
      invoice_id: "payment_local_1",
      amount: { currency_code: "EUR", value: "25.99" },
      payments: input.capture ? { captures: [{
        id: "capture_1",
        status: input.captureStatus || "COMPLETED",
        amount: { currency_code: "EUR", value: "25.99" },
        processor_response: input.captureStatus === "DECLINED"
          ? { response_code: "PAYMENT_DENIED" }
          : undefined,
        status_details: input.captureStatus === "DECLINED"
          ? { reason: "OTHER" }
          : undefined,
        links: [{ rel: "self", href: "https://api-m.sandbox.paypal.com/v2/payments/captures/capture_1" }],
      }] } : undefined,
    }],
    payment_source: input.vaultedCardId
      ? { card: { attributes: { vault: {
          id: input.vaultedCardId,
          customer: input.vaultedCustomerId
            ? { id: input.vaultedCustomerId }
            : undefined,
        } } } }
      : undefined,
    links: input.approval
      ? [{ rel: "payer-action", href: `https://www.sandbox.paypal.com/checkoutnow?token=${input.id}` }]
      : [],
  }
}

async function run() {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = []
  let hostedApproved = false
  let hostedCaptured = false
  let savedCaptured = false
  let customerSaveCaptured = false
  let customerReuseCaptured = false
  let canonicalSetupVerified = true
  let canonicalSetupStatus = "APPROVED"
  let refundReportCaptureId = "capture_1"
  let refundReportInvoiceId = "refund:paypal:1"
  const pendingCustomerId = "current_1234567890abcd"
  const customerId = "100161227"
  const http: ProviderHttpClient = async (url, init) => {
    let body: unknown = init.body
    if (typeof init.body === "string" && init.headers["Content-Type"] === "application/json") {
      body = JSON.parse(init.body)
    }
    calls.push({ url, method: init.method, headers: init.headers, body })
    if (url.endsWith("/v1/oauth2/token")) {
      assert.equal(init.headers.Authorization, `Basic ${Buffer.from("paypal_client_id:paypal_client_secret").toString("base64")}`)
      if (String(init.body).includes("response_type=id_token")) {
        assert.match(String(init.body), /target_customer_id=/)
        return response({ id_token: "paypal_user_id_token" })
      }
      assert.equal(init.body, "grant_type=client_credentials")
      return response({ access_token: "paypal_access_token" })
    }
    assert.equal(init.headers.Authorization, "Bearer paypal_access_token")
    if (url.endsWith("/v1/identity/generate-token") && init.method === "POST") {
      return response({ client_token: "paypal_browser_client_token" })
    }
    if (url.includes("/v1/reporting/transactions?") && init.method === "GET") {
      if (url.includes("transaction_type=T1107")) {
        return response({
          transaction_details: [{
            transaction_info: {
              transaction_id: "refund_1",
              paypal_reference_id: refundReportCaptureId,
              paypal_reference_id_type: "TXN",
              transaction_event_code: "T1107",
              transaction_status: "S",
              invoice_id: refundReportInvoiceId,
              custom_field: "refund_attempt_1",
              transaction_initiation_date: "2026-08-05T11:00:00Z",
              transaction_amount: { currency_code: "EUR", value: "-5.00" },
            },
          }],
          total_pages: 1,
        })
      }
      return response({
        transaction_details: [{
          transaction_info: {
            transaction_id: "capture_1",
            paypal_reference_id: "order_hosted",
            paypal_reference_id_type: "ODR",
            transaction_event_code: "T0006",
            transaction_status: "S",
            invoice_id: "payment_local_1",
            transaction_initiation_date: "2026-08-05T10:00:00Z",
            transaction_amount: { currency_code: "EUR", value: "25.99" },
          },
        }],
        total_pages: 1,
      })
    }
    if (url.endsWith("/v2/checkout/orders") && init.method === "POST") {
      const parsed = body as Record<string, unknown>
      const source = parsed.payment_source as Record<string, unknown> | undefined
      const card = source?.card as Record<string, unknown> | undefined
      if (card?.attributes) {
        return response(order({ id: "order_customer_save", status: "CREATED" }), 201)
      }
      if (card?.vault_id) return response(order({ id: "order_saved", status: "APPROVED" }), 201)
      return response(order({ id: "order_hosted", status: "CREATED", approval: true }), 201)
    }
    if (url.endsWith("/v2/checkout/orders/order_customer_save") && init.method === "GET") {
      return response(customerSaveCaptured
        ? order({
            id: "order_customer_save",
            status: "COMPLETED",
            capture: true,
            vaultedCardId: "vault_card_1",
            vaultedCustomerId: customerId,
          })
        : order({ id: "order_customer_save", status: "APPROVED" }))
    }
    if (url.endsWith("/v2/checkout/orders/order_customer_save/capture") && init.method === "POST") {
      customerSaveCaptured = true
      return response(order({
        id: "order_customer_save",
        status: "COMPLETED",
        capture: true,
        vaultedCardId: "vault_card_1",
        vaultedCustomerId: customerId,
      }))
    }
    if (url.endsWith("/v2/checkout/orders/order_customer_reuse/confirm-payment-source") && init.method === "POST") {
      return response(order({ id: "order_customer_reuse", status: "APPROVED" }))
    }
    if (url.endsWith("/v2/checkout/orders/order_customer_reuse") && init.method === "GET") {
      return response(customerReuseCaptured
        ? order({ id: "order_customer_reuse", status: "COMPLETED", capture: true })
        : order({ id: "order_customer_reuse", status: "APPROVED" }))
    }
    if (url.endsWith("/v2/checkout/orders/order_customer_reuse/capture") && init.method === "POST") {
      customerReuseCaptured = true
      return response(order({ id: "order_customer_reuse", status: "COMPLETED", capture: true }))
    }
    if (url.endsWith("/v2/checkout/orders/order_hosted") && init.method === "GET") {
      return response(hostedCaptured
        ? order({ id: "order_hosted", status: "COMPLETED", capture: true })
        : order({ id: "order_hosted", status: hostedApproved ? "APPROVED" : "CREATED", approval: !hostedApproved }))
    }
    if (url.endsWith("/v2/checkout/orders/order_hosted/capture") && init.method === "POST") {
      hostedCaptured = true
      return response(order({ id: "order_hosted", status: "COMPLETED", capture: true }))
    }
    if (url.endsWith("/v2/checkout/orders/order_saved") && init.method === "GET") {
      return response(savedCaptured
        ? order({ id: "order_saved", status: "COMPLETED", capture: true, vaultedCardId: "vault_card_1" })
        : order({ id: "order_saved", status: "APPROVED" }))
    }
    if (url.endsWith("/v2/checkout/orders/order_saved/capture") && init.method === "POST") {
      savedCaptured = true
      return response(order({ id: "order_saved", status: "COMPLETED", capture: true, vaultedCardId: "vault_card_1" }))
    }
    if (url.endsWith("/v2/payments/captures/capture_1/refund") && init.method === "POST") {
      const refundBody = body as Record<string, unknown>
      return response({
        id: "refund_1", status: "PENDING", amount: { currency_code: "EUR", value: "5.00" },
        custom_id: refundBody.custom_id,
        invoice_id: refundBody.invoice_id,
        create_time: "2026-08-05T11:00:00Z",
      }, 201)
    }
    if (url.endsWith("/v2/payments/refunds/refund_1") && init.method === "GET") {
      return response({
        id: "refund_1", status: "COMPLETED", amount: { currency_code: "EUR", value: "5.00" },
        create_time: "2026-08-05T11:00:00Z",
      })
    }
    if (url.endsWith("/v3/vault/setup-tokens") && init.method === "POST") {
      return response({ id: "setup_token_1", status: "CREATED", customer: { id: customerId } }, 201)
    }
    if (url.endsWith("/v3/vault/setup-tokens/setup_token_1") && init.method === "GET") {
      return response({
        id: "setup_token_1",
        status: canonicalSetupStatus,
        customer: { id: customerId },
        payment_source: {
          card: {
            verification_status: canonicalSetupVerified ? "VERIFIED" : "FAILED",
          },
        },
      })
    }
    if (url.endsWith("/v3/vault/payment-tokens") && init.method === "POST") {
      return response({
        id: "vault_card_1", customer: { id: customerId },
        payment_source: { card: { brand: "VISA", last_digits: "1111", expiry: "2030-12" } },
      }, 201)
    }
    if (url.includes("/v3/vault/payment-tokens?") && init.method === "GET") {
      return response({ payment_tokens: [{
        id: "vault_card_1", customer: { id: customerId },
        payment_source: { card: { brand: "VISA", last_digits: "1111", expiry: "2030-12" } },
      }], total_pages: 1 })
    }
    if (url.endsWith("/v3/vault/payment-tokens/vault_card_1") && init.method === "GET") {
      return response({
        id: "vault_card_1",
        customer: {
          id: customerId,
          merchant_customer_id: pendingCustomerId,
        },
        payment_source: {
          card: { brand: "VISA", last_digits: "1111", expiry: "2030-12" },
        },
      })
    }
    if (url.endsWith("/v3/vault/payment-tokens/vault_card_1") && init.method === "DELETE") {
      return response(undefined, 204)
    }
    if (url.endsWith("/v1/notifications/verify-webhook-signature") && init.method === "POST") {
      return response({ verification_status: "SUCCESS" })
    }
    throw new Error(`Unexpected PayPal request: ${init.method} ${url}`)
  }

  const adapter = new PayPalPaymentProviderAdapter(http)
  assert.equal(adapter.paymentMethodSetupRecoveryToken, "PROVIDER_SETUP_ID")
  assert.equal(adapter.approvedCheckoutRecovery, "IDEMPOTENT_COMPLETION")
  const accountHealth = await adapter.inspectAccount(context)
  assert.equal(accountHealth.merchantId, "paypal_client_id")
  assert.equal(accountHealth.capabilities.includes("PAYMENT_RECONCILIATION"), true)
  const healthReportingCall = calls.find((call) =>
    call.url.includes("/v1/reporting/transactions?")
  )
  assert.ok(healthReportingCall)
  assert.equal(
    healthReportingCall.headers["PayPal-Enforce-ISO8601-Format"],
    "true"
  )
  const healthQuery = new URL(healthReportingCall.url).searchParams
  const healthStart = new Date(String(healthQuery.get("start_date")))
  const healthEnd = new Date(String(healthQuery.get("end_date")))
  assert.equal(
    healthEnd.getTime() - healthStart.getTime(),
    24 * 60 * 60 * 1000
  )
  assert.ok(healthEnd.getTime() <= Date.now() - 3 * 60 * 60 * 1000 + 1_000)
  const hosted = await adapter.createCheckoutSession(context, request)
  assert.equal(hosted.presentation.kind, "HOSTED_REDIRECT")
  assert.equal(hosted.providerPaymentId, "order_hosted")
  assert.match(hosted.presentation.kind === "HOSTED_REDIRECT" ? hosted.presentation.url : "", /sandbox\.paypal\.com/)
  const embedded = await adapter.createCheckoutSession(context, {
    ...request,
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(embedded.presentation.kind, "EMBEDDED_WEB")
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB" ? embedded.presentation.sdk : null,
    "PAYPAL"
  )
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB" ? embedded.presentation.clientSecret : null,
    "paypal_browser_client_token"
  )
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB" ? embedded.presentation.publicKey : null,
    "paypal_client_id"
  )
  assert.equal(
    embedded.presentation.kind === "EMBEDDED_WEB"
      ? embedded.presentation.providerConfig?.amountMinor
      : null,
    2599,
    "PayPal wallet and card clients must receive the server-locked minor amount"
  )
  const embeddedOrderCreates = calls.filter((call) =>
    call.url.endsWith("/v2/checkout/orders") && call.method === "POST"
  )
  assert.equal(
    "payment_source" in (embeddedOrderCreates.at(-1)?.body as Record<string, unknown>),
    false,
    "PayPal Card Fields must approve the order in-browser rather than preselecting PayPal Wallet"
  )
  await assert.rejects(
    () => adapter.createCheckoutSession(context, { ...request, savePaymentMethod: true }),
    /dedicated payment-method setup flow/
  )
  const customerSaveCheckout = await adapter.createCheckoutSession(context, {
    ...request,
    customerId: pendingCustomerId,
    savePaymentMethod: true,
    savePaymentMethodFor: "CUSTOMER",
    storedCredentialUsage: null,
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(customerSaveCheckout.providerPaymentId, "order_customer_save")
  assert.equal(
    customerSaveCheckout.presentation.kind === "EMBEDDED_WEB"
      ? customerSaveCheckout.presentation.providerConfig?.userIdToken
      : null,
    "paypal_user_id_token"
  )
  const customerSaveCreate = calls.find((call) =>
    call.url.endsWith("/v2/checkout/orders") &&
    call.method === "POST" &&
    ((call.body as { payment_source?: { card?: { attributes?: unknown } } })
      .payment_source?.card?.attributes)
  )
  assert.equal(
    (customerSaveCreate?.body as {
      payment_source: {
        card: {
          attributes: { customer: { merchant_customer_id: string } }
        }
      }
    }).payment_source.card.attributes.customer.merchant_customer_id,
    pendingCustomerId
  )
  const customerSaveCompleted = await adapter.completeCheckoutPayment(
    context,
    customerSaveCheckout.providerPaymentId,
    "payment:paypal:customer-save"
  )
  assert.equal(customerSaveCompleted.customerId, customerId)
  assert.equal(customerSaveCompleted.paymentMethodId, "card:vault_card_1")
  hostedApproved = true
  const completed = await adapter.completeCheckoutPayment(context, "order_hosted", "payment:paypal:1")
  assert.equal(completed.status, "SUCCEEDED")
  assert.equal(completed.providerChargeId, "capture_1")
  assert.equal(completed.receiptUrl, "https://api-m.sandbox.paypal.com/v2/payments/captures/capture_1")

  const customer = await adapter.createCustomer(context, {
    localClientId: "client_1", idempotencyKey: "customer:paypal:1", email: "member@test.ie", metadata: {},
  })
  assert.match(customer.providerCustomerId, /^current_[a-f0-9]{14}$/)
  const setupRequest = {
    localClientId: "client_1",
    providerCustomerId: customerId,
    currency: "EUR",
    usage: "RECURRING" as const,
    returnUrl: "https://current.test/account",
    idempotencyKey: "setup:paypal:1",
    consentVersion: 1,
    consentTextHash: "a".repeat(64),
    metadata: { localClientId: "client_1" },
  }
  const setup = await adapter.createPaymentMethodSetup(context, setupRequest)
  assert.equal(setup.providerSetupId, "setup_token_1")
  assert.equal(setup.presentation?.kind, "EMBEDDED_WEB")
  const verified = await adapter.completePaymentMethodSetup(context, "setup_token_1", "setup_token_1", setupRequest)
  assert.equal(verified.status, "SUCCEEDED")
  assert.equal(verified.providerMandateId, "vault_card_1")
  assert.equal(verified.paymentMethod?.last4, "1111")
  const setupCreate = calls.find((call) => call.url.endsWith("/v3/vault/setup-tokens") && call.method === "POST")
  assert.equal(
    (setupCreate?.body as { payment_source: { card: { verification_method: string } } })
      .payment_source.card.verification_method,
    "SCA_WHEN_REQUIRED"
  )
  canonicalSetupStatus = "CREATED"
  const pendingSetup = await adapter.completePaymentMethodSetup(
    context,
    "setup_token_1",
    "setup_token_1",
    setupRequest
  )
  assert.equal(pendingSetup.status, "REQUIRES_ACTION")
  assert.equal(pendingSetup.paymentMethod, null)
  canonicalSetupStatus = "APPROVED"
  canonicalSetupVerified = false
  const unverifiedSetup = await adapter.completePaymentMethodSetup(
    context,
    "setup_token_1",
    "setup_token_1",
    setupRequest
  )
  assert.equal(unverifiedSetup.status, "REQUIRES_ACTION")
  assert.equal(unverifiedSetup.providerMandateId, null)
  canonicalSetupVerified = true
  await assert.rejects(
    () => adapter.completePaymentMethodSetup(context, "setup_token_1", "other_setup", setupRequest),
    /different setup token/
  )
  const methods = await adapter.listPaymentMethods(context, customerId)
  assert.equal(methods[0].providerPaymentMethodId, "card:vault_card_1")
  assert.equal(methods[0].customerInitiatedReusable, true)
  const customerReuse = await adapter.completeCustomerInitiatedSavedPayment(
    context,
    "order_customer_reuse",
    {
      ...request,
      customerId,
      paymentMethodId: "card:vault_card_1",
      mandateId: null,
      storedCredentialUsage: null,
    }
  )
  assert.equal(customerReuse.status, "SUCCEEDED")
  assert.equal(customerReuse.paymentMethodId, "card:vault_card_1")
  await adapter.deletePaymentMethod(context, methods[0].providerPaymentMethodId)

  const saved = await adapter.chargeSavedPaymentMethod(context, {
    ...request,
    idempotencyKey: "payment:paypal:saved:1",
    paymentMethodId: "card:vault_card_1",
    mandateId: "vault_card_1",
    customerId,
    storedCredentialUsage: "RECURRING",
  })
  assert.equal(saved.status, "SUCCEEDED")
  assert.equal(saved.paymentMethodId, "card:vault_card_1")
  const recoveredDeclineAdapter = new PayPalPaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/v1/oauth2/token")) {
      return response({ access_token: "paypal_access_token" })
    }
    if (url.endsWith("/v2/checkout/orders") && init.method === "POST") {
      return response(order({ id: "order_saved_declined", status: "APPROVED" }), 201)
    }
    if (url.endsWith("/v2/checkout/orders/order_saved_declined") && init.method === "GET") {
      return response(order({
        id: "order_saved_declined",
        status: "APPROVED",
        capture: true,
        captureStatus: "DECLINED",
      }))
    }
    if (url.endsWith("/v2/checkout/orders/order_saved_declined/capture") && init.method === "POST") {
      return response({
        name: "UNPROCESSABLE_ENTITY",
        details: [{ issue: "PAYMENT_DENIED", description: "The payment was denied." }],
      }, 422)
    }
    throw new Error(`Unexpected PayPal recovery request: ${init.method} ${url}`)
  })
  const recoveredDecline = await recoveredDeclineAdapter.chargeSavedPaymentMethod(context, {
    ...request,
    idempotencyKey: "payment:paypal:saved:declined",
    paymentMethodId: "card:vault_card_1",
    mandateId: "vault_card_1",
    customerId,
    storedCredentialUsage: "RECURRING",
  })
  assert.equal(recoveredDecline.status, "FAILED")
  assert.equal(recoveredDecline.providerPaymentId, "order_saved_declined")
  assert.equal(recoveredDecline.failureCode, "PAYMENT_DENIED")
  const rejectedBeforeOrderAdapter = new PayPalPaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/v1/oauth2/token")) {
      return response({ access_token: "paypal_access_token" })
    }
    if (url.endsWith("/v2/checkout/orders") && init.method === "POST") {
      return response({
        name: "UNPROCESSABLE_ENTITY",
        message: "The requested action could not be performed.",
        details: [{ issue: "CARD_EXPIRED", description: "The card has expired." }],
      }, 422)
    }
    throw new Error(`Unexpected PayPal rejected request: ${init.method} ${url}`)
  })
  await assert.rejects(
    () => rejectedBeforeOrderAdapter.chargeSavedPaymentMethod(context, {
      ...request,
      idempotencyKey: "payment:paypal:saved:expired",
      paymentMethodId: "card:vault_card_1",
      mandateId: "vault_card_1",
      customerId,
      storedCredentialUsage: "RECURRING",
    }),
    (error: unknown) => {
      assert.ok(error instanceof DefinitiveProviderPaymentFailure)
      assert.equal(error.failureCode, "CARD_EXPIRED")
      return true
    }
  )

  const refund = await adapter.createRefund(context, {
    localPaymentId: "payment_local_1", providerPaymentId: "order_hosted", amountMinor: 500,
    currency: "EUR", idempotencyKey: "refund:paypal:1",
    metadata: { refundAttemptId: "refund_attempt_1" },
  })
  assert.equal(refund.status, "PROCESSING")
  assert.equal(refund.rawReference?.refundAttemptId, "refund_attempt_1")
  const refundCreate = calls.find((call) =>
    call.url.endsWith("/v2/payments/captures/capture_1/refund") &&
    call.method === "POST"
  )
  assert.equal((refundCreate?.body as Record<string, unknown>).custom_id, "refund_attempt_1")
  assert.equal((refundCreate?.body as Record<string, unknown>).invoice_id, "refund:paypal:1")
  assert.equal((await adapter.retrieveRefund(context, {
    providerRefundId: "refund_1", providerPaymentId: "order_hosted",
  })).status, "SUCCEEDED")
  const recoveredRefunds = await adapter.listPaymentRefunds(
    context,
    "order_hosted",
    {
      refundAttemptId: "refund_attempt_1",
      idempotencyKey: "refund:paypal:1",
    }
  )
  assert.equal(recoveredRefunds.length, 1)
  assert.equal(recoveredRefunds[0]?.providerRefundId, "refund_1")
  assert.equal(recoveredRefunds[0]?.providerPaymentId, "order_hosted")
  assert.equal(recoveredRefunds[0]?.amountMinor, 500)
  assert.equal(
    recoveredRefunds[0]?.rawReference?.refundAttemptId,
    "refund_attempt_1"
  )
  refundReportCaptureId = "capture_other"
  await assert.rejects(
    () => adapter.listPaymentRefunds(context, "order_hosted", {
      refundAttemptId: "refund_attempt_1",
      idempotencyKey: "refund:paypal:1",
    }),
    /different capture/
  )
  refundReportCaptureId = "capture_1"
  refundReportInvoiceId = "different_refund_key"
  await assert.rejects(
    () => adapter.listPaymentRefunds(context, "order_hosted", {
      refundAttemptId: "refund_attempt_1",
      idempotencyKey: "refund:paypal:1",
    }),
    /identity is inconsistent/
  )
  refundReportInvoiceId = "refund:paypal:1"
  const reconciliation = await adapter.reconcile(context, {
    from: new Date("2026-08-05T00:00:00Z"),
    to: new Date("2026-08-06T00:00:00Z"),
    limit: 100,
  })
  assert.equal(reconciliation.payments.length, 1)
  assert.equal(reconciliation.payments[0].providerPaymentId, "order_hosted")
  assert.equal(reconciliation.payments[0].providerChargeId, "capture_1")
  assert.equal(reconciliation.payments[0].rawReference?.localPaymentId, "payment_local_1")
  assert.equal(reconciliation.nextCursor, null)
  await assert.rejects(
    () => adapter.reconcile(context, {
      from: new Date("2026-01-01T00:00:00Z"),
      to: new Date("2026-03-01T00:00:00Z"),
    }),
    /at most 31 days/
  )

  const webhookBody = JSON.stringify({
    id: "WH-1", event_type: "PAYMENT.CAPTURE.REFUNDED", create_time: "2026-08-05T11:01:00Z",
    resource: {
      id: "refund_1",
      status: "COMPLETED",
      custom_id: "refund_attempt_1",
      invoice_id: "refund:paypal:1",
      amount: { currency_code: "EUR", value: "5.00" },
    },
  })
  const webhook = await adapter.verifyAndNormalizeWebhook(context, {
    rawBody: webhookBody,
    headers: {
      "paypal-auth-algo": "SHA256withRSA",
      "paypal-cert-url": "https://api.paypal.com/cert.pem",
      "paypal-transmission-id": "transmission_1",
      "paypal-transmission-sig": "signature_1",
      "paypal-transmission-time": "2026-08-05T11:01:00Z",
    },
  })
  assert.equal(webhook[0].resourceType, "REFUND")
  assert.equal(webhook[0].resourceId, "refund_1")
  assert.equal(
    (webhook[0].payload as Record<string, unknown>).refundAttemptId,
    "refund_attempt_1"
  )
  assert.equal((webhook[0].payload as Record<string, unknown>).amountMinor, 500)

  const failedRefundWebhook = await adapter.verifyAndNormalizeWebhook(
    context,
    {
      rawBody: JSON.stringify({
        id: "WH-2",
        event_type: "PAYMENT.REFUND.FAILED",
        create_time: "2026-08-05T11:02:00Z",
        resource: {
          id: "refund_1",
          status: "FAILED",
          custom_id: "refund_attempt_1",
          invoice_id: "refund:paypal:1",
          amount: { currency_code: "EUR", value: "5.00" },
        },
      }),
      headers: {
        "paypal-auth-algo": "SHA256withRSA",
        "paypal-cert-url": "https://api.paypal.com/cert.pem",
        "paypal-transmission-id": "transmission_2",
        "paypal-transmission-sig": "signature_2",
        "paypal-transmission-time": "2026-08-05T11:02:00Z",
      },
    }
  )
  assert.equal(failedRefundWebhook[0].resourceType, "REFUND")
  assert.equal(failedRefundWebhook[0].normalizedStatus, "FAILED")

  const vaultCreatedWebhook = await adapter.verifyAndNormalizeWebhook(
    context,
    {
      rawBody: JSON.stringify({
        id: "WH-3",
        event_type: "VAULT.PAYMENT-TOKEN.CREATED",
        create_time: "2026-08-05T11:03:00Z",
        resource: {
          id: "vault_card_1",
          customer: { id: customerId },
          payment_source: {
            card: { brand: "VISA", last_digits: "1111", expiry: "2030-12" },
          },
        },
      }),
      headers: {
        "paypal-auth-algo": "SHA256withRSA",
        "paypal-cert-url": "https://api.paypal.com/cert.pem",
        "paypal-transmission-id": "transmission_3",
        "paypal-transmission-sig": "signature_3",
        "paypal-transmission-time": "2026-08-05T11:03:00Z",
      },
    }
  )
  assert.equal(vaultCreatedWebhook[0].resourceType, "PAYMENT_METHOD")
  assert.equal(vaultCreatedWebhook[0].resourceId, "card:vault_card_1")
  assert.equal(vaultCreatedWebhook[0].normalizedStatus, "ACTIVE")
  assert.deepEqual(
    (vaultCreatedWebhook[0].payload as Record<string, unknown>)
      .paypalVaultCreated,
    {
      providerCustomerId: customerId,
      merchantCustomerId: pendingCustomerId,
      providerPaymentMethodId: "card:vault_card_1",
      type: "CARD",
      brand: "VISA",
      last4: "1111",
      expiryMonth: 12,
      expiryYear: 2030,
    }
  )

  const orderCreates = calls.filter((call) => call.url.endsWith("/v2/checkout/orders") && call.method === "POST")
  assert.equal(orderCreates[0].headers["PayPal-Request-Id"], "payment:paypal:1")
  assert.equal((orderCreates[0].body as { purchase_units: Array<{ amount: { value: string } }> }).purchase_units[0].amount.value, "25.99")
  const savedOrderSource = (orderCreates.at(-1)?.body as {
    payment_source: { card: { vault_id: string; stored_credential: Record<string, string> } }
  }).payment_source.card
  assert.equal(savedOrderSource.vault_id, "vault_card_1")
  assert.deepEqual(savedOrderSource.stored_credential, {
    payment_initiator: "MERCHANT",
    payment_type: "RECURRING",
    usage: "SUBSEQUENT",
  })

  await assert.rejects(
    () => adapter.inspectAccount({
      ...context,
      account: { ...context.account, externalMerchantAccountId: "different_client_id" },
    }),
    /does not match/
  )
  const reportingPendingAdapter = new PayPalPaymentProviderAdapter(async (url, init) => {
    if (url.endsWith("/v1/oauth2/token")) return response({ access_token: "paypal_access_token" })
    if (url.includes("/v1/reporting/transactions?")) return response({ name: "RESOURCE_NOT_FOUND" }, 404)
    throw new Error(`Unexpected PayPal request: ${init.method} ${url}`)
  })
  const reportingPendingHealth = await reportingPendingAdapter.inspectAccount(context)
  assert.equal(reportingPendingHealth.valid, true)
  assert.equal(reportingPendingHealth.capabilities.includes("PAYMENT_RECONCILIATION"), false)
  assert.equal(reportingPendingHealth.problems.some((problem) => problem.includes("Transaction Search")), true)
  await assert.rejects(
    () => adapter.verifyAndNormalizeWebhook(context, { rawBody: webhookBody, headers: {} }),
    /headers are missing/
  )
}

void run().then(() => console.log("PayPal payment provider adapter logic passed"))
