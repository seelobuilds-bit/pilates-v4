import { BookingStatus, Prisma, type Segment } from "@prisma/client"
import { db } from "@/lib/db"
import { getClientCreditSummaries } from "@/lib/location-scoped-credits"
import {
  ACTIVE_MEMBERSHIP_PLAN_STATUSES,
  SEGMENT_PRODUCT_FIELDS,
  SEGMENT_PURCHASE_FIELDS,
  classifyCustomerPurchase,
  encodeProductRuleValue,
  parseProductRuleValue,
  widenSegmentProduct,
  describePurchaseCondition,
  matchesPurchaseCondition,
  type SegmentPurchase,
  type SegmentPurchaseHistory,
} from "@/lib/segment-purchases"
import {
  EMAIL_ACTIVITY_FIELD,
  describeEmailActivityCondition,
  emailActivitySourceKey,
  matchesEmailActivityCondition,
  parseEmailActivityValue,
} from "@/lib/segment-email-activity"
import type { EmailRecipientRow } from "@/lib/marketing/email-recipients-logic"
import {
  NO_VAULT_WATCHING,
  VAULT_VIDEOS_FINISHED_FIELD,
  VAULT_VIDEOS_STARTED_FIELD,
  VAULT_WATCH_FIELDS,
  loadVaultWatchCounts,
  type VaultWatchCounts,
} from "@/lib/segment-vault-watching"
import {
  CAME_THROUGH_FIELD,
  NO_MEMBERSHIP_AT_ALL_LABEL,
  NO_MEMBERSHIP_AT_ALL_OPERATOR,
  describeCameThroughCondition,
  matchesCameThroughCondition,
  matchesNoMembershipAtAll,
  type CameThroughSource,
} from "@/lib/segment-came-through"
import { loadCameThroughSources, type CameThroughLookup } from "@/lib/segment-came-through-sources"

const ACTIVE_SEGMENT_BOOKING_STATUSES: BookingStatus[] = ["CONFIRMED", "COMPLETED"]

/** Special class_type rule value meaning "any class type at all". */
export const SEGMENT_ANY_CLASS_TYPE_VALUE = "__any__"
const SEGMENT_VALUE_LABEL_MAX_LENGTH = 120

export type SegmentCondition = {
  field: string
  operator: string
  value?: string | number | null
  /** Human readable form of `value` (e.g. the class type name when `value` is an id). Display only. */
  valueLabel?: string | null
}

export type SegmentRules = {
  operator: "AND" | "OR"
  conditions: SegmentCondition[]
}

type SegmentBooking = {
  createdAt: Date
  classSession: {
    startTime: Date
    locationId: string
    location: { name: string }
    classTypeId: string
    classType: { name: string }
  }
}

type SegmentClientRecord = Awaited<ReturnType<typeof loadSegmentClientRecords>>[number] & { bookings: SegmentBooking[] }

type SegmentSnapshot = {
  clientId: string
  firstName: string
  lastName: string
  email: string
  phone: string | null
  credits: number
  isActive: boolean
  marketingEmailOptIn: boolean
  marketingSmsOptIn: boolean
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
  lastEmailOpenedAt: Date | null
  vaultVideosStarted: number
  vaultVideosFinished: number
  /** Which links (refer-a-friend, affiliate, QR code) brought them in; only read for "Came through" rules. */
  cameThrough: ReadonlySet<CameThroughSource>
}

const NO_CAME_THROUGH: ReadonlySet<CameThroughSource> = new Set()

export type SegmentClientSummary = {
  id: string
  firstName: string
  lastName: string
  email: string
  phone: string | null
  credits: number
  isActive: boolean
  marketingEmailOptIn: boolean
  marketingSmsOptIn: boolean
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
  /** True when this group couldn't be counted just now (its clientCount is then 0). */
  countFailed?: boolean
  lastCalculated: string | null
  conditions: string[]
  /** The saved rules, so screens can check what a group really does (not just its name). */
  rules: SegmentRules
}

