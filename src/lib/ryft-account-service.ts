import { randomUUID } from "node:crypto"
import { Prisma, type PaymentAccount } from "@prisma/client"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { db } from "@/lib/db"
import {
  deriveRyftAccountState,
  getRyftAccountCountry,
  getRyftBusinessName,
  isValidRyftAccountId,
  type RyftAccountSnapshot,
} from "@/lib/ryft-account-state"
import { createRyftClient, type RyftClient } from "@/lib/ryft/client"
import { getRyftServerConfig } from "@/lib/ryft/config"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"

const PAYMENT_PROVIDER = "RYFT" as const

type CreateStudioAccountInput = {
  studioId: string
  label: string
  locationId: string | null
  currency: string
  country: string | null
  isDefault: boolean
  client?: RyftClient
}

export class RyftAccountProvisioningError extends Error {
  readonly paymentAccountId: string
  readonly cause: unknown

  constructor(message: string, paymentAccountId: string, cause: unknown) {
    super(message)
    this.name = "RyftAccountProvisioningError"
    this.paymentAccountId = paymentAccountId
    this.cause = cause
  }
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

function normalizeLabel(value: string) {
  const label = value.trim()
  if (!label) throw new Error("Account label is required")
  if (label.length > 100) throw new Error("Account label must be 100 characters or fewer")
  return label
}

function normalizeCountry(value: string | null) {
  if (!value) return null
  const normalized = value.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(normalized)) throw new Error("Country must be a two-letter ISO code")
  return normalized
}

function normalizeAccountCurrency(value: string) {
  const currency = normalizeCurrencyCode(value)
  if (!/^[a-z]{3}$/.test(currency)) throw new Error("Currency must be a three-letter ISO code")
  return currency
}

function provisioningMetadata(input: {
  state: string
  verificationStatus?: string | null
  remoteMetadata?: Record<string, unknown> | null
  error?: unknown
}) {
  const errorMessage = input.error instanceof Error ? input.error.message : null
  return toJson({
    onboardingFlow: "Hosted",
    provisioningState: input.state,
    verificationStatus: input.verificationStatus || null,
    providerMetadata: input.remoteMetadata || null,
    ...(errorMessage ? { lastProvisioningError: errorMessage.slice(0, 500) } : {}),
  })
}

export function serializeRyftPaymentAccount(account: PaymentAccount) {
  return {
    id: account.id,
    provider: account.provider,
    providerAccountId: account.providerAccountId,
    isDraft: !isValidRyftAccountId(account.providerAccountId),
    label: account.label,
    currency: account.currency,
    country: account.country,
    businessName: account.businessName,
    isDefault: account.isDefault,
    status: account.status,
    chargesEnabled: account.chargesEnabled,
    payoutsEnabled: account.payoutsEnabled,
    detailsSubmitted: account.detailsSubmitted,
    onboardingComplete: account.onboardingComplete,
    capabilities: account.capabilities,
    disabledAt: account.disabledAt?.toISOString() || null,
    locationId: account.locationId,
    createdAt: account.createdAt.toISOString(),
    updatedAt: account.updatedAt.toISOString(),
  }
}

export async function listStudioRyftAccounts(studioId: string) {
  return db.paymentAccount.findMany({
    where: { studioId, provider: PAYMENT_PROVIDER },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  })
}

export async function getOwnedRyftAccount(studioId: string, paymentAccountId: string) {
  return db.paymentAccount.findFirst({
    where: { id: paymentAccountId, studioId, provider: PAYMENT_PROVIDER },
  })
}

export async function syncRyftAccount(
  account: PaymentAccount,
  options: { client?: RyftClient } = {},
) {
  if (account.provider !== PAYMENT_PROVIDER || !isValidRyftAccountId(account.providerAccountId)) {
    throw new Error("Ryft account has not been provisioned")
  }

  const client = options.client || createRyftClient()
  const [remoteAccount, payoutMethods] = await Promise.all([
    client.accounts.get(account.providerAccountId),
    client.accountPayoutMethods.list(account.providerAccountId),
  ])
  return persistRyftAccountSnapshot(account, remoteAccount as RyftAccountSnapshot, {
    hasValidPayoutMethod: payoutMethods.items.some(
      (method) =>
        method.status === "Valid" &&
        typeof method.currency === "string" &&
        normalizeCurrencyCode(method.currency) === normalizeCurrencyCode(account.currency)
    ),
  })
}

