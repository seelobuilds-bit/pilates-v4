import { createHash, createHmac } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import { DefinitiveProviderPaymentFailure } from "../provider-errors"
import {
  fingerprintProviderSetupMetadata,
  normalizePaymentCurrency,
  type PaymentProviderCapability,
  type ProviderExecutionContext,
  type ProviderPaymentResult,
  type ProviderPaymentMethod,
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
  isDefinitivePaymentHttpFailure,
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
  "EMBEDDED_CHECKOUT",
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

function squarePendingPaymentLinkResult(
  context: ProviderExecutionContext,
  paymentLink: Record<string, unknown>,
  order: Record<string, unknown>
): ProviderPaymentResult | null {
  const paymentLinkId = stringAt(paymentLink, "id")
  const orderId = stringAt(paymentLink, "order_id")
  const localPaymentId = stringAt(paymentLink, "payment_note")
  const checkoutUrl = stringAt(paymentLink, "url") || stringAt(paymentLink, "long_url")
  if (!paymentLinkId || !orderId || !localPaymentId || !checkoutUrl) return null
  if (stringAt(order, "id") !== orderId) {
    throw new Error("Square payment link returned a different order")
  }
  const locationId = stringAt(order, "location_id")
  if (!locationId || locationId !== requireSquareLocationId(context)) {
    throw new Error("Square payment link belongs to a different location")
  }
  const tenders = Array.isArray(order.tenders) ? order.tenders : []
  // Once an order has a tender, the Payments API is the canonical source and
  // carries CURRENT's exact reference_id. Do not emit both representations.
  if (tenders.some((value) => isRecord(value) && stringAt(value, "payment_id"))) {
    return null
  }
  const amount = numberAt(order, "total_money", "amount")
  const currency = stringAt(order, "total_money", "currency")
  if (amount === null || !currency) {
    throw new Error("Square payment link order is missing its total")
  }
  const state = stringAt(order, "state")
  const status: ProviderPaymentResult["status"] =
    state === "CANCELED"
      ? "CANCELED"
      : state === "OPEN"
        ? "REQUIRES_ACTION"
        : "PROCESSING"
  return {
    provider: "SQUARE",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: squareOrderPaymentReference(orderId)!,
    status,
    amountMinor: amount,
    currency: normalizePaymentCurrency(currency),
    requiresActionUrl: status === "REQUIRES_ACTION" ? checkoutUrl : null,
    providerCreatedAt: safeDate(stringAt(paymentLink, "created_at")),
    rawReference: {
      orderId,
      paymentLinkId,
      localPaymentId,
      locationId,
      state,
    },
  }
}

function mapSquareRefundStatus(status: string | null): ProviderRefundResult["status"] {
  if (status === "COMPLETED") return "SUCCEEDED"
  if (status === "FAILED" || status === "REJECTED") return "FAILED"
  if (status === "CANCELED") return "CANCELED"
  return "PROCESSING"
}

const SQUARE_REFUND_ATTEMPT_PREFIX = "[CURRENT_REFUND:"

function squareRefundReason(refundAttemptId: string, reason?: string | null) {
  const attemptId = refundAttemptId.trim()
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(attemptId)) {
    throw new Error("Square refund requires a valid immutable refund attempt id")
  }
  const marker = `${SQUARE_REFUND_ATTEMPT_PREFIX}${attemptId}]`
  const suffix = reason?.trim() ? ` ${reason.trim()}` : ""
  return `${marker}${suffix}`.slice(0, 192)
}

