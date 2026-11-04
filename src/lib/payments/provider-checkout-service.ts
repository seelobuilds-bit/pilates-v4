import type {
  PaymentCollectionMethod,
  PaymentOperationStatus,
  PaymentOperationType,
  PaymentOrigin,
  Prisma,
} from "@prisma/client"
import {
  assertHostedCheckoutUrl,
  CHECKOUT_PURPOSES,
  createCheckoutAccessToken,
  createCheckoutEnvelope,
  parseProviderCheckoutRequestMetadata,
  type CheckoutEnvelope,
  type CheckoutPresentation,
  type CheckoutPurpose,
  type CheckoutStatus,
} from "./checkout-contract"
import type {
  ProviderPaymentReplayLookupInput,
  ProviderPaymentReservationData,
  ReservedProviderPayment,
} from "./payment-operation-service"
import type { ResolvedPaymentRoute } from "./payment-routing"
import type { ResolvedProviderExecution } from "./provider-execution-resolver"
import type { JsonValue } from "./payment-operations"
import {
  assertMinorAmount,
  normalizePaymentCurrency,
  type PaymentProviderEnvironment,
  type PaymentProviderName,
  type ProviderCheckoutSession,
  type ProviderCheckoutPresentation,
  type ProviderPaymentRequest,
  type ProviderPaymentResult,
  type StoredCredentialUsage,
} from "./provider-types"
import {
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
  providerOperationNeedsDurableTerminalSettlement,
  providerSettlementRetryAt,
} from "./provider-settlement-retry"
import { providerPaymentResultMatchesExactReference } from "./provider-payment-reference"
import { sumupWalletHandoffUrl } from "./sumup-payment-host"
import { isDefinitiveProviderPaymentFailure } from "./provider-errors"

export type ProviderCheckoutStoredState = Readonly<{
  operationId: string
  operationType: PaymentOperationType
  paymentId: string
  studioId: string
  locationId: string | null
  credentialVersionId: string | null
  amountMinor: number
  currency: string
  status: PaymentOperationStatus
  provider: PaymentProviderName
  providerAccountId: string
  accountScopeId: string
  providerCustomerId: string | null
  providerResourceId: string | null
  providerSessionId: string | null
  providerTransactionId: string | null
  requestMetadata: unknown
  responseMetadata: unknown
}>

export type ProviderCheckoutStartInput = Readonly<{
  studioId: string
  clientId: string
  initiatedByUserId?: string | null
  locationId: string | null
  amountMinor: number
  currency: string
  description: string
  purpose: CheckoutPurpose
  origin: PaymentOrigin
  collectionMethod: PaymentCollectionMethod
  operationType?: PaymentOperationType
  operationKey: string
  metadata: Readonly<Record<string, string>>
  requestFingerprintPayload: JsonValue
  clientReturnUrl: string
  clientCancelUrl?: string | null
  environment: PaymentProviderEnvironment
  savePaymentMethod?: boolean
  savePaymentMethodFor?: "CUSTOMER" | "MERCHANT"
  storedCredentialUsage?: StoredCredentialUsage
  expectedProviderAccountId?: string
  providerCustomerId?: string
  paymentData?: ProviderPaymentReservationData
  localMetadata?: Prisma.InputJsonValue
  presentationPreference?: "HOSTED_REDIRECT" | "EMBEDDED_WEB" | "NATIVE_SDK"
  merchantDisplayName?: string
  nativeReturnUrl?: string
  customerSavedPaymentMethods?: ReadonlyArray<{
    id: string
    type: string
    brand: string | null
    last4: string | null
    expiryMonth: number | null
    expiryYear: number | null
    isDefault: boolean
  }>
}>

export type ProviderCheckoutDependencies = Readonly<{
  findReplay(
    input: ProviderPaymentReplayLookupInput
  ): Promise<ReservedProviderPayment | null>
  resolveRoute(input: {
    studioId: string
    locationId: string | null
    currency: string
    purpose: "ON_SESSION"
    environment: PaymentProviderEnvironment
  }): Promise<ResolvedPaymentRoute>
  resolveExecution(input: {
    providerAccountId: string
    credentialVersionId?: string | null
    expectedStudioId: string
    locationId: string | null
    purpose: "NEW_PAYMENT" | "PINNED_OPERATION"
    requiredCapability: "HOSTED_CHECKOUT" | "EMBEDDED_CHECKOUT" | "PAYMENTS"
  }): Promise<ResolvedProviderExecution>
  reserve(input: {
    studioId: string
    clientId: string
    initiatedByUserId?: string | null
    amountMinor: number
    currency: string
    description: string
    origin: PaymentOrigin
    collectionMethod: PaymentCollectionMethod
    route: ResolvedPaymentRoute
    credentialVersionId: string
    operationType: PaymentOperationType
    operationKey: string
    request: JsonValue
    requestMetadata: Prisma.InputJsonValue
    paymentData?: ProviderCheckoutStartInput["paymentData"]
    allowPinnedAccountReplay?: boolean
  }): Promise<ReservedProviderPayment>
  claim(input: { operationId: string; workerId: string }): Promise<unknown | null>
  claimCustomerAction(input: {
    operationId: string
    workerId: string
  }): Promise<unknown | null>
  record(input: {
    operationId: string
    status: PaymentOperationStatus
    providerResourceId?: string | null
    providerSessionId?: string | null
    providerTransactionId?: string | null
    providerChargeId?: string | null
    errorCode?: string | null
    errorMessage?: string | null
    responseMetadata?: Prisma.InputJsonValue
    nextRetryAt?: Date | null
  }): Promise<unknown>
  load(operationId: string): Promise<ProviderCheckoutStoredState | null>
  settleTerminal(operation: {
    id: string
    type: string
    status: string
    requestMetadata: unknown
  }): Promise<unknown>
  resolveCustomerInitiatedPaymentMethod?(input: {
    paymentId: string
    providerAccountId: string
    studioId: string
    locationId: string | null
    localPaymentMethodId: string
  }): Promise<{
    providerCustomerId: string
    providerPaymentMethodId: string
  }>
  checkoutBaseUrl: string
  checkoutAccessSecret: string
  allowedHostedOrigins(
    provider: PaymentProviderName,
    environment: PaymentProviderEnvironment
  ): readonly string[]
  now?(): Date
}>

export class ProviderCheckoutError extends Error {
  constructor(
    readonly code:
      | "CHECKOUT_BUSY"
      | "CHECKOUT_CONFIGURATION_ERROR"
      | "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN"
      | "CHECKOUT_PAYMENT_DECLINED"
      | "CHECKOUT_STATE_INVALID"
      | "CHECKOUT_SETTLEMENT_RETRY_REQUIRED",
    message: string
  ) {
    super(message)
    this.name = "ProviderCheckoutError"
  }
}

function requireHttpsUrl(value: string, label: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new ProviderCheckoutError("CHECKOUT_CONFIGURATION_ERROR", `${label} is invalid`)
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ProviderCheckoutError(
      "CHECKOUT_CONFIGURATION_ERROR",
      `${label} must be a secure URL`
    )
  }
  return url
}

function requireNativeReturnUrl(value: string | undefined) {
  const normalized = String(value || "").trim()
  if (!/^[a-z][a-z0-9+.-]*:\/\/stripe-redirect$/i.test(normalized)) {
    throw new ProviderCheckoutError(
      "CHECKOUT_CONFIGURATION_ERROR",
      "Native checkout return URL is invalid"
    )
  }
  return normalized
}

function checkoutStatus(status: PaymentOperationStatus): CheckoutStatus {
  switch (status) {
    case "SUCCEEDED":
      return "SUCCEEDED"
    case "TERMINAL_FAILED":
      return "FAILED"
    case "CANCELED":
      return "CANCELED"
    case "OUTCOME_UNKNOWN":
      return "MANUAL_REVIEW"
    case "REQUIRES_ACTION":
      return "REQUIRES_ACTION"
    case "RESERVED":
    case "IN_PROGRESS":
    case "RETRYABLE_FAILED":
      return "PROCESSING"
  }
}

function operationStatus(session: ProviderCheckoutSession): PaymentOperationStatus {
  if (session.status === "SUCCEEDED") return "SUCCEEDED"
  if (session.status === "FAILED") return "TERMINAL_FAILED"
  if (session.status === "CANCELED") return "CANCELED"
  // A newly-created hosted session always needs the customer to visit it,
  // even if the provider describes its underlying payment as processing.
  return "REQUIRES_ACTION"
}

