import type { ProviderPaymentState } from "../payments/contracts"
import type { RyftPaymentSession, RyftPaymentSessionStatus } from "./types"

export function mapRyftPaymentSessionState(
  status: RyftPaymentSessionStatus | string
): ProviderPaymentState {
  switch (status) {
    case "PendingPayment":
      return "PENDING"
    case "PendingAction":
      return "REQUIRES_ACTION"
    case "Processing":
      return "PROCESSING"
    case "Approved":
      return "AUTHORIZED"
    case "Captured":
      return "SUCCEEDED"
    case "Voided":
      return "CANCELED"
    default:
      return "UNKNOWN"
  }
}

export function isRyftPaymentCaptured(
  paymentSession: Pick<RyftPaymentSession, "status">
): boolean {
  return paymentSession.status === "Captured"
}

export function assertRyftPaymentIdentity(
  paymentSession: Pick<RyftPaymentSession, "id" | "amount" | "currency">,
  expected: { id: string; amount: number; currency: string }
): void {
  if (paymentSession.id !== expected.id) {
    throw new Error("Ryft Payment Session id does not match the local payment")
  }
  if (paymentSession.amount !== expected.amount) {
    throw new Error("Ryft Payment Session amount does not match the local payment")
  }
  if (paymentSession.currency.toUpperCase() !== expected.currency.toUpperCase()) {
    throw new Error("Ryft Payment Session currency does not match the local payment")
  }
}
