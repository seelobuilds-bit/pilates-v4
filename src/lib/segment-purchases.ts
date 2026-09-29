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

export type SegmentPurchase = {
  at: Date
  /** Gifts bought for someone else are kept (category "gift") only for the "Bought a product" rule. */
  category: SegmentPurchaseCategory | "gift"
  /** Payment (or special-offer redemption) id, so one purchase recorded twice is still one purchase. */
  id?: string | null
  /** The offer id from the purchase plan (credit purchases, membership links, gifts). */
  offerId?: string | null
  /** The offer name from the purchase plan; book-and-pay purchases only store this. */
  name?: string | null
  /** Set when the purchase came through a special offer link. */
  specialOfferId?: string | null
  /** Class packs only: when every credit was used and the last class booked with it had started. */
  finishedAt?: Date | null
}

export type SegmentPurchaseHistory = {
  purchases: readonly SegmentPurchase[]
  hasActiveMembership: boolean
}

/** Rule fields that need purchase history loaded. */
export const SEGMENT_PURCHASE_FIELDS: ReadonlySet<string> = new Set([
  "purchased_product",
  "used_up_product",
  "intro_purchase",
  "bought_since_intro",
  "purchase_recent",
  "active_membership",
])

/** Rule fields whose value is a product (and so are widened with today's products). */
export const SEGMENT_PRODUCT_FIELDS: ReadonlySet<string> = new Set(["purchased_product", "used_up_product"])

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

