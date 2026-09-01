import { BookingStatus, type Segment } from "@prisma/client"
import { db } from "@/lib/db"
import { getClientCreditSummaries } from "@/lib/location-scoped-credits"
import {
  collectMarketingPurchaseTypes,
  normalizeMarketingPurchaseType,
  type MarketingPurchaseType,
} from "@/lib/marketing/purchase-history"

const ACTIVE_SEGMENT_BOOKING_STATUSES: BookingStatus[] = ["CONFIRMED", "COMPLETED"]

export type SegmentCondition = {
  field: string
  operator: string
  value?: string | number | null
  label?: string | null
}

export type SegmentRules = {
  operator: "AND" | "OR"
  conditions: SegmentCondition[]
}

type SegmentClientRecord = Awaited<ReturnType<typeof loadSegmentClientRecords>>[number]

type SegmentSnapshot = {
  clientId: string
  firstName: string
  lastName: string
  email: string
  phone: string | null
  credits: number
  isActive: boolean
  createdAt: Date
  birthday: Date | null
  totalBookings: number
  bookingsLast30Days: number
  lastBookingAt: Date | null
  daysSinceLastBooking: number | null
  preferredLocationId: string | null
  preferredLocationName: string | null
  attendedClassTypeIds: Set<string>
  attendedClassTypeNames: Set<string>
  purchasedTypes: Set<MarketingPurchaseType>
  lastEmailOpenedAt: Date | null
}

export type SegmentClientSummary = {
  id: string
  firstName: string
  lastName: string
  email: string
  phone: string | null
  credits: number
  isActive: boolean
  createdAt: string
  totalBookings: number
  lastBookingAt: string | null
}

export type SegmentSummary = {
  id: string
  name: string
  description: string | null
  type: "dynamic"
  clientCount: number
  lastCalculated: string | null
  conditions: string[]
}

function coerceSegmentRules(input: unknown): SegmentRules {
  if (typeof input === "string") {
    try {
      return coerceSegmentRules(JSON.parse(input))
    } catch {
      return { operator: "AND", conditions: [] }
    }
  }

  if (!input || typeof input !== "object") {
    return { operator: "AND", conditions: [] }
  }

  const value = input as { operator?: unknown; conditions?: unknown }
  const operator = value.operator === "OR" ? "OR" : "AND"
  const conditions: SegmentCondition[] = Array.isArray(value.conditions)
    ? value.conditions.flatMap((condition) => {
        if (!condition || typeof condition !== "object") return []
        const row = condition as { field?: unknown; operator?: unknown; value?: unknown; label?: unknown }
        const field = typeof row.field === "string" ? row.field.trim() : ""
        const condOperator = typeof row.operator === "string" ? row.operator.trim() : ""
        if (!field || !condOperator) return []
        return [
          {
            field,
            operator: condOperator,
            value:
              typeof row.value === "string" || typeof row.value === "number"
                ? row.value
                : row.value == null
                  ? null
                  : String(row.value),
            label: typeof row.label === "string" && row.label.trim() ? row.label.trim() : null,
          },
        ]
      })
    : []

  return { operator, conditions }
}

export function serializeSegmentRules(rules: unknown) {
  return JSON.stringify(coerceSegmentRules(rules))
}

function monthNameToNumber(value: string) {
  const normalized = value.trim().toLowerCase()
  const months = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
  ]
  const monthIndex = months.findIndex((month) => month.startsWith(normalized))
  return monthIndex >= 0 ? monthIndex + 1 : null
}

