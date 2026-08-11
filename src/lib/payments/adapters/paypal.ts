import { createHash } from "node:crypto"
import type {
  PaymentProviderAdapter,
  ProviderAccountHealth,
} from "../provider-adapter"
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
  fingerprintProviderSetupMetadata,
  normalizePaymentCurrency,
} from "../provider-types"
import {
  assertPositiveMinorAmount,
  assertStudioOwnedAccount,
  boundedIdempotencyKey,
  defaultProviderHttpClient,
  headerValue,
  isDefinitivePaymentHttpFailure,
  isRecord,
  numberAt,
  parseProviderJson,
  ProviderHttpError,
  recordAt,
  requireProviderCredential,
  safeDate,
  stringAt,
  type ProviderHttpClient,
} from "./http"

export const PAYPAL_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "HOSTED_CHECKOUT",
  "EMBEDDED_CHECKOUT",
  "PAYMENTS",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "WEBHOOKS",
  "PAYMENT_RECONCILIATION",
])

function paypalBaseUrl(context: ProviderExecutionContext) {
  return context.account.environment === "SANDBOX"
    ? "https://api-m.sandbox.paypal.com"
    : "https://api-m.paypal.com"
}

function requirePayPalClientId(context: ProviderExecutionContext) {
  const clientId = requireProviderCredential(context, "PayPal", "clientId")
  const configuredMerchant = context.account.externalMerchantAccountId.trim()
  if (!configuredMerchant || configuredMerchant !== clientId) {
    throw new Error("PayPal Client ID does not match this processor account")
  }
  return clientId
}

function minorToPayPalValue(amountMinor: number, currency: string) {
  assertPositiveMinorAmount(amountMinor)
  const zeroDecimal = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"])
  const threeDecimal = new Set(["bhd", "jod", "kwd", "omr", "tnd"])
  const normalized = normalizePaymentCurrency(currency)
  const multiplier = zeroDecimal.has(normalized) ? 1 : threeDecimal.has(normalized) ? 1000 : 100
  const digits = multiplier === 1 ? 0 : Math.log10(multiplier)
  return digits === 0
    ? String(amountMinor)
    : `${Math.floor(amountMinor / multiplier)}.${String(amountMinor % multiplier).padStart(digits, "0")}`
}

function paypalValueToMinor(value: unknown, currency: string) {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,3})?$/.test(value)) {
    throw new Error("PayPal returned an invalid amount")
  }
  const normalized = normalizePaymentCurrency(currency)
  const zeroDecimal = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"])
  const threeDecimal = new Set(["bhd", "jod", "kwd", "omr", "tnd"])
  const multiplier = zeroDecimal.has(normalized) ? 1 : threeDecimal.has(normalized) ? 1000 : 100
  const [whole, fraction = ""] = value.split(".")
  const digits = multiplier === 1 ? 0 : Math.log10(multiplier)
  if (fraction.length > digits) throw new Error("PayPal returned an over-precise amount")
  const result = Number(whole) * multiplier + Number(fraction.padEnd(digits, "0") || 0)
  if (!Number.isSafeInteger(result)) throw new Error("PayPal returned an unsafe amount")
  return result
}

function paypalAbsoluteValueToMinor(value: unknown, currency: string) {
  if (typeof value !== "string") {
    throw new Error("PayPal returned an invalid amount")
  }
  return paypalValueToMinor(value.startsWith("-") ? value.slice(1) : value, currency)
}

function paypalOrderStatus(value: string | null): ProviderPaymentResult["status"] {
  switch (value) {
    case "COMPLETED":
      return "SUCCEEDED"
    case "VOIDED":
      return "CANCELED"
    case "CREATED":
    case "SAVED":
    case "PAYER_ACTION_REQUIRED":
    case "APPROVED":
      return "REQUIRES_ACTION"
    default:
      return "PROCESSING"
  }
}

function firstRecord(value: unknown) {
  return Array.isArray(value) && isRecord(value[0]) ? value[0] : null
}

function paypalPaymentResult(
  context: ProviderExecutionContext,
  order: Record<string, unknown>
): ProviderPaymentResult {
  const purchaseUnit = firstRecord(order.purchase_units)
  const capture = firstRecord(recordAt(purchaseUnit, "payments")?.captures)
  const amount = recordAt(capture, "amount") || recordAt(purchaseUnit, "amount")
  const currency = stringAt(amount, "currency_code")
  const value = stringAt(amount, "value")
  const id = stringAt(order, "id")
  if (!id || !currency || !value) throw new Error("PayPal returned an incomplete order")

  const status = stringAt(order, "status")
  const captureStatus = stringAt(capture, "status")
  const cardVault = stringAt(order, "payment_source", "card", "attributes", "vault", "id")
  const paypalVault = stringAt(order, "payment_source", "paypal", "attributes", "vault", "id")
  const payerId = stringAt(order, "payer", "payer_id")
  const isPayPalWallet = Boolean(recordAt(order, "payment_source", "paypal"))
  const vaultedCustomerId =
    stringAt(order, "payment_source", "card", "attributes", "vault", "customer", "id") ||
    stringAt(order, "payment_source", "paypal", "attributes", "vault", "customer", "id")
  const cardBrand = stringAt(order, "payment_source", "card", "brand")
  const cardLast4 = stringAt(order, "payment_source", "card", "last_digits")
  const vaultStatus =
    stringAt(order, "payment_source", "card", "attributes", "vault", "status") ||
    stringAt(order, "payment_source", "paypal", "attributes", "vault", "status")
  const approval = Array.isArray(order.links)
    ? order.links.find((link) => isRecord(link) && stringAt(link, "rel") === "payer-action") ||
      order.links.find((link) => isRecord(link) && stringAt(link, "rel") === "approve")
    : null

  return {
    provider: "PAYPAL",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: id,
    providerChargeId: stringAt(capture, "id"),
    status:
      captureStatus === "COMPLETED"
        ? "SUCCEEDED"
        : captureStatus === "DECLINED" || captureStatus === "FAILED"
          ? "FAILED"
          : paypalOrderStatus(status),
    amountMinor: paypalValueToMinor(value, currency),
    currency: normalizePaymentCurrency(currency),
    failureCode: stringAt(capture, "processor_response", "response_code"),
    failureMessage: stringAt(capture, "status_details", "reason"),
    receiptUrl: stringAt(capture, "links", "0", "href"),
    // A payer ID is a wallet identity, not a card-vault customer. Never use it
    // as the customer for an asynchronously vaulted card.
    customerId: vaultedCustomerId || (isPayPalWallet ? payerId : null),
    paymentMethodId: cardVault ? `card:${cardVault}` : paypalVault ? `paypal:${paypalVault}` : null,
    requiresActionUrl: isRecord(approval) ? stringAt(approval, "href") : null,
    providerCreatedAt: safeDate(stringAt(order, "create_time")),
    rawReference: {
      status,
      captureStatus,
      captureId: stringAt(capture, "id"),
      customId: stringAt(purchaseUnit, "custom_id"),
      invoiceId: stringAt(purchaseUnit, "invoice_id"),
      completionReady: status === "APPROVED",
      cardBrand,
      cardLast4,
      vaultStatus,
    },
  }
}

