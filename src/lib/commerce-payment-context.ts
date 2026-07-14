type JsonRecord = Record<string, unknown>

export type StorePaymentCheckoutContext = {
  kind: "store_order"
  orderId: string
  studioId: string
  clientId: string
  inventoryReservationMode: "CHECKOUT" | "CAPTURE"
}

export type VaultPaymentCheckoutContext = {
  kind: "vault_course"
  courseId: string
  studioId: string
  clientId: string
  affiliateLinkId: string | null
  pricingType: "ONE_TIME" | "SUBSCRIPTION"
  accessType: "LIFETIME" | "TIME_LIMITED" | "DRIP"
  accessDays: number | null
  subscriptionInterval: string | null
  nextBillingDate: string | null
  requiresStoredCredential: boolean
}

export type CommercePaymentCheckoutContext =
  | StorePaymentCheckoutContext
  | VaultPaymentCheckoutContext

export function canReactivateVaultEnrollment(
  enrollment: {
    status: string
    subscriptionStatus: string | null
    expiresAt: Date | null
  },
  now = new Date()
) {
  if (enrollment.status === "EXPIRED" || enrollment.status === "CANCELLED") return true
  return (
    enrollment.subscriptionStatus === "cancelled" &&
    enrollment.expiresAt !== null &&
    enrollment.expiresAt.getTime() <= now.getTime()
  )
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function requiredString(record: JsonRecord, key: string): string {
  const value = record[key]
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Payment checkout context is missing ${key}`)
  }
  return value.trim()
}

function nullableString(record: JsonRecord, key: string): string | null {
  const value = record[key]
  if (value === null || value === undefined || value === "") return null
  if (typeof value !== "string") {
    throw new Error(`Payment checkout context has an invalid ${key}`)
  }
  return value.trim() || null
}

function nullablePositiveInteger(record: JsonRecord, key: string): number | null {
  const value = record[key]
  if (value === null || value === undefined) return null
  if (!Number.isSafeInteger(value) || Number(value) <= 0) {
    throw new Error(`Payment checkout context has an invalid ${key}`)
  }
  return Number(value)
}

export function parseCommercePaymentCheckoutContext(value: unknown): CommercePaymentCheckoutContext {
  if (!isRecord(value)) throw new Error("Payment checkout context is missing")
  const kind = requiredString(value, "kind")

  if (kind === "store_order") {
    const inventoryReservationMode =
      value.inventoryReservationMode === "CAPTURE" ? "CAPTURE" : "CHECKOUT"
    return {
      kind,
      orderId: requiredString(value, "orderId"),
      studioId: requiredString(value, "studioId"),
      clientId: requiredString(value, "clientId"),
      inventoryReservationMode,
    }
  }

  if (kind === "vault_course") {
    const pricingType = requiredString(value, "pricingType")
    if (pricingType !== "ONE_TIME" && pricingType !== "SUBSCRIPTION") {
      throw new Error("Payment checkout context has an invalid pricingType")
    }
    const accessType = requiredString(value, "accessType")
    if (accessType !== "LIFETIME" && accessType !== "TIME_LIMITED" && accessType !== "DRIP") {
      throw new Error("Payment checkout context has an invalid accessType")
    }
    const nextBillingDate = nullableString(value, "nextBillingDate")
    if (nextBillingDate && Number.isNaN(Date.parse(nextBillingDate))) {
      throw new Error("Payment checkout context has an invalid nextBillingDate")
    }
    return {
      kind,
      courseId: requiredString(value, "courseId"),
      studioId: requiredString(value, "studioId"),
      clientId: requiredString(value, "clientId"),
      affiliateLinkId: nullableString(value, "affiliateLinkId"),
      pricingType,
      accessType,
      accessDays: nullablePositiveInteger(value, "accessDays"),
      subscriptionInterval: nullableString(value, "subscriptionInterval"),
      nextBillingDate,
      requiresStoredCredential: value.requiresStoredCredential === true,
    }
  }

  throw new Error(`Unsupported payment checkout context: ${kind}`)
}

export function buildNextVaultBillingDate(
  interval: string | null | undefined,
  from = new Date()
): Date {
  const normalized = (interval || "monthly").trim().toLowerCase()
  const next = new Date(from)
  const addMonthsClamped = (months: number) => {
    const requestedDay = next.getUTCDate()
    next.setUTCDate(1)
    next.setUTCMonth(next.getUTCMonth() + months)
    const lastDay = new Date(
      Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)
    ).getUTCDate()
    next.setUTCDate(Math.min(requestedDay, lastDay))
  }
  switch (normalized) {
    case "week":
    case "weekly":
      next.setUTCDate(next.getUTCDate() + 7)
      break
    case "quarter":
    case "quarterly":
      addMonthsClamped(3)
      break
    case "year":
    case "yearly":
    case "annual":
    case "annually":
      addMonthsClamped(12)
      break
    case "month":
    case "monthly":
      addMonthsClamped(1)
      break
    default:
      throw new Error(`Unsupported Vault subscription interval: ${interval}`)
  }
  return next
}
