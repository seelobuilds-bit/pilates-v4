import { createHash, randomBytes } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import {
  DefinitiveProviderPaymentFailure,
  DefinitiveProviderRefundFailure,
} from "../provider-errors"
import {
  fingerprintProviderSetupMetadata,
  normalizePaymentCurrency,
  type PaymentProviderCapability,
  type ProviderExecutionContext,
  type ProviderPaymentMethod,
  type ProviderPaymentResult,
  type ProviderRefundResult,
  type ProviderWebhookEvent,
} from "../provider-types"
import {
  assertPositiveMinorAmount,
  assertStudioOwnedAccount,
  boundedIdempotencyKey,
  decimalStringToMinor,
  defaultProviderHttpClient,
  isDefinitivePaymentHttpFailure,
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

const SUMUP_APPROVAL_GATED_RECURRING_CAPABILITIES = new Set<PaymentProviderCapability>([
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
])

const SUMUP_API_BASE = "https://api.sumup.com"
// The API documents 64, but the sandbox widget returned HTTP 500 at 64 and
// successfully entered 3DS at 48 on the same unpaid setup. Use the proven bound.
const SUMUP_CHECKOUT_REFERENCE_MAX_LENGTH = 48

function checkoutReferences(idempotencyKey: string) {
  // Read the former reference too: changing the write limit must never create
  // another payment when an older checkout already exists.
  return [...new Set([
    boundedIdempotencyKey(idempotencyKey, SUMUP_CHECKOUT_REFERENCE_MAX_LENGTH),
    boundedIdempotencyKey(idempotencyKey, 64),
    boundedIdempotencyKey(idempotencyKey, 90),
  ])]
}

async function findCheckoutReferences(http: ProviderHttpClient, context: ProviderExecutionContext, references: string[]) {
  const matches: unknown[] = []
  for (const reference of references) {
    matches.push(...await sumupCollectionRequest(http, context,
      `/v0.1/checkouts?${new URLSearchParams({ checkout_reference: reference })}`))
  }
  return matches
}

function sumupHeaders(context: ProviderExecutionContext) {
  const credentialField = context.credentials.apiKey ? "apiKey" : "accessToken"
  return {
    // SumUp accepts studio-owned merchant API keys and merchant-user OAuth
    // access tokens as Bearer credentials. The vault schema prevents an
    // incomplete or mixed credential envelope from reaching this adapter.
    Authorization: `Bearer ${requireProviderCredential(context, "SumUp", credentialField)}`,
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

function checkoutTransaction(checkout: Record<string, unknown>): Record<string, unknown> | null {
  const transactions = Array.isArray(checkout.transactions)
    ? checkout.transactions.filter(isRecord) : []
  const explicitId = stringAt(checkout, "transaction_id")
  // SumUp can return attempts newest first. Array position does not establish
  // which attempt paid the checkout, and a failed attempt must not mask PAID.
  const checkoutStatus = sumupPaymentStatus(stringAt(checkout, "status"))
  const successful = transactions.filter((row) => sumupPaymentStatus(stringAt(row, "status")) === "SUCCEEDED")
  if ((checkoutStatus === "FAILED" || checkoutStatus === "CANCELED") && successful.length) {
    throw new Error("SumUp checkout and successful payment attempt conflict and need review")
  }
  if (explicitId) {
    const exact = transactions.find((row) => stringAt(row, "id") === explicitId) || null
    if (checkoutStatus === "SUCCEEDED" && exact && sumupPaymentStatus(stringAt(exact, "status")) !== "SUCCEEDED") {
      throw new Error("SumUp paid checkout points to an unconfirmed payment attempt and needs review")
    }
    return exact
  }
  const candidates = transactions.filter((row) =>
    sumupPaymentStatus(stringAt(row, "status")) === checkoutStatus
  )
  if (checkoutStatus === "SUCCEEDED" && transactions.length && candidates.length !== 1) {
    throw new Error("SumUp paid checkout has ambiguous successful payment attempts and needs review")
  }
  if (candidates.length === 1) return candidates[0]
  if (!candidates.length) return null
  const dated = candidates.map((row) => ({ row, date: safeDate(stringAt(row, "timestamp")) }))
  if (dated.some(({ date }) => !date)) return null
  dated.sort((left, right) => right.date!.getTime() - left.date!.getTime())
  if (dated[0].date!.getTime() === dated[1].date!.getTime()) return null
  return dated[0].row
}

function checkoutPaymentResult(
  context: ProviderExecutionContext,
  checkout: Record<string, unknown>
): ProviderPaymentResult {
  const checkoutId = stringAt(checkout, "id")
  const currencyText = stringAt(checkout, "currency")
  if (!checkoutId || !currencyText) throw new Error("SumUp returned an incomplete checkout")
  if (stringAt(checkout, "merchant_code") !== merchantCode(context)) {
    throw new Error("SumUp checkout belongs to a different merchant")
  }
  const currency = normalizePaymentCurrency(currencyText)
  const latest = checkoutTransaction(checkout)
  const transactionId = stringAt(checkout, "transaction_id") || stringAt(latest, "id")
  const status = stringAt(checkout, "status")
  return {
    provider: "SUMUP",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: `checkout:${checkoutId}`,
    providerChargeId: transactionId,
    status: sumupPaymentStatus(status),
    amountMinor: amountToMinor(checkout.amount, currency),
    currency,
    failureCode:
      stringAt(latest, "failure_code") ||
      stringAt(checkout, "failure_code") ||
      stringAt(checkout, "error_code"),
    failureMessage:
      stringAt(latest, "failure_message") ||
      stringAt(checkout, "failure_message") ||
      stringAt(checkout, "error_message"),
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
      checkoutAwaitingPayment:
        stringAt(checkout, "status") === "PENDING" &&
        Array.isArray(checkout.transactions) && checkout.transactions.length === 0 &&
        !transactionId,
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

function sumupRefundStatus(value: string | null): ProviderRefundResult["status"] {
  switch (value) {
    case "REFUNDED":
    case "SUCCESSFUL":
      return "SUCCEEDED"
    case "FAILED":
    case "REFUND_FAILED":
      return "FAILED"
    case "CANCELED":
    case "CANCELLED":
      return "CANCELED"
    default:
      return "PROCESSING"
  }
}

function sumupTransactionEvents(transaction: Record<string, unknown>) {
  const values = [
    ...(Array.isArray(transaction.events) ? transaction.events : []),
    ...(Array.isArray(transaction.transaction_events) ? transaction.transaction_events : []),
  ]
  const byId = new Map<string, Record<string, unknown>>()
  for (const value of values) {
    if (!isRecord(value)) continue
    const id = stringAt(value, "id")
    const type = stringAt(value, "event_type") || stringAt(value, "type")
    if (id && type === "REFUND") byId.set(id, value)
  }
  return [...byId.values()]
}

function sumupRefundResult(
  context: ProviderExecutionContext,
  providerPaymentId: string,
  transaction: Record<string, unknown>,
  event: Record<string, unknown>
): ProviderRefundResult {
  const id = stringAt(event, "id")
  const currencyText = stringAt(transaction, "currency")
  const transactionId = stringAt(transaction, "id") || stringAt(transaction, "transaction_id")
  if (!id || !currencyText || !transactionId) {
    throw new Error("SumUp returned an incomplete refund event")
  }
  const currency = normalizePaymentCurrency(currencyText)
  return {
    provider: "SUMUP",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: id,
    providerPaymentId,
    status: sumupRefundStatus(stringAt(event, "status")),
    amountMinor: amountToMinor(event.amount, currency),
    currency,
    failureCode: stringAt(event, "failure_code"),
    failureMessage: stringAt(event, "failure_message"),
    providerCreatedAt: safeDate(stringAt(event, "timestamp") || stringAt(event, "date")),
    rawReference: {
      transactionId,
      eventType: stringAt(event, "event_type") || stringAt(event, "type"),
      eventStatus: stringAt(event, "status"),
      merchantCode: stringAt(transaction, "merchant_code"),
    },
  }
}

async function listSumupTransactionRefunds(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  providerPaymentId: string,
  transaction: Record<string, unknown>
) {
  const transactionCode = stringAt(transaction, "transaction_code")
  if (!transactionCode) throw new Error("SumUp transaction has no refund-history reference")
  const query = new URLSearchParams({
    transaction_code: transactionCode,
    order: "ascending",
    limit: "200",
  })
  query.append("types[]", "REFUND")
  const values = await sumupCollectionRequest(
    http,
    context,
    `/v2.1/merchants/${encodeURIComponent(merchantCode(context))}/transactions/history?${query}`
  )
  return values.flatMap((value) => {
    if (
      !isRecord(value) ||
      (stringAt(value, "type") || "").toUpperCase() !== "REFUND" ||
      stringAt(value, "transaction_code") !== transactionCode
    ) {
      return []
    }
    return [sumupRefundResult(context, providerPaymentId, transaction, value)]
  })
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

// SumUp cannot save a card and take the purchase in one API request. Bind a
// separate, reimbursed setup to the immutable purchase before charging it.
function customerCardSetupReference(context: ProviderExecutionContext, checkout: Record<string, unknown>) {
  const id = stringAt(checkout, "id")
  const customer = stringAt(checkout, "customer_id")
  const currency = normalizePaymentCurrency(stringAt(checkout, "currency") || "")
  if (!id || !customer || stringAt(checkout, "merchant_code") !== merchantCode(context)) {
    throw new Error("SumUp card setup has no matching purchase identity")
  }
  return `customer_save_${createHash("sha256").update(JSON.stringify([
    merchantCode(context), id, customer, currency, amountToMinor(checkout.amount, currency),
  ])).digest("hex")}`.slice(0, SUMUP_CHECKOUT_REFERENCE_MAX_LENGTH)
}

function assertCustomerCardSetup(context: ProviderExecutionContext, purchase: Record<string, unknown>, setup: Record<string, unknown>) {
  const currency = normalizePaymentCurrency(stringAt(purchase, "currency") || "")
  if (
    !stringAt(setup, "id") ||
    stringAt(setup, "checkout_reference") !== customerCardSetupReference(context, purchase) ||
    stringAt(setup, "merchant_code") !== merchantCode(context) ||
    stringAt(setup, "customer_id") !== stringAt(purchase, "customer_id") ||
    stringAt(setup, "purpose") !== "SETUP_RECURRING_PAYMENT" ||
    normalizePaymentCurrency(stringAt(setup, "currency") || "") !== currency ||
    amountToMinor(setup.amount, currency) !== decimalStringToMinor("1", currency)
  ) throw new Error("SumUp card setup does not match this purchase")
}

// The one SumUp widget form that verifies a card (SETUP_RECURRING_PAYMENT) and
// then pays the bound purchase with the new token. A customer "save my card"
// purchase and the first payment of a renewing membership both use it, so a
// membership saves its card in the same step as its first payment.
type EmbeddedCardSetupRequest = {
  savePaymentMethod?: boolean
  savePaymentMethodFor?: "CUSTOMER" | "MERCHANT" | null
  customerId?: string | null
  storedCredentialUsage?: string | null
}

function embeddedCardSetupUsage(request: EmbeddedCardSetupRequest) {
  if (!request.savePaymentMethod || !request.customerId) return null
  // An unstated owner means the studio's renewal authority, as in the checkout service.
  const saveFor = request.savePaymentMethodFor || "MERCHANT"
  if (saveFor === "CUSTOMER" && !request.storedCredentialUsage) return "CUSTOMER" as const
  if (saveFor === "MERCHANT" && request.storedCredentialUsage === "RECURRING") return "RECURRING" as const
  return null
}

async function findCustomerCardSetup(http: ProviderHttpClient, context: ProviderExecutionContext, purchase: Record<string, unknown>) {
  const matches = await sumupCollectionRequest(http, context,
    `/v0.1/checkouts?${new URLSearchParams({ checkout_reference: customerCardSetupReference(context, purchase) })}`)
  if (matches.length > 1) throw new Error("SumUp returned duplicate card setups for one purchase")
  if (!matches.length) return null
  if (!isRecord(matches[0])) throw new Error("SumUp returned an invalid card setup")
  assertCustomerCardSetup(context, purchase, matches[0])
  return matches[0]
}

async function createSumupCheckout(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1],
  hosted: boolean,
  webhookUrl: string
) {
  const currency = normalizePaymentCurrency(request.currency)
  const references = checkoutReferences(request.idempotencyKey)
  const checkoutReference = references[0]
  const amountMinor = assertPositiveMinorAmount(request.amountMinor)
  const matches = await findCheckoutReferences(http, context, references)
  if (matches.length > 1) {
    throw new Error("SumUp returned duplicate checkouts for one Current payment")
  }
  const existing = matches[0]
  if (existing !== undefined) {
    if (!isRecord(existing)) throw new Error("SumUp returned an invalid existing checkout")
    const existingCurrency = normalizePaymentCurrency(stringAt(existing, "currency") || "")
    const existingPurpose = stringAt(existing, "purpose") || "CHECKOUT"
    if (
      !references.includes(stringAt(existing, "checkout_reference") || "") ||
      stringAt(existing, "merchant_code") !== merchantCode(context) ||
      amountToMinor(existing.amount, existingCurrency) !== amountMinor ||
      existingCurrency !== currency ||
      existingPurpose !== "CHECKOUT" ||
      (request.customerId && stringAt(existing, "customer_id") !== request.customerId)
    ) {
      throw new Error("SumUp checkout reference is already attached to a different payment")
    }
    if ((stringAt(existing, "checkout_reference") || "").length > SUMUP_CHECKOUT_REFERENCE_MAX_LENGTH &&
        checkoutPaymentResult(context, existing).status === "PROCESSING") {
      throw new Error("This existing SumUp checkout has an oversized legacy reference and needs review. No replacement payment was created.")
    }
    return existing
  }
  return sumupRequest(http, context, "POST", "/v0.1/checkouts", {
    checkout_reference: checkoutReference,
    amount: Number(minorToDecimalString(amountMinor, currency)),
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
  readonly refundSettlementObservation = "RECONCILIATION" as const
  readonly embeddedCheckoutCanSaveCustomerPaymentMethod = true as const
  readonly embeddedCheckoutCanSavePaymentMethod = true as const

  private assertSavedCardsCertified(context: ProviderExecutionContext) {
    if (context.account.publicConfig?.recurringPaymentsCertified !== true) {
      throw new Error(
        "SumUp saved cards are blocked until the studio account is approved and certified"
      )
    }
  }

  constructor(
    private readonly http: ProviderHttpClient = defaultProviderHttpClient,
    private readonly webhookBaseUrl: () => string | undefined = () => process.env.PAYMENT_PROVIDER_WEBHOOK_BASE_URL,
    private readonly refundObservationDelaysMs: readonly number[] = [500, 1_500, 3_500, 5_000]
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
    const merchant = await sumupRequest(this.http, context, "GET", `/v1/merchants/${encodeURIComponent(code)}`)
    const returnedCode = stringAt(merchant, "merchant_code")
    const matches = returnedCode === code
    const environmentMatches = context.account.environment === "SANDBOX"
      ? merchant.sandbox === true
      : merchant.sandbox !== true
    if (!environmentMatches) {
      throw new Error("SumUp credential does not match the configured Sandbox or Live environment")
    }
    const business = recordAt(merchant, "company")
    const address = recordAt(business, "address")
    const recurringPaymentsCertified =
      context.account.publicConfig?.recurringPaymentsCertified === true
    const verifiedCapabilities = [...this.capabilities].filter(
      (capability) =>
        recurringPaymentsCertified ||
        !SUMUP_APPROVAL_GATED_RECURRING_CAPABILITIES.has(capability)
    )
    return {
      valid: matches,
      chargesEnabled: matches,
      payoutsEnabled: null,
      merchantId: returnedCode,
      businessName: stringAt(business, "name"),
      country: stringAt(address, "country"),
      defaultCurrency: stringAt(merchant, "default_currency")?.toLowerCase() || null,
      problems: [
        ...(!matches ? ["The credential returned a different SumUp merchant"] : []),
        ...(matches && !recurringPaymentsCertified
          ? [
              "SumUp saved cards and recurring payments remain blocked until SumUp support approval and a real setup plus off-session charge are certified",
            ]
          : []),
      ],
      capabilities: matches ? verifiedCapabilities : [],
    }
  }

  async createCheckoutSession(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createCheckoutSession"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    if (request.presentationPreference === "NATIVE_SDK") {
      throw new Error("SumUp native checkout is not enabled in this web adapter")
    }
    if (request.captureMode === "MANUAL") throw new Error("SumUp hosted checkout does not expose manual capture")
    const useEmbedded = request.presentationPreference === "EMBEDDED_WEB"
    const cardSetupUsage = embeddedCardSetupUsage(request)
    if (request.savePaymentMethod) {
      this.assertSavedCardsCertified(context)
      if (!useEmbedded || !cardSetupUsage) {
        throw new Error("SumUp card saving requires separate customer-present widget verification")
      }
    }
    const checkout = await createSumupCheckout(this.http, context, request, true, this.webhookUrl(context))
    const result = checkoutPaymentResult(context, checkout)
    const url = stringAt(checkout, "hosted_checkout_url")
    if (!url) throw new Error("SumUp did not return a Hosted Checkout URL")
    let customerSetup: Record<string, unknown> | null = null
    if (request.savePaymentMethod && result.status === "PROCESSING") {
      customerSetup = await findCustomerCardSetup(this.http, context, checkout)
      if (!customerSetup) {
        customerSetup = await sumupRequest(this.http, context, "POST", "/v0.1/checkouts", {
          checkout_reference: customerCardSetupReference(context, checkout),
          amount: 1,
          currency: normalizePaymentCurrency(request.currency).toUpperCase(),
          merchant_code: merchantCode(context),
          customer_id: request.customerId,
          purpose: "SETUP_RECURRING_PAYMENT",
          description: "Verify card before purchase (temporary authorisation)",
          redirect_url: request.returnUrl,
          return_url: this.webhookUrl(context),
        })
        assertCustomerCardSetup(context, checkout, customerSetup)
      }
    }
    return {
      provider: "SUMUP" as const,
      accountScopeId: context.account.accountScopeId,
      providerPaymentId: result.providerPaymentId,
      providerSessionId: result.providerPaymentId.slice("checkout:".length),
      status: result.status === "PROCESSING" ? "REQUIRES_ACTION" as const : result.status,
      presentation: useEmbedded
        ? {
            kind: "EMBEDDED_WEB" as const,
            sdk: "SUMUP" as const,
            clientSecret: customerSetup ? stringAt(customerSetup, "id")! : result.providerPaymentId.slice("checkout:".length),
            publicKey: "",
            sessionId: result.providerPaymentId.slice("checkout:".length),
            providerConfig: {
              currency: normalizePaymentCurrency(request.currency).toUpperCase(),
              amountMinor: request.amountMinor,
              environment: context.account.environment,
              ...(customerSetup ? { customerCardSetupId: stringAt(customerSetup, "id"), temporaryAuthorizationAmount: 1, cardSetupUsage } : {}),
              ...(typeof context.account.publicConfig?.merchantCountry === "string"
                ? {
                    merchantCountry:
                      context.account.publicConfig.merchantCountry,
                  }
                : {}),
              ...(typeof context.account.publicConfig?.googlePayMerchantId === "string" &&
                typeof context.account.publicConfig?.googlePayMerchantName === "string"
                ? {
                    googlePayMerchantId:
                      context.account.publicConfig.googlePayMerchantId,
                    googlePayMerchantName:
                      context.account.publicConfig.googlePayMerchantName,
                  }
                : {}),
            },
            ...(request.savePaymentMethod ? {} : { fallbackUrl: url }),
          }
        : { kind: "HOSTED_REDIRECT" as const, url },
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
    const checkout = await sumupRequest(this.http, context, "GET", `/v0.1/checkouts/${encodeURIComponent(reference.id)}`)
    if (stringAt(checkout, "id") !== reference.id) throw new Error("SumUp returned a different checkout")
    const result = checkoutPaymentResult(context, checkout)
    // A token charge need not echo the token. Recover only the setup bound to
    // this exact purchase, never a customer's most recent or same-amount card.
    if (result.status === "SUCCEEDED" && !result.paymentMethodId && result.customerId &&
        stringAt(checkout, "purpose") !== "SETUP_RECURRING_PAYMENT" &&
        context.account.publicConfig?.recurringPaymentsCertified === true) {
      const setup = await findCustomerCardSetup(this.http, context, checkout)
      if (setup) {
        const verified = await this.retrievePaymentMethodSetup(context, `checkout:${stringAt(setup, "id")}`)
        if (verified.status === "SUCCEEDED" && verified.providerCustomerId === result.customerId &&
            verified.paymentMethod?.status === "ACTIVE" && verified.paymentMethod.customerInitiatedReusable) {
          return { ...result, paymentMethodId: verified.paymentMethod.providerPaymentMethodId, mandateId: null }
        }
      }
    }
    return result
  }

  async completeEmbeddedCheckout(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    providerConfirmationToken: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["completeEmbeddedCheckout"]>>[3]
  ) {
    assertStudioOwnedAccount(context)
    this.assertSavedCardsCertified(context)
    const cardSetupUsage = embeddedCardSetupUsage(request)
    if (!cardSetupUsage || !request.customerId) {
      throw new Error("SumUp customer card-saving consent is missing")
    }
    const reference = parseSumupResourceId(providerPaymentId)
    if (reference.kind !== "checkout") throw new Error("SumUp purchase checkout reference is invalid")
    const purchase = await sumupRequest(this.http, context, "GET", `/v0.1/checkouts/${encodeURIComponent(reference.id)}`)
    const current = checkoutPaymentResult(context, purchase)
    if (current.providerPaymentId !== providerPaymentId || current.customerId !== request.customerId ||
        current.amountMinor !== request.amountMinor || current.currency !== normalizePaymentCurrency(request.currency) ||
        !checkoutReferences(request.idempotencyKey).includes(String(current.rawReference?.checkoutReference || ""))) {
      throw new Error("SumUp purchase identity changed before card verification")
    }
    if (current.status !== "PROCESSING" && current.status !== "REQUIRES_ACTION") return this.retrievePayment(context, providerPaymentId)
    const setup = await findCustomerCardSetup(this.http, context, purchase)
    if (!setup || stringAt(setup, "id") !== providerConfirmationToken) {
      throw new Error("SumUp confirmation belongs to a different card setup")
    }
    const verified = await this.retrievePaymentMethodSetup(context, `checkout:${providerConfirmationToken}`)
    if (verified.status !== "SUCCEEDED" || verified.providerCustomerId !== request.customerId ||
        !verified.paymentMethod?.customerInitiatedReusable || verified.paymentMethod.status !== "ACTIVE" ||
        (cardSetupUsage === "RECURRING" && (!verified.paymentMethod.reusable || !verified.providerMandateId))) {
      throw new DefinitiveProviderPaymentFailure("SUMUP", "CARD_SETUP_NOT_CONFIRMED", "Finish your bank's card verification before paying. No purchase charge was made.")
    }
    // The customer is present and has just passed the bank check, so the first
    // charge is customer-initiated even when the card is kept for renewals.
    const result = await this.completeCustomerInitiatedSavedPayment(context, providerPaymentId, {
      ...request, savePaymentMethod: false, savePaymentMethodFor: null, storedCredentialUsage: undefined,
      paymentMethodId: verified.paymentMethod.providerPaymentMethodId,
    })
    return { ...result, customerId: request.customerId,
      paymentMethodId: result.paymentMethodId || verified.paymentMethod.providerPaymentMethodId,
      mandateId: cardSetupUsage === "RECURRING" ? verified.providerMandateId : null }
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
    let checkout: Record<string, unknown>
    try {
      checkout = await createSumupCheckout(
        this.http,
        context,
        request,
        false,
        this.webhookUrl(context)
      )
    } catch (error) {
      if (isDefinitivePaymentHttpFailure(error)) {
        const code =
          stringAt(error.payload, "error_code") ||
          stringAt(error.payload, "code") ||
          "PROVIDER_REQUEST_REJECTED"
        const detail =
          stringAt(error.payload, "message") ||
          stringAt(error.payload, "error_message") ||
          stringAt(error.payload, "error")
        throw new DefinitiveProviderPaymentFailure(
          "SUMUP",
          code,
          detail || "SumUp rejected the recurring payment request.",
          error.requestId
        )
      }
      throw error
    }
    const checkoutId = stringAt(checkout, "id")
    if (!checkoutId) throw new Error("SumUp did not return a checkout ID")
    const existingResult = checkoutPaymentResult(context, checkout)
    if (existingResult.status !== "PROCESSING") return existingResult
    try {
      const processed = await sumupRequest(this.http, context, "PUT", `/v0.1/checkouts/${encodeURIComponent(checkoutId)}`, {
        payment_type: "card",
        token: stored.token,
        customer_id: stored.customerId,
      })
      return checkoutPaymentResult(context, processed)
    } catch {
      // Creation returned an exact checkout ID. Re-read it after any processing
      // error so a successful, failed, or still-pending provider result wins
      // over the transport response. A failed read remains outcome-unknown.
      return this.retrievePayment(context, `checkout:${checkoutId}`)
    }
  }

  async completeCustomerInitiatedSavedPayment(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: Parameters<NonNullable<PaymentProviderAdapter["completeCustomerInitiatedSavedPayment"]>>[2]
  ) {
    assertStudioOwnedAccount(context)
    this.assertSavedCardsCertified(context)
    if (!request.paymentMethodId || !request.customerId || request.storedCredentialUsage) {
      throw new Error("SumUp customer-present saved-card payment is incomplete")
    }
    const stored = parsePaymentMethod(request.paymentMethodId)
    if (stored.customerId !== request.customerId) {
      throw new Error("SumUp saved instrument belongs to a different customer")
    }
    const methods = await this.listPaymentMethods(context, request.customerId)
    if (!methods.some(
      (method) =>
        method.providerPaymentMethodId === request.paymentMethodId &&
        method.customerInitiatedReusable === true &&
        method.status === "ACTIVE"
    )) {
      throw new Error("SumUp did not verify the selected saved card")
    }
    const reference = parseSumupResourceId(providerPaymentId)
    if (reference.kind !== "checkout") {
      throw new Error("SumUp saved-card checkout reference is invalid")
    }
    const current = await this.retrievePayment(context, providerPaymentId)
    if (
      current.amountMinor !== request.amountMinor ||
      current.currency !== normalizePaymentCurrency(request.currency) ||
      current.customerId !== request.customerId ||
      !checkoutReferences(request.idempotencyKey).includes(String(current.rawReference?.checkoutReference || ""))
    ) {
      throw new Error("SumUp saved-card checkout identity does not match")
    }
    if (current.status !== "PROCESSING" && current.status !== "REQUIRES_ACTION") {
      return current
    }
    const processed = await sumupRequest(
      this.http,
      context,
      "PUT",
      `/v0.1/checkouts/${encodeURIComponent(reference.id)}`,
      {
        payment_type: "card",
        token: stored.token,
        customer_id: stored.customerId,
      }
    )
    const result = checkoutPaymentResult(context, processed)
    return {
      ...result,
      customerId: request.customerId,
      paymentMethodId: request.paymentMethodId,
    }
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
    const transactionPath = `/v2.1/merchants/${encodeURIComponent(merchantCode(context))}/transactions?${new URLSearchParams({ id: transactionId })}`
    const before = await sumupRequest(this.http, context, "GET", transactionPath)
    if (
      stringAt(before, "id") !== transactionId ||
      stringAt(before, "merchant_code") !== merchantCode(context) ||
      normalizePaymentCurrency(stringAt(before, "currency") || "") !== currency
    ) {
      throw new Error("SumUp refund transaction belongs to a different merchant, payment, or currency")
    }
    const existingRefunds = await listSumupTransactionRefunds(
      this.http,
      context,
      request.providerPaymentId,
      before
    )
    const existingRefundIds = new Set(existingRefunds.map((refund) => refund.providerRefundId))
    const matchingExistingRefunds = existingRefunds.filter(
      (refund) => refund.amountMinor === request.amountMinor
    )
    if (matchingExistingRefunds.length > 0) {
      throw new DefinitiveProviderRefundFailure(
        "SUMUP",
        "EXTERNAL_REFUND_RECONCILIATION_REQUIRED",
        "A matching SumUp refund already exists; manual reconciliation is required before another refund can be sent"
      )
    }
    const externallyRefundedMinor = existingRefunds
      .filter((refund) => refund.status !== "FAILED" && refund.status !== "CANCELED")
      .reduce((total, refund) => total + refund.amountMinor, 0)
    if (externallyRefundedMinor > 0) {
      throw new DefinitiveProviderRefundFailure(
        "SUMUP",
        "EXTERNAL_REFUND_RECONCILIATION_REQUIRED",
        "This SumUp transaction already has provider-side refunds that CURRENT has not reconciled; manual reconciliation is required before another refund can be sent"
      )
    }
    await sumupRequest(
      this.http,
      context,
      "POST",
      // This is SumUp's documented full/partial transaction-refund endpoint.
      // Do not substitute the similarly named merchant payment-refund endpoint:
      // in sandbox it treated an amount-bearing request as a full refund.
      `/v0.1/me/refund/${encodeURIComponent(transactionId)}`,
      { amount: Number(minorToDecimalString(assertPositiveMinorAmount(request.amountMinor), currency)) }
    )
    for (let observation = 0; ; observation += 1) {
      const observedRefunds = await listSumupTransactionRefunds(
        this.http,
        context,
        request.providerPaymentId,
        before
      )
      const matches = observedRefunds.filter(
        (refund) => !existingRefundIds.has(refund.providerRefundId) && refund.amountMinor === request.amountMinor
      )
      if (matches.length === 1) {
        return matches[0]
      }
      if (matches.length > 1) {
        throw new Error("SumUp refund outcome is ambiguous and requires manual reconciliation")
      }
      const delayMs = this.refundObservationDelaysMs[observation]
      if (delayMs === undefined) break
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
    throw new Error("SumUp refund outcome is unknown and requires manual reconciliation")
  }

  async retrieveRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["retrieveRefund"]>>[1]
  ) {
    const reference = parseSumupResourceId(request.providerPaymentId)
    let transactionId = reference.id
    if (reference.kind !== "transaction") {
      const checkout = await sumupRequest(this.http, context, "GET", `/v0.1/checkouts/${encodeURIComponent(reference.id)}`)
      const transactions = Array.isArray(checkout.transactions) ? checkout.transactions : []
      const latest = transactions.length && isRecord(transactions.at(-1)) ? transactions.at(-1) as Record<string, unknown> : null
      transactionId = stringAt(checkout, "transaction_id") || stringAt(latest, "id") || ""
      if (!transactionId) throw new Error("SumUp checkout has no refundable transaction")
    }
    const transaction = await sumupRequest(
      this.http,
      context,
      "GET",
      `/v2.1/merchants/${encodeURIComponent(merchantCode(context))}/transactions?${new URLSearchParams({ id: transactionId })}`
    )
    if (
      stringAt(transaction, "id") !== transactionId ||
      stringAt(transaction, "merchant_code") !== merchantCode(context)
    ) {
      throw new Error("SumUp refund belongs to a different merchant or payment")
    }
    const matches = (await listSumupTransactionRefunds(
      this.http,
      context,
      request.providerPaymentId,
      transaction
    )).filter((refund) => refund.providerRefundId === request.providerRefundId)
    if (matches.length !== 1) throw new Error("SumUp refund could not be uniquely identified")
    return matches[0]
  }

  async listPaymentRefunds(
    context: ProviderExecutionContext,
    providerPaymentId: string
  ): Promise<ProviderRefundResult[]> {
    const reference = parseSumupResourceId(providerPaymentId)
    let transactionId = reference.id
    if (reference.kind !== "transaction") {
      const checkout = await sumupRequest(this.http, context, "GET", `/v0.1/checkouts/${encodeURIComponent(reference.id)}`)
      const transactions = Array.isArray(checkout.transactions) ? checkout.transactions : []
      const latest = transactions.length && isRecord(transactions.at(-1)) ? transactions.at(-1) as Record<string, unknown> : null
      transactionId = stringAt(checkout, "transaction_id") || stringAt(latest, "id") || ""
      if (!transactionId) throw new Error("SumUp checkout has no refundable transaction")
    }
    const transaction = await sumupRequest(
      this.http,
      context,
      "GET",
      `/v2.1/merchants/${encodeURIComponent(merchantCode(context))}/transactions?${new URLSearchParams({ id: transactionId })}`
    )
    if (
      stringAt(transaction, "id") !== transactionId ||
      stringAt(transaction, "merchant_code") !== merchantCode(context)
    ) {
      throw new Error("SumUp refunds belong to a different merchant or payment")
    }
    return listSumupTransactionRefunds(this.http, context, providerPaymentId, transaction)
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
    const legacySetupFingerprint = `setup_${createHash("sha256")
      .update(fingerprintProviderSetupMetadata(metadata))
      .digest("hex")}`
    const setupFingerprint = legacySetupFingerprint.slice(0, SUMUP_CHECKOUT_REFERENCE_MAX_LENGTH)
    const currency = normalizePaymentCurrency(request.currency)
    const setupReferences = [...new Set([setupFingerprint, legacySetupFingerprint.slice(0, 64), legacySetupFingerprint])]
    const matches = await findCheckoutReferences(this.http, context, setupReferences)
    if (matches.length > 1) {
      throw new Error("SumUp returned duplicate checkouts for one recurring setup")
    }
    const existing = matches[0]
    const setupAmountMinor = decimalStringToMinor("1", currency)
    let checkout: Record<string, unknown>
    if (existing !== undefined) {
      if (!isRecord(existing)) throw new Error("SumUp returned an invalid existing setup checkout")
      const existingCurrency = normalizePaymentCurrency(stringAt(existing, "currency") || "")
      if (
        !setupReferences.includes(stringAt(existing, "checkout_reference") || "") ||
        stringAt(existing, "merchant_code") !== merchantCode(context) ||
        amountToMinor(existing.amount, existingCurrency) !== setupAmountMinor ||
        existingCurrency !== currency ||
        stringAt(existing, "customer_id") !== request.providerCustomerId ||
        stringAt(existing, "purpose") !== "SETUP_RECURRING_PAYMENT"
      ) {
        throw new Error("SumUp setup reference is already attached to a different recurring mandate")
      }
      if ((stringAt(existing, "checkout_reference") || "").length > SUMUP_CHECKOUT_REFERENCE_MAX_LENGTH &&
          checkoutPaymentResult(context, existing).status === "PROCESSING") {
        throw new Error("This existing SumUp setup has an oversized legacy reference and needs review. No replacement setup was created.")
      }
      checkout = existing
    } else {
      checkout = await sumupRequest(this.http, context, "POST", "/v0.1/checkouts", {
        checkout_reference: setupFingerprint,
        amount: 1,
        currency: currency.toUpperCase(),
        merchant_code: merchantCode(context),
        description: "Verify recurring payment method",
        customer_id: request.providerCustomerId,
        purpose: "SETUP_RECURRING_PAYMENT",
        redirect_url: request.returnUrl,
        return_url: this.webhookUrl(context),
      })
    }
    const checkoutId = stringAt(checkout, "id")
    if (!checkoutId || !setupReferences.includes(stringAt(checkout, "checkout_reference") || "")) {
      throw new Error("SumUp returned an invalid recurring setup checkout")
    }
    return {
      providerSetupId: `checkout:${checkoutId}`,
      status: "REQUIRES_ACTION" as const,
      presentation: {
        kind: "EMBEDDED_WEB" as const,
        sdk: "SUMUP" as const,
        clientSecret: checkoutId,
        publicKey: "not-required",
        sessionId: checkoutId,
        providerConfig: {
          temporaryAuthorizationAmount: 1,
          currency: currency.toUpperCase(),
        },
      },
    }
  }

  async retrievePaymentMethodSetup(
    context: ProviderExecutionContext,
    providerSetupId: string
  ) {
    const reference = parseSumupResourceId(providerSetupId)
    if (reference.kind !== "checkout") throw new Error("SumUp setup reference is invalid")
    const checkout = await sumupRequest(
      this.http,
      context,
      "GET",
      `/v0.1/checkouts/${encodeURIComponent(reference.id)}`
    )
    if (
      stringAt(checkout, "id") !== reference.id ||
      stringAt(checkout, "merchant_code") !== merchantCode(context) ||
      stringAt(checkout, "purpose") !== "SETUP_RECURRING_PAYMENT"
    ) {
      throw new Error("SumUp recurring setup belongs to a different merchant or purpose")
    }
    const customerId = stringAt(checkout, "customer_id")
    const token = stringAt(checkout, "payment_instrument", "token")
    const mandate = recordAt(checkout, "mandate")
    const mandateActive =
      stringAt(mandate, "status") === "active" &&
      stringAt(mandate, "merchant_code") === merchantCode(context)
    const payment = checkoutPaymentResult(context, checkout)
    let paymentMethod: ProviderPaymentMethod | null = null
    if (payment.status === "SUCCEEDED" && customerId && token && mandateActive) {
      const methods = await this.listPaymentMethods(context, customerId)
      paymentMethod = methods.find(
        (method) => method.providerPaymentMethodId === encodePaymentMethod(customerId, token)
      ) || null
      if (!paymentMethod) throw new Error("SumUp setup token is not attached to the verified customer")
    }
    return {
      providerSetupId: `checkout:${reference.id}`,
      status: payment.status,
      providerCustomerId: customerId,
      providerMandateId: payment.status === "SUCCEEDED" && mandateActive ? token : null,
      usage: stringAt(checkout, "purpose") === "SETUP_RECURRING_PAYMENT"
        ? "RECURRING" as const
        : null,
      paymentMethod,
      metadata: {
        setupFingerprint: stringAt(checkout, "checkout_reference") || "",
      },
    }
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
      const active = value.active !== false && stringAt(mandate, "status") === "active"
      const reusable =
        active && stringAt(mandate, "merchant_code") === merchantCode(context)
      return [{
        providerPaymentMethodId: encodePaymentMethod(providerCustomerId, token),
        providerCustomerId,
        type: "CARD",
        brand: stringAt(value, "card", "type"),
        last4: stringAt(value, "card", "last_4_digits"),
        expiryMonth: null,
        expiryYear: null,
        reusable,
        customerInitiatedReusable:
          reusable &&
          context.account.publicConfig?.recurringPaymentsCertified === true,
        status: reusable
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

  async createWebhookConnectionCheck(
    context: ProviderExecutionContext,
    input: { currency: string }
  ) {
    assertStudioOwnedAccount(context)
    const currency = normalizePaymentCurrency(input.currency)
    // A 1.00 checkout that nobody pays: it never charges anyone and SumUp
    // lets it lapse. Its notification proves the key, the merchant and
    // Current's webhook URL work together before the first real payment.
    const checkout = await sumupRequest(this.http, context, "POST", "/v0.1/checkouts", {
      checkout_reference: `current-connection-check-${randomBytes(8).toString("hex")}`,
      amount: Number(minorToDecimalString(100, currency)),
      currency: currency.toUpperCase(),
      merchant_code: merchantCode(context),
      description: "Current connection check (not charged)",
      return_url: this.webhookUrl(context),
      purpose: "CHECKOUT",
    })
    const checkoutId = stringAt(checkout, "id")
    if (!checkoutId || stringAt(checkout, "merchant_code") !== merchantCode(context)) {
      throw new Error("SumUp did not create the connection check")
    }
    return { rawBody: JSON.stringify({ event_type: "CHECKOUT_STATUS_CHANGED", id: checkoutId }) }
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