export async function persistRyftAccountSnapshot(
  account: PaymentAccount,
  remoteAccount: RyftAccountSnapshot,
  options: { hasValidPayoutMethod?: boolean } = {},
) {
  if (remoteAccount.id !== account.providerAccountId) {
    throw new Error("Ryft account response did not match the requested account")
  }

  const state = deriveRyftAccountState(remoteAccount, {
    hasValidPayoutMethod: options.hasValidPayoutMethod ?? account.payoutsEnabled,
    disabled: Boolean(account.disabledAt),
  })

  return db.paymentAccount.update({
    where: { id: account.id },
    data: {
      status: state.status,
      chargesEnabled: state.chargesEnabled,
      payoutsEnabled: state.payoutsEnabled,
      detailsSubmitted: state.detailsSubmitted,
      onboardingComplete: state.onboardingComplete,
      capabilities: toJson(state.capabilities),
      country: getRyftAccountCountry(remoteAccount) || account.country,
      businessName: getRyftBusinessName(remoteAccount) || account.businessName,
      metadata: provisioningMetadata({
        state: "PROVISIONED",
        verificationStatus: state.verificationStatus,
        remoteMetadata: remoteAccount.metadata,
      }),
    },
  })
}

export async function createHostedRyftStudioAccount(input: CreateStudioAccountInput) {
  const label = normalizeLabel(input.label)
  const currency = normalizeAccountCurrency(input.currency)
  const country = normalizeCountry(input.country)
  // Resolve configuration before reserving a local record. Once the provider
  // write begins, however, every failure is treated as potentially ambiguous.
  const client = input.client || createRyftClient()

  const studio = await db.studio.findUnique({
    where: { id: input.studioId },
    include: { owner: true, locations: { select: { id: true, name: true } } },
  })
  if (!studio) throw new Error("Studio not found")
  if (!studio.owner.email) throw new Error("Studio owner email is required for Ryft hosted onboarding")

  const location = input.locationId
    ? studio.locations.find((candidate) => candidate.id === input.locationId)
    : null
  if (input.locationId && !location) throw new Error("Location not found")

  const draft = await db.$transaction(async (tx) => {
    // Payment-account routing is a financial boundary. Serialize all normal
    // writers for a studio so concurrent onboarding requests cannot create two
    // defaults or duplicate a location/currency assignment.
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`ryft-routing:${studio.id}`}))::text AS "lock"`
    )
    const unresolvedDraft = await tx.paymentAccount.findFirst({
      where: {
        studioId: studio.id,
        provider: PAYMENT_PROVIDER,
        providerAccountId: { startsWith: "pending_" },
        locationId: input.locationId,
        currency,
        disabledAt: null,
      },
      orderBy: { createdAt: "desc" },
    })
    if (unresolvedDraft) {
      throw new RyftAccountProvisioningError(
        "A matching Ryft account creation is still being reconciled; review that account before retrying",
        unresolvedDraft.id,
        null,
      )
    }
    const existingCount = await tx.paymentAccount.count({
      where: { studioId: studio.id, provider: PAYMENT_PROVIDER, disabledAt: null },
    })
    if (input.locationId) {
      const conflictingAssignment = await tx.paymentAccount.findFirst({
        where: {
          studioId: studio.id,
          provider: PAYMENT_PROVIDER,
          locationId: input.locationId,
          currency,
          disabledAt: null,
        },
        select: { id: true },
      })
      if (conflictingAssignment) {
        throw new Error("This location and currency already have a Ryft account")
      }
    }
    const makeDefault = input.isDefault || existingCount === 0
    if (makeDefault) {
      await tx.paymentAccount.updateMany({
        where: { studioId: studio.id, provider: PAYMENT_PROVIDER },
        data: { isDefault: false },
      })
    }

    return tx.paymentAccount.create({
      data: {
        provider: PAYMENT_PROVIDER,
        providerAccountId: `pending_${randomUUID()}`,
        studioId: studio.id,
        locationId: input.locationId,
        label,
        currency,
        country,
        businessName: location ? `${studio.name} - ${location.name}` : studio.name,
        isDefault: makeDefault,
        status: "PENDING",
        chargesEnabled: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
        onboardingComplete: false,
        metadata: provisioningMetadata({ state: "CREATING" }),
      },
    })
  })

  let remoteAccount: RyftAccountSnapshot
  try {
    remoteAccount = (await client.accounts.create({
      onboardingFlow: "Hosted",
      email: studio.owner.email,
      metadata: {
        studioId: studio.id,
        paymentAccountId: draft.id,
        ...(input.locationId ? { locationId: input.locationId } : {}),
        source: "current",
      },
    })) as RyftAccountSnapshot
  } catch (error) {
    await db.paymentAccount.update({
      where: { id: draft.id },
      data: {
        status: "ACTION_REQUIRED",
        metadata: provisioningMetadata({ state: "CREATE_UNCERTAIN", error }),
      },
    })
    throw new RyftAccountProvisioningError(
      "Ryft account creation did not complete; review this account before retrying",
      draft.id,
      error,
    )
  }

  if (!isValidRyftAccountId(remoteAccount.id)) {
    await db.paymentAccount.update({
      where: { id: draft.id },
      data: {
        status: "ACTION_REQUIRED",
        metadata: provisioningMetadata({ state: "INVALID_PROVIDER_RESPONSE" }),
      },
    })
    throw new RyftAccountProvisioningError(
      "Ryft returned an invalid account identifier",
      draft.id,
      null,
    )
  }

  const state = deriveRyftAccountState(remoteAccount)
  return db.paymentAccount.update({
    where: { id: draft.id },
    data: {
      providerAccountId: remoteAccount.id,
      status: state.status,
      chargesEnabled: state.chargesEnabled,
      payoutsEnabled: state.payoutsEnabled,
      detailsSubmitted: state.detailsSubmitted,
      onboardingComplete: state.onboardingComplete,
      capabilities: toJson(state.capabilities),
      country: getRyftAccountCountry(remoteAccount) || country,
      businessName: getRyftBusinessName(remoteAccount) || draft.businessName,
      metadata: provisioningMetadata({
        state: "PROVISIONED",
        verificationStatus: state.verificationStatus,
        remoteMetadata: remoteAccount.metadata,
      }),
    },
  })
}

export async function updateRyftAccountRouting(input: {
  account: PaymentAccount
  label?: string
  locationId?: string | null
  currency?: string
  isDefault?: boolean
}) {
  const label = input.label === undefined ? input.account.label : normalizeLabel(input.label)
  const currency = input.currency === undefined
    ? input.account.currency
    : normalizeAccountCurrency(input.currency)
  const locationId = input.locationId === undefined ? input.account.locationId : input.locationId
  const isDefault = input.isDefault ?? input.account.isDefault
  const currencyChanged = currency !== normalizeCurrencyCode(input.account.currency)

  if (locationId) {
    const location = await db.location.findFirst({
      where: { id: locationId, studioId: input.account.studioId },
      select: { id: true },
    })
    if (!location) throw new Error("Location not found")
  }

  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`ryft-routing:${input.account.studioId}`}))::text AS "lock"`
    )
    if (locationId) {
      const conflictingAssignment = await tx.paymentAccount.findFirst({
        where: {
          id: { not: input.account.id },
          studioId: input.account.studioId,
          provider: PAYMENT_PROVIDER,
          locationId,
          currency,
          disabledAt: null,
        },
        select: { id: true },
      })
      if (conflictingAssignment) {
        throw new Error("This location and currency already have a Ryft account")
      }
    }
    if (isDefault) {
      await tx.paymentAccount.updateMany({
        where: {
          studioId: input.account.studioId,
          provider: PAYMENT_PROVIDER,
          id: { not: input.account.id },
        },
        data: { isDefault: false },
      })
    }
    return tx.paymentAccount.update({
      where: { id: input.account.id },
      data: {
        label,
        locationId,
        currency,
        isDefault,
        // Currency is a financial routing boundary. A changed assignment must
        // be re-synchronised against a valid payout method before it can take
        // another charge.
        ...(currencyChanged
          ? { payoutsEnabled: false, onboardingComplete: false }
          : {}),
      },
    })
  })
}

