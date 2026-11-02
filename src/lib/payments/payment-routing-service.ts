import { Prisma, type PaymentProviderEnvironment as PrismaPaymentProviderEnvironment, type PaymentRoutePurpose as PrismaPaymentRoutePurpose } from "@prisma/client"
import { db } from "@/lib/db"
import {
  PaymentRouteResolutionError,
  paymentLocationScopeKey,
  paymentProviderAccountHasUsableCredential,
  preparePaymentRouteActivation,
  requiredCapabilitiesForRoutePurpose,
  resolveStrictPaymentRoute,
  type PaymentRouteCandidate,
  type PaymentRoutePurpose,
} from "./payment-routing"
import {
  PAYMENT_PROVIDER_CAPABILITIES,
  type PaymentProviderCapability,
  type PaymentProviderEnvironment,
} from "./provider-types"
import { isLivePaymentProviderEnabled } from "./provider-live-gating"
import {
  providerHostedOrigins,
  ProviderHostedOriginConfigurationError,
} from "./provider-hosted-origins"
import {
  paymentProviderAdapterCapabilityIsExecutable,
  paymentProviderAdapterSupportsManagedSubscriptionLifecycle,
  paymentProviderAdapterSupportsSavedMethodSetup,
} from "./provider-adapter"

export const PAYMENT_ROUTE_PURPOSES: readonly PaymentRoutePurpose[] = [
  "ON_SESSION",
  "SAVED_METHOD_SETUP",
  "OFF_SESSION",
  "PROVIDER_SUBSCRIPTION",
  "CARD_PRESENT",
]

/**
 * Historical provider-subscription and card-present routes remain readable so
 * they can be reconciled and retired. CURRENT does not create either route
 * type for the retained provider-neutral checkout and recurring-billing
 * system.
 */
export const ACTIVATABLE_PAYMENT_ROUTE_PURPOSES: readonly PaymentRoutePurpose[] = [
  "ON_SESSION",
  "SAVED_METHOD_SETUP",
  "OFF_SESSION",
]

/**
 * Studio owners choose one account for a location/currency. These technical
 * routes are always written together so checkout, card storage, and rebilling
 * cannot drift onto different processor accounts.
 */
export const STUDIO_PAYMENT_ACCOUNT_ROUTE_PURPOSES = [
  "ON_SESSION",
  "SAVED_METHOD_SETUP",
  "OFF_SESSION",
] as const satisfies readonly PaymentRoutePurpose[]

export const PAYMENT_ROUTE_CANDIDATE_INCLUDE = {
  providerAccount: {
    include: {
      capabilities: {
        select: { capability: true, status: true },
      },
      credentialVersions: {
        where: { status: "ACTIVE" },
        select: {
          id: true,
          authScheme: true,
          status: true,
          validFrom: true,
          expiresAt: true,
          revokedAt: true,
        },
      },
    },
  },
} satisfies Prisma.PaymentRouteInclude

type PaymentRouteCandidateRecord = Prisma.PaymentRouteGetPayload<{
  include: typeof PAYMENT_ROUTE_CANDIDATE_INCLUDE
}>

export function parsePaymentRoutePurpose(value: unknown): PaymentRoutePurpose {
  if (
    typeof value !== "string" ||
    !ACTIVATABLE_PAYMENT_ROUTE_PURPOSES.includes(value as PaymentRoutePurpose)
  ) {
    throw new PaymentRouteResolutionError("PAYMENT_ROUTE_SCOPE_MISMATCH", "Payment route purpose is invalid")
  }
  return value as PaymentRoutePurpose
}

export function assertActivatablePaymentRoutePurpose(
  purpose: PaymentRoutePurpose
) {
  if (!ACTIVATABLE_PAYMENT_ROUTE_PURPOSES.includes(purpose)) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_SCOPE_MISMATCH",
      "New processor-managed subscription and card-present routes are not supported"
    )
  }
}

export function parsePaymentProviderEnvironment(value: unknown): PaymentProviderEnvironment {
  if (value !== "SANDBOX" && value !== "LIVE") {
    throw new PaymentRouteResolutionError("PAYMENT_ROUTE_SCOPE_MISMATCH", "Payment environment is invalid")
  }
  return value
}