function parseSquareRefundReason(value: string | null) {
  if (!value?.startsWith(SQUARE_REFUND_ATTEMPT_PREFIX)) {
    return { refundAttemptId: null, reason: value }
  }
  const end = value.indexOf("]", SQUARE_REFUND_ATTEMPT_PREFIX.length)
  if (end < 0) return { refundAttemptId: null, reason: value }
  const refundAttemptId = value.slice(SQUARE_REFUND_ATTEMPT_PREFIX.length, end)
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(refundAttemptId)) {
    return { refundAttemptId: null, reason: value }
  }
  return {
    refundAttemptId,
    reason: value.slice(end + 1).trim() || null,
  }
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
  const parsedReason = parseSquareRefundReason(stringAt(refund, "reason"))
  return {
    provider: "SQUARE",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: id,
    providerPaymentId: paymentId,
    status: mapSquareRefundStatus(stringAt(refund, "status")),
    amountMinor: amount,
    currency: normalizePaymentCurrency(currency),
    failureCode: stringAt(refund, "processing_fee", "0", "type"),
    failureMessage: parsedReason.reason,
    providerCreatedAt: safeDate(stringAt(refund, "created_at")),
    rawReference: {
      status: stringAt(refund, "status"),
      locationId: stringAt(refund, "location_id"),
      refundAttemptId: parsedReason.refundAttemptId,
    },
  }
}

function requireSquareLocationId(context: ProviderExecutionContext) {
  const id = context.account.externalMerchantAccountId.trim()
  if (!id) throw new Error("Square Location ID is not configured")
  return id
}

function requireSquareApplicationId(context: ProviderExecutionContext) {
  const value = context.account.publicConfig?.applicationId
  if (
    typeof value !== "string" ||
    !/^(?:sandbox-)?sq0id[bp]-[A-Za-z0-9_-]+$/.test(value)
  ) {
    throw new Error("Square Application ID is not configured")
  }
  return value
}

function squareMerchantCountry(context: ProviderExecutionContext) {
  const value = context.account.publicConfig?.merchantCountry
  return typeof value === "string" && /^[A-Za-z]{2}$/.test(value.trim())
    ? value.trim().toUpperCase()
    : null
}

function squareBrowserConfirmation(value: string) {
  let sourceId = value
  let verificationToken: string | null = null
  if (value.trimStart().startsWith("{")) {
    let parsed: unknown
    try {
      parsed = JSON.parse(value)
    } catch {
      throw new Error("Square payment token is invalid")
    }
    if (
      !isRecord(parsed) ||
      parsed.version !== 1 ||
      typeof parsed.sourceId !== "string" ||
      (parsed.verificationToken !== undefined &&
        typeof parsed.verificationToken !== "string") ||
      Object.keys(parsed).some(
        (key) => !["version", "sourceId", "verificationToken"].includes(key)
      )
    ) {
      throw new Error("Square payment token is invalid")
    }
    sourceId = parsed.sourceId
    verificationToken = parsed.verificationToken || null
  }
  const validOpaqueToken = (token: string) =>
    token.length > 0 && token.length <= 16_384 && !/[\r\n\0]/.test(token)
  if (!validOpaqueToken(sourceId) ||
      (verificationToken !== null && !validOpaqueToken(verificationToken))) {
    throw new Error("Square payment token is invalid")
  }
  return { sourceId, verificationToken }
}

function squareSetupMetadata(
  request: Parameters<NonNullable<PaymentProviderAdapter["createPaymentMethodSetup"]>>[1]
) {
  const metadata = {
    ...request.metadata,
    localClientId: request.localClientId,
    usage: request.usage,
    consentVersion: String(request.consentVersion),
    consentTextHash: request.consentTextHash,
  }
  return {
    metadata,
    setupFingerprint: `setup_${createHash("sha256")
      .update(fingerprintProviderSetupMetadata(metadata))
      .digest("hex")}`,
  }
}

function squareCardMethod(
  card: Record<string, unknown>,
  expectedCustomerId?: string
): ProviderPaymentMethod {
  const id = stringAt(card, "id")
  const customerId = stringAt(card, "customer_id")
  if (!id || !customerId || (expectedCustomerId && customerId !== expectedCustomerId)) {
    throw new Error("Square returned a card for a different customer")
  }
  const enabled = card.enabled !== false
  return {
    providerPaymentMethodId: id,
    providerCustomerId: customerId,
    type: "CARD",
    brand: stringAt(card, "card_brand")?.toLowerCase() || null,
    last4: stringAt(card, "last_4"),
    expiryMonth: numberAt(card, "exp_month"),
    expiryYear: numberAt(card, "exp_year"),
    reusable: enabled,
    customerInitiatedReusable: enabled,
    status: enabled ? "ACTIVE" : "INACTIVE",
  }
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

  const refundReason = resourceType === "REFUND"
    ? parseSquareRefundReason(stringAt(resource, "reason"))
    : { refundAttemptId: null, reason: null }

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
      refundAttemptId: refundReason.refundAttemptId,
    },
  }
}

