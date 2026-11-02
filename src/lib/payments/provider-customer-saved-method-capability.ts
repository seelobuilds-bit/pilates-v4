import type {
  PaymentProviderCapability,
  PaymentProviderName,
} from "./provider-types"

const CUSTOMER_SAVED_METHOD_CHECKOUT_PROVIDERS = new Set<PaymentProviderName>([
  "STRIPE",
  "REVOLUT",
  "MOLLIE",
  "SQUARE",
  "PAYPAL",
  "SUMUP",
])

export function providerSupportsCustomerSavedMethodCheckout(
  provider: PaymentProviderName
) {
  return CUSTOMER_SAVED_METHOD_CHECKOUT_PROVIDERS.has(provider)
}

const REQUIRED_CUSTOMER_SAVED_METHOD_CAPABILITIES = [
  "EMBEDDED_CHECKOUT",
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
] as const satisfies readonly PaymentProviderCapability[]

export function providerAccountSupportsCustomerSavedMethodCheckout(input: {
  provider: PaymentProviderName
  capabilities: ReadonlyArray<{
    capability: string
    status: string
  }>
}) {
  if (!providerSupportsCustomerSavedMethodCheckout(input.provider)) return false
  const available = new Set(
    input.capabilities
      .filter((entry) => entry.status === "AVAILABLE")
      .map((entry) => entry.capability)
  )
  return REQUIRED_CUSTOMER_SAVED_METHOD_CAPABILITIES.every((capability) =>
    available.has(capability)
  )
}