export async function createRyftPortalLink(input: {
  account: PaymentAccount
  redirectUrl: string
  client?: RyftClient
}) {
  if (input.account.provider !== PAYMENT_PROVIDER || !isValidRyftAccountId(input.account.providerAccountId)) {
    throw new Error("Ryft account has not been provisioned")
  }
  const redirect = new URL(input.redirectUrl)
  if (redirect.protocol !== "https:" && redirect.protocol !== "http:") {
    throw new Error("Invalid Ryft portal return URL")
  }

  const client = input.client || createRyftClient()
  return client.accountLinks.create({
    accountId: input.account.providerAccountId,
    redirectUrl: redirect.toString(),
  })
}

export async function activateStudioRyftProvider(account: PaymentAccount) {
  const serverConfig = getRyftServerConfig()
  if (serverConfig.environment === "production" && !serverConfig.allowProductionWrites) {
    throw new Error(
      "Ryft production writes are disabled; approve RYFT_PRODUCTION_WRITES_ENABLED before activation"
    )
  }
  const current = await syncRyftAccount(account)
  if (
    current.provider !== PAYMENT_PROVIDER ||
    !current.isDefault ||
    !current.chargesEnabled ||
    !current.payoutsEnabled ||
    !current.onboardingComplete
  ) {
    throw new Error(
      "A default Ryft account with verified charges and a valid payout method is required before activation"
    )
  }

  const studio = await db.studio.findUnique({
    where: { id: current.studioId },
    select: { id: true, subdomain: true },
  })
  if (!studio) throw new Error("Studio not found")
  // Evaluate the prospective selection before persisting it so an environment
  // allow-list cannot leave the studio activated but unable to take payments.
  resolvePaymentProviderForStudio({ ...studio, paymentProvider: PAYMENT_PROVIDER })

  await db.studio.update({
    where: { id: current.studioId },
    data: { paymentProvider: PAYMENT_PROVIDER, paymentProviderUpdatedAt: new Date() },
  })
}

export function getApplicationBaseUrl() {
  const configured = (process.env.NEXTAUTH_URL || "http://localhost:3000").trim().replace(/\\n|\n/g, "")
  const url = new URL(configured.startsWith("http") ? configured : `https://${configured}`)
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("NEXTAUTH_URL is invalid")
  url.pathname = "/"
  url.search = ""
  url.hash = ""
  return url.toString().replace(/\/$/, "")
}