function encodeSquareCursor(
  paymentCursor: string | null,
  refundCursor: string | null,
  paymentLinkCursor: string | null
) {
  if (!paymentCursor && !refundCursor && !paymentLinkCursor) return null
  return Buffer.from(
    JSON.stringify({ paymentCursor, refundCursor, paymentLinkCursor }),
    "utf8"
  ).toString("base64url")
}

function decodeSquareCursor(cursor: string | null | undefined) {
  if (!cursor) return {
    paymentCursor: null as string | null,
    refundCursor: null as string | null,
    paymentLinkCursor: null as string | null,
  }
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"))
    if (!isRecord(value)) throw new Error()
    return {
      paymentCursor: typeof value.paymentCursor === "string" ? value.paymentCursor : null,
      refundCursor: typeof value.refundCursor === "string" ? value.refundCursor : null,
      paymentLinkCursor:
        typeof value.paymentLinkCursor === "string"
          ? value.paymentLinkCursor
          : null,
    }
  } catch {
    throw new Error("Square reconciliation cursor is invalid")
  }
}

export class SquarePaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "SQUARE" as const
  readonly capabilities = SQUARE_PROVIDER_CAPABILITIES
  readonly refundSettlementObservation = "RECONCILIATION" as const
  readonly embeddedCheckoutCanSaveCustomerPaymentMethod = true as const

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
      payoutsEnabled: null,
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
    if (request.savePaymentMethod && request.presentationPreference !== "EMBEDDED_WEB") {
      throw new Error("Square hosted checkout cannot establish a reusable card mandate")
    }
    const currency = normalizePaymentCurrency(request.currency).toUpperCase()
    if (request.presentationPreference === "NATIVE_SDK") {
      throw new Error("Square native checkout is not enabled in this web adapter")
    }
    const useEmbedded = request.presentationPreference === "EMBEDDED_WEB"
    if (useEmbedded) {
      // A Payment Link owns the order that it creates. Reusing that order in a
      // separate Web Payments SDK / CreatePayment flow can make Square approve
      // and immediately void the card as an invalid-order fail-safe. Embedded
      // checkout therefore gets its own Orders API order; hosted checkout keeps
      // using Payment Links. The two presentations must never share one order.
      const response = await squareRequest(this.http, context, "POST", "/v2/orders", {
        idempotency_key: boundedIdempotencyKey(`${request.idempotencyKey}:embedded-order`, 192),
        order: {
          location_id: requireSquareLocationId(context),
          reference_id: request.localPaymentId.slice(0, 40),
          line_items: [{
            name: request.description.slice(0, 255),
            quantity: "1",
            base_price_money: {
              amount: assertPositiveMinorAmount(request.amountMinor),
              currency,
            },
          }],
        },
      })
      const order = recordAt(response, "order")
      const orderId = stringAt(order, "id")
      const locationId = stringAt(order, "location_id")
      const amount = numberAt(order, "total_money", "amount")
      const orderCurrency = stringAt(order, "total_money", "currency")
      if (
        !orderId ||
        locationId !== requireSquareLocationId(context) ||
        amount !== request.amountMinor ||
        normalizePaymentCurrency(orderCurrency || "") !== normalizePaymentCurrency(currency)
      ) {
        throw new Error("Square did not return the exact embedded checkout order")
      }
      const orderReference = squareOrderPaymentReference(orderId)
      if (!orderReference) throw new Error("Square returned an invalid order reference")
      return {
        provider: "SQUARE" as const,
        accountScopeId: context.account.accountScopeId,
        providerPaymentId: orderReference,
        providerSessionId: orderId,
        status: "REQUIRES_ACTION" as const,
        presentation: {
          kind: "EMBEDDED_WEB" as const,
          sdk: "SQUARE" as const,
          clientSecret: orderReference,
          publicKey: requireSquareApplicationId(context),
          sessionId: orderReference,
          providerConfig: {
            locationId: requireSquareLocationId(context),
            currency,
            amountMinor: request.amountMinor,
            merchantCountry: squareMerchantCountry(context),
            environment: context.account.environment,
            savePaymentMethodFor:
              request.savePaymentMethodFor === "CUSTOMER"
                ? "customer"
                : request.savePaymentMethodFor === "MERCHANT"
                  ? "merchant"
                  : null,
          },
          fallbackUrl: null,
        },
        expiresAt: null,
        rawReference: { orderId },
      }
    }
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

  async completeEmbeddedCheckout(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    providerConfirmationToken: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    const orderId = parseSquareOrderPaymentReference(providerPaymentId)
    if (!orderId) throw new Error("Square embedded checkout order is invalid")
    if (providerConfirmationToken.length > 16_384) {
      throw new Error("Square payment token is invalid")
    }
    const confirmation = squareBrowserConfirmation(providerConfirmationToken)
    let response: Record<string, unknown>
    try {
      response = await squareRequest(this.http, context, "POST", "/v2/payments", {
        source_id: confirmation.sourceId,
        verification_token: confirmation.verificationToken || undefined,
        // A definitively declined browser token may be replaced by a new one.
        // Hashing the opaque token gives each deliberate card attempt a stable
        // key without storing or exposing that token. Ambiguous outcomes are
        // held for reconciliation by the checkout service and are not retried.
        idempotency_key: createHash("sha256")
          .update(
            `square-embedded\0${request.idempotencyKey}\0${confirmation.sourceId}\0${confirmation.verificationToken || ""}`
          )
          .digest("hex")
          .slice(0, 45),
        amount_money: {
          amount: assertPositiveMinorAmount(request.amountMinor),
          currency: normalizePaymentCurrency(request.currency).toUpperCase(),
        },
        autocomplete: request.captureMode !== "MANUAL",
        order_id: orderId,
        customer_id: request.customerId || undefined,
        location_id: requireSquareLocationId(context),
        reference_id: request.localPaymentId.slice(0, 40),
        note: request.description.slice(0, 500),
      })
    } catch (error) {
      if (isDefinitivePaymentHttpFailure(error)) {
        const failedPayment = recordAt(error.payload, "payment")
        if (failedPayment) return squarePaymentResult(context, failedPayment)
        const code = stringAt(error.payload, "errors", "0", "code")
        const detail = stringAt(error.payload, "errors", "0", "detail")
        throw new DefinitiveProviderPaymentFailure(
          "SQUARE",
          code || "CARD_DECLINED",
          detail || "Square declined this card.",
          error.requestId
        )
      }
      throw error
    }
    const payment = recordAt(response, "payment")
    if (!payment) throw new Error("Square did not return the embedded payment")
    let result = squarePaymentResult(context, payment)
    if (squareOrderPaymentReference(result.rawReference?.orderId) !== providerPaymentId) {
      throw new Error("Square embedded payment belongs to a different order")
    }
    if (
      result.status === "SUCCEEDED" &&
      request.savePaymentMethodFor === "CUSTOMER"
    ) {
      if (!request.customerId) {
        throw new Error("Square saved-card checkout is missing its customer")
      }
      const referenceId = `current_${createHash("sha256")
        .update(`customer-card\0${request.idempotencyKey}`)
        .digest("hex")
        .slice(0, 32)}`
      const saved = await squareRequest(this.http, context, "POST", "/v2/cards", {
        idempotency_key: boundedIdempotencyKey(
          `${request.idempotencyKey}:customer-card`,
          45
        ),
        source_id: result.providerPaymentId,
        card: {
          customer_id: request.customerId,
          reference_id: referenceId,
        },
      })
      const card = recordAt(saved, "card")
      if (!card || stringAt(card, "reference_id") !== referenceId) {
        throw new Error("Square did not return the exact saved card")
      }
      const method = squareCardMethod(card, request.customerId)
      result = {
        ...result,
        customerId: request.customerId,
        paymentMethodId: method.providerPaymentMethodId,
      }
    }
    return result
  }

  async completeCustomerInitiatedSavedPayment(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["completeCustomerInitiatedSavedPayment"]>>[2]
  ) {
    assertStudioOwnedAccount(context)
    const orderId = parseSquareOrderPaymentReference(providerPaymentId)
    if (!orderId || !request.customerId || !request.paymentMethodId || request.storedCredentialUsage) {
      throw new Error("Square customer-present saved-card payment is incomplete")
    }
    const methods = await this.listPaymentMethods(context, request.customerId)
    const exact = methods.filter(
      (method) =>
        method.providerPaymentMethodId === request.paymentMethodId &&
        method.customerInitiatedReusable === true &&
        method.status === "ACTIVE"
    )
    if (exact.length !== 1) {
      throw new Error("Square did not verify one exact saved card")
    }
    let response: Record<string, unknown>
    try {
      response = await squareRequest(this.http, context, "POST", "/v2/payments", {
        source_id: request.paymentMethodId,
        idempotency_key: boundedIdempotencyKey(
          `${request.idempotencyKey}:customer-saved`,
          45
        ),
        amount_money: {
          amount: assertPositiveMinorAmount(request.amountMinor),
          currency: normalizePaymentCurrency(request.currency).toUpperCase(),
        },
        autocomplete: request.captureMode !== "MANUAL",
        order_id: orderId,
        customer_id: request.customerId,
        location_id: requireSquareLocationId(context),
        reference_id: request.localPaymentId.slice(0, 40),
        note: request.description.slice(0, 500),
        customer_details: {
          customer_initiated: true,
          seller_keyed_in: false,
        },
      })
    } catch (error) {
      if (isDefinitivePaymentHttpFailure(error)) {
        const failedPayment = recordAt(error.payload, "payment")
        if (failedPayment) return squarePaymentResult(context, failedPayment)
        throw new DefinitiveProviderPaymentFailure(
          "SQUARE",
          stringAt(error.payload, "errors", "0", "code") || "CARD_DECLINED",
          stringAt(error.payload, "errors", "0", "detail") || "Square declined this saved card.",
          error.requestId
        )
      }
      throw error
    }
    const payment = recordAt(response, "payment")
    if (!payment) throw new Error("Square did not return the saved-card payment")
    const result = squarePaymentResult(context, payment)
    if (
      squareOrderPaymentReference(result.rawReference?.orderId) !== providerPaymentId ||
      result.customerId !== request.customerId
    ) {
      throw new Error("Square saved-card payment belongs to a different checkout")
    }
    return { ...result, paymentMethodId: request.paymentMethodId }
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
    let response: Record<string, unknown>
    try {
      response = await squareRequest(this.http, context, "POST", "/v2/payments", {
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
    } catch (error) {
      if (isDefinitivePaymentHttpFailure(error)) {
        // Square can include a failed Payment even on a non-2xx response. If
        // it does, preserve the real immutable resource. Otherwise its
        // explicit 4xx response proves this request was rejected without a
        // payment; the recurring service may safely enter dunning instead of
        // leaving the subscription outcome-unknown.
        const failedPayment = recordAt(error.payload, "payment")
        if (failedPayment) return squarePaymentResult(context, failedPayment)
        const code = stringAt(error.payload, "errors", "0", "code")
        const detail = stringAt(error.payload, "errors", "0", "detail")
        throw new DefinitiveProviderPaymentFailure(
          "SQUARE",
          code || "PROVIDER_REQUEST_REJECTED",
          detail || code || "Square rejected the payment request.",
          error.requestId
        )
      }
      throw error
    }
    const payment = recordAt(response, "payment")
    if (!payment) throw new Error("Square did not return the payment")
    return squarePaymentResult(context, payment)
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    // A Square seller token can span several locations. Verify the payment is
    // owned by this configured location before making the irreversible write.
    await this.retrievePayment(context, request.providerPaymentId)
    const response = await squareRequest(this.http, context, "POST", "/v2/refunds", {
      idempotency_key: boundedIdempotencyKey(request.idempotencyKey, 45),
      amount_money: {
        amount: assertPositiveMinorAmount(request.amountMinor),
        currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      },
      payment_id: request.providerPaymentId,
      // Square returns `reason` on reads and signed refund webhooks, while its
      // idempotency key is write-only. Preserve Current's exact attempt id here
      // so a lost create response can be reconciled without another refund.
      reason: squareRefundReason(
        request.metadata.refundAttemptId || "",
        request.reason
      ),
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
    const result = squareRefundResult(context, refund)
    if (result.providerPaymentId !== request.providerPaymentId) {
      throw new Error("Square refund belongs to a different payment")
    }
    return result
  }

  async listPaymentRefunds(
    context: ProviderExecutionContext,
    providerPaymentId: string
  ) {
    const response = await squareRequest(
      this.http,
      context,
      "GET",
      `/v2/payments/${encodeURIComponent(providerPaymentId)}`
    )
    const payment = recordAt(response, "payment")
    if (!payment) throw new Error("Square did not return the payment")
    const result = squarePaymentResult(context, payment)
    if (result.providerPaymentId !== providerPaymentId) {
      throw new Error("Square returned a different payment")
    }
    const refundIds = Array.isArray(payment.refund_ids)
      ? payment.refund_ids.filter((value): value is string =>
          typeof value === "string" && value.length > 0
        )
      : []
    if (refundIds.length > 100 || new Set(refundIds).size !== refundIds.length) {
      throw new Error("Square payment returned an invalid refund id list")
    }
    return Promise.all(refundIds.map((providerRefundId) =>
      this.retrieveRefund(context, { providerPaymentId, providerRefundId })
    ))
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

  async createPaymentMethodSetup(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createPaymentMethodSetup"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    const { setupFingerprint } = squareSetupMetadata(request)
    return {
      providerSetupId: setupFingerprint,
      status: "REQUIRES_ACTION" as const,
      presentation: {
        kind: "EMBEDDED_WEB" as const,
        sdk: "SQUARE" as const,
        clientSecret: setupFingerprint,
        publicKey: requireSquareApplicationId(context),
        sessionId: setupFingerprint,
        providerConfig: {
          locationId: requireSquareLocationId(context),
          currency: normalizePaymentCurrency(request.currency).toUpperCase(),
          environment: context.account.environment,
          customerName: request.customerName || "",
          customerEmail: request.customerEmail || "",
        },
      },
    }
  }

  async completePaymentMethodSetup(
    context: ProviderExecutionContext,
    providerSetupId: string,
    providerConfirmationToken: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["createPaymentMethodSetup"]>>[1]
  ) {
    const { setupFingerprint } = squareSetupMetadata(request)
    if (providerSetupId !== setupFingerprint) {
      throw new Error("Square setup fingerprint does not match this recovery")
    }
    if (!providerConfirmationToken || providerConfirmationToken.length > 16_384) {
      throw new Error("Square card token is invalid")
    }
    const response = await squareRequest(this.http, context, "POST", "/v2/cards", {
      idempotency_key: boundedIdempotencyKey(`${request.idempotencyKey}:card`, 45),
      source_id: providerConfirmationToken,
      card: {
        customer_id: request.providerCustomerId,
        reference_id: setupFingerprint,
      },
    })
    const card = recordAt(response, "card")
    if (!card || stringAt(card, "reference_id") !== setupFingerprint) {
      throw new Error("Square did not return the exact saved card")
    }
    const method = squareCardMethod(card, request.providerCustomerId)
    return {
      providerSetupId,
      status: method.reusable ? "SUCCEEDED" as const : "FAILED" as const,
      providerCustomerId: method.providerCustomerId,
      providerMandateId: method.reusable ? method.providerPaymentMethodId : null,
      usage: request.usage,
      paymentMethod: method.reusable ? method : null,
      metadata: { setupFingerprint },
    }
  }

  async retrievePaymentMethodSetup(
    context: ProviderExecutionContext,
    providerSetupId: string
  ) {
    if (!/^setup_[a-f0-9]{64}$/.test(providerSetupId)) {
      throw new Error("Square setup reference is invalid")
    }
    const query = new URLSearchParams({
      reference_id: providerSetupId,
      include_disabled: "true",
    })
    const response = await squareRequest(this.http, context, "GET", `/v2/cards?${query}`)
    const cards = Array.isArray(response.cards) ? response.cards.filter(isRecord) : []
    if (cards.length > 1) throw new Error("Square returned duplicate cards for one setup")
    const card = cards[0]
    const method = card ? squareCardMethod(card) : null
    return {
      providerSetupId,
      status: method?.reusable ? "SUCCEEDED" as const : "REQUIRES_ACTION" as const,
      providerCustomerId: method?.providerCustomerId || null,
      providerMandateId: method?.reusable ? method.providerPaymentMethodId : null,
      usage: method ? "RECURRING" as const : null,
      paymentMethod: method?.reusable ? method : null,
      metadata: { setupFingerprint: providerSetupId },
    }
  }

  async listPaymentMethods(context: ProviderExecutionContext, providerCustomerId: string) {
    const query = new URLSearchParams({ customer_id: providerCustomerId }).toString()
    const response = await squareRequest(this.http, context, "GET", `/v2/cards?${query}`)
    const cards = Array.isArray(response.cards) ? response.cards : []
    return cards.flatMap((value) => {
      if (!isRecord(value) || !stringAt(value, "id")) return []
      return [squareCardMethod(value, providerCustomerId)]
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
    const paymentLinkQuery = new URLSearchParams({
      limit: String(limit),
      ...(cursor.paymentLinkCursor ? { cursor: cursor.paymentLinkCursor } : {}),
    })
    const [paymentResponse, refundResponse, paymentLinkResponse] = await Promise.all([
      squareRequest(this.http, context, "GET", `/v2/payments?${paymentQuery}`),
      squareRequest(this.http, context, "GET", `/v2/refunds?${refundQuery}`),
      squareRequest(
        this.http,
        context,
        "GET",
        `/v2/online-checkout/payment-links?${paymentLinkQuery}`
      ),
    ])
    const payments: ProviderPaymentResult[] = (Array.isArray(paymentResponse.payments) ? paymentResponse.payments : [])
      .filter(isRecord).map((payment) => squarePaymentResult(context, payment))
    const refunds = (Array.isArray(refundResponse.refunds) ? refundResponse.refunds : [])
      .filter(isRecord).map((refund) => squareRefundResult(context, refund))
    const paymentLinks = (
      Array.isArray(paymentLinkResponse.payment_links)
        ? paymentLinkResponse.payment_links
        : []
    ).filter((value): value is Record<string, unknown> => {
      if (!isRecord(value)) return false
      const createdAt = safeDate(stringAt(value, "created_at"))
      return Boolean(
        createdAt && createdAt >= window.from && createdAt <= window.to
      )
    })
    const orderIds = [...new Set(
      paymentLinks
        .map((value) => stringAt(value, "order_id"))
        .filter((value): value is string => Boolean(value))
    )]
    if (orderIds.length > 0) {
      const orderResponse = await squareRequest(
        this.http,
        context,
        "POST",
        "/v2/orders/batch-retrieve",
        {
          location_id: requireSquareLocationId(context),
          order_ids: orderIds,
        }
      )
      const orders = new Map(
        (Array.isArray(orderResponse.orders) ? orderResponse.orders : [])
          .filter(isRecord)
          .map((order) => [stringAt(order, "id"), order] as const)
          .filter((entry): entry is readonly [string, Record<string, unknown>] => Boolean(entry[0]))
      )
      for (const paymentLink of paymentLinks) {
        const orderId = stringAt(paymentLink, "order_id")
        const order = orderId ? orders.get(orderId) : null
        if (!order) continue
        const pending = squarePendingPaymentLinkResult(
          context,
          paymentLink,
          order
        )
        if (pending) payments.push(pending)
      }
    }
    return {
      payments,
      refunds,
      nextCursor: encodeSquareCursor(
        typeof paymentResponse.cursor === "string" ? paymentResponse.cursor : null,
        typeof refundResponse.cursor === "string" ? refundResponse.cursor : null,
        typeof paymentLinkResponse.cursor === "string"
          ? paymentLinkResponse.cursor
          : null
      ),
    }
  }
}
