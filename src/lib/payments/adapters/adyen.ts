import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import {
  assertMinorAmount,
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
  boundedIdempotencyKey,
  defaultProviderHttpClient,
  isRecord,
  parseProviderJson,
  recordAt,
  requireProviderCredential,
  safeDate,
  stringAt,
  type ProviderHttpClient,
} from "./http"

export const ADYEN_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "PAYMENTS",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "WEBHOOKS",
])

function adyenCheckoutBaseUrl(context: ProviderExecutionContext) {
  if (context.account.environment === "SANDBOX") return "https://checkout-test.adyen.com/v72"
  const prefix = context.account.publicConfig?.liveEndpointPrefix
  if (
    typeof prefix !== "string" ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9-]{1,61}[A-Za-z0-9])$/.test(prefix)
  ) {
    throw new Error("Adyen liveEndpointPrefix public configuration is required for live payments")
  }
  return `https://${prefix}-checkout-live.adyenpayments.com/checkout/v72`
}

function adyenHeaders(context: ProviderExecutionContext, idempotencyKey?: string) {
  return {
    "X-API-Key": requireProviderCredential(context, "Adyen", "apiKey"),
    "Content-Type": "application/json",
    ...(idempotencyKey
      ? { "Idempotency-Key": boundedIdempotencyKey(idempotencyKey, 64) }
      : {}),
  }
}