export function coerceSegmentRules(input: unknown): SegmentRules {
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
        const row = condition as { field?: unknown; operator?: unknown; value?: unknown; valueLabel?: unknown }
        const field = typeof row.field === "string" ? row.field.trim() : ""
        const condOperator = typeof row.operator === "string" ? row.operator.trim() : ""
        if (!field || !condOperator) return []
        const valueLabel =
          typeof row.valueLabel === "string" ? row.valueLabel.trim().slice(0, SEGMENT_VALUE_LABEL_MAX_LENGTH) : ""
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
            ...(valueLabel ? { valueLabel } : {}),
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

export type SegmentAttendanceBooking = {
  classTypeId: string | null | undefined
  classTypeName: string | null | undefined
  startTime: Date | null | undefined
}

export type SegmentAttendedClassTypes = {
  /** Raw class type ids (case-sensitive). */
  attendedClassTypeIds: ReadonlySet<string>
  /** Lowercased class type names, kept for legacy free-text rules. */
  attendedClassTypeNames: ReadonlySet<string>
}

/**
 * Builds the "has attended" class type sets from a client's active bookings.
 * A booking only counts once its class has actually started (startTime <= now),
 * so merely being booked into a future class is not attendance.
 */
export function buildAttendedClassTypeSets(bookings: ReadonlyArray<SegmentAttendanceBooking>, now: Date) {
  const attendedClassTypeIds = new Set<string>()
  const attendedClassTypeNames = new Set<string>()

  for (const booking of bookings) {
    if (!booking.startTime || booking.startTime.getTime() > now.getTime()) continue
    if (booking.classTypeId) {
      attendedClassTypeIds.add(booking.classTypeId)
    }
    const name = booking.classTypeName?.trim().toLowerCase()
    if (name) {
      attendedClassTypeNames.add(name)
    }
  }

  return { attendedClassTypeIds, attendedClassTypeNames }
}

/**
 * Pure decision for a `class_type` rule.
 * `rawValue` is a class type id (exact, case-sensitive), a legacy free-text class type
 * name (exact, case-insensitive), or SEGMENT_ANY_CLASS_TYPE_VALUE.
 * An empty value never matches, for every operator, so a half-built rule cannot widen an audience.
 */
export function matchesClassTypeCondition(input: SegmentAttendedClassTypes, operator: string, rawValue: unknown): boolean {
  if (operator !== "attended" && operator !== "not_attended" && operator !== "only_attended") return false
  const value = rawValue == null ? "" : String(rawValue).trim()
  if (!value) return false

  if (value === SEGMENT_ANY_CLASS_TYPE_VALUE) {
    const hasAttendedAnything = input.attendedClassTypeIds.size > 0 || input.attendedClassTypeNames.size > 0
    return operator === "not_attended" ? !hasAttendedAnything : hasAttendedAnything
  }

  const matchedById = input.attendedClassTypeIds.has(value)
  const matchedByName = input.attendedClassTypeNames.has(value.toLowerCase())
  const hasAttended = matchedById || matchedByName

  if (operator === "attended") return hasAttended
  if (operator === "not_attended") return !hasAttended
  if (!hasAttended) return false
  // only_attended: nothing else in the attendance history besides this class type.
  return matchedById ? input.attendedClassTypeIds.size === 1 : input.attendedClassTypeNames.size === 1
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
      marketingEmailOptIn: true,
      marketingSmsOptIn: true,
      createdAt: true,
      birthday: true,
    },
    orderBy: { createdAt: "desc" },
  })
}

// Written as enum literals, not text parameters: comparing the column as text hid the status from the
// planner, which then guessed a few hundred bookings and looked each class up one by one (112 ms vs 48 ms
// for Reformed's 20,000 live bookings on 29 Sep 2026).
const LIVE_SEGMENT_BOOKING_STATUS_SQL = Prisma.raw(ACTIVE_SEGMENT_BOOKING_STATUSES.map((status) => `'${status}'`).join(", "))

type SegmentBookingRow = {
  clientId: string
  createdAt: Date
  startTime: Date
  locationId: string
  locationName: string
  classTypeId: string
  classTypeName: string
}

/**
 * The live bookings of the studio's clients, with each class's time, location and class type, as one
 * flat query. Reading them nested under every client took about ten times longer for a studio with
 * tens of thousands of bookings.
 */
