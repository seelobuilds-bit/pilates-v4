export type CheckoutProvider = "STRIPE" | "RYFT"
export type RyftControllerPaymentType = "Standard" | "Recurring" | "Unscheduled"

type PaymentSessionBase = {
  clientSecret: string
  paymentId: string
}

export type StripePaymentSession = PaymentSessionBase & {
  provider: "STRIPE"
  publishableKey: string
  connectedAccountId: string | null
}

export type RyftPaymentSession = PaymentSessionBase & {
  provider: "RYFT"
  paymentType: RyftControllerPaymentType
  paymentSessionId: string
  publicKey: string
  accountId: string | null
  merchantName?: string
  merchantCountryCode?: string
}

export type ProviderPaymentSession = StripePaymentSession | RyftPaymentSession

export type ProviderPaymentReference = {
  provider: CheckoutProvider
  providerPaymentId: string
  paymentId: string
}

export type RyftCheckoutDisposition = "SUCCEEDED" | "PROCESSING" | "ACTION_REQUIRED" | "RETRYABLE" | "FAILED"

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Payment initialization returned an invalid response")
  }
  return value as UnknownRecord
}

function requiredString(record: UnknownRecord, key: string, message: string): string {
  const value = record[key]
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(message)
  }
  return value.trim()
}

function optionalString(record: UnknownRecord, key: string): string | undefined {
  const value = record[key]
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined
}

function requiredRyftPaymentType(record: UnknownRecord): RyftControllerPaymentType {
  const paymentType = requiredString(
    record,
    "paymentType",
    "Ryft did not return the Payment Session type"
  )
  if (
    paymentType !== "Standard" &&
    paymentType !== "Recurring" &&
    paymentType !== "Unscheduled"
  ) {
    throw new Error(`Unsupported Ryft payment type: ${paymentType}`)
  }
  return paymentType
}

/**
 * Normalises both the new provider-aware contract and the legacy Stripe response.
 * A response without `provider` is deliberately treated as Stripe unless it has a
 * Ryft Payment Session identifier, preserving existing studios during migration.
 */
export function parseProviderPaymentSession(value: unknown): ProviderPaymentSession {
  const record = asRecord(value)
  const rawProvider = optionalString(record, "provider")?.toUpperCase()
  const inferredProvider = optionalString(record, "paymentSessionId") || optionalString(record, "providerPaymentSessionId") ? "RYFT" : "STRIPE"
  const provider = rawProvider || inferredProvider
  const clientSecret = requiredString(record, "clientSecret", "Payment initialization did not return a client secret")
  const paymentId = requiredString(record, "paymentId", "Payment initialization did not return a payment record")

  if (provider === "RYFT") {
    return {
      provider: "RYFT",
      paymentType: requiredRyftPaymentType(record),
      clientSecret,
      paymentId,
      paymentSessionId:
        optionalString(record, "paymentSessionId") ||
        requiredString(record, "providerPaymentSessionId", "Ryft did not return a Payment Session ID"),
      publicKey: requiredString(record, "publicKey", "Ryft did not return a public key"),
      accountId: optionalString(record, "accountId") || null,
      merchantName: optionalString(record, "merchantName"),
      merchantCountryCode: optionalString(record, "merchantCountryCode")?.toUpperCase(),
    }
  }

  if (provider === "STRIPE") {
    return {
      provider: "STRIPE",
      clientSecret,
      paymentId,
      publishableKey: requiredString(record, "publishableKey", "Stripe did not return a publishable key"),
      connectedAccountId: optionalString(record, "connectedAccountId") || null,
    }
  }

  throw new Error(`Unsupported payment provider: ${provider}`)
}

export function parseProviderPaymentReference(
  value: unknown,
  fallbackProvider: CheckoutProvider,
  paymentId: string
): ProviderPaymentReference {
  const record = asRecord(value)
  const rawProvider = optionalString(record, "provider")?.toUpperCase()
  if (rawProvider && rawProvider !== "RYFT" && rawProvider !== "STRIPE") {
    throw new Error(`Unsupported payment provider: ${rawProvider}`)
  }
  const provider: CheckoutProvider = rawProvider === "RYFT" || rawProvider === "STRIPE" ? rawProvider : fallbackProvider
  const providerPaymentId =
    optionalString(record, "providerPaymentId") ||
    optionalString(record, "providerPaymentSessionId") ||
    optionalString(record, "paymentReference") ||
    optionalString(record, "paymentSessionId") ||
    optionalString(record, "paymentIntentId")

  if (!providerPaymentId) {
    throw new Error("The payment provider did not return a payment reference")
  }

  return { provider, providerPaymentId, paymentId }
}

/**
 * Sends the provider-neutral fields plus the provider's legacy-specific key so
 * old Stripe confirmation routes continue to work throughout the dual run.
 */
export function buildConfirmationBody(reference: ProviderPaymentReference, extra?: UnknownRecord): UnknownRecord {
  return {
    ...extra,
    provider: reference.provider,
    providerPaymentId: reference.providerPaymentId,
    paymentReference: reference.providerPaymentId,
    paymentId: reference.paymentId,
    ...(reference.provider === "RYFT"
      ? { paymentSessionId: reference.providerPaymentId }
      : { paymentIntentId: reference.providerPaymentId }),
  }
}

export function classifyRyftPaymentStatus(status: string | null | undefined): RyftCheckoutDisposition {
  switch (status) {
    case "Captured":
      return "SUCCEEDED"
    case "Approved":
    case "Processing":
      return "PROCESSING"
    case "PendingAction":
      return "ACTION_REQUIRED"
    case "PendingPayment":
      return "RETRYABLE"
    case "Voided":
    default:
      return "FAILED"
  }
}