function parseDateValue(value: string | number | null | undefined) {
  if (typeof value !== "string") return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function parseNumberValue(value: string | number | null | undefined) {
  if (typeof value === "number") return value
  if (typeof value !== "string") return null
  const normalized = Number(value)
  return Number.isFinite(normalized) ? normalized : null
}

function parseBetweenRange(value: string | number | null | undefined) {
  if (typeof value === "number") return [value, value] as const
  if (typeof value !== "string") return null
  const parts = value.split(/\s*[-,:]\s*/).map((part) => Number(part.trim())).filter((part) => Number.isFinite(part))
  if (parts.length < 2) return null
  const [first, second] = parts
  return [Math.min(first, second), Math.max(first, second)] as const
}

function differenceInDays(from: Date, to: Date) {
  return Math.floor((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24))
}

function matchesNumericValue(actual: number, operator: string, value: string | number | null | undefined) {
  const numericValue = parseNumberValue(value)
  if (operator === "between") {
    const range = parseBetweenRange(value)
    return range ? actual >= range[0] && actual <= range[1] : false
  }
  if (numericValue == null) return false
  switch (operator) {
    case "gte":
      return actual >= numericValue
    case "lte":
      return actual <= numericValue
    case "eq":
      return actual === numericValue
    default:
      return false
  }
}

function matchesDateRecency(actual: Date | null, operator: string, value: string | number | null | undefined, now: Date) {
  if (!actual) {
    return operator === "not_within_days"
  }

  if (operator === "within_days" || operator === "not_within_days") {
    const days = parseNumberValue(value)
    if (days == null) return false
    const delta = differenceInDays(actual, now)
    return operator === "within_days" ? delta <= days : delta > days
  }

  const targetDate = parseDateValue(value)
  if (!targetDate) return false
  if (operator === "before") {
    return actual.getTime() < targetDate.getTime()
  }
  if (operator === "after") {
    return actual.getTime() > targetDate.getTime()
  }
  return false
}

function loadSegmentClientRecords(studioId: string, clientIds?: string[]) {
  return db.client.findMany({
    where: {
      studioId,
      ...(clientIds && clientIds.length > 0 ? { id: { in: clientIds } } : {}),
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      credits: true,
      isActive: true,
      createdAt: true,
      birthday: true,
      bookings: {
        where: { status: { in: ACTIVE_SEGMENT_BOOKING_STATUSES } },
        select: {
          id: true,
          createdAt: true,
          classSession: {
            select: {
              startTime: true,
              locationId: true,
              location: { select: { name: true } },
              classTypeId: true,
              classType: { select: { name: true } },
            },
          },
        },
      },
      messages: {
        where: {
          channel: "EMAIL",
          direction: "OUTBOUND",
        },
        select: {
          openedAt: true,
          createdAt: true,
        },
      },
      payments: {
        where: { status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] } },
        select: { bookingSettlementPlan: true },
      },
      creditGrants: {
        where: { status: { notIn: ["REFUNDED", "VOID"] } },
        select: { kind: true, metadata: true },
      },
      bookingPlans: {
        select: { kind: true, metadata: true },
      },
    },
    orderBy: { createdAt: "desc" },
  })
}

function buildSegmentSnapshot(client: SegmentClientRecord, now: Date): SegmentSnapshot {
  const sortedBookings = [...client.bookings].sort((left, right) => {
    const leftDate = left.classSession.startTime ?? left.createdAt
    const rightDate = right.classSession.startTime ?? right.createdAt
    return rightDate.getTime() - leftDate.getTime()
  })
  const lastBookingAt = sortedBookings[0]?.classSession.startTime ?? sortedBookings[0]?.createdAt ?? null
  const bookingsLast30Days = client.bookings.filter((booking) => {
    const bookingDate = booking.classSession.startTime ?? booking.createdAt
    return differenceInDays(bookingDate, now) <= 30
  }).length

  const locationCounts = new Map<string, { id: string; name: string; count: number }>()
  const attendedClassTypeIds = new Set<string>()
  const attendedClassTypeNames = new Set<string>()

  for (const booking of client.bookings) {
    if (booking.classSession.locationId) {
      const current = locationCounts.get(booking.classSession.locationId) || {
        id: booking.classSession.locationId,
        name: booking.classSession.location.name,
        count: 0,
      }
      current.count += 1
      locationCounts.set(booking.classSession.locationId, current)
    }
    if (booking.classSession.classTypeId) {
      attendedClassTypeIds.add(booking.classSession.classTypeId)
    }
    if (booking.classSession.classType.name) {
      attendedClassTypeNames.add(booking.classSession.classType.name.toLowerCase())
    }
  }

  const preferredLocation = Array.from(locationCounts.values()).sort((left, right) => right.count - left.count)[0] || null
  const lastEmailOpenedAt = [...client.messages]
    .map((message) => message.openedAt)
    .filter((value): value is Date => Boolean(value))
    .sort((left, right) => right.getTime() - left.getTime())[0] || null

  return {
    clientId: client.id,
    firstName: client.firstName,
    lastName: client.lastName,
    email: client.email,
    phone: client.phone,
    credits: client.credits,
    isActive: client.isActive,
    createdAt: client.createdAt,
    birthday: client.birthday,
    totalBookings: client.bookings.length,
    bookingsLast30Days,
    lastBookingAt,
    daysSinceLastBooking: lastBookingAt ? differenceInDays(lastBookingAt, now) : null,
    preferredLocationId: preferredLocation?.id || null,
    preferredLocationName: preferredLocation?.name || null,
    attendedClassTypeIds,
    attendedClassTypeNames,
    purchasedTypes: collectMarketingPurchaseTypes({
      payments: client.payments,
      creditGrants: client.creditGrants,
      bookingPlans: client.bookingPlans,
    }),
    lastEmailOpenedAt,
  }
}

