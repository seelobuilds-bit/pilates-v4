import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import type {
  PaymentProviderCapability,
  ProviderExecutionContext,
  ProviderPaymentMethod,
  ProviderPaymentResult,
  ProviderRefundResult,
  ProviderSubscriptionResult,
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

function usesMollieOrganizationCredential(context: ProviderExecutionContext) {
  return Boolean(context.credentials.accessToken?.trim())
}

function mollieModeBody(context: ProviderExecutionContext) {
  return usesMollieOrganizationCredential(context) && context.account.environment === "SANDBOX"
    ? { testmode: true as const }
    : {}
}

function molliePaymentScopeBody(context: ProviderExecutionContext) {
  return {
    ...(usesMollieOrganizationCredential(context)
      ? { profileId: context.account.externalMerchantAccountId }
      : {}),
    ...mollieModeBody(context),
  }
}

function withMollieModeQuery(context: ProviderExecutionContext, path: string) {
  if (!usesMollieOrganizationCredential(context) || context.account.environment !== "SANDBOX") return path
  const separator = path.includes("?") ? "&" : "?"
  return `${path}${separator}testmode=true`
}

function assertMollieProfile(context: ProviderExecutionContext, resource: Record<string, unknown>) {
  const profileId = requiredString(resource.profileId, "profileId", "Mollie")
  if (profileId !== context.account.externalMerchantAccountId) {
    throw new Error("Mollie resource belongs to a different payment profile")
  }
  return profileId
}

function parseMollieSubscriptionReference(context: ProviderExecutionContext, value: string) {
  const [profileId, customerId, subscriptionId, extra] = value.split(":")
  if (
    !profileId?.startsWith("pfl_") ||
    !customerId?.startsWith("cst_") ||
    !subscriptionId?.startsWith("sub_") ||
    extra
  ) {
    throw new Error("Mollie subscription reference is invalid")
  }
  if (profileId !== context.account.externalMerchantAccountId) {
    throw new Error("Mollie subscription belongs to a different payment profile")
  }
  return { customerId, subscriptionId }
}

export const MOLLIE_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "HOSTED_CHECKOUT",
  "PAYMENTS",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "PROVIDER_SUBSCRIPTIONS",
  "WEBHOOKS",
  "PAYMENT_RECONCILIATION",
])

const THREE_DECIMAL = new Set(["bhd", "iqd", "jod", "kwd", "lyd", "omr", "tnd"])
const ZERO_DECIMAL = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"])

function amountDecimals(currency: string) {
  return THREE_DECIMAL.has(currency) ? 3 : ZERO_DECIMAL.has(currency) ? 0 : 2
}

function minorToValue(amountMinor: number, currency: string) {
  const decimals = amountDecimals(currency)
  const divisor = 10 ** decimals
  return `${Math.floor(amountMinor / divisor)}${decimals ? `.${String(amountMinor % divisor).padStart(decimals, "0")}` : ""}`
}

function valueToMinor(value: unknown, currency: string) {
  const text = requiredString(value, "amount.value", "Mollie")
  if (!/^\d+(?:\.\d+)?$/.test(text)) throw new Error("Mollie returned an invalid amount")
  const decimals = amountDecimals(currency)
  const [whole, fractional = ""] = text.split(".")
  if (fractional.length > decimals) throw new Error("Mollie returned an amount with invalid precision")
  return Number(whole) * 10 ** decimals + Number(fractional.padEnd(decimals, "0"))
}

function mollieStatus(value: unknown) {
  switch (value) {
    case "paid": return "SUCCEEDED" as const
    case "failed": return "FAILED" as const
    case "canceled":
    case "expired": return "CANCELED" as const
    case "open": return "REQUIRES_ACTION" as const
    default: return "PROCESSING" as const
  }
}

function subscriptionStatus(value: unknown): ProviderSubscriptionResult["status"] {
  switch (value) {
    case "active": return "ACTIVE"
    case "pending": return "PENDING"
    case "suspended": return "PAUSED"
    case "canceled": return "CANCELED"
    case "completed": return "ENDED"
    default: return "PAST_DUE"
  }
}

