import { createHash } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import { DefinitiveProviderPaymentFailure } from "../provider-errors"
import type {
  PaymentProviderCapability,
  ProviderExecutionContext,
  ProviderPaymentMethod,
  ProviderPaymentResult,
  ProviderRefundResult,
  ProviderSubscriptionResult,
  ProviderWebhookEvent,
} from "../provider-types"
import { normalizePaymentCurrency } from "../provider-types"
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

function mollieIdempotencyKey(value: string) {
  // Mollie rejects Idempotency-Key values longer than 100 characters. Keep
  // short operation keys readable and deterministically hash longer internal
  // operation identities so retries still reuse exactly one provider request.
  return value.length <= 100
    ? value
    : `current:${createHash("sha256").update(value).digest("hex")}`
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

function molliePaymentMethodReference(customerId: string, mandateId: string) {
  return `${customerId}:${mandateId}`
}

function parseMolliePaymentMethodReference(value: string) {
  const [customerId, mandateId, extra] = value.split(":")
  if (!customerId?.startsWith("cst_") || !mandateId?.startsWith("mdt_") || extra) {
    throw new Error("Mollie payment method reference is invalid")
  }
  return { customerId, mandateId }
}

function mollieMandateIsReusable(mandate: Record<string, unknown>) {
  if (mandate.status !== "valid") return false
  if (!("scopes" in mandate)) return true
  return Array.isArray(mandate.scopes) &&
    mandate.scopes.includes("customer-not-present")
}

function mollieMandateIsCustomerReusable(mandate: Record<string, unknown>) {
  return mandate.status === "valid" &&
    Array.isArray(mandate.scopes) &&
    mandate.scopes.includes("customer-present")
}

export const MOLLIE_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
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
  const details = isRecord(payment.details) ? payment.details : {}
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
    failureCode: optionalString(details.failureReason),
    failureMessage:
      optionalString(details.failureMessage) ||
      optionalString(details.bankReason) ||
      optionalString(details.failureReason),
    customerId: optionalString(payment.customerId),
    paymentMethodId:
      optionalString(payment.customerId) && optionalString(payment.mandateId)
        ? molliePaymentMethodReference(
            optionalString(payment.customerId)!,
            optionalString(payment.mandateId)!
          )
        : null,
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

const MOLLIE_CUSTOMER_PRESENT_SAVED_PAYMENT_TIMEOUT_MS = 30_000

function defaultMollieCustomerPresentSavedPaymentHttpClient(
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body?: string
  }
) {
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(
      MOLLIE_CUSTOMER_PRESENT_SAVED_PAYMENT_TIMEOUT_MS
    ),
  })
}

