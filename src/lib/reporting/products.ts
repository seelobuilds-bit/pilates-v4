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
  client: { id: string }
}

function productKey(kind: "PACK" | "MEMBERSHIP", title: string) {
  return `${kind}:${title.trim().toLocaleLowerCase()}`
}

export function buildProductReport(args: {
  grants: ProductGrantLike[]
  membershipPlans: MembershipPlanLike[]
  now?: Date
}) {
  const now = args.now || new Date()
  const rows = new Map<
    string,
    {
      kind: "PACK" | "MEMBERSHIP"
      title: string
      holderIds: Set<string>
      activeEntitlementCount: number
      purchaseCount: number
      remainingCredits: number
      lastPurchasedAt: Date | null
    }
  >()

  const ensureRow = (kind: "PACK" | "MEMBERSHIP", title: string) => {
    const key = productKey(kind, title)
    const existing = rows.get(key)
    if (existing) return existing
    const created = {
      kind,
      title: title.trim() || (kind === "PACK" ? "Untitled package" : "Untitled membership"),
      holderIds: new Set<string>(),
      activeEntitlementCount: 0,
      purchaseCount: 0,
      remainingCredits: 0,
      lastPurchasedAt: null as Date | null,
    }
    rows.set(key, created)
    return created
  }

  for (const grant of args.grants) {
    const kind = grant.kind.toUpperCase()
    if (kind !== "PACK" && kind !== "MEMBERSHIP") continue
    const row = ensureRow(kind, grant.title)
    row.purchaseCount += 1
    if (!row.lastPurchasedAt || grant.grantedAt > row.lastPurchasedAt) {
      row.lastPurchasedAt = grant.grantedAt
    }
    const isCurrent =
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
    const status = plan.status.toLowerCase()
    const isCurrent =
      !["cancelled", "canceled", "expired", "ended"].includes(status) &&
      (!plan.startDate || plan.startDate <= now) &&
      (!plan.endDate || plan.endDate > now)
    if (!isCurrent) continue
    ensureRow("MEMBERSHIP", plan.title).holderIds.add(plan.client.id)
  }

  const products = Array.from(rows.values())
    .map((row) => ({
      kind: row.kind,
      title: row.title,
      holderCount: row.holderIds.size,
      activeEntitlementCount: row.activeEntitlementCount,
      purchaseCount: row.purchaseCount,
      remainingCredits: row.remainingCredits,
      lastPurchasedAt: row.lastPurchasedAt,
    }))
    .sort((left, right) =>
      right.holderCount - left.holderCount ||
      right.purchaseCount - left.purchaseCount ||
      left.title.localeCompare(right.title)
    )

  const recentPurchases = [...args.grants]
    .sort((left, right) => right.grantedAt.getTime() - left.grantedAt.getTime())
    .slice(0, 50)
    .filter((grant) => ["PACK", "MEMBERSHIP"].includes(grant.kind.toUpperCase()))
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

  return { products, recentPurchases }
}
