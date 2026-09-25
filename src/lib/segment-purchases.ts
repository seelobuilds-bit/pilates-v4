// What customers bought, for customer-group rules ("bought the intro offer but
// nothing since") and "Sales after this email". Pure: callers load the rows.
//
// Only a customer's own paid purchases of booking offers count. Gifts they bought
// for someone else (groups only), gifts they received, credits added by staff,
// automatic renewals, online-course payments, debt-only collection links and
// fully refunded payments are not purchases here. Packs or memberships sold at
// the desk without an online purchase plan, or imported from an older system,
// are not seen either. An intro that has since expired still counts as bought.

export type SegmentPurchaseCategory = "intro" | "pack" | "membership" | "single"

export type SegmentPurchase = { at: Date; category: SegmentPurchaseCategory }

export type SegmentPurchaseHistory = {
  purchases: readonly SegmentPurchase[]
  hasActiveMembership: boolean
}

/** Rule fields that need purchase history loaded. */
export const SEGMENT_PURCHASE_FIELDS: ReadonlySet<string> = new Set([
  "intro_purchase",
  "bought_since_intro",
  "purchase_recent",
  "active_membership",
])

/** Membership plan states that still give the customer a membership today. */
export const ACTIVE_MEMBERSHIP_PLAN_STATUSES = ["active", "ending"] as const

export const SEGMENT_PURCHASE_KIND_OPTIONS = [
  { value: "pack_or_membership", label: "a class pack or membership" },
  { value: "membership", label: "a membership" },
  { value: "pack", label: "a class pack" },
  { value: "any", label: "anything" },
] as const

const COUNTED_PAYMENT_STATUSES = new Set(["SUCCEEDED", "PARTIALLY_REFUNDED"])
const DAY_IN_MS = 24 * 60 * 60 * 1000

export type CustomerPurchaseKind = SegmentPurchaseCategory | "gift"

/**
 * One Payment row, reduced to what the customer chose to buy. Shared by customer
 * groups and "Sales after this email", so both count the same things. Only
 * booking offers (single, intro, pack, membership), staff membership links that
 * start a membership, and gift vouchers count; renewals (no purchase plan),
 * online-course (Vault) payments and debt-only collection links do not.
 */
export function classifyCustomerPurchase(row: {
  status: string
  origin?: string | null
  bookingType?: string | null
  kind?: string | null
  purchaseKind?: string | null
  action?: string | null
}): CustomerPurchaseKind | null {
  if (!COUNTED_PAYMENT_STATUSES.has(row.status)) return null
  if (row.origin === "GIFT" || row.purchaseKind === "gift_credits") return "gift"
  if (row.kind === "membership_arrangement") return row.action === "COLLECT_HISTORIC_ONLY" ? null : "membership"
  switch (row.bookingType) {
    case "intro":
      return "intro"
    case "pack":
      return "pack"
    case "recurring":
      return "membership"
    case "single":
      return "single"
    default:
      return null
  }
}

/** For groups: a gift bought for someone else is not the buyer moving on. */
export function classifySegmentPurchase(row: Parameters<typeof classifyCustomerPurchase>[0]): SegmentPurchaseCategory | null {
  const kind = classifyCustomerPurchase(row)
  return kind === "gift" ? null : kind
}

function categoriesFor(kind: string): ReadonlySet<SegmentPurchaseCategory> {
  switch (kind) {
    case "membership":
      return new Set(["membership"])
    case "pack":
      return new Set(["pack"])
    case "any":
      return new Set(["intro", "pack", "membership", "single"])
    case "pack_or_membership":
    default:
      return new Set(["pack", "membership"])
  }
}

function parseDays(value: unknown) {
  const days = typeof value === "number" ? value : Number(String(value ?? "").trim())
  return Number.isFinite(days) && days >= 0 ? days : null
}

function daysBetween(from: Date, to: Date) {
  return Math.floor((to.getTime() - from.getTime()) / DAY_IN_MS)
}

/** "pack_or_membership:30" → kind and days, for the "bought … in the last N days" rule. */
export function parsePurchaseRecentValue(value: unknown) {
  const text = String(value ?? "").trim()
  const [kindPart, daysPart] = text.includes(":") ? text.split(":", 2) : ["pack_or_membership", text]
  return { kind: kindPart || "pack_or_membership", days: parseDays(daysPart) }
}

