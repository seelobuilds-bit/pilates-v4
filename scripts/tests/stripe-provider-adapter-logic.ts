import assert from "node:assert/strict"
import type Stripe from "stripe"
import { StripePaymentProviderAdapter } from "../../src/lib/payments/adapters/stripe"
import type { ProviderExecutionContext, ProviderPaymentRequest } from "../../src/lib/payments/provider-types"

const context: ProviderExecutionContext = {
  account: {
    providerAccountId: "provider_account_1",
    provider: "STRIPE",
    accountScopeId: "acct_studio",
    externalMerchantAccountId: "acct_studio",
    ownership: "STUDIO_OWNED",
    connectionType: "API_CREDENTIALS",
    credentialRef: "vault:credential_1",
    credentialVersion: 1,
    publicConfig: { publishableKey: "pk_test_studio" },
    environment: "SANDBOX",
    studioId: "studio_1",
    locationId: "location_1",
  },
  credentials: {
    secretKey: "sk_test_studio",
    webhookSecret: "whsec_test",
  },
}

const baseRequest: ProviderPaymentRequest = {
  localPaymentId: "payment_1",
  amountMinor: 2500,
  currency: "EUR",
  idempotencyKey: "create:payment_1",
  description: "Reformer class",
  returnUrl: "https://current.test/payment-return?checkout=checkout_1",
  cancelUrl: "https://current.test/payment-cancelled?checkout=checkout_1",
  metadata: { localPaymentId: "payment_1" },
}

const calls: Array<{ method: string; value?: unknown }> = []
const now = Math.floor(Date.now() / 1000)
const paymentIntent = {
  id: "pi_test",
  object: "payment_intent",
  amount: 2500,
  amount_received: 0,
  currency: "eur",
  status: "requires_payment_method",
  client_secret: "pi_test_secret_test",
  latest_charge: null,
  payment_method: null,
  customer: null,
  last_payment_error: null,
  created: now,
  capture_method: "automatic_async",
} as unknown as Stripe.PaymentIntent

const fakeStripe = {
  accounts: {
    retrieve: async () => ({
      id: "acct_studio",
      charges_enabled: true,
      payouts_enabled: true,
      details_submitted: true,
      business_profile: { name: "Studio One" },
      country: "IE",
      default_currency: "eur",
    }),
  },
  checkout: {
    sessions: {
      create: async (value: unknown) => {
        calls.push({ method: "checkout.sessions.create", value })
        return {
          id: "cs_test",
          url: "https://checkout.stripe.test/session",
          payment_intent: null,
          payment_status: "unpaid",
          status: "open",
          expires_at: now + 3600,
        }
      },
      retrieve: async () => ({ payment_intent: paymentIntent }),
    },
  },
  paymentIntents: {
    create: async (value: unknown) => {
      calls.push({ method: "paymentIntents.create", value })
      return paymentIntent
    },
    retrieve: async () => paymentIntent,
    capture: async () => ({ ...paymentIntent, status: "succeeded", amount_received: 2500 }),
    cancel: async () => ({ ...paymentIntent, status: "canceled" }),
    list: async () => ({ data: [paymentIntent], has_more: false }),
  },
  refunds: {
    create: async () => ({
      id: "re_test",
      status: "succeeded",
      payment_intent: "pi_test",
      amount: 500,
      currency: "eur",
      created: now,
      failure_reason: null,
      reason: "requested_by_customer",
    }),
    retrieve: async (id: string) => ({
      id,
      status: "succeeded",
      payment_intent: "pi_test",
      amount: 500,
      currency: "eur",
      created: now,
      failure_reason: null,
      reason: "requested_by_customer",
      metadata: { refundAttemptId: "refund_attempt_1" },
    }),
    list: async () => ({ data: [], has_more: false }),
  },
  customers: {
    create: async () => ({ id: "cus_test", email: "member@example.com" }),
  },
  setupIntents: {
    create: async () => ({ id: "seti_test", status: "requires_payment_method", client_secret: "seti_secret" }),
    retrieve: async () => ({
      id: "seti_test",
      status: "succeeded",
      customer: "cus_test",
      payment_method: "pm_test",
      usage: "off_session",
      metadata: { purpose: "PLAN_PAYMENT_METHOD_REPLACEMENT" },
    }),
  },
  paymentMethods: {
    list: async () => ({
      data: [{ id: "pm_test", type: "card", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 } }],
    }),
    retrieve: async () => ({
      id: "pm_test",
      type: "card",
      customer: "cus_test",
      card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 },
    }),
    detach: async () => ({ id: "pm_test" }),
  },
  webhooks: {
    constructEvent: () => ({
      id: "evt_test",
      type: "payment_intent.succeeded",
      created: now,
      account: "acct_studio",
      data: {
        object: {
          id: "pi_test",
          object: "payment_intent",
          status: "succeeded",
          amount: 2500,
          amount_received: 2500,
          currency: "eur",
          metadata: { localPaymentId: "payment_1" },
        },
      },
    }),
  },
} as unknown as Stripe

const adapter = new StripePaymentProviderAdapter(() => fakeStripe)