export class MolliePaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "MOLLIE" as const
  readonly capabilities = MOLLIE_PROVIDER_CAPABILITIES
  readonly refundSettlementObservation = "RECONCILIATION" as const
  readonly hostedCheckoutCanSavePaymentMethod = true as const
  readonly embeddedCheckoutCanSavePaymentMethod = true as const
  readonly embeddedCheckoutCanSaveCustomerPaymentMethod = true as const

  constructor(
    private readonly http: ProviderHttpClient = defaultProviderHttpClient,
    private readonly webhookBaseUrl: () => string | undefined = () => process.env.PAYMENT_PROVIDER_WEBHOOK_BASE_URL,
    private readonly customerPresentSavedPaymentHttp: ProviderHttpClient =
      http === defaultProviderHttpClient
        ? defaultMollieCustomerPresentSavedPaymentHttpClient
        : http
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
    if (context.credentials.apiKey) {
      const environmentMatches = context.account.environment === "SANDBOX"
        ? token.startsWith("test_")
        : token.startsWith("live_")
      if (!environmentMatches) {
        throw new Error("Mollie API key does not match the configured Sandbox or Live environment")
      }
    }
    return {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(idempotencyKey
        ? { "Idempotency-Key": mollieIdempotencyKey(idempotencyKey) }
        : {}),
    }
  }

  private async request(
    context: ProviderExecutionContext,
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown,
    idempotencyKey?: string
  ) {
    const response = await this.http(`${this.baseUrl()}${path}`, {
      method,
      headers: this.headers(context, idempotencyKey),
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return parseProviderJson("Mollie", response, ["x-request-id"])
  }

  private async requestCustomerPresentSavedPayment(
    context: ProviderExecutionContext,
    body: unknown,
    idempotencyKey: string
  ) {
    const response = await this.customerPresentSavedPaymentHttp(
      `${this.baseUrl()}/payments`,
      {
        method: "POST",
        headers: this.headers(context, idempotencyKey),
        body: JSON.stringify(body),
      }
    )
    return parseProviderJson("Mollie", response, ["x-request-id"])
  }

  private customerPaymentsPath(
    context: ProviderExecutionContext,
    customerId: string
  ) {
    const query = new URLSearchParams({ limit: "50", sort: "desc" })
    if (usesMollieOrganizationCredential(context)) {
      query.set("profileId", context.account.externalMerchantAccountId)
      if (context.account.environment === "SANDBOX") query.set("testmode", "true")
    }
    return `/customers/${encodeURIComponent(customerId)}/payments?${query.toString()}`
  }

  private async recoverCustomerPayment(
    context: ProviderExecutionContext,
    customerId: string,
    localPaymentId: string
  ) {
    const raw = requireObject(await this.request(
      context,
      "GET",
      this.customerPaymentsPath(context, customerId)
    ), "Mollie")
    const embedded = requireObject(raw._embedded, "Mollie")
    if (!Array.isArray(embedded.payments)) {
      throw new Error("Mollie customer payments response is invalid")
    }
    const matches = embedded.payments.filter((candidate) => {
      if (!isRecord(candidate)) return false
      const metadata = isRecord(candidate.metadata) ? candidate.metadata : {}
      return metadata.localPaymentId === localPaymentId
    })
    if (matches.length > 1) {
      throw new Error("Mollie returned duplicate payments for one checkout")
    }
    return matches[0] || null
  }

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    const profilePath = usesMollieOrganizationCredential(context)
      ? withMollieModeQuery(
          context,
          `/profiles/${encodeURIComponent(context.account.externalMerchantAccountId)}`
        )
      : "/profiles/me"
    const profile = requireObject(
      await this.request(context, "GET", profilePath),
      "Mollie"
    )
    const id = requiredString(profile.id, "id", "Mollie")
    const matches = id === context.account.externalMerchantAccountId
    const status = optionalString(profile.status)
    // Mollie explicitly permits test-mode payments before live onboarding is
    // verified. A profile that is blocked must still fail closed.
    const enabled = context.account.environment === "SANDBOX"
      ? status !== "blocked"
      : status === "verified" || status === "active"
    return {
      valid: matches && enabled,
      chargesEnabled: matches && enabled,
      payoutsEnabled: context.account.environment === "LIVE" ? matches && enabled : null,
      merchantId: id,
      businessName: optionalString(profile.name),
      country: null,
      defaultCurrency: null,
      problems: [
        ...(!matches ? ["The credential belongs to a different Mollie profile"] : []),
        ...(!enabled ? [`Mollie profile is ${status || "not enabled"}`] : []),
      ],
      capabilities: [...this.capabilities],
    }
  }

  async createCheckoutSession(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (request.presentationPreference === "NATIVE_SDK") {
      throw new Error("Mollie native checkout is not enabled in this web adapter")
    }
    if (request.captureMode === "MANUAL") throw new Error("Mollie adapter does not expose manual capture")
    const currency = normalizePaymentCurrency(request.currency)
    const webhookUrl = this.webhookUrl(context)
    if (request.savePaymentMethod && !request.customerId) {
      throw new Error("Mollie mandate setup requires a customer")
    }
    if (request.presentationPreference === "EMBEDDED_WEB") {
      const pendingReference = `mollie-pending:${request.localPaymentId}`
      return {
        provider: "MOLLIE" as const,
        accountScopeId: context.account.accountScopeId,
        providerPaymentId: pendingReference,
        providerSessionId: pendingReference,
        status: "REQUIRES_ACTION" as const,
        presentation: {
          kind: "EMBEDDED_WEB" as const,
          sdk: "MOLLIE" as const,
          clientSecret: pendingReference,
          publicKey: context.account.externalMerchantAccountId,
          sessionId: pendingReference,
          providerConfig: {
            currency: currency.toUpperCase(),
            amountMinor: request.amountMinor,
            environment: context.account.environment,
            locale: "en_GB",
          },
        },
        expiresAt: null,
        rawReference: { localPaymentId: request.localPaymentId },
      }
    }
    const payment = requireObject(await this.request(context, "POST", "/payments", {
      amount: { currency: currency.toUpperCase(), value: minorToValue(assertPositiveMinorAmount(request.amountMinor), currency) },
      description: request.description,
      redirectUrl: request.returnUrl,
      cancelUrl: request.cancelUrl || request.returnUrl,
      webhookUrl,
      customerId: request.customerId || undefined,
      method:
        request.savePaymentMethodFor === "CUSTOMER" ? "creditcard" : undefined,
      sequenceType:
        request.savePaymentMethod && request.savePaymentMethodFor !== "CUSTOMER"
          ? "first"
          : "oneoff",
      storeCredentials:
        request.savePaymentMethodFor === "CUSTOMER" ? true : undefined,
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

  async replaceUntouchedEmbeddedCheckoutWithHosted(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]
  ) {
    // Mollie Components only creates a card token in the browser; there is no
    // Mollie payment until completeEmbeddedCheckout runs. That makes this
    // exact local placeholder safe to replace with one hosted Mollie payment.
    // No other provider reference is accepted here.
    if (providerPaymentId !== `mollie-pending:${request.localPaymentId}`) {
      throw new Error("Mollie embedded checkout has already created a provider payment")
    }
    return this.createCheckoutSession(context, {
      ...request,
      presentationPreference: "HOSTED_REDIRECT",
    })
  }

  async completeEmbeddedCheckout(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    providerConfirmationToken: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    if (providerPaymentId !== `mollie-pending:${request.localPaymentId}`) {
      throw new Error("Mollie embedded checkout reference does not match")
    }
    if (
      !providerConfirmationToken.trim() ||
      providerConfirmationToken.length > 16_384 ||
      /[\r\n\0]/.test(providerConfirmationToken)
    ) {
      throw new Error("Mollie card token is invalid")
    }
    const currency = normalizePaymentCurrency(request.currency)
    if (request.savePaymentMethod && !request.customerId) {
      throw new Error("Mollie mandate setup requires a customer")
    }
    let payment: unknown
    try {
      payment = await this.request(context, "POST", "/payments", {
        amount: {
          currency: currency.toUpperCase(),
          value: minorToValue(assertPositiveMinorAmount(request.amountMinor), currency),
        },
        method: "creditcard",
        cardToken: providerConfirmationToken,
        description: request.description,
        redirectUrl: request.returnUrl,
        cancelUrl: request.cancelUrl || request.returnUrl,
        webhookUrl: this.webhookUrl(context),
        customerId: request.customerId || undefined,
        sequenceType:
          request.savePaymentMethod && request.savePaymentMethodFor !== "CUSTOMER"
            ? "first"
            : "oneoff",
        storeCredentials:
          request.savePaymentMethodFor === "CUSTOMER" ? true : undefined,
        metadata: { ...request.metadata, localPaymentId: request.localPaymentId },
        ...molliePaymentScopeBody(context),
      }, createHash("sha256")
        .update(`mollie-embedded\0${request.idempotencyKey}\0${providerConfirmationToken}`)
        .digest("hex"))
    } catch (error) {
      if (isDefinitivePaymentHttpFailure(error)) {
        throw new DefinitiveProviderPaymentFailure(
          "MOLLIE",
          optionalString(error.payload?.title) || "CARD_DECLINED",
          optionalString(error.payload?.detail) ||
            optionalString(error.payload?.message) ||
            "Mollie declined this card.",
          error.requestId
        )
      }
      throw error
    }
    const result = paymentResult(context, payment)
    if (result.rawReference?.localPaymentId !== request.localPaymentId) {
      throw new Error("Mollie embedded payment belongs to a different checkout")
    }
    return result
  }

  async completeCustomerInitiatedSavedPayment(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["completeCustomerInitiatedSavedPayment"]>>[2]
  ) {
    assertStudioOwnedAccount(context)
    if (providerPaymentId !== `mollie-pending:${request.localPaymentId}`) {
      throw new Error("Mollie saved-card checkout reference does not match")
    }
    if (!request.customerId || !request.paymentMethodId || request.storedCredentialUsage) {
      throw new Error("Mollie customer-present saved-card payment is incomplete")
    }
    const stored = parseMolliePaymentMethodReference(request.paymentMethodId)
    if (stored.customerId !== request.customerId) {
      throw new Error("Mollie saved card belongs to a different customer")
    }
    const currency = normalizePaymentCurrency(request.currency)
    // This is Mollie's documented customer-initiated stored-card payload. It may
    // return a secure SCA URL, which CURRENT sends back to the customer's browser.
    const result = paymentResult(context, await this.requestCustomerPresentSavedPayment(
      context,
      {
      amount: {
        currency: currency.toUpperCase(),
        value: minorToValue(assertPositiveMinorAmount(request.amountMinor), currency),
      },
      method: "creditcard",
      description: request.description,
      redirectUrl: request.returnUrl,
      cancelUrl: request.cancelUrl || request.returnUrl,
      webhookUrl: this.webhookUrl(context),
      customerId: request.customerId,
      mandateId: stored.mandateId,
      sequenceType: "oneoff",
      metadata: { ...request.metadata, localPaymentId: request.localPaymentId },
      ...molliePaymentScopeBody(context),
      },
      `${request.idempotencyKey}:customer-saved`
    ))
    if (
      result.customerId !== request.customerId ||
      result.paymentMethodId !== request.paymentMethodId ||
      result.rawReference?.localPaymentId !== request.localPaymentId
    ) {
      throw new Error("Mollie returned a different saved-card payment")
    }
    return result
  }

  async recoverCustomerInitiatedSavedPayment(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["recoverCustomerInitiatedSavedPayment"]>>[2]
  ) {
    assertStudioOwnedAccount(context)
    if (providerPaymentId !== `mollie-pending:${request.localPaymentId}`) {
      throw new Error("Mollie saved-card recovery reference does not match")
    }
    if (!request.customerId || !request.paymentMethodId || request.storedCredentialUsage) {
      throw new Error("Mollie saved-card recovery identity is incomplete")
    }
    const stored = parseMolliePaymentMethodReference(request.paymentMethodId)
    if (stored.customerId !== request.customerId) {
      throw new Error("Mollie saved card belongs to a different customer")
    }
    const recovered = await this.recoverCustomerPayment(
      context,
      request.customerId,
      request.localPaymentId
    )
    if (!recovered) return null
    const result = paymentResult(context, recovered)
    if (
      result.customerId !== request.customerId ||
      result.paymentMethodId !== request.paymentMethodId ||
      result.rawReference?.localPaymentId !== request.localPaymentId
    ) {
      throw new Error("Mollie recovered a different saved-card payment")
    }
    return result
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
    try {
      return paymentResult(context, await this.request(context, "POST", "/payments", {
        amount: { currency: currency.toUpperCase(), value: minorToValue(assertPositiveMinorAmount(request.amountMinor), currency) },
        description: request.description,
        customerId: request.customerId,
        mandateId: request.mandateId,
        sequenceType: "recurring",
        metadata: { ...request.metadata, localPaymentId: request.localPaymentId },
        ...molliePaymentScopeBody(context),
      }, request.idempotencyKey))
    } catch (error) {
      if (isDefinitivePaymentHttpFailure(error)) {
        const field = optionalString(error.payload?.field)
        const code =
          field === "mandateId"
            ? "INVALID_MANDATE"
            : optionalString(error.payload?.title) ||
              "PROVIDER_REQUEST_REJECTED"
        const detail =
          optionalString(error.payload?.detail) ||
          optionalString(error.payload?.message)
        throw new DefinitiveProviderPaymentFailure(
          "MOLLIE",
          code,
          detail || "Mollie rejected the recurring payment request.",
          error.requestId
        )
      }
      throw error
    }
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    // OAuth credentials can span several profiles. Verify the parent payment before
    // issuing a refund so one location can never refund another profile's payment.
    await this.retrievePayment(context, request.providerPaymentId)
    const currency = normalizePaymentCurrency(request.currency)
    const raw = requireObject(await this.request(context, "POST", `/payments/${encodeURIComponent(request.providerPaymentId)}/refunds`, {
      amount: { currency: currency.toUpperCase(), value: minorToValue(assertPositiveMinorAmount(request.amountMinor), currency) },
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

  async listPaymentRefunds(
    context: ProviderExecutionContext,
    providerPaymentId: string
  ) {
    // Prove the parent payment belongs to this configured profile first. This
    // matters for broad organization OAuth tokens that can see several profiles.
    await this.retrievePayment(context, providerPaymentId)
    const refunds: ProviderRefundResult[] = []
    const seenCursors = new Set<string>()
    const limit = 250
    let cursor: string | null = null
    for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
      const query = new URLSearchParams({ limit: String(limit) })
      if (cursor) query.set("from", cursor)
      const page = requireObject(await this.request(
        context,
        "GET",
        withMollieModeQuery(
          context,
          `/payments/${encodeURIComponent(providerPaymentId)}/refunds?${query}`
        )
      ), "Mollie")
      const embedded = requireObject(page._embedded || {}, "Mollie")
      const rows = Array.isArray(embedded.refunds) ? embedded.refunds : []
      const mapped = rows.map((row) => refundResult(context, row))
      if (mapped.some((refund) => refund.providerPaymentId !== providerPaymentId)) {
        throw new Error("Mollie refund listing returned a different payment")
      }
      refunds.push(...mapped)
      if (rows.length < limit) return refunds
      const nextCursor = mapped.at(-1)?.providerRefundId || null
      if (!nextCursor || seenCursors.has(nextCursor)) {
        throw new Error("Mollie refund listing cursor did not advance")
      }
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
    throw new Error("Mollie refund listing exceeded the safety page limit")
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

  async createPaymentMethodSetup(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createPaymentMethodSetup"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    const payment = requireObject(await this.request(context, "POST", "/payments", {
      amount: {
        currency: normalizePaymentCurrency(request.currency).toUpperCase(),
        value: minorToValue(0, normalizePaymentCurrency(request.currency)),
      },
      method: "creditcard",
      description: "Verify recurring payment method",
      redirectUrl: request.returnUrl,
      webhookUrl: this.webhookUrl(context),
      customerId: request.providerCustomerId,
      sequenceType: "first",
      metadata: {
        ...request.metadata,
        localClientId: request.localClientId,
        usage: request.usage,
        consentVersion: String(request.consentVersion),
        consentTextHash: request.consentTextHash,
      },
      ...molliePaymentScopeBody(context),
    }, request.idempotencyKey), "Mollie")
    const result = paymentResult(context, payment)
    if (!result.requiresActionUrl) throw new Error("Mollie did not return a setup checkout URL")
    return {
      providerSetupId: result.providerPaymentId,
      status: result.status,
      presentation: {
        kind: "HOSTED_REDIRECT" as const,
        url: result.requiresActionUrl,
      },
    }
  }

  async retrievePaymentMethodSetup(
    context: ProviderExecutionContext,
    providerSetupId: string
  ) {
    const raw = requireObject(await this.request(
      context,
      "GET",
      withMollieModeQuery(context, `/payments/${encodeURIComponent(providerSetupId)}`)
    ), "Mollie")
    const payment = paymentResult(context, raw)
    const customerId = optionalString(raw.customerId)
    const mandateId = optionalString(raw.mandateId)
    const metadata = isRecord(raw.metadata) ? raw.metadata : {}
    let method: ProviderPaymentMethod | null = null
    if (payment.status === "SUCCEEDED") {
      if (!customerId || !mandateId) {
        throw new Error("Mollie succeeded setup is missing its customer or mandate")
      }
      const mandate = requireObject(await this.request(
        context,
        "GET",
        withMollieModeQuery(
          context,
          `/customers/${encodeURIComponent(customerId)}/mandates/${encodeURIComponent(mandateId)}`
        )
      ), "Mollie")
      const details = isRecord(mandate.details) ? mandate.details : {}
      const reusable = mollieMandateIsReusable(mandate)
      if (requiredString(mandate.id, "mandate.id", "Mollie") !== mandateId) {
        throw new Error("Mollie setup mandate identity does not match")
      }
      method = {
        providerPaymentMethodId: molliePaymentMethodReference(customerId, mandateId),
        providerCustomerId: customerId,
        type: optionalString(mandate.method)?.toUpperCase() || "CARD",
        brand: optionalString(details.cardLabel),
        last4: optionalString(details.cardNumber)?.slice(-4) || null,
        expiryMonth: null,
        expiryYear: null,
        reusable,
        status: reusable ? "ACTIVE" : mandate.status === "expired" ? "EXPIRED" : "INACTIVE",
      }
    }
    return {
      providerSetupId: payment.providerPaymentId,
      status: payment.status,
      providerCustomerId: customerId,
      providerMandateId: payment.status === "SUCCEEDED" ? mandateId : null,
      usage: metadata.usage === "RECURRING" ? "RECURRING" as const : null,
      paymentMethod: method,
      metadata: Object.fromEntries(
        Object.entries(metadata).filter((entry): entry is [string, string] => typeof entry[1] === "string")
      ),
    }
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
      const reusable = mollieMandateIsReusable(mandate)
      const customerInitiatedReusable = mollieMandateIsCustomerReusable(mandate)
      return {
        providerPaymentMethodId: molliePaymentMethodReference(
          providerCustomerId,
          requiredString(mandate.id, "mandate.id", "Mollie")
        ),
        providerCustomerId,
        type: optionalString(mandate.method)?.toUpperCase() || "UNKNOWN",
        brand: optionalString(details.cardLabel),
        last4: optionalString(details.cardNumber)?.slice(-4) || null,
        expiryMonth: null,
        expiryYear: null,
        reusable: reusable || customerInitiatedReusable,
        customerInitiatedReusable,
        status: reusable || customerInitiatedReusable
          ? "ACTIVE" as const
          : mandate.status === "expired"
            ? "EXPIRED" as const
            : "INACTIVE" as const,
      }
    })
  }

  async deletePaymentMethod(
    context: ProviderExecutionContext,
    providerPaymentMethodId: string
  ) {
    const { customerId, mandateId } = parseMolliePaymentMethodReference(
      providerPaymentMethodId
    )
    await this.request(
      context,
      "DELETE",
      `/customers/${encodeURIComponent(customerId)}/mandates/${encodeURIComponent(mandateId)}`,
      mollieModeBody(context)
    )
  }

  async createSubscription(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createSubscription"]>>[1]) {
    if (!request.providerPaymentMethodId) throw new Error("Mollie subscription requires a verified mandate")
    const currency = normalizePaymentCurrency(request.currency)
    const unit = request.interval === "DAY" ? "days" : request.interval === "WEEK" ? "weeks" : "months"
    const intervalCount = request.interval === "YEAR" ? request.intervalCount * 12 : request.intervalCount
    if (request.interval === "YEAR" && intervalCount > 12) throw new Error("Mollie subscription intervals cannot exceed one year")
    const subscription = requireObject(await this.request(context, "POST", `/customers/${encodeURIComponent(request.providerCustomerId)}/subscriptions`, {
      amount: { currency: currency.toUpperCase(), value: minorToValue(assertPositiveMinorAmount(request.amountMinor), currency) },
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