function paypalRefundStatus(value: string | null): ProviderRefundResult["status"] {
  if (value === "COMPLETED") return "SUCCEEDED"
  if (value === "FAILED") return "FAILED"
  if (value === "CANCELLED") return "CANCELED"
  return "PROCESSING"
}

function paypalRefundResult(
  context: ProviderExecutionContext,
  refund: Record<string, unknown>,
  providerPaymentId: string
): ProviderRefundResult {
  const amount = recordAt(refund, "amount")
  const currency = stringAt(amount, "currency_code")
  const value = stringAt(amount, "value")
  const id = stringAt(refund, "id")
  if (!id || !currency || !value) throw new Error("PayPal returned an incomplete refund")
  return {
    provider: "PAYPAL",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: id,
    providerPaymentId,
    status: paypalRefundStatus(stringAt(refund, "status")),
    amountMinor: paypalValueToMinor(value, currency),
    currency: normalizePaymentCurrency(currency),
    failureMessage: stringAt(refund, "status_details", "reason"),
    providerCreatedAt: safeDate(stringAt(refund, "create_time")),
    rawReference: {
      status: stringAt(refund, "status"),
      refundAttemptId: stringAt(refund, "custom_id"),
      refundIdempotencyKey: stringAt(refund, "invoice_id"),
    },
  }
}

const PAYPAL_CURRENT_PAYMENT_EVENT_CODES = new Set([
  "T0005", // Direct payment API.
  "T0006", // PayPal Checkout APIs.
])

const PAYPAL_CURRENT_REFUND_EVENT_CODES = new Set([
  "T1107", // Merchant-initiated payment refund.
])

function paypalReportingPayment(
  context: ProviderExecutionContext,
  detail: Record<string, unknown>
): ProviderPaymentResult | null {
  const transaction = recordAt(detail, "transaction_info")
  const eventCode = stringAt(transaction, "transaction_event_code")
  const referenceType = stringAt(transaction, "paypal_reference_id_type")
  const orderId = stringAt(transaction, "paypal_reference_id")
  const captureId = stringAt(transaction, "transaction_id")
  const amount = recordAt(transaction, "transaction_amount")
  const currency = stringAt(amount, "currency_code")
  const value = stringAt(amount, "value")
  if (
    !eventCode ||
    !PAYPAL_CURRENT_PAYMENT_EVENT_CODES.has(eventCode) ||
    referenceType !== "ODR" ||
    !orderId ||
    !captureId ||
    !currency ||
    !value
  ) {
    return null
  }
  const status = stringAt(transaction, "transaction_status")
  const normalizedStatus: ProviderPaymentResult["status"] =
    status === "S" || status === "V"
      ? "SUCCEEDED"
      : status === "D"
        ? "FAILED"
        : "PROCESSING"
  const localPaymentId =
    stringAt(transaction, "invoice_id") ||
    stringAt(transaction, "custom_field")
  return {
    provider: "PAYPAL",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: orderId,
    providerChargeId: captureId,
    status: normalizedStatus,
    amountMinor: paypalValueToMinor(value, currency),
    currency: normalizePaymentCurrency(currency),
    failureCode: status === "D" ? "PAYPAL_TRANSACTION_DENIED" : null,
    providerCreatedAt:
      safeDate(stringAt(transaction, "transaction_initiation_date")) ||
      safeDate(stringAt(transaction, "transaction_updated_date")),
    rawReference: {
      orderId,
      captureId,
      referenceId: orderId,
      localPaymentId,
      invoiceId: stringAt(transaction, "invoice_id"),
      eventCode,
      transactionStatus: status,
    },
  }
}

