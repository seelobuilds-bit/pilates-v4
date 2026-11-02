import type { PaymentOperationStatus, Prisma } from "@prisma/client"
import type { ProviderCheckoutStoredState } from "./provider-checkout-service"
import type { ResolvedProviderExecution } from "./provider-execution-resolver"
import { completeApprovedProviderCheckout } from "./provider-adapter"
import { providerPaymentResultMatchesExactReference } from "./provider-payment-reference"
import {
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
  providerOperationNeedsDurableTerminalSettlement,
  providerSettlementRetryAt,
} from "./provider-settlement-retry"
import { normalizePaymentCurrency, type ProviderPaymentResult } from "./provider-types"

export type ProviderCheckoutRefreshDependencies = Readonly<{
  load(operationId: string): Promise<ProviderCheckoutStoredState | null>
  resolveExecution(input: {
    providerAccountId: string
    credentialVersionId: string | null
    expectedStudioId: string
    locationId: string | null
    purpose: "PINNED_OPERATION"
    requiredCapability: "PAYMENTS"
  }): Promise<ResolvedProviderExecution>
  record(input: {
    operationId: string
    status: PaymentOperationStatus
    providerResourceId?: string | null
    providerTransactionId?: string | null
    providerChargeId?: string | null
    errorCode?: string | null
    errorMessage?: string | null
    responseMetadata?: Prisma.InputJsonValue
    nextRetryAt?: Date | null
  }): Promise<unknown>
  settleTerminal(operation: {
    id: string
    type: string
    status: string
    requestMetadata: unknown
  }): Promise<unknown>
}>

export class ProviderCheckoutRefreshError extends Error {
  constructor(
    readonly code:
      | "CHECKOUT_NOT_FOUND"
      | "CHECKOUT_PROVIDER_READ_FAILED"
      | "CHECKOUT_PROVIDER_MISMATCH"
      | "CHECKOUT_SETTLEMENT_RETRY_REQUIRED",
    message: string
  ) {
    super(message)
    this.name = "ProviderCheckoutRefreshError"
  }
}

function operationStatus(result: ProviderPaymentResult): PaymentOperationStatus {
  switch (result.status) {
    case "SUCCEEDED":
      return "SUCCEEDED"
    case "FAILED":
      return "TERMINAL_FAILED"
    case "CANCELED":
      return "CANCELED"
    case "REQUIRES_ACTION":
      return "REQUIRES_ACTION"
    case "PROCESSING":
      return "IN_PROGRESS"
  }
}

function alreadyTerminal(status: PaymentOperationStatus) {
  return status === "SUCCEEDED" || status === "TERMINAL_FAILED" || status === "CANCELED"
}

function paymentResultMatchesCheckout(
  state: ProviderCheckoutStoredState,
  result: ProviderPaymentResult
) {
  return (
    result.provider === state.provider &&
    result.accountScopeId === state.accountScopeId &&
    result.amountMinor === state.amountMinor &&
    normalizePaymentCurrency(result.currency) === normalizePaymentCurrency(state.currency) &&
    (!state.providerTransactionId ||
      state.providerTransactionId === state.providerSessionId ||
      providerPaymentResultMatchesExactReference(
        state.providerTransactionId,
        result
      ))
  )
}

function mergeResponseMetadata(
  current: unknown,
  next: Prisma.InputJsonObject
): Prisma.InputJsonValue {
  const base =
    current && typeof current === "object" && !Array.isArray(current)
      ? (current as Prisma.InputJsonObject)
      : {}
  return { ...base, ...next }
}

export class ProviderCheckoutRefreshService {
  constructor(private readonly dependencies: ProviderCheckoutRefreshDependencies) {}

  private async settleTerminalState(state: ProviderCheckoutStoredState) {
    if (!alreadyTerminal(state.status)) return state
    try {
      await this.dependencies.settleTerminal({
        id: state.operationId,
        type: state.operationType,
        status: state.status,
        requestMetadata: state.requestMetadata,
      })
    } catch {
      throw new ProviderCheckoutRefreshError(
        "CHECKOUT_SETTLEMENT_RETRY_REQUIRED",
        "The payment outcome is confirmed, but its local entitlement or order still needs a safe retry. Do not pay again."
      )
    }
    const settled = await this.dependencies.load(state.operationId)
    if (!settled) {
      throw new ProviderCheckoutRefreshError(
        "CHECKOUT_NOT_FOUND",
        "Checkout not found"
      )
    }
    return settled
  }