function paymentResultOperationStatus(
  result: ProviderPaymentResult
): PaymentOperationStatus {
  if (result.status === "SUCCEEDED") return "SUCCEEDED"
  if (result.status === "FAILED") return "TERMINAL_FAILED"
  if (result.status === "CANCELED") return "CANCELED"
  if (result.status === "REQUIRES_ACTION") return "REQUIRES_ACTION"
  return "IN_PROGRESS"
}

function embeddedResultMatchesCheckout(input: {
  state: ProviderCheckoutStoredState
  result: ProviderPaymentResult
  request: ProviderPaymentRequest
}) {
  const { state, result, request } = input
  const identityMatches =
    state.provider === result.provider &&
    state.accountScopeId === result.accountScopeId &&
    state.amountMinor === result.amountMinor &&
    normalizePaymentCurrency(state.currency) ===
      normalizePaymentCurrency(result.currency)
  if (!identityMatches) return false
  if (
    state.provider === "MOLLIE" &&
    state.providerResourceId === `mollie-pending:${state.paymentId}`
  ) {
    return (
      request.localPaymentId === state.paymentId &&
      result.rawReference?.localPaymentId === state.paymentId
    )
  }
  return providerPaymentResultMatchesExactReference(
    state.providerResourceId || state.providerTransactionId,
    result
  )
}

function canAttemptHostedCheckoutWrite(status: PaymentOperationStatus) {
  return status === "RESERVED" || status === "RETRYABLE_FAILED"
}

function customerSavedPaymentMethodSummaries(
  value: ProviderCheckoutStartInput["customerSavedPaymentMethods"]
) {
  if (!value?.length) return []
  if (value.length > 10) {
    throw new ProviderCheckoutError(
      "CHECKOUT_CONFIGURATION_ERROR",
      "Too many saved payment methods were attached to checkout"
    )
  }
  return value.map((method) => {
    if (
      !method.id ||
      method.id.length > 200 ||
      /[\r\n\0]/.test(method.id) ||
      !method.type ||
      method.type.length > 50 ||
      (method.last4 !== null && !/^\d{4}$/.test(method.last4)) ||
      (method.brand !== null && method.brand.length > 50) ||
      (method.expiryMonth !== null &&
        (!Number.isInteger(method.expiryMonth) || method.expiryMonth < 1 || method.expiryMonth > 12)) ||
      (method.expiryYear !== null &&
        (!Number.isInteger(method.expiryYear) || method.expiryYear < 2000 || method.expiryYear > 9999))
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_CONFIGURATION_ERROR",
        "A saved payment method summary is invalid"
      )
    }
    return Object.freeze({ ...method })
  })
}

type StoredCheckoutMetadata = {
  version: 2
  provider: PaymentProviderName
  purpose: CheckoutPurpose
  presentation: CheckoutPresentation
  embeddedRequest: ProviderPaymentRequest | null
  customerSavedPaymentMethods?: ProviderCheckoutStartInput["customerSavedPaymentMethods"]
  customerInitiatedSavedPaymentMethodId?: string
}

function parseStoredCheckoutMetadata(value: unknown): StoredCheckoutMetadata | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  // Keep old hosted checkouts resumable while the new presentation contract
  // rolls out across Preview deployments.
  if (
    record.version === 1 &&
    typeof record.provider === "string" &&
    typeof record.purpose === "string" &&
    CHECKOUT_PURPOSES.includes(record.purpose as CheckoutPurpose) &&
    typeof record.hostedUrl === "string" &&
    (record.expiresAt === null || typeof record.expiresAt === "string")
  ) {
    requireHttpsUrl(record.hostedUrl, "Stored hosted checkout URL")
    return {
      version: 2,
      provider: record.provider as PaymentProviderName,
      purpose: record.purpose as CheckoutPurpose,
      presentation: {
        kind: "HOSTED_REDIRECT",
        url: record.hostedUrl,
        expiresAt: record.expiresAt as string | null,
      },
      embeddedRequest: null,
      customerSavedPaymentMethods: [],
    }
  }
  if (
    record.version !== 2 ||
    typeof record.provider !== "string" ||
    typeof record.purpose !== "string" ||
    !CHECKOUT_PURPOSES.includes(record.purpose as CheckoutPurpose) ||
    !record.presentation ||
    typeof record.presentation !== "object" ||
    Array.isArray(record.presentation)
  ) {
    return null
  }
  const presentation = record.presentation as Record<string, unknown>
  if (presentation.kind === "HOSTED_REDIRECT") {
    if (
      typeof presentation.url !== "string" ||
      (presentation.expiresAt !== null && typeof presentation.expiresAt !== "string")
    ) return null
    requireHttpsUrl(presentation.url, "Stored hosted checkout URL")
  } else if (presentation.kind === "EMBEDDED_WEB") {
    if (
      !["STRIPE", "SUMUP", "SQUARE", "REVOLUT", "MOLLIE", "PAYPAL"].includes(String(presentation.sdk)) ||
      typeof presentation.clientSecret !== "string" ||
      !presentation.clientSecret ||
      presentation.clientSecret.length > 16_384 ||
      typeof presentation.publicKey !== "string" ||
      presentation.publicKey.length > 4096 ||
      typeof presentation.sessionId !== "string" ||
      !presentation.sessionId ||
      presentation.sessionId.length > 4096 ||
      (presentation.fallback !== null &&
        (typeof presentation.fallback !== "object" ||
          Array.isArray(presentation.fallback)))
    ) return null
    const fallback = presentation.fallback as Record<string, unknown> | null
    if (fallback) {
      if (
        fallback.kind !== "HOSTED_REDIRECT" ||
        typeof fallback.url !== "string" ||
        (fallback.expiresAt !== null && typeof fallback.expiresAt !== "string")
      ) return null
      requireHttpsUrl(fallback.url, "Stored hosted fallback URL")
    }
  } else if (presentation.kind === "NATIVE_STRIPE") {
    if (
      typeof presentation.clientSecret !== "string" ||
      !presentation.clientSecret ||
      presentation.clientSecret.length > 16_384 ||
      (presentation.customerId !== null &&
        typeof presentation.customerId !== "string") ||
      (presentation.ephemeralKeySecret !== null &&
        typeof presentation.ephemeralKeySecret !== "string") ||
      (presentation.customerSessionClientSecret !== undefined &&
        presentation.customerSessionClientSecret !== null &&
        typeof presentation.customerSessionClientSecret !== "string") ||
      typeof presentation.publishableKey !== "string" ||
      !presentation.publishableKey ||
      presentation.publishableKey.length > 4096 ||
      typeof presentation.merchantDisplayName !== "string" ||
      !presentation.merchantDisplayName ||
      typeof presentation.returnUrl !== "string" ||
      !/^[a-z][a-z0-9+.-]*:\/\/stripe-redirect$/i.test(presentation.returnUrl) ||
      presentation.fallback !== null
    ) return null
  } else {
    return null
  }
  if (
    record.customerSavedPaymentMethods !== undefined &&
    !Array.isArray(record.customerSavedPaymentMethods)
  ) {
    return null
  }
  if (
    record.customerInitiatedSavedPaymentMethodId !== undefined &&
    (typeof record.customerInitiatedSavedPaymentMethodId !== "string" ||
      !record.customerInitiatedSavedPaymentMethodId ||
      record.customerInitiatedSavedPaymentMethodId.length > 200 ||
      /[\r\n\0]/.test(record.customerInitiatedSavedPaymentMethodId))
  ) {
    return null
  }
  let savedPaymentMethods: ReturnType<
    typeof customerSavedPaymentMethodSummaries
  >
  try {
    savedPaymentMethods = customerSavedPaymentMethodSummaries(
      record.customerSavedPaymentMethods as ProviderCheckoutStartInput["customerSavedPaymentMethods"]
    )
  } catch {
    return null
  }
  return {
    ...(record as unknown as StoredCheckoutMetadata),
    customerSavedPaymentMethods: savedPaymentMethods,
  }
}