function paypalReportingRefund(
  context: ProviderExecutionContext,
  detail: Record<string, unknown>,
  input: {
    providerPaymentId: string
    captureId: string
    refundAttemptId: string
    refundIdempotencyKey: string
  }
): ProviderRefundResult | null {
  const transaction = recordAt(detail, "transaction_info")
  const eventCode = stringAt(transaction, "transaction_event_code")
  if (!eventCode || !PAYPAL_CURRENT_REFUND_EVENT_CODES.has(eventCode)) {
    return null
  }
  const refundAttemptId = stringAt(transaction, "custom_field")
  const refundIdempotencyKey = stringAt(transaction, "invoice_id")
  const attemptMatches = refundAttemptId === input.refundAttemptId
  const idempotencyMatches =
    refundIdempotencyKey === input.refundIdempotencyKey
  if (!attemptMatches && !idempotencyMatches) return null
  if (!attemptMatches || !idempotencyMatches) {
    throw new Error("PayPal refund reporting identity is inconsistent")
  }
  const referenceType = stringAt(transaction, "paypal_reference_id_type")
  const captureId = stringAt(transaction, "paypal_reference_id")
  if (referenceType !== "TXN" || captureId !== input.captureId) {
    throw new Error("PayPal refund belongs to a different capture")
  }
  const providerRefundId = stringAt(transaction, "transaction_id")
  const amount = recordAt(transaction, "transaction_amount")
  const currency = stringAt(amount, "currency_code")
  const value = stringAt(amount, "value")
  if (!providerRefundId || !currency || !value) {
    throw new Error("PayPal returned an incomplete refund report row")
  }
  const transactionStatus = stringAt(transaction, "transaction_status")
  return {
    provider: "PAYPAL",
    accountScopeId: context.account.accountScopeId,
    providerRefundId,
    providerPaymentId: input.providerPaymentId,
    status:
      transactionStatus === "S"
        ? "SUCCEEDED"
        : transactionStatus === "D"
          ? "FAILED"
          : transactionStatus === "V"
            ? "CANCELED"
            : "PROCESSING",
    amountMinor: paypalAbsoluteValueToMinor(value, currency),
    currency: normalizePaymentCurrency(currency),
    failureCode:
      transactionStatus === "D"
        ? stringAt(transaction, "decline_code") || "PAYPAL_REFUND_DENIED"
        : null,
    providerCreatedAt:
      safeDate(stringAt(transaction, "transaction_initiation_date")) ||
      safeDate(stringAt(transaction, "transaction_updated_date")),
    rawReference: {
      eventCode,
      transactionStatus,
      captureId,
      referenceType,
      refundAttemptId,
      refundIdempotencyKey,
    },
  }
}

function paypalReportingPage(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d{0,8}$/.test(value)) return 1
  const page = Number(value)
  if (!Number.isSafeInteger(page) || page > 2_147_483_647) {
    throw new Error("PayPal reconciliation cursor is invalid")
  }
  return page
}

function parseStoredPaymentMethod(value: string) {
  const separator = value.indexOf(":")
  const type = value.slice(0, separator)
  const id = value.slice(separator + 1)
  if (!id || (type !== "card" && type !== "paypal")) {
    throw new Error("PayPal saved payment method reference is invalid")
  }
  return { type, id }
}

function payPalCustomerIsPending(value: string) {
  return /^current_[a-f0-9]{14}$/.test(value)
}

