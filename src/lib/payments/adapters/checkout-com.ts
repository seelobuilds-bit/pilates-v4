import { createHash } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import {
  normalizePaymentCurrency,
  type PaymentProviderCapability,
  type ProviderExecutionContext,
  type ProviderPaymentMethod,
  type ProviderPaymentResult,
  type ProviderRefundResult,
  type ProviderWebhookEvent,
} from "../provider-types"
import {
  assertStudioOwnedAccount,
  assertPositiveMinorAmount,
  boundedIdempotencyKey,
  defaultProviderHttpClient,
  headerValue,
  isRecord,
  numberAt,
  parseProviderJson,
  recordAt,
  requireProviderCredential,
  safeDate,
  stringAt,
  verifyHmac,
  type ProviderHttpClient,
} from "./http"

export const CHECKOUT_COM_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "HOSTED_CHECKOUT",
  "PAYMENTS",
  "MANUAL_CAPTURE",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "WEBHOOKS",
])

function checkoutBaseUrl(context: ProviderExecutionContext) {
  const configured = context.account.publicConfig?.apiBaseUrl
  if (typeof configured === "string" && configured.trim()) {
    let url: URL
    try { url = new URL(configured) } catch { throw new Error("Checkout.com API base URL is invalid") }
    const sandboxSuffix = ".api.sandbox.checkout.com"
    const liveSuffix = ".api.checkout.com"
    const validHost = context.account.environment === "SANDBOX"
      ? url.hostname === "api.sandbox.checkout.com" || url.hostname.endsWith(sandboxSuffix)
      : url.hostname === "api.checkout.com" || url.hostname.endsWith(liveSuffix)
    if (url.protocol !== "https:" || !validHost || url.username || url.password || url.search || url.hash) {
      throw new Error("Checkout.com API base URL is not allowed")
    }
    return url.toString().replace(/\/$/, "")
  }
  return context.account.environment === "SANDBOX"
    ? "https://api.sandbox.checkout.com"
    : "https://api.checkout.com"
}

function processingChannelId(context: ProviderExecutionContext) {
  const value = context.account.externalMerchantAccountId.trim()
  if (!/^pc_[A-Za-z0-9_-]{20,}$/.test(value)) {
    throw new Error("Checkout.com Processing Channel ID is invalid")
  }
  return value
}

function checkoutHeaders(context: ProviderExecutionContext, idempotencyKey?: string) {
  return {
    Authorization: requireProviderCredential(context, "Checkout.com", "secretKey", "accessToken"),
    "Content-Type": "application/json",
    ...(idempotencyKey
      ? { "Cko-Idempotency-Key": boundedIdempotencyKey(idempotencyKey, 100) }
      : {}),
  }
}

async function checkoutRequest(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  method: string,
  path: string,
  body?: Record<string, unknown>,
  idempotencyKey?: string
) {
  const response = await http(`${checkoutBaseUrl(context)}${path}`, {
    method,
    headers: checkoutHeaders(context, idempotencyKey),
    body: body ? JSON.stringify(body) : undefined,
  })
  return parseProviderJson("Checkout.com", response, ["cko-request-id"])
}

function mapCheckoutPaymentStatus(status: string | null, approved?: boolean | null): ProviderPaymentResult["status"] {
  if (approved === false || status === "Declined") return "FAILED"
  switch (status) {
    case "Captured":
    case "Partially Captured":
    case "Partially Refunded":
    case "Refunded":
    case "Card Verified":
      return "SUCCEEDED"
    case "Voided":
    case "Canceled":
    case "Expired":
      return "CANCELED"
    case "Authorized":
    case "Pending":
      return "PROCESSING"
    default:
      return "PROCESSING"
  }
}

function checkoutPaymentResult(
  context: ProviderExecutionContext,
  payment: Record<string, unknown>
): ProviderPaymentResult {
  const id = stringAt(payment, "id")
  const amount = numberAt(payment, "amount")
  const currency = stringAt(payment, "currency")
  if (!id || amount === null || !currency) throw new Error("Checkout.com returned an incomplete payment")
  const approved = typeof payment.approved === "boolean" ? payment.approved : null
  const source = recordAt(payment, "source")
  const customer = recordAt(payment, "customer")
  return {
    provider: "CHECKOUT_COM",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: id,
    providerChargeId: stringAt(payment, "action_id") || id,
    status: mapCheckoutPaymentStatus(stringAt(payment, "status"), approved),
    amountMinor: amount,
    currency: normalizePaymentCurrency(currency),
    failureCode: stringAt(payment, "response_code"),
    failureMessage: stringAt(payment, "response_summary"),
    customerId: stringAt(customer, "id"),
    paymentMethodId: stringAt(source, "id"),
    requiresActionUrl: stringAt(payment, "_links", "redirect", "href"),
    providerCreatedAt: safeDate(stringAt(payment, "processed_on")),
    rawReference: {
      status: stringAt(payment, "status"),
      approved,
      reference: stringAt(payment, "reference"),
      processingChannelId: stringAt(payment, "processing_channel_id"),
      schemeId: stringAt(payment, "processing", "scheme_id"),
      schemeTransactionLinkIdentifier: stringAt(payment, "processing", "scheme_transaction_link_identifier"),
    },
  }
}