function publicCheckoutPresentation(input: {
  provider: PaymentProviderName
  presentation: ProviderCheckoutPresentation
  expiresAt: Date | null
  environment: PaymentProviderEnvironment
  allowedHostedOrigins(
    provider: PaymentProviderName,
    environment: PaymentProviderEnvironment
  ): readonly string[]
  providerCustomerId: string | null
  merchantDisplayName: string
  nativeReturnUrl: string | null
}): CheckoutPresentation {
  const allowedOrigins = input.allowedHostedOrigins(
    input.provider,
    input.environment
  )
  if (input.presentation.kind === "HOSTED_REDIRECT") {
    return {
      kind: "HOSTED_REDIRECT",
      url: assertHostedCheckoutUrl({
        provider: input.provider,
        url: input.presentation.url,
        allowedOrigins,
      }),
      expiresAt: input.expiresAt?.toISOString() || null,
    }
  }
  if (input.presentation.kind === "NATIVE_SDK") {
    if (
      input.provider !== "STRIPE" ||
      input.presentation.sdk !== "STRIPE" ||
      !input.presentation.clientSecret ||
      input.presentation.clientSecret.length > 16_384 ||
      !input.presentation.publicKey ||
      input.presentation.publicKey.length > 4096 ||
      !input.nativeReturnUrl
    ) {
      throw new Error("The provider returned an invalid native checkout")
    }
    const customerSessionClientSecret =
      typeof input.presentation.providerConfig?.customerSessionClientSecret ===
      "string"
        ? input.presentation.providerConfig.customerSessionClientSecret
        : null
    return {
      kind: "NATIVE_STRIPE",
      intent: "PAYMENT",
      clientSecret: input.presentation.clientSecret,
      customerId: input.providerCustomerId,
      ephemeralKeySecret: null,
      customerSessionClientSecret,
      publishableKey: input.presentation.publicKey,
      stripeAccountId: null,
      merchantDisplayName: input.merchantDisplayName,
      returnUrl: input.nativeReturnUrl,
      fallback: null,
    }
  }
  if (input.presentation.kind !== "EMBEDDED_WEB") {
    throw new Error("The provider did not return a supported checkout")
  }
  if (
    input.presentation.sdk !== input.provider ||
    !input.presentation.clientSecret ||
    input.presentation.clientSecret.length > 16_384 ||
    input.presentation.publicKey.length > 4096 ||
    !input.presentation.sessionId ||
    input.presentation.sessionId.length > 4096
  ) {
    throw new Error("The provider returned an invalid embedded checkout")
  }
  const fallback = input.presentation.fallbackUrl
    ? {
        kind: "HOSTED_REDIRECT" as const,
        url: assertHostedCheckoutUrl({
          provider: input.provider,
          url: input.presentation.fallbackUrl,
          allowedOrigins,
        }),
        expiresAt: input.expiresAt?.toISOString() || null,
      }
    : null
  return {
    kind: "EMBEDDED_WEB",
    sdk: input.presentation.sdk,
    clientSecret: input.presentation.clientSecret,
    publicKey: input.presentation.publicKey,
    sessionId: input.presentation.sessionId,
    ...(input.presentation.providerConfig
      ? { providerConfig: input.presentation.providerConfig }
      : {}),
    fallback,
  }
}

function verifiedEmbeddedRequest(
  value: ProviderPaymentRequest | null,
  state: ProviderCheckoutStoredState
) {
  if (
    !value ||
    value.localPaymentId !== state.paymentId ||
    value.amountMinor !== state.amountMinor ||
    normalizePaymentCurrency(value.currency) !==
      normalizePaymentCurrency(state.currency) ||
    !value.idempotencyKey ||
    value.idempotencyKey.length > 4096 ||
    !value.description ||
    value.description.length > 4096 ||
    value.presentationPreference !== "EMBEDDED_WEB" ||
    !value.returnUrl ||
    !value.metadata ||
    typeof value.metadata !== "object"
  ) {
    throw new ProviderCheckoutError(
      "CHECKOUT_STATE_INVALID",
      "The embedded checkout request is unavailable"
    )
  }
  requireHttpsUrl(value.returnUrl, "Embedded checkout return URL")
  if (value.cancelUrl) {
    requireHttpsUrl(value.cancelUrl, "Embedded checkout cancel URL")
  }
  return value
}

function accessUrls(input: {
  operationId: string
  purpose: CheckoutPurpose
  baseUrl: string
  secret: string
  now: Date
}) {
  const base = requireHttpsUrl(input.baseUrl, "Checkout base URL")
  const expiresAt = new Date(input.now.getTime() + 60 * 60 * 1000)
  const token = (action: "PRESENT" | "STATUS" | "COMPLETE" | "ABANDON") =>
    createCheckoutAccessToken({
      checkoutId: input.operationId,
      purpose: input.purpose,
      action,
      expiresAt,
      secret: input.secret,
      now: input.now,
    })
  const presentUrl = new URL(
    `/payments/checkouts/${encodeURIComponent(input.operationId)}`,
    base
  )
  presentUrl.searchParams.set("token", token("PRESENT"))
  const statusUrl = new URL(
    `/api/payments/checkouts/${encodeURIComponent(input.operationId)}/status`,
    base
  )
  statusUrl.searchParams.set("token", token("STATUS"))
  const completeUrl = new URL(
    `/api/payments/checkouts/${encodeURIComponent(input.operationId)}/complete`,
    base
  )
  completeUrl.searchParams.set("token", token("COMPLETE"))
  const abandonUrl = new URL(
    `/api/payments/checkouts/${encodeURIComponent(input.operationId)}/abandon`,
    base
  )
  abandonUrl.searchParams.set("token", token("ABANDON"))
  return {
    presentUrl: presentUrl.toString(),
    statusUrl: statusUrl.toString(),
    completeUrl: completeUrl.toString(),
    abandonUrl: abandonUrl.toString(),
  }
}

function envelope(input: {
  operationId: string
  provider: PaymentProviderName
  purpose: CheckoutPurpose
  status: PaymentOperationStatus
  amountMinor: number
  currency: string
  urls: ReturnType<typeof accessUrls>
  cancelUrl: string | null
    stored?: StoredCheckoutMetadata | null
}): CheckoutEnvelope {
  const status = checkoutStatus(input.status)
  const presentation =
    status === "REQUIRES_ACTION" &&
    input.stored?.provider === input.provider &&
    input.stored.purpose === input.purpose
      ? input.stored.presentation
      : null
  if (status === "REQUIRES_ACTION" && !presentation) {
    throw new ProviderCheckoutError(
      "CHECKOUT_STATE_INVALID",
      "The secure checkout presentation is unavailable"
    )
  }
  // SumUp only (and only when SUMUP_PAYMENT_HOST is set): where its Apple Pay
  // step can run. Every other processor's envelope is unchanged.
  const walletHandoffUrl =
    status === "REQUIRES_ACTION" && presentation?.kind === "EMBEDDED_WEB"
      ? sumupWalletHandoffUrl({
          provider: input.provider,
          presentUrl: input.urls.presentUrl,
        })
      : null
  return createCheckoutEnvelope({
    version: 1,
    checkoutId: input.operationId,
    provider: input.provider,
    purpose: input.purpose,
    status,
    amount: { minor: input.amountMinor, currency: input.currency },
    presentation,
    presentUrl: input.urls.presentUrl,
    ...(walletHandoffUrl ? { walletHandoffUrl } : {}),
    statusUrl: input.urls.statusUrl,
    completeUrl: input.urls.completeUrl,
    abandonUrl: input.urls.abandonUrl,
    cancelUrl: input.cancelUrl,
    ...(input.stored?.customerSavedPaymentMethods?.length
      ? { savedPaymentMethods: input.stored.customerSavedPaymentMethods }
      : {}),
  })
}

export { parseProviderCheckoutRequestMetadata } from "./checkout-contract"

export function createProviderCheckoutEnvelopeFromState(input: {
  state: ProviderCheckoutStoredState
  purpose: CheckoutPurpose
  checkoutBaseUrl: string
  checkoutAccessSecret: string
  cancelUrl?: string | null
  now?: Date
}) {
  const urls = accessUrls({
    operationId: input.state.operationId,
    purpose: input.purpose,
    baseUrl: input.checkoutBaseUrl,
    secret: input.checkoutAccessSecret,
    now: input.now || new Date(),
  })
  return envelope({
    operationId: input.state.operationId,
    provider: input.state.provider,
    purpose: input.purpose,
    status: input.state.status,
    amountMinor: input.state.amountMinor,
    currency: input.state.currency,
    urls,
    cancelUrl: input.cancelUrl || null,
    stored: parseStoredCheckoutMetadata(input.state.responseMetadata),
  })
}

export class ProviderCheckoutService {
  constructor(private readonly dependencies: ProviderCheckoutDependencies) {}