export function assertPaymentRouteRuntimeEnvironment(input: {
  requested: PaymentProviderEnvironment
  runtime: PaymentProviderEnvironment
}) {
  if (input.requested !== input.runtime) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_SCOPE_MISMATCH",
      `Cannot activate a ${input.requested.toLowerCase()} route while the server is running in ${input.runtime.toLowerCase()} mode`
    )
  }
}

export function parseRequestedPaymentCapabilities(value: unknown): PaymentProviderCapability[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    throw new PaymentRouteResolutionError("PAYMENT_ROUTE_CAPABILITY_MISSING", "Required capabilities must be an array")
  }
  const capabilities = value.map((item) => {
    if (
      typeof item !== "string" ||
      !PAYMENT_PROVIDER_CAPABILITIES.includes(item as PaymentProviderCapability)
    ) {
      throw new PaymentRouteResolutionError(
        "PAYMENT_ROUTE_CAPABILITY_MISSING",
        `Unsupported required capability: ${String(item)}`
      )
    }
    return item as PaymentProviderCapability
  })
  return [...new Set(capabilities)]
}

export function toPaymentRouteCandidate(route: PaymentRouteCandidateRecord): PaymentRouteCandidate {
  return {
    id: route.id,
    studioId: route.studioId,
    locationId: route.locationId,
    locationScopeKey: route.locationScopeKey,
    currency: route.currency,
    purpose: route.purpose,
    environment: route.environment,
    version: route.version,
    status: route.status,
    requiredCapabilities: route.requiredCapabilities,
    effectiveFrom: route.effectiveFrom,
    effectiveUntil: route.effectiveUntil,
    providerAccount: {
      id: route.providerAccount.id,
      studioId: route.providerAccount.studioId,
      provider: route.providerAccount.provider,
      environment: route.providerAccount.environment,
      externalMerchantAccountId: route.providerAccount.externalMerchantAccountId,
      ownership: route.providerAccount.ownership,
      connectionType: route.providerAccount.connectionType,
      status: route.providerAccount.status,
      acceptsNewPayments: route.providerAccount.acceptsNewPayments,
      defaultCurrency: route.providerAccount.defaultCurrency,
      supportedCurrencies: route.providerAccount.supportedCurrencies,
      credentialVersions: route.providerAccount.credentialVersions,
      capabilities: route.providerAccount.capabilities,
    },
  }
}

function loadRouteCandidates(input: {
  studioId: string
  locationId: string | null
  currency: string
  purpose: PrismaPaymentRoutePurpose
  environment: PrismaPaymentProviderEnvironment
}) {
  return db.paymentRoute.findMany({
    where: {
      studioId: input.studioId,
      locationId: input.locationId,
      locationScopeKey: paymentLocationScopeKey(input.locationId),
      currency: input.currency.toLowerCase(),
      purpose: input.purpose,
      environment: input.environment,
    },
    include: PAYMENT_ROUTE_CANDIDATE_INCLUDE,
    orderBy: { version: "desc" },
  })
}

export async function resolvePaymentRouteFromDatabase(input: {
  studioId: string
  locationId?: string | null
  currency: string
  purpose: PaymentRoutePurpose
  environment: PaymentProviderEnvironment
  at?: Date
}) {
  const locationId = input.locationId?.trim() || null
  const routes = await loadRouteCandidates({
    studioId: input.studioId,
    locationId,
    currency: input.currency,
    purpose: input.purpose,
    environment: input.environment,
  })
  return resolveStrictPaymentRoute({
    ...input,
    locationId,
    routes: routes.map(toPaymentRouteCandidate),
  })
}

/**
 * False when the location takes one-off payments only (an ON_SESSION route
 * with no current renewal route). Any unretired renewal route, even a broken
 * one, counts as configured so recurring checkout fails closed on it instead
 * of quietly selling a non-renewing membership.
 */
export async function paymentRouteRenewalsConfigured(input: {
  studioId: string
  locationId?: string | null
  currency: string
  environment: PaymentProviderEnvironment
}) {
  const locationId = input.locationId?.trim() || null
  const count = await db.paymentRoute.count({
    where: {
      studioId: input.studioId,
      locationId,
      locationScopeKey: paymentLocationScopeKey(locationId),
      currency: input.currency.toLowerCase(),
      purpose: { in: ["SAVED_METHOD_SETUP", "OFF_SESSION"] },
      environment: input.environment,
      status: { not: "RETIRED" },
    },
  })
  return count > 0
}

