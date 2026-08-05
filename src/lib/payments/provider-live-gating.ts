import { PAYMENT_PROVIDERS, type PaymentProviderName } from "./provider-types"

export const PAYMENT_LIVE_PROVIDER_ALLOWLIST_ENV =
  "PAYMENT_LIVE_PROVIDER_ALLOWLIST" as const

/**
 * Live provider enablement is deliberately server-controlled and defaults to
 * deny. Sandbox accounts remain available for integration testing. Existing
 * live routes and pinned operations are not interrupted by this creation/
 * activation gate.
 */
export function livePaymentProviderAllowlist(
  configured = process.env[PAYMENT_LIVE_PROVIDER_ALLOWLIST_ENV]
) {
  const known = new Set<string>(PAYMENT_PROVIDERS)
  return new Set<PaymentProviderName>(
    (configured || "")
      .split(",")
      .map((value) => value.trim().toUpperCase())
      .filter((value): value is PaymentProviderName => known.has(value))
  )
}

export function isLivePaymentProviderEnabled(
  provider: PaymentProviderName,
  configured = process.env[PAYMENT_LIVE_PROVIDER_ALLOWLIST_ENV]
) {
  return livePaymentProviderAllowlist(configured).has(provider)
}