  private async settleTerminalState(state: ProviderCheckoutStoredState) {
    if (
      state.status !== "SUCCEEDED" &&
      state.status !== "TERMINAL_FAILED" &&
      state.status !== "CANCELED"
    ) {
      return state
    }
    try {
      await this.dependencies.settleTerminal({
        id: state.operationId,
        type: state.operationType,
        status: state.status,
        requestMetadata: state.requestMetadata,
      })
    } catch {
      throw new ProviderCheckoutError(
        "CHECKOUT_SETTLEMENT_RETRY_REQUIRED",
        "The payment outcome is confirmed, but its local entitlement or order still needs a safe retry. Do not pay again."
      )
    }
    const settled = await this.dependencies.load(state.operationId)
    if (!settled) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The settled checkout state is unavailable"
      )
    }
    return settled
  }

  private async loadReplayState(input: {
    reserved: ReservedProviderPayment
    studioId: string
    locationId: string | null
    amountMinor: number
    currency: string
    purpose: CheckoutPurpose
  }) {
    const state = await this.dependencies.load(input.reserved.operation.id)
    const requestMetadata = state
      ? parseProviderCheckoutRequestMetadata(state.requestMetadata)
      : null
    if (
      !state ||
      state.operationId !== input.reserved.operation.id ||
      state.paymentId !== input.reserved.payment.id ||
      state.studioId !== input.studioId ||
      state.locationId !== input.locationId ||
      state.providerAccountId !== input.reserved.payment.providerAccountId ||
      state.credentialVersionId !==
        input.reserved.operation.credentialVersionId ||
      state.amountMinor !== input.amountMinor ||
      normalizePaymentCurrency(state.currency) !== input.currency ||
      !requestMetadata ||
      requestMetadata.purpose !== input.purpose
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The reserved checkout state is unavailable"
      )
    }
    return state
  }

  private checkoutFromState(input: {
    state: ProviderCheckoutStoredState
    purpose: CheckoutPurpose
    cancelUrl: string | null
    urls: ReturnType<typeof accessUrls>
  }) {
    return envelope({
      operationId: input.state.operationId,
      provider: input.state.provider,
      purpose: input.purpose,
      status: input.state.status,
      amountMinor: input.state.amountMinor,
      currency: input.state.currency,
      urls: input.urls,
      cancelUrl: input.cancelUrl,
      stored: parseStoredCheckoutMetadata(input.state.responseMetadata),
    })
  }

  private assertSavedMethodCheckoutReady(input: {
    execution: ResolvedProviderExecution
    savePaymentMethod: boolean
    savePaymentMethodFor?: "CUSTOMER" | "MERCHANT"
    providerCustomerId: string | null
    storedCredentialUsage?: StoredCredentialUsage
    presentationPreference: "HOSTED_REDIRECT" | "EMBEDDED_WEB" | "NATIVE_SDK"
  }) {
    if (!input.savePaymentMethod) return
    const saveFor = input.savePaymentMethodFor || "MERCHANT"
    if (saveFor === "CUSTOMER") {
      const required = ["EMBEDDED_CHECKOUT", "CUSTOMERS", "SAVED_PAYMENT_METHODS"] as const
      if (
        input.presentationPreference === "HOSTED_REDIRECT" ||
        !input.providerCustomerId?.trim() ||
        input.storedCredentialUsage !== undefined ||
        input.execution.adapter.embeddedCheckoutCanSaveCustomerPaymentMethod !== true ||
        (!input.execution.adapter.completeCustomerInitiatedSavedPayment &&
          input.execution.adapter.embeddedCheckoutManagesCustomerSavedPaymentMethods !== true) ||
        !input.execution.adapter.listPaymentMethods ||
        required.some(
          (capability) => !input.execution.adapter.capabilities.has(capability)
        )
      ) {
        throw new ProviderCheckoutError(
          "CHECKOUT_CONFIGURATION_ERROR",
          "This checkout cannot safely save a method for customer-confirmed purchases"
        )
      }
      return
    }
    const presentationCapability = input.presentationPreference !== "HOSTED_REDIRECT"
      ? "EMBEDDED_CHECKOUT"
      : "HOSTED_CHECKOUT"
    const canSave = input.presentationPreference !== "HOSTED_REDIRECT"
      ? input.execution.adapter.embeddedCheckoutCanSavePaymentMethod === true
      : input.execution.adapter.hostedCheckoutCanSavePaymentMethod === true
    const required = [
      presentationCapability,
      "CUSTOMERS",
      "SAVED_PAYMENT_METHODS",
      "OFF_SESSION_PAYMENTS",
    ] as const
    if (
      !input.providerCustomerId?.trim() ||
      input.storedCredentialUsage !== "RECURRING" ||
      !canSave ||
      required.some(
        (capability) => !input.execution.adapter.capabilities.has(capability)
      )
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_CONFIGURATION_ERROR",
        "This checkout cannot safely establish recurring payment authority"
      )
    }
  }

  async start(input: ProviderCheckoutStartInput) {
    const amountMinor = assertMinorAmount(input.amountMinor)
    if (amountMinor <= 0) {
      throw new ProviderCheckoutError(
        "CHECKOUT_CONFIGURATION_ERROR",
        "Checkout amount must be positive"
      )
    }
    const currency = normalizePaymentCurrency(input.currency)
    const presentationPreference =
      input.presentationPreference || "HOSTED_REDIRECT"
    const clientReturnUrl = requireHttpsUrl(input.clientReturnUrl, "Client return URL")
    const clientCancelUrl = input.clientCancelUrl
      ? requireHttpsUrl(input.clientCancelUrl, "Client cancel URL").toString()
      : null
    const operationType = input.operationType || "CREATE_PAYMENT"
    const requestMetadata: Prisma.InputJsonValue = {
      version: 1,
      purpose: input.purpose,
      clientReturnUrl: clientReturnUrl.toString(),
      clientCancelUrl,
      locationId: input.locationId,
      context: input.localMetadata,
    }
    const replayLookup: ProviderPaymentReplayLookupInput = {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      amountMinor,
      currency,
      description: input.description,
      origin: input.origin,
      collectionMethod: input.collectionMethod,
      operationType,
      operationKey: input.operationKey,
      request: input.requestFingerprintPayload,
      paymentData: input.paymentData,
    }

    // A stable attempt is authoritative before route resolution. This lets an
    // app restart replay account A after the studio has moved new sales to B.
    let reserved = await this.dependencies.findReplay(replayLookup)
    let replayState: ProviderCheckoutStoredState | null = null
    let execution: ResolvedProviderExecution | null = null
    if (reserved) {
      replayState = await this.loadReplayState({
        reserved,
        studioId: input.studioId,
        locationId: input.locationId,
        amountMinor,
        currency,
        purpose: input.purpose,
      })
    } else {
      const route = await this.dependencies.resolveRoute({
        studioId: input.studioId,
        locationId: input.locationId,
        currency,
        purpose: "ON_SESSION",
        environment: input.environment,
      })
      if (
        input.expectedProviderAccountId &&
        route.providerAccountId !== input.expectedProviderAccountId
      ) {
        throw new ProviderCheckoutError(
          "CHECKOUT_CONFIGURATION_ERROR",
          "The payment route changed after the recurring customer was prepared"
        )
      }
      execution = await this.dependencies.resolveExecution({
        providerAccountId: route.providerAccountId,
        expectedStudioId: input.studioId,
        locationId: input.locationId,
        purpose: "NEW_PAYMENT",
        requiredCapability:
          presentationPreference !== "HOSTED_REDIRECT"
            ? "EMBEDDED_CHECKOUT"
            : "HOSTED_CHECKOUT",
      })
      this.assertSavedMethodCheckoutReady({
        execution,
        savePaymentMethod: Boolean(input.savePaymentMethod),
        savePaymentMethodFor: input.savePaymentMethodFor,
        providerCustomerId: input.providerCustomerId || null,
        storedCredentialUsage: input.storedCredentialUsage,
        presentationPreference,
      })
      reserved = await this.dependencies.reserve({
        ...replayLookup,
        initiatedByUserId: input.initiatedByUserId,
        route,
        credentialVersionId: execution.credentialVersionId,
        requestMetadata,
        // If another server reserved the stable key on A between lookup and
        // insert, converge on A instead of creating a second payment on B.
        allowPinnedAccountReplay: true,
      })
      if (reserved.replay) {
        replayState = await this.loadReplayState({
          reserved,
          studioId: input.studioId,
          locationId: input.locationId,
          amountMinor,
          currency,
          purpose: input.purpose,
        })
      }
    }

    const now = this.dependencies.now?.() || new Date()
    const urls = accessUrls({
      operationId: reserved.operation.id,
      purpose: input.purpose,
      baseUrl: this.dependencies.checkoutBaseUrl,
      secret: this.dependencies.checkoutAccessSecret,
      now,
    })
    if (replayState && !canAttemptHostedCheckoutWrite(replayState.status)) {
      replayState = await this.settleTerminalState(replayState)
      return {
        paymentId: reserved.payment.id,
        checkout: this.checkoutFromState({
          state: replayState,
          purpose: input.purpose,
          cancelUrl: clientCancelUrl,
          urls,
        }),
      }
    }

    if (replayState) {
      execution = await this.dependencies.resolveExecution({
        providerAccountId: replayState.providerAccountId,
        credentialVersionId: replayState.credentialVersionId,
        expectedStudioId: replayState.studioId,
        locationId: replayState.locationId,
        purpose: "PINNED_OPERATION",
        requiredCapability:
          presentationPreference !== "HOSTED_REDIRECT"
            ? "EMBEDDED_CHECKOUT"
            : "HOSTED_CHECKOUT",
      })
      if (execution.context.account.provider !== replayState.provider) {
        throw new ProviderCheckoutError(
          "CHECKOUT_STATE_INVALID",
          "The pinned checkout provider no longer matches"
        )
      }
      this.assertSavedMethodCheckoutReady({
        execution,
        savePaymentMethod: Boolean(input.savePaymentMethod),
        savePaymentMethodFor: input.savePaymentMethodFor,
        providerCustomerId: replayState.providerCustomerId,
        storedCredentialUsage: input.storedCredentialUsage,
        presentationPreference,
      })
    }
    if (!execution) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The checkout provider execution is unavailable"
      )
    }

    const checkoutAmountMinor = replayState?.amountMinor ?? amountMinor
    const checkoutCurrency = replayState
      ? normalizePaymentCurrency(replayState.currency)
      : currency
    const providerCustomerId = replayState
      ? replayState.providerCustomerId
      : input.providerCustomerId || null

    const claim = await this.dependencies.claim({
      operationId: reserved.operation.id,
      workerId: `checkout:${reserved.operation.id}`,
    })
    if (!claim) {
      const state = await this.loadReplayState({
        reserved,
        studioId: input.studioId,
        locationId: input.locationId,
        amountMinor,
        currency,
        purpose: input.purpose,
      })
      return {
        paymentId: reserved.payment.id,
        checkout: this.checkoutFromState({
          state,
          purpose: input.purpose,
          cancelUrl: clientCancelUrl,
          urls,
        }),
      }
    }

    const providerRequest: ProviderPaymentRequest = {
      localPaymentId: reserved.payment.id,
      amountMinor: checkoutAmountMinor,
      currency: checkoutCurrency,
      idempotencyKey:
        reserved.operation.idempotencyKey || reserved.operation.operationKey,
      description: input.description,
      customerId: providerCustomerId,
      storedCredentialUsage: input.storedCredentialUsage || null,
      savePaymentMethod: Boolean(input.savePaymentMethod),
      savePaymentMethodFor: input.savePaymentMethodFor || null,
      captureMode: "AUTOMATIC",
      presentationPreference,
      returnUrl: urls.completeUrl,
      cancelUrl: clientCancelUrl || clientReturnUrl.toString(),
      metadata: {
        ...input.metadata,
        paymentId: reserved.payment.id,
        studioId: input.studioId,
        clientId: input.clientId,
        checkoutOperationId: reserved.operation.id,
      },
    }
    let session: ProviderCheckoutSession
    let presentation: CheckoutPresentation
    try {
      if (!execution.adapter.createCheckoutSession) {
        throw new Error("Provider checkout is unavailable")
      }
      session = await execution.adapter.createCheckoutSession(
        execution.context,
        providerRequest
      )
      if (
        (presentationPreference === "HOSTED_REDIRECT" &&
          session.presentation.kind !== "HOSTED_REDIRECT") ||
        (presentationPreference === "EMBEDDED_WEB" &&
          session.presentation.kind !== "EMBEDDED_WEB") ||
        (presentationPreference === "NATIVE_SDK" &&
          session.presentation.kind !== "NATIVE_SDK")
      ) {
        throw new Error("Provider returned a different checkout presentation")
      }
      presentation = publicCheckoutPresentation({
        provider: execution.context.account.provider,
        presentation: session.presentation,
        expiresAt: session.expiresAt,
        environment: input.environment,
        allowedHostedOrigins: this.dependencies.allowedHostedOrigins,
        providerCustomerId,
        merchantDisplayName: input.merchantDisplayName || "CURRENT",
        nativeReturnUrl:
          presentationPreference === "NATIVE_SDK"
            ? requireNativeReturnUrl(input.nativeReturnUrl)
            : null,
      })
    } catch {
      const safeMessage =
        "The provider call may have completed, so this checkout requires reconciliation before it can be retried."
      await this.dependencies.record({
        operationId: reserved.operation.id,
        status: "OUTCOME_UNKNOWN",
        errorCode: "PROVIDER_WRITE_OUTCOME_UNKNOWN",
        errorMessage: safeMessage,
      })
      throw new ProviderCheckoutError(
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
        safeMessage
      )
    }

    const storedMetadata: StoredCheckoutMetadata = {
      version: 2,
      provider: execution.context.account.provider,
      purpose: input.purpose,
      presentation,
      embeddedRequest:
        presentation.kind === "EMBEDDED_WEB" ? providerRequest : null,
      customerSavedPaymentMethods: customerSavedPaymentMethodSummaries(
        input.customerSavedPaymentMethods
      ),
    }
    const status = operationStatus(session)
    const needsDurableCheckoutSettlement =
      providerOperationNeedsDurableTerminalSettlement({
        type: operationType,
        status,
      })
    await this.dependencies.record({
      operationId: reserved.operation.id,
      status,
      providerResourceId: session.providerPaymentId,
      providerSessionId: session.providerSessionId,
      providerTransactionId: session.providerPaymentId,
      errorCode: needsDurableCheckoutSettlement
        ? PROVIDER_SETTLEMENT_RETRY_REQUIRED
        : null,
      errorMessage: needsDurableCheckoutSettlement
        ? "The provider outcome is terminal and local entitlement or order settlement is pending."
        : null,
      nextRetryAt: needsDurableCheckoutSettlement
        ? providerSettlementRetryAt(now)
        : null,
      responseMetadata: storedMetadata as unknown as Prisma.InputJsonValue,
    })
    if (needsDurableCheckoutSettlement) {
      const terminalState = await this.dependencies.load(reserved.operation.id)
      if (!terminalState) {
        throw new ProviderCheckoutError(
          "CHECKOUT_STATE_INVALID",
          "The terminal checkout state is unavailable"
        )
      }
      const settledState = await this.settleTerminalState(terminalState)
      return {
        paymentId: reserved.payment.id,
        checkout: this.checkoutFromState({
          state: settledState,
          purpose: input.purpose,
          cancelUrl: clientCancelUrl,
          urls,
        }),
      }
    }
    return {
      paymentId: reserved.payment.id,
      checkout: envelope({
        operationId: reserved.operation.id,
        provider: execution.context.account.provider,
        purpose: input.purpose,
        status,
        amountMinor: checkoutAmountMinor,
        currency: checkoutCurrency,
        urls,
        cancelUrl: clientCancelUrl,
        stored: storedMetadata,
      }),
    }
  }

  async confirmReturnedCustomerCardSetup(input: { operationId: string }) {
    const state = await this.dependencies.load(input.operationId)
    if (!state || state.provider !== "SUMUP" || state.status !== "REQUIRES_ACTION") {
      return null
    }
    const stored = parseStoredCheckoutMetadata(state.responseMetadata)
    if (
      !stored ||
      stored.presentation.kind !== "EMBEDDED_WEB" ||
      stored.presentation.sdk !== "SUMUP"
    ) {
      return null
    }
    const request = verifiedEmbeddedRequest(stored.embeddedRequest, state)
    // A "save my card" purchase, or the first payment of a renewing membership
    // that keeps its card in the same SumUp form.
    const customerSave =
      request.savePaymentMethodFor === "CUSTOMER" && !request.storedCredentialUsage
    const recurringSave =
      (request.savePaymentMethodFor || "MERCHANT") === "MERCHANT" &&
      request.storedCredentialUsage === "RECURRING"
    if (!request.savePaymentMethod || (!customerSave && !recurringSave)) {
      return null
    }
    const setupId = stored.presentation.providerConfig?.customerCardSetupId
    if (typeof setupId !== "string" || !setupId) return null
    // 3DS can replace the widget page entirely. Only the signed customer return
    // may resume this already-consented purchase; webhook/status reads cannot.
    return this.confirmEmbedded({
      operationId: input.operationId,
      providerConfirmationToken: setupId,
    })
  }

  async confirmEmbedded(input: {
    operationId: string
    providerConfirmationToken: string
  }) {
    if (
      !input.providerConfirmationToken.trim() ||
      input.providerConfirmationToken.length > 16_384 ||
      /[\r\n\0]/.test(input.providerConfirmationToken)
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_CONFIGURATION_ERROR",
        "The processor confirmation token is invalid"
      )
    }
    const state = await this.dependencies.load(input.operationId)
    if (!state) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "Checkout not found"
      )
    }
    if (
      state.status === "SUCCEEDED" ||
      state.status === "TERMINAL_FAILED" ||
      state.status === "CANCELED"
    ) {
      const settled = await this.settleTerminalState(state)
      const requestMetadata = parseProviderCheckoutRequestMetadata(
        settled.requestMetadata
      )
      if (!requestMetadata) {
        throw new ProviderCheckoutError(
          "CHECKOUT_STATE_INVALID",
          "Checkout return details are unavailable"
        )
      }
      const urls = accessUrls({
        operationId: settled.operationId,
        purpose: requestMetadata.purpose,
        baseUrl: this.dependencies.checkoutBaseUrl,
        secret: this.dependencies.checkoutAccessSecret,
        now: this.dependencies.now?.() || new Date(),
      })
      return {
        paymentId: settled.paymentId,
        checkout: this.checkoutFromState({
          state: settled,
          purpose: requestMetadata.purpose,
          cancelUrl: requestMetadata.clientCancelUrl,
          urls,
        }),
      }
    }
    if (state.status !== "REQUIRES_ACTION") {
      throw new ProviderCheckoutError(
        "CHECKOUT_BUSY",
        "This checkout is already being processed"
      )
    }
    const stored = parseStoredCheckoutMetadata(state.responseMetadata)
    if (
      !stored ||
      stored.provider !== state.provider ||
      stored.presentation.kind !== "EMBEDDED_WEB"
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The embedded checkout presentation is unavailable"
      )
    }
    const providerRequest = verifiedEmbeddedRequest(
      stored.embeddedRequest,
      state
    )
    const execution = await this.dependencies.resolveExecution({
      providerAccountId: state.providerAccountId,
      credentialVersionId: state.credentialVersionId,
      expectedStudioId: state.studioId,
      locationId: state.locationId,
      purpose: "PINNED_OPERATION",
      requiredCapability: "PAYMENTS",
    })
    if (
      execution.context.account.provider !== state.provider ||
      !execution.adapter.completeEmbeddedCheckout ||
      !state.providerResourceId
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "This provider does not accept a browser confirmation token"
      )
    }

    const claim = await this.dependencies.claimCustomerAction({
      operationId: state.operationId,
      workerId: `checkout-customer-action:${state.operationId}`,
    })
    if (!claim) {
      throw new ProviderCheckoutError(
        "CHECKOUT_BUSY",
        "This checkout is already being processed"
      )
    }

    let result: ProviderPaymentResult
    try {
      result = await execution.adapter.completeEmbeddedCheckout(
        execution.context,
        state.providerResourceId,
        input.providerConfirmationToken,
        providerRequest
      )
    } catch (error) {
      if (isDefinitiveProviderPaymentFailure(error)) {
        await this.dependencies.record({
          operationId: state.operationId,
          status: "REQUIRES_ACTION",
          errorCode: error.failureCode,
          errorMessage: error.message,
          responseMetadata: state.responseMetadata as Prisma.InputJsonValue,
        })
        throw new ProviderCheckoutError(
          "CHECKOUT_PAYMENT_DECLINED",
          error.message
        )
      }
      const safeMessage =
        "The processor response was interrupted. Do not retry this payment until its status has been reconciled."
      await this.dependencies.record({
        operationId: state.operationId,
        status: "OUTCOME_UNKNOWN",
        errorCode: "EMBEDDED_PAYMENT_OUTCOME_UNKNOWN",
        errorMessage: safeMessage,
        responseMetadata: state.responseMetadata as Prisma.InputJsonValue,
      })
      throw new ProviderCheckoutError(
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
        safeMessage
      )
    }
    if (!embeddedResultMatchesCheckout({ state, result, request: providerRequest })) {
      const safeMessage =
        "The processor returned a payment that did not match this checkout."
      await this.dependencies.record({
        operationId: state.operationId,
        status: "OUTCOME_UNKNOWN",
        errorCode: "EMBEDDED_PAYMENT_IDENTITY_MISMATCH",
        errorMessage: safeMessage,
        responseMetadata: state.responseMetadata as Prisma.InputJsonValue,
      })
      throw new ProviderCheckoutError(
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
        safeMessage
      )
    }

    const nextStatus = paymentResultOperationStatus(result)
    let nextPresentation: CheckoutPresentation = stored.presentation
    if (nextStatus === "REQUIRES_ACTION" && result.requiresActionUrl) {
      nextPresentation = {
        kind: "HOSTED_REDIRECT",
        url: assertHostedCheckoutUrl({
          provider: state.provider,
          url: result.requiresActionUrl,
          allowedOrigins: this.dependencies.allowedHostedOrigins(
            state.provider,
            execution.context.account.environment
          ),
        }),
        expiresAt: null,
      }
    }
    const responseMetadata: Prisma.InputJsonValue = {
      ...stored,
      presentation: nextPresentation,
      providerStatus: result.status,
      providerFailureCode: result.failureCode || null,
      providerFailureMessage: result.failureMessage || null,
      receiptUrl: result.receiptUrl || null,
      customerId: result.customerId || null,
      paymentMethodId: result.paymentMethodId || null,
      mandateId: result.mandateId || null,
    } as unknown as Prisma.InputJsonValue
    const now = this.dependencies.now?.() || new Date()
    const needsSettlement = providerOperationNeedsDurableTerminalSettlement({
      type: state.operationType,
      status: nextStatus,
    })
    await this.dependencies.record({
      operationId: state.operationId,
      status: nextStatus,
      providerResourceId: result.providerPaymentId,
      providerSessionId: state.providerSessionId,
      providerTransactionId: result.providerPaymentId,
      providerChargeId: result.providerChargeId || null,
      errorCode: needsSettlement ? PROVIDER_SETTLEMENT_RETRY_REQUIRED : null,
      errorMessage: needsSettlement
        ? "The provider outcome is terminal and local entitlement or order settlement is pending."
        : result.failureMessage || null,
      nextRetryAt: needsSettlement ? providerSettlementRetryAt(now) : null,
      responseMetadata,
    })
    let updated = await this.dependencies.load(state.operationId)
    if (!updated) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The updated checkout is unavailable"
      )
    }
    updated = await this.settleTerminalState(updated)
    const requestMetadata = parseProviderCheckoutRequestMetadata(
      updated.requestMetadata
    )
    if (!requestMetadata || requestMetadata.purpose !== stored.purpose) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "Checkout return details are unavailable"
      )
    }
    const urls = accessUrls({
      operationId: updated.operationId,
      purpose: stored.purpose,
      baseUrl: this.dependencies.checkoutBaseUrl,
      secret: this.dependencies.checkoutAccessSecret,
      now,
    })
    return {
      paymentId: updated.paymentId,
      checkout: this.checkoutFromState({
        state: updated,
        purpose: stored.purpose,
        cancelUrl: requestMetadata.clientCancelUrl,
        urls,
      }),
    }
  }

  private async completeCustomerInitiatedSavedPaymentResult(input: {
    state: ProviderCheckoutStoredState
    stored: StoredCheckoutMetadata
    requestMetadata: NonNullable<ReturnType<typeof parseProviderCheckoutRequestMetadata>>
    method: {
      providerCustomerId: string
      providerPaymentMethodId: string
    }
    selectedRequest: ProviderPaymentRequest
    result: ProviderPaymentResult
  }) {
    const { state, stored, requestMetadata, method, selectedRequest, result } = input
    if (
      !embeddedResultMatchesCheckout({ state, result, request: selectedRequest }) ||
      (result.customerId && result.customerId !== method.providerCustomerId) ||
      (result.paymentMethodId &&
        result.paymentMethodId !== method.providerPaymentMethodId)
    ) {
      const safeMessage =
        "The processor returned a saved-card payment that did not match this checkout."
      await this.dependencies.record({
        operationId: state.operationId,
        status: "OUTCOME_UNKNOWN",
        errorCode: "CUSTOMER_SAVED_PAYMENT_IDENTITY_MISMATCH",
        errorMessage: safeMessage,
        responseMetadata: state.responseMetadata as Prisma.InputJsonValue,
      })
      throw new ProviderCheckoutError(
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
        safeMessage
      )
    }

    const nextStatus = paymentResultOperationStatus(result)
    let nextPresentation: CheckoutPresentation = stored.presentation
    if (nextStatus === "REQUIRES_ACTION") {
      if (!result.requiresActionUrl) {
        await this.dependencies.record({
          operationId: state.operationId,
          status: "OUTCOME_UNKNOWN",
          errorCode: "CUSTOMER_SAVED_PAYMENT_ACTION_UNAVAILABLE",
          errorMessage: "The processor requires verification but did not return a secure challenge.",
          responseMetadata: state.responseMetadata as Prisma.InputJsonValue,
        })
        throw new ProviderCheckoutError(
          "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
          "The bank verification page was unavailable. Do not retry this payment yet."
        )
      }
      // This URL is returned by the authenticated provider API and may be on
      // the customer's issuing-bank ACS host, so it cannot use a static
      // processor-host allow-list. It is still restricted to credential-free
      // HTTPS before it reaches the browser.
      nextPresentation = {
        kind: "HOSTED_REDIRECT",
        url: requireHttpsUrl(
          result.requiresActionUrl,
          "Bank authentication URL"
        ).toString(),
        expiresAt: null,
      }
    }
    const responseMetadata: Prisma.InputJsonValue = {
      ...stored,
      presentation: nextPresentation,
      providerStatus: result.status,
      providerFailureCode: result.failureCode || null,
      providerFailureMessage: result.failureMessage || null,
      receiptUrl: result.receiptUrl || null,
      customerId: result.customerId || method.providerCustomerId,
      paymentMethodId:
        result.paymentMethodId || method.providerPaymentMethodId,
      customerInitiatedSavedPayment: true,
    } as unknown as Prisma.InputJsonValue
    const now = this.dependencies.now?.() || new Date()
    const needsSettlement = providerOperationNeedsDurableTerminalSettlement({
      type: state.operationType,
      status: nextStatus,
    })
    await this.dependencies.record({
      operationId: state.operationId,
      status: nextStatus,
      providerResourceId: result.providerPaymentId,
      providerSessionId: state.providerSessionId,
      providerTransactionId: result.providerPaymentId,
      providerChargeId: result.providerChargeId || null,
      errorCode: needsSettlement ? PROVIDER_SETTLEMENT_RETRY_REQUIRED : null,
      errorMessage: needsSettlement
        ? "The saved-card payment succeeded and local settlement is pending."
        : result.failureMessage || null,
      nextRetryAt: needsSettlement ? providerSettlementRetryAt(now) : null,
      responseMetadata,
    })
    let updated = await this.dependencies.load(state.operationId)
    if (!updated) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The updated checkout is unavailable"
      )
    }
    updated = await this.settleTerminalState(updated)
    const urls = accessUrls({
      operationId: updated.operationId,
      purpose: stored.purpose,
      baseUrl: this.dependencies.checkoutBaseUrl,
      secret: this.dependencies.checkoutAccessSecret,
      now,
    })
    return {
      paymentId: updated.paymentId,
      checkout: this.checkoutFromState({
        state: updated,
        purpose: stored.purpose,
        cancelUrl: requestMetadata.clientCancelUrl,
        urls,
      }),
    }
  }

  async confirmCustomerInitiatedSavedPayment(input: {
    operationId: string
    localPaymentMethodId: string
  }) {
    if (
      !input.localPaymentMethodId.trim() ||
      input.localPaymentMethodId.length > 200 ||
      /[\r\n\0]/.test(input.localPaymentMethodId)
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_CONFIGURATION_ERROR",
        "The saved payment method selection is invalid"
      )
    }
    const state = await this.dependencies.load(input.operationId)
    if (!state) {
      throw new ProviderCheckoutError("CHECKOUT_STATE_INVALID", "Checkout not found")
    }
    const stored = parseStoredCheckoutMetadata(state.responseMetadata)
    const requestMetadata = parseProviderCheckoutRequestMetadata(
      state.requestMetadata
    )
    if (
      state.status !== "REQUIRES_ACTION" ||
      !stored ||
      stored.presentation.kind !== "EMBEDDED_WEB" ||
      !stored.customerSavedPaymentMethods?.some(
        (method) => method.id === input.localPaymentMethodId
      ) ||
      !requestMetadata ||
      requestMetadata.purpose !== stored.purpose ||
      !state.providerResourceId
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "This checkout cannot use the selected saved payment method"
      )
    }
    const providerRequest = verifiedEmbeddedRequest(
      stored.embeddedRequest,
      state
    )
    const execution = await this.dependencies.resolveExecution({
      providerAccountId: state.providerAccountId,
      credentialVersionId: state.credentialVersionId,
      expectedStudioId: state.studioId,
      locationId: state.locationId,
      purpose: "PINNED_OPERATION",
      requiredCapability: "PAYMENTS",
    })
    if (
      execution.context.account.provider !== state.provider ||
      !execution.adapter.completeCustomerInitiatedSavedPayment
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "This processor does not support customer-confirmed saved payments"
      )
    }
    if (!this.dependencies.resolveCustomerInitiatedPaymentMethod) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "Saved payment method resolution is unavailable"
      )
    }
    const method = await this.dependencies.resolveCustomerInitiatedPaymentMethod({
      paymentId: state.paymentId,
      providerAccountId: state.providerAccountId,
      studioId: state.studioId,
      locationId: state.locationId,
      localPaymentMethodId: input.localPaymentMethodId,
    })
    if (
      providerRequest.customerId !== method.providerCustomerId ||
      providerRequest.storedCredentialUsage
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The saved payment customer does not match this checkout"
      )
    }
    const claim = await this.dependencies.claimCustomerAction({
      operationId: state.operationId,
      workerId: `checkout-saved-method:${state.operationId}`,
    })
    if (!claim) {
      throw new ProviderCheckoutError(
        "CHECKOUT_BUSY",
        "This checkout is already being processed"
      )
    }

    const selectedRequest: ProviderPaymentRequest = {
      ...providerRequest,
      customerId: method.providerCustomerId,
      paymentMethodId: method.providerPaymentMethodId,
      savePaymentMethod: false,
      savePaymentMethodFor: null,
      storedCredentialUsage: null,
    }
    let result: ProviderPaymentResult
    try {
      result = await execution.adapter.completeCustomerInitiatedSavedPayment(
        execution.context,
        state.providerResourceId,
        selectedRequest
      )
    } catch (error) {
      if (isDefinitiveProviderPaymentFailure(error)) {
        await this.dependencies.record({
          operationId: state.operationId,
          status: "REQUIRES_ACTION",
          errorCode: error.failureCode,
          errorMessage: error.message,
          responseMetadata: state.responseMetadata as Prisma.InputJsonValue,
        })
        throw new ProviderCheckoutError(
          "CHECKOUT_PAYMENT_DECLINED",
          error.message
        )
      }
      console.error("Customer-present saved payment request was interrupted", {
        provider: state.provider,
        operationId: state.operationId,
        errorName: error instanceof Error ? error.name : "UnknownError",
        errorMessage:
          error instanceof Error ? error.message : "Non-error rejection",
      })
      const safeMessage =
        "The saved-card response was interrupted. Do not retry until its status has been checked."
      await this.dependencies.record({
        operationId: state.operationId,
        status: "OUTCOME_UNKNOWN",
        errorCode: "CUSTOMER_SAVED_PAYMENT_OUTCOME_UNKNOWN",
        errorMessage: safeMessage,
        responseMetadata: {
          ...stored,
          customerInitiatedSavedPaymentMethodId: input.localPaymentMethodId,
        } as unknown as Prisma.InputJsonValue,
      })
      throw new ProviderCheckoutError(
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
        safeMessage
      )
    }
    return this.completeCustomerInitiatedSavedPaymentResult({
      state,
      stored,
      requestMetadata,
      method,
      selectedRequest,
      result,
    })
  }

  async recoverCustomerInitiatedSavedPayment(input: { operationId: string }) {
    const state = await this.dependencies.load(input.operationId)
    if (!state) {
      throw new ProviderCheckoutError("CHECKOUT_STATE_INVALID", "Checkout not found")
    }
    const stored = parseStoredCheckoutMetadata(state.responseMetadata)
    const requestMetadata = parseProviderCheckoutRequestMetadata(
      state.requestMetadata
    )
    if (
      state.status !== "OUTCOME_UNKNOWN" ||
      !stored ||
      stored.presentation.kind !== "EMBEDDED_WEB" ||
      !stored.customerInitiatedSavedPaymentMethodId ||
      !stored.customerSavedPaymentMethods?.some(
        (method) =>
          method.id === stored.customerInitiatedSavedPaymentMethodId
      ) ||
      !requestMetadata ||
      requestMetadata.purpose !== stored.purpose ||
      !state.providerResourceId
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "This checkout does not have an interrupted saved-card payment to check"
      )
    }
    if (!this.dependencies.resolveCustomerInitiatedPaymentMethod) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "Saved payment method resolution is unavailable"
      )
    }
    const providerRequest = verifiedEmbeddedRequest(
      stored.embeddedRequest,
      state
    )
    const method = await this.dependencies.resolveCustomerInitiatedPaymentMethod({
      paymentId: state.paymentId,
      providerAccountId: state.providerAccountId,
      studioId: state.studioId,
      locationId: state.locationId,
      localPaymentMethodId: stored.customerInitiatedSavedPaymentMethodId,
    })
    if (
      providerRequest.customerId !== method.providerCustomerId ||
      providerRequest.storedCredentialUsage
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The saved payment customer does not match this checkout"
      )
    }
    const selectedRequest: ProviderPaymentRequest = {
      ...providerRequest,
      customerId: method.providerCustomerId,
      paymentMethodId: method.providerPaymentMethodId,
      savePaymentMethod: false,
      savePaymentMethodFor: null,
      storedCredentialUsage: null,
    }
    const execution = await this.dependencies.resolveExecution({
      providerAccountId: state.providerAccountId,
      credentialVersionId: state.credentialVersionId,
      expectedStudioId: state.studioId,
      locationId: state.locationId,
      purpose: "PINNED_OPERATION",
      requiredCapability: "PAYMENTS",
    })
    if (
      execution.context.account.provider !== state.provider ||
      !execution.adapter.recoverCustomerInitiatedSavedPayment
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "This processor does not support read-only saved-card recovery"
      )
    }
    let result: ProviderPaymentResult | null
    try {
      result = await execution.adapter.recoverCustomerInitiatedSavedPayment(
        execution.context,
        state.providerResourceId,
        selectedRequest
      )
    } catch {
      throw new ProviderCheckoutError(
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
        "The saved-card payment status is still being checked. No second charge was attempted."
      )
    }
    if (!result) {
      throw new ProviderCheckoutError(
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
        "The saved-card payment is not visible yet. No second charge was attempted."
      )
    }
    return this.completeCustomerInitiatedSavedPaymentResult({
      state,
      stored,
      requestMetadata,
      method,
      selectedRequest,
      result,
    })
  }

  async switchEmbeddedToHosted(input: { operationId: string }) {
    let state = await this.dependencies.load(input.operationId)
    if (!state) {
      throw new ProviderCheckoutError("CHECKOUT_STATE_INVALID", "Checkout not found")
    }
    const requestMetadata = parseProviderCheckoutRequestMetadata(
      state.requestMetadata
    )
    if (!requestMetadata) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "Checkout return details are unavailable"
      )
    }
    const checkoutResult = async (value: ProviderCheckoutStoredState) => {
      const urls = accessUrls({
        operationId: value.operationId,
        purpose: requestMetadata.purpose,
        baseUrl: this.dependencies.checkoutBaseUrl,
        secret: this.dependencies.checkoutAccessSecret,
        now: this.dependencies.now?.() || new Date(),
      })
      return {
        paymentId: value.paymentId,
        checkout: this.checkoutFromState({
          state: value,
          purpose: requestMetadata.purpose,
          cancelUrl: requestMetadata.clientCancelUrl,
          urls,
        }),
      }
    }

    if (
      state.status === "SUCCEEDED" ||
      state.status === "TERMINAL_FAILED" ||
      state.status === "CANCELED"
    ) {
      state = await this.settleTerminalState(state)
      return checkoutResult(state)
    }
    const stored = parseStoredCheckoutMetadata(state.responseMetadata)
    if (!stored || stored.provider !== state.provider || stored.purpose !== requestMetadata.purpose) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The secure checkout presentation is unavailable"
      )
    }
    // A retry after a successful handoff returns the already-created hosted
    // payment. It must never make another provider call.
    if (state.status === "REQUIRES_ACTION" && stored.presentation.kind === "HOSTED_REDIRECT") {
      return checkoutResult(state)
    }
    if (state.status !== "REQUIRES_ACTION" || stored.presentation.kind !== "EMBEDDED_WEB") {
      throw new ProviderCheckoutError(
        "CHECKOUT_BUSY",
        "This checkout is already being processed"
      )
    }
    const embeddedRequest = verifiedEmbeddedRequest(stored.embeddedRequest, state)
    const execution = await this.dependencies.resolveExecution({
      providerAccountId: state.providerAccountId,
      credentialVersionId: state.credentialVersionId,
      expectedStudioId: state.studioId,
      locationId: state.locationId,
      purpose: "PINNED_OPERATION",
      requiredCapability: "HOSTED_CHECKOUT",
    })
    if (
      execution.context.account.provider !== state.provider ||
      !execution.adapter.replaceUntouchedEmbeddedCheckoutWithHosted ||
      !state.providerResourceId
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "This provider cannot safely change the current checkout to a hosted payment"
      )
    }
    this.assertSavedMethodCheckoutReady({
      execution,
      savePaymentMethod: Boolean(embeddedRequest.savePaymentMethod),
      savePaymentMethodFor:
        embeddedRequest.savePaymentMethodFor || undefined,
      providerCustomerId: state.providerCustomerId,
      storedCredentialUsage: embeddedRequest.storedCredentialUsage || undefined,
      presentationPreference: "HOSTED_REDIRECT",
    })
    const claim = await this.dependencies.claimCustomerAction({
      operationId: state.operationId,
      workerId: `checkout-hosted-handoff:${state.operationId}`,
    })
    if (!claim) {
      const current = await this.dependencies.load(state.operationId)
      const currentStored = current
        ? parseStoredCheckoutMetadata(current.responseMetadata)
        : null
      if (
        current &&
        current.status === "REQUIRES_ACTION" &&
        currentStored?.presentation.kind === "HOSTED_REDIRECT"
      ) {
        return checkoutResult(current)
      }
      throw new ProviderCheckoutError(
        "CHECKOUT_BUSY",
        "This checkout is already being processed"
      )
    }

    let session: ProviderCheckoutSession
    let presentation: CheckoutPresentation
    try {
      session = await execution.adapter.replaceUntouchedEmbeddedCheckoutWithHosted(
        execution.context,
        state.providerResourceId,
        embeddedRequest
      )
      if (
        session.provider !== state.provider ||
        session.accountScopeId !== state.accountScopeId ||
        session.presentation.kind !== "HOSTED_REDIRECT"
      ) {
        throw new Error("Provider returned a different hosted checkout")
      }
      presentation = publicCheckoutPresentation({
        provider: state.provider,
        presentation: session.presentation,
        expiresAt: session.expiresAt,
        environment: execution.context.account.environment,
        allowedHostedOrigins: this.dependencies.allowedHostedOrigins,
        providerCustomerId: state.providerCustomerId,
        merchantDisplayName: "CURRENT",
        nativeReturnUrl: null,
      })
    } catch {
      const safeMessage =
        "The hosted payment may have been created. Do not retry until its status has been reconciled."
      await this.dependencies.record({
        operationId: state.operationId,
        status: "OUTCOME_UNKNOWN",
        errorCode: "HOSTED_HANDOFF_OUTCOME_UNKNOWN",
        errorMessage: safeMessage,
        responseMetadata: state.responseMetadata as Prisma.InputJsonValue,
      })
      throw new ProviderCheckoutError(
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
        safeMessage
      )
    }

    const nextStatus = operationStatus(session)
    const storedMetadata: StoredCheckoutMetadata = {
      version: 2,
      provider: state.provider,
      purpose: stored.purpose,
      presentation,
      embeddedRequest: null,
    }
    const now = this.dependencies.now?.() || new Date()
    const needsSettlement = providerOperationNeedsDurableTerminalSettlement({
      type: state.operationType,
      status: nextStatus,
    })
    await this.dependencies.record({
      operationId: state.operationId,
      status: nextStatus,
      providerResourceId: session.providerPaymentId,
      providerSessionId: session.providerSessionId,
      providerTransactionId: session.providerPaymentId,
      errorCode: needsSettlement ? PROVIDER_SETTLEMENT_RETRY_REQUIRED : null,
      errorMessage: needsSettlement
        ? "The provider outcome is terminal and local entitlement or order settlement is pending."
        : null,
      nextRetryAt: needsSettlement ? providerSettlementRetryAt(now) : null,
      responseMetadata: storedMetadata as unknown as Prisma.InputJsonValue,
    })
    let updated = await this.dependencies.load(state.operationId)
    if (!updated) {
      throw new ProviderCheckoutError(
        "CHECKOUT_STATE_INVALID",
        "The hosted checkout state is unavailable"
      )
    }
    updated = await this.settleTerminalState(updated)
    return checkoutResult(updated)
  }
}
