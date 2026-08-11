import { createHash } from "node:crypto"
import {
  normalizeCurrencyCode,
  toMinorCurrencyAmount,
} from "@/lib/currency-minor-units"

export const LEGACY_PACK_RENEWAL_CLAIM_VERSION = 1 as const

export type LegacyPackRenewalClaim = {
  version: typeof LEGACY_PACK_RENEWAL_CLAIM_VERSION
  planId: string
  studioId: string
  clientId: string
  locationId: string | null
  cycleAnchor: string
  amountMinor: number
  pricePerCycle: number
  currency: string
  credits: number
  expiresAfterDays: number | null
  stripeProcessor: string
  stripeConnectedAccountId: string
  stripeCustomerId: string
  stripePaymentMethodId: string
  paymentId: string
  stripeIdempotencyKey: string
  cycleHash: string
  claimHash: string
}

type LegacyPackRenewalClaimInput = Omit<
  LegacyPackRenewalClaim,
  | "version"
  | "currency"
  | "paymentId"
  | "stripeIdempotencyKey"
  | "cycleHash"
  | "claimHash"
> & { currency: string }

function requiredText(value: string, label: string) {
  const normalized = value.trim()
  if (!normalized) throw new Error(`Legacy pack renewal ${label} is required`)
  return normalized
}

function positiveSafeInteger(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Legacy pack renewal ${label} must be a positive safe integer`)
  }
  return value
}

function positiveFiniteNumber(value: number, label: string) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Legacy pack renewal ${label} must be positive`)
  }
  return value
}

function optionalPositiveInteger(value: number | null) {
  if (value === null) return null
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

function exactIsoDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime()) || date.toISOString() !== value) {
    throw new Error("Legacy pack renewal cycle anchor must be an exact ISO date")
  }
  return value
}

function claimIdentityPayload(input: LegacyPackRenewalClaimInput) {
  return {
    version: LEGACY_PACK_RENEWAL_CLAIM_VERSION,
    planId: requiredText(input.planId, "plan ID"),
    studioId: requiredText(input.studioId, "studio ID"),
    clientId: requiredText(input.clientId, "client ID"),
    locationId: input.locationId ? requiredText(input.locationId, "location ID") : null,
    cycleAnchor: exactIsoDate(input.cycleAnchor),
    amountMinor: positiveSafeInteger(input.amountMinor, "amount"),
    pricePerCycle: positiveFiniteNumber(input.pricePerCycle, "price"),
    currency: normalizeCurrencyCode(input.currency),
    credits: positiveSafeInteger(input.credits, "credit count"),
    expiresAfterDays: optionalPositiveInteger(input.expiresAfterDays),
    stripeProcessor: requiredText(input.stripeProcessor, "Stripe processor"),
    stripeConnectedAccountId: requiredText(
      input.stripeConnectedAccountId,
      "Stripe account"
    ),
    stripeCustomerId: requiredText(input.stripeCustomerId, "Stripe customer"),
    stripePaymentMethodId: requiredText(
      input.stripePaymentMethodId,
      "Stripe payment method"
    ),
  }
}

export function buildLegacyPackRenewalClaim(
  input: LegacyPackRenewalClaimInput
): LegacyPackRenewalClaim {
  const identity = claimIdentityPayload(input)
  const cycleHash = createHash("sha256")
    .update(
      JSON.stringify({
        version: LEGACY_PACK_RENEWAL_CLAIM_VERSION,
        planId: identity.planId,
        studioId: identity.studioId,
        clientId: identity.clientId,
        cycleAnchor: identity.cycleAnchor,
      })
    )
    .digest("hex")
  if (
    toMinorCurrencyAmount(identity.pricePerCycle, identity.currency) !==
    identity.amountMinor
  ) {
    throw new Error(
      "Legacy pack renewal price does not match its minor-unit amount"
    )
  }
  const claimHash = createHash("sha256")
    .update(JSON.stringify(identity))
    .digest("hex")

  return {
    ...identity,
    paymentId: `legacy_pack_refill_${cycleHash.slice(0, 32)}`,
    stripeIdempotencyKey: `legacy-pack-refill:${cycleHash}`,
    cycleHash,
    claimHash,
  }
}

export function parseLegacyPackRenewalClaim(
  value: unknown
): LegacyPackRenewalClaim | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  try {
    const rebuilt = buildLegacyPackRenewalClaim({
      planId: String(candidate.planId || ""),
      studioId: String(candidate.studioId || ""),
      clientId: String(candidate.clientId || ""),
      locationId:
        candidate.locationId === null
          ? null
          : typeof candidate.locationId === "string"
            ? candidate.locationId
            : null,
      cycleAnchor: String(candidate.cycleAnchor || ""),
      amountMinor: Number(candidate.amountMinor),
      pricePerCycle: Number(candidate.pricePerCycle),
      currency: String(candidate.currency || ""),
      credits: Number(candidate.credits),
      expiresAfterDays:
        candidate.expiresAfterDays === null
          ? null
          : Number(candidate.expiresAfterDays),
      stripeProcessor: String(candidate.stripeProcessor || ""),
      stripeConnectedAccountId: String(
        candidate.stripeConnectedAccountId || ""
      ),
      stripeCustomerId: String(candidate.stripeCustomerId || ""),
      stripePaymentMethodId: String(candidate.stripePaymentMethodId || ""),
    })
    return (
      candidate.version === LEGACY_PACK_RENEWAL_CLAIM_VERSION &&
      candidate.paymentId === rebuilt.paymentId &&
      candidate.stripeIdempotencyKey === rebuilt.stripeIdempotencyKey &&
      candidate.cycleHash === rebuilt.cycleHash &&
      candidate.claimHash === rebuilt.claimHash
    )
      ? rebuilt
      : null
  } catch {
    return null
  }
}

export function sameLegacyPackRenewalClaim(
  left: LegacyPackRenewalClaim,
  right: LegacyPackRenewalClaim
) {
  return left.claimHash === right.claimHash
}

export function legacyPackRenewalPaymentMatchesClaim(
  payment: {
    id: string
    amount: number
    currency: string
    studioId: string
    clientId: string | null
    stripeConnectedAccountId: string | null
    stripeProcessor: string
    origin: string
    collectionMethod: string
  },
  claim: LegacyPackRenewalClaim
) {
  return (
    payment.id === claim.paymentId &&
    payment.amount === claim.amountMinor &&
    normalizeCurrencyCode(payment.currency) === claim.currency &&
    payment.studioId === claim.studioId &&
    payment.clientId === claim.clientId &&
    payment.stripeConnectedAccountId === claim.stripeConnectedAccountId &&
    payment.stripeProcessor === claim.stripeProcessor &&
    payment.origin === "CREDIT_PURCHASE" &&
    payment.collectionMethod === "CARD_ON_FILE"
  )
}
