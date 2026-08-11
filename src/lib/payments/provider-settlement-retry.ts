import { db } from "@/lib/db"

export const PROVIDER_SETTLEMENT_RETRY_REQUIRED =
  "PROVIDER_SETTLEMENT_RETRY_REQUIRED"
export const PROVIDER_SETTLEMENT_RETRY_DELAY_MS = 15 * 60_000

export function providerSettlementRetryAt(now: Date) {
  return new Date(now.getTime() + PROVIDER_SETTLEMENT_RETRY_DELAY_MS)
}

type TerminalProviderOperation = Readonly<{
  id: string
  type?: string
  status: string
  requestMetadata?: unknown
}>

function isTerminalStatus(status: string) {
  return (
    status === "SUCCEEDED" ||
    status === "TERMINAL_FAILED" ||
    status === "CANCELED"
  )
}

export function providerOperationNeedsDurableTerminalSettlement(input: {
  type: string
  status: string
}) {
  return (
    (input.type === "CREATE_PAYMENT" ||
      input.type === "CHARGE_SAVED_METHOD") &&
    isTerminalStatus(input.status)
  )
}

/**
 * Keeps a terminal provider outcome visible to the local-only reconciliation
 * path when entitlement/order settlement fails. This never calls a provider
 * and can therefore be retried without risking a second charge.
 */
export async function markProviderSettlementRetryRequired(input: {
  operation: TerminalProviderOperation
  now?: Date
}) {
  if (!isTerminalStatus(input.operation.status)) {
    throw new Error("PROVIDER_SETTLEMENT_RETRY_REQUIRES_TERMINAL_OPERATION")
  }
  const now = input.now || new Date()
  const marked = await db.paymentOperation.updateMany({
    where: {
      id: input.operation.id,
      status: input.operation.status as
        | "SUCCEEDED"
        | "TERMINAL_FAILED"
        | "CANCELED",
    },
    data: {
      leaseOwner: null,
      leaseExpiresAt: null,
      nextRetryAt: providerSettlementRetryAt(now),
      lastErrorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED,
      lastErrorMessage:
        "The provider payment is terminal, but its local entitlement or order settlement requires another safe idempotent attempt.",
    },
  })
  if (marked.count !== 1) {
    throw new Error("PROVIDER_SETTLEMENT_RETRY_MARK_FAILED")
  }
}

/** Clears only this retry marker; a genuine provider failure code is retained. */
export async function clearProviderSettlementRetryRequired(
  operation: TerminalProviderOperation
) {
  if (!isTerminalStatus(operation.status)) return
  // A successful payment has no further provider retry. One-time checkout
  // failures also have no dunning schedule. Failed saved-method renewals may
  // have just written their next legitimate billing attempt, so leave that
  // timestamp alone and clear only this local-settlement marker.
  await db.$transaction(async (tx) => {
    const persisted = await tx.paymentOperation.findFirst({
      where: {
        id: operation.id,
        status: operation.status as
          | "SUCCEEDED"
          | "TERMINAL_FAILED"
          | "CANCELED",
        lastErrorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED,
      },
      select: {
        paymentId: true,
        attemptCount: true,
        responseMetadata: true,
      },
    })
    if (!persisted) return

    const response =
      persisted.responseMetadata &&
      typeof persisted.responseMetadata === "object" &&
      !Array.isArray(persisted.responseMetadata)
        ? (persisted.responseMetadata as Record<string, unknown>)
        : null
    const providerFailureCode =
      operation.status === "SUCCEEDED"
        ? null
        : typeof response?.providerFailureCode === "string"
          ? response.providerFailureCode.slice(0, 255)
          : null
    const providerFailureMessage =
      operation.status === "SUCCEEDED"
        ? null
        : typeof response?.providerFailureMessage === "string"
          ? response.providerFailureMessage.slice(0, 500)
          : null
    const data = {
      ...providerSettlementRetryClearData(operation),
      lastErrorCode: providerFailureCode,
      lastErrorMessage: providerFailureMessage,
    }
    await tx.paymentOperation.update({
      where: { id: operation.id },
      data,
    })
    if (persisted.attemptCount > 0) {
      await tx.paymentOperationAttempt.updateMany({
        where: {
          operationId: operation.id,
          attemptNumber: persisted.attemptCount,
          errorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED,
        },
        data: {
          errorCode: providerFailureCode,
          errorMessage: providerFailureMessage,
        },
      })
    }
    if (persisted.paymentId) {
      await tx.payment.update({
        where: { id: persisted.paymentId },
        data: { failureMessage: providerFailureMessage },
      })
    }
  })
}

