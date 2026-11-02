export const PAYMENT_PROVIDERS = [
  "STRIPE",
  "RYFT",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "PAYPAL_BRAINTREE",
  "CHECKOUT_COM",
  "ADYEN",
  "WORLDPAY",
  "SUMUP",
] as const

export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number]

/**
 * Providers that a studio can connect for new payment routes. The remaining
 * PaymentProvider enum values are intentionally retained so historical rows,
 * reports, refunds and old migrations remain readable after a provider is
 * retired from onboarding.
 */
export const SUPPORTED_PAYMENT_PROVIDERS = [
  "STRIPE",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "SUMUP",
] as const satisfies readonly PaymentProviderName[]

export type SupportedPaymentProviderName =
  (typeof SUPPORTED_PAYMENT_PROVIDERS)[number]

export const PAYMENT_PROVIDER_CAPABILITIES = [
  "ACCOUNT_CONNECTION",
  "ACCOUNT_HEALTH",
  "HOSTED_CHECKOUT",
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
  "DISPUTES",
  "PAYOUT_REPORTING",
  "TERMINAL",
] as const

export type PaymentProviderCapability = (typeof PAYMENT_PROVIDER_CAPABILITIES)[number]

export type PaymentProviderEnvironment = "SANDBOX" | "LIVE"
export type ProviderCredentialMode =
  | "OAUTH"
  | "API_KEY"
  | "OAUTH_OR_API_KEY"
  | "BASIC"
  | "KEY_PAIR"

export type ProviderAccountContext = {
  providerAccountId: string
  provider: PaymentProviderName
  accountScopeId: string
  externalMerchantAccountId: string
  ownership: "STUDIO_OWNED" | "LEGACY_PLATFORM_MANAGED"
  connectionType: "OAUTH" | "API_CREDENTIALS" | "LEGACY_CONNECT"
  credentialRef: string
  credentialVersion: number
  publicConfig?: Readonly<Record<string, unknown>>
  environment: PaymentProviderEnvironment
  studioId: string
  locationId: string | null
}

export type ProviderCredentials = Readonly<Record<string, string>>

export type ProviderExecutionContext = {
  account: ProviderAccountContext
  credentials: ProviderCredentials
}

export type ProviderPaymentStatus =
  | "REQUIRES_ACTION"
  | "PROCESSING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELED"

export type ProviderRefundStatus =
  | "PROCESSING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELED"

export type ProviderSubscriptionStatus =
  | "PENDING"
  | "ACTIVE"
  | "PAST_DUE"
  | "PAUSED"
  | "CANCELED"
  | "ENDED"

export type ProviderCaptureMode = "AUTOMATIC" | "MANUAL"
export type StoredCredentialUsage = "RECURRING" | "UNSCHEDULED"

export type ProviderCheckoutPresentation =
  | {
      kind: "HOSTED_REDIRECT"
      url: string
    }
  | {
      kind: "EMBEDDED_WEB"
      sdk: "STRIPE" | "SUMUP" | "SQUARE" | "REVOLUT" | "MOLLIE" | "PAYPAL"
      clientSecret: string
      publicKey: string
      sessionId: string
      providerConfig?: Record<string, unknown>
      /**
       * A provider-hosted page for the same immutable payment resource. It is
       * intentionally optional because Stripe PaymentIntents and Mollie card
       * tokens cannot safely manufacture a second hosted payment as fallback.
       */
      fallbackUrl?: string | null
    }
  | {
      kind: "NATIVE_SDK"
      clientSecret: string
      publicKey: string
      sessionId: string
      sdk: string
      providerConfig?: Record<string, unknown>
    }

export type ProviderCheckoutSession = {
  provider: PaymentProviderName
  accountScopeId: string
  providerPaymentId: string
  providerSessionId: string
  status: ProviderPaymentStatus
  presentation: ProviderCheckoutPresentation
  expiresAt: Date | null
  rawReference?: Record<string, unknown>
}

export type ProviderPaymentRequest = {
  localPaymentId: string
  amountMinor: number
  currency: string
  idempotencyKey: string
  description: string
  customerId?: string | null
  paymentMethodId?: string | null
  /**
   * Verified provider-side stored-payment authority. For processors whose
   * merchant-initiated charge links back to the customer-initiated payment,
   * this is the verified initial payment transaction/session id rather than a
   * separate mandate object id.
   */
  mandateId?: string | null
  storedCredentialUsage?: StoredCredentialUsage | null
  savePaymentMethod?: boolean
  /**
   * Who may reuse a method collected by this customer-present checkout.
   * CUSTOMER never grants unattended or subscription authority. MERCHANT is
   * reserved for the separately consented recurring/setup flows.
   */
  savePaymentMethodFor?: "CUSTOMER" | "MERCHANT" | null
  captureMode?: ProviderCaptureMode
  presentationPreference?: "AUTO" | "HOSTED_REDIRECT" | "EMBEDDED_WEB" | "NATIVE_SDK"
  returnUrl: string
  cancelUrl?: string | null
  metadata: Record<string, string>
}

