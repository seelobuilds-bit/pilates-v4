import { createHmac, timingSafeEqual } from "node:crypto"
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

export const RYFT_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "EMBEDDED_CHECKOUT",
  "NATIVE_CHECKOUT",
  "PAYMENTS",
  "MANUAL_CAPTURE",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "PROVIDER_SUBSCRIPTIONS",
  "WEBHOOKS",
  "PAYMENT_RECONCILIATION",
])

function requireObject(value: unknown, provider = "Ryft"): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${provider} returned an invalid response`)
  return value
}

function requiredString(value: unknown, field: string) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Ryft response is missing ${field}`)
  return value
}

function optionalString(value: unknown) { return typeof value === "string" && value ? value : null }

function verifiedRyftPaymentSessionId(value: unknown) {
  return typeof value === "string" &&
    value.startsWith("ps_") &&
    value.length > 3 &&
    value.length <= 255 &&
    value === value.trim() &&
    !/[\s\0]/.test(value)
    ? value
    : null
}

function status(value: unknown) {
  switch (value) {
    case "Captured": return "SUCCEEDED" as const
    case "Failed": return "FAILED" as const
    case "Voided": return "CANCELED" as const
    case "PendingPayment":
    case "PendingAction": return "REQUIRES_ACTION" as const
    default: return "PROCESSING" as const
  }
}

function webhookStatus(eventType: string, value: unknown) {
  switch (eventType) {
    case "PaymentSession.captured": return "SUCCEEDED"
    case "PaymentSession.declined":
    case "PaymentSession.capture_failed":
    case "PaymentSession.void_failed":
    case "PaymentSession.refund_failed": return "FAILED"
    case "PaymentSession.voided": return "CANCELED"
    case "PaymentSession.requires_action": return "REQUIRES_ACTION"
    case "PaymentSession.refunded": return "SUCCEEDED"
    default: return status(value)
  }
}

function refundStatus(value: unknown) {
  switch (value) {
    case "Succeeded": return "SUCCEEDED" as const
    case "Failed": return "FAILED" as const
    default: return "PROCESSING" as const
  }
}

function subscriptionStatus(value: unknown): ProviderSubscriptionResult["status"] {
  switch (value) {
    case "Active": return "ACTIVE"
    case "Pending": return "PENDING"
    case "Paused": return "PAUSED"
    case "PastDue": return "PAST_DUE"
    case "Cancelled": return "CANCELED"
    case "Ended": return "ENDED"
    default: return "PENDING"
  }
}

function epochDate(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? new Date(value * 1000) : null
}

function requiredMinorAmount(value: unknown, field: string) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Error(`Ryft response is missing ${field}`)
  }
  return assertMinorAmount(value)
}

function paymentResult(context: ProviderExecutionContext, raw: unknown): ProviderPaymentResult {
  const payment = requireObject(raw)
  const method = isRecord(payment.paymentMethod) ? payment.paymentMethod : {}
  const customer = isRecord(payment.customerDetails) ? payment.customerDetails : {}
  const requiredAction = isRecord(payment.requiredAction) ? payment.requiredAction : {}
  const metadata = isRecord(payment.metadata) ? payment.metadata : {}
  return {
    provider: "RYFT",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: requiredString(payment.id, "id"),
    status: status(payment.status),
    amountMinor: requiredMinorAmount(payment.amount, "amount"),
    currency: normalizePaymentCurrency(payment.currency),
    failureCode: optionalString(payment.lastError),
    failureMessage: optionalString(payment.lastError),
    customerId: optionalString(customer.id),
    paymentMethodId: optionalString(method.id),
    requiresActionUrl: optionalString(requiredAction.url),
    providerCreatedAt: epochDate(payment.createdTimestamp),
    rawReference: {
      status: optionalString(payment.status),
      paymentType: optionalString(payment.paymentType),
      captureFlow: optionalString(payment.captureFlow),
      refundedAmount: typeof payment.refundedAmount === "number" ? payment.refundedAmount : null,
      localPaymentId: optionalString(metadata.localPaymentId),
    },
  }
}

function transactionRefundResult(context: ProviderExecutionContext, raw: unknown): ProviderRefundResult {
  const transaction = requireObject(raw)
  return {
    provider: "RYFT",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: requiredString(transaction.id, "transaction id"),
    providerPaymentId: requiredString(transaction.paymentSessionId, "paymentSessionId"),
    status: refundStatus(transaction.status),
    amountMinor: requiredMinorAmount(transaction.amount, "transaction amount"),
    currency: normalizePaymentCurrency(transaction.currency),
    providerCreatedAt: epochDate(transaction.createdTimestamp),
    rawReference: { status: optionalString(transaction.status), type: optionalString(transaction.type) },
  }
}