function paypalSetupMetadata(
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

function paypalTokenMethod(
  token: Record<string, unknown>,
  expectedCustomerId: string
): ProviderPaymentMethod {
  const id = stringAt(token, "id")
  const customerId = stringAt(token, "customer", "id")
  const source = recordAt(token, "payment_source")
  const card = recordAt(source, "card")
  const paypal = recordAt(source, "paypal")
  if (!id || customerId !== expectedCustomerId || (!card && !paypal)) {
    throw new Error("PayPal returned a payment token for a different customer")
  }
  const expiry = stringAt(card, "expiry")
  const expiryMatch = expiry?.match(/^(\d{4})-(\d{2})$/)
  return {
    providerPaymentMethodId: card ? `card:${id}` : `paypal:${id}`,
    providerCustomerId: customerId,
    type: card ? "CARD" : "PAYPAL",
    brand: stringAt(card, "brand"),
    last4: stringAt(card, "last_digits"),
    expiryMonth: expiryMatch ? Number(expiryMatch[2]) : null,
    expiryYear: expiryMatch ? Number(expiryMatch[1]) : null,
    reusable: true,
    customerInitiatedReusable: Boolean(card),
    status: "ACTIVE",
  }
}

export class PayPalPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "PAYPAL" as const
  readonly capabilities = PAYPAL_PROVIDER_CAPABILITIES
  readonly refundSettlementObservation = "RECONCILIATION" as const
  readonly paymentMethodSetupRecoveryToken = "PROVIDER_SETUP_ID" as const
  readonly approvedCheckoutRecovery = "IDEMPOTENT_COMPLETION" as const
  readonly embeddedCheckoutCanSaveCustomerPaymentMethod = true as const

  constructor(private readonly http: ProviderHttpClient = defaultProviderHttpClient) {}

  private async accessToken(context: ProviderExecutionContext) {
    assertStudioOwnedAccount(context)
    const clientId = requirePayPalClientId(context)
    const clientSecret = requireProviderCredential(context, "PayPal", "clientSecret")
    const response = await this.http(`${paypalBaseUrl(context)}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    })
    const payload = await parseProviderJson("PayPal", response, ["paypal-debug-id"])
    const token = stringAt(payload, "access_token")
    if (!token) throw new Error("PayPal did not return an access token")
    return token
  }

  private async request(
    context: ProviderExecutionContext,
    method: string,
    path: string,
    body?: Record<string, unknown>,
    idempotencyKey?: string
  ) {
    const token = await this.accessToken(context)
    const response = await this.http(`${paypalBaseUrl(context)}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
        ...(idempotencyKey
          ? { "PayPal-Request-Id": boundedIdempotencyKey(idempotencyKey, 108) }
          : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return parseProviderJson("PayPal", response, ["paypal-debug-id"])
  }

  private async clientToken(context: ProviderExecutionContext) {
    const accessToken = await this.accessToken(context)
    const response = await this.http(
      `${paypalBaseUrl(context)}/v1/identity/generate-token`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      }
    )
    const payload = await parseProviderJson("PayPal", response, ["paypal-debug-id"])
    const clientToken = stringAt(payload, "client_token")
    if (!clientToken) throw new Error("PayPal did not return an advanced-card client token")
    return clientToken
  }

  private async userIdToken(
    context: ProviderExecutionContext,
    providerCustomerId: string
  ) {
    const clientId = requirePayPalClientId(context)
    const clientSecret = requireProviderCredential(context, "PayPal", "clientSecret")
    const form = new URLSearchParams({
      grant_type: "client_credentials",
      response_type: "id_token",
      target_customer_id: providerCustomerId,
    })
    const response = await this.http(`${paypalBaseUrl(context)}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    })
    const payload = await parseProviderJson("PayPal", response, ["paypal-debug-id"])
    const token = stringAt(payload, "id_token")
    if (!token) throw new Error("PayPal did not return a payer user ID token")
    return token
  }

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    const accessToken = await this.accessToken(context)
    const now = new Date()
    // PayPal reporting is intentionally delayed by up to three hours. A
    // search ending "now" can return 404 in Sandbox even when the permission
    // is active, so probe a completed reporting window instead.
    const to = new Date(now.getTime() - 3 * 60 * 60 * 1000)
    const from = new Date(to.getTime() - 24 * 60 * 60 * 1000)
    const query = new URLSearchParams({
      start_date: from.toISOString(),
      end_date: to.toISOString(),
      fields: "transaction_info",
      page_size: "1",
      page: "1",
    })
    let transactionSearchAvailable = true
    let transactionSearchProblem: string | null = null
    try {
      const response = await this.http(`${paypalBaseUrl(context)}/v1/reporting/transactions?${query}`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          "Accept-Language": "en_US",
          "Content-Type": "application/json",
          "PayPal-Enforce-ISO8601-Format": "true",
        },
      })
      await parseProviderJson("PayPal", response, ["paypal-debug-id"])
    } catch (error) {
      // PayPal can take hours to activate Transaction Search after a studio enables it.
      // The credentials are still valid, but reconciliation must remain unavailable until
      // a later revalidation proves the reporting API is accessible.
      transactionSearchAvailable = false
      transactionSearchProblem =
        error instanceof ProviderHttpError
          ? error.status === 401 || error.status === 403
            ? "PayPal Transaction Search permission is missing or still activating for this REST app. Enable Transaction Search, wait up to nine hours, then revalidate."
            : error.status === 404
              ? "PayPal Transaction Search is not active for this sandbox REST app yet. Enable it in Apps & Credentials, then revalidate."
              : `PayPal Transaction Search returned HTTP ${error.status}; revalidate before accepting payments.`
          : "PayPal Transaction Search could not be verified; revalidate before accepting payments."
    }
    return {
      valid: true,
      chargesEnabled: true,
      payoutsEnabled: null,
      merchantId: requirePayPalClientId(context),
      businessName: null,
      country: null,
      defaultCurrency: null,
      problems: [
        "PayPal payout state is not exposed by the credential check and must be checked in PayPal",
        ...(transactionSearchProblem ? [transactionSearchProblem] : []),
      ],
      capabilities: [...this.capabilities].filter((capability) =>
        transactionSearchAvailable || capability !== "PAYMENT_RECONCILIATION"
      ),
    }
  }

  async createCheckoutSession(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    if (request.presentationPreference === "NATIVE_SDK") {
      throw new Error("PayPal native checkout is not enabled in this web adapter")
    }
    if (request.captureMode === "MANUAL") throw new Error("PayPal manual capture is not enabled")
    if (request.savePaymentMethod && request.savePaymentMethodFor !== "CUSTOMER") {
      throw new Error("PayPal saved-card consent must use the dedicated payment-method setup flow")
    }
    if (request.savePaymentMethodFor === "CUSTOMER" && !request.customerId) {
      throw new Error("PayPal saved-card checkout requires a customer")
    }
    const currency = normalizePaymentCurrency(request.currency)
    const useEmbedded = request.presentationPreference === "EMBEDDED_WEB"
    const order = await this.request(context, "POST", "/v2/checkout/orders", {
      intent: "CAPTURE",
      purchase_units: [{
        reference_id: request.localPaymentId,
        custom_id: request.localPaymentId,
        invoice_id: request.localPaymentId.slice(0, 127),
        description: request.description.slice(0, 127),
        amount: {
          currency_code: currency.toUpperCase(),
          value: minorToPayPalValue(request.amountMinor, currency),
        },
      }],
      ...(useEmbedded
        ? request.savePaymentMethodFor === "CUSTOMER"
          ? {
              payment_source: {
                card: {
                  attributes: {
                    customer: payPalCustomerIsPending(request.customerId!)
                      ? { merchant_customer_id: request.customerId }
                      : { id: request.customerId },
                    vault: { store_in_vault: "ON_SUCCESS" },
                  },
                  stored_credential: {
                    payment_initiator: "CUSTOMER",
                    payment_type: "ONE_TIME",
                    usage: "FIRST",
                  },
                  experience_context: {
                    return_url: request.returnUrl,
                    cancel_url: request.cancelUrl || request.returnUrl,
                  },
                },
              },
            }
          : {}
        : {
            payment_source: {
              paypal: {
                experience_context: {
                  user_action: "PAY_NOW",
                  shipping_preference: "NO_SHIPPING",
                  return_url: request.returnUrl,
                  cancel_url: request.cancelUrl || request.returnUrl,
                },
              },
            },
          }
      ),
    }, request.idempotencyKey)
    const result = paypalPaymentResult(context, order)
    if (!useEmbedded && !result.requiresActionUrl) {
      throw new Error("PayPal did not return an approval URL")
    }
    const [embeddedClientToken, userIdToken] = useEmbedded
      ? await Promise.all([
          this.clientToken(context),
          request.customerId
            ? this.userIdToken(context, request.customerId)
            : Promise.resolve(null),
        ])
      : [null, null]
    return {
      provider: "PAYPAL" as const,
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: result.providerPaymentId,
      providerSessionId: result.providerPaymentId,
      status: result.status,
      presentation: useEmbedded
        ? {
            kind: "EMBEDDED_WEB" as const,
            sdk: "PAYPAL" as const,
            clientSecret: embeddedClientToken!,
            publicKey: requirePayPalClientId(context),
            sessionId: result.providerPaymentId,
            providerConfig: {
              currency: currency.toUpperCase(),
              amountMinor: request.amountMinor,
              environment: context.account.environment,
              savePaymentMethodFor:
                request.savePaymentMethodFor === "CUSTOMER"
                  ? "customer"
                  : null,
              ...(userIdToken ? { userIdToken } : {}),
            },
            fallbackUrl: result.requiresActionUrl || null,
          }
        : { kind: "HOSTED_REDIRECT" as const, url: result.requiresActionUrl! },
      expiresAt: null,
      rawReference: result.rawReference,
    }
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string) {
    return paypalPaymentResult(
      context,
      await this.request(context, "GET", `/v2/checkout/orders/${encodeURIComponent(providerPaymentId)}`)
    )
  }

  async completeCheckoutPayment(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    idempotencyKey: string
  ) {
    const current = await this.retrievePayment(context, providerPaymentId)
    if (current.status === "SUCCEEDED") return current
    if (current.rawReference?.completionReady !== true) return current
    return paypalPaymentResult(
      context,
      await this.request(
        context,
        "POST",
        `/v2/checkout/orders/${encodeURIComponent(providerPaymentId)}/capture`,
        {},
        `${idempotencyKey}:capture`
      )
    )
  }

  async completeCustomerInitiatedSavedPayment(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["completeCustomerInitiatedSavedPayment"]>>[2]
  ) {
    if (!request.customerId || !request.paymentMethodId || request.storedCredentialUsage) {
      throw new Error("PayPal customer-present saved-card payment is incomplete")
    }
    const methods = await this.listPaymentMethods(context, request.customerId)
    const exact = methods.filter(
      (method) =>
        method.providerPaymentMethodId === request.paymentMethodId &&
        method.customerInitiatedReusable === true &&
        method.status === "ACTIVE"
    )
    if (exact.length !== 1) {
      throw new Error("PayPal did not verify one exact saved card")
    }
    const stored = parseStoredPaymentMethod(request.paymentMethodId)
    const paymentSource = stored.type === "card"
      ? {
          card: {
            vault_id: stored.id,
            stored_credential: {
              payment_initiator: "CUSTOMER",
              payment_type: "ONE_TIME",
              usage: "SUBSEQUENT",
            },
            experience_context: {
              return_url: request.returnUrl,
              cancel_url: request.cancelUrl || request.returnUrl,
            },
          },
        }
      : {
          paypal: {
            vault_id: stored.id,
            stored_credential: {
              payment_initiator: "CUSTOMER",
              charge_pattern: "IMMEDIATE",
              usage_pattern: "IMMEDIATE",
              usage: "SUBSEQUENT",
            },
            experience_context: {
              user_action: "PAY_NOW",
              shipping_preference: "NO_SHIPPING",
              return_url: request.returnUrl,
              cancel_url: request.cancelUrl || request.returnUrl,
            },
          },
        }
    let result = paypalPaymentResult(
      context,
      await this.request(
        context,
        "POST",
        `/v2/checkout/orders/${encodeURIComponent(providerPaymentId)}/confirm-payment-source`,
        { payment_source: paymentSource },
        `${request.idempotencyKey}:customer-saved-confirm`
      )
    )
    if (result.status === "REQUIRES_ACTION" && result.rawReference?.completionReady === true) {
      result = await this.completeCheckoutPayment(
        context,
        providerPaymentId,
        `${request.idempotencyKey}:customer-saved`
      )
    }
    if (
      result.providerPaymentId !== providerPaymentId ||
      (result.customerId && result.customerId !== request.customerId)
    ) {
      throw new Error("PayPal saved-card payment belongs to a different checkout")
    }
    return {
      ...result,
      customerId: request.customerId,
      paymentMethodId: request.paymentMethodId,
    }
  }

  async chargeSavedPaymentMethod(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]
  ) {
    if (!request.paymentMethodId || !request.mandateId) {
      throw new Error("PayPal off-session charging requires a saved method and Current-verified mandate")
    }
    const stored = parseStoredPaymentMethod(request.paymentMethodId)
    const currency = normalizePaymentCurrency(request.currency)
    const recurring = request.storedCredentialUsage === "RECURRING"
    const paymentSource = stored.type === "card"
      ? {
          card: {
            vault_id: stored.id,
            stored_credential: {
              payment_initiator: "MERCHANT",
              payment_type: recurring ? "RECURRING" : "UNSCHEDULED",
              usage: "SUBSEQUENT",
            },
          },
        }
      : {
          paypal: {
            vault_id: stored.id,
            stored_credential: {
              payment_initiator: "MERCHANT",
              usage: "SUBSEQUENT",
              usage_pattern: recurring ? "SUBSCRIPTION_PREPAID" : "UNSCHEDULED_PREPAID",
            },
          },
        }
    let order: ProviderPaymentResult
    try {
      order = paypalPaymentResult(context, await this.request(context, "POST", "/v2/checkout/orders", {
        intent: "CAPTURE",
        purchase_units: [{
          reference_id: request.localPaymentId,
          custom_id: request.localPaymentId,
          invoice_id: request.localPaymentId.slice(0, 127),
          description: request.description.slice(0, 127),
          amount: {
            currency_code: currency.toUpperCase(),
            value: minorToPayPalValue(request.amountMinor, currency),
          },
        }],
        payment_source: paymentSource,
      }, request.idempotencyKey))
    } catch (error) {
      if (isDefinitivePaymentHttpFailure(error)) {
        const code =
          stringAt(error.payload, "details", "0", "issue") ||
          stringAt(error.payload, "name") ||
          "PROVIDER_REQUEST_REJECTED"
        const detail =
          stringAt(error.payload, "details", "0", "description") ||
          stringAt(error.payload, "message")
        throw new DefinitiveProviderPaymentFailure(
          "PAYPAL",
          code,
          detail || "PayPal rejected the recurring payment request.",
          error.requestId
        )
      }
      throw error
    }
    if (order.rawReference?.completionReady === true) {
      try {
        return await this.completeCheckoutPayment(
          context,
          order.providerPaymentId,
          request.idempotencyKey
        )
      } catch {
        // The order itself already exists. Canonically re-read it after any
        // capture error so a returned capture (including DECLINED/FAILED) is
        // authoritative and a double capture can never be attempted blindly.
        return this.retrievePayment(context, order.providerPaymentId)
      }
    }
    return order
  }

  async createRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]
  ) {
    const payment = await this.retrievePayment(context, request.providerPaymentId)
    const captureId = typeof payment.rawReference?.captureId === "string"
      ? payment.rawReference.captureId
      : payment.providerChargeId
    if (!captureId || payment.status !== "SUCCEEDED") {
      throw new Error("PayPal payment has no completed capture to refund")
    }
    const refundAttemptId = request.metadata.refundAttemptId?.trim()
    if (
      !refundAttemptId ||
      refundAttemptId.length > 127 ||
      /\p{Cc}/u.test(refundAttemptId)
    ) {
      throw new Error("PayPal refund attempt identity is invalid")
    }
    const currency = normalizePaymentCurrency(request.currency)
    return paypalRefundResult(
      context,
      await this.request(context, "POST", `/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, {
        amount: {
          currency_code: currency.toUpperCase(),
          value: minorToPayPalValue(request.amountMinor, currency),
        },
        custom_id: refundAttemptId,
        invoice_id: boundedIdempotencyKey(request.idempotencyKey, 127),
        note_to_payer: request.reason?.slice(0, 255) || undefined,
      }, request.idempotencyKey),
      request.providerPaymentId
    )
  }

  async retrieveRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["retrieveRefund"]>>[1]
  ) {
    return paypalRefundResult(
      context,
      await this.request(context, "GET", `/v2/payments/refunds/${encodeURIComponent(request.providerRefundId)}`),
      request.providerPaymentId
    )
  }

  async listPaymentRefunds(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    identity?: Readonly<{
      refundAttemptId: string
      idempotencyKey: string | null
    }>
  ) {
    const refundAttemptId = identity?.refundAttemptId.trim()
    const idempotencyKey = identity?.idempotencyKey?.trim()
    if (!refundAttemptId || !idempotencyKey) {
      throw new Error("PayPal refund reconciliation requires exact Current identity")
    }
    const payment = await this.retrievePayment(context, providerPaymentId)
    const captureId =
      typeof payment.rawReference?.captureId === "string"
        ? payment.rawReference.captureId
        : payment.providerChargeId
    if (!captureId || payment.providerPaymentId !== providerPaymentId) {
      throw new Error("PayPal payment has no exact capture for refund reconciliation")
    }
    const expectedIdempotencyKey = boundedIdempotencyKey(idempotencyKey, 127)
    const now = new Date()
    const from = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000)
    const pageSize = 500
    const maximumPages = 20
    const byId = new Map<string, ProviderRefundResult>()
    for (let pageNumber = 1; pageNumber <= maximumPages; pageNumber += 1) {
      const query = new URLSearchParams({
        start_date: from.toISOString(),
        end_date: now.toISOString(),
        transaction_type: "T1107",
        fields: "transaction_info",
        balance_affecting_records_only: "Y",
        page_size: String(pageSize),
        page: String(pageNumber),
      })
      const page = await this.request(
        context,
        "GET",
        `/v1/reporting/transactions?${query}`
      )
      const rows = Array.isArray(page.transaction_details)
        ? page.transaction_details.filter(isRecord)
        : []
      for (const row of rows) {
        const result = paypalReportingRefund(context, row, {
          providerPaymentId,
          captureId,
          refundAttemptId,
          refundIdempotencyKey: expectedIdempotencyKey,
        })
        if (result) byId.set(result.providerRefundId, result)
      }
      const totalPages = numberAt(page, "total_pages")
      if (totalPages !== null && totalPages > maximumPages) {
        throw new Error("PayPal refund report exceeded the safe page limit")
      }
      if (
        rows.length < pageSize ||
        (totalPages !== null && pageNumber >= totalPages)
      ) {
        break
      }
    }
    return [...byId.values()]
  }

  async reconcile(
    context: ProviderExecutionContext,
    window: Parameters<NonNullable<PaymentProviderAdapter["reconcile"]>>[1]
  ) {
    if (
      !Number.isFinite(window.from.getTime()) ||
      !Number.isFinite(window.to.getTime()) ||
      window.from.getTime() >= window.to.getTime() ||
      window.to.getTime() - window.from.getTime() > 31 * 24 * 60 * 60 * 1000
    ) {
      throw new Error("PayPal reconciliation range must be positive and at most 31 days")
    }
    const pageNumber = paypalReportingPage(window.cursor ?? null)
    const pageSize = Math.min(500, Math.max(1, window.limit || 100))
    const query = new URLSearchParams({
      start_date: window.from.toISOString(),
      end_date: window.to.toISOString(),
      fields: "transaction_info",
      balance_affecting_records_only: "Y",
      page_size: String(pageSize),
      page: String(pageNumber),
    })
    const page = await this.request(
      context,
      "GET",
      `/v1/reporting/transactions?${query}`
    )
    const rows = Array.isArray(page.transaction_details)
      ? page.transaction_details.filter(isRecord)
      : []
    const payments = rows.flatMap((row) => {
      const payment = paypalReportingPayment(context, row)
      return payment ? [payment] : []
    })
    const totalPages = numberAt(page, "total_pages")
    const nextCursor =
      totalPages !== null && pageNumber < totalPages
        ? String(pageNumber + 1)
        : null
    return {
      payments,
      // Ambiguous refund writes use the parent-scoped listPaymentRefunds path,
      // which binds both Current references and the original capture. Broad
      // account reconciliation intentionally does not infer that relationship.
      refunds: [] as ProviderRefundResult[],
      nextCursor,
    }
  }

  async createCustomer(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    // PayPal's vault accepts a merchant-defined customer.id. Namespacing the
    // immutable local id keeps it stable without storing customer data in a
    // platform-owned PayPal account.
    return {
      // This is a local first-save correlation value, not a PayPal customer
      // ID. The customer-saved-card finalizer replaces it with PayPal's
      // generated vault customer ID after the first verified capture.
      providerCustomerId: `current_${createHash("sha256").update(`${context.account.studioId}:${request.localClientId}`).digest("hex").slice(0, 14)}`,
      email: request.email,
    }
  }

  async createPaymentMethodSetup(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createPaymentMethodSetup"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    const { setupFingerprint } = paypalSetupMetadata(request)
    const setup = await this.request(context, "POST", "/v3/vault/setup-tokens", {
      customer: {
        id: request.providerCustomerId,
        merchant_customer_id: request.localClientId.slice(0, 64),
      },
      payment_source: {
        card: {
          verification_method: "SCA_WHEN_REQUIRED",
          experience_context: {
            return_url: request.returnUrl,
            cancel_url: request.returnUrl,
            vault_instruction: "ON_CREATE_PAYMENT_TOKENS",
          },
        },
      },
    }, request.idempotencyKey)
    const providerSetupId = stringAt(setup, "id")
    const customerId = stringAt(setup, "customer", "id")
    if (!providerSetupId || customerId !== request.providerCustomerId) {
      throw new Error("PayPal returned a setup token for a different customer")
    }
    return {
      providerSetupId,
      status: "REQUIRES_ACTION" as const,
      presentation: {
        kind: "EMBEDDED_WEB" as const,
        sdk: "PAYPAL" as const,
        clientSecret: providerSetupId,
        publicKey: requirePayPalClientId(context),
        sessionId: providerSetupId,
        providerConfig: {
          currency: normalizePaymentCurrency(request.currency).toUpperCase(),
          environment: context.account.environment,
          setupFingerprint,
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
    if (providerConfirmationToken !== providerSetupId) {
      throw new Error("PayPal approved a different setup token")
    }
    const canonicalSetup = await this.request(
      context,
      "GET",
      `/v3/vault/setup-tokens/${encodeURIComponent(providerSetupId)}`
    )
    if (
      stringAt(canonicalSetup, "id") !== providerSetupId ||
      stringAt(canonicalSetup, "customer", "id") !== request.providerCustomerId
    ) {
      throw new Error("PayPal returned a different saved-method setup identity")
    }
    if (
      stringAt(canonicalSetup, "status") !== "APPROVED" ||
      stringAt(canonicalSetup, "payment_source", "card", "verification_status") !== "VERIFIED"
    ) {
      // A customer can return or retry before PayPal has finished approving
      // and verifying the setup token. Keep the setup pending so the shared
      // recovery layer returns SETUP_NOT_CONFIRMED instead of a generic 500;
      // no payment token, mandate, or billing authority is created here.
      return {
        providerSetupId,
        status: "REQUIRES_ACTION" as const,
        providerCustomerId: request.providerCustomerId,
        providerMandateId: null,
        usage: null,
        paymentMethod: null,
        metadata: {},
      }
    }
    const token = await this.request(context, "POST", "/v3/vault/payment-tokens", {
      payment_source: {
        token: { id: providerSetupId, type: "SETUP_TOKEN" },
      },
      customer: {
        id: request.providerCustomerId,
        merchant_customer_id: request.localClientId.slice(0, 64),
      },
    }, `${request.idempotencyKey}:vault`)
    const method = paypalTokenMethod(token, request.providerCustomerId)
    const stored = parseStoredPaymentMethod(method.providerPaymentMethodId)
    return {
      providerSetupId,
      status: "SUCCEEDED" as const,
      providerCustomerId: request.providerCustomerId,
      providerMandateId: stored.id,
      usage: request.usage,
      paymentMethod: method,
      metadata: paypalSetupMetadata(request).metadata,
    }
  }

  async retrievePaymentMethodSetup(
    context: ProviderExecutionContext,
    providerSetupId: string
  ) {
    const setup = await this.request(
      context,
      "GET",
      `/v3/vault/setup-tokens/${encodeURIComponent(providerSetupId)}`
    )
    if (stringAt(setup, "id") !== providerSetupId) {
      throw new Error("PayPal returned a different setup token")
    }
    return {
      providerSetupId,
      status: "REQUIRES_ACTION" as const,
      providerCustomerId: stringAt(setup, "customer", "id"),
      providerMandateId: null,
      usage: null,
      paymentMethod: null,
      metadata: {},
    }
  }

  async listPaymentMethods(
    context: ProviderExecutionContext,
    providerCustomerId: string
  ): Promise<ProviderPaymentMethod[]> {
    const rows: unknown[] = []
    for (let page = 1; page <= 10; page += 1) {
      const query = new URLSearchParams({
        customer_id: providerCustomerId,
        page_size: "5",
        page: String(page),
        total_required: "true",
      })
      const payload = await this.request(context, "GET", `/v3/vault/payment-tokens?${query}`)
      const values = Array.isArray(payload.payment_tokens) ? payload.payment_tokens : []
      rows.push(...values)
      const totalPages = numberAt(payload, "total_pages")
      if (values.length < 5 || (totalPages !== null && page >= totalPages)) break
    }
    return rows.map((value) => {
      if (!isRecord(value)) throw new Error("PayPal returned an invalid payment token")
      return paypalTokenMethod(value, providerCustomerId)
    })
  }

  async deletePaymentMethod(
    context: ProviderExecutionContext,
    providerPaymentMethodId: string
  ) {
    const stored = parseStoredPaymentMethod(providerPaymentMethodId)
    await this.request(context, "DELETE", `/v3/vault/payment-tokens/${encodeURIComponent(stored.id)}`)
  }

  async verifyAndNormalizeWebhook(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]
  ): Promise<ProviderWebhookEvent[]> {
    const authAlgo = headerValue(request.headers, "paypal-auth-algo")
    const certUrl = headerValue(request.headers, "paypal-cert-url")
    const transmissionId = headerValue(request.headers, "paypal-transmission-id")
    const transmissionSignature = headerValue(request.headers, "paypal-transmission-sig")
    const transmissionTime = headerValue(request.headers, "paypal-transmission-time")
    if (!authAlgo || !certUrl || !transmissionId || !transmissionSignature || !transmissionTime) {
      throw new Error("PayPal webhook signature headers are missing")
    }
    let event: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(request.rawBody)
      if (!isRecord(parsed)) throw new Error()
      event = parsed
    } catch {
      throw new Error("PayPal webhook payload is invalid")
    }
    const verification = await this.request(context, "POST", "/v1/notifications/verify-webhook-signature", {
      auth_algo: authAlgo,
      cert_url: certUrl,
      transmission_id: transmissionId,
      transmission_sig: transmissionSignature,
      transmission_time: transmissionTime,
      webhook_id: requireProviderCredential(context, "PayPal", "webhookId"),
      webhook_event: event,
    })
    if (stringAt(verification, "verification_status") !== "SUCCESS") {
      throw new Error("PayPal webhook signature is invalid")
    }
    const eventType = stringAt(event, "event_type") || "UNKNOWN"
    const resource = recordAt(event, "resource") || {}
    const rawResourceId = stringAt(resource, "id")
    const resourceType: ProviderWebhookEvent["resourceType"] = eventType.startsWith("PAYMENT.CAPTURE.REFUNDED") || eventType.startsWith("PAYMENT.REFUND.")
      ? "REFUND"
      : eventType.startsWith("PAYMENT.CAPTURE.") || eventType.startsWith("CHECKOUT.ORDER.")
        ? "PAYMENT"
        : eventType.startsWith("VAULT.")
          ? "PAYMENT_METHOD"
          : eventType.startsWith("CUSTOMER.DISPUTE.")
            ? "DISPUTE"
            : "UNKNOWN"
    const eventId = stringAt(event, "id") || createHash("sha256").update(request.rawBody).digest("hex")
    let normalizedPayload: Record<string, unknown> = event
    let normalizedStatus = stringAt(resource, "status")
    let resourceId = rawResourceId
    if (resourceType === "REFUND") {
      const amount = recordAt(resource, "amount")
      const currency = stringAt(amount, "currency_code")
      const value = stringAt(amount, "value")
      if (!currency || !value) {
        throw new Error("PayPal refund webhook amount is incomplete")
      }
      normalizedPayload = {
        ...event,
        refundAttemptId: stringAt(resource, "custom_id"),
        refundIdempotencyKey: stringAt(resource, "invoice_id"),
        amountMinor: paypalValueToMinor(value, currency),
        currency: normalizePaymentCurrency(currency),
      }
    }
    if (resourceType === "PAYMENT_METHOD" && rawResourceId) {
      const source = recordAt(resource, "payment_source")
      const eventKind = recordAt(source, "card")
        ? "card"
        : recordAt(source, "paypal")
          ? "paypal"
          : null
      resourceId = eventKind ? `${eventKind}:${rawResourceId}` : rawResourceId

      if (eventType === "VAULT.PAYMENT-TOKEN.CREATED") {
        const canonical = await this.request(
          context,
          "GET",
          `/v3/vault/payment-tokens/${encodeURIComponent(rawResourceId)}`
        )
        const canonicalCustomerId = stringAt(canonical, "customer", "id")
        if (!canonicalCustomerId || stringAt(canonical, "id") !== rawResourceId) {
          throw new Error("PayPal vault webhook did not match its canonical token")
        }
        const method = paypalTokenMethod(canonical, canonicalCustomerId)
        const webhookCustomerId = stringAt(resource, "customer", "id")
        if (webhookCustomerId && webhookCustomerId !== canonicalCustomerId) {
          throw new Error("PayPal vault webhook customer did not match its canonical token")
        }
        resourceId = method.providerPaymentMethodId
        normalizedStatus = "ACTIVE"
        normalizedPayload = {
          ...event,
          paypalVaultCreated: {
            providerCustomerId: canonicalCustomerId,
            merchantCustomerId:
              stringAt(canonical, "customer", "merchant_customer_id") || null,
            providerPaymentMethodId: method.providerPaymentMethodId,
            type: method.type,
            brand: method.brand,
            last4: method.last4,
            expiryMonth: method.expiryMonth,
            expiryYear: method.expiryYear,
          },
        }
      }
    }
    return [{
      provider: "PAYPAL",
      accountScopeId: context.account.accountScopeId,
      providerEventId: eventId,
      eventType,
      providerCreatedAt: safeDate(stringAt(event, "create_time")),
      resourceType,
      resourceId,
      normalizedStatus,
      payload: normalizedPayload,
    }]
  }
}
