import Stripe from "stripe"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import type {
  PaymentProviderCapability,
  ProviderCheckoutSession,
  ProviderExecutionContext,
  ProviderPaymentMethod,
  ProviderPaymentRequest,
  ProviderPaymentResult,
  ProviderRefundResult,
  ProviderWebhookEvent,
} from "../provider-types"
import { normalizePaymentCurrency } from "../provider-types"
import { assertPositiveMinorAmount } from "./http"

export const STRIPE_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "HOSTED_CHECKOUT",
  "EMBEDDED_CHECKOUT",
  "NATIVE_CHECKOUT",
  "PAYMENTS",
  "MANUAL_CAPTURE",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "WEBHOOKS",
  "PAYMENT_RECONCILIATION",
])

export type StripeClientFactory = (secretKey: string) => Stripe

function defaultStripeClientFactory(secretKey: string) {
  return new Stripe(secretKey)
}

function requireCredential(context: ProviderExecutionContext, key: string) {
  const value = context.credentials[key]
  if (!value || !value.trim()) {
    throw new Error(`Stripe credential ${key} is not configured`)
  }
  return value.trim()
}

function stripeClient(context: ProviderExecutionContext, factory: StripeClientFactory) {
  const secretKey = context.credentials.secretKey || context.credentials.accessToken
  if (!secretKey?.trim()) throw new Error("Stripe credential secretKey or accessToken is not configured")
  const normalized = secretKey.trim()
  const environmentMatches = context.account.environment === "SANDBOX"
    ? normalized.startsWith("sk_test_")
    : normalized.startsWith("sk_live_")
  if (!environmentMatches) {
    throw new Error("Stripe credential does not match the configured Sandbox or Live environment")
  }
  return factory(normalized)
}

function requireStripePublishableKey(context: ProviderExecutionContext) {
  const value = context.account.publicConfig?.publishableKey
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Stripe public configuration publishableKey is not configured")
  }
  const normalized = value.trim()
  const environmentMatches = context.account.environment === "SANDBOX"
    ? normalized.startsWith("pk_test_")
    : normalized.startsWith("pk_live_")
  if (!environmentMatches) {
    throw new Error("Stripe publishable key does not match the configured Sandbox or Live environment")
  }
  return normalized
}

type StripeReconciliationCursor = {
  payment: string | null
  refund: string | null
  paymentDone: boolean
  refundDone: boolean
}

function parseStripeReconciliationCursor(value: string | null | undefined): StripeReconciliationCursor {
  if (!value) {
    return { payment: null, refund: null, paymentDone: false, refundDone: false }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error("Stripe reconciliation cursor is invalid")
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Stripe reconciliation cursor is invalid")
  }
  const cursor = parsed as Record<string, unknown>
  const validId = (item: unknown) => item === null || (typeof item === "string" && item.length > 0 && item.length <= 255)
  if (
    !validId(cursor.payment) ||
    !validId(cursor.refund) ||
    typeof cursor.paymentDone !== "boolean" ||
    typeof cursor.refundDone !== "boolean"
  ) {
    throw new Error("Stripe reconciliation cursor is invalid")
  }
  return {
    payment: cursor.payment as string | null,
    refund: cursor.refund as string | null,
    paymentDone: cursor.paymentDone,
    refundDone: cursor.refundDone,
  }
}

function assertDirectStudioAccount(context: ProviderExecutionContext) {
  if (context.account.ownership !== "STUDIO_OWNED") {
    throw new Error("Legacy platform-managed Stripe accounts cannot receive new provider-neutral payments")
  }
  if (context.account.connectionType === "LEGACY_CONNECT") {
    throw new Error("Legacy Stripe Connect credentials cannot be used for a studio-owned payment route")
  }
}

// Payment methods a renewal can charge off-session and get an answer straight
// away. Apple Pay and Google Pay are cards. Bank debits (SEPA, Bacs, iDEAL and
// Bancontact, which become SEPA) settle days later, and a renewal that has to
// wait would end the membership, so they are not offered for renewing
// purchases yet.
export const STRIPE_RENEWABLE_PAYMENT_METHOD_TYPES = new Set<string>([
  "card",
  "link",
  "revolut_pay",
  "paypal",
  "amazon_pay",
])

