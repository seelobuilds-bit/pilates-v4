import { parseStudioBookingFlowConfig } from "./booking-flow-config"
import { getDatePartsInTimeZone } from "./timezone"
import { dateLocaleFor } from "./date-locale"

export function getMaxAdvanceBookingDays(bookingFlowConfig: unknown) {
  return parseStudioBookingFlowConfig(bookingFlowConfig).normal.maxAdvanceBookingDays
}

export function getMemberMaxAdvanceBookingDays(bookingFlowConfig: unknown) {
  const normal = parseStudioBookingFlowConfig(bookingFlowConfig).normal
  return Math.max(normal.maxAdvanceBookingDays, normal.memberMaxAdvanceBookingDays)
}

export function getBookingStartDate(bookingFlowConfig: unknown) {
  return parseStudioBookingFlowConfig(bookingFlowConfig).normal.bookingStartDate
}

export function getEffectiveMaxAdvanceBookingDays(
  bookingFlowConfig: unknown,
  options?: { hasActiveMembership?: boolean }
) {
  return options?.hasActiveMembership
    ? getMemberMaxAdvanceBookingDays(bookingFlowConfig)
    : getMaxAdvanceBookingDays(bookingFlowConfig)
}

type MembershipLookupClient = {
  clientBookingPlan: {
    findFirst: (args: {
      where: Record<string, unknown>
      select: { id: true }
    }) => Promise<{ id: string } | null>
  }
}

export async function clientHasActiveMembershipForBookingWindow(
  db: MembershipLookupClient,
  args: {
    studioId: string
    clientId: string
    locationId?: string | null
  }
) {
  const where: Record<string, unknown> = {
    studioId: args.studioId,
    clientId: args.clientId,
    kind: "MEMBERSHIP",
    status: { in: ["active", "ending"] },
  }

  if (args.locationId) {
    where.OR = [
      { locationId: null },
      { locationId: args.locationId },
    ]
  }

  const membership = await db.clientBookingPlan.findFirst({
    where,
    select: { id: true },
  })

  return Boolean(membership)
}

function isValidDateOnly(value: string | null | undefined): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function shiftDateOnly(value: string, days: number) {
  const [year, month, day] = value.split("-").map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, day + days, 12, 0, 0, 0))
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(
    shifted.getUTCDate()
  ).padStart(2, "0")}`
}

function normalizeAdvanceBookingDays(value: number) {
  return Number.isFinite(value) ? Math.max(1, Math.trunc(value)) : 1
}

export function resolveAdvanceBookingDateRange(args: {
  timeZone: string
  maxAdvanceBookingDays: number
  bookingStartDate?: string | null
  now?: Date
}) {
  const now = args.now ?? new Date()
  const today = getDatePartsInTimeZone(now, args.timeZone).date
  const configuredStartDate = isValidDateOnly(args.bookingStartDate) ? args.bookingStartDate : null
  const startDate = configuredStartDate && configuredStartDate > today ? configuredStartDate : today
  const maxAdvanceBookingDays = normalizeAdvanceBookingDays(args.maxAdvanceBookingDays)
  const endDate = shiftDateOnly(startDate, maxAdvanceBookingDays - 1)

  return {
    today,
    startDate,
    endDate,
    maxAdvanceBookingDays,
  }
}

export type AdvanceBookingDateOption = {
  date: string
  label: string
  isToday: boolean
  isTomorrow: boolean
}

export function buildAdvanceBookingDateOptions(args: {
  timeZone: string
  maxAdvanceBookingDays: number
  bookingStartDate?: string | null
  now?: Date
}): AdvanceBookingDateOption[] {
  const range = resolveAdvanceBookingDateRange(args)
  const tomorrow = shiftDateOnly(range.today, 1)
  const weekdayFormatter = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" })
  const monthDayFormatter = new Intl.DateTimeFormat(dateLocaleFor(args.timeZone), {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  })

  return Array.from({ length: range.maxAdvanceBookingDays }, (_, index) => {
    const date = shiftDateOnly(range.startDate, index)
    const isToday = date === range.today
    const isTomorrow = date === tomorrow
    const dateAtUtcNoon = new Date(`${date}T12:00:00.000Z`)

    return {
      date,
      label: isToday
        ? "Today"
        : isTomorrow
          ? "Tomorrow"
          : `${weekdayFormatter.format(dateAtUtcNoon)}, ${monthDayFormatter.format(dateAtUtcNoon)}`,
      isToday,
      isTomorrow,
    }
  })
}

export function isDateWithinAdvanceBookingWindow(args: {
  date: string
  timeZone: string
  maxAdvanceBookingDays: number
  bookingStartDate?: string | null
  now?: Date
}) {
  if (!isValidDateOnly(args.date)) return false
  const range = resolveAdvanceBookingDateRange(args)

  return args.date >= range.startDate && args.date <= range.endDate
}

export function isInstantWithinAdvanceBookingWindow(args: {
  instant: Date | string
  timeZone: string
  maxAdvanceBookingDays: number
  bookingStartDate?: string | null
  now?: Date
}) {
  return isDateWithinAdvanceBookingWindow({
    date: getDatePartsInTimeZone(args.instant, args.timeZone).date,
    timeZone: args.timeZone,
    maxAdvanceBookingDays: args.maxAdvanceBookingDays,
    bookingStartDate: args.bookingStartDate,
    now: args.now,
  })
}
