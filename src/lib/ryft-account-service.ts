import { randomUUID } from "node:crypto"
import { Prisma, type PaymentAccount } from "@prisma/client"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { db } from "@/lib/db"
import {
  canListRyftAccountPayoutMethods,
  clearRyftPayoutMethodReadinessMetadata,
  deriveRyftAccountState,
  getRyftAccountCountry,
  getRyftBusinessName,
  isValidRyftAccountId,
  readRyftPayoutMethodReadinessEvidence,
  resolveRyftHostedPayoutReadiness,
  resolveRyftAccountOnboardingFlow,
  type RyftAccountSnapshot,
  type RyftPayoutMethodReadinessEvidence,
} from "@/lib/ryft-account-state"
import { createRyftClient, type RyftClient } from "@/lib/ryft/client"
import { getRyftServerConfig } from "@/lib/ryft/config"
import { createHostedRyftPortalAccessLink } from "@/lib/ryft/portal-link"
import {
  assertRyftMigrationReady,
  loadStudioRyftMigrationSnapshot,
} from "@/lib/ryft-migration-readiness"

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function localOnboardingFlow(account: PaymentAccount) {
  return isRecord(account.metadata) ? account.metadata.onboardingFlow : null
}

function selectPayoutMethodReadinessEvidence(
  account: PaymentAccount,
  incoming?: RyftPayoutMethodReadinessEvidence,
) {
  const stored = readRyftPayoutMethodReadinessEvidence(account.metadata, account.currency)
  if (!incoming) return stored
  if (normalizeCurrencyCode(incoming.currency) !== normalizeCurrencyCode(account.currency)) {
    return stored
  }
  if (
    stored &&
    (stored.providerCreatedTimestamp > incoming.providerCreatedTimestamp ||
      (stored.providerCreatedTimestamp === incoming.providerCreatedTimestamp &&
        !stored.hasValidPayoutMethod && incoming.hasValidPayoutMethod))
  ) {
    return stored
  }
  return incoming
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
  existingMetadata?: unknown
  onboardingFlow?: "Hosted" | "NonHosted" | null
  payoutMethodReadiness?: RyftPayoutMethodReadinessEvidence | null
  error?: unknown
}) {
  const errorMessage = input.error instanceof Error ? input.error.message : null
  const existingMetadata = isRecord(input.existingMetadata) ? input.existingMetadata : {}
  return toJson({
    ...existingMetadata,
    onboardingFlow:
      input.onboardingFlow ||
      (existingMetadata.onboardingFlow === "NonHosted" ? "NonHosted" : "Hosted"),
    provisioningState: input.state,
    verificationStatus: input.verificationStatus || null,
    providerMetadata: input.remoteMetadata || null,
    ...(input.payoutMethodReadiness
      ? { payoutMethodReadiness: input.payoutMethodReadiness }
      : {}),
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
  options: {
    client?: RyftClient
    payoutMethodReadiness?: RyftPayoutMethodReadinessEvidence
  } = {},
) {
  if (account.provider !== PAYMENT_PROVIDER || !isValidRyftAccountId(account.providerAccountId)) {
    throw new Error("Ryft account has not been provisioned")
  }

  const client = options.client || createRyftClient()
  // The Main Account is not permitted to list payout methods belonging to a
  // Hosted Sub-Account. Always fetch the Account first so its onboarding flow
  // determines whether that second API call is legal.
  const remoteAccount = await client.accounts.get(account.providerAccountId) as RyftAccountSnapshot
  const onboardingFlow = resolveRyftAccountOnboardingFlow(
    remoteAccount,
    localOnboardingFlow(account),
  )
  const payoutMethodReadiness = selectPayoutMethodReadinessEvidence(
    account,
    options.payoutMethodReadiness,
  )

  let hasValidPayoutMethod: boolean
  if (canListRyftAccountPayoutMethods(remoteAccount, localOnboardingFlow(account))) {
    const payoutMethods = await client.accountPayoutMethods.list(account.providerAccountId)
    hasValidPayoutMethod = payoutMethods.items.some(
      (method) =>
        method.status === "Valid" &&
        typeof method.currency === "string" &&
        normalizeCurrencyCode(method.currency) === normalizeCurrencyCode(account.currency),
    )
  } else {
    // Account/Person events do not carry the Hosted bank-account resource.
    // Preserve positive or negative webhook evidence, falling back only to the
    // already-known local state. An empty actionsRequired array is not proof.
    hasValidPayoutMethod = resolveRyftHostedPayoutReadiness(remoteAccount, {
      evidence: payoutMethodReadiness?.hasValidPayoutMethod,
      current: account.payoutsEnabled,
    })
  }

  return persistRyftAccountSnapshot(account, remoteAccount, {
    hasValidPayoutMethod,
    onboardingFlow,
    payoutMethodReadiness,
  })
}

export async function persistRyftAccountSnapshot(
  account: PaymentAccount,
  remoteAccount: RyftAccountSnapshot,
  options: {
    hasValidPayoutMethod?: boolean
    onboardingFlow?: "Hosted" | "NonHosted" | null
    payoutMethodReadiness?: RyftPayoutMethodReadinessEvidence | null
  } = {},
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
        existingMetadata: account.metadata,
        onboardingFlow: options.onboardingFlow,
        payoutMethodReadiness: options.payoutMethodReadiness,
      }),
    },
  })
}