// Every other method Stripe can show. Excluding, rather than listing what to
// allow, keeps a renewing checkout working whichever of the renewable methods
// a studio has switched on in Stripe (listing one it hasn't is an error).
const STRIPE_NON_RENEWABLE_PAYMENT_METHOD_TYPES = [
  "acss_debit",
  "affirm",
  "afterpay_clearpay",
  "alipay",
  "alma",
  "au_becs_debit",
  "bacs_debit",
  "bancontact",
  "billie",
  "blik",
  "boleto",
  "cashapp",
  "crypto",
  "customer_balance",
  "eps",
  "fpx",
  "giropay",
  "grabpay",
  "ideal",
  "kakao_pay",
  "klarna",
  "konbini",
  "kr_card",
  "mb_way",
  "mobilepay",
  "multibanco",
  "naver_pay",
  "nz_bank_account",
  "oxxo",
  "pay_by_bank",
  "payco",
  "paynow",
  "payto",
  "pix",
  "promptpay",
  "samsung_pay",
  "satispay",
  "sepa_debit",
  "sofort",
  "swish",
  "twint",
  "us_bank_account",
  "wechat_pay",
  "zip",
] as const

// Stamped on every PaymentIntent created by chargeSavedPaymentMethod.
export const OFF_SESSION_CHARGE_METADATA_KEY = "currentOffSessionCharge"

function mapStripePaymentStatus(intent: Stripe.PaymentIntent) {
  switch (intent.status) {
    case "succeeded":
      return "SUCCEEDED" as const
    case "processing":
      return "PROCESSING" as const
    case "requires_payment_method":
      // Stripe has no separate terminal `failed` PaymentIntent status. An
      // off-session charge of a saved card returns to `requires_payment_method`
      // with `last_payment_error` after a definitive decline, and no customer
      // is there to act on it. Recognise those by the recurring agreement id or
      // by the marker chargeSavedPaymentMethod stamps on every off-session
      // intent, so an ordinary customer-facing intent stays action-required
      // while a declined renewal, staff charge or store charge reads as failed.
      if (
        intent.last_payment_error &&
        ((typeof intent.metadata?.providerBillingAgreementId === "string" &&
          intent.metadata.providerBillingAgreementId) ||
          intent.metadata?.[OFF_SESSION_CHARGE_METADATA_KEY] === "true")
      ) {
        return "FAILED" as const
      }
      return "REQUIRES_ACTION" as const
    case "requires_action":
    case "requires_confirmation":
      return "REQUIRES_ACTION" as const
    case "canceled":
      return "CANCELED" as const
    default:
      return "PROCESSING" as const
  }
}

function mapStripeSetupStatus(status: Stripe.SetupIntent.Status) {
  switch (status) {
    case "succeeded":
      return "SUCCEEDED" as const
    case "processing":
      return "PROCESSING" as const
    case "requires_action":
    case "requires_confirmation":
    case "requires_payment_method":
      return "REQUIRES_ACTION" as const
    case "canceled":
      return "CANCELED" as const
  }
}

function paymentIntentResult(
  context: ProviderExecutionContext,
  intent: Stripe.PaymentIntent
): ProviderPaymentResult {
  const latestCharge =
    typeof intent.latest_charge === "string"
      ? intent.latest_charge
      : intent.latest_charge?.id || null
  const paymentMethodId =
    typeof intent.payment_method === "string"
      ? intent.payment_method
      : intent.payment_method?.id || null
  const customerId =
    typeof intent.customer === "string" ? intent.customer : intent.customer?.id || null

  return {
    provider: "STRIPE",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: intent.id,
    providerChargeId: latestCharge,
    status: mapStripePaymentStatus(intent),
    amountMinor: intent.amount_received || intent.amount,
    currency: normalizePaymentCurrency(intent.currency),
    failureCode: intent.last_payment_error?.decline_code || intent.last_payment_error?.code || null,
    failureMessage: intent.last_payment_error?.message || null,
    customerId,
    paymentMethodId,
    providerCreatedAt: new Date(intent.created * 1000),
    rawReference: {
      status: intent.status,
      amount: intent.amount,
      amountReceived: intent.amount_received,
      captureMethod: intent.capture_method,
      localPaymentId:
        typeof intent.metadata?.paymentId === "string"
          ? intent.metadata.paymentId
          : typeof intent.metadata?.localPaymentId === "string"
            ? intent.metadata.localPaymentId
            : null,
    },
  }
}

