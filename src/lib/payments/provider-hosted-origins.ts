import {
  PAYMENT_PROVIDERS,
  type PaymentProviderEnvironment,
  type PaymentProviderName,
} from "./provider-types"

export class ProviderHostedOriginConfigurationError extends Error {
  readonly code = "PAYMENT_PROVIDER_HOSTED_ORIGIN_CONFIGURATION_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "ProviderHostedOriginConfigurationError"
  }
}

type HostedOriginConfiguration = Partial<
  Record<PaymentProviderName, Partial<Record<PaymentProviderEnvironment, readonly string[]>>>
>

const BUILT_IN_HOSTED_ORIGINS: HostedOriginConfiguration = {
  STRIPE: {
    SANDBOX: ["https://checkout.stripe.com"],
    LIVE: ["https://checkout.stripe.com"],
  },
  PAYPAL: {
    SANDBOX: ["https://www.sandbox.paypal.com"],
    LIVE: ["https://www.paypal.com"],
  },
  MOLLIE: {
    SANDBOX: ["https://www.mollie.com"],
    LIVE: ["https://www.mollie.com"],
  },
  REVOLUT: {
    // Revolut's sandbox Merchant API returns checkout_url values on the
    // sandbox-specific host. Keep the live host accepted as well because old
    // sandbox orders and provider rollouts can still return it.
    SANDBOX: [
      "https://sandbox-checkout.revolut.com",
      "https://checkout.revolut.com",
    ],
    LIVE: ["https://checkout.revolut.com"],
  },
  SQUARE: {
    // Square returns sandbox payment links on a different origin from live
    // links. Keep that origin sandbox-only so a live route can never redirect
    // a buyer into Square's test environment.
    SANDBOX: [
      "https://sandbox.square.link",
      "https://square.link",
      "https://checkout.square.site",
    ],
    LIVE: ["https://square.link", "https://checkout.square.site"],
  },
  SUMUP: {
    SANDBOX: ["https://checkout.sumup.com"],
    LIVE: ["https://checkout.sumup.com"],
  },
}

function canonicalOrigin(value: unknown) {
  if (typeof value !== "string" || value.length > 500) {
    throw new ProviderHostedOriginConfigurationError("Hosted checkout origin is invalid")
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new ProviderHostedOriginConfigurationError("Hosted checkout origin is invalid")
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash
  ) {
    throw new ProviderHostedOriginConfigurationError(
      "Hosted checkout allow-list entries must be HTTPS origins without paths"
    )
  }
  return parsed.origin
}

export function parseProviderHostedOriginConfiguration(value: unknown): HostedOriginConfiguration {
  if (value === undefined || value === null || value === "") return {}
  let parsed: unknown = value
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value)
    } catch {
      throw new ProviderHostedOriginConfigurationError(
        "PAYMENT_PROVIDER_HOSTED_ORIGINS_JSON is not valid JSON"
      )
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ProviderHostedOriginConfigurationError(
      "Hosted checkout origin configuration must be an object"
    )
  }
  const result: HostedOriginConfiguration = {}
  for (const [providerKey, environments] of Object.entries(parsed)) {
    if (!PAYMENT_PROVIDERS.includes(providerKey as PaymentProviderName)) {
      throw new ProviderHostedOriginConfigurationError(
        `Unknown hosted checkout provider: ${providerKey}`
      )
    }
    if (!environments || typeof environments !== "object" || Array.isArray(environments)) {
      throw new ProviderHostedOriginConfigurationError(
        `Hosted checkout environments are invalid for ${providerKey}`
      )
    }
    const provider = providerKey as PaymentProviderName
    const configured: Partial<Record<PaymentProviderEnvironment, readonly string[]>> = {}
    for (const [environmentKey, origins] of Object.entries(environments)) {
      if (environmentKey !== "SANDBOX" && environmentKey !== "LIVE") {
        throw new ProviderHostedOriginConfigurationError(
          `Unknown hosted checkout environment: ${environmentKey}`
        )
      }
      if (!Array.isArray(origins) || origins.length === 0 || origins.length > 20) {
        throw new ProviderHostedOriginConfigurationError(
          `Hosted checkout origins are invalid for ${provider}/${environmentKey}`
        )
      }
      configured[environmentKey] = Object.freeze([
        ...new Set(origins.map(canonicalOrigin)),
      ])
    }
    result[provider] = Object.freeze(configured)
  }
  return Object.freeze(result)
}

export function providerHostedOrigins(input: {
  provider: PaymentProviderName
  environment: PaymentProviderEnvironment
  configuration?: unknown
}) {
  const configured = parseProviderHostedOriginConfiguration(
    input.configuration === undefined
      ? process.env.PAYMENT_PROVIDER_HOSTED_ORIGINS_JSON
      : input.configuration
  )
  const origins =
    configured[input.provider]?.[input.environment] ||
    BUILT_IN_HOSTED_ORIGINS[input.provider]?.[input.environment]
  if (!origins?.length) {
    throw new ProviderHostedOriginConfigurationError(
      `No hosted checkout origin allow-list is configured for ${input.provider}/${input.environment}`
    )
  }
  return origins
}
