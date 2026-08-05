import {
  paymentProviderAdapterCapabilityIsExecutable,
  type PaymentProviderAdapter,
} from "./provider-adapter"
import {
  PaymentProviderCapabilityError,
  PaymentProviderConfigurationError,
  parsePaymentProvider,
  type PaymentProviderCapability,
  type PaymentProviderName,
  type ProviderCredentialMode,
} from "./provider-types"

export type ProviderCatalogEntry = {
  provider: PaymentProviderName
  displayName: string
  credentialMode: ProviderCredentialMode
  studioOwnedAccountsOnly: true
  hostedCheckoutFallback: boolean
}

export const PAYMENT_PROVIDER_CATALOG: readonly ProviderCatalogEntry[] = [
  { provider: "STRIPE", displayName: "Stripe", credentialMode: "OAUTH_OR_API_KEY", studioOwnedAccountsOnly: true, hostedCheckoutFallback: true },
  { provider: "RYFT", displayName: "Ryft", credentialMode: "API_KEY", studioOwnedAccountsOnly: true, hostedCheckoutFallback: false },
  { provider: "REVOLUT", displayName: "Revolut Merchant", credentialMode: "API_KEY", studioOwnedAccountsOnly: true, hostedCheckoutFallback: true },
  { provider: "MOLLIE", displayName: "Mollie", credentialMode: "OAUTH_OR_API_KEY", studioOwnedAccountsOnly: true, hostedCheckoutFallback: true },
  { provider: "SQUARE", displayName: "Square", credentialMode: "OAUTH", studioOwnedAccountsOnly: true, hostedCheckoutFallback: true },
  { provider: "PAYPAL_BRAINTREE", displayName: "PayPal / Braintree", credentialMode: "KEY_PAIR", studioOwnedAccountsOnly: true, hostedCheckoutFallback: false },
  { provider: "CHECKOUT_COM", displayName: "Checkout.com", credentialMode: "API_KEY", studioOwnedAccountsOnly: true, hostedCheckoutFallback: true },
  { provider: "ADYEN", displayName: "Adyen", credentialMode: "API_KEY", studioOwnedAccountsOnly: true, hostedCheckoutFallback: false },
  { provider: "WORLDPAY", displayName: "Worldpay", credentialMode: "BASIC", studioOwnedAccountsOnly: true, hostedCheckoutFallback: false },
  { provider: "SUMUP", displayName: "SumUp", credentialMode: "OAUTH_OR_API_KEY", studioOwnedAccountsOnly: true, hostedCheckoutFallback: true },
] as const

const catalogByProvider = new Map(PAYMENT_PROVIDER_CATALOG.map((entry) => [entry.provider, entry]))

export function getProviderCatalogEntry(providerValue: unknown): ProviderCatalogEntry {
  const provider = parsePaymentProvider(providerValue)
  const entry = catalogByProvider.get(provider)
  if (!entry) {
    throw new PaymentProviderConfigurationError(`No provider catalog entry exists for ${provider}`)
  }
  return entry
}

export class PaymentProviderRegistry {
  private readonly adapters = new Map<PaymentProviderName, PaymentProviderAdapter>()

  register(adapter: PaymentProviderAdapter) {
    getProviderCatalogEntry(adapter.provider)
    if (this.adapters.has(adapter.provider)) {
      throw new PaymentProviderConfigurationError(`${adapter.provider} is already registered`)
    }
    this.adapters.set(adapter.provider, adapter)
    return this
  }

  get(providerValue: unknown) {
    const provider = parsePaymentProvider(providerValue)
    const adapter = this.adapters.get(provider)
    if (!adapter) {
      throw new PaymentProviderConfigurationError(`${provider} is not configured on this server`)
    }
    return adapter
  }

  requireCapability(providerValue: unknown, capability: PaymentProviderCapability) {
    const adapter = this.get(providerValue)
    if (
      !adapter.capabilities.has(capability) ||
      !paymentProviderAdapterCapabilityIsExecutable(adapter, capability)
    ) {
      throw new PaymentProviderCapabilityError(adapter.provider, capability)
    }
    return adapter
  }

  configuredProviders() {
    return [...this.adapters.keys()]
  }

  find(providerValue: unknown) {
    const provider = parsePaymentProvider(providerValue)
    return this.adapters.get(provider) || null
  }
}