export function firstIntroPurchase(history: SegmentPurchaseHistory) {
  return (
    [...history.purchases]
      .filter((purchase) => purchase.category === "intro")
      .sort((left, right) => left.at.getTime() - right.at.getTime())[0] || null
  )
}

export function matchesPurchaseCondition(
  history: SegmentPurchaseHistory,
  condition: { field: string; operator: string; value?: string | number | null },
  now: Date
): boolean {
  switch (condition.field) {
    case "intro_purchase": {
      const intro = firstIntroPurchase(history)
      if (condition.operator === "ever") return Boolean(intro)
      if (condition.operator === "never") return !intro
      const days = parseDays(condition.value)
      if (!intro || days == null) return false
      const delta = daysBetween(intro.at, now)
      if (condition.operator === "within_days") return delta <= days
      if (condition.operator === "before_days") return delta > days
      return false
    }
    case "bought_since_intro": {
      const intro = firstIntroPurchase(history)
      // Only intro buyers can "move on"; everyone else is outside both versions of the rule.
      if (!intro) return false
      const counted = categoriesFor(String(condition.value || "pack_or_membership"))
      const boughtSince = history.purchases.some(
        (purchase) => purchase.at.getTime() > intro.at.getTime() && counted.has(purchase.category)
      )
      if (condition.operator === "has") return boughtSince
      if (condition.operator === "has_not") return !boughtSince
      return false
    }
    case "purchase_recent": {
      const { kind, days } = parsePurchaseRecentValue(condition.value)
      if (days == null) return false
      const counted = categoriesFor(kind)
      const latest = history.purchases
        .filter((purchase) => counted.has(purchase.category))
        .sort((left, right) => right.at.getTime() - left.at.getTime())[0]
      const recent = Boolean(latest && daysBetween(latest.at, now) <= days)
      if (condition.operator === "within_days") return recent
      if (condition.operator === "not_within_days") return !recent
      return false
    }
    case "active_membership":
      if (condition.operator === "has") return history.hasActiveMembership
      if (condition.operator === "has_not") return !history.hasActiveMembership
      return false
    default:
      return false
  }
}

export function describePurchaseKind(kind: string) {
  return SEGMENT_PURCHASE_KIND_OPTIONS.find((option) => option.value === kind)?.label || "a class pack or membership"
}

/** Plain words for a purchase rule, or null when the field is not a purchase rule. */
export function describePurchaseCondition(condition: { field: string; operator: string; value?: string | number | null }) {
  switch (condition.field) {
    case "intro_purchase": {
      if (condition.operator === "ever") return "Bought the intro offer"
      if (condition.operator === "never") return "Never bought the intro offer"
      const days = parseDays(condition.value)
      if (condition.operator === "within_days") return `Bought the intro offer in the last ${days ?? "?"} days`
      if (condition.operator === "before_days") return `Bought the intro offer more than ${days ?? "?"} days ago`
      return "Bought the intro offer"
    }
    case "bought_since_intro": {
      const kind = describePurchaseKind(String(condition.value || "pack_or_membership"))
      return condition.operator === "has_not" ? `Has not bought ${kind} since their intro` : `Has bought ${kind} since their intro`
    }
    case "purchase_recent": {
      const { kind, days } = parsePurchaseRecentValue(condition.value)
      const label = describePurchaseKind(kind)
      return condition.operator === "not_within_days"
        ? `Has not bought ${label} in the last ${days ?? "?"} days`
        : `Bought ${label} in the last ${days ?? "?"} days`
    }
    case "active_membership":
      return condition.operator === "has_not" ? "Does not have an active membership" : "Has an active membership"
    default:
      return null
  }
}

/** The ready-made group on the new-group screen. */
export const INTRO_NOT_MOVED_ON_PRESET = {
  name: "Bought the intro offer but nothing since",
  description: "Bought the intro offer and has not bought a class pack or membership since.",
  rules: {
    operator: "AND" as const,
    conditions: [
      { field: "intro_purchase", operator: "ever", value: null },
      { field: "bought_since_intro", operator: "has_not", value: "pack_or_membership" },
    ],
  },
}
