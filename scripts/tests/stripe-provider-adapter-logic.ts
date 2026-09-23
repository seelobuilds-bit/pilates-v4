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
  customerSessions: {
    create: async (value: unknown) => {
      calls.push({ method: "customerSessions.create", value })
      return { client_secret: "cuss_test_secret" }
    },
  },
  setupIntents: {
    create: async () => ({ id: "seti_test", status: "requires_payment_method", client_secret: "seti_secret" }),
    retrieve: async () => ({
      id: "seti_test",
      status: "succeeded",
      customer: "cus_test",
      payment_method: "pm_test",
      usage: "off_session",
      metadata: { purpose: "PLAN_PAYMENT_METHOD_REPLACEMENT", clientId: "client_test" },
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

  const customerSaved = await adapter.createCheckoutSession(context, {
    ...baseRequest,
    customerId: "cus_test",
    savePaymentMethod: true,
    savePaymentMethodFor: "CUSTOMER",
    presentationPreference: "EMBEDDED_WEB",
  })
  assert.equal(customerSaved.presentation.kind, "EMBEDDED_WEB")
  if (customerSaved.presentation.kind === "EMBEDDED_WEB") {
    assert.equal(
      customerSaved.presentation.providerConfig?.customerSessionClientSecret,
      "cuss_test_secret"
    )
  }
  const customerSavedIntent = calls.findLast(
    (call) => call.method === "paymentIntents.create"
  )?.value as { setup_future_usage?: string }
  assert.equal(customerSavedIntent.setup_future_usage, "on_session")
  assert.equal(
    (customerSavedIntent as { payment_method_types?: string[] }).payment_method_types,
    undefined,
    "a card the customer keeps for themselves does not restrict payment methods"
  )
  const plainIntent = calls.find((call) => call.method === "paymentIntents.create")?.value as { payment_method_types?: string[] }
  assert.equal(plainIntent.payment_method_types, undefined, "one-off payments keep every payment method")

  // A renewing purchase offers every method a renewal can charge (cards incl.
  // Apple Pay and Google Pay, Link, Revolut Pay, PayPal, Amazon Pay) and hides
  // the ones renewal set-up would reject (bank debits that settle days later).
  await adapter.createCheckoutSession(context, {
    ...baseRequest,
    customerId: "cus_test",
    savePaymentMethod: true,
    savePaymentMethodFor: "MERCHANT",
    presentationPreference: "EMBEDDED_WEB",
  })
  const renewingIntent = calls.findLast((call) => call.method === "paymentIntents.create")?.value as {
    payment_method_types?: string[]
    excluded_payment_method_types?: string[]
    setup_future_usage?: string
  }
  assert.equal(renewingIntent.payment_method_types, undefined, "never limit to a fixed list the studio may not have switched on")
  for (const renewable of ["card", "link", "revolut_pay", "paypal", "amazon_pay"]) {
    assert.ok(!renewingIntent.excluded_payment_method_types?.includes(renewable), `${renewable} stays available`)
  }
  for (const debit of ["sepa_debit", "bacs_debit", "ideal", "bancontact", "us_bank_account"]) {
    assert.ok(renewingIntent.excluded_payment_method_types?.includes(debit), `${debit} is hidden for renewing purchases`)
  }
  assert.equal(renewingIntent.setup_future_usage, "off_session")
  await adapter.createCheckoutSession(context, {
    ...baseRequest,
    customerId: "cus_test",
    savePaymentMethod: true,
    savePaymentMethodFor: "MERCHANT",
    presentationPreference: "HOSTED_REDIRECT",
  })
  const renewingSession = calls.findLast((call) => call.method === "checkout.sessions.create")?.value as {
    payment_method_types?: string[]
    excluded_payment_method_types?: string[]
  }
  assert.equal(renewingSession.payment_method_types, undefined)
  assert.ok(renewingSession.excluded_payment_method_types?.includes("sepa_debit"))
  assert.ok(!renewingSession.excluded_payment_method_types?.includes("revolut_pay"))
  assert.equal(
    (plainIntent as { excluded_payment_method_types?: string[] }).excluded_payment_method_types,
    undefined,
    "one-off payments keep every method"
  )

  // Saved methods of every type are listed, so a member who paid with a wallet
  // can be verified for renewals; only cards are offered back as one-tap.
  let listParams: Record<string, unknown> | null = null
  const walletAdapter = new StripePaymentProviderAdapter(() => ({
    ...fakeStripe,
    paymentMethods: {
      ...fakeStripe.paymentMethods,
      list: async (params: Record<string, unknown>) => {
        listParams = params
        return {
          data: [
            { id: "pm_card", type: "card", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 } },
            { id: "pm_link", type: "link", link: { email: "member@example.com" } },
            { id: "pm_revolut", type: "revolut_pay" },
            { id: "pm_sepa", type: "sepa_debit", sepa_debit: { last4: "3000" } },
          ],
          has_more: false,
        }
      },
    },
  } as unknown as Stripe))
  const listed = await walletAdapter.listPaymentMethods(context, "cus_test")
  assert.equal((listParams as Record<string, unknown> | null)?.type, undefined, "no card-only filter")
  const byId = Object.fromEntries(listed.map((method) => [method.providerPaymentMethodId, method]))
  assert.equal(byId.pm_card.reusable, true)
  assert.equal(byId.pm_card.customerInitiatedReusable, true)
  assert.equal(byId.pm_link.type, "LINK")
  assert.equal(byId.pm_link.reusable, true)
  assert.equal(byId.pm_link.customerInitiatedReusable, false)
  assert.equal(byId.pm_revolut.reusable, true)
  assert.equal(byId.pm_sepa.reusable, false, "bank debits are not accepted for renewals yet")
  const customerSession = calls.findLast(
    (call) => call.method === "customerSessions.create"
  )?.value as {
    customer?: string
    components?: { payment_element?: { features?: Record<string, unknown> } }
  }
  assert.equal(customerSession.customer, "cus_test")
  assert.equal(
    customerSession.components?.payment_element?.features?.payment_method_remove,
    "disabled"
  )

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

  const declinedIntent = {
    ...paymentIntent,
    id: "pi_declined",
    status: "requires_payment_method",
    metadata: {
      providerBillingAgreementId: "agreement_1",
      paymentOperationId: "operation_1",
    },
    last_payment_error: {
      code: "card_declined",
      decline_code: "insufficient_funds",
      message: "The card has insufficient funds.",
    },
  } as unknown as Stripe.PaymentIntent
  const declinedAdapter = new StripePaymentProviderAdapter(() => ({
    ...fakeStripe,
    paymentIntents: {
      ...fakeStripe.paymentIntents,
      create: async () => {
        throw { payment_intent: { id: "pi_declined" } }
      },
      retrieve: async (id: string) => {
        assert.equal(id, "pi_declined")
        return declinedIntent
      },
    },
  } as unknown as Stripe))
  const declined = await declinedAdapter.chargeSavedPaymentMethod(context, {
    ...baseRequest,
    customerId: "cus_test",
    paymentMethodId: "pm_test",
    mandateId: "mandate_current_1",
    metadata: {
      providerBillingAgreementId: "agreement_1",
      paymentOperationId: "operation_1",
    },
  })
  assert.equal(declined.status, "FAILED")
  assert.equal(declined.providerPaymentId, "pi_declined")
  assert.equal(
    declined.failureCode,
    "insufficient_funds",
    "Stripe's actionable decline_code must win over its generic card_declined code"
  )

  // A staff, phone or store charge of a saved card has no recurring agreement.
  // chargeSavedPaymentMethod stamps its own off-session marker, so a decline
  // still reads as failed instead of "customer action needed".
  let staffCreate: { metadata?: Record<string, string> } | null = null
  const staffDeclinedIntent = {
    ...declinedIntent,
    id: "pi_staff_declined",
    metadata: { source: "provider_dashboard_manual_charge", paymentOperationId: "operation_2", currentOffSessionCharge: "true" },
  } as unknown as Stripe.PaymentIntent
  const staffAdapter = new StripePaymentProviderAdapter(() => ({
    ...fakeStripe,
    paymentIntents: {
      ...fakeStripe.paymentIntents,
      create: async (value: { metadata?: Record<string, string> }) => {
        staffCreate = value
        throw { payment_intent: { id: "pi_staff_declined" } }
      },
      retrieve: async () => staffDeclinedIntent,
    },
  } as unknown as Stripe))
  const staffDeclined = await staffAdapter.chargeSavedPaymentMethod(context, {
    ...baseRequest,
    customerId: "cus_test",
    paymentMethodId: "pm_test",
    mandateId: "mandate_current_1",
    metadata: { source: "provider_dashboard_manual_charge", paymentOperationId: "operation_2" },
  })
  assert.equal(
    (staffCreate as { metadata?: Record<string, string> } | null)?.metadata?.currentOffSessionCharge,
    "true",
    "every off-session charge carries the marker"
  )
  assert.equal(staffDeclined.status, "FAILED", "a declined staff charge is a failure, not a customer action")

  // A customer at checkout whose card was declined can still try another card.
  const checkoutDeclined = await new StripePaymentProviderAdapter(() => ({
    ...fakeStripe,
    paymentIntents: {
      ...fakeStripe.paymentIntents,
      retrieve: async () => ({ ...declinedIntent, id: "pi_checkout_declined", metadata: { localPaymentId: "payment_9" } }),
    },
  } as unknown as Stripe)).retrievePayment(context, "pi_checkout_declined")
  assert.equal(checkoutDeclined.status, "REQUIRES_ACTION")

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

  const paymentRefundListCalls: Array<Record<string, unknown>> = []
  const refundPageOne = {
    id: "re_payment_page_1",
    status: "succeeded",
    payment_intent: "pi_test",
    amount: 500,
    currency: "eur",
    created: now,
    metadata: { refundAttemptId: "refund_attempt_1" },
  } as unknown as Stripe.Refund
  const refundPageTwo = {
    ...refundPageOne,
    id: "re_payment_page_2",
    metadata: { refundAttemptId: "refund_attempt_2" },
  } as unknown as Stripe.Refund
  const paymentRefundAdapter = new StripePaymentProviderAdapter(() => ({
    ...fakeStripe,
    refunds: {
      ...fakeStripe.refunds,
      list: async (params: Record<string, unknown>) => {
        paymentRefundListCalls.push(params)
        return params.starting_after
          ? { data: [refundPageTwo], has_more: false }
          : { data: [refundPageOne], has_more: true }
      },
    },
  } as unknown as Stripe))
  const paymentRefunds = await paymentRefundAdapter.listPaymentRefunds(
    context,
    "pi_test"
  )
  assert.deepEqual(
    paymentRefunds.map((item) => item.providerRefundId),
    ["re_payment_page_1", "re_payment_page_2"]
  )
  assert.equal(paymentRefundListCalls[0]?.payment_intent, "pi_test")
  assert.equal(paymentRefundListCalls[0]?.limit, 100)
  assert.equal(
    paymentRefundListCalls[1]?.starting_after,
    "re_payment_page_1"
  )

  const foreignRefundAdapter = new StripePaymentProviderAdapter(() => ({
    ...fakeStripe,
    refunds: {
      ...fakeStripe.refunds,
      list: async () => ({
        data: [{ ...refundPageOne, payment_intent: "pi_foreign" }],
        has_more: false,
      }),
    },
  } as unknown as Stripe))
  await assert.rejects(
    () => foreignRefundAdapter.listPaymentRefunds(context, "pi_test"),
    /different payment intent/,
    "Stripe refund recovery must reject a child from another payment"
  )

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
    customerInitiatedReusable: true,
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
  assert.equal(verifiedSetup.metadata.localClientId, "client_test",
    "Stripe setups created before normalized metadata remain recoverable")
  assert.equal(verifiedSetup.metadata.usage, "RECURRING",
    "Stripe's verified off_session usage satisfies the shared setup contract")
  const conflictingSetupAdapter = new StripePaymentProviderAdapter(() => ({
    ...fakeStripe,
    setupIntents: {
      ...fakeStripe.setupIntents,
      retrieve: async () => ({
        ...await fakeStripe.setupIntents.retrieve("seti_test"),
        metadata: { clientId: "client_test", localClientId: "another_client", usage: "ONE_TIME" },
      }),
    },
  } as unknown as Stripe))
  const conflictingSetup = await conflictingSetupAdapter.retrievePaymentMethodSetup(context, "seti_test")
  assert.equal(conflictingSetup.metadata.localClientId, "another_client",
    "normalization must preserve conflicting identity for the verifier to reject")
  assert.equal(conflictingSetup.metadata.usage, "ONE_TIME",
    "normalization must not overwrite conflicting provider metadata")

  const events = await adapter.verifyAndNormalizeWebhook(context, {
    rawBody: "{}",
    headers: { "Stripe-Signature": "test" },
  })
  assert.equal(events[0].providerEventId, "evt_test")
  assert.equal(events[0].resourceType, "PAYMENT")
  assert.equal(events[0].webhookAccountVerified, true)
  assert.equal(events[0].payload.amountReceived, 2500)

  const unboundAdapter = new StripePaymentProviderAdapter(() => ({
    ...fakeStripe,
    webhooks: {
      constructEvent: () => ({
        id: "evt_unbound",
        type: "customer.created",
        created: now,
        data: { object: { id: "cus_foreign", object: "customer" } },
      }),
    },
  } as unknown as Stripe))
  const unboundEvents = await unboundAdapter.verifyAndNormalizeWebhook(context, {
    rawBody: "{}",
    headers: { "Stripe-Signature": "test" },
  })
  assert.equal(
    unboundEvents[0].webhookAccountVerified,
    false,
    "an unrelated signed event must not unlock this Stripe account's webhook capability"
  )

  const foreignAdapter = new StripePaymentProviderAdapter(() => ({
    ...fakeStripe,
    paymentIntents: {
      ...fakeStripe.paymentIntents,
      retrieve: async () => {
        throw new Error("No such payment_intent")
      },
    },
    webhooks: {
      constructEvent: () => ({
        id: "evt_foreign",
        type: "payment_intent.succeeded",
        created: now,
        data: {
          object: {
            id: "pi_foreign",
            object: "payment_intent",
            status: "succeeded",
          },
        },
      }),
    },
  } as unknown as Stripe))
  await assert.rejects(
    () => foreignAdapter.verifyAndNormalizeWebhook(context, {
      rawBody: "{}",
      headers: { "Stripe-Signature": "test" },
    }),
    /No such payment_intent/,
    "a webhook resource from another Stripe account must fail canonical verification"
  )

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

  await assert.rejects(
    () => adapter.inspectAccount({
      ...context,
      credentials: { ...context.credentials, secretKey: "sk_live_wrong_environment" },
    }),
    /does not match the configured Sandbox or Live environment/
  )
  await assert.rejects(
    () => adapter.inspectAccount({
      ...context,
      account: {
        ...context.account,
        publicConfig: { publishableKey: "pk_live_wrong_environment" },
      },
    }),
    /does not match the configured Sandbox or Live environment/
  )

  console.log("Stripe provider adapter logic passed")
}

void main()