function merchantCountry(context: ProviderExecutionContext) {
  const value = context.account.publicConfig?.merchantCountry
  if (typeof value !== "string" || !/^[A-Za-z]{2}$/.test(value)) {
    throw new Error("Checkout.com merchantCountry public configuration is required for hosted checkout")
  }
  return value.toUpperCase()
}

function checkoutRefundResult(
  context: ProviderExecutionContext,
  request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1],
  actionId: string
): ProviderRefundResult {
  return {
    provider: "CHECKOUT_COM",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: actionId,
    providerPaymentId: request.providerPaymentId,
    status: "PROCESSING",
    amountMinor: request.amountMinor,
    currency: normalizePaymentCurrency(request.currency),
    providerCreatedAt: new Date(),
    rawReference: { actionId, asynchronous: true },
  }
}

function normalizeCheckoutWebhook(
  context: ProviderExecutionContext,
  event: Record<string, unknown>
): ProviderWebhookEvent {
  const type = stringAt(event, "type") || "unknown"
  const data = recordAt(event, "data") || {}
  const paymentId = stringAt(data, "id")
  const actionId = stringAt(data, "action_id")
  const refundEvent = type === "payment_refunded" ||
    type === "payment_refund_pending" ||
    type === "payment_refund_declined" ||
    type.startsWith("refund_")
  const id = refundEvent ? actionId : paymentId || actionId
  let resourceType: ProviderWebhookEvent["resourceType"] = "UNKNOWN"
  if (refundEvent) resourceType = "REFUND"
  else if (type.startsWith("payment_")) resourceType = "PAYMENT"
  else if (type.startsWith("dispute_")) resourceType = "DISPUTE"
  else if (type.startsWith("payout_")) resourceType = "PAYOUT"
  const normalizedStatus = type === "payment_refunded"
    ? "SUCCEEDED"
    : type === "payment_refund_declined"
      ? "FAILED"
      : type === "payment_refund_pending"
        ? "PROCESSING"
        : stringAt(data, "status") || type
  return {
    provider: "CHECKOUT_COM",
    accountScopeId: context.account.accountScopeId,
    providerEventId: stringAt(event, "id") || createHash("sha256").update(JSON.stringify(event)).digest("hex"),
    eventType: type,
    providerCreatedAt: safeDate(stringAt(event, "created_on")),
    resourceType,
    resourceId: id,
    normalizedStatus,
    payload: {
      id,
      actionId,
      providerPaymentId: paymentId,
      status: stringAt(data, "status"),
      amount: numberAt(data, "amount"),
      currency: stringAt(data, "currency"),
      reference: stringAt(data, "reference"),
      metadata: recordAt(data, "metadata") || {},
      processingChannelId: stringAt(data, "processing_channel_id"),
      customerId: stringAt(data, "customer", "id"),
      sourceId: stringAt(data, "source", "id"),
    },
  }
}

