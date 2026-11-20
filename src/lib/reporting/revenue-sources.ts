// "Revenue by source": what customers paid for, grouped the way a studio owner
// thinks about it (memberships, class packs, intro offers, drop-in classes …)
// with the product names inside each group.
//
// One payment is one sale. A pack bought together with a first class is a pack
// sale, not a class sale: the class was paid for with one of the pack's credits.
// Only a class paid for on its own is a drop-in, and only drop-ins are named
// after their class. Pure: callers pass the rows.

import { normalizeProductName } from "../segment-purchases"

export type RevenueSourceCategory =
  | "membership"
  | "pack"
  | "intro"
  | "dropin"
  | "gift"
  | "vault"
  | "store"
  | "other"

export const REVENUE_SOURCE_CATEGORIES: Record<RevenueSourceCategory, { label: string; order: number }> = {
  membership: { label: "Memberships", order: 0 },
  pack: { label: "Class packs", order: 1 },
  intro: { label: "Intro offers", order: 2 },
  dropin: { label: "Drop-in classes", order: 3 },
  gift: { label: "Gift vouchers", order: 4 },
  vault: { label: "On-demand videos", order: 5 },
  store: { label: "Shop", order: 6 },
  other: { label: "Other payments", order: 7 },
}

export type RevenueSale = {
  category: RevenueSourceCategory
  /** The product sold. Null for a drop-in booking: each class is named after its class type. */
  product: string | null
}

export type RevenueSaleInput = {
  origin?: string | null
  description?: string | null
  /** Purchase plan fields (Payment.bookingSettlementPlan), when the payment has one. */
  saleBookingType?: string | null
  salePurchaseKind?: string | null
  salePlanKind?: string | null
  saleName?: string | null
  creditGrants?: Array<{ kind?: string | null; title: string; totalCredits?: number | null }>
  hasBookings: boolean
}

function cleanName(value: string | null | undefined) {
  const text = (value || "").replace(/\s+/g, " ").trim()
  return text || null
}

/**
 * A product name's group when no purchase plan says it. Used for older sales
 * (and sales imported from a previous booking system) that only kept a name.
 */
export function revenueCategoryFromProductName(
  name: string | null | undefined,
  totalCredits?: number | null
): Exclude<RevenueSourceCategory, "gift" | "vault" | "store" | "other"> {
  const text = (name || "").toLowerCase()
  if (/\bintro/.test(text)) return "intro"
  if (/\bmembership/.test(text)) return "membership"
  if (
    /\bdrop[\s-]?in\b/.test(text) ||
    /\bsingle\b/.test(text) ||
    /(^|\s)(1|one)\s+class\b/.test(text) ||
    totalCredits === 1
  ) {
    return "dropin"
  }
  return "pack"
}

const PRODUCT_WORDS = /\b(intro|membership|pack|pass|credits?|single|drop[\s-]?in|voucher|gift)\b/i
const GENERIC_DROP_IN = /^(single class|single|drop[\s-]?in(\s+class)?)$/i

/**
 * Older payments only kept a description: "LegitFit Package: 10 Class Pass
 * (Enniskillen)", "Gift: 8 Class Pack - Riverflow", "Reformer Beginner - Intro
 * Offer", "4 Class Membership - Enniskillen".
 */
export function revenueSaleFromDescription(description: string | null | undefined): RevenueSale | null {
  const raw = cleanName(description)
  if (!raw) return null
  const text = raw.replace(/^LegitFit\s+/i, "").trim()

  const imported = text.match(
    /^(Package|Membership|Booking)(?:\s+(?:live delta|final delta|membership reconciliation))?\s*:\s*(.+)$/i
  )
  if (imported) {
    const name = cleanName(
      imported[2]
        .replace(/\.\s*Source\s+LegitFit\s+payment\s+[a-z0-9_-]+\.?\s*$/i, "")
        .replace(/\s+\([^()]+\)\.?\s*$/, "")
    )
    const type = imported[1].toLowerCase()
    if (type === "booking") return { category: "dropin", product: name }
    if (type === "membership") return { category: "membership", product: name }
    return { category: revenueCategoryFromProductName(name), product: name }
  }

  const gift = text.match(/^Gift\s*:\s*(.+)$/i)
  if (gift) {
    const [name] = gift[1].split(/\s+-\s+/)
    return { category: "gift", product: cleanName(name) }
  }

  const parts = text.split(/\s+-\s+/).map((part) => part.trim()).filter(Boolean)
  if (parts.length > 1) {
    const productPart = parts.find((part) => PRODUCT_WORDS.test(part))
    if (productPart) {
      // "Reformer Beginner - Single Class": a drop-in is named after its class.
      if (GENERIC_DROP_IN.test(productPart)) {
        const classPart = parts.find((part) => part !== productPart) || null
        return { category: "dropin", product: classPart }
      }
      return { category: revenueCategoryFromProductName(productPart), product: productPart }
    }
  }
  return null
}

