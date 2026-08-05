import { createHash } from "node:crypto"
import type { PaymentProviderAdapter, ProviderAccountHealth } from "../provider-adapter"
import {
  assertMinorAmount,
  normalizePaymentCurrency,
  type PaymentProviderCapability,
  type ProviderExecutionContext,
  type ProviderPaymentResult,
  type ProviderRefundResult,
} from "../provider-types"
import {
  assertStudioOwnedAccount,
  boundedIdempotencyKey,
  defaultProviderHttpClient,
  isRecord,
  parseProviderJson,
  requireProviderCredential,
  safeDate,
  stringAt,
  type ProviderHttpClient,
} from "./http"

export const WORLDPAY_PROVIDER_CAPABILITIES = new Set<PaymentProviderCapability>([
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "PAYMENTS",
  "FULL_REFUNDS",
  "PARTIAL_REFUNDS",
  "OFF_SESSION_PAYMENTS",
])

type WorldpayPaymentReference = {
  selfHref: string
  amountMinor: number
  currency: string
  transactionReference: string
}

function worldpayBaseUrl(context: ProviderExecutionContext) {
  return context.account.environment === "SANDBOX"
    ? "https://try.access.worldpay.com"
    : "https://access.worldpay.com"
}

function worldpayHeaders(context: ProviderExecutionContext, url?: string) {
  const username = requireProviderCredential(context, "Worldpay", "username")
  const password = requireProviderCredential(context, "Worldpay", "password")
  const accessPayments = url ? new URL(url).pathname.startsWith("/api/payments/") : false
  return {
    Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
    "Content-Type": accessPayments ? "application/json" : "application/vnd.worldpay.payments-v6+json",
    Accept: accessPayments ? "application/json" : "application/vnd.worldpay.payments-v6+json",
    ...(accessPayments ? { "WP-Api-Version": "2024-06-01" } : {}),
  }
}

function assertWorldpayUrl(context: ProviderExecutionContext, value: string, purpose: string) {
  let url: URL
  try { url = new URL(value) } catch { throw new Error(`Worldpay ${purpose} URL is invalid`) }
  const expected = new URL(worldpayBaseUrl(context))
  if (url.protocol !== "https:" || url.origin !== expected.origin || url.username || url.password || url.hash) {
    throw new Error(`Worldpay ${purpose} URL is not allowed`)
  }
  if (!url.pathname.startsWith("/payments/") && !url.pathname.startsWith("/api/payments/")) {
    throw new Error(`Worldpay ${purpose} URL is not a payment resource`)
  }
  return url.toString()
}

