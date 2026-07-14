export const PAYMENT_PROVIDER_STRIPE = "STRIPE" as const
export const PAYMENT_PROVIDER_RYFT = "RYFT" as const

export const PAYMENT_PROVIDERS = [
  PAYMENT_PROVIDER_STRIPE,
  PAYMENT_PROVIDER_RYFT,
] as const

export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number]

/**
 * Provider-owned objects created on the platform account still need an
 * explicit scope so uniqueness and idempotency never rely on NULL semantics.
 */
export const PAYMENT_PLATFORM_ACCOUNT_SCOPE = "platform" as const

export class PaymentProviderConfigurationError extends Error {
  readonly code = "PAYMENT_PROVIDER_CONFIGURATION_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "PaymentProviderConfigurationError"
  }
}

export function isPaymentProvider(value: unknown): value is PaymentProviderName {
  return value === PAYMENT_PROVIDER_STRIPE || value === PAYMENT_PROVIDER_RYFT
}

/**
 * Parsing is deliberately strict. A misspelled or future provider must never
 * be interpreted as Stripe (or any other charge-capable fallback).
 */
export function parsePaymentProvider(
  value: unknown,
  fieldName = "payment provider"
): PaymentProviderName {
  if (!isPaymentProvider(value)) {
    throw new PaymentProviderConfigurationError(
      `Unsupported ${fieldName}: ${String(value)}`
    )
  }
  return value
}

export function normalizePaymentAccountScope(
  value: unknown,
  fieldName = "payment account scope"
): string {
  if (typeof value !== "string") {
    throw new PaymentProviderConfigurationError(`${fieldName} must be a string`)
  }

  const normalized = value.trim()
  if (!normalized) {
    throw new PaymentProviderConfigurationError(`${fieldName} cannot be empty`)
  }
  if (normalized.length > 200) {
    throw new PaymentProviderConfigurationError(
      `${fieldName} cannot exceed 200 characters`
    )
  }
  if (/\p{Cc}/u.test(normalized)) {
    throw new PaymentProviderConfigurationError(
      `${fieldName} cannot contain control characters`
    )
  }

  return normalized
}

export interface PaymentProviderScope {
  provider: PaymentProviderName
  accountScopeId: string
}

export function createPaymentProviderScope(input: {
  provider: unknown
  accountScopeId?: unknown
}): PaymentProviderScope {
  return {
    provider: parsePaymentProvider(input.provider),
    accountScopeId: normalizePaymentAccountScope(
      input.accountScopeId ?? PAYMENT_PLATFORM_ACCOUNT_SCOPE
    ),
  }
}

export function paymentProviderScopeKey(scope: PaymentProviderScope): string {
  const normalized = createPaymentProviderScope(scope)
  return `${normalized.provider}:${normalized.accountScopeId}`
}
