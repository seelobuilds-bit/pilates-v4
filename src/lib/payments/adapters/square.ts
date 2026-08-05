import { createHash, createHmac } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import {
  normalizePaymentCurrency,
  type PaymentProviderCapability,
  type ProviderExecutionContext,
  type ProviderPaymentResult,
  type ProviderRefundResult,
  type ProviderWebhookEvent,
} from "../provider-types"
import {
  parseSquareOrderPaymentReference,
  squareOrderPaymentReference,
} from "../provider-payment-reference"
import {
  assertStudioOwnedAccount,
  assertPositiveMinorAmount,
  boundedIdempotencyKey,
  constantTimeEqual,
  defaultProviderHttpClient,
  headerValue,
  isRecord,
  numberAt,
  parseProviderJson,
  recordAt,
  requireProviderCredential,
  safeDate,
  stringAt,
  type ProviderHttpClient,
} from "./http"

const SQUARE_API_VERSION = "2026-07-15"

export const SQUARE_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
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

function squareBaseUrl(context: ProviderExecutionContext) {
  return context.account.environment === "SANDBOX"
    ? "https://connect.squareupsandbox.com"
    : "https://connect.squareup.com"
}

function squareHeaders(context: ProviderExecutionContext) {
  return {
    Authorization: `Bearer ${requireProviderCredential(context, "Square", "accessToken")}`,
    "Content-Type": "application/json",
    "Square-Version": SQUARE_API_VERSION,
  }
}

async function squareRequest(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  method: string,
  path: string,
  body?: Record<string, unknown>
) {
  const response = await http(`${squareBaseUrl(context)}${path}`, {
    method,
    headers: squareHeaders(context),
    body: body ? JSON.stringify(body) : undefined,
  })
  return parseProviderJson("Square", response, ["x-request-id"])
}

function mapSquarePaymentStatus(status: string | null): ProviderPaymentResult["status"] {
  switch (status) {
    case "COMPLETED":
      return "SUCCEEDED"
    case "FAILED":
      return "FAILED"
    case "CANCELED":
      return "CANCELED"
    case "APPROVED":
    case "PENDING":
      return "PROCESSING"
    default:
      return "REQUIRES_ACTION"
  }
}

function squarePaymentResult(
  context: ProviderExecutionContext,
  payment: Record<string, unknown>
): ProviderPaymentResult {
  const amount = numberAt(payment, "amount_money", "amount")
  const currency = stringAt(payment, "amount_money", "currency")
  const id = stringAt(payment, "id")
  if (!id || amount === null || !currency) throw new Error("Square returned an incomplete payment")
  const locationId = stringAt(payment, "location_id")
  if (!locationId || locationId !== requireSquareLocationId(context)) {
    throw new Error("Square payment belongs to a different location")
  }
  const cardDetails = recordAt(payment, "card_details")
  return {
    provider: "SQUARE",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: id,
    providerChargeId: id,
    status: mapSquarePaymentStatus(stringAt(payment, "status")),
    amountMinor: amount,
    currency: normalizePaymentCurrency(currency),
    failureCode: stringAt(cardDetails, "errors", "0", "code"),
    failureMessage: stringAt(cardDetails, "errors", "0", "detail"),
    receiptUrl: stringAt(payment, "receipt_url"),
    customerId: stringAt(payment, "customer_id"),
    paymentMethodId: stringAt(payment, "source_type") === "CARD"
      ? stringAt(cardDetails, "card", "id")
      : null,
    providerCreatedAt: safeDate(stringAt(payment, "created_at")),
    rawReference: {
      status: stringAt(payment, "status"),
      orderId: stringAt(payment, "order_id"),
      locationId,
      referenceId: stringAt(payment, "reference_id"),
    },
  }
}

function mapSquareRefundStatus(status: string | null): ProviderRefundResult["status"] {
  if (status === "COMPLETED") return "SUCCEEDED"
  if (status === "FAILED" || status === "REJECTED") return "FAILED"
  if (status === "CANCELED") return "CANCELED"
  return "PROCESSING"
}

