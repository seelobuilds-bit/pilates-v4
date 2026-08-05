import { createHash } from "node:crypto"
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
  decimalStringToMinor,
  defaultProviderHttpClient,
  isRecord,
  minorToDecimalString,
  parseProviderJson,
  recordAt,
  requireProviderCredential,
  safeDate,
  stringAt,
  type ProviderHttpClient,
} from "./http"

export const SUMUP_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "HOSTED_CHECKOUT",
  "PAYMENTS",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "WEBHOOKS",
  "PAYMENT_RECONCILIATION",
])

const SUMUP_API_BASE = "https://api.sumup.com"

function sumupHeaders(context: ProviderExecutionContext) {
  return {
    Authorization: `Bearer ${requireProviderCredential(context, "SumUp", "apiKey", "accessToken")}`,
    "Content-Type": "application/json",
  }
}

async function sumupRequest(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  method: string,
  path: string,
  body?: Record<string, unknown>
) {
  const response = await http(`${SUMUP_API_BASE}${path}`, {
    method,
    headers: sumupHeaders(context),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return parseProviderJson("SumUp", response, ["x-request-id", "trace-id"])
}

async function sumupCollectionRequest(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  path: string
): Promise<unknown[]> {
  const response = await http(`${SUMUP_API_BASE}${path}`, {
    method: "GET",
    headers: sumupHeaders(context),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`SumUp request failed with HTTP ${response.status}`)
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error("SumUp returned an invalid JSON response") }
  if (Array.isArray(parsed)) return parsed
  if (isRecord(parsed) && Array.isArray(parsed.items)) return parsed.items
  throw new Error("SumUp returned an invalid collection response")
}

function amountToMinor(value: unknown, currency: string) {
  if (typeof value !== "number" && typeof value !== "string") {
    throw new Error("SumUp returned an invalid amount")
  }
  return decimalStringToMinor(String(value), currency)
}

function sumupPaymentStatus(value: string | null): ProviderPaymentResult["status"] {
  switch (value) {
    case "PAID":
    case "SUCCESSFUL":
    case "REFUNDED":
    case "PAID_OUT":
      return "SUCCEEDED"
    case "FAILED":
    case "REFUND_FAILED":
      return "FAILED"
    case "EXPIRED":
    case "CANCELLED":
      return "CANCELED"
    case "PENDING":
    default:
      return "PROCESSING"
  }
}

function checkoutPaymentResult(
  context: ProviderExecutionContext,
  checkout: Record<string, unknown>
): ProviderPaymentResult {
  const checkoutId = stringAt(checkout, "id")
  const currencyText = stringAt(checkout, "currency")
  if (!checkoutId || !currencyText) throw new Error("SumUp returned an incomplete checkout")
  const currency = normalizePaymentCurrency(currencyText)
  const transactions = Array.isArray(checkout.transactions) ? checkout.transactions : []
  const latest = transactions.length && isRecord(transactions.at(-1)) ? transactions.at(-1) as Record<string, unknown> : null
  const transactionId = stringAt(checkout, "transaction_id") || stringAt(latest, "id")
  const status = stringAt(latest, "status") || stringAt(checkout, "status")
  return {
    provider: "SUMUP",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: `checkout:${checkoutId}`,
    providerChargeId: transactionId,
    status: sumupPaymentStatus(status),
    amountMinor: amountToMinor(checkout.amount, currency),
    currency,
    customerId: stringAt(checkout, "customer_id"),
    paymentMethodId:
      stringAt(checkout, "customer_id") &&
      stringAt(checkout, "payment_instrument", "token")
        ? encodePaymentMethod(
            stringAt(checkout, "customer_id")!,
            stringAt(checkout, "payment_instrument", "token")!
          )
        : null,
    mandateId: stringAt(checkout, "mandate", "status") === "active"
      ? stringAt(checkout, "payment_instrument", "token")
      : null,
    providerCreatedAt: safeDate(stringAt(checkout, "date")),
    rawReference: {
      checkoutReference: stringAt(checkout, "checkout_reference"),
      checkoutStatus: stringAt(checkout, "status"),
      transactionId,
      transactionCode: stringAt(checkout, "transaction_code") || stringAt(latest, "transaction_code"),
    },
  }
}

function transactionPaymentResult(
  context: ProviderExecutionContext,
  transaction: Record<string, unknown>
): ProviderPaymentResult {
  const id = stringAt(transaction, "id") || stringAt(transaction, "transaction_id")
  const currencyText = stringAt(transaction, "currency")
  if (!id || !currencyText) throw new Error("SumUp returned an incomplete transaction")
  const currency = normalizePaymentCurrency(currencyText)
  const card = recordAt(transaction, "card")
  return {
    provider: "SUMUP",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: `transaction:${id}`,
    providerChargeId: id,
    status: sumupPaymentStatus(stringAt(transaction, "simple_status") || stringAt(transaction, "status")),
    amountMinor: amountToMinor(transaction.amount, currency),
    currency,
    paymentMethodId: null,
    providerCreatedAt: safeDate(stringAt(transaction, "timestamp")),
    rawReference: {
      transactionCode: stringAt(transaction, "transaction_code"),
      merchantCode: stringAt(transaction, "merchant_code"),
      checkoutReference: stringAt(transaction, "checkout_reference"),
      paymentType: stringAt(transaction, "payment_type"),
      cardBrand: stringAt(card, "type"),
      cardLast4: stringAt(card, "last_4_digits"),
    },
  }
}

function parseSumupResourceId(value: string) {
  const index = value.indexOf(":")
  if (index <= 0) return { kind: "unknown", id: value }
  const kind = value.slice(0, index)
  const id = value.slice(index + 1)
  if (!id || !["checkout", "transaction"].includes(kind)) {
    throw new Error("SumUp payment reference is invalid")
  }
  return { kind, id }
}

function encodePaymentMethod(customerId: string, token: string) {
  return `sumup:${Buffer.from(JSON.stringify({ customerId, token })).toString("base64url")}`
}

function parsePaymentMethod(value: string) {
  if (!value.startsWith("sumup:")) throw new Error("SumUp saved payment method reference is invalid")
  let parsed: unknown
  try { parsed = JSON.parse(Buffer.from(value.slice(6), "base64url").toString("utf8")) } catch {
    throw new Error("SumUp saved payment method reference is invalid")
  }
  if (!isRecord(parsed) || !stringAt(parsed, "customerId") || !stringAt(parsed, "token")) {
    throw new Error("SumUp saved payment method reference is invalid")
  }
  return { customerId: stringAt(parsed, "customerId")!, token: stringAt(parsed, "token")! }
}

function merchantCode(context: ProviderExecutionContext) {
  const value = context.account.externalMerchantAccountId.trim()
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(value)) throw new Error("SumUp merchant code is invalid")
  return value
}

async function createSumupCheckout(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1],
  hosted: boolean,
  webhookUrl: string
) {
  const currency = normalizePaymentCurrency(request.currency)
  return sumupRequest(http, context, "POST", "/v0.1/checkouts", {
    checkout_reference: boundedIdempotencyKey(request.idempotencyKey, 90),
    amount: Number(minorToDecimalString(assertMinorAmount(request.amountMinor), currency)),
    currency: currency.toUpperCase(),
    merchant_code: merchantCode(context),
    description: request.description,
    return_url: webhookUrl,
    redirect_url: request.returnUrl,
    customer_id: request.customerId || undefined,
    purpose: "CHECKOUT",
    hosted_checkout: hosted ? { enabled: true } : undefined,
  })
}