function mollieRefundStatus(value: unknown) {
  switch (value) {
    case "refunded": return "SUCCEEDED" as const
    case "failed": return "FAILED" as const
    case "canceled": return "CANCELED" as const
    default: return "PROCESSING" as const
  }
}

function dateOrNull(value: unknown) {
  if (typeof value !== "string") return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function paymentResult(context: ProviderExecutionContext, raw: unknown): ProviderPaymentResult {
  const payment = requireObject(raw, "Mollie")
  const profileId = assertMollieProfile(context, payment)
  const amount = requireObject(payment.amount, "Mollie")
  const metadata = isRecord(payment.metadata) ? payment.metadata : {}
  const currency = normalizePaymentCurrency(amount.currency)
  const links = payment._links && typeof payment._links === "object" ? payment._links as Record<string, unknown> : {}
  const checkout = links.checkout && typeof links.checkout === "object" ? links.checkout as Record<string, unknown> : {}
  return {
    provider: "MOLLIE",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: requiredString(payment.id, "id", "Mollie"),
    status: mollieStatus(payment.status),
    amountMinor: valueToMinor(amount.value, currency),
    currency,
    failureMessage: optionalString(payment.details),
    customerId: optionalString(payment.customerId),
    paymentMethodId: optionalString(payment.mandateId),
    mandateId: optionalString(payment.mandateId),
    requiresActionUrl: optionalString(checkout.href),
    providerCreatedAt: dateOrNull(payment.createdAt),
    rawReference: {
      profileId,
      status: optionalString(payment.status),
      sequenceType: optionalString(payment.sequenceType),
      subscriptionId: optionalString(payment.subscriptionId),
      localPaymentId: optionalString(metadata.localPaymentId),
    },
  }
}

function refundResult(context: ProviderExecutionContext, raw: unknown): ProviderRefundResult {
  const refund = requireObject(raw, "Mollie")
  const amount = requireObject(refund.amount, "Mollie")
  const metadata = refund.metadata && typeof refund.metadata === "object" && !Array.isArray(refund.metadata)
    ? refund.metadata as Record<string, unknown>
    : {}
  const currency = normalizePaymentCurrency(amount.currency)
  return {
    provider: "MOLLIE",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: requiredString(refund.id, "id", "Mollie"),
    providerPaymentId: requiredString(refund.paymentId, "paymentId", "Mollie"),
    status: mollieRefundStatus(refund.status),
    amountMinor: valueToMinor(amount.value, currency),
    currency,
    providerCreatedAt: dateOrNull(refund.createdAt),
    rawReference: {
      status: optionalString(refund.status),
      refundAttemptId: optionalString(metadata.refundAttemptId),
      refundIdempotencyKey: optionalString(metadata.refundIdempotencyKey),
    },
  }
}

export class MolliePaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "MOLLIE" as const
  readonly capabilities = MOLLIE_PROVIDER_CAPABILITIES
  readonly refundSettlementObservation = "RECONCILIATION" as const
  readonly hostedCheckoutCanSavePaymentMethod = true as const

  constructor(
    private readonly http: ProviderHttpClient = defaultProviderHttpClient,
    private readonly webhookBaseUrl: () => string | undefined = () => process.env.PAYMENT_PROVIDER_WEBHOOK_BASE_URL
  ) {}

  private baseUrl() { return "https://api.mollie.com/v2" }

  private webhookUrl(context: ProviderExecutionContext) {
    const configuredWebhookBase = this.webhookBaseUrl()
    let webhookBase: URL
    try { webhookBase = new URL(configuredWebhookBase || "") } catch { throw new Error("Mollie webhook base URL is not configured") }
    if (webhookBase.protocol !== "https:" || webhookBase.username || webhookBase.password || webhookBase.hash || webhookBase.search) {
      throw new Error("Mollie webhook base URL must be a clean HTTPS origin or path")
    }
    return new URL(`/api/payments/webhooks/MOLLIE/${encodeURIComponent(context.account.providerAccountId)}`, webhookBase).toString()
  }

  private headers(context: ProviderExecutionContext, idempotencyKey?: string) {
    const token = requireProviderCredential(context, "Mollie", "apiKey", "accessToken")
    return {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    }
  }

  private async request(context: ProviderExecutionContext, method: "GET" | "POST" | "DELETE", path: string, body?: unknown, idempotencyKey?: string) {
    const response = await this.http(`${this.baseUrl()}${path}`, {
      method,
      headers: this.headers(context, idempotencyKey),
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`Mollie request failed with HTTP ${response.status}`)
    if (!text) return {}
    try { return JSON.parse(text) as unknown } catch { throw new Error("Mollie returned invalid JSON") }
  }

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    const profile = requireObject(await this.request(context, "GET", `/profiles/${encodeURIComponent(context.account.externalMerchantAccountId)}`), "Mollie")
    const id = requiredString(profile.id, "id", "Mollie")
    const matches = id === context.account.externalMerchantAccountId
    const status = optionalString(profile.status)
    const enabled = status === "verified" || status === "active"
    return {
      valid: matches && enabled,
      chargesEnabled: matches && enabled,
      payoutsEnabled: matches && enabled,
      merchantId: id,
      businessName: optionalString(profile.name),
      country: null,
      defaultCurrency: null,
      problems: [...(!matches ? ["The credential belongs to a different Mollie profile"] : []), ...(!enabled ? [`Mollie profile is ${status || "not enabled"}`] : [])],
      capabilities: [...this.capabilities],
    }
  }

  async createCheckoutSession(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (request.presentationPreference && !["AUTO", "HOSTED_REDIRECT"].includes(request.presentationPreference)) {
      throw new Error("Mollie adapter only supports hosted checkout")
    }
    if (request.captureMode === "MANUAL") throw new Error("Mollie adapter does not expose manual capture")
    const currency = normalizePaymentCurrency(request.currency)
    const webhookUrl = this.webhookUrl(context)
    if (request.savePaymentMethod && !request.customerId) {
      throw new Error("Mollie mandate setup requires a customer")
    }
    const payment = requireObject(await this.request(context, "POST", "/payments", {
      amount: { currency: currency.toUpperCase(), value: minorToValue(assertMinorAmount(request.amountMinor), currency) },
      description: request.description,
      redirectUrl: request.returnUrl,
      cancelUrl: request.cancelUrl || request.returnUrl,
      webhookUrl,
      customerId: request.customerId || undefined,
      sequenceType: request.savePaymentMethod ? "first" : "oneoff",
      metadata: { ...request.metadata, localPaymentId: request.localPaymentId },
      ...molliePaymentScopeBody(context),
    }, request.idempotencyKey), "Mollie")
    const result = paymentResult(context, payment)
    if (!result.requiresActionUrl) throw new Error("Mollie did not return a checkout URL")
    return {
      provider: "MOLLIE" as const,
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: result.providerPaymentId,
      providerSessionId: result.providerPaymentId,
      status: result.status,
      presentation: { kind: "HOSTED_REDIRECT" as const, url: result.requiresActionUrl },
      expiresAt: dateOrNull(payment.expiresAt),
      rawReference: result.rawReference,
    }
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string) {
    return paymentResult(context, await this.request(
      context,
      "GET",
      withMollieModeQuery(context, `/payments/${encodeURIComponent(providerPaymentId)}`)
    ))
  }

  async chargeSavedPaymentMethod(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (!request.customerId || !request.mandateId) {
      throw new Error("Mollie recurring charging requires a customer and Current-verified Mollie mandate")
    }
    const currency = normalizePaymentCurrency(request.currency)
    return paymentResult(context, await this.request(context, "POST", "/payments", {
      amount: { currency: currency.toUpperCase(), value: minorToValue(assertMinorAmount(request.amountMinor), currency) },
      description: request.description,
      customerId: request.customerId,
      mandateId: request.mandateId,
      sequenceType: "recurring",
      metadata: { ...request.metadata, localPaymentId: request.localPaymentId },
      ...molliePaymentScopeBody(context),
    }, request.idempotencyKey))
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    // OAuth credentials can span several profiles. Verify the parent payment before
    // issuing a refund so one location can never refund another profile's payment.
    await this.retrievePayment(context, request.providerPaymentId)
    const currency = normalizePaymentCurrency(request.currency)
    const raw = requireObject(await this.request(context, "POST", `/payments/${encodeURIComponent(request.providerPaymentId)}/refunds`, {
      amount: { currency: currency.toUpperCase(), value: minorToValue(assertMinorAmount(request.amountMinor), currency) },
      description: request.reason || undefined,
      metadata: request.metadata,
      ...mollieModeBody(context),
    }, request.idempotencyKey), "Mollie")
    if (!raw.paymentId) raw.paymentId = request.providerPaymentId
    return refundResult(context, raw)
  }

  async retrieveRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["retrieveRefund"]>>[1]
  ) {
    // An organization access token can see several profiles. Reading the
    // exact parent payment first proves that this refund belongs to the
    // configured studio profile before the refund result is accepted.
    await this.retrievePayment(context, request.providerPaymentId)
    return refundResult(
      context,
      await this.request(
        context,
        "GET",
        withMollieModeQuery(
          context,
          `/payments/${encodeURIComponent(request.providerPaymentId)}/refunds/${encodeURIComponent(request.providerRefundId)}`
        )
      )
    )
  }

  async createCustomer(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]) {
    const customer = requireObject(await this.request(context, "POST", "/customers", {
      name: [request.firstName, request.lastName].filter(Boolean).join(" ") || undefined,
      email: request.email,
      metadata: { ...request.metadata, localClientId: request.localClientId },
      ...mollieModeBody(context),
    }, request.idempotencyKey), "Mollie")
    return { providerCustomerId: requiredString(customer.id, "id", "Mollie"), email: optionalString(customer.email) }
  }

  async listPaymentMethods(context: ProviderExecutionContext, providerCustomerId: string): Promise<ProviderPaymentMethod[]> {
    const page = requireObject(await this.request(
      context,
      "GET",
      withMollieModeQuery(context, `/customers/${encodeURIComponent(providerCustomerId)}/mandates?limit=250`)
    ), "Mollie")
    const embedded = requireObject(page._embedded || {}, "Mollie")
    const mandates = Array.isArray(embedded.mandates) ? embedded.mandates : []
    return mandates.map((value) => {
      const mandate = requireObject(value, "Mollie")
      const details = mandate.details && typeof mandate.details === "object" ? mandate.details as Record<string, unknown> : {}
      return {
        providerPaymentMethodId: requiredString(mandate.id, "mandate.id", "Mollie"),
        providerCustomerId,
        type: optionalString(mandate.method)?.toUpperCase() || "UNKNOWN",
        brand: optionalString(details.cardLabel),
        last4: optionalString(details.cardNumber)?.slice(-4) || null,
        expiryMonth: null,
        expiryYear: null,
        reusable: mandate.status === "valid",
        status: mandate.status === "valid" ? "ACTIVE" as const : mandate.status === "expired" ? "EXPIRED" as const : "INACTIVE" as const,
      }
    })
  }

  async createSubscription(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createSubscription"]>>[1]) {
    if (!request.providerPaymentMethodId) throw new Error("Mollie subscription requires a verified mandate")
    const currency = normalizePaymentCurrency(request.currency)
    const unit = request.interval === "DAY" ? "days" : request.interval === "WEEK" ? "weeks" : "months"
    const intervalCount = request.interval === "YEAR" ? request.intervalCount * 12 : request.intervalCount
    if (request.interval === "YEAR" && intervalCount > 12) throw new Error("Mollie subscription intervals cannot exceed one year")
    const subscription = requireObject(await this.request(context, "POST", `/customers/${encodeURIComponent(request.providerCustomerId)}/subscriptions`, {
      amount: { currency: currency.toUpperCase(), value: minorToValue(assertMinorAmount(request.amountMinor), currency) },
      interval: `${intervalCount} ${unit}`,
      startDate: request.startsAt.toISOString().slice(0, 10),
      description: request.description,
      mandateId: request.providerPaymentMethodId,
      metadata: { ...request.metadata, localSubscriptionId: request.localSubscriptionId },
      webhookUrl: this.webhookUrl(context),
      ...molliePaymentScopeBody(context),
    }, request.idempotencyKey), "Mollie")
    return this.mapSubscription(context, subscription, request.providerCustomerId)
  }

  private mapSubscription(context: ProviderExecutionContext, raw: unknown, customerId: string): ProviderSubscriptionResult {
    const subscription = requireObject(raw, "Mollie")
    const id = requiredString(subscription.id, "id", "Mollie")
    return {
      // Mollie's subscription response does not expose profileId and its retrieve/cancel
      // endpoints are customer-scoped. Persist all three immutable IDs together so a
      // broad OAuth token can never replay this reference against another profile.
      providerSubscriptionId: `${context.account.externalMerchantAccountId}:${customerId}:${id}`,
      status: subscriptionStatus(subscription.status),
      currentPeriodStart: dateOrNull(subscription.startDate),
      currentPeriodEnd: dateOrNull(subscription.nextPaymentDate),
      cancelAtPeriodEnd: false,
    }
  }

  async retrieveSubscription(context: ProviderExecutionContext, providerSubscriptionId: string) {
    const { customerId, subscriptionId } = parseMollieSubscriptionReference(context, providerSubscriptionId)
    return this.mapSubscription(context, await this.request(
      context,
      "GET",
      withMollieModeQuery(context, `/customers/${encodeURIComponent(customerId)}/subscriptions/${encodeURIComponent(subscriptionId)}`)
    ), customerId)
  }

  async cancelSubscription(context: ProviderExecutionContext, providerSubscriptionId: string, atPeriodEnd: boolean) {
    if (atPeriodEnd) throw new Error("Mollie only exposes immediate subscription cancellation through this adapter")
    const { customerId, subscriptionId } = parseMollieSubscriptionReference(context, providerSubscriptionId)
    const raw = await this.request(
      context,
      "DELETE",
      `/customers/${encodeURIComponent(customerId)}/subscriptions/${encodeURIComponent(subscriptionId)}`,
      mollieModeBody(context)
    )
    return this.mapSubscription(context, raw, customerId)
  }

  async verifyAndNormalizeWebhook(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]): Promise<ProviderWebhookEvent[]> {
    // Mollie webhook notifications are unsigned IDs. Authenticity and current state are
    // established by retrieving that exact resource with this merchant's credential.
    const contentType = headerValue(request.headers, "content-type") || ""
    let id: string | null = null
    if (contentType.includes("application/json")) {
      const parsed = requireObject(JSON.parse(request.rawBody), "Mollie")
      id = optionalString(parsed.id)
    } else {
      id = new URLSearchParams(request.rawBody).get("id")
    }
    if (!id || !/^tr_[A-Za-z0-9]+$/.test(id)) throw new Error("Mollie webhook payment id is invalid")
    const payment = await this.retrievePayment(context, id)
    if (payment.providerPaymentId !== id) throw new Error("Mollie webhook resource mismatch")
    return [{
      provider: "MOLLIE",
      accountScopeId: context.account.accountScopeId,
      providerEventId: `payment:${id}:${payment.status}`,
      eventType: `payment.${payment.status.toLowerCase()}`,
      providerCreatedAt: payment.providerCreatedAt || null,
      resourceType: "PAYMENT",
      resourceId: id,
      normalizedStatus: payment.status,
      payload: { id, status: payment.status, amountMinor: payment.amountMinor, currency: payment.currency },
    }]
  }

  async reconcile(context: ProviderExecutionContext, window: Parameters<NonNullable<PaymentProviderAdapter["reconcile"]>>[1]) {
    const limit = Math.min(250, Math.max(1, window.limit || 100))
    const query = new URLSearchParams({ limit: String(limit) })
    if (window.cursor) query.set("from", window.cursor)
    if (usesMollieOrganizationCredential(context)) {
      query.set("profileId", context.account.externalMerchantAccountId)
      if (context.account.environment === "SANDBOX") query.set("testmode", "true")
    }
    const page = requireObject(await this.request(context, "GET", `/payments?${query}`), "Mollie")
    const embedded = requireObject(page._embedded || {}, "Mollie")
    const rows = Array.isArray(embedded.payments) ? embedded.payments : []
    const all = rows.map((row) => paymentResult(context, row))
    const payments = all.filter((payment) => !payment.providerCreatedAt || (payment.providerCreatedAt >= window.from && payment.providerCreatedAt <= window.to))
    return { payments, refunds: [] as ProviderRefundResult[], nextCursor: rows.length === limit ? all.at(-1)?.providerPaymentId || null : null }
  }
}
