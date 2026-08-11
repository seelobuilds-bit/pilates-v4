import type {
  PaymentProviderCapability,
  PaymentProviderEnvironment,
  PaymentProviderName,
} from "./provider-types"
import { normalizePaymentCurrency } from "./provider-types"
import { paymentProviderCredentialAuthSchemeIsSupported } from "./credential-vault"
import { paymentProviderCatalogAcceptsAuthScheme } from "./provider-registry"

export type PaymentRoutePurpose =
  | "ON_SESSION"
  | "SAVED_METHOD_SETUP"
  | "OFF_SESSION"
  | "PROVIDER_SUBSCRIPTION"
  | "CARD_PRESENT"

export type PaymentRouteCandidate = {
  id: string
  studioId: string
  locationId: string | null
  locationScopeKey: string
  currency: string
  purpose: PaymentRoutePurpose
  environment: PaymentProviderEnvironment
  version: number
  status: "DRAFT" | "ACTIVE" | "RETIRED"
  requiredCapabilities: PaymentProviderCapability[]
  effectiveFrom: Date | null
  effectiveUntil: Date | null
  providerAccount: {
    id: string
    studioId: string
    provider: PaymentProviderName
    environment: PaymentProviderEnvironment
    externalMerchantAccountId: string
    ownership: "STUDIO_OWNED" | "LEGACY_PLATFORM_MANAGED"
    connectionType: "OAUTH" | "API_CREDENTIALS" | "LEGACY_CONNECT"
    status:
      | "DRAFT"
      | "VERIFYING"
      | "ACTION_REQUIRED"
      | "ACTIVE"
      | "RESTRICTED"
      | "REVOKED"
      | "DISABLED"
    acceptsNewPayments: boolean
    defaultCurrency: string | null
    supportedCurrencies: string[]
    credentialVersions: Array<{
      id: string
      authScheme: string
      status: "ACTIVE" | "ROTATING" | "REVOKED" | "EXPIRED" | "HISTORICAL"
      validFrom: Date
      expiresAt: Date | null
      revokedAt: Date | null
    }>
    capabilities: Array<{
      capability: PaymentProviderCapability
      status: "AVAILABLE" | "PENDING" | "RESTRICTED" | "UNAVAILABLE"
    }>
  }
}

export type ResolvedPaymentRoute = {
  routeId: string
  routeVersion: number
  providerAccountId: string
  provider: PaymentProviderName
  externalMerchantAccountId: string
  environment: PaymentProviderEnvironment
  studioId: string
  locationId: string | null
  locationScopeKey: string
  currency: string
  purpose: PaymentRoutePurpose
}

export type PaymentRouteActivationPlan = {
  locationId: string | null
  locationScopeKey: string
  currency: string
  purpose: PaymentRoutePurpose
  environment: PaymentProviderEnvironment
  version: number
  requiredCapabilities: PaymentProviderCapability[]
  retireRouteIds: string[]
}

export type PaymentRouteResolutionErrorCode =
  | "PAYMENT_ROUTE_NOT_FOUND"
  | "PAYMENT_ROUTE_AMBIGUOUS"
  | "PAYMENT_ROUTE_INACTIVE"
  | "PAYMENT_ROUTE_SCOPE_MISMATCH"
  | "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE"
  | "PAYMENT_ROUTE_CAPABILITY_MISSING"
  | "PAYMENT_ROUTE_CURRENCY_UNAVAILABLE"
  | "PAYMENT_ROUTE_PROVIDER_CONFIGURATION_MISSING"

export class PaymentRouteResolutionError extends Error {
  constructor(
    readonly code: PaymentRouteResolutionErrorCode,
    message: string
  ) {
    super(message)
    this.name = "PaymentRouteResolutionError"
  }
}

export function paymentLocationScopeKey(locationId: string | null | undefined) {
  const normalized = typeof locationId === "string" ? locationId.trim() : ""
  return normalized ? `location:${normalized}` : "STUDIO_DEFAULT"
}