/**
 * A short-lived token produced inside a processor-owned iframe. Raw card data
 * must never be passed to this method or through a Current API route.
 */
export type ProviderEmbeddedCheckoutConfirmation = {
  providerPaymentId: string
  providerConfirmationToken: string
  request: ProviderPaymentRequest
}

export type ProviderPaymentResult = {
  provider: PaymentProviderName
  accountScopeId: string
  providerPaymentId: string
  providerChargeId?: string | null
  status: ProviderPaymentStatus
  amountMinor: number
  currency: string
  failureCode?: string | null
  failureMessage?: string | null
  receiptUrl?: string | null
  customerId?: string | null
  paymentMethodId?: string | null
  mandateId?: string | null
  requiresActionUrl?: string | null
  providerCreatedAt?: Date | null
  rawReference?: Record<string, unknown>
}

export type ProviderRefundRequest = {
  localPaymentId: string
  providerPaymentId: string
  amountMinor: number
  currency: string
  idempotencyKey: string
  reason?: string | null
  metadata: Record<string, string>
}

/**
 * Immutable provider references used to read one refund without issuing a
 * second refund request or relying on a broad time-window search.
 */
export type ProviderRefundRetrieveRequest = {
  providerRefundId: string
  providerPaymentId: string
}

export type ProviderRefundResult = {
  provider: PaymentProviderName
  accountScopeId: string
  providerRefundId: string
  providerPaymentId: string
  status: ProviderRefundStatus
  amountMinor: number
  currency: string
  failureCode?: string | null
  failureMessage?: string | null
  providerCreatedAt?: Date | null
  rawReference?: Record<string, unknown>
}

export type ProviderCustomerRequest = {
  localClientId: string
  idempotencyKey: string
  email: string
  firstName?: string | null
  lastName?: string | null
  phone?: string | null
  metadata: Record<string, string>
}

export type ProviderCustomerResult = {
  providerCustomerId: string
  email?: string | null
}

export type ProviderPaymentMethod = {
  providerPaymentMethodId: string
  providerCustomerId: string
  type: string
  brand?: string | null
  last4?: string | null
  expiryMonth?: number | null
  expiryYear?: number | null
  reusable: boolean
  /** The provider permits the customer to actively choose this method later. */
  customerInitiatedReusable?: boolean
  status: "ACTIVE" | "INACTIVE" | "EXPIRED" | "REVOKED" | "DELETED"
}

export type ProviderPaymentMethodSetupRequest = {
  localClientId: string
  providerCustomerId: string
  customerName?: string
  customerEmail?: string
  currency: string
  usage: StoredCredentialUsage
  idempotencyKey: string
  returnUrl: string
  consentVersion: number
  consentTextHash: string
  metadata: Record<string, string>
}

export type ProviderPaymentMethodSetupResult = {
  providerSetupId: string
  status: ProviderPaymentStatus
  presentation: ProviderCheckoutPresentation
}

/**
 * Canonical provider read used before a setup can become stored-payment
 * authority. An adapter must only return a payment method when the provider
 * confirms that the exact setup succeeded for the exact customer.
 */
export type ProviderPaymentMethodSetupVerification = {
  providerSetupId: string
  status: ProviderPaymentStatus
  providerCustomerId: string | null
  /** Exact processor authority required for the later merchant-initiated charge. */
  providerMandateId: string | null
  usage: StoredCredentialUsage | null
  paymentMethod: ProviderPaymentMethod | null
  metadata: Record<string, string>
}

export type ProviderSubscriptionRequest = {
  localSubscriptionId: string
  providerCustomerId: string
  providerPaymentMethodId: string
  amountMinor: number
  currency: string
  interval: "DAY" | "WEEK" | "MONTH" | "YEAR"
  intervalCount: number
  idempotencyKey: string
  startsAt: Date
  description: string
  metadata: Record<string, string>
}

export type ProviderSubscriptionResult = {
  providerSubscriptionId: string
  status: ProviderSubscriptionStatus
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
  cancelAtPeriodEnd: boolean
}

