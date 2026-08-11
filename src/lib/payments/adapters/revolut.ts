import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import { DefinitiveProviderPaymentFailure } from "../provider-errors"
import type {
  PaymentProviderCapability,
  ProviderExecutionContext,
  ProviderPaymentMethod,
  ProviderPaymentResult,
  ProviderRefundResult,
  ProviderWebhookEvent,
} from "../provider-types"
import {
  assertMinorAmount,
  fingerprintProviderSetupMetadata,
  normalizePaymentCurrency,
} from "../provider-types"
import {
  assertPositiveMinorAmount,
  assertStudioOwnedAccount,
  defaultProviderHttpClient,
  headerValue,
  isDefinitivePaymentHttpFailure,
  isRecord,
  parseProviderJson,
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

function optionalRevolutPublicToken(context: ProviderExecutionContext) {
  const value = context.account.publicConfig?.publicToken
  return typeof value === "string" && /^pk_[A-Za-z0-9_-]+$/.test(value.trim())
    ? value.trim()
    : ""
}

export function revolutProviderIdempotencyKey(value: string) {
  const normalized = value.trim()
  if (!normalized || /\p{Cc}/u.test(normalized)) {
    throw new Error("Revolut idempotency key is invalid")
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)) {
    return normalized.toLowerCase()
  }
  const digest = createHash("sha256").update(normalized).digest("hex")
  return [
    digest.slice(0, 8),
    digest.slice(8, 12),
    `5${digest.slice(13, 16)}`,
    `a${digest.slice(17, 20)}`,
    digest.slice(20, 32),
  ].join("-")
}

function safeJson(raw: string, provider: string) {
  try { return requireObject(JSON.parse(raw), provider) } catch { throw new Error(`${provider} webhook payload is invalid`) }
}

export const REVOLUT_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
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

function paymentStatus(orderStateValue: unknown, paymentStateValue: unknown) {
  const orderState =
    typeof orderStateValue === "string" ? orderStateValue.toLowerCase() : ""
  const paymentState =
    typeof paymentStateValue === "string" ? paymentStateValue.toLowerCase() : ""
  switch (orderState) {
    case "completed": return "SUCCEEDED" as const
    case "cancelled": return "CANCELED" as const
    case "failed": return "FAILED" as const
  }
  switch (paymentState) {
    case "completed":
    case "captured":
      return "SUCCEEDED" as const
    case "cancelled":
      return "CANCELED" as const
    case "declined":
    case "soft_declined":
    case "failed":
      return "FAILED" as const
    case "authentication_challenge":
      return "REQUIRES_ACTION" as const
  }
  if (orderState === "pending" && !paymentState) return "REQUIRES_ACTION" as const
  return "PROCESSING" as const
}

function revolutFailureCode(payment: Record<string, unknown>) {
  return (
    optionalString(payment.decline_reason) ||
    optionalString(payment.decline_code) ||
    optionalString(payment.failure_reason)
  )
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
  const customerId = order.customer && typeof order.customer === "object"
    ? optionalString((order.customer as Record<string, unknown>).id)
    : null
  const methodId = optionalString(method.id)
  const methodType = optionalString(method.type)?.toLowerCase() || null
  const customerMethodType = methodType === "card"
    ? "card"
    : methodType?.startsWith("revolut_pay")
      ? "revolut_pay"
      : null
  const authenticationChallenge = isRecord(latestPayment.authentication_challenge)
    ? latestPayment.authentication_challenge
    : null
  return {
    provider: "REVOLUT",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: requiredString(order.id, "id", "Revolut"),
    providerChargeId: optionalString(latestPayment.id),
    status: paymentStatus(order.state, latestPayment.state),
    amountMinor: requiredMinorAmount(order.amount),
    currency: normalizePaymentCurrency(order.currency),
    failureCode: revolutFailureCode(latestPayment),
    failureMessage:
      optionalString(latestPayment.bank_message) ||
      optionalString(latestPayment.failure_reason) ||
      optionalString(latestPayment.decline_reason),
    customerId,
    paymentMethodId:
      customerId && customerMethodType && methodId
        ? `${customerId}:${customerMethodType}:${methodId}`
        : methodId,
    requiresActionUrl:
      optionalString(authenticationChallenge?.acs_url) ||
      optionalString(order.checkout_url),
    providerCreatedAt: dateOrNull(order.created_at),
    rawReference: {
      state: optionalString(order.state),
      paymentState: optionalString(latestPayment.state),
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
  const merchantOrderData = order.merchant_order_data &&
    typeof order.merchant_order_data === "object" &&
    !Array.isArray(order.merchant_order_data)
    ? order.merchant_order_data as Record<string, unknown>
    : {}
  const metadataAttemptId = optionalString(metadata.refundAttemptId)
  const merchantReference = optionalString(merchantOrderData.reference)
  if (
    metadataAttemptId &&
    merchantReference &&
    metadataAttemptId !== merchantReference
  ) {
    throw new Error("Revolut refund returned conflicting attempt references")
  }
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
      refundAttemptId: metadataAttemptId || merchantReference,
      refundIdempotencyKey: optionalString(metadata.refundIdempotencyKey),
      merchantReference,
    },
  }
}

