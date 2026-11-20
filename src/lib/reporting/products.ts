// "Packs and memberships": who holds each product now, and how many were sold.
//
// Rows are grouped by product name (spacing and capital letters ignored), and
// credits carried over from an earlier booking system (LegitFit) are kept apart
// from what the studio sells today, so old names do not crowd the list. A
// credit counts as held only while the customer could still use it: active,
// started, not expired, credits left, and its payment not refunded (the same
// rule the booking pages use).

import { isCreditPaymentSnapshotEligible, type CreditPaymentEligibilitySnapshot } from "../location-scoped-credits"
import { normalizeProductName } from "../segment-purchases"
import { pickDisplayName, revenueCategoryFromProductName } from "./revenue-sources"

export type ProductType = "membership" | "pack" | "intro" | "single"

export const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
  membership: "Membership",
  pack: "Class pack",
  intro: "Intro offer",
  single: "Single class",
}

const PRODUCT_TYPE_ORDER: Record<ProductType, number> = { membership: 0, pack: 1, intro: 2, single: 3 }

/** Membership plan states that still give the customer a membership today. */
const CURRENT_MEMBERSHIP_PLAN_STATUSES = new Set(["active", "ending"])

export type ProductGrantLike = {
  id: string
  kind: string
  status: string
  title: string
  totalCredits: number
  remainingCredits: number
  startsAt: Date
  expiresAt: Date | null
  grantedAt: Date
  amountPaid: number | null
  currency: string | null
  source?: string | null
  /** Null = no payment (added by staff or imported). Undefined = not loaded. */
  payment?: CreditPaymentEligibilitySnapshot | null
  client: { id: string; firstName: string; lastName: string; email: string }
  location: { id: string; name: string } | null
}

export type MembershipPlanLike = {
  id: string
  kind: string
  status: string
  title: string
  startDate: Date | null
  endDate: Date | null
  source?: string | null
  client: { id: string }
}

/** What the studio sells today, from its booking settings. */
export type ProductCatalogueEntry = { type: ProductType; names: string[] }

export type ProductReportRow = {
  kind: "PACK" | "MEMBERSHIP"
  type: ProductType
  title: string
  holderCount: number
  activeEntitlementCount: number
  purchaseCount: number
  purchasesInPeriod: number
  remainingCredits: number
  lastPurchasedAt: Date | null
}

export function isImportedProductSource(source: string | null | undefined) {
  return /^legitfit/i.test((source || "").trim())
}

function productType(kind: "PACK" | "MEMBERSHIP", title: string, totalCredits: number | null): ProductType {
  if (kind === "MEMBERSHIP") return "membership"
  const category = revenueCategoryFromProductName(title, totalCredits)
  if (category === "intro") return "intro"
  if (category === "dropin") return "single"
  if (category === "membership") return "membership"
  return "pack"
}

function rowType(
  catalogueType: ProductType | undefined,
  kind: "PACK" | "MEMBERSHIP",
  title: string,
  usualCredits: number | null
): ProductType {
  // A one-credit "pack" in the booking settings is sold as a single class.
  if (catalogueType === "pack" && kind === "PACK" && usualCredits === 1) return "single"
  return catalogueType || productType(kind, title, usualCredits)
}

type Row = {
  kind: "PACK" | "MEMBERSHIP"
  names: Map<string, number>
  credits: Map<number, number>
  holderIds: Set<string>
  activeEntitlementCount: number
  purchaseCount: number
  purchasesInPeriod: number
  remainingCredits: number
  lastPurchasedAt: Date | null
  /** Every grant and plan in this row came from the old system. */
  imported: boolean
}

