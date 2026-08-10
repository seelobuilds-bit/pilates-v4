import type { PaymentProviderName } from "./provider-types"

/**
 * The processor returned an explicit client-side rejection and therefore did
 * not accept the payment write. This is deliberately different from a
 * timeout, connection loss, 409, rate limit, or server error, where the write
 * might still have reached the processor and must remain outcome-unknown.
 */
export class DefinitiveProviderPaymentFailure extends Error {
  constructor(
    readonly provider: PaymentProviderName,
    readonly failureCode: string | null,
    message: string,
    readonly providerRequestId: string | null = null
  ) {
    super(message)
    this.name = "DefinitiveProviderPaymentFailure"
  }
}

export function isDefinitiveProviderPaymentFailure(
  error: unknown
): error is DefinitiveProviderPaymentFailure {
  return error instanceof DefinitiveProviderPaymentFailure
}

/**
 * The adapter proved that no new refund write was sent. This is used for
 * provider-side preflight conflicts such as a payment that was already
 * refunded outside CURRENT. Treating it as outcome-unknown would strand a
 * known-safe failed attempt and encourage unsafe retries.
 */
export class DefinitiveProviderRefundFailure extends Error {
  constructor(
    readonly provider: PaymentProviderName,
    readonly failureCode: string,
    message: string
  ) {
    super(message)
    this.name = "DefinitiveProviderRefundFailure"
  }
}

export function isDefinitiveProviderRefundFailure(
  error: unknown
): error is DefinitiveProviderRefundFailure {
  return error instanceof DefinitiveProviderRefundFailure
}