function benefitGrant(grants: RevenueSaleInput["creditGrants"]) {
  const list = grants || []
  return (
    list.find((grant) => (grant.kind || "").toUpperCase() === "MEMBERSHIP") ||
    list.find((grant) => (grant.kind || "").toUpperCase() === "PACK") ||
    null
  )
}

// Payment kinds whose description the app writes itself ("Reformer Beginner -
// Intro Offer", "Gift: 8 Class Pack - Riverflow", "4 Class Membership -
// Enniskillen"), plus LegitFit imports. Staff type the description of an
// instructor charge or a desk payment, and it can hold a customer's name, so
// it is never shown as a product.
const APP_DESCRIBED_ORIGINS = new Set(["", "BOOKING", "CREDIT_PURCHASE", "GIFT", "MEMBERSHIP"])

function isOnDemandVideoSale(input: RevenueSaleInput, origin: string) {
  // The video library's checkouts are recorded as in-app purchases.
  return (
    origin === "VAULT" ||
    origin === "IN_APP_PURCHASE" ||
    /^provider_vault_/i.test(input.salePlanKind || "") ||
    /^vault_/i.test(input.salePurchaseKind || "")
  )
}

/** "Online Membership - monthly" → "Online Membership"; a course keeps its title. */
function onDemandVideoName(description: string | null | undefined) {
  const name = cleanName(description)
  if (!name) return "On-demand videos"
  if (/^vault subscription renewal$/i.test(name)) return "Video subscription renewals"
  return name.replace(/\s+-\s+(week|weekly|month|monthly|year|yearly|annual|annually)$/i, "").trim() || "On-demand videos"
}

/** What one payment paid for. */
export function classifyRevenueSale(input: RevenueSaleInput): RevenueSale {
  const origin = (input.origin || "").toUpperCase()
  const bookingType = (input.saleBookingType || "").toLowerCase()
  const planName = cleanName(input.saleName)
  const benefit = benefitGrant(input.creditGrants)
  const benefitName = cleanName(benefit?.title)
  const describable = APP_DESCRIBED_ORIGINS.has(origin) || /^LegitFit\b/i.test((input.description || "").trim())
  const described = describable ? revenueSaleFromDescription(input.description) : null

  if (origin === "GIFT" || input.salePurchaseKind === "gift_credits") {
    return {
      category: "gift",
      product:
        planName ||
        (described?.category === "gift" ? described.product : null) ||
        benefitName ||
        cleanName((input.creditGrants || [])[0]?.title) ||
        "Gift voucher",
    }
  }
  if (isOnDemandVideoSale(input, origin)) {
    return { category: "vault", product: onDemandVideoName(input.description) }
  }
  if (origin === "STORE") {
    return { category: "store", product: "Shop sales" }
  }
  if (input.salePlanKind === "membership_arrangement") {
    return { category: "membership", product: benefitName || planName || "Membership" }
  }

  switch (bookingType) {
    case "recurring":
      return { category: "membership", product: planName || benefitName || described?.product || "Membership" }
    case "intro":
      return { category: "intro", product: planName || benefitName || described?.product || "Intro offer" }
    case "pack":
      return { category: "pack", product: planName || benefitName || described?.product || "Class pack" }
    case "single":
      // A credit bought for later ("Single Class Credit") is a product; a class
      // paid for on its own is named after its class.
      if (benefit) return { category: "dropin", product: planName || benefitName }
      if (input.hasBookings) return { category: "dropin", product: null }
      return { category: "dropin", product: planName || described?.product || "Drop-in class" }
    default:
      break
  }

  if (benefit) {
    const kind = (benefit.kind || "").toUpperCase()
    return {
      category: kind === "MEMBERSHIP" ? "membership" : revenueCategoryFromProductName(benefitName, benefit.totalCredits),
      product: benefitName,
    }
  }
  if (origin === "MEMBERSHIP") {
    return {
      category: "membership",
      product: (described?.category === "membership" ? described.product : null) || "Membership renewal",
    }
  }
  if (input.hasBookings) return { category: "dropin", product: null }
  if (described) return described
  return { category: "other", product: otherPaymentName(origin) }
}