function matchesCondition(snapshot: SegmentSnapshot, condition: SegmentCondition, now: Date) {
  const rawValue = condition.value
  switch (condition.field) {
    case "bookingsLast30Days":
      return matchesNumericValue(snapshot.bookingsLast30Days, condition.operator, rawValue)
    case "daysSinceLastBooking": {
      const effectiveValue = snapshot.daysSinceLastBooking ?? Number.POSITIVE_INFINITY
      return matchesNumericValue(effectiveValue, condition.operator, rawValue)
    }
    case "last_booking":
      return matchesDateRecency(snapshot.lastBookingAt, condition.operator, rawValue, now)
    case "total_bookings":
      return matchesNumericValue(snapshot.totalBookings, condition.operator, rawValue)
    case "signup_date":
      return matchesDateRecency(snapshot.createdAt, condition.operator, rawValue, now)
    case "credits":
      return matchesNumericValue(snapshot.credits, condition.operator, rawValue)
    case "birthday_month": {
      if (!snapshot.birthday) return false
      const month = snapshot.birthday.getUTCMonth() + 1
      if (condition.operator === "current") return month === now.getMonth() + 1
      if (condition.operator === "next") return month === (((now.getMonth() + 1) % 12) + 1)
      if (condition.operator === "eq") {
        const stringValue = String(rawValue || "")
        const numericValue = parseNumberValue(stringValue) ?? monthNameToNumber(stringValue)
        return numericValue === month
      }
      return false
    }
    case "class_type": {
      const normalizedValue = String(rawValue || "").trim().toLowerCase()
      if (!normalizedValue) return false
      const hasAttended = snapshot.attendedClassTypeIds.has(normalizedValue) || snapshot.attendedClassTypeNames.has(normalizedValue)
      if (condition.operator === "attended") return hasAttended
      if (condition.operator === "not_attended") return !hasAttended
      return false
    }
    case "purchase_type": {
      const purchaseType = normalizeMarketingPurchaseType(rawValue)
      if (!purchaseType) return false
      const hasPurchased = snapshot.purchasedTypes.has(purchaseType)
      if (condition.operator === "purchased") return hasPurchased
      if (condition.operator === "not_purchased") return !hasPurchased
      return false
    }
    case "location": {
      const normalizedValue = String(rawValue || "").trim().toLowerCase()
      if (!normalizedValue) return false
      const matches = snapshot.preferredLocationId === normalizedValue || snapshot.preferredLocationName?.toLowerCase() === normalizedValue
      if (condition.operator === "eq") return matches
      if (condition.operator === "neq") return !matches
      return false
    }
    case "email_opened": {
      if (!snapshot.lastEmailOpenedAt) {
        return condition.operator === "not_opened_recent"
      }
      const days = parseNumberValue(rawValue)
      if (days == null) return false
      const delta = differenceInDays(snapshot.lastEmailOpenedAt, now)
      if (condition.operator === "opened_recent") return delta <= days
      if (condition.operator === "not_opened_recent") return delta > days
      return false
    }
    case "status": {
      const normalized = String(rawValue || "").trim().toLowerCase()
      if (condition.operator !== "eq") return false
      if (normalized === "active") return snapshot.isActive
      if (normalized === "inactive") return !snapshot.isActive
      return false
    }
    default:
      return false
  }
}