function routeLockKey(input: {
  studioId: string
  environment: PaymentProviderEnvironment
  locationScopeKey: string
  currency: string
  purpose: PaymentRoutePurpose
}) {
  return [input.studioId, input.environment, input.locationScopeKey, input.currency, input.purpose].join(":")
}

type StudioPaymentRouteActivationInput = {
  studioId: string
  userId: string
  providerAccountId: string
  locationId?: string | null
  currency: string
  environment: PaymentProviderEnvironment
}

async function activateStudioPaymentRoutes(input: StudioPaymentRouteActivationInput & {
  purposes: readonly PaymentRoutePurpose[]
  requiredCapabilitiesByPurpose?: Partial<Record<PaymentRoutePurpose, PaymentProviderCapability[]>>
}) {
  const purposes = [...new Set(input.purposes)]
  if (purposes.length === 0) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_SCOPE_MISMATCH",
      "At least one payment route purpose is required"
    )
  }
  purposes.forEach(assertActivatablePaymentRoutePurpose)
  const locationId = input.locationId?.trim() || null
  const locationScopeKey = paymentLocationScopeKey(locationId)
  const currency = input.currency.trim().toLowerCase()
  const now = new Date()

  return db.$transaction(async (tx) => {
    for (const purpose of purposes) {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${routeLockKey({
          studioId: input.studioId,
          environment: input.environment,
          locationScopeKey,
          currency,
          purpose,
        })}, 0))::text AS "lock"`
      )
    }

    if (locationId) {
      const location = await tx.location.findFirst({
        where: { id: locationId, studioId: input.studioId, isActive: true },
        select: { id: true },
      })
      if (!location) {
        throw new PaymentRouteResolutionError(
          "PAYMENT_ROUTE_SCOPE_MISMATCH",
          "The selected location does not belong to this studio or is inactive"
        )
      }
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${input.providerAccountId} AND "studioId" = ${input.studioId} FOR UPDATE`
    )
    const account = await tx.paymentProviderAccount.findFirst({
      where: { id: input.providerAccountId, studioId: input.studioId },
      include: {
        capabilities: { select: { capability: true, status: true } },
        credentialVersions: {
          where: { status: "ACTIVE" },
          select: {
            id: true,
            authScheme: true,
            status: true,
            validFrom: true,
            expiresAt: true,
            revokedAt: true,
          },
        },
      },
    })
    if (!account) {
      throw new PaymentRouteResolutionError(
        "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE",
        "Payment provider account not found"
      )
    }
    if (!paymentProviderAccountHasUsableCredential(account, now)) {
      throw new PaymentRouteResolutionError(
        "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE",
        "The payment provider account does not have one active, supported credential"
      )
    }
    if (input.environment === "LIVE" && !isLivePaymentProviderEnabled(account.provider)) {
      throw new PaymentRouteResolutionError(
        "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE",
        "This payment provider has not been enabled for live route activation"
      )
    }

    const { getPaymentProviderRegistry } = await import("./provider-account-runtime")
    const adapter = getPaymentProviderRegistry().get(account.provider)
    for (const purpose of purposes) {
      const requestedCapabilities = [...new Set([
        ...requiredCapabilitiesForRoutePurpose(purpose),
        ...(input.requiredCapabilitiesByPurpose?.[purpose] || []),
      ])]
      const nonExecutableCapabilities = requestedCapabilities.filter(
        (capability) => !paymentProviderAdapterCapabilityIsExecutable(adapter, capability)
      )
      if (nonExecutableCapabilities.length > 0) {
        throw new PaymentRouteResolutionError(
          "PAYMENT_ROUTE_CAPABILITY_MISSING",
          `The ${account.provider} adapter cannot execute: ${nonExecutableCapabilities.join(", ")}`
        )
      }
      if (
        purpose === "SAVED_METHOD_SETUP" &&
        !paymentProviderAdapterSupportsSavedMethodSetup(adapter)
      ) {
        throw new PaymentRouteResolutionError(
          "PAYMENT_ROUTE_CAPABILITY_MISSING",
          `${account.provider} cannot safely collect and verify a replacement recurring payment method yet`
        )
      }
      if (
        purpose === "PROVIDER_SUBSCRIPTION" &&
        !paymentProviderAdapterSupportsManagedSubscriptionLifecycle(adapter)
      ) {
        throw new PaymentRouteResolutionError(
          "PAYMENT_ROUTE_CAPABILITY_MISSING",
          `${account.provider} does not support Current's verified cancel-at-period-end and resume lifecycle`
        )
      }
    }

    if (purposes.includes("ON_SESSION")) {
      try {
        providerHostedOrigins({ provider: account.provider, environment: input.environment })
      } catch (error) {
        if (error instanceof ProviderHostedOriginConfigurationError) {
          throw new PaymentRouteResolutionError(
            "PAYMENT_ROUTE_PROVIDER_CONFIGURATION_MISSING",
            `Hosted checkout is not ready for ${account.provider}/${input.environment}: ${error.message}`
          )
        }
        throw error
      }
    }

    const providerAccount = {
      id: account.id,
      studioId: account.studioId,
      provider: account.provider,
      environment: account.environment,
      externalMerchantAccountId: account.externalMerchantAccountId,
      ownership: account.ownership,
      connectionType: account.connectionType,
      status: account.status,
      acceptsNewPayments: account.acceptsNewPayments,
      defaultCurrency: account.defaultCurrency,
      supportedCurrencies: account.supportedCurrencies,
      credentialVersions: account.credentialVersions,
      capabilities: account.capabilities,
    }
    const createdRoutes = []
    for (const purpose of purposes) {
      const existingRoutes = await tx.paymentRoute.findMany({
        where: {
          studioId: input.studioId,
          environment: input.environment,
          locationScopeKey,
          locationId,
          currency,
          purpose,
        },
        select: {
          id: true,
          studioId: true,
          locationId: true,
          locationScopeKey: true,
          currency: true,
          purpose: true,
          environment: true,
          version: true,
          status: true,
        },
      })
      const activation = preparePaymentRouteActivation({
        studioId: input.studioId,
        locationId,
        currency,
        purpose,
        environment: input.environment,
        requestedCapabilities: input.requiredCapabilitiesByPurpose?.[purpose],
        providerAccount,
        at: now,
        existingRoutes,
      })
      if (activation.retireRouteIds.length > 0) {
        await tx.paymentRoute.updateMany({
          where: { id: { in: activation.retireRouteIds }, status: "ACTIVE" },
          data: {
            status: "RETIRED",
            effectiveUntil: now,
            retiredAt: now,
            retiredByUserId: input.userId,
          },
        })
      }
      createdRoutes.push(await tx.paymentRoute.create({
        data: {
          studioId: input.studioId,
          locationId: activation.locationId,
          locationScopeKey: activation.locationScopeKey,
          currency: activation.currency,
          purpose: activation.purpose,
          environment: activation.environment,
          version: activation.version,
          status: "ACTIVE",
          requiredCapabilities: activation.requiredCapabilities,
          effectiveFrom: now,
          activatedAt: now,
          activatedByUserId: input.userId,
          providerAccountId: account.id,
          configSnapshot: {
            provider: account.provider,
            externalMerchantAccountId: account.externalMerchantAccountId,
            credentialIndependent: true,
            accountCapabilitySnapshot: account.capabilities,
            studioAccountBundle: true,
          },
        },
        include: { providerAccount: true },
      }))
    }

    await tx.paymentProviderAccount.update({
      where: { id: account.id },
      data: { acceptsNewPayments: true },
    })
    return createdRoutes
  })
}

