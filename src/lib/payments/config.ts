import {
  PAYMENT_PROVIDER_RYFT,
  PaymentProviderConfigurationError,
  type PaymentProviderName,
  parsePaymentProvider,
} from "./provider"

type PaymentEnvironment = Record<string, string | undefined>

export interface PaymentProviderRolloutConfig {
  defaultProvider: PaymentProviderName
  ryftEnabled: boolean
  /**
   * Allows an operator to deliberately route future payments back to Stripe.
   * This never changes the provider recorded on existing payments, refunds or
   * recurring agreements.
   */
  stripeEmergencyFallbackEnabled?: boolean
  ryftStudioIds: ReadonlySet<string>
  ryftStudioSubdomains: ReadonlySet<string>
}

export interface PaymentProviderStudioSelector {
  id: string
  subdomain?: string | null
  paymentProvider: string | null
}

function parseBoolean(value: string | undefined, name: string, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback
  if (value === "true" || value === "1") return true
  if (value === "false" || value === "0") return false
  throw new PaymentProviderConfigurationError(`${name} must be true or false`)
}

function parseSet(value: string | undefined, transform?: (value: string) => string) {
  const values = (value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => (transform ? transform(item) : item))
  return new Set(values)
}

export function getPaymentProviderRolloutConfig(
  env: PaymentEnvironment = process.env
): PaymentProviderRolloutConfig {
  const defaultProvider = parsePaymentProvider(
    (env.PAYMENT_PROVIDER_DEFAULT || PAYMENT_PROVIDER_RYFT).trim().toUpperCase(),
    "PAYMENT_PROVIDER_DEFAULT"
  )

  return {
    defaultProvider,
    ryftEnabled: parseBoolean(env.RYFT_ENABLED, "RYFT_ENABLED", false),
    stripeEmergencyFallbackEnabled: parseBoolean(
      env.STRIPE_EMERGENCY_FALLBACK_ENABLED,
      "STRIPE_EMERGENCY_FALLBACK_ENABLED",
      false
    ),
    ryftStudioIds: parseSet(env.RYFT_STUDIO_IDS),
    ryftStudioSubdomains: parseSet(env.RYFT_STUDIO_SUBDOMAINS, (value) =>
      value.toLowerCase()
    ),
  }
}

/**
 * Ryft is the primary provider whenever it is enabled. The configured default
 * remains useful for deliberately running the application without Ryft, but a
 * stale PAYMENT_PROVIDER_DEFAULT=STRIPE cannot silently keep newly-created
 * studios on Stripe after Ryft has been enabled.
 */
export function resolveDefaultPaymentProviderForNewStudio(
  config: PaymentProviderRolloutConfig = getPaymentProviderRolloutConfig()
): PaymentProviderName {
  return config.ryftEnabled ? PAYMENT_PROVIDER_RYFT : config.defaultProvider
}

export function isStripeEmergencyFallbackEnabled(
  config: PaymentProviderRolloutConfig = getPaymentProviderRolloutConfig()
): boolean {
  return config.stripeEmergencyFallbackEnabled === true
}

function isInRyftRollout(
  studio: PaymentProviderStudioSelector,
  config: PaymentProviderRolloutConfig
): boolean {
  const hasAllowList =
    config.ryftStudioIds.size > 0 || config.ryftStudioSubdomains.size > 0
  if (!hasAllowList) return true

  return (
    config.ryftStudioIds.has(studio.id) ||
    (typeof studio.subdomain === "string" &&
      config.ryftStudioSubdomains.has(studio.subdomain.trim().toLowerCase()))
  )
}

/**
 * Resolve exactly one provider. If Ryft is selected but not ready for this
 * studio, throw and stop the payment instead of silently charging Stripe.
 */
export function resolvePaymentProviderForStudio(
  studio: PaymentProviderStudioSelector,
  config: PaymentProviderRolloutConfig = getPaymentProviderRolloutConfig()
): PaymentProviderName {
  // A persisted studio selection is a financial routing decision. Missing or
  // malformed data must fail closed instead of inheriting a potentially
  // charge-capable provider from process configuration.
  const selected = parsePaymentProvider(
    studio.paymentProvider,
    "studio payment provider"
  )

  if (selected === PAYMENT_PROVIDER_RYFT) {
    if (!config.ryftEnabled) {
      throw new PaymentProviderConfigurationError(
        `Studio ${studio.id} selects RYFT but RYFT_ENABLED is false`
      )
    }
    if (!isInRyftRollout(studio, config)) {
      throw new PaymentProviderConfigurationError(
        `Studio ${studio.id} selects RYFT but is outside the Ryft rollout allow-list`
      )
    }
  }

  return selected
}

export function isRyftSelectedForStudio(
  studio: PaymentProviderStudioSelector,
  config?: PaymentProviderRolloutConfig
): boolean {
  return resolvePaymentProviderForStudio(studio, config) === PAYMENT_PROVIDER_RYFT
}
