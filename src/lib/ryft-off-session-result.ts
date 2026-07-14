import type { ProviderPaymentState } from "./payments/contracts"
import type { RyftPaymentTransaction } from "./ryft/types"

export type RyftOffSessionSettlementState = ProviderPaymentState | "REFUNDED"

type RefundTransactionEvidence = Pick<RyftPaymentTransaction, "type" | "status">

function isCommittedRefundTransaction(transaction: RefundTransactionEvidence) {
  const type = transaction.type?.trim().toLowerCase() || ""
  const status = transaction.status?.trim().toLowerCase() || ""
  return (
    type.includes("refund") &&
    !["failed", "declined", "voided", "canceled", "cancelled"].includes(status)
  )
}

export function resolveRyftOffSessionSettlementState(input: {
  mappedState: ProviderPaymentState
  sessionAmount: number
  refundedAmount?: number
  localRefundCommitted: boolean
  transactions?: readonly RefundTransactionEvidence[]
}) {
  const refundedAmount = input.refundedAmount ?? 0
  if (
    !Number.isSafeInteger(refundedAmount) ||
    refundedAmount < 0 ||
    refundedAmount > input.sessionAmount
  ) {
    throw new Error("Ryft off-session refunded amount is invalid")
  }

  const refundTransactionObserved = Boolean(
    input.transactions?.some(isCommittedRefundTransaction)
  )
  const providerRefundCommitted = refundedAmount > 0 || refundTransactionObserved
  const refundCommitted = input.localRefundCommitted || providerRefundCommitted

  return {
    state: (refundCommitted ? "REFUNDED" : input.mappedState) as RyftOffSessionSettlementState,
    refundedAmount,
    providerRefundCommitted,
    refundTransactionObserved,
    refundCommitted,
  }
}