export function buildProductReport(args: {
  grants: ProductGrantLike[]
  membershipPlans: MembershipPlanLike[]
  catalogue?: ProductCatalogueEntry[]
  period?: { startDate: Date; endDate: Date } | null
  now?: Date
}) {
  const now = args.now || new Date()
  const catalogueTypes = new Map<string, ProductType>()
  for (const entry of args.catalogue || []) {
    for (const name of entry.names) {
      const key = normalizeProductName(name)
      if (key && !catalogueTypes.has(key)) catalogueTypes.set(key, entry.type)
    }
  }

  const rows = new Map<string, Row>()
  const ensureRow = (kind: "PACK" | "MEMBERSHIP", title: string, imported: boolean) => {
    const name = title.replace(/\s+/g, " ").trim() || (kind === "PACK" ? "Untitled package" : "Untitled membership")
    const key = `${kind}:${normalizeProductName(name)}`
    const row =
      rows.get(key) ||
      {
        kind,
        names: new Map<string, number>(),
        credits: new Map<number, number>(),
        holderIds: new Set<string>(),
        activeEntitlementCount: 0,
        purchaseCount: 0,
        purchasesInPeriod: 0,
        remainingCredits: 0,
        lastPurchasedAt: null as Date | null,
        imported: true,
      }
    row.names.set(name, (row.names.get(name) || 0) + 1)
    row.imported = row.imported && imported
    rows.set(key, row)
    return row
  }

  for (const grant of args.grants) {
    const kind = grant.kind.toUpperCase()
    if (kind !== "PACK" && kind !== "MEMBERSHIP") continue
    const row = ensureRow(kind, grant.title, isImportedProductSource(grant.source))
    row.credits.set(grant.totalCredits, (row.credits.get(grant.totalCredits) || 0) + 1)
    const paymentEligible = grant.payment === undefined || isCreditPaymentSnapshotEligible(grant.payment)

    if (paymentEligible) {
      row.purchaseCount += 1
      if (args.period && grant.grantedAt >= args.period.startDate && grant.grantedAt < args.period.endDate) {
        row.purchasesInPeriod += 1
      }
      if (!row.lastPurchasedAt || grant.grantedAt > row.lastPurchasedAt) {
        row.lastPurchasedAt = grant.grantedAt
      }
    }

    const isCurrent =
      paymentEligible &&
      grant.status === "ACTIVE" &&
      grant.startsAt <= now &&
      (!grant.expiresAt || grant.expiresAt > now) &&
      (kind === "MEMBERSHIP" || grant.remainingCredits > 0)
    if (isCurrent) {
      row.holderIds.add(grant.client.id)
      row.activeEntitlementCount += 1
      row.remainingCredits += Math.max(0, grant.remainingCredits)
    }
  }

  for (const plan of args.membershipPlans) {
    if (plan.kind.toUpperCase() !== "MEMBERSHIP") continue
    const isCurrent =
      CURRENT_MEMBERSHIP_PLAN_STATUSES.has(plan.status.toLowerCase()) &&
      (!plan.startDate || plan.startDate <= now) &&
      (!plan.endDate || plan.endDate > now)
    if (!isCurrent) continue
    ensureRow("MEMBERSHIP", plan.title, isImportedProductSource(plan.source)).holderIds.add(plan.client.id)
  }

  const toOutput = (row: Row): { row: ProductReportRow; imported: boolean } => {
    const title = pickDisplayName(row.names)
    const usualCredits = Array.from(row.credits.entries()).sort((left, right) => right[1] - left[1])[0]?.[0] ?? null
    return {
      row: {
        kind: row.kind,
        type: rowType(catalogueTypes.get(normalizeProductName(title)), row.kind, title, usualCredits),
        title,
        holderCount: row.holderIds.size,
        activeEntitlementCount: row.activeEntitlementCount,
        purchaseCount: row.purchaseCount,
        purchasesInPeriod: row.purchasesInPeriod,
        remainingCredits: row.remainingCredits,
        lastPurchasedAt: row.lastPurchasedAt,
      },
      imported: row.imported,
    }
  }

  const sortRows = (left: ProductReportRow, right: ProductReportRow) =>
    right.holderCount - left.holderCount ||
    right.purchasesInPeriod - left.purchasesInPeriod ||
    PRODUCT_TYPE_ORDER[left.type] - PRODUCT_TYPE_ORDER[right.type] ||
    left.title.localeCompare(right.title, undefined, { numeric: true })

  const all = Array.from(rows.values()).map(toOutput)
  // Today's products: anything someone holds now or bought in this period.
  // Older products nobody holds any more are left out.
  const products = all
    .filter(({ row, imported }) => !imported && (row.holderCount > 0 || row.purchasesInPeriod > 0))
    .map(({ row }) => row)
    .sort(sortRows)
  const importedProducts = all
    .filter(({ row, imported }) => imported && row.holderCount > 0)
    .map(({ row }) => row)
    .sort(sortRows)

  const importedHolderIds = new Set<string>()
  for (const grant of args.grants) {
    const kind = grant.kind.toUpperCase()
    if ((kind !== "PACK" && kind !== "MEMBERSHIP") || !isImportedProductSource(grant.source)) continue
    const paymentEligible = grant.payment === undefined || isCreditPaymentSnapshotEligible(grant.payment)
    if (
      paymentEligible &&
      grant.status === "ACTIVE" &&
      grant.startsAt <= now &&
      (!grant.expiresAt || grant.expiresAt > now) &&
      (kind === "MEMBERSHIP" || grant.remainingCredits > 0)
    ) {
      importedHolderIds.add(grant.client.id)
    }
  }

  const recentPurchases = args.grants
    .filter((grant) => ["PACK", "MEMBERSHIP"].includes(grant.kind.toUpperCase()))
    .filter((grant) => !isImportedProductSource(grant.source))
    .filter((grant) => grant.payment === undefined || isCreditPaymentSnapshotEligible(grant.payment))
    .sort((left, right) => right.grantedAt.getTime() - left.grantedAt.getTime())
    .slice(0, 50)
    .map((grant) => ({
      id: grant.id,
      kind: grant.kind.toUpperCase() as "PACK" | "MEMBERSHIP",
      title: grant.title,
      purchasedAt: grant.grantedAt,
      amountPaid: grant.amountPaid,
      currency: grant.currency,
      client: grant.client,
      location: grant.location,
    }))

  return {
    products,
    importedProducts,
    importedSummary: {
      holderCount: importedHolderIds.size,
      remainingCredits: importedProducts.reduce((sum, row) => sum + row.remainingCredits, 0),
    },
    recentPurchases,
  }
}
