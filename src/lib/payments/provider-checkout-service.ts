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
  type StoredCredentialUsage,
} from "./provider-types"
import {
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
  providerOperationNeedsDurableTerminalSettlement,
  providerSettlementRetryAt,
} from "./provider-settlement-retry"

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
  storedCredentialUsage?: StoredCredentialUsage
  expectedProviderAccountId?: string
  providerCustomerId?: string
  paymentData?: ProviderPaymentReservationData
  localMetadata?: Prisma.InputJsonValue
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
    requiredCapability: "HOSTED_CHECKOUT"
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
  record(input: {
    operationId: string
    status: PaymentOperationStatus
    providerResourceId?: string | null
    providerSessionId?: string | null
    providerTransactionId?: string | null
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

function canAttemptHostedCheckoutWrite(status: PaymentOperationStatus) {
  return status === "RESERVED" || status === "RETRYABLE_FAILED"
}

type StoredCheckoutMetadata = {
  version: 1
  provider: PaymentProviderName
  purpose: CheckoutPurpose
  hostedUrl: string
  expiresAt: string | null
}

function parseStoredCheckoutMetadata(value: unknown): StoredCheckoutMetadata | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (
    record.version !== 1 ||
    typeof record.provider !== "string" ||
    typeof record.purpose !== "string" ||
    !CHECKOUT_PURPOSES.includes(record.purpose as CheckoutPurpose) ||
    typeof record.hostedUrl !== "string" ||
    (record.expiresAt !== null && typeof record.expiresAt !== "string")
  ) {
    return null
  }
  return record as StoredCheckoutMetadata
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
  const token = (action: "STATUS" | "COMPLETE") =>
    createCheckoutAccessToken({
      checkoutId: input.operationId,
      purpose: input.purpose,
      action,
      expiresAt,
      secret: input.secret,
      now: input.now,
    })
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
  return {
    statusUrl: statusUrl.toString(),
    completeUrl: completeUrl.toString(),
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
  hosted?: StoredCheckoutMetadata | null
}): CheckoutEnvelope {
  const status = checkoutStatus(input.status)
  const presentation =
    status === "REQUIRES_ACTION" && input.hosted
      ? {
          kind: "HOSTED_REDIRECT" as const,
          url: input.hosted.hostedUrl,
          expiresAt: input.hosted.expiresAt,
        }
      : null
  if (status === "REQUIRES_ACTION" && !presentation) {
    throw new ProviderCheckoutError(
      "CHECKOUT_STATE_INVALID",
      "The hosted checkout presentation is unavailable"
    )
  }
  return createCheckoutEnvelope({
    version: 1,
    checkoutId: input.operationId,
    provider: input.provider,
    purpose: input.purpose,
    status,
    amount: { minor: input.amountMinor, currency: input.currency },
    presentation,
    statusUrl: input.urls.statusUrl,
    completeUrl: input.urls.completeUrl,
    cancelUrl: input.cancelUrl,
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
    hosted: parseStoredCheckoutMetadata(input.state.responseMetadata),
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
      hosted: parseStoredCheckoutMetadata(input.state.responseMetadata),
    })
  }

  private assertRecurringCheckoutReady(input: {
    execution: ResolvedProviderExecution
    savePaymentMethod: boolean
    providerCustomerId: string | null
    storedCredentialUsage?: StoredCredentialUsage
  }) {
    if (!input.savePaymentMethod) return
    const required = [
      "HOSTED_CHECKOUT",
      "CUSTOMERS",
      "SAVED_PAYMENT_METHODS",
      "OFF_SESSION_PAYMENTS",
    ] as const
    if (
      !input.providerCustomerId?.trim() ||
      input.storedCredentialUsage !== "RECURRING" ||
      input.execution.adapter.hostedCheckoutCanSavePaymentMethod !== true ||
      required.some(
        (capability) => !input.execution.adapter.capabilities.has(capability)
      )
    ) {
      throw new ProviderCheckoutError(
        "CHECKOUT_CONFIGURATION_ERROR",
        "This hosted checkout cannot safely establish recurring payment authority"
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
        requiredCapability: "HOSTED_CHECKOUT",
      })
      this.assertRecurringCheckoutReady({
        execution,
        savePaymentMethod: Boolean(input.savePaymentMethod),
        providerCustomerId: input.providerCustomerId || null,
        storedCredentialUsage: input.storedCredentialUsage,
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
        requiredCapability: "HOSTED_CHECKOUT",
      })
      if (execution.context.account.provider !== replayState.provider) {
        throw new ProviderCheckoutError(
          "CHECKOUT_STATE_INVALID",
          "The pinned checkout provider no longer matches"
        )
      }
      this.assertRecurringCheckoutReady({
        execution,
        savePaymentMethod: Boolean(input.savePaymentMethod),
        providerCustomerId: replayState.providerCustomerId,
        storedCredentialUsage: input.storedCredentialUsage,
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

    let session: ProviderCheckoutSession
    try {
      if (!execution.adapter.createCheckoutSession) {
        throw new Error("Provider hosted checkout is unavailable")
      }
      session = await execution.adapter.createCheckoutSession(execution.context, {
        localPaymentId: reserved.payment.id,
        amountMinor: checkoutAmountMinor,
        currency: checkoutCurrency,
        idempotencyKey: reserved.operation.idempotencyKey || reserved.operation.operationKey,
        description: input.description,
        customerId: providerCustomerId,
        storedCredentialUsage: input.storedCredentialUsage || null,
        savePaymentMethod: input.savePaymentMethod,
        captureMode: "AUTOMATIC",
        presentationPreference: "HOSTED_REDIRECT",
        returnUrl: urls.completeUrl,
        cancelUrl: clientCancelUrl || clientReturnUrl.toString(),
        metadata: {
          ...input.metadata,
          paymentId: reserved.payment.id,
          studioId: input.studioId,
          clientId: input.clientId,
          checkoutOperationId: reserved.operation.id,
        },
      })
      if (session.presentation.kind !== "HOSTED_REDIRECT") {
        throw new Error("Provider did not return the required hosted checkout")
      }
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

    let hostedUrl: string
    try {
      hostedUrl = assertHostedCheckoutUrl({
        provider: execution.context.account.provider,
        url: session.presentation.url,
        allowedOrigins: this.dependencies.allowedHostedOrigins(
          execution.context.account.provider,
          input.environment
        ),
      })
    } catch {
      const safeMessage =
        "The provider created a checkout at an unapproved origin; the payment requires reconciliation."
      await this.dependencies.record({
        operationId: reserved.operation.id,
        status: "OUTCOME_UNKNOWN",
        providerResourceId: session.providerPaymentId,
        providerSessionId: session.providerSessionId,
        providerTransactionId: session.providerPaymentId,
        errorCode: "HOSTED_CHECKOUT_ORIGIN_REJECTED",
        errorMessage: safeMessage,
      })
      throw new ProviderCheckoutError(
        "CHECKOUT_PROVIDER_OUTCOME_UNKNOWN",
        safeMessage
      )
    }
    const storedMetadata: StoredCheckoutMetadata = {
      version: 1,
      provider: execution.context.account.provider,
      purpose: input.purpose,
      hostedUrl,
      expiresAt: session.expiresAt?.toISOString() || null,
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
      responseMetadata: storedMetadata,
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
        hosted: storedMetadata,
      }),
    }
  }
}
