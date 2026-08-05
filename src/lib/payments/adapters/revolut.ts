import { createHmac, timingSafeEqual } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import type {
  PaymentProviderCapability,
  ProviderExecutionContext,
  ProviderPaymentMethod,
  ProviderPaymentResult,
  ProviderRefundResult,
  ProviderWebhookEvent,
} from "../provider-types"
import { assertMinorAmount, normalizePaymentCurrency } from "../provider-types"
import {
  assertStudioOwnedAccount,
  defaultProviderHttpClient,
  headerValue,
  isRecord,
  requireProviderCredential,
  type ProviderHttpClient,
} from "./http"

function requireObject(value: unknown, provider: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${provider} returned an invalid response`)
  return value
}

function requiredString(value: unknown, field: string, provider: string) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${provider} response is missing ${field}`)
  return value
}

function optionalString(value: unknown) {
  return typeof value === "string" && value ? value : null
}

function safeJson(raw: string, provider: string) {
  try { return requireObject(JSON.parse(raw), provider) } catch { throw new Error(`${provider} webhook payload is invalid`) }
}

export const REVOLUT_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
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
  "PAYMENT_RECONCILIATION",
])

function paymentStatus(value: unknown) {
  switch (typeof value === "string" ? value.toLowerCase() : "") {
    case "completed": return "SUCCEEDED" as const
    case "cancelled": return "CANCELED" as const
    case "failed": return "FAILED" as const
    case "pending": return "REQUIRES_ACTION" as const
    default: return "PROCESSING" as const
  }
}

function refundStatus(value: unknown) {
  switch (typeof value === "string" ? value.toLowerCase() : "") {
    case "completed": return "SUCCEEDED" as const
    case "cancelled": return "CANCELED" as const
    case "failed": return "FAILED" as const
    default: return "PROCESSING" as const
  }
}