/** The name an "other" payment is shown under. Grouped by kind, not by its free-text description. */
export function otherPaymentName(origin: string | null | undefined) {
  switch ((origin || "").toUpperCase()) {
    case "INSTRUCTOR_CHARGE":
      return "Charged by an instructor"
    case "TAP_TO_PAY":
      return "Card payments at the desk"
    case "MANUAL":
      return "Payments added by hand"
    default:
      return "Other payments"
  }
}

/**
 * The spelling to show for a product sold under slightly different names: the
 * most used one, and on a tie the one with more capital letters ("4 Class
 * Membership" over "4 class membership").
 */
export function pickDisplayName(names: Map<string, number>) {
  const capitals = (value: string) => (value.match(/[A-Z]/g) || []).length
  return Array.from(names.entries()).sort(
    (left, right) =>
      right[1] - left[1] ||
      capitals(right[0]) - capitals(left[0]) ||
      left[0].localeCompare(right[0])
  )[0][0]
}

export type RevenueSourceProduct = { name: string; amount: number; sales: number }
export type RevenueSourceGroup = {
  category: RevenueSourceCategory
  label: string
  amount: number
  sales: number
  products: RevenueSourceProduct[]
}

type ProductBucket = {
  category: RevenueSourceCategory
  key: string
  names: Map<string, number>
  amount: number
  sales: Set<string>
}

/**
 * Collects amounts (already in the report's display currency) per product and
 * returns the groups biggest first. Rounded so the products of every group add
 * up to the group, and all groups to the headline total.
 */
export function createRevenueSourceAccumulator() {
  const buckets = new Map<string, ProductBucket>()

  const add = (
    category: RevenueSourceCategory,
    productName: string | null | undefined,
    amount: number,
    saleKey: string
  ) => {
    if (!Number.isFinite(amount) || Math.abs(amount) < 1e-9) return
    const name = cleanName(productName) || REVENUE_SOURCE_CATEGORIES[category].label
    const key = `${category}\u0000${normalizeProductName(name)}`
    const bucket = buckets.get(key) || { category, key, names: new Map<string, number>(), amount: 0, sales: new Set<string>() }
    bucket.amount += amount
    bucket.names.set(name, (bucket.names.get(name) || 0) + 1)
    if (amount > 0) bucket.sales.add(saleKey)
    buckets.set(key, bucket)
  }

  const build = (roundBuckets: (values: number[]) => number[]): RevenueSourceGroup[] => {
    const list = Array.from(buckets.values())
    const rounded = roundBuckets(list.map((bucket) => bucket.amount))
    const groups = new Map<RevenueSourceCategory, RevenueSourceGroup & { saleKeys: Set<string> }>()
    list.forEach((bucket, index) => {
      const amount = rounded[index]
      if (Math.abs(amount) < 0.005) return
      const name = pickDisplayName(bucket.names)
      const group =
        groups.get(bucket.category) ||
        {
          category: bucket.category,
          label: REVENUE_SOURCE_CATEGORIES[bucket.category].label,
          amount: 0,
          sales: 0,
          products: [],
          saleKeys: new Set<string>(),
        }
      group.amount += amount
      group.products.push({ name, amount, sales: bucket.sales.size })
      bucket.sales.forEach((sale) => group.saleKeys.add(sale))
      groups.set(bucket.category, group)
    })

    return Array.from(groups.values())
      .map(({ saleKeys, ...group }) => ({
        ...group,
        amount: Number(group.amount.toFixed(2)),
        sales: saleKeys.size,
        products: group.products.sort(
          (left, right) => right.amount - left.amount || left.name.localeCompare(right.name, undefined, { numeric: true })
        ),
      }))
      .sort(
        (left, right) =>
          right.amount - left.amount ||
          REVENUE_SOURCE_CATEGORIES[left.category].order - REVENUE_SOURCE_CATEGORIES[right.category].order
      )
  }

  return { add, build }
}