async function adyenRequest(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  method: string,
  path: string,
  body?: Record<string, unknown>,
  idempotencyKey?: string
) {
  const response = await http(`${adyenCheckoutBaseUrl(context)}${path}`, {
    method,
    headers: adyenHeaders(context, idempotencyKey),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return parseProviderJson("Adyen", response, ["pspreference", "request-id"])
}

function adyenPaymentStatus(resultCode: string | null): ProviderPaymentResult["status"] {
  switch (resultCode) {
    case "Authorised":
    case "Received":
      return resultCode === "Authorised" ? "SUCCEEDED" : "PROCESSING"
    case "Cancelled":
      return "CANCELED"
    case "Refused":
    case "Error":
      return "FAILED"
    case "RedirectShopper":
    case "IdentifyShopper":
    case "ChallengeShopper":
    case "PresentToShopper":
      return "REQUIRES_ACTION"
    default:
      return "PROCESSING"
  }
}

function adyenPaymentResult(
  context: ProviderExecutionContext,
  payment: Record<string, unknown>,
  requestedAmount: number,
  requestedCurrency: string
): ProviderPaymentResult {
  const pspReference = stringAt(payment, "pspReference")
  if (!pspReference) throw new Error("Adyen returned a payment without a PSP reference")
  const action = recordAt(payment, "action")
  return {
    provider: "ADYEN",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: pspReference,
    providerChargeId: pspReference,
    status: adyenPaymentStatus(stringAt(payment, "resultCode")),
    amountMinor: assertMinorAmount(requestedAmount),
    currency: normalizePaymentCurrency(requestedCurrency),
    failureCode: stringAt(payment, "refusalReasonCode"),
    failureMessage: stringAt(payment, "refusalReason"),
    paymentMethodId: stringAt(payment, "additionalData", "recurring.recurringDetailReference"),
    mandateId: stringAt(payment, "additionalData", "networkTxReference"),
    requiresActionUrl: stringAt(action, "url"),
    rawReference: {
      resultCode: stringAt(payment, "resultCode"),
      merchantReference: stringAt(payment, "merchantReference"),
      actionType: stringAt(action, "type"),
    },
  }
}

function adyenMetadata(metadata: Record<string, string>, localPaymentId: string) {
  const entries = Object.entries({ ...metadata, localPaymentId }).slice(0, 20)
  return Object.fromEntries(entries.map(([key, value]) => [key.slice(0, 20), value.slice(0, 80)]))
}

function shopperReference(value: string | null | undefined) {
  if (!value || value.length < 3 || value.length > 256 || /@/.test(value)) {
    throw new Error("Adyen stored payments require a non-PII shopper reference between 3 and 256 characters")
  }
  return value
}

function encodeAdyenPaymentMethod(shopper: string, token: string) {
  return `adyen:${Buffer.from(JSON.stringify({ shopper, token })).toString("base64url")}`
}

function parseAdyenPaymentMethod(value: string) {
  if (!value.startsWith("adyen:")) return { shopper: null, token: value }
  let parsed: unknown
  try { parsed = JSON.parse(Buffer.from(value.slice(6), "base64url").toString("utf8")) } catch {
    throw new Error("Adyen stored payment method reference is invalid")
  }
  if (!isRecord(parsed) || !stringAt(parsed, "shopper") || !stringAt(parsed, "token")) {
    throw new Error("Adyen stored payment method reference is invalid")
  }
  return { shopper: stringAt(parsed, "shopper"), token: stringAt(parsed, "token")! }
}

function normalizeAdyenWebhookStatus(eventCode: string, success: string) {
  if (eventCode === "AUTHORISATION") return success === "true" ? "SUCCEEDED" : "FAILED"
  if (["CANCELLATION", "CANCEL_OR_REFUND"].includes(eventCode)) return success === "true" ? "CANCELED" : "FAILED"
  if (["CAPTURE", "CAPTURE_FAILED", "REFUND", "REFUND_FAILED"].includes(eventCode)) {
    return success === "true" ? "SUCCEEDED" : "FAILED"
  }
  return success === "true" ? "SUCCEEDED" : "FAILED"
}

function adyenWebhookResourceType(eventCode: string): ProviderWebhookEvent["resourceType"] {
  if (eventCode.includes("REFUND")) return "REFUND"
  if (["CHARGEBACK", "CHARGEBACK_REVERSED", "NOTIFICATION_OF_CHARGEBACK"].includes(eventCode)) return "DISPUTE"
  if (eventCode === "RECURRING_CONTRACT") return "PAYMENT_METHOD"
  if (eventCode.includes("PAYOUT")) return "PAYOUT"
  if (["AUTHORISATION", "CAPTURE", "CAPTURE_FAILED", "CANCELLATION", "CANCEL_OR_REFUND"].includes(eventCode)) return "PAYMENT"
  return "UNKNOWN"
}

function adyenHmacPayload(item: Record<string, unknown>) {
  const amount = recordAt(item, "amount") || {}
  return [
    stringAt(item, "pspReference") || "",
    stringAt(item, "originalReference") || "",
    stringAt(item, "merchantAccountCode") || "",
    stringAt(item, "merchantReference") || "",
    typeof amount.value === "number" ? String(amount.value) : "",
    stringAt(amount, "currency") || "",
    stringAt(item, "eventCode") || "",
    stringAt(item, "success") || "",
  ].join(":")
}

function verifyAdyenHmac(item: Record<string, unknown>, hexSecret: string) {
  if (!/^[0-9a-fA-F]{32,}$/.test(hexSecret) || hexSecret.length % 2 !== 0) {
    throw new Error("Adyen webhook HMAC key is invalid")
  }
  const signature = stringAt(item, "additionalData", "hmacSignature")
  if (!signature) throw new Error("Adyen webhook signature is missing")
  const expected = createHmac("sha256", Buffer.from(hexSecret, "hex"))
    .update(adyenHmacPayload(item), "utf8")
    .digest("base64")
  const actualBytes = Buffer.from(signature)
  const expectedBytes = Buffer.from(expected)
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) {
    throw new Error("Adyen webhook signature is invalid")
  }
}

export class AdyenPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "ADYEN" as const
  readonly capabilities = ADYEN_PROVIDER_CAPABILITIES
  readonly refundSettlementObservation = "SIGNED_WEBHOOK" as const

  constructor(private readonly http: ProviderHttpClient = defaultProviderHttpClient) {}

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    const merchantId = context.account.externalMerchantAccountId.trim()
    if (!merchantId) throw new Error("Adyen merchant account is required")
    // This read-only Checkout API call proves the key is authorized for the exact merchant
    // account without requiring the separate Management API role.
    await adyenRequest(this.http, context, "POST", "/paymentMethods", {
      merchantAccount: merchantId,
    })
    return {
      valid: true,
      chargesEnabled: true,
      payoutsEnabled: null,
      merchantId,
      businessName: null,
      country: null,
      defaultCurrency: null,
      problems: ["Payout status is not exposed by the credential check and must be monitored in Adyen."],
      capabilities: [...this.capabilities],
    }
  }

  async chargeSavedPaymentMethod(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    if (!request.paymentMethodId || !request.mandateId) {
      throw new Error("Adyen recurring charging requires a Current-verified stored method and mandate")
    }
    const customer = shopperReference(request.customerId)
    const storedMethod = parseAdyenPaymentMethod(request.paymentMethodId)
    if (storedMethod.shopper && storedMethod.shopper !== customer) {
      throw new Error("Adyen stored payment method belongs to a different shopper")
    }
    const currency = normalizePaymentCurrency(request.currency)
    const payment = await adyenRequest(this.http, context, "POST", "/payments", {
      amount: { value: assertMinorAmount(request.amountMinor), currency: currency.toUpperCase() },
      merchantAccount: context.account.externalMerchantAccountId,
      reference: boundedIdempotencyKey(request.localPaymentId, 80),
      returnUrl: request.returnUrl,
      shopperReference: customer,
      shopperInteraction: "ContAuth",
      recurringProcessingModel: request.storedCredentialUsage === "UNSCHEDULED"
        ? "UnscheduledCardOnFile"
        : "Subscription",
      paymentMethod: { storedPaymentMethodId: storedMethod.token },
      metadata: adyenMetadata(request.metadata, request.localPaymentId),
    }, request.idempotencyKey)
    return adyenPaymentResult(context, payment, request.amountMinor, currency)
  }

  async createRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]
  ): Promise<ProviderRefundResult> {
    assertStudioOwnedAccount(context)
    if (request.providerPaymentId.startsWith("session:")) {
      throw new Error("Adyen refund requires the PSP reference received in the authorization webhook")
    }
    const currency = normalizePaymentCurrency(request.currency)
    const refund = await adyenRequest(
      this.http,
      context,
      "POST",
      `/payments/${encodeURIComponent(request.providerPaymentId)}/refunds`,
      {
        amount: { value: assertMinorAmount(request.amountMinor), currency: currency.toUpperCase() },
        merchantAccount: context.account.externalMerchantAccountId,
        reference: boundedIdempotencyKey(request.idempotencyKey, 80),
      },
      request.idempotencyKey
    )
    const refundId = stringAt(refund, "pspReference")
    if (!refundId) throw new Error("Adyen returned a refund without a PSP reference")
    return {
      provider: "ADYEN",
      accountScopeId: context.account.accountScopeId,
      providerRefundId: refundId,
      providerPaymentId: request.providerPaymentId,
      status: "PROCESSING",
      amountMinor: request.amountMinor,
      currency,
      providerCreatedAt: new Date(),
      rawReference: { status: stringAt(refund, "status"), merchantAccount: stringAt(refund, "merchantAccount") },
    }
  }

  async listPaymentMethods(
    context: ProviderExecutionContext,
    providerCustomerId: string
  ): Promise<ProviderPaymentMethod[]> {
    const shopper = shopperReference(providerCustomerId)
    const query = new URLSearchParams({
      merchantAccount: context.account.externalMerchantAccountId,
      shopperReference: shopper,
    })
    const result = await adyenRequest(this.http, context, "GET", `/storedPaymentMethods?${query}`)
    const methods = Array.isArray(result.storedPaymentMethods) ? result.storedPaymentMethods : []
    return methods.flatMap((value) => {
      if (!isRecord(value)) return []
      const id = stringAt(value, "id")
      if (!id) return []
      const mandateStatus = stringAt(value, "mandate", "status")
      const active = !mandateStatus || mandateStatus === "active"
      return [{
        providerPaymentMethodId: encodeAdyenPaymentMethod(shopper, id),
        providerCustomerId: shopper,
        type: stringAt(value, "type")?.toUpperCase() || "PAYMENT_METHOD",
        brand: stringAt(value, "brand") || stringAt(value, "name"),
        last4: stringAt(value, "lastFour"),
        expiryMonth: null,
        expiryYear: null,
        reusable: active,
        status: active ? "ACTIVE" as const : mandateStatus === "expired" ? "EXPIRED" as const : "INACTIVE" as const,
      }]
    })
  }

  async deletePaymentMethod(context: ProviderExecutionContext, providerPaymentMethodId: string) {
    const storedMethod = parseAdyenPaymentMethod(providerPaymentMethodId)
    if (!storedMethod.shopper) throw new Error("Adyen token deletion requires a shopper-scoped payment method reference")
    const query = new URLSearchParams({
      merchantAccount: context.account.externalMerchantAccountId,
      shopperReference: shopperReference(storedMethod.shopper),
    })
    await adyenRequest(
      this.http,
      context,
      "DELETE",
      `/storedPaymentMethods/${encodeURIComponent(storedMethod.token)}?${query}`
    )
  }

  async verifyAndNormalizeWebhook(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]
  ) {
    let payload: unknown
    try { payload = JSON.parse(request.rawBody) } catch { throw new Error("Adyen webhook payload is invalid") }
    if (!isRecord(payload) || !Array.isArray(payload.notificationItems) || payload.notificationItems.length === 0) {
      throw new Error("Adyen webhook payload is invalid")
    }
    const hmacKey = requireProviderCredential(context, "Adyen", "webhookSecret")
    return payload.notificationItems.map((wrapper): ProviderWebhookEvent => {
      if (!isRecord(wrapper) || !isRecord(wrapper.NotificationRequestItem)) {
        throw new Error("Adyen webhook item is invalid")
      }
      const item = wrapper.NotificationRequestItem
      verifyAdyenHmac(item, hmacKey)
      const merchant = stringAt(item, "merchantAccountCode")
      if (merchant !== context.account.externalMerchantAccountId) {
        throw new Error("Adyen webhook belongs to a different merchant account")
      }
      const pspReference = stringAt(item, "pspReference")
      const eventCode = stringAt(item, "eventCode")
      const success = stringAt(item, "success")
      if (!pspReference || !eventCode || !success) throw new Error("Adyen webhook item is incomplete")
      const fingerprint = [pspReference, eventCode, success, stringAt(item, "eventDate") || ""].join(":")
      return {
        provider: "ADYEN",
        accountScopeId: context.account.accountScopeId,
        providerEventId: createHash("sha256").update(fingerprint).digest("hex"),
        eventType: eventCode,
        providerCreatedAt: safeDate(stringAt(item, "eventDate")),
        resourceType: adyenWebhookResourceType(eventCode),
        resourceId: pspReference,
        normalizedStatus: normalizeAdyenWebhookStatus(eventCode, success),
        payload: {
          pspReference,
          originalReference: stringAt(item, "originalReference"),
          merchantReference: stringAt(item, "merchantReference"),
          eventCode,
          success,
          amount: recordAt(item, "amount"),
          reason: stringAt(item, "reason"),
          paymentMethod: stringAt(item, "paymentMethod"),
          recurringDetailReference: stringAt(item, "additionalData", "recurring.recurringDetailReference"),
          networkTxReference: stringAt(item, "additionalData", "networkTxReference"),
        },
      }
    })
  }
}
