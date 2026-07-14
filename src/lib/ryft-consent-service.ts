import { Prisma, type StoredCredentialUsage } from "@prisma/client"

export class RyftConsentInvariantError extends Error {
  readonly code = "RYFT_CONSENT_INVARIANT"

  constructor(message: string) {
    super(message)
    this.name = "RyftConsentInvariantError"
  }
}

export type RyftConsentLineage = {
  accountScopeId: string
  providerPaymentMethodId: string
  usage: StoredCredentialUsage
  initialProviderPaymentId: string
  studioId: string
  clientId: string
}

function required(value: string, field: string) {
  const normalized = value.trim()
  if (!normalized) throw new RyftConsentInvariantError(`${field} is required`)
  return normalized
}

/**
 * Allocate an immutable consent version for one initial-payment lineage.
 *
 * The PaymentMethodReference row lock serializes every allocator for a stored
 * method, including two products confirmed concurrently. An already-active
 * exact lineage is an idempotent replay and is returned without mutating its
 * evidence. A terminal exact lineage is immutable: replaying the old captured
 * customer-initiated payment can never recreate authority after cancellation.
 */
export async function recordRyftStoredPaymentConsent(
  tx: Prisma.TransactionClient,
  input: RyftConsentLineage & {
    consentSource: string
    evidence: Prisma.InputJsonValue
    termsUrl?: string | null
    termsTextHash?: string | null
    consentedAt?: Date
  }
) {
  const lineage = {
    accountScopeId: required(input.accountScopeId, "accountScopeId"),
    providerPaymentMethodId: required(
      input.providerPaymentMethodId,
      "providerPaymentMethodId"
    ),
    usage: input.usage,
    initialProviderPaymentId: required(
      input.initialProviderPaymentId,
      "initialProviderPaymentId"
    ),
    studioId: required(input.studioId, "studioId"),
    clientId: required(input.clientId, "clientId"),
  }
  const lockedMethods = await tx.$queryRaw<
    Array<{ id: string; studioId: string; clientId: string }>
  >(Prisma.sql`
    SELECT id, "studioId", "clientId"
    FROM "PaymentMethodReference"
    WHERE provider = 'RYFT'::"PaymentProvider"
      AND "accountScopeId" = ${lineage.accountScopeId}
      AND "providerPaymentMethodId" = ${lineage.providerPaymentMethodId}
    FOR UPDATE
  `)
  const lockedMethod = lockedMethods[0]
  if (!lockedMethod) {
    throw new RyftConsentInvariantError(
      "Ryft payment method must exist before recording consent"
    )
  }
  if (
    lockedMethod.studioId !== lineage.studioId ||
    lockedMethod.clientId !== lineage.clientId
  ) {
    throw new RyftConsentInvariantError(
      "Ryft payment method belongs to a different studio or client"
    )
  }

  const terminalExact = await tx.storedPaymentConsent.findFirst({
    where: {
      provider: "RYFT",
      ...lineage,
      status: { in: ["REVOKED", "SUPERSEDED", "EXPIRED"] },
    },
    orderBy: { consentVersion: "desc" },
  })
  if (terminalExact) {
    throw new RyftConsentInvariantError(
      "This Ryft consent lineage was revoked or expired; a new customer-authorized payment is required"
    )
  }

  const activeExact = await tx.storedPaymentConsent.findFirst({
    where: { provider: "RYFT", ...lineage, status: "ACTIVE" },
    orderBy: { consentVersion: "desc" },
  })
  if (activeExact) return { consent: activeExact, created: false as const }

  const latest = await tx.storedPaymentConsent.findFirst({
    where: {
      provider: "RYFT",
      accountScopeId: lineage.accountScopeId,
      providerPaymentMethodId: lineage.providerPaymentMethodId,
      usage: lineage.usage,
    },
    orderBy: { consentVersion: "desc" },
    select: { consentVersion: true },
  })
  const consent = await tx.storedPaymentConsent.create({
    data: {
      provider: "RYFT",
      ...lineage,
      consentVersion: (latest?.consentVersion || 0) + 1,
      status: "ACTIVE",
      consentSource: required(input.consentSource, "consentSource"),
      termsUrl: input.termsUrl || null,
      termsTextHash: input.termsTextHash || null,
      evidence: input.evidence,
      consentedAt: input.consentedAt || new Date(),
    },
  })
  return { consent, created: true as const }
}

/** Revoke only the exact initial-payment lineage; other products are untouched. */
export async function revokeRyftStoredPaymentConsentLineage(
  tx: Prisma.TransactionClient,
  input: RyftConsentLineage & { revokedAt?: Date }
) {
  const accountScopeId = required(input.accountScopeId, "accountScopeId")
  const providerPaymentMethodId = required(
    input.providerPaymentMethodId,
    "providerPaymentMethodId"
  )
  const studioId = required(input.studioId, "studioId")
  const clientId = required(input.clientId, "clientId")
  const lockedMethods = await tx.$queryRaw<
    Array<{ id: string; studioId: string; clientId: string }>
  >(Prisma.sql`
    SELECT id, "studioId", "clientId"
    FROM "PaymentMethodReference"
    WHERE provider = 'RYFT'::"PaymentProvider"
      AND "accountScopeId" = ${accountScopeId}
      AND "providerPaymentMethodId" = ${providerPaymentMethodId}
    FOR UPDATE
  `)
  const lockedMethod = lockedMethods[0]
  if (!lockedMethod) {
    throw new RyftConsentInvariantError(
      "Ryft payment method must exist before revoking consent"
    )
  }
  if (lockedMethod.studioId !== studioId || lockedMethod.clientId !== clientId) {
    throw new RyftConsentInvariantError(
      "Ryft payment method belongs to a different studio or client"
    )
  }

  return tx.storedPaymentConsent.updateMany({
    where: {
      provider: "RYFT",
      accountScopeId,
      providerPaymentMethodId,
      usage: input.usage,
      initialProviderPaymentId: required(
        input.initialProviderPaymentId,
        "initialProviderPaymentId"
      ),
      studioId,
      clientId,
      status: "ACTIVE",
    },
    data: { status: "REVOKED", revokedAt: input.revokedAt || new Date() },
  })
}