function squareRefundResult(
  context: ProviderExecutionContext,
  refund: Record<string, unknown>
): ProviderRefundResult {
  const id = stringAt(refund, "id")
  const paymentId = stringAt(refund, "payment_id")
  const amount = numberAt(refund, "amount_money", "amount")
  const currency = stringAt(refund, "amount_money", "currency")
  if (!id || !paymentId || amount === null || !currency) {
    throw new Error("Square returned an incomplete refund")
  }
  return {
    provider: "SQUARE",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: id,
    providerPaymentId: paymentId,
    status: mapSquareRefundStatus(stringAt(refund, "status")),
    amountMinor: amount,
    currency: normalizePaymentCurrency(currency),
    failureCode: stringAt(refund, "processing_fee", "0", "type"),
    failureMessage: stringAt(refund, "reason"),
    providerCreatedAt: safeDate(stringAt(refund, "created_at")),
    rawReference: { status: stringAt(refund, "status"), locationId: stringAt(refund, "location_id") },
  }
}

function requireSquareLocationId(context: ProviderExecutionContext) {
  const id = context.account.externalMerchantAccountId.trim()
  if (!id) throw new Error("Square Location ID is not configured")
  return id
}

function squareWebhookNotificationUrl(context: ProviderExecutionContext) {
  const configuredBase = process.env.PAYMENT_PROVIDER_WEBHOOK_BASE_URL
  const persisted = context.account.publicConfig?.webhookNotificationUrl
  if (
    (typeof persisted !== "string" || !persisted.trim()) &&
    (typeof configuredBase !== "string" || !configuredBase.trim())
  ) {
    throw new Error("Square webhook notification URL is not configured")
  }
  let url: URL
  try {
    url =
      typeof persisted === "string" && persisted.trim()
        ? new URL(persisted)
        : new URL(
            `/api/payments/webhooks/SQUARE/${encodeURIComponent(context.account.providerAccountId)}`,
            configuredBase
          )
  } catch {
    throw new Error("Square webhook notification URL is invalid")
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error("Square webhook notification URL must be an HTTPS URL")
  }
  return url.toString()
}

function squareWebhookResource(event: Record<string, unknown>) {
  const object = recordAt(event, "data", "object") || {}
  return recordAt(object, "payment") ||
    recordAt(object, "refund") ||
    recordAt(object, "card") ||
    recordAt(object, "subscription") ||
    recordAt(object, "invoice") ||
    recordAt(object, "dispute") ||
    object
}

function normalizeSquareWebhook(
  context: ProviderExecutionContext,
  event: Record<string, unknown>
): ProviderWebhookEvent {
  const type = stringAt(event, "type") || "unknown"
  const resource = squareWebhookResource(event)
  const resourceId = stringAt(resource, "id")
  let resourceType: ProviderWebhookEvent["resourceType"] = "UNKNOWN"
  if (type.startsWith("payment.")) resourceType = "PAYMENT"
  else if (type.startsWith("refund.")) resourceType = "REFUND"
  else if (type.startsWith("card.")) resourceType = "PAYMENT_METHOD"
  else if (type.startsWith("subscription.") || type.startsWith("invoice.")) resourceType = "SUBSCRIPTION"
  else if (type.startsWith("dispute.")) resourceType = "DISPUTE"

  return {
    provider: "SQUARE",
    accountScopeId: context.account.accountScopeId,
    providerEventId: stringAt(event, "event_id") || createHash("sha256").update(JSON.stringify(event)).digest("hex"),
    eventType: type,
    providerCreatedAt: safeDate(stringAt(event, "created_at")),
    resourceType,
    resourceId,
    normalizedStatus: stringAt(resource, "status"),
    payload: {
      id: resourceId,
      status: stringAt(resource, "status"),
      amount: numberAt(resource, "amount_money", "amount"),
      currency: stringAt(resource, "amount_money", "currency"),
      providerPaymentId: stringAt(resource, "payment_id"),
      orderId: stringAt(resource, "order_id"),
      customerId: stringAt(resource, "customer_id"),
      locationId: stringAt(resource, "location_id"),
      referenceId: stringAt(resource, "reference_id"),
    },
  }
}

function encodeSquareCursor(paymentCursor: string | null, refundCursor: string | null) {
  if (!paymentCursor && !refundCursor) return null
  return Buffer.from(JSON.stringify({ paymentCursor, refundCursor }), "utf8").toString("base64url")
}

function decodeSquareCursor(cursor: string | null | undefined) {
  if (!cursor) return { paymentCursor: null as string | null, refundCursor: null as string | null }
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"))
    if (!isRecord(value)) throw new Error()
    return {
      paymentCursor: typeof value.paymentCursor === "string" ? value.paymentCursor : null,
      refundCursor: typeof value.refundCursor === "string" ? value.refundCursor : null,
    }
  } catch {
    throw new Error("Square reconciliation cursor is invalid")
  }
}