function refundResult(
  context: ProviderExecutionContext,
  refund: Stripe.Refund
): ProviderRefundResult {
  const status = refund.status === "succeeded"
    ? "SUCCEEDED"
    : refund.status === "failed"
      ? "FAILED"
      : refund.status === "canceled"
        ? "CANCELED"
        : "PROCESSING"
  return {
    provider: "STRIPE",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: refund.id,
    providerPaymentId:
      typeof refund.payment_intent === "string"
        ? refund.payment_intent
        : refund.payment_intent?.id || "",
    status,
    amountMinor: refund.amount,
    currency: normalizePaymentCurrency(refund.currency),
    failureMessage: refund.failure_reason || null,
    providerCreatedAt: new Date(refund.created * 1000),
    rawReference: {
      status: refund.status,
      reason: refund.reason,
      refundAttemptId:
        typeof refund.metadata?.refundAttemptId === "string"
          ? refund.metadata.refundAttemptId
          : null,
      refundIdempotencyKey:
        typeof refund.metadata?.refundIdempotencyKey === "string"
          ? refund.metadata.refundIdempotencyKey
          : null,
    },
  }
}

function stripeId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id || null
}

function stripePaymentIntentIdFromError(error: unknown) {
  if (!error || typeof error !== "object" || Array.isArray(error)) return null
  const record = error as Record<string, unknown>
  const raw =
    record.raw && typeof record.raw === "object" && !Array.isArray(record.raw)
      ? (record.raw as Record<string, unknown>)
      : null
  for (const candidate of [record.payment_intent, raw?.payment_intent]) {
    if (typeof candidate === "string" && candidate.startsWith("pi_")) {
      return candidate
    }
    if (
      candidate &&
      typeof candidate === "object" &&
      !Array.isArray(candidate) &&
      typeof (candidate as { id?: unknown }).id === "string" &&
      (candidate as { id: string }).id.startsWith("pi_")
    ) {
      return (candidate as { id: string }).id
    }
  }
  return null
}

function headerValue(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  name: string
) {
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
  return Array.isArray(match) ? match[0] : match
}

function normalizeStripeWebhookEvent(
  context: ProviderExecutionContext,
  event: Stripe.Event,
  webhookAccountVerified: boolean
): ProviderWebhookEvent {
  const object = event.data.object as unknown as Record<string, unknown>
  const objectId = typeof object.id === "string" ? object.id : null
  const objectType = typeof object.object === "string" ? object.object : ""
  let resourceType: ProviderWebhookEvent["resourceType"] = "UNKNOWN"
  if (objectType === "payment_intent" || objectType === "checkout.session" || objectType === "charge") resourceType = "PAYMENT"
  if (objectType === "refund") resourceType = "REFUND"
  if (objectType === "subscription" || objectType === "invoice") resourceType = "SUBSCRIPTION"
  if (objectType === "payment_method" || objectType === "setup_intent") resourceType = "PAYMENT_METHOD"
  if (objectType === "account") resourceType = "ACCOUNT"
  if (objectType === "dispute") resourceType = "DISPUTE"
  if (objectType === "payout") resourceType = "PAYOUT"

  const sanitizedPayload: Record<string, unknown> = {
    id: objectId,
    object: objectType,
    status: typeof object.status === "string" ? object.status : null,
    amount: typeof object.amount === "number" ? object.amount : null,
    amountReceived: typeof object.amount_received === "number" ? object.amount_received : null,
    currency: typeof object.currency === "string" ? object.currency : null,
    paymentIntentId: stripeId(object.payment_intent as string | { id: string } | null),
    subscriptionId: stripeId(object.subscription as string | { id: string } | null),
    customerId: stripeId(object.customer as string | { id: string } | null),
    paymentMethodId: stripeId(object.payment_method as string | { id: string } | null),
    metadata:
      object.metadata && typeof object.metadata === "object" && !Array.isArray(object.metadata)
        ? object.metadata
        : {},
  }

  return {
    provider: "STRIPE",
    accountScopeId: context.account.accountScopeId,
    providerEventId: event.id,
    eventType: event.type,
    providerCreatedAt: new Date(event.created * 1000),
    webhookAccountVerified,
    resourceType,
    resourceId: objectId,
    normalizedStatus: typeof object.status === "string" ? object.status : null,
    payload: sanitizedPayload,
  }
}