export async function activateStudioPaymentRoute(input: StudioPaymentRouteActivationInput & {
  purpose: PaymentRoutePurpose
  requiredCapabilities?: PaymentProviderCapability[]
}) {
  assertActivatablePaymentRoutePurpose(input.purpose)
  const routes = await activateStudioPaymentRoutes({
    ...input,
    purposes: [input.purpose],
    requiredCapabilitiesByPurpose: input.requiredCapabilities
      ? { [input.purpose]: input.requiredCapabilities }
      : undefined,
  })
  return routes[0]
}

export function activateStudioPaymentAccountRoutes(input: StudioPaymentRouteActivationInput) {
  return activateStudioPaymentRoutes({
    ...input,
    purposes: STUDIO_PAYMENT_ACCOUNT_ROUTE_PURPOSES,
  })
}

/**
 * One-off payments only: the account takes every customer payment at the
 * location, but cannot save cards or renew (for example SumUp before it
 * approves saved cards). Memberships are sold as a single paid period and
 * auto-renew packs as ordinary packs. Activating the full bundle later adds
 * the saved-card and renewal routes on the same account.
 *
 * Refused while the location still has saved-card or renewal routes, so a
 * location can never take first payments on one account and renew on another.
 */
export async function activateStudioOneOffPaymentAccountRoute(
  input: StudioPaymentRouteActivationInput
) {
  const locationScopeKey = paymentLocationScopeKey(input.locationId?.trim() || null)
  const recurringRoutes = await db.paymentRoute.count({
    where: {
      studioId: input.studioId,
      locationScopeKey,
      currency: input.currency.trim().toLowerCase(),
      environment: input.environment,
      purpose: { in: ["SAVED_METHOD_SETUP", "OFF_SESSION"] },
      status: { not: "RETIRED" },
    },
  })
  if (recurringRoutes > 0) {
    throw new PaymentRouteResolutionError(
      "PAYMENT_ROUTE_SCOPE_MISMATCH",
      "This location already renews memberships through another payment account. Switching it to a one-off-only account would stop those renewals, so use the location switch instead."
    )
  }
  return activateStudioPaymentRoute({ ...input, purpose: "ON_SESSION" })
}

