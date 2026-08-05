import { createHash } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import {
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
  assertPositiveMinorAmount,
  constantTimeEqual,
  decimalStringToMinor,
  defaultProviderHttpClient,
  isRecord,
  minorToDecimalString,
  parseProviderJson,
  recordAt,
  requireProviderCredential,
  safeDate,
  stringAt,
  verifyHmac,
  type ProviderHttpClient,
} from "./http"

export const BRAINTREE_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "PAYMENTS",
  "MANUAL_CAPTURE",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
  "WEBHOOKS",
])

const PAYMENT_FIELDS = `
  id
  legacyId
  status
  createdAt
  orderId
  merchantAccountId
  amount { value currencyCode }
  customer { id }
  paymentMethod { id }
`

function braintreeBaseUrl(context: ProviderExecutionContext) {
  return context.account.environment === "SANDBOX"
    ? "https://payments.sandbox.braintree-api.com/graphql"
    : "https://payments.braintree-api.com/graphql"
}

function braintreeKeyPair(context: ProviderExecutionContext) {
  assertStudioOwnedAccount(context)
  if (context.account.connectionType !== "API_CREDENTIALS") {
    throw new Error(
      "Braintree OAuth credentials are not supported; configure a public/private key pair"
    )
  }
  return {
    publicKey: requireProviderCredential(context, "Braintree", "publicKey"),
    privateKey: requireProviderCredential(context, "Braintree", "privateKey"),
  }
}

function braintreeAuthorization(context: ProviderExecutionContext) {
  const { publicKey, privateKey } = braintreeKeyPair(context)
  return `Basic ${Buffer.from(`${publicKey}:${privateKey}`, "utf8").toString("base64")}`
}