export function requiredCapabilitiesForRoutePurpose(
  purpose: PaymentRoutePurpose
): PaymentProviderCapability[] {
  switch (purpose) {
    case "ON_SESSION":
      // The current booking clients request the embedded card-field presentation
      // and retain a hosted redirect only as a provider fallback. Require both at
      // route activation so a stale account capability cannot fail only after the
      // customer reaches the payment step.
      return [
        "PAYMENTS",
        "HOSTED_CHECKOUT",
        "EMBEDDED_CHECKOUT",
        "FULL_REFUNDS",
        "PARTIAL_REFUNDS",
        "WEBHOOKS",
        "PAYMENT_RECONCILIATION",
      ]
    case "SAVED_METHOD_SETUP":
      return ["CUSTOMERS", "SAVED_PAYMENT_METHODS", "WEBHOOKS"]
    case "OFF_SESSION":
      return [
        "PAYMENTS",
        "CUSTOMERS",
        "SAVED_PAYMENT_METHODS",
        "OFF_SESSION_PAYMENTS",
        "FULL_REFUNDS",
        "PARTIAL_REFUNDS",
        "WEBHOOKS",
        "PAYMENT_RECONCILIATION",
      ]
    case "PROVIDER_SUBSCRIPTION":
      return ["PAYMENTS", "CUSTOMERS", "SAVED_PAYMENT_METHODS", "PROVIDER_SUBSCRIPTIONS", "WEBHOOKS"]
    case "CARD_PRESENT":
      return ["PAYMENTS", "TERMINAL", "WEBHOOKS"]
  }
}

export function preparePaymentRouteActivation(input: {
  studioId: string
  locationId?: string | null
  currency: string
  purpose: PaymentRoutePurpose
  environment: PaymentProviderEnvironment
  requestedCapabilities?: PaymentProviderCapability[]
  at?: Date
  providerAccount: PaymentRouteCandidate["providerAccount"]
  existingRoutes: Array<Pick<
    PaymentRouteCandidate,
    "id" | "studioId" | "locationId" | "locationScopeKey" | "currency" | "purpose" | "environment" | "version" | "status"
  >>
}): PaymentRouteActivationPlan {
  const locationId = input.locationId?.trim() || null
  const locationScopeKey = paymentLocationScopeKey(locationId)
  const currency = normalizePaymentCurrency(input.currency)
  const account = input.providerAccount
  const at = input.at || new Date()
  if (
    account.studioId !== input.studioId ||
    account.environment !== input.environment
  ) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_SCOPE_MISMATCH",
      "The payment account does not belong to this studio and environment"
    )
  }
  if (
    account.ownership !== "STUDIO_OWNED" ||
    account.connectionType === "LEGACY_CONNECT" ||
    account.status !== "ACTIVE" ||
    account.acceptsNewPayments !== true ||
    !paymentProviderAccountHasUsableCredential(account, at)
  ) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE",
      "Only a validated studio-owned account can be activated"
    )
  }

  const supportedCurrencies = new Set(
    [account.defaultCurrency, ...account.supportedCurrencies]
      .filter((value): value is string => Boolean(value))
      .map(normalizePaymentCurrency)
  )
  if (!supportedCurrencies.has(currency)) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_CURRENCY_UNAVAILABLE",
      `The payment account is not enabled for ${currency.toUpperCase()}`
    )
  }

  const requiredCapabilities = [...new Set([
    ...requiredCapabilitiesForRoutePurpose(input.purpose),
    ...(input.requestedCapabilities || []),
  ])]
  const availableCapabilities = new Set(
    account.capabilities
      .filter((entry) => entry.status === "AVAILABLE")
      .map((entry) => entry.capability)
  )
  const missing = requiredCapabilities.filter(
    (capability) => !availableCapabilities.has(capability)
  )
  if (missing.length > 0) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_CAPABILITY_MISSING",
      `The payment account is missing: ${missing.join(", ")}`
    )
  }

  const sameKeyRoutes = input.existingRoutes.filter(
    (route) =>
      route.studioId === input.studioId &&
      route.locationId === locationId &&
      route.locationScopeKey === locationScopeKey &&
      normalizePaymentCurrency(route.currency) === currency &&
      route.purpose === input.purpose &&
      route.environment === input.environment
  )
  const version = sameKeyRoutes.reduce((highest, route) => Math.max(highest, route.version), 0) + 1
  return {
    locationId,
    locationScopeKey,
    currency,
    purpose: input.purpose,
    environment: input.environment,
    version,
    requiredCapabilities,
    retireRouteIds: sameKeyRoutes
      .filter((route) => route.status === "ACTIVE")
      .map((route) => route.id),
  }
}