export class RyftPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "RYFT" as const
  readonly capabilities = RYFT_PROVIDER_CAPABILITIES
  readonly refundSettlementObservation = "RECONCILIATION" as const

  constructor(private readonly http: ProviderHttpClient = defaultProviderHttpClient) {}

  private baseUrl(context: ProviderExecutionContext) {
    return context.account.environment === "SANDBOX" ? "https://sandbox-api.ryftpay.com/v1" : "https://api.ryftpay.com/v1"
  }

  private headers(context: ProviderExecutionContext) {
    return {
      Authorization: requireProviderCredential(context, "Ryft", "apiKey"),
      "Content-Type": "application/json",
    }
  }

  private async request(context: ProviderExecutionContext, method: "GET" | "POST" | "DELETE", path: string, body?: unknown) {
    const response = await this.http(`${this.baseUrl(context)}${path}`, {
      method,
      headers: this.headers(context),
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`Ryft request failed with HTTP ${response.status}`)
    if (!text) return {}
    try { return JSON.parse(text) as unknown } catch { throw new Error("Ryft returned invalid JSON") }
  }

  private async listPaymentTransactions(context: ProviderExecutionContext, paymentSessionId: string) {
    const rows: Record<string, unknown>[] = []
    const seenCursors = new Set<string>()
    let startsAfter: string | null = null
    for (let page = 0; page < 100; page += 1) {
      const query = new URLSearchParams({ limit: "50", ascending: "true" })
      if (startsAfter) query.set("startsAfter", startsAfter)
      const raw = await this.request(
        context,
        "GET",
        `/payment-sessions/${encodeURIComponent(paymentSessionId)}/transactions?${query}`
      )
      const result = Array.isArray(raw) ? { items: raw } : requireObject(raw)
      const items = Array.isArray(result.items) ? result.items : []
      rows.push(...items.map((item) => requireObject(item)))
      const next = optionalString(result.paginationToken)
      if (!next) return rows
      if (seenCursors.has(next)) throw new Error("Ryft transaction pagination cursor repeated")
      seenCursors.add(next)
      startsAfter = next
    }
    throw new Error("Ryft transaction pagination exceeded the safety limit")
  }

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    await this.request(context, "GET", "/payment-sessions?limit=1")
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
    const preference = request.presentationPreference || "AUTO"
    if (preference === "HOSTED_REDIRECT") throw new Error("Ryft does not provide hosted checkout; use its embedded or native SDK")
    const publicKey = context.account.publicConfig?.publicKey
    if (typeof publicKey !== "string" || !publicKey.trim()) throw new Error("Ryft public configuration publicKey is not configured")
    if (request.captureMode === "MANUAL" && request.savePaymentMethod) throw new Error("Ryft mandate setup and manual capture must be separate payment flows")
    if (request.savePaymentMethod && !request.customerId) throw new Error("Ryft payment-method saving requires an attached customer")
    const paymentType = request.savePaymentMethod
      ? request.storedCredentialUsage === "RECURRING" ? "Recurring" : "Unscheduled"
      : "Standard"
    const raw = requireObject(await this.request(context, "POST", "/payment-sessions", {
      amount: assertMinorAmount(request.amountMinor),
      currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      paymentType,
      customerDetails: request.customerId ? { id: request.customerId } : undefined,
      captureFlow: request.captureMode === "MANUAL" ? "Manual" : "Automatic",
      returnUrl: request.returnUrl,
      metadata: { ...request.metadata, localPaymentId: request.localPaymentId },
    }))
    const result = paymentResult(context, raw)
    const clientSecret = requiredString(raw.clientSecret, "clientSecret")
    const kind = preference === "NATIVE_SDK" ? "NATIVE_SDK" as const : "EMBEDDED_WEB" as const
    return {
      provider: "RYFT" as const,
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: result.providerPaymentId,
      providerSessionId: result.providerPaymentId,
      status: result.status,
      presentation: kind === "NATIVE_SDK"
        ? { kind, clientSecret, publicKey, sessionId: result.providerPaymentId, sdk: "RYFT", providerConfig: { paymentType } }
        : { kind, clientSecret, publicKey, sessionId: result.providerPaymentId, providerConfig: { paymentType } },
      expiresAt: null,
      rawReference: result.rawReference,
    }
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string) {
    return paymentResult(context, await this.request(context, "GET", `/payment-sessions/${encodeURIComponent(providerPaymentId)}`))
  }

  async capturePayment(context: ProviderExecutionContext, providerPaymentId: string, amountMinor: number | null) {
    await this.request(context, "POST", `/payment-sessions/${encodeURIComponent(providerPaymentId)}/captures`, amountMinor === null ? {} : { amount: assertMinorAmount(amountMinor) })
    return this.retrievePayment(context, providerPaymentId)
  }

  async cancelPayment(context: ProviderExecutionContext, providerPaymentId: string) {
    await this.request(context, "POST", `/payment-sessions/${encodeURIComponent(providerPaymentId)}/voids`)
    return this.retrievePayment(context, providerPaymentId)
  }

  async chargeSavedPaymentMethod(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (!request.customerId || !request.paymentMethodId || !request.mandateId) {
      throw new Error("Ryft off-session charging requires a customer, saved method, and Current mandate")
    }
    // Generic charge services pass the provider identity from the verified
    // StoredPaymentMandate here. For Ryft's initial-payment authority this is
    // the canonical initial payment-session id, not Current's local mandate id.
    const previousPaymentId = verifiedRyftPaymentSessionId(request.mandateId)
    if (!previousPaymentId) {
      throw new Error("Ryft off-session charging requires the verified initial payment session reference")
    }
    return paymentResult(context, await this.request(context, "POST", "/payment-sessions", {
      amount: assertMinorAmount(request.amountMinor),
      currency: normalizePaymentCurrency(request.currency).toUpperCase(),
      paymentType: request.storedCredentialUsage === "RECURRING" ? "Recurring" : "Unscheduled",
      customerDetails: { id: request.customerId },
      previousPayment: { id: previousPaymentId },
      captureFlow: request.captureMode === "MANUAL" ? "Manual" : "Automatic",
      attemptPayment: { paymentMethod: { id: request.paymentMethodId } },
      metadata: { ...request.metadata, localPaymentId: request.localPaymentId },
    }))
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    return transactionRefundResult(context, await this.request(context, "POST", `/payment-sessions/${encodeURIComponent(request.providerPaymentId)}/refunds`, {
      amount: assertMinorAmount(request.amountMinor),
      reason: request.reason || undefined,
    }))
  }

  async retrieveRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["retrieveRefund"]>>[1]
  ) {
    const raw = requireObject(
      await this.request(
        context,
        "GET",
        `/payment-sessions/${encodeURIComponent(request.providerPaymentId)}/transactions/${encodeURIComponent(request.providerRefundId)}`
      )
    )
    if (raw.type !== "Refund") {
      throw new Error("Ryft transaction is not a refund")
    }
    return transactionRefundResult(context, raw)
  }

  async createCustomer(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]) {
    const raw = requireObject(await this.request(context, "POST", "/customers", {
      email: request.email,
      firstName: request.firstName || undefined,
      lastName: request.lastName || undefined,
      metadata: { ...request.metadata, localClientId: request.localClientId },
    }))
    return { providerCustomerId: requiredString(raw.id, "customer id"), email: optionalString(raw.email) }
  }

  async listPaymentMethods(context: ProviderExecutionContext, providerCustomerId: string): Promise<ProviderPaymentMethod[]> {
    const raw = await this.request(context, "GET", `/customers/${encodeURIComponent(providerCustomerId)}/payment-methods`)
    const rows = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.items) ? raw.items : []
    return rows.map((value) => {
      const method = requireObject(value)
      const card = isRecord(method.card) ? method.card : {}
      return {
        providerPaymentMethodId: requiredString(method.id, "payment method id"),
        providerCustomerId,
        type: optionalString(method.type)?.toUpperCase() || "UNKNOWN",
        brand: optionalString(card.scheme),
        last4: optionalString(card.last4),
        expiryMonth: typeof card.expiryMonth === "number" ? card.expiryMonth : null,
        expiryYear: typeof card.expiryYear === "number" ? card.expiryYear : null,
        reusable: method.status !== "Disabled",
        status: method.status === "Disabled" ? "INACTIVE" as const : "ACTIVE" as const,
      }
    })
  }

  async deletePaymentMethod(context: ProviderExecutionContext, providerPaymentMethodId: string) {
    await this.request(context, "DELETE", `/payment-methods/${encodeURIComponent(providerPaymentMethodId)}`)
  }

  async createSubscription(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createSubscription"]>>[1]) {
    const unit = request.interval === "DAY" ? "Days" : request.interval === "WEEK" ? "Days" : request.interval === "MONTH" ? "Months" : "Years"
    const count = request.interval === "WEEK" ? request.intervalCount * 7 : request.intervalCount
    const raw = await this.request(context, "POST", "/subscriptions", {
      customer: { id: request.providerCustomerId },
      paymentMethod: { id: request.providerPaymentMethodId },
      description: request.description,
      startDate: Math.floor(request.startsAt.getTime() / 1000),
      price: { amount: assertMinorAmount(request.amountMinor), currency: normalizePaymentCurrency(request.currency).toUpperCase(), interval: { unit, count } },
      metadata: { ...request.metadata, localSubscriptionId: request.localSubscriptionId },
    })
    return this.mapSubscription(raw)
  }

  private mapSubscription(raw: unknown): ProviderSubscriptionResult {
    const subscription = requireObject(raw)
    const billingCycle = isRecord(subscription.billingCycle) ? subscription.billingCycle : {}
    return {
      providerSubscriptionId: requiredString(subscription.id, "subscription id"),
      status: subscriptionStatus(subscription.status),
      currentPeriodStart: epochDate(billingCycle.startTimestamp),
      currentPeriodEnd: epochDate(billingCycle.endTimestamp),
      cancelAtPeriodEnd: false,
    }
  }

  async retrieveSubscription(context: ProviderExecutionContext, providerSubscriptionId: string) {
    return this.mapSubscription(await this.request(context, "GET", `/subscriptions/${encodeURIComponent(providerSubscriptionId)}`))
  }

  async cancelSubscription(context: ProviderExecutionContext, providerSubscriptionId: string, atPeriodEnd: boolean) {
    if (atPeriodEnd) throw new Error("Ryft adapter only supports immediate native subscription cancellation")
    return this.mapSubscription(await this.request(context, "DELETE", `/subscriptions/${encodeURIComponent(providerSubscriptionId)}/cancel`))
  }

  async verifyAndNormalizeWebhook(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]): Promise<ProviderWebhookEvent[]> {
    const signature = headerValue(request.headers, "signature")
    if (!signature) throw new Error("Ryft webhook signature is missing")
    const expected = createHmac("sha256", requireProviderCredential(context, "Ryft", "webhookSecret")).update(request.rawBody).digest("hex")
    const actualBytes = Buffer.from(signature)
    const expectedBytes = Buffer.from(expected)
    if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) throw new Error("Ryft webhook signature is invalid")
    let payload: Record<string, unknown>
    try { payload = requireObject(JSON.parse(request.rawBody)) } catch { throw new Error("Ryft webhook payload is invalid") }
    const eventType = requiredString(payload.eventType, "eventType")
    const data = requireObject(payload.data)
    const accountId = optionalString(payload.accountId)
    if (accountId && accountId !== context.account.externalMerchantAccountId) throw new Error("Ryft webhook account does not match the configured studio account")
    // Refund events identify only the parent PaymentSession, not the refund
    // transaction returned by the refund API. Exact refund settlement therefore
    // comes from transaction reconciliation below, never from a guessed webhook id.
    const resourceType: ProviderWebhookEvent["resourceType"] = eventType.startsWith("PaymentSession.refund") ? "UNKNOWN" : eventType.startsWith("PaymentSession.") ? "PAYMENT" : eventType.startsWith("Subscription.") ? "SUBSCRIPTION" : eventType.startsWith("Customer.") || eventType.startsWith("PaymentMethod.") ? "PAYMENT_METHOD" : eventType.startsWith("Dispute.") ? "DISPUTE" : eventType.startsWith("Account.") ? "ACCOUNT" : "UNKNOWN"
    return [{
      provider: "RYFT",
      accountScopeId: context.account.accountScopeId,
      providerEventId: requiredString(payload.id, "event id"),
      eventType,
      providerCreatedAt: epochDate(payload.createdTimestamp),
      resourceType,
      resourceId: optionalString(data.id),
      normalizedStatus: webhookStatus(eventType, data.status),
      payload: {
        id: optionalString(data.id),
        status: optionalString(data.status),
        amount: typeof data.amount === "number" ? data.amount : null,
        currency: optionalString(data.currency),
        paymentSessionId: optionalString(data.paymentSessionId),
        metadata: isRecord(data.metadata) ? data.metadata : {},
      },
    }]
  }

  async reconcile(context: ProviderExecutionContext, window: Parameters<NonNullable<PaymentProviderAdapter["reconcile"]>>[1]) {
    const query = new URLSearchParams({
      startTimestamp: String(Math.floor(window.from.getTime() / 1000)),
      endTimestamp: String(Math.floor(window.to.getTime() / 1000)),
      limit: String(Math.min(50, Math.max(1, window.limit || 50))),
    })
    if (window.cursor) query.set("startsAfter", window.cursor)
    const raw = await this.request(context, "GET", `/payment-sessions?${query}`)
    const page = Array.isArray(raw) ? { items: raw } : requireObject(raw)
    const rows = (Array.isArray(page.items) ? page.items : []).map((row) => requireObject(row))
    const transactionPages = await Promise.all(rows.map(async (row) => ({
      paymentSessionId: requiredString(row.id, "payment session id"),
      transactions: await this.listPaymentTransactions(
        context,
        requiredString(row.id, "payment session id")
      ),
    })))
    return {
      payments: rows.map((row) => paymentResult(context, row)),
      refunds: transactionPages.flatMap(({ transactions }) => transactions
        .filter((transaction) => transaction.type === "Refund")
        .map((transaction) => transactionRefundResult(context, transaction))),
      nextCursor: optionalString(page.paginationToken),
    }
  }
}
