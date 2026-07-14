import { Prisma } from "@prisma/client"
import { normalizeCurrencyCode } from "./currency-minor-units"
import { resolvePaymentProviderForStudio } from "./payments/config"
import { PAYMENT_PROVIDER_RYFT } from "./payments/provider"
import {
  resolveRyftPaymentAccountRoute,
  type RyftPaymentAccountRoute,
} from "./ryft-payment-routing"
import {
  resolveStripePaymentRoute,
  type StripePaymentRoute,
} from "./stripe-payment-processor"
import { resolveStripeAccountFromStudio } from "./studio-stripe-accounts"

export const storePaymentRoutingStudioSelect = {
  id: true,
  subdomain: true,
  paymentProvider: true,
  country: true,
  stripeAccountId: true,
  stripeChargesEnabled: true,
  stripePayoutsEnabled: true,
  stripeOnboardingComplete: true,
  stripeCurrency: true,
  backupStripeEnabled: true,
  multiStripeAccountsAllowed: true,
  multiStripeAccountsEnabled: true,
  stripeAccounts: {
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      label: true,
      stripeAccountId: true,
      currency: true,
      locationId: true,
      isDefault: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      onboardingComplete: true,
      disabledAt: true,
      status: true,
    },
  },
  paymentAccounts: {
    where: { provider: PAYMENT_PROVIDER_RYFT },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    select: {
      currency: true,
      isDefault: true,
      status: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      onboardingComplete: true,
      disabledAt: true,
    },
  },
} satisfies Prisma.StudioSelect

export type StorePaymentRoutingStudio = Prisma.StudioGetPayload<{
  select: typeof storePaymentRoutingStudioSelect
}>

export type StorePaymentRouteSummary = {
  provider: "STRIPE" | "RYFT"
  accountScopeId: string | null
  accountLabel: string
  currency: string
  chargesEnabled: boolean
  requestedLocationId: string | null
  routedLocationId: string | null
}

export type ResolvedStorePaymentRoute = {
  provider: "STRIPE" | "RYFT"
  summary: StorePaymentRouteSummary
  ryftRoute: RyftPaymentAccountRoute | null
  stripeRoute: StripePaymentRoute | null
}

export type StorePaymentRouteExpectation = Pick<
  StorePaymentRouteSummary,
  | "provider"
  | "accountScopeId"
  | "currency"
  | "chargesEnabled"
  | "requestedLocationId"
  | "routedLocationId"
>

export class StorePaymentRouteExpectationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StorePaymentRouteExpectationError"
  }
}

function nullableTrimmedString(value: unknown, field: string) {
  if (value === null) return null
  if (typeof value !== "string" || !value.trim()) {
    throw new StorePaymentRouteExpectationError(`paymentRoute.${field} is invalid`)
  }
  return value.trim()
}

export function parseStorePaymentRouteExpectation(
  value: unknown
): StorePaymentRouteExpectation | null {
  if (value === null || value === undefined) return null
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new StorePaymentRouteExpectationError("paymentRoute is invalid")
  }

  const record = value as Record<string, unknown>
  const provider = String(record.provider || "").trim().toUpperCase()
  if (provider !== "STRIPE" && provider !== "RYFT") {
    throw new StorePaymentRouteExpectationError("paymentRoute.provider is invalid")
  }
  if (typeof record.currency !== "string" || !record.currency.trim()) {
    throw new StorePaymentRouteExpectationError("paymentRoute.currency is invalid")
  }
  if (typeof record.chargesEnabled !== "boolean") {
    throw new StorePaymentRouteExpectationError("paymentRoute.chargesEnabled is invalid")
  }

  return {
    provider,
    accountScopeId: nullableTrimmedString(record.accountScopeId, "accountScopeId"),
    currency: normalizeCurrencyCode(record.currency),
    chargesEnabled: record.chargesEnabled,
    requestedLocationId: nullableTrimmedString(
      record.requestedLocationId,
      "requestedLocationId"
    ),
    routedLocationId: nullableTrimmedString(record.routedLocationId, "routedLocationId"),
  }
}

export function storePaymentRouteMatchesExpectation(
  route: StorePaymentRouteSummary,
  expectation: StorePaymentRouteExpectation
) {
  return (
    route.provider === expectation.provider &&
    route.accountScopeId === expectation.accountScopeId &&
    normalizeCurrencyCode(route.currency) === normalizeCurrencyCode(expectation.currency) &&
    route.chargesEnabled === expectation.chargesEnabled &&
    route.requestedLocationId === expectation.requestedLocationId &&
    route.routedLocationId === expectation.routedLocationId
  )
}

export async function resolveStorePaymentRoute(
  studio: StorePaymentRoutingStudio,
  input: { locationId?: string | null } = {}
): Promise<ResolvedStorePaymentRoute> {
  const requestedLocationId = input.locationId || null
  const provider = resolvePaymentProviderForStudio(studio)

  if (provider === PAYMENT_PROVIDER_RYFT) {
    const ryftRoute = await resolveRyftPaymentAccountRoute({
      studioId: studio.id,
      locationId: requestedLocationId,
    })
    return {
      provider,
      summary: {
        provider,
        accountScopeId: ryftRoute.accountScopeId,
        accountLabel: ryftRoute.label,
        currency: normalizeCurrencyCode(ryftRoute.currency),
        chargesEnabled: true,
        requestedLocationId,
        routedLocationId: ryftRoute.locationId,
      },
      ryftRoute,
      stripeRoute: null,
    }
  }

  const options = {
    locationId: requestedLocationId,
    currency: studio.stripeCurrency,
  }
  const stripeRoute = resolveStripePaymentRoute(studio, options)
  const stripeAccount = resolveStripeAccountFromStudio(studio, options)
  return {
    provider,
    summary: {
      provider,
      accountScopeId: stripeRoute.accountScopeId,
      accountLabel: stripeRoute.label,
      currency: normalizeCurrencyCode(stripeRoute.currency),
      chargesEnabled: Boolean(stripeRoute.accountScopeId && stripeRoute.chargesEnabled),
      requestedLocationId,
      routedLocationId: stripeAccount.locationId,
    },
    ryftRoute: null,
    stripeRoute,
  }
}

export async function tryResolveStorePaymentRoute(
  studio: StorePaymentRoutingStudio,
  input: { locationId?: string | null } = {}
) {
  try {
    return {
      route: await resolveStorePaymentRoute(studio, input),
      error: null,
    }
  } catch (error) {
    return {
      route: null,
      error: error instanceof Error ? error.message : "Payment account is not ready",
    }
  }
}

export function resolveConfiguredStoreCurrency(studio: StorePaymentRoutingStudio) {
  if (studio.paymentProvider === PAYMENT_PROVIDER_RYFT) {
    const accounts = studio.paymentAccounts.filter(
      (account) => account.disabledAt === null && account.status !== "DISABLED"
    )
    const isReady = (account: (typeof accounts)[number]) =>
      account.status === "ACTIVE" &&
      account.chargesEnabled &&
      account.payoutsEnabled &&
      account.onboardingComplete
    const account =
      accounts.find((candidate) => candidate.isDefault && isReady(candidate)) ||
      accounts.find(isReady) ||
      accounts.find((candidate) => candidate.isDefault) ||
      accounts[0]
    return normalizeCurrencyCode(
      account?.currency ||
        (studio.country === "IE" ? "eur" : studio.country === "US" ? "usd" : "gbp")
    )
  }

  return normalizeCurrencyCode(studio.stripeCurrency || "usd")
}