/**
 * New payments must have exactly one current credential. Multiple ACTIVE
 * versions are treated as an unsafe rotation state instead of guessing which
 * secret should receive the transaction.
 */
export function paymentProviderAccountHasUsableCredential(
  account: Pick<
    PaymentRouteCandidate["providerAccount"],
    "provider" | "credentialVersions"
  >,
  at = new Date()
) {
  const active = account.credentialVersions.filter(
    (credential) => credential.status === "ACTIVE"
  )
  if (active.length !== 1) return false
  const credential = active[0]
  return (
    paymentProviderCredentialAuthSchemeIsSupported(
      account.provider,
      credential.authScheme
    ) &&
    paymentProviderCatalogAcceptsAuthScheme(
      account.provider,
      credential.authScheme
    ) &&
    credential.id.length > 0 &&
    credential.validFrom.getTime() <= at.getTime() &&
    credential.revokedAt === null &&
    (!credential.expiresAt || credential.expiresAt.getTime() > at.getTime())
  )
}

function routeIsEffective(route: PaymentRouteCandidate, at: Date) {
  if (route.status !== "ACTIVE") return false
  if (route.effectiveFrom && route.effectiveFrom.getTime() > at.getTime()) return false
  if (route.effectiveUntil && route.effectiveUntil.getTime() <= at.getTime()) return false
  return true
}

/**
 * Read surfaces use this before advertising provider checkout. It deliberately
 * mirrors the fail-closed checks in resolveStrictPaymentRoute without throwing
 * or making a provider/database call.
 */
export function paymentRouteCandidateIsAvailable(
  route: PaymentRouteCandidate,
  at = new Date()
) {
  if (!routeIsEffective(route, at)) return false
  if (route.locationScopeKey !== paymentLocationScopeKey(route.locationId)) return false

  const account = route.providerAccount
  if (
    !account.id ||
    account.studioId !== route.studioId ||
    account.environment !== route.environment ||
    account.ownership !== "STUDIO_OWNED" ||
    account.connectionType === "LEGACY_CONNECT" ||
    account.status !== "ACTIVE" ||
    account.acceptsNewPayments !== true ||
    !paymentProviderAccountHasUsableCredential(account, at)
  ) {
    return false
  }

  const currency = normalizePaymentCurrency(route.currency)
  const supportedCurrencies = new Set(
    [account.defaultCurrency, ...account.supportedCurrencies]
      .filter((value): value is string => Boolean(value))
      .map(normalizePaymentCurrency)
  )
  if (!supportedCurrencies.has(currency)) return false

  const requiredCapabilities = new Set([
    ...requiredCapabilitiesForRoutePurpose(route.purpose),
    ...route.requiredCapabilities,
  ])
  const availableCapabilities = new Set(
    account.capabilities
      .filter((entry) => entry.status === "AVAILABLE")
      .map((entry) => entry.capability)
  )
  return [...requiredCapabilities].every((capability) =>
    availableCapabilities.has(capability)
  )
}

function routeAvailabilityKey(route: PaymentRouteCandidate) {
  return [
    route.studioId,
    route.locationScopeKey,
    normalizePaymentCurrency(route.currency),
    route.purpose,
    route.environment,
  ].join(":")
}