export async function createHostedRyftStudioAccount(input: CreateStudioAccountInput) {
  const label = normalizeLabel(input.label)
  const currency = normalizeAccountCurrency(input.currency)
  const country = normalizeCountry(input.country)
  if (input.locationId && input.isDefault) {
    throw new Error(
      "The default Ryft account must be global; a location-assigned account cannot be the default"
    )
  }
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
    // defaults or more than one enabled route for a location.
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`ryft-routing:${studio.id}`}))::text AS "lock"`
    )
    const unresolvedDraft = await tx.paymentAccount.findFirst({
      where: {
        studioId: studio.id,
        provider: PAYMENT_PROVIDER,
        providerAccountId: { startsWith: "pending_" },
        locationId: input.locationId,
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
    const existingDefault = await tx.paymentAccount.findFirst({
      where: {
        studioId: studio.id,
        provider: PAYMENT_PROVIDER,
        isDefault: true,
        disabledAt: null,
      },
      select: { id: true },
    })
    if (input.locationId) {
      const conflictingAssignment = await tx.paymentAccount.findFirst({
        where: {
          studioId: studio.id,
          provider: PAYMENT_PROVIDER,
          locationId: input.locationId,
          disabledAt: null,
        },
        select: { id: true },
      })
      if (conflictingAssignment) {
        throw new Error("This location already has a Ryft payment account")
      }
    }
    // Location accounts are deliberately isolated from the global fallback.
    // The first global account becomes the default, while a location account
    // can never be auto-promoted merely because it was provisioned first.
    const makeDefault =
      input.locationId === null && (input.isDefault || existingDefault === null)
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
        existingMetadata: draft.metadata,
        onboardingFlow: resolveRyftAccountOnboardingFlow(remoteAccount, "Hosted"),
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
  const requestedLabel = input.label === undefined ? undefined : normalizeLabel(input.label)
  const requestedCurrency = input.currency === undefined
    ? undefined
    : normalizeAccountCurrency(input.currency)

  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`ryft-routing:${input.account.studioId}`}))::text AS "lock"`
    )
    const current = await tx.paymentAccount.findFirst({
      where: {
        id: input.account.id,
        studioId: input.account.studioId,
        provider: PAYMENT_PROVIDER,
      },
    })
    if (!current) throw new Error("Ryft account not found")

    const label = requestedLabel ?? current.label
    const currency = requestedCurrency ?? current.currency
    const locationId = input.locationId === undefined ? current.locationId : input.locationId
    const isDefault = input.isDefault ?? current.isDefault
    const currencyChanged = currency !== normalizeCurrencyCode(current.currency)

    if (locationId && isDefault) {
      throw new Error(
        "The default Ryft account must be global; remove the location assignment or choose another global default"
      )
    }

    if (locationId) {
      const location = await tx.location.findFirst({
        where: { id: locationId, studioId: current.studioId },
        select: { id: true },
      })
      if (!location) throw new Error("Location not found")
    }

    const removesCurrentGlobalDefault =
      current.isDefault &&
      current.locationId === null &&
      current.disabledAt === null &&
      (!isDefault || locationId !== null)
    if (removesCurrentGlobalDefault) {
      const replacementDefault = await tx.paymentAccount.findFirst({
        where: {
          id: { not: current.id },
          studioId: current.studioId,
          provider: PAYMENT_PROVIDER,
          isDefault: true,
          locationId: null,
          disabledAt: null,
        },
        select: { id: true },
      })
      if (!replacementDefault) {
        throw new Error(
          "Another global Ryft default must be selected before demoting or reassigning this account"
        )
      }
    }

    if (locationId) {
      const conflictingAssignment = await tx.paymentAccount.findFirst({
        where: {
          id: { not: current.id },
          studioId: current.studioId,
          provider: PAYMENT_PROVIDER,
          locationId,
          disabledAt: null,
        },
        select: { id: true },
      })
      if (conflictingAssignment) {
        throw new Error("This location already has a Ryft payment account")
      }
    }
    if (isDefault) {
      await tx.paymentAccount.updateMany({
        where: {
          studioId: current.studioId,
          provider: PAYMENT_PROVIDER,
          id: { not: current.id },
        },
        data: { isDefault: false },
      })
    }
    return tx.paymentAccount.update({
      where: { id: current.id },
      data: {
        label,
        locationId,
        currency,
        isDefault,
        // Currency is a financial routing boundary. A changed assignment must
        // be re-synchronised against a valid payout method before it can take
        // another charge.
        ...(currencyChanged
          ? {
              payoutsEnabled: false,
              onboardingComplete: false,
              metadata: toJson(
                clearRyftPayoutMethodReadinessMetadata(current.metadata),
              ),
            }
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
  const remoteAccount = await client.accounts.get(input.account.providerAccountId)
  if (remoteAccount.onboardingFlow === "NonHosted") {
    throw new Error("Ryft Portal access is only available for Hosted accounts")
  }

  return createHostedRyftPortalAccessLink({
    client,
    accountId: input.account.providerAccountId,
    email: remoteAccount.email,
    redirectUrl: redirect.toString(),
  })
}

export async function activateStudioRyftProvider(account: PaymentAccount) {
  const serverConfig = getRyftServerConfig()
  if (!serverConfig.enabled) {
    throw new Error("RYFT_ENABLED must be true before activation")
  }
  if (serverConfig.environment === "production" && !serverConfig.allowProductionWrites) {
    throw new Error(
      "Ryft production writes are disabled; approve RYFT_PRODUCTION_WRITES_ENABLED before activation"
    )
  }
  if (account.provider !== PAYMENT_PROVIDER || !isValidRyftAccountId(account.providerAccountId)) {
    throw new Error("Ryft account has not been provisioned")
  }

  const studio = await db.studio.findUnique({
    where: { id: account.studioId },
    select: {
      id: true,
      locations: {
        where: { isActive: true },
        select: { id: true },
      },
      paymentAccounts: {
        where: { provider: PAYMENT_PROVIDER, disabledAt: null },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      },
    },
  })
  if (!studio) throw new Error("Studio not found")
  const requestedAccount = studio.paymentAccounts.find((candidate) => candidate.id === account.id)
  if (!requestedAccount) throw new Error("Ryft account not found")
  if (!requestedAccount.isDefault || requestedAccount.locationId !== null) {
    throw new Error("Activate Ryft using the global default payment account")
  }

  // Account capabilities can change remotely. Refresh every enabled,
  // provisioned Ryft route before assessing the studio so activation cannot
  // rely on a stale local status for a default, currency or location route.
  const client = createRyftClient()
  const activeLocationIds = new Set(studio.locations.map((location) => location.id))
  await Promise.all(
    studio.paymentAccounts
      .filter(
        (candidate) =>
          isValidRyftAccountId(candidate.providerAccountId) &&
          (candidate.locationId === null || activeLocationIds.has(candidate.locationId))
      )
      .map((candidate) => syncRyftAccount(candidate, { client }))
  )

  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`ryft-routing:${studio.id}`}))::text AS "lock"`
    )
    const snapshot = await loadStudioRyftMigrationSnapshot(studio.id, { database: tx })
    const assessment = assertRyftMigrationReady(snapshot)

    await tx.studio.update({
      where: { id: studio.id },
      data: { paymentProvider: PAYMENT_PROVIDER, paymentProviderUpdatedAt: new Date() },
    })
    return assessment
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