async function braintreeRequest(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  query: string,
  variables: Record<string, unknown>
) {
  const response = await http(braintreeBaseUrl(context), {
    method: "POST",
    headers: {
      Authorization: braintreeAuthorization(context),
      "Braintree-Version": "2019-01-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  })
  const payload = await parseProviderJson("Braintree", response, ["Braintree-Request-Id"])
  if (Array.isArray(payload.errors) && payload.errors.length) {
    const first = payload.errors.find(isRecord)
    const errorType = stringAt(first, "extensions", "errorType") || "unknown"
    const legacyCode = stringAt(first, "extensions", "legacyCode")
    throw new Error(`Braintree GraphQL ${errorType} error${legacyCode ? ` (${legacyCode})` : ""}`)
  }
  const data = recordAt(payload, "data")
  if (!data) throw new Error("Braintree returned no GraphQL data")
  return data
}

function mapBraintreePaymentStatus(status: string | null): ProviderPaymentResult["status"] {
  switch (status) {
    case "SETTLED":
    case "SETTLEMENT_CONFIRMED":
      return "SUCCEEDED"
    case "FAILED":
    case "PROCESSOR_DECLINED":
    case "GATEWAY_REJECTED":
    case "SETTLEMENT_DECLINED":
      return "FAILED"
    case "VOIDED":
      return "CANCELED"
    case "AUTHORIZED":
    case "AUTHORIZING":
    case "SUBMITTED_FOR_SETTLEMENT":
    case "SETTLING":
    case "SETTLEMENT_PENDING":
      return "PROCESSING"
    default:
      return "PROCESSING"
  }
}

function braintreePaymentResult(
  context: ProviderExecutionContext,
  transaction: Record<string, unknown>
): ProviderPaymentResult {
  const merchantAccountId = assertBraintreeTransactionScope(context, transaction)
  const id = stringAt(transaction, "id")
  const currency = stringAt(transaction, "amount", "currencyCode")
  const value = stringAt(transaction, "amount", "value")
  if (!id || !currency || !value) throw new Error("Braintree returned an incomplete transaction")
  const status = stringAt(transaction, "status")
  return {
    provider: "PAYPAL_BRAINTREE",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: id,
    providerChargeId: stringAt(transaction, "legacyId") || id,
    status: mapBraintreePaymentStatus(status),
    amountMinor: decimalStringToMinor(value, currency),
    currency: normalizePaymentCurrency(currency),
    failureCode: stringAt(transaction, "statusHistory", "0", "processorResponse", "legacyCode"),
    failureMessage: stringAt(transaction, "statusHistory", "0", "processorResponse", "message"),
    customerId: stringAt(transaction, "customer", "id"),
    paymentMethodId: stringAt(transaction, "paymentMethod", "id"),
    providerCreatedAt: safeDate(stringAt(transaction, "createdAt")),
    rawReference: {
      status,
      legacyId: stringAt(transaction, "legacyId"),
      orderId: stringAt(transaction, "orderId"),
      merchantAccountId,
    },
  }
}

function mapBraintreeRefundStatus(status: string | null): ProviderRefundResult["status"] {
  if (status === "SETTLED" || status === "SETTLEMENT_CONFIRMED") return "SUCCEEDED"
  if (status === "FAILED" || status === "PROCESSOR_DECLINED" || status === "SETTLEMENT_DECLINED") return "FAILED"
  if (status === "VOIDED") return "CANCELED"
  return "PROCESSING"
}

function braintreeRefundResult(
  context: ProviderExecutionContext,
  refund: Record<string, unknown>,
  fallbackPaymentId?: string
): ProviderRefundResult {
  const refundedTransaction = recordAt(refund, "refundedTransaction")
  if (!refundedTransaction) {
    throw new Error("Braintree returned a refund without its transaction scope")
  }
  assertBraintreeTransactionScope(context, refundedTransaction)
  const id = stringAt(refund, "id")
  const currency = stringAt(refund, "amount", "currencyCode")
  const amount = stringAt(refund, "amount", "value")
  const paymentId = stringAt(refund, "refundedTransaction", "id") || fallbackPaymentId
  if (!id || !currency || !amount || !paymentId) throw new Error("Braintree returned an incomplete refund")
  if (fallbackPaymentId && paymentId !== fallbackPaymentId) {
    throw new Error("Braintree refund belongs to a different transaction")
  }
  return {
    provider: "PAYPAL_BRAINTREE",
    accountScopeId: context.account.accountScopeId,
    providerRefundId: id,
    providerPaymentId: paymentId,
    status: mapBraintreeRefundStatus(stringAt(refund, "status")),
    amountMinor: decimalStringToMinor(amount, currency),
    currency: normalizePaymentCurrency(currency),
    providerCreatedAt: safeDate(stringAt(refund, "createdAt")),
    rawReference: { status: stringAt(refund, "status"), orderId: stringAt(refund, "orderId") },
  }
}

function braintreeMerchantAccountId(context: ProviderExecutionContext) {
  assertStudioOwnedAccount(context)
  const merchantAccountId = context.account.externalMerchantAccountId.trim()
  const accountScopeId = context.account.accountScopeId.trim()
  if (!merchantAccountId || !accountScopeId) {
    throw new Error("Braintree Merchant Account ID is not configured")
  }
  if (merchantAccountId !== accountScopeId) {
    throw new Error("Braintree merchant account and account scope do not match")
  }
  return merchantAccountId
}

function assertBraintreeTransactionScope(
  context: ProviderExecutionContext,
  transaction: Record<string, unknown>
) {
  const expectedMerchantAccountId = braintreeMerchantAccountId(context)
  const merchantAccountId = stringAt(transaction, "merchantAccountId")
  if (!merchantAccountId) {
    throw new Error("Braintree transaction merchant account is missing")
  }
  if (merchantAccountId !== expectedMerchantAccountId) {
    throw new Error("Braintree transaction belongs to a different merchant account")
  }
  return merchantAccountId
}

function xmlText(xml: string, section: string | null, tag: string) {
  const source = section
    ? xml.match(new RegExp(`<${section}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${section}>`, "i"))?.[1] || ""
    : xml
  const value = source.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1]
  return value
    ?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() || null
}

function normalizeBraintreeWebhook(
  context: ProviderExecutionContext,
  payload: string,
  signature: string
): ProviderWebhookEvent {
  let xml: string
  try { xml = Buffer.from(payload, "base64").toString("utf8") } catch { throw new Error("Braintree webhook payload is invalid") }
  if (!xml.trim().startsWith("<")) throw new Error("Braintree webhook payload is invalid")
  const kind = xmlText(xml, null, "kind") || "unknown"
  const timestampText = xmlText(xml, null, "timestamp")
  const subscriptionId = xmlText(xml, "subscription", "id")
  const transactionId = xmlText(xml, "transaction", "id")
  const disputeId = xmlText(xml, "dispute", "id")
  const paymentMethodId = xmlText(xml, "payment-method", "token") || xmlText(xml, "paymentMethod", "id")
  const merchantAccountId =
    xmlText(xml, "dispute", "merchant-account-id") ||
    xmlText(xml, "dispute", "merchantAccountId") ||
    xmlText(xml, "subscription", "merchant-account-id") ||
    xmlText(xml, "subscription", "merchantAccountId") ||
    xmlText(xml, "transaction", "merchant-account-id") ||
    xmlText(xml, "transaction", "merchantAccountId") ||
    xmlText(xml, null, "merchant-account-id") ||
    xmlText(xml, null, "merchantAccountId")
  let resourceType: ProviderWebhookEvent["resourceType"] = "UNKNOWN"
  let resourceId: string | null = null
  if (subscriptionId || kind.includes("subscription")) { resourceType = "SUBSCRIPTION"; resourceId = subscriptionId }
  else if (disputeId || kind.includes("dispute")) { resourceType = "DISPUTE"; resourceId = disputeId }
  else if (transactionId || kind.includes("transaction")) { resourceType = "PAYMENT"; resourceId = transactionId }
  else if (paymentMethodId || kind.includes("payment_method")) { resourceType = "PAYMENT_METHOD"; resourceId = paymentMethodId }
  if (merchantAccountId && merchantAccountId !== braintreeMerchantAccountId(context)) {
    throw new Error("Braintree webhook belongs to a different merchant account")
  }
  const accountBound = merchantAccountId === braintreeMerchantAccountId(context)
  // Braintree signs at gateway level. Events without a merchantAccountId cannot
  // safely be assigned to one of several location/currency merchant accounts.
  if (resourceType !== "UNKNOWN" && !accountBound) {
    resourceType = "UNKNOWN"
    resourceId = null
  }
  return {
    provider: "PAYPAL_BRAINTREE",
    accountScopeId: context.account.accountScopeId,
    providerEventId: createHash("sha256").update(`${signature}:${payload}`, "utf8").digest("hex"),
    eventType: kind,
    providerCreatedAt: safeDate(timestampText),
    resourceType,
    resourceId,
    normalizedStatus: xmlText(
      xml,
      resourceType === "SUBSCRIPTION"
        ? "subscription"
        : resourceType === "DISPUTE"
          ? "dispute"
          : "transaction",
      "status"
    ),
    payload: {
      kind,
      resourceId,
      subscriptionId,
      transactionId,
      disputeId,
      paymentMethodId,
      merchantAccountId,
      accountBound,
      timestamp: timestampText,
    },
  }
}

export class BraintreePaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "PAYPAL_BRAINTREE" as const
  readonly capabilities = BRAINTREE_PROVIDER_CAPABILITIES

  constructor(private readonly http: ProviderHttpClient = defaultProviderHttpClient) {}

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    const merchantAccountId = braintreeMerchantAccountId(context)
    const data = await braintreeRequest(this.http, context, `
      query InspectMerchant($search: MerchantAccountSearchInput!) {
        merchant {
          id status companyName countryName
          merchantAccounts(search: $search, first: 2) {
            edges { node { id status currencyCode dbaName } }
          }
        }
      }
    `, { search: { id: { is: merchantAccountId } } })
    const merchant = recordAt(data, "merchant")
    const connection = recordAt(merchant, "merchantAccounts")
    const edges = connection && Array.isArray(connection.edges) ? connection.edges : []
    const account = edges.map((edge) => recordAt(edge, "node")).find((node) => stringAt(node, "id") === merchantAccountId)
    if (!account) throw new Error("Braintree credential does not expose the configured Merchant Account ID")
    const active = stringAt(account, "status") === "ACTIVE"
    return {
      valid: active,
      chargesEnabled: active,
      payoutsEnabled: active,
      merchantId: merchantAccountId,
      businessName: stringAt(account, "dbaName") || stringAt(merchant, "companyName"),
      country: stringAt(merchant, "countryName"),
      defaultCurrency: stringAt(account, "currencyCode")?.toLowerCase() || null,
      problems: active ? [] : ["Braintree merchant account is not active"],
      capabilities: active ? [...this.capabilities] : [],
    }
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string) {
    braintreeMerchantAccountId(context)
    const data = await braintreeRequest(this.http, context, `
      query Transaction($id: ID!) { node(id: $id) { ... on Transaction { ${PAYMENT_FIELDS} } } }
    `, { id: providerPaymentId })
    const transaction = recordAt(data, "node")
    if (!transaction) throw new Error("Braintree transaction was not found")
    return braintreePaymentResult(context, transaction)
  }

  async capturePayment(context: ProviderExecutionContext, providerPaymentId: string, amountMinor: number | null, idempotencyKey: string) {
    const existing = await this.retrievePayment(context, providerPaymentId)
    if (existing.status === "SUCCEEDED") return existing
    const transactionOptions = amountMinor === null ? undefined : {
      amount: minorToDecimalString(assertPositiveMinorAmount(amountMinor), existing.currency),
    }
    const data = await braintreeRequest(this.http, context, `
      mutation Capture($input: CaptureTransactionInput!) {
        captureTransaction(input: $input) { transaction { ${PAYMENT_FIELDS} } }
      }
    `, {
      input: {
        transactionId: providerPaymentId,
        clientMutationId: idempotencyKey,
        apiRequestKey: idempotencyKey,
        transaction: transactionOptions,
      },
    })
    const transaction = recordAt(data, "captureTransaction", "transaction")
    if (!transaction) throw new Error("Braintree did not return the captured transaction")
    return braintreePaymentResult(context, transaction)
  }

  async cancelPayment(context: ProviderExecutionContext, providerPaymentId: string, idempotencyKey: string) {
    const existing = await this.retrievePayment(context, providerPaymentId)
    if (existing.status === "CANCELED") return existing
    const data = await braintreeRequest(this.http, context, `
      mutation Void($input: VoidTransactionInput!) {
        voidTransaction(input: $input) { transaction { ${PAYMENT_FIELDS} } }
      }
    `, { input: { transactionId: providerPaymentId, clientMutationId: idempotencyKey } })
    const transaction = recordAt(data, "voidTransaction", "transaction")
    if (!transaction) throw new Error("Braintree did not return the voided transaction")
    return braintreePaymentResult(context, transaction)
  }

  async chargeSavedPaymentMethod(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]) {
    assertStudioOwnedAccount(context)
    if (!request.customerId || !request.paymentMethodId || !request.mandateId) {
      throw new Error("Braintree off-session charging requires a customer, payment method, and Current mandate")
    }
    const currency = normalizePaymentCurrency(request.currency)
    const mutation = request.captureMode === "MANUAL" ? "authorizePaymentMethod" : "chargePaymentMethod"
    const payload = request.captureMode === "MANUAL" ? "authorizePaymentMethod" : "chargePaymentMethod"
    const data = await braintreeRequest(this.http, context, `
      mutation Charge($input: ${request.captureMode === "MANUAL" ? "AuthorizePaymentMethodInput" : "ChargePaymentMethodInput"}!) {
        ${mutation}(input: $input) { transaction { ${PAYMENT_FIELDS} } }
      }
    `, {
      input: {
        clientMutationId: request.idempotencyKey,
        apiRequestKey: request.idempotencyKey,
        paymentMethodId: request.paymentMethodId,
        transaction: {
          amount: minorToDecimalString(assertPositiveMinorAmount(request.amountMinor), currency),
          merchantAccountId: braintreeMerchantAccountId(context),
          orderId: request.localPaymentId,
          paymentInitiator: request.storedCredentialUsage === "RECURRING" ? "RECURRING" : "UNSCHEDULED",
        },
      },
    })
    const transaction = recordAt(data, payload, "transaction")
    if (!transaction) throw new Error("Braintree did not return the transaction")
    return braintreePaymentResult(context, transaction)
  }

  async createRefund(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]) {
    await this.retrievePayment(context, request.providerPaymentId)
    const currency = normalizePaymentCurrency(request.currency)
    const orderId = `current-${createHash("sha256").update(request.idempotencyKey).digest("hex").slice(0, 32)}`
    const data = await braintreeRequest(this.http, context, `
      mutation Refund($input: RefundTransactionInput!) {
        refundTransaction(input: $input) {
          refund { id status createdAt orderId amount { value currencyCode } refundedTransaction { id merchantAccountId } }
        }
      }
    `, {
      input: {
        transactionId: request.providerPaymentId,
        clientMutationId: request.idempotencyKey,
        refund: {
          amount: minorToDecimalString(assertPositiveMinorAmount(request.amountMinor), currency),
          orderId,
        },
      },
    })
    const refund = recordAt(data, "refundTransaction", "refund")
    if (!refund) throw new Error("Braintree did not return the refund")
    return braintreeRefundResult(context, refund, request.providerPaymentId)
  }

  async createCustomer(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["createCustomer"]>>[1]) {
    const data = await braintreeRequest(this.http, context, `
      mutation Customer($input: CreateCustomerInput!) {
        createCustomer(input: $input) { customer { id email } }
      }
    `, {
      input: {
        clientMutationId: request.idempotencyKey,
        customer: {
          email: request.email,
          firstName: request.firstName || undefined,
          lastName: request.lastName || undefined,
          phoneNumber: request.phone || undefined,
        },
      },
    })
    const customer = recordAt(data, "createCustomer", "customer")
    const id = stringAt(customer, "id")
    if (!id) throw new Error("Braintree did not return the customer")
    return { providerCustomerId: id, email: stringAt(customer, "email") }
  }

  async listPaymentMethods(context: ProviderExecutionContext, providerCustomerId: string): Promise<ProviderPaymentMethod[]> {
    const data = await braintreeRequest(this.http, context, `
      query CustomerPaymentMethods($id: ID!) {
        node(id: $id) {
          ... on Customer {
            id
            paymentMethods(first: 100) {
              edges { node { id usage details { __typename ... on CreditCardDetails { brandCode last4 expirationMonth expirationYear } } } }
            }
          }
        }
      }
    `, { id: providerCustomerId })
    const customer = recordAt(data, "node")
    const methods = recordAt(customer, "paymentMethods")
    const edges = methods && Array.isArray(methods.edges) ? methods.edges : []
    return edges.flatMap((edge) => {
      const method = recordAt(edge, "node")
      const id = stringAt(method, "id")
      if (!id) return []
      const details = recordAt(method, "details")
      const reusable = stringAt(method, "usage") === "MULTI_USE"
      const expiryMonthText = stringAt(details, "expirationMonth")
      const expiryYearText = stringAt(details, "expirationYear")
      return [{
        providerPaymentMethodId: id,
        providerCustomerId,
        type: stringAt(details, "__typename") || "PAYMENT_METHOD",
        brand: stringAt(details, "brandCode")?.toLowerCase() || null,
        last4: stringAt(details, "last4"),
        expiryMonth: expiryMonthText ? Number(expiryMonthText) : null,
        expiryYear: expiryYearText ? Number(expiryYearText) : null,
        reusable,
        status: reusable ? "ACTIVE" as const : "INACTIVE" as const,
      }]
    })
  }

  async deletePaymentMethod(context: ProviderExecutionContext, providerPaymentMethodId: string) {
    await braintreeRequest(this.http, context, `
      mutation DeletePaymentMethod($input: DeletePaymentMethodFromVaultInput!) {
        deletePaymentMethodFromVault(input: $input) { clientMutationId }
      }
    `, { input: { paymentMethodId: providerPaymentMethodId, clientMutationId: providerPaymentMethodId } })
  }

  async verifyAndNormalizeWebhook(context: ProviderExecutionContext, request: Parameters<NonNullable<PaymentProviderAdapter["verifyAndNormalizeWebhook"]>>[1]) {
    const form = new URLSearchParams(request.rawBody)
    const signature = form.get("bt_signature")
    const payload = form.get("bt_payload")
    if (!signature || !payload) throw new Error("Braintree webhook signature or payload is missing")
    const { publicKey, privateKey } = braintreeKeyPair(context)
    const candidate = signature.split("&").map((part) => part.split("|", 2)).find(([key]) => constantTimeEqual(key, publicKey))
    if (!candidate?.[1] || !verifyHmac("sha1", privateKey, payload, candidate[1], "hex")) {
      throw new Error("Braintree webhook signature is invalid")
    }
    return [normalizeBraintreeWebhook(context, payload, signature)]
  }
}