/**
 * Ambiguous duplicate routes are excluded instead of being advertised. The
 * checkout resolver would reject the same state, so customers never see a
 * payment option which cannot actually be resolved.
 */
export function listAvailablePaymentRoutes(
  routes: readonly PaymentRouteCandidate[],
  at = new Date()
) {
  const individuallyAvailable = routes.filter((route) =>
    paymentRouteCandidateIsAvailable(route, at)
  )
  const counts = new Map<string, number>()
  for (const route of individuallyAvailable) {
    const key = routeAvailabilityKey(route)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return individuallyAvailable.filter(
    (route) => counts.get(routeAvailabilityKey(route)) === 1
  )
}

export function resolveStrictPaymentRoute(input: {
  studioId: string
  locationId?: string | null
  currency: string
  purpose: PaymentRoutePurpose
  environment: PaymentProviderEnvironment
  routes: PaymentRouteCandidate[]
  at?: Date
}): ResolvedPaymentRoute {
  const currency = normalizePaymentCurrency(input.currency)
  const locationId = input.locationId?.trim() || null
  const locationScopeKey = paymentLocationScopeKey(locationId)
  const at = input.at || new Date()

  const matchingScope = input.routes.filter(
    (route) =>
      route.studioId === input.studioId &&
      route.locationScopeKey === locationScopeKey &&
      route.locationId === locationId &&
      normalizePaymentCurrency(route.currency) === currency &&
      route.purpose === input.purpose &&
      route.environment === input.environment
  )

  if (matchingScope.length === 0) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_NOT_FOUND",
      `No payment account is configured for ${locationScopeKey}, ${currency.toUpperCase()}, and ${input.purpose}`
    )
  }

  const effective = matchingScope.filter((route) => routeIsEffective(route, at))
  if (effective.length === 0) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_INACTIVE",
      `The payment route for ${locationScopeKey} is not active`
    )
  }
  if (effective.length > 1) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_AMBIGUOUS",
      `More than one active payment route exists for ${locationScopeKey}`
    )
  }

  const route = effective[0]
  const account = route.providerAccount
  if (
    account.id.length === 0 ||
    account.studioId !== input.studioId ||
    account.environment !== input.environment
  ) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_SCOPE_MISMATCH",
      "The selected payment account does not belong to this studio and environment"
    )
  }

  if (
    account.ownership !== "STUDIO_OWNED" ||
    account.connectionType === "LEGACY_CONNECT" ||
    account.status !== "ACTIVE" ||
    account.acceptsNewPayments !== true ||
    !paymentProviderAccountHasUsableCredential(account, at)
  ) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE",
      "The selected studio-owned payment account is not available for new payments"
    )
  }

  const supportedCurrencies = new Set(
    [account.defaultCurrency, ...account.supportedCurrencies]
      .filter((value): value is string => Boolean(value))
      .map(normalizePaymentCurrency)
  )
  if (!supportedCurrencies.has(currency)) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_CURRENCY_UNAVAILABLE",
      `The selected payment account is not enabled for ${currency.toUpperCase()}`
    )
  }

  const availableCapabilities = new Set(
    account.capabilities
      .filter((entry) => entry.status === "AVAILABLE")
      .map((entry) => entry.capability)
  )
  const requiredCapabilities = new Set([
    ...requiredCapabilitiesForRoutePurpose(input.purpose),
    ...route.requiredCapabilities,
  ])
  const missing = [...requiredCapabilities].filter(
    (capability) => !availableCapabilities.has(capability)
  )
  if (missing.length > 0) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_CAPABILITY_MISSING",
      `The selected payment account is missing: ${missing.join(", ")}`
    )
  }

  return {
    routeId: route.id,
    routeVersion: route.version,
    providerAccountId: account.id,
    provider: account.provider,
    externalMerchantAccountId: account.externalMerchantAccountId,
    environment: account.environment,
    studioId: input.studioId,
    locationId,
    locationScopeKey,
    currency,
    purpose: input.purpose,
  }
}