export function describeSegmentCondition(condition: SegmentCondition) {
  const displayValue = condition.label || condition.value
  const valueLabel = displayValue == null || displayValue === "" ? "" : ` ${displayValue}`
  const fieldLabels: Record<string, string> = {
    bookingsLast30Days: "Bookings in last 30 days",
    daysSinceLastBooking: "Days since last booking",
    last_booking: "Last booking",
    total_bookings: "Total bookings",
    signup_date: "Signup date",
    credits: "Credits",
    birthday_month: "Birthday month",
    class_type: "Class type",
    purchase_type: "Purchase type",
    location: "Preferred location",
    email_opened: "Email engagement",
    status: "Status",
  }

  const operatorLabels: Record<string, string> = {
    gte: "is at least",
    lte: "is at most",
    eq: "is",
    between: "is between",
    within_days: "is within",
    not_within_days: "is not within",
    before: "is before",
    after: "is after",
    attended: "has attended",
    not_attended: "has not attended",
    purchased: "has purchased",
    not_purchased: "has not purchased",
    neq: "is not",
    opened_recent: "opened within",
    not_opened_recent: "not opened within",
    current: "is current month",
    next: "is next month",
  }

  const fieldLabel = fieldLabels[condition.field] || condition.field
  const operatorLabel = operatorLabels[condition.operator] || condition.operator
  return `${fieldLabel} ${operatorLabel}${valueLabel}`.trim()
}

export async function evaluateSegmentRulesForStudio(studioId: string, rawRules: unknown, options?: { clientIds?: string[] }) {
  const rules = coerceSegmentRules(rawRules)
  const now = new Date()
  const [clients, studio] = await Promise.all([
    loadSegmentClientRecords(studioId, options?.clientIds),
    db.studio.findUnique({
      where: { id: studioId },
      select: { locationScopedCreditsEnabled: true },
    }),
  ])
  const creditSummaries = studio
    ? await getClientCreditSummaries(db, {
        studio,
        studioId,
        clientIds: clients.map((client) => client.id),
      })
    : new Map<string, { total: number }>()
  const snapshots = clients.map((client) =>
    buildSegmentSnapshot(
      {
        ...client,
        credits: creditSummaries.get(client.id)?.total ?? client.credits,
      },
      now
    )
  )
  const matches = snapshots.filter((snapshot) => {
    if (rules.conditions.length === 0) {
      return true
    }
    const results = rules.conditions.map((condition) => matchesCondition(snapshot, condition, now))
    return rules.operator === "OR" ? results.some(Boolean) : results.every(Boolean)
  })

  return {
    rules,
    clients: matches.map((snapshot) => ({
      id: snapshot.clientId,
      firstName: snapshot.firstName,
      lastName: snapshot.lastName,
      email: snapshot.email,
      phone: snapshot.phone,
      credits: snapshot.credits,
      isActive: snapshot.isActive,
      createdAt: snapshot.createdAt.toISOString(),
      totalBookings: snapshot.totalBookings,
      lastBookingAt: snapshot.lastBookingAt ? snapshot.lastBookingAt.toISOString() : null,
    })) satisfies SegmentClientSummary[],
  }
}

export async function evaluateStoredSegment(segment: Pick<Segment, "studioId" | "rules">, options?: { clientIds?: string[] }) {
  return evaluateSegmentRulesForStudio(segment.studioId, segment.rules, options)
}

export async function getSegmentSummaries(studioId: string): Promise<SegmentSummary[]> {
  const segments = await db.segment.findMany({
    where: { studioId },
    orderBy: { createdAt: "desc" },
  })

  const summaries = await Promise.all(
    segments.map(async (segment) => {
      const evaluated = await evaluateStoredSegment(segment)
      return {
        id: segment.id,
        name: segment.name,
        description: segment.description,
        type: "dynamic" as const,
        clientCount: evaluated.clients.length,
        lastCalculated: new Date().toISOString(),
        conditions: evaluated.rules.conditions.map(describeSegmentCondition),
      }
    })
  )

  return summaries
}