async function stripeWebhookResourceBelongsToAccount(
  client: Stripe,
  event: Stripe.Event
) {
  if (event.account) return true
  const object = event.data.object as unknown as Record<string, unknown>
  const objectId = typeof object.id === "string" ? object.id : ""
  const objectType = typeof object.object === "string" ? object.object : ""
  if (!objectId) return false

  let canonical: { id?: string } | null = null
  switch (objectType) {
    case "payment_intent":
      canonical = await client.paymentIntents.retrieve(objectId)
      break
    case "checkout.session":
      canonical = await client.checkout.sessions.retrieve(objectId)
      break
    case "charge":
      canonical = await client.charges.retrieve(objectId)
      break
    case "refund":
      canonical = await client.refunds.retrieve(objectId)
      break
    case "setup_intent":
      canonical = await client.setupIntents.retrieve(objectId)
      break
    case "payment_method":
      canonical = await client.paymentMethods.retrieve(objectId)
      break
    case "subscription":
      canonical = await client.subscriptions.retrieve(objectId)
      break
    case "invoice":
      canonical = await client.invoices.retrieve(objectId)
      break
    case "account":
      canonical = await client.accounts.retrieve(objectId)
      break
    case "dispute":
      canonical = await client.disputes.retrieve(objectId)
      break
    case "payout":
      canonical = await client.payouts.retrieve(objectId)
      break
    default:
      return false
  }
  return canonical?.id === objectId
}