export function providerSettlementRetryClearData(
  operation: TerminalProviderOperation
) {
  const request =
    operation.requestMetadata &&
    typeof operation.requestMetadata === "object" &&
    !Array.isArray(operation.requestMetadata)
      ? (operation.requestMetadata as Record<string, unknown>)
      : null
  const savedMethodPurposeHasNoBusinessRetry =
    operation.type === "CHARGE_SAVED_METHOD" &&
    (request?.purpose === "STORE_ORDER" ||
      request?.purpose === "MANUAL_CUSTOMER_ACTION")
  const clearSettlementRetryAt =
    operation.status === "SUCCEEDED" ||
    operation.type === "CREATE_PAYMENT" ||
    operation.type === "CONFIRM_PAYMENT" ||
    savedMethodPurposeHasNoBusinessRetry
  return {
    ...(clearSettlementRetryAt ? { nextRetryAt: null } : {}),
    lastErrorCode: null,
    lastErrorMessage: null,
  }
}

export type ProviderTerminalSettlementDependencies = Readonly<{
  settle(operation: Required<Pick<TerminalProviderOperation, "id" | "type" | "status">> & {
    requestMetadata: unknown
  }): Promise<unknown>
  mark(input: {
    operation: TerminalProviderOperation
    now?: Date
  }): Promise<unknown>
  clear(operation: TerminalProviderOperation): Promise<unknown>
}>

export class ProviderTerminalSettlementError extends Error {
  readonly code = PROVIDER_SETTLEMENT_RETRY_REQUIRED

  constructor(
    message: string,
    readonly settlementError: unknown,
    readonly markerError: unknown = null
  ) {
    super(message)
    this.name = "ProviderTerminalSettlementError"
  }
}

async function defaultTerminalSettlement(
  operation: Required<Pick<TerminalProviderOperation, "id" | "type" | "status">> & {
    requestMetadata: unknown
  }
) {
  const { settleTerminalProviderCheckout } = await import(
    "./provider-checkout-fulfillment"
  )
  return settleTerminalProviderCheckout(operation)
}

const defaultTerminalSettlementDependencies: ProviderTerminalSettlementDependencies = {
  settle: defaultTerminalSettlement,
  mark: markProviderSettlementRetryRequired,
  clear: clearProviderSettlementRetryRequired,
}

/**
 * Performs only local, idempotent entitlement/order settlement for an exact
 * terminal provider operation. A failure is made durable before it is
 * surfaced, so reconciliation can retry the same operation without issuing a
 * second provider charge.
 */
export async function settleTerminalProviderCheckoutDurably(
  input: {
    operation: Required<Pick<TerminalProviderOperation, "id" | "type" | "status">> & {
      requestMetadata: unknown
    }
    now?: Date
  },
  dependencies: ProviderTerminalSettlementDependencies =
    defaultTerminalSettlementDependencies
) {
  if (!isTerminalStatus(input.operation.status)) {
    throw new Error("PROVIDER_SETTLEMENT_RETRY_REQUIRES_TERMINAL_OPERATION")
  }
  try {
    await dependencies.settle(input.operation)
  } catch (settlementError) {
    try {
      await dependencies.mark({
        operation: input.operation,
        now: input.now,
      })
    } catch (markerError) {
      throw new ProviderTerminalSettlementError(
        "The provider outcome is terminal, but local settlement and its durable retry marker could not be confirmed.",
        settlementError,
        markerError
      )
    }
    throw new ProviderTerminalSettlementError(
      "The provider outcome is terminal, but local entitlement or order settlement requires a safe retry.",
      settlementError
    )
  }

  try {
    await dependencies.clear(input.operation)
  } catch (clearError) {
    // Settlement itself completed, but callers must still fail closed when
    // the durable retry state cannot be cleared reliably. Replaying this exact
    // local-only handoff remains safe and never charges the provider.
    throw new ProviderTerminalSettlementError(
      "Local settlement completed, but its durable retry state could not be confirmed.",
      clearError
    )
  }
}