export async function retireStudioPaymentRoute(input: {
  studioId: string
  userId: string
  routeId: string
}) {
  return db.$transaction(async (tx) => {
    const route = await tx.paymentRoute.findFirst({
      where: { id: input.routeId, studioId: input.studioId },
    })
    if (!route) throw new PaymentRouteResolutionError("PAYMENT_ROUTE_NOT_FOUND", "Payment route not found")
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${routeLockKey({
        studioId: route.studioId,
        environment: route.environment,
        locationScopeKey: route.locationScopeKey,
        currency: route.currency,
        purpose: route.purpose,
      })}, 0))::text AS "lock"`
    )
    if (route.status !== "ACTIVE") return route
    const now = new Date()
    return tx.paymentRoute.update({
      where: { id: route.id },
      data: {
        status: "RETIRED",
        effectiveUntil: now,
        retiredAt: now,
        retiredByUserId: input.userId,
      },
    })
  })
}

export async function retireStudioPaymentAccountRoutes(input: {
  studioId: string
  userId: string
  routeId: string
}) {
  return db.$transaction(async (tx) => {
    const route = await tx.paymentRoute.findFirst({
      where: { id: input.routeId, studioId: input.studioId },
    })
    if (!route) {
      throw new PaymentRouteResolutionError(
        "PAYMENT_ROUTE_NOT_FOUND",
        "Payment route not found"
      )
    }
    for (const purpose of STUDIO_PAYMENT_ACCOUNT_ROUTE_PURPOSES) {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${routeLockKey({
          studioId: route.studioId,
          environment: route.environment,
          locationScopeKey: route.locationScopeKey,
          currency: route.currency,
          purpose,
        })}, 0))::text AS "lock"`
      )
    }
    const now = new Date()
    await tx.paymentRoute.updateMany({
      where: {
        studioId: route.studioId,
        locationId: route.locationId,
        locationScopeKey: route.locationScopeKey,
        currency: route.currency,
        environment: route.environment,
        purpose: { in: [...STUDIO_PAYMENT_ACCOUNT_ROUTE_PURPOSES] },
        status: "ACTIVE",
      },
      data: {
        status: "RETIRED",
        effectiveUntil: now,
        retiredAt: now,
        retiredByUserId: input.userId,
      },
    })
    return tx.paymentRoute.findMany({
      where: {
        studioId: route.studioId,
        locationId: route.locationId,
        locationScopeKey: route.locationScopeKey,
        currency: route.currency,
        environment: route.environment,
        purpose: { in: [...STUDIO_PAYMENT_ACCOUNT_ROUTE_PURPOSES] },
      },
      orderBy: [{ purpose: "asc" }, { version: "desc" }],
    })
  })
}

export function listStudioPaymentRoutes(studioId: string) {
  return db.paymentRoute.findMany({
    where: { studioId },
    include: {
      location: { select: { id: true, name: true, isActive: true } },
      providerAccount: {
        select: {
          id: true,
          provider: true,
          environment: true,
          externalMerchantAccountId: true,
          label: true,
          status: true,
          acceptsNewPayments: true,
        },
      },
    },
    orderBy: [
      { environment: "asc" },
      { locationScopeKey: "asc" },
      { currency: "asc" },
      { purpose: "asc" },
      { version: "desc" },
    ],
  })
}