export class StripePaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "STRIPE" as const
  readonly capabilities = STRIPE_PROVIDER_CAPABILITIES
  readonly embeddedCheckoutCanSavePaymentMethod = true as const
  readonly embeddedCheckoutCanSaveCustomerPaymentMethod = true as const
  readonly embeddedCheckoutManagesCustomerSavedPaymentMethods = true as const
  readonly refundSettlementObservation = "RECONCILIATION" as const
  readonly hostedCheckoutCanSavePaymentMethod = true as const

  constructor(private readonly factory: StripeClientFactory = defaultStripeClientFactory) {}

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertDirectStudioAccount(context)
    requireStripePublishableKey(context)
    const account = await stripeClient(context, this.factory).accounts.retrieve()
    const merchantMatches = account.id === context.account.externalMerchantAccountId
    const problems: string[] = []
    if (!merchantMatches) problems.push("The credential belongs to a different Stripe account")
    if (!account.charges_enabled) problems.push("Stripe charges are not enabled")
    if (!account.payouts_enabled) problems.push("Stripe payouts are not enabled")

    return {
      valid: merchantMatches && account.details_submitted === true,
      chargesEnabled: merchantMatches && account.charges_enabled,
      payoutsEnabled: merchantMatches && account.payouts_enabled,
      merchantId: account.id,
      businessName: account.business_profile?.name || null,
      country: account.country || null,
      defaultCurrency: account.default_currency || null,
      problems,
      capabilities: [...this.capabilities],
    }
  }

  async createCheckoutSession(
    context: ProviderExecutionContext,
    request: ProviderPaymentRequest
  ): Promise<ProviderCheckoutSession> {
    assertDirectStudioAccount(context)
    assertPositiveMinorAmount(request.amountMinor)
    const client = stripeClient(context, this.factory)
    const currency = normalizePaymentCurrency(request.currency)
    const preference = request.presentationPreference || "AUTO"
    const useHosted = preference === "HOSTED_REDIRECT" || preference === "AUTO"
    // A renewing purchase offers every method a renewal can charge (cards,
    // Apple Pay, Google Pay, Link, Revolut Pay, PayPal, Amazon Pay), and none
    // that the renewal set-up would then reject.
    const savesForRenewals =
      request.savePaymentMethod === true && request.savePaymentMethodFor !== "CUSTOMER"
    const paymentMethodTypes = savesForRenewals
      ? { excluded_payment_method_types: [...STRIPE_NON_RENEWABLE_PAYMENT_METHOD_TYPES] }
      : {}

    if (useHosted) {
      const session = await client.checkout.sessions.create(
        {
          mode: "payment",
          client_reference_id: request.localPaymentId,
          customer: request.customerId || undefined,
          success_url: request.returnUrl,
          cancel_url: request.cancelUrl || request.returnUrl,
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency,
                unit_amount: request.amountMinor,
                product_data: { name: request.description },
              },
            },
          ],
          metadata: request.metadata,
          ...paymentMethodTypes,
          payment_intent_data: {
            metadata: request.metadata,
            capture_method: request.captureMode === "MANUAL" ? "manual" : "automatic_async",
            setup_future_usage: request.savePaymentMethod
              ? request.savePaymentMethodFor === "CUSTOMER"
                ? "on_session"
                : "off_session"
              : undefined,
          },
        },
        { idempotencyKey: request.idempotencyKey }
      )
      if (!session.url) throw new Error("Stripe did not return a hosted checkout URL")
      return {
        provider: "STRIPE",
        accountScopeId: context.account.accountScopeId,
        providerPaymentId: stripeId(session.payment_intent) || session.id,
        providerSessionId: session.id,
        status: session.payment_status === "paid" ? "SUCCEEDED" : "REQUIRES_ACTION",
        presentation: { kind: "HOSTED_REDIRECT", url: session.url },
        expiresAt: session.expires_at ? new Date(session.expires_at * 1000) : null,
        rawReference: { paymentStatus: session.payment_status, status: session.status },
      }
    }

    const intent = await client.paymentIntents.create(
      {
        amount: request.amountMinor,
        currency,
        customer: request.customerId || undefined,
        payment_method: request.paymentMethodId || undefined,
        description: request.description,
        metadata: request.metadata,
        ...paymentMethodTypes,
        capture_method: request.captureMode === "MANUAL" ? "manual" : "automatic_async",
        setup_future_usage: request.savePaymentMethod
          ? request.savePaymentMethodFor === "CUSTOMER"
            ? "on_session"
            : "off_session"
          : undefined,
      },
      { idempotencyKey: request.idempotencyKey }
    )
    if (!intent.client_secret) throw new Error("Stripe did not return a PaymentIntent client secret")
    const publicKey = requireStripePublishableKey(context)
    const kind = preference === "NATIVE_SDK" ? "NATIVE_SDK" : "EMBEDDED_WEB"
    const customerSession = request.customerId
      ? await client.customerSessions.create({
          customer: request.customerId,
          components: {
            ...(kind === "NATIVE_SDK"
              ? {
                  mobile_payment_element: {
                    enabled: true,
                    features: {
                      payment_method_redisplay: "enabled" as const,
                      payment_method_allow_redisplay_filters: [
                        "always" as const,
                        "limited" as const,
                        "unspecified" as const,
                      ],
                      payment_method_remove: "disabled" as const,
                      payment_method_save: "disabled" as const,
                    },
                  },
                }
              : {
                  payment_element: {
                    enabled: true,
                    features: {
                      payment_method_redisplay: "enabled" as const,
                      payment_method_redisplay_limit: 10,
                      payment_method_allow_redisplay_filters: [
                        "always" as const,
                        "limited" as const,
                        "unspecified" as const,
                      ],
                      payment_method_remove: "disabled" as const,
                      payment_method_save: "disabled" as const,
                    },
                  },
                }),
          },
        })
      : null
    const providerConfig = {
      ...(customerSession
        ? { customerSessionClientSecret: customerSession.client_secret }
        : {}),
      ...(request.savePaymentMethodFor === "CUSTOMER"
        ? { savePaymentMethodFor: "customer" }
        : {}),
    }
    return {
      provider: "STRIPE",
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: intent.id,
      providerSessionId: intent.id,
      status: mapStripePaymentStatus(intent),
      presentation:
        kind === "NATIVE_SDK"
          ? {
              kind,
              clientSecret: intent.client_secret,
              publicKey,
              sessionId: intent.id,
              ...(Object.keys(providerConfig).length ? { providerConfig } : {}),
              sdk: "STRIPE",
            }
          : {
              kind,
              sdk: "STRIPE",
              clientSecret: intent.client_secret,
              publicKey,
              sessionId: intent.id,
              ...(Object.keys(providerConfig).length ? { providerConfig } : {}),
            },
      expiresAt: null,
    }
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string) {
    const client = stripeClient(context, this.factory)
    if (providerPaymentId.startsWith("cs_")) {
      const session = await client.checkout.sessions.retrieve(providerPaymentId, {
        expand: ["payment_intent"],
      })
      const intent = session.payment_intent
      if (!intent || typeof intent === "string") {
        throw new Error("Stripe Checkout Session has not produced a PaymentIntent yet")
      }
      return paymentIntentResult(context, intent)
    }
    return paymentIntentResult(context, await client.paymentIntents.retrieve(providerPaymentId))
  }

  async capturePayment(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    amountMinor: number | null,
    idempotencyKey: string
  ) {
    if (amountMinor !== null) assertPositiveMinorAmount(amountMinor)
    const intent = await stripeClient(context, this.factory).paymentIntents.capture(
      providerPaymentId,
      { amount_to_capture: amountMinor ?? undefined },
      { idempotencyKey }
    )
    return paymentIntentResult(context, intent)
  }

  async cancelPayment(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    idempotencyKey: string
  ) {
    const intent = await stripeClient(context, this.factory).paymentIntents.cancel(
      providerPaymentId,
      {},
      { idempotencyKey }
    )
    return paymentIntentResult(context, intent)
  }

  async chargeSavedPaymentMethod(
    context: ProviderExecutionContext,
    request: ProviderPaymentRequest
  ) {
    assertDirectStudioAccount(context)
    if (!request.customerId || !request.paymentMethodId || !request.mandateId) {
      throw new Error("Stripe off-session charging requires a customer, payment method, and Current mandate")
    }
    const client = stripeClient(context, this.factory)
    try {
      const intent = await client.paymentIntents.create(
        {
          amount: assertPositiveMinorAmount(request.amountMinor),
          currency: normalizePaymentCurrency(request.currency),
          customer: request.customerId,
          payment_method: request.paymentMethodId,
          confirm: true,
          off_session: true,
          description: request.description,
          metadata: { ...request.metadata, [OFF_SESSION_CHARGE_METADATA_KEY]: "true" },
        },
        { idempotencyKey: request.idempotencyKey }
      )
      return paymentIntentResult(context, intent)
    } catch (error) {
      const paymentIntentId = stripePaymentIntentIdFromError(error)
      if (!paymentIntentId) throw error
      // A card error can be returned as an exception even though Stripe
      // created a PaymentIntent. Read that exact object with the same studio
      // credential; if the canonical read itself fails, the caller correctly
      // treats the write outcome as unknown and never retries blindly.
      return paymentIntentResult(
        context,
        await client.paymentIntents.retrieve(paymentIntentId)
      )
    }
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    const refund = await stripeClient(context, this.factory).refunds.create(
      {
        payment_intent: request.providerPaymentId,
        amount: assertPositiveMinorAmount(request.amountMinor),
        reason: request.reason === "duplicate" || request.reason === "fraudulent" || request.reason === "requested_by_customer"
          ? request.reason
          : undefined,
        metadata: request.metadata,
      },
      { idempotencyKey: request.idempotencyKey }
    )
    return refundResult(context, refund)
  }

  async retrieveRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["retrieveRefund"]>>[1]
  ) {
    return refundResult(
      context,
      await stripeClient(context, this.factory).refunds.retrieve(
        request.providerRefundId
      )
    )
  }

  async listPaymentRefunds(
    context: ProviderExecutionContext,
    providerPaymentId: string
  ) {
    const client = stripeClient(context, this.factory)
    // Prove the parent PaymentIntent is visible to this exact studio-owned
    // Stripe account before accepting any child refund. This also prevents a
    // stale or cross-account payment reference from becoming reconciliation
    // evidence after a provider switch.
    const parent = await client.paymentIntents.retrieve(providerPaymentId)
    if (parent.id !== providerPaymentId) {
      throw new Error("Stripe returned a different payment intent")
    }

    const refunds: ProviderRefundResult[] = []
    const seenCursors = new Set<string>()
    let cursor: string | null = null
    for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
      const page: Stripe.ApiList<Stripe.Refund> = await client.refunds.list({
        payment_intent: providerPaymentId,
        limit: 100,
        starting_after: cursor || undefined,
      })
      const mapped: ProviderRefundResult[] = page.data.map((refund) =>
        refundResult(context, refund)
      )
      if (mapped.some((refund) => refund.providerPaymentId !== providerPaymentId)) {
        throw new Error("Stripe refund listing returned a different payment intent")
      }
      refunds.push(...mapped)
      if (!page.has_more) return refunds
      const nextCursor: string | null = page.data.at(-1)?.id || null
      if (!nextCursor || seenCursors.has(nextCursor)) {
        throw new Error("Stripe refund listing cursor did not advance")
      }
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
    throw new Error("Stripe refund listing exceeded the safety page limit")
  }

  async createCustomer(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]) {
    const customer = await stripeClient(context, this.factory).customers.create(
      {
        email: request.email,
        name: [request.firstName, request.lastName].filter(Boolean).join(" ") || undefined,
        phone: request.phone || undefined,
        metadata: request.metadata,
      },
      { idempotencyKey: request.idempotencyKey }
    )
    return { providerCustomerId: customer.id, email: customer.email }
  }

  async createPaymentMethodSetup(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createPaymentMethodSetup"]>>[1]
  ) {
    const client = stripeClient(context, this.factory)
    const intent = await client.setupIntents.create(
      {
        customer: request.providerCustomerId,
        usage: "off_session",
        payment_method_types: ["card"],
        metadata: request.metadata,
      },
      { idempotencyKey: request.idempotencyKey }
    )
    if (!intent.client_secret) throw new Error("Stripe did not return a SetupIntent client secret")
    return {
      providerSetupId: intent.id,
      status: intent.status === "succeeded" ? "SUCCEEDED" as const : "REQUIRES_ACTION" as const,
      presentation: {
        kind: "EMBEDDED_WEB" as const,
        sdk: "STRIPE" as const,
        clientSecret: intent.client_secret,
        publicKey: requireStripePublishableKey(context),
        sessionId: intent.id,
      },
    }
  }

  async retrievePaymentMethodSetup(
    context: ProviderExecutionContext,
    providerSetupId: string
  ) {
    const client = stripeClient(context, this.factory)
    const intent = await client.setupIntents.retrieve(providerSetupId)
    const providerCustomerId = stripeId(intent.customer)
    const providerPaymentMethodId = stripeId(intent.payment_method)
    let paymentMethod: ProviderPaymentMethod | null = null

    if (intent.status === "succeeded") {
      if (!providerCustomerId || !providerPaymentMethodId) {
        throw new Error("Stripe succeeded setup is missing its customer or payment method")
      }
      const method = await client.paymentMethods.retrieve(providerPaymentMethodId)
      if (
        method.type !== "card" ||
        !method.card ||
        stripeId(method.customer) !== providerCustomerId
      ) {
        throw new Error("Stripe setup payment method does not belong to the verified customer")
      }
      paymentMethod = {
        providerPaymentMethodId: method.id,
        providerCustomerId,
        type: method.type.toUpperCase(),
        brand: method.card.brand || null,
        last4: method.card.last4 || null,
        expiryMonth: method.card.exp_month || null,
        expiryYear: method.card.exp_year || null,
        reusable: true,
        status: "ACTIVE",
      }
    }

    return {
      providerSetupId: intent.id,
      status: mapStripeSetupStatus(intent.status),
      providerCustomerId,
      providerMandateId: intent.status === "succeeded" ? intent.id : null,
      usage: intent.usage === "off_session" ? "RECURRING" as const : null,
      paymentMethod,
      // Older Stripe setups stored clientId in metadata and recurring usage
      // on the SetupIntent itself. Normalize those provider-returned fields
      // into the shared adapter contract. Preserve explicit conflicting values
      // so the exact setup verifier continues to reject them.
      metadata: {
        ...intent.metadata,
        localClientId: intent.metadata?.localClientId ?? intent.metadata?.clientId ?? "",
        usage: intent.metadata?.usage ?? (intent.usage === "off_session" ? "RECURRING" : ""),
      } as Record<string, string>,
    }
  }

  async listPaymentMethods(
    context: ProviderExecutionContext,
    providerCustomerId: string
  ): Promise<ProviderPaymentMethod[]> {
    // Every saved type, not only cards: a member who paid with Link, Revolut
    // Pay, PayPal or Amazon Pay must still be verifiable as their renewal
    // method. Only cards are offered back to the member as one-tap options.
    const methods = await stripeClient(context, this.factory).paymentMethods.list({
      customer: providerCustomerId,
      limit: 100,
    })
    return methods.data.map((method) => ({
      providerPaymentMethodId: method.id,
      providerCustomerId,
      type: method.type.toUpperCase(),
      brand: method.card?.brand || null,
      last4: method.card?.last4 || null,
      expiryMonth: method.card?.exp_month || null,
      expiryYear: method.card?.exp_year || null,
      reusable: STRIPE_RENEWABLE_PAYMENT_METHOD_TYPES.has(method.type),
      customerInitiatedReusable: method.type === "card",
      status: "ACTIVE" as const,
    }))
  }

  async deletePaymentMethod(context: ProviderExecutionContext, providerPaymentMethodId: string) {
    await stripeClient(context, this.factory).paymentMethods.detach(providerPaymentMethodId)
  }

  async verifyAndNormalizeWebhook(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]
  ) {
    const signature = headerValue(request.headers, "stripe-signature")
    if (!signature) throw new Error("Stripe webhook signature is missing")
    const client = stripeClient(context, this.factory)
    const event = client.webhooks.constructEvent(
      request.rawBody,
      signature,
      requireCredential(context, "webhookSecret")
    )
    if (event.account && event.account !== context.account.externalMerchantAccountId) {
      throw new Error("Stripe webhook account does not match the configured studio account")
    }
    const webhookAccountVerified = await stripeWebhookResourceBelongsToAccount(
      client,
      event
    )
    return [
      normalizeStripeWebhookEvent(context, event, webhookAccountVerified),
    ]
  }

  async reconcile(
    context: ProviderExecutionContext,
    window: Parameters<NonNullable<PaymentProviderAdapter["reconcile"]>>[1]
  ) {
    const client = stripeClient(context, this.factory)
    const limit = Math.min(100, Math.max(1, window.limit || 100))
    const created = {
      gte: Math.floor(window.from.getTime() / 1000),
      lte: Math.floor(window.to.getTime() / 1000),
    }
    const cursor = parseStripeReconciliationCursor(window.cursor)
    const [paymentPage, refundPage] = await Promise.all([
      cursor.paymentDone
        ? Promise.resolve(null)
        : client.paymentIntents.list({
            created,
            limit,
            starting_after: cursor.payment || undefined,
          }),
      cursor.refundDone
        ? Promise.resolve(null)
        : client.refunds.list({
            created,
            limit,
            starting_after: cursor.refund || undefined,
          }),
    ])
    const paymentDone = cursor.paymentDone || !paymentPage?.has_more
    const refundDone = cursor.refundDone || !refundPage?.has_more
    const paymentCursor = paymentPage?.data.at(-1)?.id || cursor.payment
    const refundCursor = refundPage?.data.at(-1)?.id || cursor.refund
    if ((!paymentDone && !paymentCursor) || (!refundDone && !refundCursor)) {
      throw new Error("Stripe reconciliation page did not include a usable cursor")
    }
    return {
      payments: (paymentPage?.data || []).map((intent) => paymentIntentResult(context, intent)),
      refunds: (refundPage?.data || []).map((refund) => refundResult(context, refund)),
      nextCursor:
        !paymentDone || !refundDone
          ? JSON.stringify({
              payment: paymentCursor,
              refund: refundCursor,
              paymentDone,
              refundDone,
            })
          : null,
    }
  }
}
