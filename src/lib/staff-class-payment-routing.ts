import { normalizeCurrencyCode } from "./currency-minor-units"
import {
  resolvePaymentProviderForStudio,
  type PaymentProviderStudioSelector,
} from "./payments/config"
import { PAYMENT_PROVIDER_RYFT, type PaymentProviderName } from "./payments/provider"
import { resolveRyftPaymentAccountRoute } from "./ryft-payment-routing"
import {
  resolveStripeCurrencyFromStudio,
  type StudioStripeRoutingSource,
} from "./studio-stripe-accounts"

export type StaffClassPaymentRoutingStudio = PaymentProviderStudioSelector &
  StudioStripeRoutingSource

export type StaffClassPaymentRouteSummary = {
  provider: PaymentProviderName
  currency: string
}

/**
 * Resolve the currency staff must preview and approve for a saved-card class
 * booking. Ryft uses the same ready account selection as the eventual
 * off-session charge; Stripe retains its existing location/currency behavior.
 */
export async function resolveStaffClassPaymentRoute(
  studio: StaffClassPaymentRoutingStudio,
  input: { locationId?: string | null }
): Promise<StaffClassPaymentRouteSummary> {
  const provider = resolvePaymentProviderForStudio(studio)
  if (provider === PAYMENT_PROVIDER_RYFT) {
    const route = await resolveRyftPaymentAccountRoute({
      studioId: studio.id,
      locationId: input.locationId,
    })
    return { provider, currency: route.currency }
  }

  return {
    provider,
    currency: normalizeCurrencyCode(
      resolveStripeCurrencyFromStudio(studio, {
        locationId: input.locationId,
        currency: studio.stripeCurrency,
      })
    ),
  }
}
