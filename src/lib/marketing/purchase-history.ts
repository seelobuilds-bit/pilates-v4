export const MARKETING_PURCHASE_TYPES = ["single", "intro", "pack", "membership"] as const

export type MarketingPurchaseType = (typeof MARKETING_PURCHASE_TYPES)[number]

type PurchaseHistoryInput = {
  payments?: Array<{ bookingSettlementPlan?: unknown }>
  creditGrants?: Array<{ kind?: unknown; metadata?: unknown }>
  bookingPlans?: Array<{ kind?: unknown; metadata?: unknown }>
}

function parseRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      return parseRecord(JSON.parse(value))
    } catch {
      return null
    }
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

export function normalizeMarketingPurchaseType(value: unknown): MarketingPurchaseType | null {
  if (typeof value !== "string") return null
  const normalized = value.trim().toLowerCase()
  if (normalized === "recurring" || normalized === "subscription") return "membership"
  if (MARKETING_PURCHASE_TYPES.includes(normalized as MarketingPurchaseType)) {
    return normalized as MarketingPurchaseType
  }
  return null
}

function purchaseTypeFromRecord(value: unknown) {
  const record = parseRecord(value)
  if (!record) return null
  return normalizeMarketingPurchaseType(record.bookingType || record.purchaseType || record.kind)
}

export function collectMarketingPurchaseTypes(input: PurchaseHistoryInput) {
  const purchaseTypes = new Set<MarketingPurchaseType>()

  for (const payment of input.payments || []) {
    const purchaseType = purchaseTypeFromRecord(payment.bookingSettlementPlan)
    if (purchaseType) purchaseTypes.add(purchaseType)
  }

  for (const grant of input.creditGrants || []) {
    const purchaseType = purchaseTypeFromRecord(grant.metadata)
    if (purchaseType) {
      purchaseTypes.add(purchaseType)
      continue
    }

    if (String(grant.kind || "").trim().toUpperCase() === "MEMBERSHIP") {
      purchaseTypes.add("membership")
    }
  }

  for (const plan of input.bookingPlans || []) {
    const metadataPurchaseType = purchaseTypeFromRecord(plan.metadata)
    if (metadataPurchaseType) {
      purchaseTypes.add(metadataPurchaseType)
      continue
    }

    const kind = String(plan.kind || "").trim().toLowerCase()
    if (kind.includes("membership") || kind.includes("subscription") || kind === "recurring") {
      purchaseTypes.add("membership")
    } else if (kind.includes("pack")) {
      purchaseTypes.add("pack")
    }
  }

  return purchaseTypes
}