export type ProviderWebhookEvent = {
  provider: PaymentProviderName
  accountScopeId: string
  providerEventId: string
  eventType: string
  providerCreatedAt: Date | null
  /**
   * Set to false when a validly signed event cannot itself prove that the
   * signing endpoint belongs to this configured merchant account. The event
   * may still be stored for audit, but it must not unlock webhook-dependent
   * route capabilities. Undefined means the adapter's normal verification
   * contract already binds the event to the account.
   */
  webhookAccountVerified?: boolean
  resourceType:
    | "PAYMENT"
    | "REFUND"
    | "SUBSCRIPTION"
    | "PAYMENT_METHOD"
    | "ACCOUNT"
    | "DISPUTE"
    | "PAYOUT"
    | "UNKNOWN"
  resourceId: string | null
  normalizedStatus: string | null
  payload: Record<string, unknown>
}

export type ProviderWebhookRequest = {
  rawBody: string
  headers: Readonly<Record<string, string | string[] | undefined>>
}

export type ProviderReconciliationWindow = {
  from: Date
  to: Date
  cursor?: string | null
  limit?: number
}

export type ProviderReconciliationPage = {
  payments: ProviderPaymentResult[]
  refunds: ProviderRefundResult[]
  nextCursor: string | null
}

export class PaymentProviderConfigurationError extends Error {
  readonly code = "PAYMENT_PROVIDER_CONFIGURATION_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "PaymentProviderConfigurationError"
  }
}

export class PaymentProviderCapabilityError extends Error {
  readonly code = "PAYMENT_PROVIDER_CAPABILITY_ERROR"

  constructor(
    readonly provider: PaymentProviderName,
    readonly capability: PaymentProviderCapability
  ) {
    super(`${provider} is not enabled for ${capability}`)
    this.name = "PaymentProviderCapabilityError"
  }
}

export function isPaymentProvider(value: unknown): value is PaymentProviderName {
  return typeof value === "string" && PAYMENT_PROVIDERS.includes(value as PaymentProviderName)
}

export function parsePaymentProvider(value: unknown): PaymentProviderName {
  const normalized = typeof value === "string" ? value.trim().toUpperCase() : ""
  if (!isPaymentProvider(normalized)) {
    throw new PaymentProviderConfigurationError(`Unsupported payment provider: ${String(value)}`)
  }
  return normalized
}

export function isSupportedPaymentProvider(
  value: unknown
): value is SupportedPaymentProviderName {
  return (
    typeof value === "string" &&
    SUPPORTED_PAYMENT_PROVIDERS.includes(
      value as SupportedPaymentProviderName
    )
  )
}

export function parseSupportedPaymentProvider(
  value: unknown
): SupportedPaymentProviderName {
  const provider = parsePaymentProvider(value)
  if (!isSupportedPaymentProvider(provider)) {
    throw new PaymentProviderConfigurationError(
      `${provider} is retained for historical records but is not available for new payment routes`
    )
  }
  return provider
}

export function normalizeProviderAccountScope(value: unknown): string {
  if (typeof value !== "string") {
    throw new PaymentProviderConfigurationError("Payment account scope must be a string")
  }
  const normalized = value.trim()
  if (!normalized || normalized.length > 200 || /\p{Cc}/u.test(normalized)) {
    throw new PaymentProviderConfigurationError("Payment account scope is invalid")
  }
  return normalized
}

export function assertMinorAmount(value: number, field = "amountMinor") {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PaymentProviderConfigurationError(`${field} must be a non-negative integer`)
  }
  return value
}

export function normalizePaymentCurrency(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z]{3}$/.test(value.trim())) {
    throw new PaymentProviderConfigurationError("Payment currency must be a three-letter code")
  }
  return value.trim().toLowerCase()
}

export function paymentProviderScopeKey(input: {
  provider: unknown
  accountScopeId: unknown
}) {
  return `${parsePaymentProvider(input.provider)}:${normalizeProviderAccountScope(input.accountScopeId)}`
}

function canonicalProviderSetupValue(value: unknown): string {
  if (value === null || value === undefined) return "null"
  if (Array.isArray(value)) {
    return `[${value.map(canonicalProviderSetupValue).join(",")}]`
  }
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalProviderSetupValue(entry)}`)
      .join(",")}}`
  }
  return JSON.stringify(value)
}

/** Reference safe for processors that echo a merchant reference but no metadata. */
export function fingerprintProviderSetupMetadata(
  metadata: Readonly<Record<string, string>>
) {
  // Web Crypto is not consistently available in all server test runners, so
  // this stable canonical value is hashed by adapters with Node crypto.
  return canonicalProviderSetupValue(metadata)
}

export function matchesProviderSetupFingerprint(provider: string, actual: string | undefined, expected: string) {
  if (actual === expected) return true
  // SumUp echoes its bounded checkout reference. Other processors must still
  // match the full fingerprint; never accept an arbitrary short prefix.
  return provider === "SUMUP" && /^setup_[a-f0-9]{64}$/.test(expected) &&
    [48, 64].some((length) => actual === expected.slice(0, length))
}