async function loadSegmentBookings(studioId: string, clientIds?: string[]) {
  const clientFilter =
    clientIds && clientIds.length > 0 ? Prisma.sql`AND b."clientId" IN (${Prisma.join(clientIds)})` : Prisma.empty
  const rows = await db.$queryRaw<SegmentBookingRow[]>`
    SELECT b."clientId" AS "clientId",
           b."createdAt" AS "createdAt",
           cs."startTime" AS "startTime",
           cs."locationId" AS "locationId",
           l."name" AS "locationName",
           cs."classTypeId" AS "classTypeId",
           ct."name" AS "classTypeName"
    FROM "Booking" b
    JOIN "Client" c ON c."id" = b."clientId"
    JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
    JOIN "Location" l ON l."id" = cs."locationId"
    JOIN "ClassType" ct ON ct."id" = cs."classTypeId"
    WHERE c."studioId" = ${studioId}
      AND b."status" IN (${LIVE_SEGMENT_BOOKING_STATUS_SQL})
      ${clientFilter}
    ORDER BY b."createdAt" ASC, b."id" ASC
  `
  const bookingsByClient = new Map<string, SegmentBooking[]>()
  for (const row of rows) {
    const list = bookingsByClient.get(row.clientId) || []
    list.push({
      createdAt: new Date(row.createdAt),
      classSession: {
        startTime: new Date(row.startTime),
        locationId: row.locationId,
        location: { name: row.locationName },
        classTypeId: row.classTypeId,
        classType: { name: row.classTypeName },
      },
    })
    bookingsByClient.set(row.clientId, list)
  }
  return bookingsByClient
}

/**
 * When each client last opened one of the studio's emails. Only "Email engagement" rules read it, so
 * it is only loaded for those, as one latest-open row per client instead of every email ever sent.
 */
async function loadLastEmailOpens(studioId: string, clientIds?: string[]) {
  const rows = await db.message.groupBy({
    by: ["clientId"],
    where: {
      client: { studioId },
      ...(clientIds && clientIds.length > 0 ? { clientId: { in: clientIds } } : {}),
      channel: "EMAIL",
      direction: "OUTBOUND",
      openedAt: { not: null },
    },
    _max: { openedAt: true },
  })
  const lastOpenedAt = new Map<string, Date>()
  for (const row of rows) {
    if (row.clientId && row._max.openedAt) lastOpenedAt.set(row.clientId, row._max.openedAt)
  }
  return lastOpenedAt
}

function buildSegmentSnapshot(
  client: SegmentClientRecord,
  now: Date,
  lastEmailOpenedAt: Date | null,
  vaultWatching: VaultWatchCounts = NO_VAULT_WATCHING,
  cameThrough: ReadonlySet<CameThroughSource> = NO_CAME_THROUGH
): SegmentSnapshot {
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
  const { attendedClassTypeIds, attendedClassTypeNames } = buildAttendedClassTypeSets(
    client.bookings.map((booking) => ({
      classTypeId: booking.classSession.classTypeId,
      classTypeName: booking.classSession.classType.name,
      startTime: booking.classSession.startTime,
    })),
    now
  )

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
  }

  const preferredLocation = Array.from(locationCounts.values()).sort((left, right) => right.count - left.count)[0] || null

  return {
    clientId: client.id,
    firstName: client.firstName,
    lastName: client.lastName,
    email: client.email,
    phone: client.phone,
    credits: client.credits,
    isActive: client.isActive,
    marketingEmailOptIn: client.marketingEmailOptIn,
    marketingSmsOptIn: client.marketingSmsOptIn,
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
    lastEmailOpenedAt,
    vaultVideosStarted: vaultWatching.started,
    vaultVideosFinished: vaultWatching.finished,
    cameThrough,
  }
}

/**
 * A `location` rule stores the location's id (picked from the list) or, for
 * older groups, a typed name. Ids match exactly; typed names ignore case.
 */
export function matchesLocationValue(
  snapshot: { preferredLocationId: string | null; preferredLocationName: string | null },
  rawValue: unknown
) {
  const value = rawValue == null ? "" : String(rawValue).trim()
  if (!value) return false
  if (snapshot.preferredLocationId && snapshot.preferredLocationId === value) return true
  return Boolean(snapshot.preferredLocationName && snapshot.preferredLocationName.trim().toLowerCase() === value.toLowerCase())
}

/** Purchase history plus whether a membership is paused (only read by the "not even a paused one" rule). */
type SegmentMembershipHistory = SegmentPurchaseHistory & { hasPausedMembership: boolean }

const NO_PURCHASES: SegmentMembershipHistory = { purchases: [], hasActiveMembership: false, hasPausedMembership: false }

// Memberships that are not "active" but still belong to the client: paused, or held up by a renewal
// payment (charging, card needs updating or confirming, under review). The "not even a paused one"
// rule counts all of them, so someone whose renewal just failed is not offered a new membership.
const HELD_MEMBERSHIP_PLAN_STATUSES = [
  "paused",
  "billing",
  "pending_payment",
  "payment_method_required",
  "authentication_required",
  "manual_review",
] as const

