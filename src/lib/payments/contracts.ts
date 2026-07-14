import type { PaymentProviderName, PaymentProviderScope } from "./provider"

export interface ProviderMoney {
  amountMinor: number
  currency: string
}

export type ProviderPaymentState =
  | "PENDING"
  | "REQUIRES_ACTION"
  | "PROCESSING"
  | "AUTHORIZED"
  | "SUCCEEDED"
  | "CANCELED"
  | "FAILED"
  | "UNKNOWN"

export interface ProviderCustomerReference extends PaymentProviderScope {
  providerCustomerId: string
}

export interface ProviderPaymentMethodReference extends ProviderCustomerReference {
  providerPaymentMethodId: string
}

export interface ProviderPaymentSession extends PaymentProviderScope, ProviderMoney {
  providerPaymentSessionId: string
  state: ProviderPaymentState
  clientSecret?: string | null
  providerCustomerId?: string | null
  providerPaymentMethodId?: string | null
  raw: unknown
}

export interface CreateProviderPaymentSessionInput extends PaymentProviderScope, ProviderMoney {
  operationKey: string
  customerEmail?: string
  providerCustomerId?: string
  providerPaymentMethodId?: string
  description?: string
  returnUrl?: string
  platformFeeMinor?: number
  metadata?: Record<string, string>
}

export interface CreateProviderRefundInput extends PaymentProviderScope {
  operationKey: string
  providerPaymentSessionId: string
  amountMinor?: number
  reason?: string
  refundPlatformFee?: boolean
}

export interface ProviderRefundResult extends PaymentProviderScope {
  providerPaymentSessionId: string
  providerRefundId: string
  state: ProviderPaymentState
  raw: unknown
}

/**
 * Stable application-facing seam. Provider-specific capabilities can live on
 * their concrete client without leaking into booking and membership domains.
 */
export interface PaymentProviderGateway {
  readonly provider: PaymentProviderName
  createPaymentSession(
    input: CreateProviderPaymentSessionInput
  ): Promise<ProviderPaymentSession>
  retrievePaymentSession(
    scope: PaymentProviderScope,
    providerPaymentSessionId: string
  ): Promise<ProviderPaymentSession>
  createRefund(input: CreateProviderRefundInput): Promise<ProviderRefundResult>
}
