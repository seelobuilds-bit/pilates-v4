import type { PaymentRoutePurpose } from "./payment-routing"
import { legacyStudioStripeInfrastructureEnabled } from "./legacy-studio-stripe-infrastructure"
import { normalizePaymentCurrency } from "./provider-types"

export class ProviderRouteCutoverError extends Error {
  constructor(
    readonly code:
      | "PROVIDER_ROUTE_PURPOSE_MISSING"
      | "PROVIDER_ROUTE_CURRENCY_AMBIGUOUS"
      | "PROVIDER_ROUTE_CURRENCY_MISMATCH",
    message: string
  ) {
    super(message)
    this.name = "ProviderRouteCutoverError"
  }
}

/**
 * What a member or studio reads when online payments aren't set up for this place.
 * The technical message and code stay in the logs.
 */
export const PAYMENT_SETUP_PUBLIC_MESSAGE =
  "Online payment isn't set up for this location yet, so nothing was charged. Please contact the studio, or pay in person."

export function providerRouteCutoverPublicMessage(error: ProviderRouteCutoverError) {
  console.warn("[payments] payment route not ready", { code: error.code, message: error.message })
  return PAYMENT_SETUP_PUBLIC_MESSAGE
}

export function providerRouteCutoverDecision(input: {
  configuredRoutes: ReadonlyArray<{
    purpose: PaymentRoutePurpose
    currency: string
  }>
  requiredPurpose: PaymentRoutePurpose
  preferredCurrency: string
  emergencyBackupRequested?: boolean
}) {
  const preferredCurrency = normalizePaymentCurrency(input.preferredCurrency)
  // The HQ emergency switch intentionally sits above studio-owned routes for
  // new attempts. Historical and already-pinned operations remain owned by
  // their original processor and do not use this cutover decision.
  if (input.emergencyBackupRequested) {
    return {
      useProviderLayer: false as const,
      currency: preferredCurrency,
    }
  }
  if (input.configuredRoutes.length === 0) {
    if (!legacyStudioStripeInfrastructureEnabled()) {
      throw new ProviderRouteCutoverError(
        "PROVIDER_ROUTE_PURPOSE_MISSING",
        `This location has no active ${input.requiredPurpose} payment processor route`
      )
    }
    return {
      useProviderLayer: false as const,
      currency: preferredCurrency,
    }
  }
  const purposeRoutes = input.configuredRoutes.filter(
    (route) => route.purpose === input.requiredPurpose
  )
  if (purposeRoutes.length === 0) {
    throw new ProviderRouteCutoverError(
      "PROVIDER_ROUTE_PURPOSE_MISSING",
      `This location uses provider-neutral payments but has no ${input.requiredPurpose} route`
    )
  }
  const currencies = [...new Set(
    purposeRoutes.map((route) => normalizePaymentCurrency(route.currency))
  )]
  if (!currencies.includes(preferredCurrency)) {
    throw new ProviderRouteCutoverError(
      currencies.length > 1
        ? "PROVIDER_ROUTE_CURRENCY_AMBIGUOUS"
        : "PROVIDER_ROUTE_CURRENCY_MISMATCH",
      currencies.length > 1
        ? `No payment route matches the authoritative ${preferredCurrency.toUpperCase()} price currency for this location`
        : `The payment route currency does not match the authoritative ${preferredCurrency.toUpperCase()} price currency`
    )
  }
  return {
    useProviderLayer: true as const,
    currency: preferredCurrency,
  }
}