function dateOrNull(value: unknown) {
  if (typeof value !== "string") return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function requiredMinorAmount(value: unknown) {
  if (typeof value !== "number") throw new Error("Revolut response is missing amount")
  return assertMinorAmount(value)
}

function orderResult(context: ProviderExecutionContext, raw: unknown): ProviderPaymentResult {
  const order = requireObject(raw, "Revolut")
  const merchantOrderData = isRecord(order.merchant_order_data) ? order.merchant_order_data : {}
  const metadata = isRecord(order.metadata) ? order.metadata : {}
  const payments = Array.isArray(order.payments) ? order.payments : []
  const latestPayment = payments.length ? requireObject(payments.at(-1), "Revolut") : {}
  const method = latestPayment.payment_method && typeof latestPayment.payment_method === "object"
    ? latestPayment.payment_method as Record<string, unknown>
    : {}
  return {
    provider: "REVOLUT",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: requiredString(order.id, "id", "Revolut"),
    providerChargeId: optionalString(latestPayment.id),
    status: paymentStatus(order.state),
    amountMinor: requiredMinorAmount(order.amount),
    currency: normalizePaymentCurrency(order.currency),
    failureCode: optionalString(latestPayment.decline_code),
    failureMessage: optionalString(latestPayment.failure_reason),
    customerId: order.customer && typeof order.customer === "object" ? optionalString((order.customer as Record<string, unknown>).id) : null,
    paymentMethodId: optionalString(method.id),
    requiresActionUrl: optionalString(order.checkout_url),
    providerCreatedAt: dateOrNull(order.created_at),
    rawReference: {
      state: optionalString(order.state),
      outstandingAmount: typeof order.outstanding_amount === "number" ? order.outstanding_amount : null,
      refundedAmount: typeof order.refunded_amount === "number" ? order.refunded_amount : null,
      localPaymentId:
        optionalString(merchantOrderData.reference) ||
        optionalString(order.merchant_order_ext_ref) ||
        optionalString(metadata.paymentId) ||
        optionalString(metadata.localPaymentId),
    },
  }
}

function refundedOrderResult(context: ProviderExecutionContext, raw: unknown): ProviderRefundResult {
  const order = requireObject(raw, "Revolut")
  const metadata = order.metadata && typeof order.metadata === "object" && !Array.isArray(order.metadata)
    ? order.metadata as Record<string, unknown>
    : {}
  return {
    provider: "REVOLUT",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: requiredString(order.id, "id", "Revolut"),
    providerPaymentId: requiredString(order.related_order_id, "related_order_id", "Revolut"),
    status: refundStatus(order.state),
    amountMinor: requiredMinorAmount(order.amount),
    currency: normalizePaymentCurrency(order.currency),
    providerCreatedAt: dateOrNull(order.created_at),
    rawReference: {
      state: optionalString(order.state),
      refundAttemptId: optionalString(metadata.refundAttemptId),
      refundIdempotencyKey: optionalString(metadata.refundIdempotencyKey),
    },
  }
}

function parseStoredMethodReference(value: string) {
  const [customerId, type, methodId, extra] = value.split(":")
  if (!customerId || !["card", "revolut_pay"].includes(type) || !methodId || extra) {
    throw new Error("Revolut saved payment method reference is invalid")
  }
  return { customerId, type, methodId }
}

export class RevolutPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "REVOLUT" as const
  readonly capabilities = REVOLUT_PROVIDER_CAPABILITIES
  readonly refundSettlementObservation = "RECONCILIATION" as const

  constructor(
    private readonly http: ProviderHttpClient = defaultProviderHttpClient,
    private readonly now: () => number = Date.now
  ) {}

  private baseUrl(context: ProviderExecutionContext) {
    return context.account.environment === "SANDBOX"
      ? "https://sandbox-merchant.revolut.com/api"
      : "https://merchant.revolut.com/api"
  }

  private headers(context: ProviderExecutionContext, idempotencyKey?: string) {
    return {
      Authorization: `Bearer ${requireProviderCredential(context, "Revolut", "apiKey")}`,
      "Content-Type": "application/json",
      "Revolut-Api-Version": "2026-04-20",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    }
  }

  private async request(context: ProviderExecutionContext, method: "GET" | "POST" | "DELETE", path: string, body?: unknown, idempotencyKey?: string) {
    const response = await this.http(`${this.baseUrl(context)}${path}`, {
      method,
      headers: this.headers(context, idempotencyKey),
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`Revolut request failed with HTTP ${response.status}`)
    if (!text) return {}
    try { return JSON.parse(text) as unknown } catch { throw new Error("Revolut returned invalid JSON") }
  }

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    // Merchant API does not expose a merchant-self resource. A minimal authenticated list
    // call proves that the key is live; the direct key itself defines the receiving account.
    await this.request(context, "GET", "/orders?limit=1")
    return {
      valid: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      merchantId: context.account.externalMerchantAccountId,
      businessName: null,
      country: null,
      defaultCurrency: null,
      problems: [],
      capabilities: [...this.capabilities],
    }
  }

  async createCheckoutSession(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (request.presentationPreference && !["AUTO", "HOSTED_REDIRECT"].includes(request.presentationPreference)) {
      throw new Error("Revolut adapter currently exposes its hosted checkout only")
    }
    if (request.savePaymentMethod && !request.customerId) {
      throw new Error("Revolut payment-method saving requires an attached customer")
    }
    const body: Record<string, unknown> = {
      amount: assertMinorAmount(request.amountMinor),
      currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      description: request.description,
      capture_mode: request.captureMode === "MANUAL" ? "manual" : "automatic",
      redirect_url: request.returnUrl,
      merchant_order_data: { reference: request.localPaymentId },
      metadata: request.metadata,
    }
    if (request.customerId) body.customer = { id: request.customerId }
    const order = requireObject(await this.request(context, "POST", "/orders", body, request.idempotencyKey), "Revolut")
    const result = orderResult(context, order)
    if (!result.requiresActionUrl) throw new Error("Revolut did not return a hosted checkout URL")
    return {
      provider: "REVOLUT" as const,
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: result.providerPaymentId,
      providerSessionId: result.providerPaymentId,
      status: result.status,
      presentation: { kind: "HOSTED_REDIRECT" as const, url: result.requiresActionUrl },
      expiresAt: null,
      rawReference: result.rawReference,
    }
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string) {
    return orderResult(context, await this.request(context, "GET", `/orders/${encodeURIComponent(providerPaymentId)}`))
  }

  async capturePayment(context: ProviderExecutionContext, providerPaymentId: string, amountMinor: number | null, idempotencyKey: string) {
    const raw = await this.request(context, "POST", `/orders/${encodeURIComponent(providerPaymentId)}/capture`, amountMinor === null ? {} : { amount: assertMinorAmount(amountMinor) }, idempotencyKey)
    return orderResult(context, raw)
  }

  async cancelPayment(context: ProviderExecutionContext, providerPaymentId: string, idempotencyKey: string) {
    const raw = await this.request(context, "POST", `/orders/${encodeURIComponent(providerPaymentId)}/cancel`, {}, idempotencyKey)
    return orderResult(context, raw)
  }

  async chargeSavedPaymentMethod(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (!request.paymentMethodId || !request.mandateId) {
      throw new Error("Revolut off-session charging requires a saved method and Current mandate")
    }
    const stored = parseStoredMethodReference(request.paymentMethodId)
    if (request.customerId && request.customerId !== stored.customerId) throw new Error("Revolut saved method customer mismatch")
    const order = requireObject(await this.request(context, "POST", "/orders", {
      amount: assertMinorAmount(request.amountMinor),
      currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      description: request.description,
      customer: { id: stored.customerId },
      capture_mode: request.captureMode === "MANUAL" ? "manual" : "automatic",
      merchant_order_data: { reference: request.localPaymentId },
      metadata: request.metadata,
    }, request.idempotencyKey), "Revolut")
    const orderId = requiredString(order.id, "id", "Revolut")
    await this.request(context, "POST", `/orders/${encodeURIComponent(orderId)}/payments`, {
      saved_payment_method: { type: stored.type, id: stored.methodId, initiator: "merchant" },
    }, `${request.idempotencyKey}:pay`)
    return this.retrievePayment(context, orderId)
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    const raw = await this.request(context, "POST", `/orders/${encodeURIComponent(request.providerPaymentId)}/refund`, {
      amount: assertMinorAmount(request.amountMinor),
      currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      description: request.reason || undefined,
      merchant_order_data: { reference: `${request.localPaymentId}:refund` },
      metadata: request.metadata,
    }, request.idempotencyKey)
    return refundedOrderResult(context, raw)
  }

  async createCustomer(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]) {
    const raw = requireObject(await this.request(context, "POST", "/customers", {
      email: request.email,
      full_name: [request.firstName, request.lastName].filter(Boolean).join(" ") || undefined,
      phone: request.phone || undefined,
      metadata: request.metadata,
    }, request.idempotencyKey), "Revolut")
    return { providerCustomerId: requiredString(raw.id, "id", "Revolut"), email: optionalString(raw.email) }
  }

  async listPaymentMethods(context: ProviderExecutionContext, providerCustomerId: string): Promise<ProviderPaymentMethod[]> {
    const raw = await this.request(context, "GET", `/customers/${encodeURIComponent(providerCustomerId)}/payment-methods`)
    const rows = Array.isArray(raw) ? raw : requireObject(raw, "Revolut").payment_methods
    if (!Array.isArray(rows)) throw new Error("Revolut returned an invalid payment method list")
    return rows.map((value) => {
      const method = requireObject(value, "Revolut")
      const id = requiredString(method.id, "payment method id", "Revolut")
      const type = requiredString(method.type, "payment method type", "Revolut")
      return {
        providerPaymentMethodId: `${providerCustomerId}:${type}:${id}`,
        providerCustomerId,
        type: type.toUpperCase(),
        brand: optionalString(method.brand),
        last4: optionalString(method.last_four),
        expiryMonth: typeof method.expiry_month === "number" ? method.expiry_month : null,
        expiryYear: typeof method.expiry_year === "number" ? method.expiry_year : null,
        reusable: method.saved_for === "merchant",
        status: "ACTIVE" as const,
      }
    })
  }

  async deletePaymentMethod(context: ProviderExecutionContext, providerPaymentMethodId: string) {
    const stored = parseStoredMethodReference(providerPaymentMethodId)
    await this.request(context, "DELETE", `/customers/${encodeURIComponent(stored.customerId)}/payment-methods/${encodeURIComponent(stored.methodId)}`)
  }

  async verifyAndNormalizeWebhook(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]): Promise<ProviderWebhookEvent[]> {
    const timestamp = headerValue(request.headers, "revolut-request-timestamp")
    const signatureHeader = headerValue(request.headers, "revolut-signature")
    if (!timestamp || !/^\d+$/.test(timestamp) || !signatureHeader) throw new Error("Revolut webhook signature headers are missing")
    if (Math.abs(this.now() - Number(timestamp)) > 5 * 60 * 1000) throw new Error("Revolut webhook timestamp is outside the allowed tolerance")
    const secret = requireProviderCredential(context, "Revolut", "webhookSecret")
    const expected = `v1=${createHmac("sha256", secret).update(`v1.${timestamp}.${request.rawBody}`).digest("hex")}`
    const valid = signatureHeader.split(",").map((part) => part.trim()).some((candidate) => {
      const left = Buffer.from(candidate)
      const right = Buffer.from(expected)
      return left.length === right.length && timingSafeEqual(left, right)
    })
    if (!valid) throw new Error("Revolut webhook signature is invalid")
    const payload = safeJson(request.rawBody, "Revolut")
    const eventType = requiredString(payload.event, "event", "Revolut")
    const orderId = optionalString(payload.order_id)
    const disputeId = optionalString(payload.dispute_id)
    const isDisputeEvent = eventType.startsWith("DISPUTE_")
    const resourceType: ProviderWebhookEvent["resourceType"] = eventType.startsWith("SUBSCRIPTION_")
      ? "SUBSCRIPTION"
      : eventType.startsWith("PAYOUT_")
        ? "PAYOUT"
        : isDisputeEvent
          ? disputeId && disputeId !== orderId
            ? "DISPUTE"
            : "UNKNOWN"
          : "PAYMENT"
    const resourceId = resourceType === "DISPUTE"
      ? disputeId
      : resourceType === "UNKNOWN"
        ? null
        : orderId || optionalString(payload.subscription_id) || optionalString(payload.payout_id)
    const providerEventResourceId = isDisputeEvent
      ? disputeId || createHmac("sha256", secret).update(request.rawBody).digest("hex")
      : resourceId || "unknown"
    return [{
      provider: "REVOLUT",
      accountScopeId: context.account.accountScopeId,
      providerEventId: `${eventType}:${providerEventResourceId}`,
      eventType,
      providerCreatedAt: new Date(Number(timestamp)),
      resourceType,
      resourceId,
      normalizedStatus: eventType,
      payload: {
        event: eventType,
        disputeId,
        orderId,
        merchantReference: optionalString(payload.merchant_order_ext_ref),
      },
    }]
  }

  async reconcile(context: ProviderExecutionContext, window: Parameters<NonNullable<PaymentProviderAdapter["reconcile"]>>[1]) {
    const query = new URLSearchParams({
      limit: String(Math.min(100, Math.max(1, window.limit || 100))),
      from_created_date: window.from.toISOString(),
      to_created_date: window.to.toISOString(),
    })
    if (window.cursor) query.set("page_token", window.cursor)
    const raw = await this.request(context, "GET", `/orders?${query}`)
    const page = Array.isArray(raw) ? { orders: raw } : requireObject(raw, "Revolut")
    const rows = Array.isArray(page.orders) ? page.orders : []
    const payments: ProviderPaymentResult[] = []
    const refunds: ProviderRefundResult[] = []
    for (const value of rows) {
      const order = requireObject(value, "Revolut")
      if (typeof order.type === "string" && order.type.toLowerCase() === "refund") refunds.push(refundedOrderResult(context, order))
      else payments.push(orderResult(context, order))
    }
    return { payments, refunds, nextCursor: optionalString(page.next_page_token) }
  }
}