export class SumUpPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "SUMUP" as const
  readonly capabilities = SUMUP_PROVIDER_CAPABILITIES

  constructor(
    private readonly http: ProviderHttpClient = defaultProviderHttpClient,
    private readonly webhookBaseUrl: () => string | undefined = () => process.env.PAYMENT_PROVIDER_WEBHOOK_BASE_URL
  ) {}

  private webhookUrl(context: ProviderExecutionContext) {
    let base: URL
    try { base = new URL(this.webhookBaseUrl() || "") } catch {
      throw new Error("SumUp webhook base URL is not configured")
    }
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
      throw new Error("SumUp webhook base URL must be a clean HTTPS origin or path")
    }
    return new URL(
      `/api/payments/webhooks/SUMUP/${encodeURIComponent(context.account.providerAccountId)}`,
      base
    ).toString()
  }

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    const code = merchantCode(context)
    const merchant = await sumupRequest(this.http, context, "GET", `/v0.1/merchants/${encodeURIComponent(code)}`)
    const returnedCode = stringAt(merchant, "merchant_code")
    const matches = returnedCode === code
    const business = recordAt(merchant, "company")
    const address = recordAt(business, "address")
    return {
      valid: matches,
      chargesEnabled: matches,
      payoutsEnabled: matches,
      merchantId: returnedCode,
      businessName: stringAt(business, "name"),
      country: stringAt(address, "country"),
      defaultCurrency: stringAt(merchant, "default_currency")?.toLowerCase() || null,
      problems: matches ? [] : ["The credential returned a different SumUp merchant"],
      capabilities: [...this.capabilities],
    }
  }

  async createCheckoutSession(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    if (request.presentationPreference && !["AUTO", "HOSTED_REDIRECT"].includes(request.presentationPreference)) {
      throw new Error("SumUp adapter currently exposes Hosted Checkout only")
    }
    if (request.captureMode === "MANUAL") throw new Error("SumUp hosted checkout does not expose manual capture")
    if (request.savePaymentMethod) {
      throw new Error("SumUp recurring setup requires its embedded Payment Widget consent flow")
    }
    const checkout = await createSumupCheckout(this.http, context, request, true, this.webhookUrl(context))
    const result = checkoutPaymentResult(context, checkout)
    const url = stringAt(checkout, "hosted_checkout_url")
    if (!url) throw new Error("SumUp did not return a Hosted Checkout URL")
    return {
      provider: "SUMUP" as const,
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: result.providerPaymentId,
      providerSessionId: result.providerPaymentId.slice("checkout:".length),
      status: result.status === "PROCESSING" ? "REQUIRES_ACTION" as const : result.status,
      presentation: { kind: "HOSTED_REDIRECT" as const, url },
      expiresAt: safeDate(stringAt(checkout, "valid_until")),
      rawReference: result.rawReference,
    }
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string) {
    const reference = parseSumupResourceId(providerPaymentId)
    if (reference.kind === "transaction") {
      const query = new URLSearchParams({ id: reference.id })
      return transactionPaymentResult(
        context,
        await sumupRequest(this.http, context, "GET", `/v2.1/merchants/${encodeURIComponent(merchantCode(context))}/transactions?${query}`)
      )
    }
    return checkoutPaymentResult(
      context,
      await sumupRequest(this.http, context, "GET", `/v0.1/checkouts/${encodeURIComponent(reference.id)}`)
    )
  }

  async cancelPayment(context: ProviderExecutionContext, providerPaymentId: string) {
    const reference = parseSumupResourceId(providerPaymentId)
    if (reference.kind !== "checkout") throw new Error("Only an unprocessed SumUp checkout can be canceled")
    await sumupRequest(this.http, context, "DELETE", `/v0.1/checkouts/${encodeURIComponent(reference.id)}`)
    const checkout = await sumupRequest(this.http, context, "GET", `/v0.1/checkouts/${encodeURIComponent(reference.id)}`)
    return checkoutPaymentResult(context, checkout)
  }

  async chargeSavedPaymentMethod(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    if (!request.paymentMethodId || !request.customerId || !request.mandateId) {
      throw new Error("SumUp recurring charging requires a customer, saved instrument, and Current-verified mandate")
    }
    const stored = parsePaymentMethod(request.paymentMethodId)
    if (stored.customerId !== request.customerId) throw new Error("SumUp saved instrument belongs to a different customer")
    const checkout = await createSumupCheckout(this.http, context, request, false, this.webhookUrl(context))
    const checkoutId = stringAt(checkout, "id")
    if (!checkoutId) throw new Error("SumUp did not return a checkout ID")
    const processed = await sumupRequest(this.http, context, "PUT", `/v0.1/checkouts/${encodeURIComponent(checkoutId)}`, {
      payment_type: "card",
      token: stored.token,
      customer_id: stored.customerId,
    })
    return checkoutPaymentResult(context, processed)
  }

  async createRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]
  ): Promise<ProviderRefundResult> {
    const reference = parseSumupResourceId(request.providerPaymentId)
    let transactionId = reference.id
    if (reference.kind !== "transaction") {
      const checkout = await sumupRequest(this.http, context, "GET", `/v0.1/checkouts/${encodeURIComponent(reference.id)}`)
      const transactions = Array.isArray(checkout.transactions) ? checkout.transactions : []
      const latest = transactions.length && isRecord(transactions.at(-1)) ? transactions.at(-1) as Record<string, unknown> : null
      transactionId = stringAt(checkout, "transaction_id") || stringAt(latest, "id") || ""
      if (!transactionId) throw new Error("SumUp checkout has no refundable transaction")
    }
    const currency = normalizePaymentCurrency(request.currency)
    await sumupRequest(
      this.http,
      context,
      "POST",
      `/v1.0/merchants/${encodeURIComponent(merchantCode(context))}/payments/${encodeURIComponent(transactionId)}/refunds`,
      { amount: Number(minorToDecimalString(assertMinorAmount(request.amountMinor), currency)) }
    )
    return {
      provider: "SUMUP",
      accountScopeId: context.account.accountScopeId,
      providerRefundId: `requested:${createHash("sha256").update(request.idempotencyKey).digest("hex")}`,
      providerPaymentId: request.providerPaymentId,
      status: "PROCESSING",
      amountMinor: request.amountMinor,
      currency,
      providerCreatedAt: new Date(),
      rawReference: { transactionId, providerReturnsNoRefundId: true },
    }
  }

  async createCustomer(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]
  ) {
    const id = boundedIdempotencyKey(request.localClientId, 255)
    const customer = await sumupRequest(this.http, context, "POST", "/v0.1/customers", {
      customer_id: id,
      personal_details: {
        first_name: request.firstName || undefined,
        last_name: request.lastName || undefined,
        email: request.email,
        phone: request.phone || undefined,
      },
    })
    const returned = stringAt(customer, "customer_id")
    if (returned !== id) throw new Error("SumUp returned a different customer ID")
    return { providerCustomerId: returned, email: stringAt(customer, "personal_details", "email") }
  }

  async listPaymentMethods(
    context: ProviderExecutionContext,
    providerCustomerId: string
  ): Promise<ProviderPaymentMethod[]> {
    const values = await sumupCollectionRequest(
      this.http,
      context,
      `/v0.1/customers/${encodeURIComponent(providerCustomerId)}/payment-instruments`
    )
    return values.flatMap((value) => {
      if (!isRecord(value)) return []
      const token = stringAt(value, "token")
      if (!token) return []
      const mandate = recordAt(value, "mandate")
      const active = stringAt(mandate, "status") === "active"
      return [{
        providerPaymentMethodId: encodePaymentMethod(providerCustomerId, token),
        providerCustomerId,
        type: "CARD",
        brand: stringAt(value, "card", "type"),
        last4: stringAt(value, "card", "last_4_digits"),
        expiryMonth: null,
        expiryYear: null,
        reusable: active && stringAt(mandate, "merchant_code") === merchantCode(context),
        status: active && stringAt(mandate, "merchant_code") === merchantCode(context)
          ? "ACTIVE" as const
          : "INACTIVE" as const,
      }]
    })
  }

  async deletePaymentMethod(context: ProviderExecutionContext, providerPaymentMethodId: string) {
    const stored = parsePaymentMethod(providerPaymentMethodId)
    await sumupRequest(
      this.http,
      context,
      "DELETE",
      `/v0.1/customers/${encodeURIComponent(stored.customerId)}/payment-instruments/${encodeURIComponent(stored.token)}`
    )
  }

  async verifyAndNormalizeWebhook(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]
  ): Promise<ProviderWebhookEvent[]> {
    let payload: unknown
    try { payload = JSON.parse(request.rawBody) } catch { throw new Error("SumUp webhook payload is invalid") }
    if (!isRecord(payload) || stringAt(payload, "event_type") !== "CHECKOUT_STATUS_CHANGED") {
      throw new Error("SumUp webhook payload is invalid")
    }
    const checkoutId = stringAt(payload, "id")
    if (!checkoutId) throw new Error("SumUp webhook checkout ID is missing")
    // SumUp does not sign checkout webhooks. Its official verification model is to fetch the
    // resource independently and trust only that authenticated response.
    const checkout = await sumupRequest(this.http, context, "GET", `/v0.1/checkouts/${encodeURIComponent(checkoutId)}`)
    if (stringAt(checkout, "id") !== checkoutId || stringAt(checkout, "merchant_code") !== merchantCode(context)) {
      throw new Error("SumUp webhook could not be verified against the merchant checkout")
    }
    const result = checkoutPaymentResult(context, checkout)
    const fingerprint = [checkoutId, result.status, result.providerChargeId || ""].join(":")
    return [{
      provider: "SUMUP",
      accountScopeId: context.account.accountScopeId,
      providerEventId: createHash("sha256").update(fingerprint).digest("hex"),
      eventType: "CHECKOUT_STATUS_CHANGED",
      providerCreatedAt: result.providerCreatedAt || null,
      resourceType: "PAYMENT",
      resourceId: result.providerPaymentId,
      normalizedStatus: result.status,
      payload: {
        checkoutId,
        merchantCode: merchantCode(context),
        status: result.status,
        transactionId: result.providerChargeId || null,
        amountMinor: result.amountMinor,
        currency: result.currency,
      },
    }]
  }

  async reconcile(
    context: ProviderExecutionContext,
    window: Parameters<NonNullable<PaymentProviderAdapter["reconcile"]>>[1]
  ) {
    const limit = Math.max(1, Math.min(window.limit || 100, 200))
    const query = new URLSearchParams({
      oldest_time: window.from.toISOString(),
      newest_time: window.to.toISOString(),
      limit: String(limit),
      order: "ascending",
    })
    query.append("types[]", "PAYMENT")
    if (window.cursor) query.set("oldest_ref", window.cursor)
    const values = await sumupCollectionRequest(
      this.http,
      context,
      `/v2.1/merchants/${encodeURIComponent(merchantCode(context))}/transactions/history?${query}`
    )
    const payments = values.flatMap((value) => isRecord(value) ? [transactionPaymentResult(context, value)] : [])
    const last = values.at(-1)
    const nextCursor = values.length === limit && isRecord(last)
      ? stringAt(last, "id") || stringAt(last, "transaction_id")
      : null
    return {
      payments,
      refunds: [],
      nextCursor,
    }
  }
}
