import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"

// Membership price changes (Dec 2026). Every member's membership keeps the price they
// joined at: renewals charge ClientBookingPlan.pricePerCycle, never the Products page. So
// raising a price only affects new buyers (old members stay on their price), and lowering
// one leaves current members paying more until the owner moves them down on purpose. These
// are the rules for that move, kept free of the database so they can be tested on their own.

/** Members whose renewal is this close (or already overdue) are left for now. */
export const PRICE_MOVE_RENEWAL_GAP_MS = 30 * 60 * 1000

/** Plans that still renew, or can be restarted, and so would pay the old price again. */
export const PRICE_MOVE_STATUSES = ["active", "pending_payment", "paused", "manual_review"] as const

export type PriceMoveOffer = {
  id: string
  label: string
  creditsPerInterval: number
  billingInterval: string
  intervalCount: number
}

export type PriceMovePlan = {
  id: string
  title: string
  status: string
  kind: string
  pricePerCycle: number | null
  currency: string
  creditsPerInterval: number | null
  billingInterval: string | null
  billingIntervalCount: number | null
  nextChargeAt: Date | null
  stripeSubscriptionId: string | null
  cancelledAt: Date | null
  metadata: unknown
}

function metadataRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function sameText(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

/**
 * Is this member's membership the Products page membership `offer`? Newer purchases store
 * the offer id; older ones (and LegitFit carry-overs) only have its name, so those must
 * match on name, classes and how often it renews.
 */
export function planBelongsToMembershipOffer(plan: PriceMovePlan, offer: PriceMoveOffer) {
  if (plan.kind !== "MEMBERSHIP") return false
  const sameTerms =
    plan.creditsPerInterval === offer.creditsPerInterval &&
    plan.billingInterval === offer.billingInterval &&
    (plan.billingIntervalCount ?? 1) === offer.intervalCount
  if (!sameTerms) return false
  const storedOfferId = metadataRecord(plan.metadata).offerId
  if (typeof storedOfferId === "string" && storedOfferId.trim()) return storedOfferId.trim() === offer.id
  return sameText(plan.title, offer.label)
}

export type PriceMoveGroup = "pays_more" | "renewing_now" | "pays_less" | "same_price" | "other_currency" | "not_renewing"

/** Where one member stands against the price new buyers pay today at their location. */
export function classifyPlanForPriceMove(input: {
  plan: PriceMovePlan
  newPrice: number
  currency: string
  now: Date
}): PriceMoveGroup {
  const { plan } = input
  // "billing" means the renewal job is charging this member right now.
  if (plan.status === "billing" && plan.cancelledAt === null) return "renewing_now"
  if (
    !(PRICE_MOVE_STATUSES as readonly string[]).includes(plan.status) ||
    plan.cancelledAt !== null ||
    // A Stripe-run subscription keeps its price at Stripe; this never changes those.
    plan.stripeSubscriptionId !== null ||
    typeof plan.pricePerCycle !== "number" ||
    !Number.isFinite(plan.pricePerCycle) ||
    plan.pricePerCycle <= 0
  ) {
    return "not_renewing"
  }
  const currency = normalizeCurrencyCode(input.currency)
  if (normalizeCurrencyCode(plan.currency) !== currency) return "other_currency"
  const paysMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)
  const newMinor = toMinorCurrencyAmount(input.newPrice, currency)
  if (paysMinor === newMinor) return "same_price"
  if (paysMinor < newMinor) return "pays_less"
  // The renewal job reads a member's price before it charges and stops the membership if the
  // price changed in between, so a renewal that is due (or nearly due) is never touched.
  if (plan.nextChargeAt && plan.nextChargeAt.getTime() <= input.now.getTime() + PRICE_MOVE_RENEWAL_GAP_MS) {
    return "renewing_now"
  }
  return "pays_more"
}

/** A price the owner can move members to: positive, sensible, whole cents. */
export function validMembershipMovePrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100_000
}