async function worldpayRequest(
  http: ProviderHttpClient,
  context: ProviderExecutionContext,
  method: string,
  url: string,
  body?: Record<string, unknown>
) {
  const response = await http(assertWorldpayUrl(context, url, "action"), {
    method,
    headers: worldpayHeaders(context, url),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return parseProviderJson("Worldpay", response, ["wp-correlationid", "request-id"])
}

function encodeWorldpayPaymentReference(reference: WorldpayPaymentReference) {
  return `worldpay:${Buffer.from(JSON.stringify(reference)).toString("base64url")}`
}

function parseWorldpayPaymentReference(value: string): WorldpayPaymentReference {
  if (!value.startsWith("worldpay:")) throw new Error("Worldpay payment reference is invalid")
  let parsed: unknown
  try { parsed = JSON.parse(Buffer.from(value.slice(9), "base64url").toString("utf8")) } catch {
    throw new Error("Worldpay payment reference is invalid")
  }
  if (
    !isRecord(parsed) ||
    !stringAt(parsed, "selfHref") ||
    typeof parsed.amountMinor !== "number" ||
    !Number.isSafeInteger(parsed.amountMinor) ||
    parsed.amountMinor < 0 ||
    !stringAt(parsed, "currency") ||
    !stringAt(parsed, "transactionReference")
  ) {
    throw new Error("Worldpay payment reference is invalid")
  }
  return {
    selfHref: stringAt(parsed, "selfHref")!,
    amountMinor: parsed.amountMinor,
    currency: normalizePaymentCurrency(stringAt(parsed, "currency")),
    transactionReference: stringAt(parsed, "transactionReference")!,
  }
}

function worldpayStatus(value: string | null): ProviderPaymentResult["status"] {
  switch (value?.toLowerCase()) {
    case "authorized":
    case "sentforsettlement":
    case "settled":
    case "partiallysettled":
      return "SUCCEEDED"
    case "refused":
    case "error":
    case "settlementfailed":
    case "fraudhighrisk":
    case "3dsauthenticationfailed":
      return "FAILED"
    case "cancelled":
    case "sentforcancellation":
    case "expired":
      return "CANCELED"
    case "3dsdevicedatarequired":
    case "3dschallenged":
      return "REQUIRES_ACTION"
    default:
      return "PROCESSING"
  }
}

function actionHref(value: Record<string, unknown>, ...names: string[]) {
  for (const name of names) {
    const href = stringAt(value, "_actions", name, "href")
      || stringAt(value, "_links", name, "href")
    if (href) return href
  }
  return null
}

function selfHref(value: Record<string, unknown>) {
  return stringAt(value, "_links", "self", "href")
    || stringAt(value, "_actions", "query", "href")
    || stringAt(value, "_links", "events", "href")
}

function worldpayPaymentResult(
  context: ProviderExecutionContext,
  raw: Record<string, unknown>,
  reference: WorldpayPaymentReference
): ProviderPaymentResult {
  const outcome = stringAt(raw, "lastEvent") || stringAt(raw, "outcome")
  return {
    provider: "WORLDPAY",
    accountScopeId: context.account.accountScopeId,
    providerPaymentId: encodeWorldpayPaymentReference(reference),
    providerChargeId: stringAt(raw, "paymentId") || reference.transactionReference,
    status: worldpayStatus(outcome),
    amountMinor: reference.amountMinor,
    currency: reference.currency,
    failureCode: stringAt(raw, "code"),
    failureMessage: stringAt(raw, "description"),
    requiresActionUrl: actionHref(raw, "3dsDeviceData", "3dsChallenge"),
    providerCreatedAt: safeDate(stringAt(raw, "timestamp")),
    rawReference: {
      outcome,
      transactionReference: reference.transactionReference,
      refundAvailable: Boolean(actionHref(raw, "refundPayment", "partiallyRefundPayment", "partialRefundPayment")),
    },
  }
}

function transactionReference(value: string) {
  const normalized = value.replace(/[^A-Za-z0-9\-_/!@#$%()*=.:;?\[\]{}~+]/g, "-")
  return boundedIdempotencyKey(normalized || "current-payment", 64)
}

function narrative(value: string) {
  const normalized = value.replace(/[^A-Za-z0-9 .,'&-]/g, " ").trim()
  return (normalized || "Studio payment").slice(0, 24)
}

export class WorldpayPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly provider = "WORLDPAY" as const
  readonly capabilities = WORLDPAY_PROVIDER_CAPABILITIES

  constructor(private readonly http: ProviderHttpClient = defaultProviderHttpClient) {}

  async inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth> {
    assertStudioOwnedAccount(context)
    const entity = context.account.externalMerchantAccountId.trim()
    if (!/^[A-Za-z0-9][A-Za-z0-9 -]{1,31}$/.test(entity)) {
      throw new Error("Worldpay merchant entity is invalid")
    }
    // Access Worldpay has no merchant-self endpoint. A read-only query verifies the Basic
    // credentials without attempting a charge. Entity ownership remains enforced by Worldpay
    // when the merchant.entity is included in every payment.
    const url = `${worldpayBaseUrl(context)}/payments/events?transactionReference=current-account-validation`
    const response = await this.http(url, { method: "GET", headers: worldpayHeaders(context) })
    await response.text()
    const authenticated = response.ok || response.status === 404
    return {
      valid: authenticated,
      chargesEnabled: authenticated,
      payoutsEnabled: null,
      merchantId: entity,
      businessName: null,
      country: null,
      defaultCurrency: null,
      problems: authenticated
        ? ["Payout status is not exposed by the credential check and must be monitored in Worldpay."]
        : [`Worldpay credential check failed with HTTP ${response.status}`],
      capabilities: [...this.capabilities],
    }
  }

  async chargeSavedPaymentMethod(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["chargeSavedPaymentMethod"]>>[1]
  ) {
    assertStudioOwnedAccount(context)
    if (!request.paymentMethodId || !request.mandateId) {
      throw new Error("Worldpay recurring charging requires a Current-verified recurring action and mandate")
    }
    const actionUrl = assertWorldpayUrl(context, request.paymentMethodId, "recurring payment")
    if (!/\/payments\/(?:authorizations|sales)\/(?:cardOnFile|recurring)\//.test(new URL(actionUrl).pathname)) {
      throw new Error("Worldpay saved payment method must be a recurring-payment action returned by Worldpay")
    }
    const currency = normalizePaymentCurrency(request.currency)
    const referenceValue = transactionReference(request.idempotencyKey)
    const raw = await worldpayRequest(this.http, context, "POST", actionUrl, {
      transactionReference: referenceValue,
      merchant: { entity: context.account.externalMerchantAccountId },
      instruction: {
        requestAutoSettlement: { enabled: true },
        narrative: { line1: narrative(request.description) },
        value: { amount: assertMinorAmount(request.amountMinor), currency: currency.toUpperCase() },
      },
    })
    const queryHref = selfHref(raw)
    if (!queryHref) throw new Error("Worldpay did not return a query link for the payment")
    const reference: WorldpayPaymentReference = {
      selfHref: assertWorldpayUrl(context, queryHref, "payment query"),
      amountMinor: request.amountMinor,
      currency,
      transactionReference: referenceValue,
    }
    return worldpayPaymentResult(context, raw, reference)
  }

  async retrievePayment(context: ProviderExecutionContext, providerPaymentId: string) {
    const reference = parseWorldpayPaymentReference(providerPaymentId)
    const raw = await worldpayRequest(this.http, context, "GET", reference.selfHref)
    return worldpayPaymentResult(context, raw, reference)
  }

  async createRefund(
    context: ProviderExecutionContext,
    request: Parameters<NonNullable<PaymentProviderAdapter["createRefund"]>>[1]
  ): Promise<ProviderRefundResult> {
    const reference = parseWorldpayPaymentReference(request.providerPaymentId)
    const currency = normalizePaymentCurrency(request.currency)
    if (currency !== reference.currency || request.amountMinor > reference.amountMinor) {
      throw new Error("Worldpay refund amount or currency does not match the original payment")
    }
    const payment = await worldpayRequest(this.http, context, "GET", reference.selfHref)
    const full = request.amountMinor === reference.amountMinor
    const href = full
      ? actionHref(payment, "refundPayment")
      : actionHref(payment, "partiallyRefundPayment", "partialRefundPayment")
    if (!href) throw new Error(`Worldpay payment is not currently available for a ${full ? "full" : "partial"} refund`)
    const body = full ? {} : {
      reference: transactionReference(request.idempotencyKey),
      value: { amount: request.amountMinor, currency: currency.toUpperCase() },
    }
    const refund = await worldpayRequest(this.http, context, "POST", href, body)
    const outcome = stringAt(refund, "outcome")
    return {
      provider: "WORLDPAY",
      accountScopeId: context.account.accountScopeId,
      providerRefundId: stringAt(refund, "paymentId")
        || `requested:${createHash("sha256").update(request.idempotencyKey).digest("hex")}`,
      providerPaymentId: request.providerPaymentId,
      status: outcome === "refused" || outcome === "refundFailed" ? "FAILED" : "PROCESSING",
      amountMinor: request.amountMinor,
      currency,
      failureCode: stringAt(refund, "code"),
      failureMessage: stringAt(refund, "description"),
      providerCreatedAt: new Date(),
      rawReference: { outcome, originalTransactionReference: reference.transactionReference },
    }
  }
}