export class SquarePaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "SQUARE" as const
  readonly capabilities = SQUARE_PROVIDER_CAPABILITIES
  readonly refundSettlementObservation = "RECONCILIATION" as const

  constructor(private readonly http: ProviderHttpClient = defaultProviderHttpClient) {}

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    const locationId = requireSquareLocationId(context)
    const response = await squareRequest(this.http, context, "GET", `/v2/locations/${encodeURIComponent(locationId)}`)
    const location = recordAt(response, "location")
    if (!location || stringAt(location, "id") !== locationId) {
      throw new Error("Square credential does not expose the configured Location ID")
    }
    const active = stringAt(location, "status") === "ACTIVE"
    const capabilities = Array.isArray(location.capabilities)
      ? location.capabilities.filter((value): value is string => typeof value === "string")
      : []
    const chargesEnabled = active && capabilities.includes("CREDIT_CARD_PROCESSING")
    const problems: string[] = []
    if (!active) problems.push("Square location is not active")
    if (!chargesEnabled) problems.push("Square credit card processing is not enabled for this location")
    return {
      valid: active,
      chargesEnabled,
      // Square exposes card-processing readiness at location scope, but not a separate payout flag.
      payoutsEnabled: chargesEnabled,
      merchantId: locationId,
      businessName: stringAt(location, "business_name") || stringAt(location, "name"),
      country: stringAt(location, "country"),
      defaultCurrency: stringAt(location, "currency")?.toLowerCase() || null,
      problems,
      capabilities: chargesEnabled ? [...this.capabilities] : [],
    }
  }

  async createCheckoutSession(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (request.captureMode === "MANUAL") {
      throw new Error("Square hosted checkout does not expose delayed capture")
    }
    if (request.savePaymentMethod) {
      throw new Error("Square hosted checkout cannot establish a reusable card mandate")
    }
    const currency = normalizePaymentCurrency(request.currency).toUpperCase()
    const response = await squareRequest(this.http, context, "POST", "/v2/online-checkout/payment-links", {
      idempotency_key: boundedIdempotencyKey(request.idempotencyKey, 192),
      description: request.description,
      quick_pay: {
        name: request.description,
        price_money: { amount: assertPositiveMinorAmount(request.amountMinor), currency },
        location_id: requireSquareLocationId(context),
      },
      checkout_options: { redirect_url: request.returnUrl },
      payment_note: request.localPaymentId,
    })
    const paymentLink = recordAt(response, "payment_link")
    const linkId = stringAt(paymentLink, "id")
    const orderId = stringAt(paymentLink, "order_id")
    const url = stringAt(paymentLink, "url") || stringAt(paymentLink, "long_url")
    if (!linkId || !orderId || !url) throw new Error("Square did not return a complete payment link")
    const orderReference = squareOrderPaymentReference(orderId)
    if (!orderReference) throw new Error("Square returned an invalid order reference")
    return {
      provider: "SQUARE" as const,
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: orderReference,
      providerSessionId: linkId,
      status: "REQUIRES_ACTION" as const,
      presentation: { kind: "HOSTED_REDIRECT" as const, url },
      expiresAt: null,
      rawReference: { orderId, paymentLinkId: linkId },
    }
  }

  async retrievePayment(
    context: ProviderExecutionContext,
    providerPaymentId: string
  ): Promise<ProviderPaymentResult> {
    if (providerPaymentId.startsWith("sq-order:")) {
      const orderId = parseSquareOrderPaymentReference(providerPaymentId)
      if (!orderId) throw new Error("Square order payment reference is invalid")
      const orderResponse = await squareRequest(this.http, context, "GET", `/v2/orders/${encodeURIComponent(orderId)}`)
      const order = recordAt(orderResponse, "order")
      if (!order || stringAt(order, "id") !== orderId) {
        throw new Error("Square returned a different order")
      }
      const orderLocationId = stringAt(order, "location_id")
      if (!orderLocationId || orderLocationId !== requireSquareLocationId(context)) {
        throw new Error("Square order belongs to a different location")
      }
      const tenders = order && Array.isArray(order.tenders) ? order.tenders : []
      const paymentIds = [...new Set(
        tenders
          .map((value) => stringAt(value, "payment_id"))
          .filter((value): value is string => Boolean(value))
      )]
      if (paymentIds.length > 1) {
        throw new Error("Square order produced more than one payment")
      }
      const paymentId = paymentIds[0]
      if (paymentId) {
        const result = await this.retrievePayment(context, paymentId)
        if (!result.rawReference ||
          squareOrderPaymentReference(result.rawReference.orderId) !== providerPaymentId) {
          throw new Error("Square payment belongs to a different order")
        }
        return result
      }
      const amount = numberAt(order, "total_money", "amount")
      const currency = stringAt(order, "total_money", "currency")
      if (amount === null || !currency) throw new Error("Square order has not produced a payment")
      return {
        provider: "SQUARE" as const,
        accountScopeId: context.account.accountScopeId,
        providerPaymentId,
        status: "REQUIRES_ACTION" as const,
        amountMinor: amount,
        currency: normalizePaymentCurrency(currency),
        rawReference: { orderId, state: stringAt(order, "state") },
      }
    }
    const response = await squareRequest(this.http, context, "GET", `/v2/payments/${encodeURIComponent(providerPaymentId)}`)
    const payment = recordAt(response, "payment")
    if (!payment) throw new Error("Square did not return the payment")
    const result = squarePaymentResult(context, payment)
    if (result.providerPaymentId !== providerPaymentId) {
      throw new Error("Square returned a different payment")
    }
    return result
  }

  async capturePayment(context: ProviderExecutionContext, providerPaymentId: string, amountMinor: number | null) {
    if (amountMinor !== null) throw new Error("Square does not support changing the amount during completion")
    const response = await squareRequest(this.http, context, "POST", `/v2/payments/${encodeURIComponent(providerPaymentId)}/complete`, {})
    const payment = recordAt(response, "payment")
    if (!payment) throw new Error("Square did not return the completed payment")
    return squarePaymentResult(context, payment)
  }

  async cancelPayment(context: ProviderExecutionContext, providerPaymentId: string) {
    const response = await squareRequest(this.http, context, "POST", `/v2/payments/${encodeURIComponent(providerPaymentId)}/cancel`, {})
    const payment = recordAt(response, "payment")
    if (!payment) throw new Error("Square did not return the canceled payment")
    return squarePaymentResult(context, payment)
  }

  async chargeSavedPaymentMethod(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (!request.customerId || !request.paymentMethodId || !request.mandateId) {
      throw new Error("Square off-session charging requires a customer, card, and Current mandate")
    }
    const response = await squareRequest(this.http, context, "POST", "/v2/payments", {
      source_id: request.paymentMethodId,
      idempotency_key: boundedIdempotencyKey(request.idempotencyKey, 45),
      amount_money: {
        amount: assertPositiveMinorAmount(request.amountMinor),
        currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      },
      autocomplete: request.captureMode !== "MANUAL",
      customer_id: request.customerId,
      location_id: requireSquareLocationId(context),
      reference_id: request.localPaymentId.slice(0, 40),
      note: request.description.slice(0, 500),
    })
    const payment = recordAt(response, "payment")
    if (!payment) throw new Error("Square did not return the payment")
    return squarePaymentResult(context, payment)
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    const response = await squareRequest(this.http, context, "POST", "/v2/refunds", {
      idempotency_key: boundedIdempotencyKey(request.idempotencyKey, 45),
      amount_money: {
        amount: assertPositiveMinorAmount(request.amountMinor),
        currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      },
      payment_id: request.providerPaymentId,
      reason: request.reason?.slice(0, 192) || undefined,
    })
    const refund = recordAt(response, "refund")
    if (!refund) throw new Error("Square did not return the refund")
    return squareRefundResult(context, refund)
  }

  async retrieveRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["retrieveRefund"]>>[1]
  ) {
    const response = await squareRequest(
      this.http,
      context,
      "GET",
      `/v2/refunds/${encodeURIComponent(request.providerRefundId)}`
    )
    const refund = recordAt(response, "refund")
    if (!refund) throw new Error("Square did not return the refund")
    const locationId = stringAt(refund, "location_id")
    if (!locationId || locationId !== requireSquareLocationId(context)) {
      throw new Error("Square refund belongs to a different location")
    }
    return squareRefundResult(context, refund)
  }

  async createCustomer(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]) {
    const response = await squareRequest(this.http, context, "POST", "/v2/customers", {
      idempotency_key: boundedIdempotencyKey(request.idempotencyKey, 45),
      reference_id: request.localClientId,
      email_address: request.email,
      given_name: request.firstName || undefined,
      family_name: request.lastName || undefined,
      phone_number: request.phone || undefined,
    })
    const customer = recordAt(response, "customer")
    const id = stringAt(customer, "id")
    if (!id) throw new Error("Square did not return the customer")
    return { providerCustomerId: id, email: stringAt(customer, "email_address") }
  }

  async listPaymentMethods(context: ProviderExecutionContext, providerCustomerId: string) {
    const query = new URLSearchParams({ customer_id: providerCustomerId }).toString()
    const response = await squareRequest(this.http, context, "GET", `/v2/cards?${query}`)
    const cards = Array.isArray(response.cards) ? response.cards : []
    return cards.flatMap((value) => {
      if (!isRecord(value) || !stringAt(value, "id")) return []
      const enabled = value.enabled !== false
      return [{
        providerPaymentMethodId: stringAt(value, "id")!,
        providerCustomerId: stringAt(value, "customer_id") || providerCustomerId,
        type: "CARD",
        brand: stringAt(value, "card_brand")?.toLowerCase() || null,
        last4: stringAt(value, "last_4"),
        expiryMonth: numberAt(value, "exp_month"),
        expiryYear: numberAt(value, "exp_year"),
        reusable: enabled,
        status: enabled ? "ACTIVE" as const : "INACTIVE" as const,
      }]
    })
  }

  async deletePaymentMethod(context: ProviderExecutionContext, providerPaymentMethodId: string) {
    await squareRequest(this.http, context, "POST", `/v2/cards/${encodeURIComponent(providerPaymentMethodId)}/disable`, {})
  }

  async verifyAndNormalizeWebhook(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]) {
    const signature = headerValue(request.headers, "x-square-hmacsha256-signature")
    if (!signature) throw new Error("Square webhook signature is missing")
    const secret = requireProviderCredential(context, "Square", "webhookSecret")
    const expected = createHmac("sha256", secret)
      .update(`${squareWebhookNotificationUrl(context)}${request.rawBody}`, "utf8")
      .digest("base64")
    if (!constantTimeEqual(signature, expected)) throw new Error("Square webhook signature is invalid")
    let payload: unknown
    try { payload = JSON.parse(request.rawBody) } catch { throw new Error("Square webhook payload is invalid") }
    if (!isRecord(payload)) throw new Error("Square webhook payload is invalid")
    const locationId = stringAt(squareWebhookResource(payload), "location_id")
    if (!locationId) {
      throw new Error("Square webhook is missing its location")
    }
    if (locationId !== requireSquareLocationId(context)) {
      throw new Error("Square webhook belongs to a different location")
    }
    return [normalizeSquareWebhook(context, payload)]
  }

  async reconcile(context: ProviderExecutionContext, window: Parameters<NonNullable<PaymentProviderAdapter["reconcile"]>>[1]) {
    const limit = Math.min(Math.max(window.limit || 100, 1), 100)
    const cursor = decodeSquareCursor(window.cursor)
    const common = {
      begin_time: window.from.toISOString(),
      end_time: window.to.toISOString(),
      limit: String(limit),
      location_id: requireSquareLocationId(context),
    }
    const paymentQuery = new URLSearchParams({ ...common, ...(cursor.paymentCursor ? { cursor: cursor.paymentCursor } : {}) })
    const refundQuery = new URLSearchParams({ ...common, ...(cursor.refundCursor ? { cursor: cursor.refundCursor } : {}) })
    const [paymentResponse, refundResponse] = await Promise.all([
      squareRequest(this.http, context, "GET", `/v2/payments?${paymentQuery}`),
      squareRequest(this.http, context, "GET", `/v2/refunds?${refundQuery}`),
    ])
    const payments = (Array.isArray(paymentResponse.payments) ? paymentResponse.payments : [])
      .filter(isRecord).map((payment) => squarePaymentResult(context, payment))
    const refunds = (Array.isArray(refundResponse.refunds) ? refundResponse.refunds : [])
      .filter(isRecord).map((refund) => squareRefundResult(context, refund))
    return {
      payments,
      refunds,
      nextCursor: encodeSquareCursor(
        typeof paymentResponse.cursor === "string" ? paymentResponse.cursor : null,
        typeof refundResponse.cursor === "string" ? refundResponse.cursor : null
      ),
    }
  }
}