function categoriesFor(kind: string): ReadonlySet<SegmentPurchase["category"]> {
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

// --- "Bought a product" ------------------------------------------------------------------------
//
// A product is anything the studio sells: an intro offer, a class pack or a
// membership from the booking flow, a special offer link, a gift voucher or a
// drop-in class. The rule value is JSON, so ids containing ":" (special-offer
// pack ids) never need splitting.

export type SegmentProductType = "intro" | "pack" | "membership" | "single" | "special" | "gift"

/**
 * t = type; id = the special-offer id or the plan's offerId; n = the display name.
 * ids / ns = every offer id and every name the product has had (a location's own
 * copy of an offer can keep an older name). Book-and-pay purchases only store the
 * name, so a purchase WITH an offer id is matched on ids, one without on names.
 */
export type SegmentProduct = {
  t: SegmentProductType
  id?: string | null
  n?: string | null
  ids?: string[]
  ns?: string[]
}

export type SegmentProductRuleValue = { product: SegmentProduct | null; days: number | null; nothingSince: boolean }

const PRODUCT_TYPES: ReadonlySet<string> = new Set(["intro", "pack", "membership", "single", "special", "gift"])

/** How "any" products read in a sentence ("Bought a gift voucher"). */
const GENERIC_PRODUCT_NAMES: Partial<Record<SegmentProductType, string>> = {
  gift: "a gift voucher",
  single: "a drop-in class",
  intro: "an intro offer",
  pack: "a class pack",
  membership: "a membership",
}

export function normalizeProductName(value: string | null | undefined) {
  return (value || "").trim().replace(/\s+/g, " ").toLowerCase()
}

function cleanText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function cleanList(values: unknown, extra: string | null) {
  const list = Array.isArray(values) ? values.map(cleanText).filter((value): value is string => Boolean(value)) : []
  if (extra) list.unshift(extra)
  return [...new Set(list)]
}

function cleanProduct(input: unknown): SegmentProduct | null {
  if (!input || typeof input !== "object") return null
  const record = input as { t?: unknown; id?: unknown; n?: unknown; ids?: unknown; ns?: unknown }
  if (typeof record.t !== "string" || !PRODUCT_TYPES.has(record.t)) return null
  const id = cleanText(record.id)
  const n = cleanText(record.n)
  if (record.t === "special" && !id) return null
  const ids = cleanList(record.ids, id)
  const ns = cleanList(record.ns, n)
  return {
    t: record.t as SegmentProductType,
    id: id || ids[0] || null,
    n: n || ns[0] || null,
    ...(ids.length > 0 ? { ids } : {}),
    ...(ns.length > 0 ? { ns } : {}),
  }
}

export function segmentProductIds(product: SegmentProduct) {
  return cleanList(product.ids, cleanText(product.id))
}

export function segmentProductNames(product: SegmentProduct) {
  return cleanList(product.ns, cleanText(product.n)).map(normalizeProductName)
}

/** Stable identity for a product (the product picker's option value). */
export function segmentProductKey(product: SegmentProduct) {
  const ids = segmentProductIds(product).sort()
  return JSON.stringify({ t: product.t, ids, ns: ids.length > 0 ? [] : [...new Set(segmentProductNames(product))].sort() })
}

export function encodeProductRuleValue(value: { product: SegmentProduct; days?: number | null; nothingSince?: boolean }) {
  const product = cleanProduct(value.product)
  return JSON.stringify({
    product,
    days: typeof value.days === "number" && Number.isFinite(value.days) ? Math.max(0, Math.round(value.days)) : null,
    nothingSince: Boolean(value.nothingSince),
  })
}

export function parseProductRuleValue(raw: unknown): SegmentProductRuleValue {
  const empty: SegmentProductRuleValue = { product: null, days: null, nothingSince: false }
  if (typeof raw !== "string" || !raw.trim()) return empty
  try {
    const parsed = JSON.parse(raw) as { product?: unknown; days?: unknown; nothingSince?: unknown }
    return {
      product: cleanProduct(parsed.product),
      // An empty box is "no number yet", never 0 (0 would mean "today only").
      days: parsed.days == null || parsed.days === "" ? null : parseDays(parsed.days),
      nothingSince: parsed.nothingSince === true,
    }
  } catch {
    return empty
  }
}

function isGenericProduct(product: SegmentProduct) {
  return segmentProductIds(product).length === 0 && segmentProductNames(product).length === 0
}

function sharesId(a: SegmentProduct, b: SegmentProduct) {
  const ids = new Set(segmentProductIds(a))
  return segmentProductIds(b).some((id) => ids.has(id))
}

function sharesName(a: SegmentProduct, b: SegmentProduct) {
  const names = new Set(segmentProductNames(a))
  return segmentProductNames(b).some((name) => names.has(name))
}

/**
 * The picker option a saved rule belongs to: same type, sharing an id (preferred)
 * or a name. A saved rule is a snapshot, so it may no longer equal any option exactly.
 */
export function findMatchingProductOption<T extends { product: SegmentProduct }>(saved: SegmentProduct, options: readonly T[]): T | null {
  const sameType = options.filter((option) => option.product.t === saved.t)
  if (isGenericProduct(saved)) return sameType.find((option) => isGenericProduct(option.product)) || null
  return sameType.find((option) => sharesId(saved, option.product)) || sameType.find((option) => sharesName(saved, option.product)) || null
}

/**
 * A saved rule holds the ids and names its product had when it was saved. Before
 * matching, it is widened with today's options that share an id or a name with it,
 * so an offer copied under a new id, or renamed later, still finds every buyer.
 */
export function widenSegmentProduct(saved: SegmentProduct, options: readonly SegmentProduct[]): SegmentProduct {
  if (saved.t === "special" || isGenericProduct(saved)) return saved
  const ids = new Set(segmentProductIds(saved))
  const names = new Map<string, string>()
  for (const name of cleanList(saved.ns, cleanText(saved.n))) names.set(normalizeProductName(name), name)
  for (const option of options) {
    if (option.t !== saved.t || isGenericProduct(option)) continue
    const idOverlap = sharesId(saved, option)
    if (!idOverlap && !sharesName(saved, option)) continue
    // A shared id means the same offer: take its ids and names. A shared name alone may be a
    // different offer that reused the name, so only the name is taken, never its ids.
    if (idOverlap) for (const id of segmentProductIds(option)) ids.add(id)
    for (const name of cleanList(option.ns, cleanText(option.n))) {
      const key = normalizeProductName(name)
      if (!names.has(key)) names.set(key, name)
    }
  }
  const idList = [...ids]
  const nameList = [...names.values()]
  return { ...saved, ...(idList.length > 0 ? { ids: idList } : {}), ...(nameList.length > 0 ? { ns: nameList } : {}) }
}

/** A purchase with an offer id matches on ids only; one without (book-and-pay) matches on names. */
function matchesIdsOrNames(purchase: SegmentPurchase, product: SegmentProduct) {
  const ids = segmentProductIds(product)
  const names = segmentProductNames(product)
  if (ids.length === 0 && names.length === 0) return true
  if (purchase.offerId) return ids.includes(purchase.offerId)
  return Boolean(purchase.name && names.includes(normalizeProductName(purchase.name)))
}

export function purchaseMatchesProduct(purchase: SegmentPurchase, product: SegmentProduct) {
  if (product.t === "special") {
    return Boolean(purchase.specialOfferId && segmentProductIds(product).includes(purchase.specialOfferId))
  }
  if (product.t === "gift") return purchase.category === "gift" && matchesIdsOrNames(purchase, product)
  if (purchase.category !== product.t) return false
  // A special offer is its own product, even though it is sold as a class pack.
  if (purchase.specialOfferId) return false
  return matchesIdsOrNames(purchase, product)
}

function matchesProductCondition(history: SegmentPurchaseHistory, operator: string, value: unknown, now: Date) {
  const { product, days, nothingSince } = parseProductRuleValue(value)
  if (!product) return false
  const matches = history.purchases.filter((purchase) => purchaseMatchesProduct(purchase, product))
  if (operator === "never") return matches.length === 0
  if (matches.length === 0) return false
  if (operator === "within_days") {
    if (days == null || !matches.some((purchase) => daysBetween(purchase.at, now) <= days)) return false
  } else if (operator !== "ever") {
    return false
  }
  if (!nothingSince) return true
  // "and nothing since": nothing bought for themselves after their latest purchase of this product.
  const latest = matches.reduce((best, purchase) => (purchase.at.getTime() > best.at.getTime() ? purchase : best))
  return !history.purchases.some(
    (purchase) =>
      purchase.category !== "gift" &&
      purchase.at.getTime() > latest.at.getTime() &&
      !(purchase.id && latest.id && purchase.id === latest.id)
  )
}

/**
 * "Used up a product": they bought it and have used every credit it gave, with the last class
 * already started. within_days = finished in the last N days (the right rule for a "joins a group"
 * email); ever = finished at any time. "and nothing since" = nothing bought after that purchase.
 */
function matchesUsedUpCondition(history: SegmentPurchaseHistory, operator: string, value: unknown, now: Date) {
  const { product, days, nothingSince } = parseProductRuleValue(value)
  if (!product) return false
  const finished = history.purchases.filter(
    (purchase) => purchase.finishedAt && purchaseMatchesProduct(purchase, product)
  )
  if (finished.length === 0) return false
  if (operator === "within_days") {
    if (days == null || !finished.some((purchase) => daysBetween(purchase.finishedAt as Date, now) <= days)) return false
  } else if (operator !== "ever") {
    return false
  }
  if (!nothingSince) return true
  const latest = finished.reduce((best, purchase) => (purchase.at.getTime() > best.at.getTime() ? purchase : best))
  return !history.purchases.some(
    (purchase) =>
      purchase.category !== "gift" &&
      purchase.at.getTime() > latest.at.getTime() &&
      !(purchase.id && latest.id && purchase.id === latest.id)
  )
}

export function matchesPurchaseCondition(
  history: SegmentPurchaseHistory,
  condition: { field: string; operator: string; value?: string | number | null },
  now: Date
): boolean {
  switch (condition.field) {
    case "purchased_product":
      return matchesProductCondition(history, condition.operator, condition.value, now)
    case "used_up_product":
      return matchesUsedUpCondition(history, condition.operator, condition.value, now)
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
export function describePurchaseCondition(condition: {
  field: string
  operator: string
  value?: string | number | null
  valueLabel?: string | null
}) {
  switch (condition.field) {
    case "purchased_product": {
      const { product, days, nothingSince } = parseProductRuleValue(condition.value)
      const generic =
        product && segmentProductIds(product).length === 0 && segmentProductNames(product).length === 0
          ? GENERIC_PRODUCT_NAMES[product.t]
          : null
      const name = generic || condition.valueLabel?.trim() || product?.n || "a product"
      if (condition.operator === "never") return `Never bought ${name}`
      const when = condition.operator === "within_days" ? ` in the last ${days ?? "?"} days` : ""
      return `Bought ${name}${when}${nothingSince ? ", and nothing since" : ""}`
    }
    case "used_up_product": {
      const { product, days, nothingSince } = parseProductRuleValue(condition.value)
      const generic =
        product && segmentProductIds(product).length === 0 && segmentProductNames(product).length === 0
          ? GENERIC_PRODUCT_NAMES[product.t]
          : null
      const name = generic || condition.valueLabel?.trim() || product?.n || "a product"
      const when = condition.operator === "within_days" ? ` in the last ${days ?? "?"} days` : ""
      return `Used up ${name}${when}${nothingSince ? ", and bought nothing since" : ""}`
    }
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

/** Ready-made group: finished the intro offer this week, has no credits left and bought nothing since. */
export const FINISHED_INTRO_PRESET = {
  name: "Just finished their intro offer",
  description: "Used their last intro offer class in the last 7 days, has no credits left and hasn't bought anything since. Pair it with a \u201cJoins a group\u201d automatic email to send the next offer.",
  rules: {
    operator: "AND" as const,
    conditions: [
      { field: "used_up_product", operator: "within_days", value: encodeProductRuleValue({ product: { t: "intro" }, days: 7, nothingSince: true }) },
      { field: "credits", operator: "lte", value: "0" },
    ],
  },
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