function requireRevolutRefundAttemptId(metadata: Record<string, string>) {
  const value = metadata.refundAttemptId?.trim()
  if (!value || value.length > 255 || /\p{Cc}/u.test(value)) {
    throw new Error("Revolut refund requires a valid immutable refund attempt id")
  }
  return value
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
  readonly embeddedCheckoutCanSaveCustomerPaymentMethod = true as const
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
      ...(idempotencyKey
        ? { "Idempotency-Key": revolutProviderIdempotencyKey(idempotencyKey) }
        : {}),
    }
  }

  private async request(context: ProviderExecutionContext, method: "GET" | "POST" | "DELETE", path: string, body?: unknown, idempotencyKey?: string) {
    const response = await this.http(`${this.baseUrl(context)}${path}`, {
      method,
      headers: this.headers(context, idempotencyKey),
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return parseProviderJson("Revolut", response, ["x-request-id", "request-id"])
  }

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    // Merchant API does not expose a merchant-self resource. A minimal authenticated list
    // call proves that the key is live; the direct key itself defines the receiving account.
    await this.request(context, "GET", "/orders?limit=1")
    return {
      valid: true,
      chargesEnabled: true,
      // The Merchant API key proves that this account can make authenticated
      // payment calls, but Revolut does not expose payout readiness on this
      // endpoint. Do not present an assumption as a verified capability.
      payoutsEnabled: null,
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
    if (request.presentationPreference === "NATIVE_SDK") {
      throw new Error("Revolut native checkout is not enabled in this web adapter")
    }
    if (
      request.savePaymentMethodFor === "CUSTOMER" &&
      (!request.customerId || request.presentationPreference !== "EMBEDDED_WEB")
    ) {
      throw new Error(
        "Revolut customer-saved cards require an embedded checkout with an exact customer"
      )
    }
    if (request.savePaymentMethod && request.savePaymentMethodFor !== "CUSTOMER") {
      throw new Error(
        "Revolut recurring setup requires its Checkout Widget consent flow"
      )
    }
    const body: Record<string, unknown> = {
      amount: assertPositiveMinorAmount(request.amountMinor),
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
    const useEmbedded = request.presentationPreference === "EMBEDDED_WEB"
    const orderToken = optionalString(order.token)
    if (useEmbedded && !orderToken) {
      throw new Error("Revolut did not return an embedded checkout token")
    }
    return {
      provider: "REVOLUT" as const,
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: result.providerPaymentId,
      providerSessionId: result.providerPaymentId,
      status: result.status,
      presentation: useEmbedded
        ? {
            kind: "EMBEDDED_WEB" as const,
            sdk: "REVOLUT" as const,
            clientSecret: orderToken!,
            publicKey: optionalRevolutPublicToken(context),
            sessionId: result.providerPaymentId,
            providerConfig: {
              environment: context.account.environment,
              currency: normalizePaymentCurrency(request.currency).toUpperCase(),
              ...(request.savePaymentMethodFor === "CUSTOMER"
                ? { savePaymentMethodFor: "customer" }
                : {}),
            },
            fallbackUrl:
              request.savePaymentMethodFor === "CUSTOMER"
                ? null
                : result.requiresActionUrl,
          }
        : { kind: "HOSTED_REDIRECT" as const, url: result.requiresActionUrl },
      expiresAt: null,
      rawReference: result.rawReference,
    }
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string) {
    return orderResult(context, await this.request(context, "GET", `/orders/${encodeURIComponent(providerPaymentId)}`))
  }

  async capturePayment(context: ProviderExecutionContext, providerPaymentId: string, amountMinor: number | null, idempotencyKey: string) {
    const raw = await this.request(context, "POST", `/orders/${encodeURIComponent(providerPaymentId)}/capture`, amountMinor === null ? {} : { amount: assertPositiveMinorAmount(amountMinor) }, idempotencyKey)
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
    let order: Record<string, unknown>
    try {
      order = requireObject(await this.request(context, "POST", "/orders", {
        amount: assertPositiveMinorAmount(request.amountMinor),
        currency: normalizePaymentCurrency(request.currency).toUpperCase(),
        description: request.description,
        customer: { id: stored.customerId },
        capture_mode: request.captureMode === "MANUAL" ? "manual" : "automatic",
        merchant_order_data: { reference: request.localPaymentId },
        metadata: request.metadata,
      }, request.idempotencyKey), "Revolut")
    } catch (error) {
      if (isDefinitivePaymentHttpFailure(error)) {
        const code =
          optionalString(error.payload?.code) ||
          optionalString(error.payload?.error_code) ||
          "PROVIDER_REQUEST_REJECTED"
        const detail =
          optionalString(error.payload?.message) ||
          optionalString(error.payload?.error)
        throw new DefinitiveProviderPaymentFailure(
          "REVOLUT",
          code,
          detail || "Revolut rejected the recurring payment request.",
          error.requestId
        )
      }
      throw error
    }
    const orderId = requiredString(order.id, "id", "Revolut")
    try {
      await this.request(context, "POST", `/orders/${encodeURIComponent(orderId)}/payments`, {
        saved_payment_method: { type: stored.type, id: stored.methodId, initiator: "merchant" },
      }, `${request.idempotencyKey}:pay`)
    } catch {
      // The order ID is already durable. Re-read that exact order so a lost or
      // declined payment response cannot cause a blind retry. If this read also
      // fails, its error propagates and the operation remains outcome-unknown.
      return this.retrievePayment(context, orderId)
    }
    return this.retrievePayment(context, orderId)
  }

  async completeCustomerInitiatedSavedPayment(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["completeCustomerInitiatedSavedPayment"]>>[2]
  ) {
    assertStudioOwnedAccount(context)
    if (!request.customerId || !request.paymentMethodId) {
      throw new Error("Revolut customer checkout requires an exact saved method")
    }
    const stored = parseStoredMethodReference(request.paymentMethodId)
    if (stored.customerId !== request.customerId || stored.type !== "card") {
      throw new Error("Revolut saved card customer or type does not match")
    }
    const methods = await this.listPaymentMethods(context, stored.customerId)
    const exact = methods.filter(
      (method) =>
        method.providerPaymentMethodId === request.paymentMethodId &&
        method.providerCustomerId === stored.customerId &&
        method.status === "ACTIVE" &&
        method.customerInitiatedReusable === true
    )
    if (exact.length !== 1) {
      throw new Error("Revolut did not verify one exact customer-reusable saved card")
    }
    try {
      await this.request(
        context,
        "POST",
        `/orders/${encodeURIComponent(providerPaymentId)}/payments`,
        {
          saved_payment_method: {
            type: stored.type,
            id: stored.methodId,
            initiator: "customer",
          },
          browser_url: request.cancelUrl || request.returnUrl,
          challenge_window_width: 640,
        },
        `${request.idempotencyKey}:customer-saved-card`
      )
    } catch {
      // The exact order is already durable and a response may have been lost.
      // Never issue a second payment attempt; the canonical order read wins.
    }
    return this.retrievePayment(context, providerPaymentId)
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    const parent = await this.retrievePayment(context, request.providerPaymentId)
    if (parent.status !== "SUCCEEDED") {
      throw new Error("Revolut refunds require a completed payment order")
    }
    if (parent.currency !== normalizePaymentCurrency(request.currency)) {
      throw new Error("Revolut refund currency does not match the payment")
    }
    const refundAttemptId = requireRevolutRefundAttemptId(request.metadata)
    const raw = await this.request(context, "POST", `/orders/${encodeURIComponent(request.providerPaymentId)}/refund`, {
      amount: assertPositiveMinorAmount(request.amountMinor),
      currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      description: request.reason || undefined,
      merchant_order_data: { reference: refundAttemptId },
      metadata: request.metadata,
    }, request.idempotencyKey)
    return refundedOrderResult(context, raw)
  }

  async retrieveRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["retrieveRefund"]>>[1]
  ) {
    const raw = requireObject(await this.request(
      context,
      "GET",
      `/orders/${encodeURIComponent(request.providerRefundId)}`
    ), "Revolut")
    if (optionalString(raw.type)?.toLowerCase() !== "refund") {
      throw new Error("Revolut refund lookup returned a non-refund order")
    }
    const result = refundedOrderResult(context, raw)
    if (
      result.providerRefundId !== request.providerRefundId ||
      result.providerPaymentId !== request.providerPaymentId
    ) {
      throw new Error("Revolut refund belongs to a different payment")
    }
    return result
  }

  async listPaymentRefunds(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    identity?: Readonly<{ refundAttemptId: string; idempotencyKey: string | null }>
  ) {
    if (!identity) throw new Error("Revolut refund listing requires an exact local identity")
    const refundAttemptId = requireRevolutRefundAttemptId({
      refundAttemptId: identity.refundAttemptId,
    })
    const query = new URLSearchParams({
      limit: "100",
      merchant_order_data_reference: refundAttemptId,
    })
    const raw = requireObject(await this.request(
      context,
      "GET",
      `/orders?${query}`
    ), "Revolut")
    const rows = Array.isArray(raw.orders) ? raw.orders : []
    if (rows.length >= 100) {
      throw new Error("Revolut exact refund listing exceeded the safety limit")
    }
    const results: ProviderRefundResult[] = []
    for (const value of rows) {
      const row = requireObject(value, "Revolut")
      if (optionalString(row.type)?.toLowerCase() !== "refund") continue
      const providerRefundId = requiredString(row.id, "id", "Revolut")
      const result = await this.retrieveRefund(context, {
        providerPaymentId,
        providerRefundId,
      })
      if (result.rawReference?.refundAttemptId !== refundAttemptId) {
        throw new Error("Revolut refund did not preserve the exact attempt reference")
      }
      results.push(result)
    }
    return results
  }

  async createCustomer(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]) {
    const raw = requireObject(await this.request(context, "POST", "/customers", {
      email: request.email,
      full_name: [request.firstName, request.lastName].filter(Boolean).join(" ") || undefined,
      phone: request.phone || undefined,
    }, request.idempotencyKey), "Revolut")
    return { providerCustomerId: requiredString(raw.id, "id", "Revolut"), email: optionalString(raw.email) }
  }

  async createPaymentMethodSetup(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createPaymentMethodSetup"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    const metadata = {
      ...request.metadata,
      localClientId: request.localClientId,
      usage: request.usage,
      consentVersion: String(request.consentVersion),
      consentTextHash: request.consentTextHash,
    }
    const setupFingerprint = `setup_${createHash("sha256")
      .update(fingerprintProviderSetupMetadata(metadata))
      .digest("hex")}`
    const order = requireObject(await this.request(context, "POST", "/orders", {
      amount: 0,
      currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      description: "Authorise recurring payment method",
      customer: { id: request.providerCustomerId },
      capture_mode: "automatic",
      redirect_url: request.returnUrl,
      merchant_order_data: { reference: setupFingerprint },
      metadata: { ...metadata, setupFingerprint },
    }, request.idempotencyKey), "Revolut")
    const orderId = requiredString(order.id, "id", "Revolut")
    const token = requiredString(order.token, "token", "Revolut")
    if (optionalString(isRecord(order.merchant_order_data) ? order.merchant_order_data.reference : null) !== setupFingerprint) {
      throw new Error("Revolut returned a different setup reference")
    }
    return {
      providerSetupId: orderId,
      status: "REQUIRES_ACTION" as const,
      presentation: {
        kind: "EMBEDDED_WEB" as const,
        sdk: "REVOLUT" as const,
        clientSecret: token,
        publicKey: "not-required",
        sessionId: orderId,
        providerConfig: {
          environment: context.account.environment,
          setupFingerprint,
          customerName: request.customerName || "",
          customerEmail: request.customerEmail || "",
        },
      },
    }
  }

  async retrievePaymentMethodSetup(
    context: ProviderExecutionContext,
    providerSetupId: string
  ) {
    const order = requireObject(
      await this.request(context, "GET", `/orders/${encodeURIComponent(providerSetupId)}`),
      "Revolut"
    )
    if (requiredString(order.id, "id", "Revolut") !== providerSetupId) {
      throw new Error("Revolut returned a different setup order")
    }
    if (requiredMinorAmount(order.amount) !== 0) {
      throw new Error("Revolut setup order unexpectedly contains a charge")
    }
    const customerId = isRecord(order.customer) ? optionalString(order.customer.id) : null
    const metadata = isRecord(order.metadata) ? order.metadata : {}
    const setupFingerprint = optionalString(metadata.setupFingerprint)
    const merchantReference = isRecord(order.merchant_order_data)
      ? optionalString(order.merchant_order_data.reference)
      : null
    if (!customerId || !setupFingerprint || merchantReference !== setupFingerprint) {
      throw new Error("Revolut setup order is missing exact customer evidence")
    }
    const result = orderResult(context, order)
    let paymentMethod: ProviderPaymentMethod | null = null
    if (result.status === "SUCCEEDED") {
      const paymentList = Array.isArray(order.payments) && order.payments.length
        ? order.payments
        : await this.request(
            context,
            "GET",
            `/orders/${encodeURIComponent(providerSetupId)}/payments`
          )
      const payments = Array.isArray(paymentList) ? paymentList.filter(isRecord) : []
      const latest = payments.at(-1)
      const rawMethod = latest && isRecord(latest.payment_method) ? latest.payment_method : null
      const methodId = optionalString(rawMethod?.id)
      const methodType = optionalString(rawMethod?.type)
      if (!methodId || !methodType) {
        throw new Error("Revolut completed setup did not save a payment method")
      }
      const methods = await this.listPaymentMethods(context, customerId)
      paymentMethod = methods.find(
        (method) => method.providerPaymentMethodId === `${customerId}:${methodType}:${methodId}`
      ) || null
      if (!paymentMethod?.reusable) {
        throw new Error("Revolut payment method is not authorised for merchant-initiated renewals")
      }
    }
    return {
      providerSetupId,
      status: result.status,
      providerCustomerId: customerId,
      providerMandateId: result.status === "SUCCEEDED" ? providerSetupId : null,
      usage: metadata.usage === "RECURRING" ? "RECURRING" as const : null,
      paymentMethod,
      metadata: Object.fromEntries(
        Object.entries(metadata).filter((entry): entry is [string, string] => typeof entry[1] === "string")
      ),
    }
  }

  async listPaymentMethods(context: ProviderExecutionContext, providerCustomerId: string): Promise<ProviderPaymentMethod[]> {
    const raw = await this.request(context, "GET", `/customers/${encodeURIComponent(providerCustomerId)}/payment-methods`)
    const rows = Array.isArray(raw) ? raw : requireObject(raw, "Revolut").payment_methods
    if (!Array.isArray(rows)) throw new Error("Revolut returned an invalid payment method list")
    return rows.map((value) => {
      const method = requireObject(value, "Revolut")
      const id = requiredString(method.id, "payment method id", "Revolut")
      const type = requiredString(method.type, "payment method type", "Revolut").toLowerCase()
      const savedFor = optionalString(method.saved_for)?.toLowerCase() || null
      return {
        providerPaymentMethodId: `${providerCustomerId}:${type}:${id}`,
        providerCustomerId,
        type: type.toUpperCase(),
        brand: optionalString(method.brand),
        last4: optionalString(method.last_four),
        expiryMonth: typeof method.expiry_month === "number" ? method.expiry_month : null,
        expiryYear: typeof method.expiry_year === "number" ? method.expiry_year : null,
        reusable: savedFor === "merchant",
        customerInitiatedReusable:
          type === "card" && (savedFor === "customer" || savedFor === "merchant"),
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
    const isOrderEvent = !isDisputeEvent &&
      !eventType.startsWith("SUBSCRIPTION_") &&
      !eventType.startsWith("PAYOUT_")
    let canonicalOrder: Record<string, unknown> | null = null
    if (isOrderEvent) {
      if (!orderId) throw new Error("Revolut order webhook is missing its order id")
      canonicalOrder = requireObject(await this.request(
        context,
        "GET",
        `/orders/${encodeURIComponent(orderId)}`
      ), "Revolut")
      if (requiredString(canonicalOrder.id, "id", "Revolut") !== orderId) {
        throw new Error("Revolut webhook order identity does not match")
      }
      const signedReference = optionalString(payload.merchant_order_ext_ref)
      const canonicalMerchantData = canonicalOrder.merchant_order_data &&
        typeof canonicalOrder.merchant_order_data === "object" &&
        !Array.isArray(canonicalOrder.merchant_order_data)
        ? canonicalOrder.merchant_order_data as Record<string, unknown>
        : {}
      const canonicalReference = optionalString(canonicalMerchantData.reference)
      if (signedReference && canonicalReference && signedReference !== canonicalReference) {
        throw new Error("Revolut webhook merchant reference does not match the order")
      }
    }
    const canonicalOrderType = optionalString(canonicalOrder?.type)?.toLowerCase()
    const resourceType: ProviderWebhookEvent["resourceType"] = eventType.startsWith("SUBSCRIPTION_")
      ? "SUBSCRIPTION"
      : eventType.startsWith("PAYOUT_")
        ? "PAYOUT"
        : isDisputeEvent
          ? disputeId && disputeId !== orderId
            ? "DISPUTE"
            : "UNKNOWN"
          : canonicalOrderType === "refund"
            ? "REFUND"
            : "PAYMENT"
    const refund = resourceType === "REFUND" && canonicalOrder
      ? refundedOrderResult(context, canonicalOrder)
      : null
    const resourceId = resourceType === "DISPUTE"
      ? disputeId
      : resourceType === "UNKNOWN"
        ? null
        : refund?.providerRefundId || orderId || optionalString(payload.subscription_id) || optionalString(payload.payout_id)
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
      normalizedStatus: refund?.status || eventType,
      payload: {
        event: eventType,
        disputeId,
        orderId,
        merchantReference: optionalString(payload.merchant_order_ext_ref),
        refundAttemptId: refund?.rawReference?.refundAttemptId || null,
        providerPaymentId: refund?.providerPaymentId || null,
        amountMinor: refund?.amountMinor ?? null,
        currency: refund?.currency || null,
      },
    }]
  }

  async reconcile(context: ProviderExecutionContext, window: Parameters<NonNullable<PaymentProviderAdapter["reconcile"]>>[1]) {
    const query = new URLSearchParams({
      limit: String(Math.min(100, Math.max(1, window.limit || 100))),
      from: window.from.toISOString(),
      to: window.to.toISOString(),
    })
    if (window.cursor) {
      throw new Error("Revolut order reconciliation does not expose a documented cursor")
    }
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
    if (rows.length >= Math.min(100, Math.max(1, window.limit || 100))) {
      throw new Error("Revolut order reconciliation reached its non-pageable result limit")
    }
    return { payments, refunds, nextCursor: null }
  }
}