function isNoMembershipAtAllCondition(condition: Pick<SegmentCondition, "field" | "operator">) {
  return condition.field === "active_membership" && condition.operator === NO_MEMBERSHIP_AT_ALL_OPERATOR
}

/** Per email (see emailActivitySourceKey): who was sent it and what they did, by client id. */
type EmailActivityLookup = Map<string, Map<string, EmailRecipientRow>>
const NO_EMAIL_ACTIVITY: EmailActivityLookup = new Map()

function matchesCondition(
  snapshot: SegmentSnapshot,
  condition: SegmentCondition,
  now: Date,
  purchases: SegmentMembershipHistory = NO_PURCHASES,
  emailActivity: EmailActivityLookup = NO_EMAIL_ACTIVITY
) {
  const rawValue = condition.value
  if (isNoMembershipAtAllCondition(condition)) {
    return matchesNoMembershipAtAll(purchases)
  }
  if (SEGMENT_PURCHASE_FIELDS.has(condition.field)) {
    return matchesPurchaseCondition(purchases, condition, now)
  }
  if (condition.field === CAME_THROUGH_FIELD) {
    return matchesCameThroughCondition(snapshot.cameThrough, condition.operator, rawValue)
  }
  if (condition.field === EMAIL_ACTIVITY_FIELD) {
    const source = parseEmailActivityValue(rawValue)
    if (!source) return false
    return matchesEmailActivityCondition(emailActivity.get(emailActivitySourceKey(source))?.get(snapshot.clientId), condition.operator)
  }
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
    case "class_type":
      return matchesClassTypeCondition(snapshot, condition.operator, rawValue)
    case "location": {
      if (!String(rawValue ?? "").trim()) return false
      const matches = matchesLocationValue(snapshot, rawValue)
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
    case VAULT_VIDEOS_STARTED_FIELD:
      return matchesNumericValue(snapshot.vaultVideosStarted, condition.operator, rawValue)
    case VAULT_VIDEOS_FINISHED_FIELD:
      return matchesNumericValue(snapshot.vaultVideosFinished, condition.operator, rawValue)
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
  if (isNoMembershipAtAllCondition(condition)) return NO_MEMBERSHIP_AT_ALL_LABEL
  const purchaseDescription = describePurchaseCondition(condition)
  if (purchaseDescription) return purchaseDescription
  if (condition.field === EMAIL_ACTIVITY_FIELD) return describeEmailActivityCondition(condition)
  if (condition.field === CAME_THROUGH_FIELD) return describeCameThroughCondition(condition)
  const storedValueLabel = typeof condition.valueLabel === "string" ? condition.valueLabel.trim() : ""
  const displayValue =
    storedValueLabel ||
    (condition.field === "class_type" && condition.value === SEGMENT_ANY_CLASS_TYPE_VALUE ? "any class" : condition.value)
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
    location: "Location they book most",
    email_opened: "Email engagement",
    status: "Status",
    [VAULT_VIDEOS_STARTED_FIELD]: "Videos started",
    [VAULT_VIDEOS_FINISHED_FIELD]: "Videos watched to the end",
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
    only_attended: "has only attended",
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

type SegmentPaymentRow = {
  id: string
  clientId: string
  at: Date
  status: string
  origin: string | null
  bookingType: string | null
  kind: string | null
  purchaseKind: string | null
  action: string | null
  offerId: string | null
  name: string | null
  giftOfferId: string | null
  giftOfferLabel: string | null
}

type SegmentSpecialOfferRow = {
  id: string
  clientId: string
  offerId: string
  paymentId: string | null
  nameSnapshot: string
  redeemedAt: Date | null
  createdAt: Date
}

// Special offer links arrive with prisma/sql/add_special_offers_and_free_voucher_option.sql; until
// then there is simply nothing to read. Only groups with a "Bought a product" rule read them.
async function loadRedeemedSpecialOffers(studioId: string, clientIds?: string[]): Promise<SegmentSpecialOfferRow[]> {
  // Loaded on demand: special-offers.ts itself imports this module.
  const { isMissingSpecialOfferTable } = await import("./special-offers")
  try {
    return await db.specialOfferRedemption.findMany({
      where: {
        studioId,
        status: "REDEEMED",
        paymentId: { not: null },
        ...(clientIds && clientIds.length > 0 ? { clientId: { in: clientIds } } : {}),
      },
      select: { id: true, clientId: true, offerId: true, paymentId: true, nameSnapshot: true, redeemedAt: true, createdAt: true },
    })
  } catch (error) {
    if (isMissingSpecialOfferTable(error)) return []
    throw error
  }
}

/**
 * Purchase history per client, only loaded when a group uses a purchase rule.
 * Reads just the few plan fields that say what was bought, not whole plans.
 */
type SegmentUsedUpRow = { paymentId: string; usedUp: boolean; lastClassAt: Date | null; lastDebitAt: Date | null; hasFutureClass: boolean }

/**
 * When each class pack purchase was used up: every credit it gave is used (the grant is USED) and
 * the last class booked with it has started. A pack whose last class is still ahead is not
 * finished yet. Credits taken off by staff without a class count from when they were taken off.
 * Only read for "Used up a product" rules.
 */
async function loadPurchaseFinishTimes(studioId: string, clientIds: string[] | undefined, now: Date) {
  const clientFilter =
    clientIds && clientIds.length > 0 ? Prisma.sql`AND g."clientId" IN (${Prisma.join(clientIds)})` : Prisma.empty
  const rows = await db.$queryRaw<SegmentUsedUpRow[]>`
    SELECT g."paymentId" AS "paymentId",
           bool_and(g."status"::text = 'USED') AS "usedUp",
           MAX(cs."startTime") AS "lastClassAt",
           MAX(l."createdAt") AS "lastDebitAt",
           COALESCE(bool_or(cs."startTime" > ${now}), false) AS "hasFutureClass"
    FROM "ClientCreditGrant" g
    LEFT JOIN "ClientCreditLedger" l ON l."clientCreditGrantId" = g."id" AND l."delta" < 0
    LEFT JOIN "Booking" b ON b."id" = l."bookingId" AND b."status"::text IN ('CONFIRMED', 'COMPLETED', 'NO_SHOW')
    LEFT JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
    WHERE g."studioId" = ${studioId}
      AND g."paymentId" IS NOT NULL
      AND g."kind"::text = 'PACK'
      ${clientFilter}
    GROUP BY g."paymentId"
  `
  const finishedAt = new Map<string, Date>()
  for (const row of rows) {
    if (!row.usedUp || row.hasFutureClass) continue
    const at = row.lastClassAt || row.lastDebitAt
    if (at) finishedAt.set(row.paymentId, new Date(at))
  }
  return finishedAt
}

async function loadSegmentPurchaseHistories(
  studioId: string,
  clientIds: string[] | undefined,
  options: { specialOffers: boolean; usedUp?: boolean; now?: Date }
) {
  const clientFilter =
    clientIds && clientIds.length > 0 ? Prisma.sql`AND p."clientId" IN (${Prisma.join(clientIds)})` : Prisma.empty
  const [payments, memberships, specialOffers, finishedAtByPayment] = await Promise.all([
    db.$queryRaw<SegmentPaymentRow[]>`
      SELECT p."id",
             p."clientId",
             COALESCE(p."settledAt", p."createdAt") AS "at",
             p."status"::text AS "status",
             p."origin"::text AS "origin",
             p."bookingSettlementPlan"->>'bookingType' AS "bookingType",
             p."bookingSettlementPlan"->>'kind' AS "kind",
             p."bookingSettlementPlan"->>'purchaseKind' AS "purchaseKind",
             p."bookingSettlementPlan"->>'action' AS "action",
             p."bookingSettlementPlan"->>'offerId' AS "offerId",
             COALESCE(p."bookingSettlementPlan"->'benefit'->>'title', p."bookingSettlementPlan"->>'offerLabel') AS "name",
             g."offerId" AS "giftOfferId",
             g."offerLabel" AS "giftOfferLabel"
      FROM "Payment" p
      LEFT JOIN "GiftPurchase" g ON g."paymentId" = p."id"
      WHERE p."studioId" = ${studioId}
        AND p."status"::text IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
        AND (p."bookingSettlementPlan" IS NOT NULL OR p."origin"::text = 'GIFT')
        ${clientFilter}
    `,
    db.clientBookingPlan.findMany({
      where: {
        studioId,
        kind: "MEMBERSHIP",
        // Paused or payment-held plans are read only for the "not even a paused one" rule; "active" still means active or ending.
        status: { in: [...ACTIVE_MEMBERSHIP_PLAN_STATUSES, ...HELD_MEMBERSHIP_PLAN_STATUSES] },
        ...(clientIds && clientIds.length > 0 ? { clientId: { in: clientIds } } : {}),
      },
      select: { clientId: true, status: true },
      distinct: ["clientId", "status"],
    }),
    options.specialOffers ? loadRedeemedSpecialOffers(studioId, clientIds) : Promise.resolve([] as SegmentSpecialOfferRow[]),
    options.usedUp ? loadPurchaseFinishTimes(studioId, clientIds, options.now || new Date()) : Promise.resolve(new Map<string, Date>()),
  ])

  const redemptionByPayment = new Map(specialOffers.filter((row) => row.paymentId).map((row) => [row.paymentId as string, row]))
  const purchasesByClient = new Map<string, SegmentPurchase[]>()
  const add = (clientId: string, purchase: SegmentPurchase) => {
    const list = purchasesByClient.get(clientId) || []
    list.push(purchase)
    purchasesByClient.set(clientId, list)
  }
  for (const row of payments) {
    const category = classifyCustomerPurchase(row)
    if (!category) continue
    const redemption = redemptionByPayment.get(row.id)
    add(row.clientId, {
      at: new Date(row.at),
      category,
      id: row.id,
      offerId: category === "gift" ? row.giftOfferId || row.offerId : row.offerId,
      name: category === "gift" ? row.giftOfferLabel || row.name : redemption?.nameSnapshot || row.name,
      specialOfferId: redemption?.offerId || null,
      finishedAt: finishedAtByPayment.get(row.id) || null,
    })
  }
  const activeStatuses: ReadonlySet<string> = new Set(ACTIVE_MEMBERSHIP_PLAN_STATUSES)
  const withMembership = new Set(memberships.filter((row) => activeStatuses.has(row.status)).map((row) => row.clientId))
  const heldStatuses: ReadonlySet<string> = new Set(HELD_MEMBERSHIP_PLAN_STATUSES)
  const withPausedMembership = new Set(memberships.filter((row) => heldStatuses.has(row.status)).map((row) => row.clientId))
  return (clientId: string): SegmentMembershipHistory => ({
    purchases: purchasesByClient.get(clientId) || [],
    hasActiveMembership: withMembership.has(clientId),
    hasPausedMembership: withPausedMembership.has(clientId),
  })
}

/**
 * "Bought a product" rules hold the ids and names the product had when the group
 * was saved. Match them against today's offers too, so a product copied under a
 * new id or renamed later still finds its buyers. If today's offers can't be read
 * the check fails rather than quietly using the saved rule: a narrower rule would
 * move people in and out of groups and set off (or cancel) automatic emails.
 * Callers already log and retry on their next pass.
 */
async function widenProductRules(studioId: string, rules: SegmentRules): Promise<SegmentRules> {
  if (!rules.conditions.some((condition) => SEGMENT_PRODUCT_FIELDS.has(condition.field))) return rules
  // Loaded on demand: segment-products.ts imports special-offers.ts, which imports this module.
  const { loadSegmentOfferProducts } = await import("./segment-products")
  const products = await loadSegmentOfferProducts(studioId)
  return {
    ...rules,
    conditions: rules.conditions.map((condition) => {
      if (!SEGMENT_PRODUCT_FIELDS.has(condition.field)) return condition
      const saved = parseProductRuleValue(condition.value)
      if (!saved.product) return condition
      return {
        ...condition,
        value: encodeProductRuleValue({
          product: widenSegmentProduct(saved.product, products),
          days: saved.days,
          nothingSince: saved.nothingSince,
        }),
      }
    }),
  }
}

/**
 * "Email results" rules: each campaign or automation email a rule points at is loaded once. The
 * loader only reads this studio's emails, so a rule pointing at another studio's email (or a
 * deleted one) matches nobody.
 */
async function loadEmailActivityLookup(studioId: string, rules: SegmentRules, clientIds?: string[]): Promise<EmailActivityLookup> {
  const sources = new Map<string, NonNullable<ReturnType<typeof parseEmailActivityValue>>>()
  for (const condition of rules.conditions) {
    if (condition.field !== EMAIL_ACTIVITY_FIELD) continue
    const source = parseEmailActivityValue(condition.value)
    if (source) sources.set(emailActivitySourceKey(source), source)
  }
  if (sources.size === 0) return NO_EMAIL_ACTIVITY
  // Loaded on demand, like the purchase rules, so groups without this rule never touch it.
  const { loadEmailRecipients } = await import("./marketing/email-recipients")
  const lookup: EmailActivityLookup = new Map()
  for (const [key, source] of sources) {
    const rows = await loadEmailRecipients({ studioId, kind: source.kind, id: source.id, clientIds })
    lookup.set(key, new Map(rows.map((row) => [row.clientId, row])))
  }
  return lookup
}

type SegmentDataNeeds = {
  purchases: boolean
  products: boolean
  usedUp: boolean
  emailActivity: boolean
  emailOpens: boolean
  vaultWatching: boolean
  cameThrough: boolean
}

function segmentDataNeeds(rules: SegmentRules): SegmentDataNeeds {
  const uses = (test: (field: string) => boolean) => rules.conditions.some((condition) => test(condition.field))
  return {
    purchases: uses((field) => SEGMENT_PURCHASE_FIELDS.has(field)),
    products: uses((field) => SEGMENT_PRODUCT_FIELDS.has(field)),
    usedUp: uses((field) => field === "used_up_product"),
    emailActivity: uses((field) => field === EMAIL_ACTIVITY_FIELD),
    emailOpens: uses((field) => field === "email_opened"),
    vaultWatching: uses((field) => VAULT_WATCH_FIELDS.has(field)),
    cameThrough: uses((field) => field === CAME_THROUGH_FIELD),
  }
}

type SegmentPurchaseLookup = Awaited<ReturnType<typeof loadSegmentPurchaseHistories>>

/**
 * The clients (with bookings and credits) every group rule is checked against, read once for all the
 * groups being checked together. Purchase histories are read once per kind a group needs, exactly as a
 * group checked on its own would read them.
 */
function loadSegmentEvaluationContext(studioId: string, needs: SegmentDataNeeds[], clientIds: string[] | undefined, now: Date) {
  const purchaseLoads = new Map<string, Promise<SegmentPurchaseLookup>>()
  for (const need of needs) {
    if (!need.purchases) continue
    const key = `${need.products}|${need.usedUp}`
    if (purchaseLoads.has(key)) continue
    const load = loadSegmentPurchaseHistories(studioId, clientIds, { specialOffers: need.products, usedUp: need.usedUp, now })
    // Only the groups that need these purchases fail with them (they await it below).
    load.catch(() => undefined)
    purchaseLoads.set(key, load)
  }

  const snapshots = (async () => {
    const clientsLoad = loadSegmentClientRecords(studioId, clientIds)
    // Credit balances only need the client list, so they load alongside the bookings.
    const creditsLoad = Promise.all([
      clientsLoad,
      db.studio.findUnique({
        where: { id: studioId },
        select: { locationScopedCreditsEnabled: true },
      }),
    ]).then(([clients, studio]) =>
      studio
        ? getClientCreditSummaries(db, {
            studio,
            studioId,
            clientIds: clients.map((client) => client.id),
          })
        : new Map<string, { total: number }>()
    )
    const [clients, bookingsByClient, creditSummaries, lastEmailOpens, vaultWatching, cameThrough] = await Promise.all([
      clientsLoad,
      loadSegmentBookings(studioId, clientIds),
      creditsLoad,
      needs.some((need) => need.emailOpens) ? loadLastEmailOpens(studioId, clientIds) : Promise.resolve(new Map<string, Date>()),
      needs.some((need) => need.vaultWatching)
        ? loadVaultWatchCounts(studioId, clientIds)
        : Promise.resolve(new Map<string, VaultWatchCounts>()),
      needs.some((need) => need.cameThrough)
        ? loadCameThroughSources(studioId, clientIds)
        : Promise.resolve<CameThroughLookup>(new Map()),
    ])
    return clients.map((client) =>
      buildSegmentSnapshot(
        {
          ...client,
          bookings: bookingsByClient.get(client.id) || [],
          credits: creditSummaries.get(client.id)?.total ?? client.credits,
        },
        now,
        lastEmailOpens.get(client.id) ?? null,
        vaultWatching.get(client.id),
        cameThrough.get(client.id)
      )
    )
  })()
  snapshots.catch(() => undefined)

  return {
    snapshots,
    purchasesFor: (need: SegmentDataNeeds) =>
      need.purchases ? (purchaseLoads.get(`${need.products}|${need.usedUp}`) ?? null) : null,
  }
}

type SegmentEvaluation = { rules: SegmentRules; clients: SegmentClientSummary[] }

/**
 * Checks several groups against one read of the studio's clients. Each group still gets its own
 * result (one group that can't be checked, for example while today's products can't be read,
 * fails on its own), and each group matches exactly the clients it would match checked alone.
 */
function evaluateSegmentsTogether(
  studioId: string,
  rawRuleSets: unknown[],
  options?: { clientIds?: string[] }
): Promise<SegmentEvaluation>[] {
  if (rawRuleSets.length === 0) return []
  const now = new Date()
  const ruleSets = rawRuleSets.map(coerceSegmentRules)
  const needs = ruleSets.map(segmentDataNeeds)
  const context = loadSegmentEvaluationContext(studioId, needs, options?.clientIds, now)

  return ruleSets.map(async (rules, index) => {
    const need = needs[index]
    const [snapshots, purchasesFor, matchRules, emailActivity] = await Promise.all([
      context.snapshots,
      context.purchasesFor(need),
      need.products ? widenProductRules(studioId, rules) : Promise.resolve(rules),
      need.emailActivity ? loadEmailActivityLookup(studioId, rules, options?.clientIds) : Promise.resolve(NO_EMAIL_ACTIVITY),
    ])
    const matches = snapshots.filter((snapshot) => {
      if (matchRules.conditions.length === 0) {
        return true
      }
      const purchases = purchasesFor ? purchasesFor(snapshot.clientId) : NO_PURCHASES
      const results = matchRules.conditions.map((condition) => matchesCondition(snapshot, condition, now, purchases, emailActivity))
      return matchRules.operator === "OR" ? results.some(Boolean) : results.every(Boolean)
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
        marketingEmailOptIn: snapshot.marketingEmailOptIn,
        marketingSmsOptIn: snapshot.marketingSmsOptIn,
        createdAt: snapshot.createdAt.toISOString(),
        totalBookings: snapshot.totalBookings,
        lastBookingAt: snapshot.lastBookingAt ? snapshot.lastBookingAt.toISOString() : null,
      })) satisfies SegmentClientSummary[],
    }
  })
}