export class CheckoutComPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "CHECKOUT_COM" as const
  readonly capabilities = CHECKOUT_COM_PROVIDER_CAPABILITIES
  readonly refundSettlementObservation = "SIGNED_WEBHOOK" as const

  constructor(private readonly http: ProviderHttpClient = defaultProviderHttpClient) {}

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    const channel = processingChannelId(context)
    // Checkout.com does not expose a read-only processing-channel self endpoint for static
    // secret keys. An authenticated payment lookup proves the key is live (an empty reference
    // lookup may be returned as either an empty list or 404); channel ownership is then enforced
    // by every payment/HPP request through processing_channel_id.
    const response = await this.http(
      `${checkoutBaseUrl(context)}/payments?reference=current_account_validation&limit=1`,
      { method: "GET", headers: checkoutHeaders(context) }
    )
    if (response.status === 404) await response.text()
    else await parseProviderJson("Checkout.com", response, ["cko-request-id"])
    return {
      valid: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      merchantId: channel,
      businessName: null,
      country: typeof context.account.publicConfig?.merchantCountry === "string"
        ? context.account.publicConfig.merchantCountry
        : null,
      defaultCurrency: null,
      problems: [],
      capabilities: [...this.capabilities],
    }
  }

  async createCheckoutSession(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (request.presentationPreference && !["AUTO", "HOSTED_REDIRECT"].includes(request.presentationPreference)) {
      throw new Error("Checkout.com adapter currently exposes Hosted Payments Page only")
    }
    if (request.savePaymentMethod) {
      throw new Error(
        "Checkout.com Hosted Payments Page cannot establish a verified reusable payment method for an existing customer"
      )
    }
    const response = await checkoutRequest(this.http, context, "POST", "/hosted-payments", {
      amount: assertPositiveMinorAmount(request.amountMinor),
      currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      payment_type: "Regular",
      reference: request.localPaymentId.slice(0, 50),
      description: request.description.slice(0, 100),
      processing_channel_id: processingChannelId(context),
      billing: { address: { country: merchantCountry(context) } },
      success_url: request.returnUrl,
      cancel_url: request.cancelUrl || request.returnUrl,
      failure_url: request.cancelUrl || request.returnUrl,
      capture: request.captureMode !== "MANUAL",
      payment_method_configuration: {
        card: { store_payment_details: "disabled" },
      },
      metadata: request.metadata,
    }, request.idempotencyKey)
    const id = stringAt(response, "id")
    const redirect = stringAt(response, "_links", "redirect", "href")
    if (!id || !redirect) throw new Error("Checkout.com did not return a Hosted Payments Page")
    return {
      provider: "CHECKOUT_COM" as const,
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: id,
      providerSessionId: id,
      status: "REQUIRES_ACTION" as const,
      presentation: { kind: "HOSTED_REDIRECT" as const, url: redirect },
      expiresAt: null,
      rawReference: { hostedPaymentPageId: id },
    }
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string): Promise<ProviderPaymentResult> {
    if (providerPaymentId.startsWith("hpp_")) {
      const response = await checkoutRequest(this.http, context, "GET", `/hosted-payments/${encodeURIComponent(providerPaymentId)}`)
      const paymentId = stringAt(response, "payment_id") || stringAt(response, "payments", "0", "id")
      if (paymentId) return this.retrievePayment(context, paymentId)
      const amount = numberAt(response, "amount")
      const currency = stringAt(response, "currency")
      if (amount === null || !currency) throw new Error("Checkout.com Hosted Payments Page has not produced a payment")
      const status = stringAt(response, "status")
      return {
        provider: "CHECKOUT_COM",
        accountScopeId: context.account.accountScopeId,
        providerPaymentId,
        status: status === "Payment Complete" ? "PROCESSING" : status === "Expired" ? "CANCELED" : "REQUIRES_ACTION",
        amountMinor: amount,
        currency: normalizePaymentCurrency(currency),
        rawReference: { hostedPaymentPageStatus: status },
      }
    }
    const response = await checkoutRequest(this.http, context, "GET", `/payments/${encodeURIComponent(providerPaymentId)}`)
    return checkoutPaymentResult(context, response)
  }

  async capturePayment(context: ProviderExecutionContext, providerPaymentId: string, amountMinor: number | null, idempotencyKey: string) {
    const existing = await this.retrievePayment(context, providerPaymentId)
    if (existing.status === "SUCCEEDED") return existing
    const response = await checkoutRequest(this.http, context, "POST", `/payments/${encodeURIComponent(providerPaymentId)}/captures`, {
      ...(amountMinor === null ? {} : { amount: assertPositiveMinorAmount(amountMinor) }),
      reference: idempotencyKey.slice(0, 80),
    }, idempotencyKey)
    const actionId = stringAt(response, "action_id")
    if (!actionId) throw new Error("Checkout.com did not accept the capture")
    return { ...existing, status: "PROCESSING" as const, rawReference: { actionId, operation: "capture" } }
  }

  async cancelPayment(context: ProviderExecutionContext, providerPaymentId: string, idempotencyKey: string) {
    const existing = await this.retrievePayment(context, providerPaymentId)
    if (existing.status === "CANCELED") return existing
    const response = await checkoutRequest(this.http, context, "POST", `/payments/${encodeURIComponent(providerPaymentId)}/voids`, {
      reference: idempotencyKey.slice(0, 80),
    }, idempotencyKey)
    const actionId = stringAt(response, "action_id")
    if (!actionId) throw new Error("Checkout.com did not accept the void")
    return { ...existing, status: "PROCESSING" as const, rawReference: { actionId, operation: "void" } }
  }

  async chargeSavedPaymentMethod(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (!request.customerId || !request.paymentMethodId || !request.mandateId) {
      throw new Error("Checkout.com off-session charging requires a customer, source, and prior customer-initiated payment")
    }
    const response = await checkoutRequest(this.http, context, "POST", "/payments", {
      source: { type: "id", id: request.paymentMethodId },
      amount: assertPositiveMinorAmount(request.amountMinor),
      currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      payment_type: request.storedCredentialUsage === "RECURRING" ? "Recurring" : "Unscheduled",
      merchant_initiated: true,
      previous_payment_id: request.mandateId,
      reference: request.localPaymentId.slice(0, 80),
      description: request.description,
      processing_channel_id: processingChannelId(context),
      capture: request.captureMode !== "MANUAL",
      customer: { id: request.customerId },
      metadata: request.metadata,
    }, request.idempotencyKey)
    return checkoutPaymentResult(context, response)
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    const response = await checkoutRequest(this.http, context, "POST", `/payments/${encodeURIComponent(request.providerPaymentId)}/refunds`, {
      amount: assertPositiveMinorAmount(request.amountMinor),
      reference: request.localPaymentId.slice(0, 80),
      metadata: request.metadata,
    }, request.idempotencyKey)
    const actionId = stringAt(response, "action_id")
    if (!actionId) throw new Error("Checkout.com did not accept the refund")
    return checkoutRefundResult(context, request, actionId)
  }

  async createCustomer(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]) {
    const response = await checkoutRequest(this.http, context, "POST", "/customers", {
      email: request.email,
      name: [request.firstName, request.lastName].filter(Boolean).join(" ") || undefined,
      phone: request.phone ? { number: request.phone } : undefined,
      metadata: request.metadata,
    }, request.idempotencyKey)
    const id = stringAt(response, "id")
    if (!id) throw new Error("Checkout.com did not return the customer")
    return { providerCustomerId: id, email: stringAt(response, "email") || request.email }
  }

  async listPaymentMethods(context: ProviderExecutionContext, providerCustomerId: string): Promise<ProviderPaymentMethod[]> {
    const response = await checkoutRequest(this.http, context, "GET", `/customers/${encodeURIComponent(providerCustomerId)}`)
    const instruments = Array.isArray(response.instruments) ? response.instruments : []
    return instruments.flatMap((value) => {
      if (!isRecord(value)) return []
      const id = stringAt(value, "id")
      if (!id) return []
      const expired = value.expired === true
      return [{
        providerPaymentMethodId: id,
        providerCustomerId,
        type: stringAt(value, "type")?.toUpperCase() || "PAYMENT_METHOD",
        brand: stringAt(value, "scheme")?.toLowerCase() || null,
        last4: stringAt(value, "last4"),
        expiryMonth: numberAt(value, "expiry_month"),
        expiryYear: numberAt(value, "expiry_year"),
        reusable: !expired,
        status: expired ? "EXPIRED" as const : "ACTIVE" as const,
      }]
    })
  }

  async deletePaymentMethod(context: ProviderExecutionContext, providerPaymentMethodId: string) {
    await checkoutRequest(this.http, context, "DELETE", `/instruments/${encodeURIComponent(providerPaymentMethodId)}`)
  }

  async verifyAndNormalizeWebhook(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]) {
    const signature = headerValue(request.headers, "cko-signature")
    if (!signature || !/^[a-fA-F0-9]{64}$/.test(signature)) {
      throw new Error("Checkout.com webhook signature is missing or invalid")
    }
    const secret = requireProviderCredential(context, "Checkout.com", "webhookSecret")
    if (!verifyHmac("sha256", secret, request.rawBody, signature.toLowerCase(), "hex")) {
      throw new Error("Checkout.com webhook signature is invalid")
    }
    let payload: unknown
    try { payload = JSON.parse(request.rawBody) } catch { throw new Error("Checkout.com webhook payload is invalid") }
    if (!isRecord(payload)) throw new Error("Checkout.com webhook payload is invalid")
    const eventChannel = stringAt(payload, "data", "processing_channel_id")
    if (!eventChannel) {
      throw new Error("Checkout.com webhook is missing its processing channel")
    }
    if (eventChannel !== processingChannelId(context)) {
      throw new Error("Checkout.com webhook belongs to a different processing channel")
    }
    return [normalizeCheckoutWebhook(context, payload)]
  }
}