async function main() {
  const health = await adapter.inspectAccount(context)
  assert.equal(health.valid, true)
  assert.equal(health.merchantId, "acct_studio")

  const hosted = await adapter.createCheckoutSession(context, {
    ...baseRequest,
    presentationPreference: "HOSTED_REDIRECT",
  })
  assert.equal(hosted.presentation.kind, "HOSTED_REDIRECT")
  assert.equal(hosted.providerSessionId, "cs_test")

  const embedded = await adapter.createCheckoutSession(context, {
    ...baseRequest,
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(embedded.presentation.kind, "EMBEDDED_WEB")
  assert.equal(embedded.providerPaymentId, "pi_test")

  await assert.rejects(
    () => adapter.chargeSavedPaymentMethod(context, { ...baseRequest, customerId: "cus_test", paymentMethodId: "pm_test" }),
    /Current mandate/
  )
  const saved = await adapter.chargeSavedPaymentMethod(context, {
    ...baseRequest,
    customerId: "cus_test",
    paymentMethodId: "pm_test",
    mandateId: "mandate_current_1",
  })
  assert.equal(saved.providerPaymentId, "pi_test")
  const savedCall = calls.findLast((call) => call.method === "paymentIntents.create")
  assert.equal((savedCall?.value as { off_session?: boolean }).off_session, true)

  const refund = await adapter.createRefund(context, {
    localPaymentId: "payment_1",
    providerPaymentId: "pi_test",
    amountMinor: 500,
    currency: "eur",
    idempotencyKey: "refund:1",
    reason: "requested_by_customer",
    metadata: {},
  })
  assert.equal(refund.status, "SUCCEEDED")
  assert.equal(refund.providerPaymentId, "pi_test")
  const retrievedRefund = await adapter.retrieveRefund(context, {
    providerPaymentId: "pi_test",
    providerRefundId: "re_test",
  })
  assert.equal(retrievedRefund.providerRefundId, "re_test")
  assert.equal(retrievedRefund.providerPaymentId, "pi_test")
  assert.equal(retrievedRefund.status, "SUCCEEDED")

  const methods = await adapter.listPaymentMethods(context, "cus_test")
  assert.deepEqual(methods[0], {
    providerPaymentMethodId: "pm_test",
    providerCustomerId: "cus_test",
    type: "CARD",
    brand: "visa",
    last4: "4242",
    expiryMonth: 12,
    expiryYear: 2030,
    reusable: true,
    status: "ACTIVE",
  })

  const verifiedSetup = await adapter.retrievePaymentMethodSetup(
    context,
    "seti_test"
  )
  assert.equal(verifiedSetup.status, "SUCCEEDED")
  assert.equal(verifiedSetup.providerCustomerId, "cus_test")
  assert.equal(verifiedSetup.usage, "RECURRING")
  assert.equal(verifiedSetup.paymentMethod?.providerPaymentMethodId, "pm_test")
  assert.equal(verifiedSetup.metadata.purpose, "PLAN_PAYMENT_METHOD_REPLACEMENT")

  const events = await adapter.verifyAndNormalizeWebhook(context, {
    rawBody: "{}",
    headers: { "Stripe-Signature": "test" },
  })
  assert.equal(events[0].providerEventId, "evt_test")
  assert.equal(events[0].resourceType, "PAYMENT")
  assert.equal(events[0].payload.amountReceived, 2500)

  const paymentListCalls: Array<Record<string, unknown>> = []
  const refundListCalls: Array<Record<string, unknown>> = []
  const reconciliationRefund = {
    id: "re_page_1",
    status: "succeeded",
    payment_intent: "pi_page_1",
    amount: 100,
    currency: "eur",
    created: now,
    failure_reason: null,
    reason: null,
  } as unknown as Stripe.Refund
  const pagedStripe = {
    paymentIntents: {
      list: async (params: Record<string, unknown>) => {
        paymentListCalls.push(params)
        return params.starting_after
          ? { data: [{ ...paymentIntent, id: "pi_page_2" }], has_more: false }
          : { data: [{ ...paymentIntent, id: "pi_page_1" }], has_more: true }
      },
    },
    refunds: {
      list: async (params: Record<string, unknown>) => {
        refundListCalls.push(params)
        return { data: [reconciliationRefund], has_more: false }
      },
    },
  } as unknown as Stripe
  const pagedAdapter = new StripePaymentProviderAdapter(() => pagedStripe)
  const firstPage = await pagedAdapter.reconcile(context, {
    from: new Date("2026-08-01T00:00:00.000Z"),
    to: new Date("2026-08-04T00:00:00.000Z"),
    limit: 1,
  })
  assert.ok(firstPage.nextCursor)
  const secondPage = await pagedAdapter.reconcile(context, {
    from: new Date("2026-08-01T00:00:00.000Z"),
    to: new Date("2026-08-04T00:00:00.000Z"),
    limit: 1,
    cursor: firstPage.nextCursor,
  })
  assert.equal(secondPage.nextCursor, null)
  assert.equal(paymentListCalls[1]?.starting_after, "pi_page_1")
  assert.equal(refundListCalls.length, 1, "an exhausted refund feed must not be fetched again")

  await assert.rejects(
    () => pagedAdapter.reconcile(context, {
      from: new Date("2026-08-01T00:00:00.000Z"),
      to: new Date("2026-08-04T00:00:00.000Z"),
      cursor: "not-json",
    }),
    /cursor is invalid/
  )

  await assert.rejects(
    () => adapter.inspectAccount({
      ...context,
      account: { ...context.account, ownership: "LEGACY_PLATFORM_MANAGED" },
    }),
    /cannot receive new/
  )

  console.log("Stripe provider adapter logic passed")
}

void main()