export async function evaluateSegmentRulesForStudio(studioId: string, rawRules: unknown, options?: { clientIds?: string[] }) {
  const [evaluation] = evaluateSegmentsTogether(studioId, [rawRules], options)
  return evaluation
}

export async function evaluateStoredSegment(segment: Pick<Segment, "studioId" | "rules">, options?: { clientIds?: string[] }) {
  return evaluateSegmentRulesForStudio(segment.studioId, segment.rules, options)
}

/** Several groups of one studio, checked against one read of its clients (see evaluateSegmentsTogether). */
export async function evaluateStoredSegments(
  studioId: string,
  segments: Array<Pick<Segment, "studioId" | "rules">>,
  options?: { clientIds?: string[] }
) {
  if (segments.some((segment) => segment.studioId !== studioId)) {
    throw new Error("Groups from another studio can't be checked together")
  }
  return Promise.all(evaluateSegmentsTogether(studioId, segments.map((segment) => segment.rules), options))
}

export async function getSegmentSummaries(studioId: string): Promise<SegmentSummary[]> {
  const segments = await db.segment.findMany({
    where: { studioId },
    orderBy: { createdAt: "desc" },
  })

  // Every group is counted against one read of the clients. One group that can't be counted (for
  // example while today's products can't be read) is marked on its own card; it never empties the list.
  const evaluations = evaluateSegmentsTogether(studioId, segments.map((segment) => segment.rules))
  const results = await Promise.allSettled(segments.map((_segment, index) => evaluations[index]))
  return segments.map((segment, index) => {
    const result = results[index]
    if (result.status === "rejected") {
      console.error(`[segments] could not count segment ${segment.id}`, result.reason)
      return {
        id: segment.id,
        name: segment.name,
        description: segment.description,
        type: "dynamic" as const,
        clientCount: 0,
        countFailed: true,
        lastCalculated: null,
        conditions: coerceSegmentRules(segment.rules).conditions.map(describeSegmentCondition),
        rules: coerceSegmentRules(segment.rules),
      }
    }
    return {
      id: segment.id,
      name: segment.name,
      description: segment.description,
      type: "dynamic" as const,
      clientCount: result.value.clients.length,
      lastCalculated: new Date().toISOString(),
      conditions: result.value.rules.conditions.map(describeSegmentCondition),
      rules: result.value.rules,
    }
  })
}