  async refresh(
    operationId: string,
    options: { completeApprovedPayment?: boolean } = {}
  ) {
    const state = await this.dependencies.load(operationId)
    if (!state) {
      throw new ProviderCheckoutRefreshError("CHECKOUT_NOT_FOUND", "Checkout not found")
    }
    if (alreadyTerminal(state.status)) return this.settleTerminalState(state)
    if (state.status === "OUTCOME_UNKNOWN") return state

    // Mollie Components creates the real payment only after the browser sends
    // its one-time card token to the completion endpoint. Until then this is a
    // local placeholder, not a Mollie payment ID, so it must never be sent to
    // Mollie's payment-read API by an eager status poll.
    if (
      state.provider === "MOLLIE" &&
      state.status === "REQUIRES_ACTION" &&
      state.providerResourceId === `mollie-pending:${state.paymentId}`
    ) {
      return state
    }

    const execution = await this.dependencies.resolveExecution({
      providerAccountId: state.providerAccountId,
      credentialVersionId: state.credentialVersionId,
      expectedStudioId: state.studioId,
      locationId: state.locationId,
      purpose: "PINNED_OPERATION",
      requiredCapability: "PAYMENTS",
    })
    if (!execution.adapter.retrievePayment) {
      throw new ProviderCheckoutRefreshError(
        "CHECKOUT_PROVIDER_READ_FAILED",
        "This provider cannot refresh payment status"
      )
    }
    // The durable provider resource is the canonical payment/order identifier.
    // A hosted-session identifier is only a fallback (for example, Stripe can
    // safely expand a Checkout Session). Other providers, such as Square,
    // cannot retrieve a payment by their hosted-link identifier.
    const retrievalId =
      state.providerResourceId ||
      state.providerTransactionId ||
      state.providerSessionId
    if (!retrievalId) {
      throw new ProviderCheckoutRefreshError(
        "CHECKOUT_PROVIDER_READ_FAILED",
        "The provider payment reference is unavailable"
      )
    }

    let result: ProviderPaymentResult
    try {
      result = await execution.adapter.retrievePayment(execution.context, retrievalId)
    } catch {
      // A failed read is not evidence of a failed charge and must not mutate
      // the durable operation into a retryable provider write.
      throw new ProviderCheckoutRefreshError(
        "CHECKOUT_PROVIDER_READ_FAILED",
        "Payment status could not be refreshed safely"
      )
    }

    if (!paymentResultMatchesCheckout(state, result)) {
      const safeMessage =
        "Provider status did not match the pinned account, amount, currency, or transaction."
      await this.dependencies.record({
        operationId: state.operationId,
        status: "OUTCOME_UNKNOWN",
        errorCode: "PROVIDER_PAYMENT_IDENTITY_MISMATCH",
        errorMessage: safeMessage,
      })
      throw new ProviderCheckoutRefreshError(
        "CHECKOUT_PROVIDER_MISMATCH",
        safeMessage
      )
    }

    // An untouched SumUp widget checkout is PENDING even before the buyer
    // submits anything. A read-only poll must not turn it into an in-flight
    // charge and prevent cancellation. Never restore an operation already in
    // progress, or apply this exception to an explicit completion request.
    if (
      state.provider === "SUMUP" &&
      state.operationType === "CREATE_PAYMENT" &&
      state.status === "REQUIRES_ACTION" &&
      options.completeApprovedPayment !== true &&
      result.status === "PROCESSING" &&
      !result.providerChargeId &&
      result.rawReference?.checkoutAwaitingPayment === true
    ) {
      return state
    }

    try {
      result = await completeApprovedProviderCheckout({
        adapter: execution.adapter,
        context: execution.context,
        providerPaymentId: retrievalId,
        idempotencyKey: state.operationId,
        result,
        explicitCustomerReturn: options.completeApprovedPayment === true,
      })
    } catch {
      throw new ProviderCheckoutRefreshError(
        "CHECKOUT_PROVIDER_READ_FAILED",
        "The approved payment could not be completed safely"
      )
    }
    if (!paymentResultMatchesCheckout(state, result)) {
      const safeMessage =
        "Completed provider status did not match the pinned account, amount, currency, or transaction."
      await this.dependencies.record({
        operationId: state.operationId,
        status: "OUTCOME_UNKNOWN",
        errorCode: "PROVIDER_PAYMENT_IDENTITY_MISMATCH",
        errorMessage: safeMessage,
      })
      throw new ProviderCheckoutRefreshError(
        "CHECKOUT_PROVIDER_MISMATCH",
        safeMessage
      )
    }

    const nextStatus = operationStatus(result)
    const needsDurableCheckoutSettlement =
      providerOperationNeedsDurableTerminalSettlement({
        type: state.operationType,
        status: nextStatus,
      })
    const now = new Date()
    await this.dependencies.record({
      operationId: state.operationId,
      status: nextStatus,
      providerResourceId: result.providerPaymentId,
      providerTransactionId: result.providerPaymentId,
      providerChargeId: result.providerChargeId || null,
      // The provider outcome and the local-settlement handoff are made durable
      // in one write. A process crash after this commit is therefore selected
      // by reconciliation and can never strand a paid entitlement silently.
      errorCode: needsDurableCheckoutSettlement
        ? PROVIDER_SETTLEMENT_RETRY_REQUIRED
        : result.failureCode || null,
      errorMessage: needsDurableCheckoutSettlement
        ? result.failureMessage ||
          "The provider outcome is terminal and local entitlement or order settlement is pending."
        : result.failureMessage || null,
      nextRetryAt: needsDurableCheckoutSettlement
        ? providerSettlementRetryAt(now)
        : null,
      responseMetadata: mergeResponseMetadata(state.responseMetadata, {
        version: 1,
        providerStatus: result.status,
        providerFailureCode: result.failureCode || null,
        providerFailureMessage: result.failureMessage || null,
        receiptUrl: result.receiptUrl || null,
        customerId: result.customerId || null,
        paymentMethodId: result.paymentMethodId || null,
        mandateId: result.mandateId || null,
      }),
    })
    const refreshed = await this.dependencies.load(operationId)
    if (!refreshed) {
      throw new ProviderCheckoutRefreshError("CHECKOUT_NOT_FOUND", "Checkout not found")
    }
    return this.settleTerminalState(refreshed)
  }
}
