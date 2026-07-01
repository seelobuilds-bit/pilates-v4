import { parseStudioBookingFlowConfig } from "./booking-flow-config"
import { getDatePartsInTimeZone } from "./timezone"

export function getMaxAdvanceBookingDays(bookingFlowConfig: unknown) {
  return parseStudioBookingFlowConfig(bookingFlowConfig).normal.maxAdvanceBookingDays
}

export function getMemberMaxAdvanceBookingDays(bookingFlowConfig: unknown) {
  const normal = parseStudioBookingFlowConfig(bookingFlowConfig).normal
  return Math.max(normal.maxAdvanceBookingDays, normal.memberMaxAdvanceBookingDays)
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

export function isDateWithinAdvanceBookingWindow(args: {
  date: string
  timeZone: string
  maxAdvanceBookingDays: number
  now?: Date
}) {
  const now = args.now ?? new Date()
  const today = getDatePartsInTimeZone(now, args.timeZone).date
  const lastBookableDate = new Date(now)
  lastBookableDate.setDate(now.getDate() + Math.max(1, args.maxAdvanceBookingDays) - 1)
  const maxDate = getDatePartsInTimeZone(lastBookableDate, args.timeZone).date

  return args.date >= today && args.date <= maxDate
}

export function isInstantWithinAdvanceBookingWindow(args: {
  instant: Date | string
  timeZone: string
  maxAdvanceBookingDays: number
  now?: Date
}) {
  return isDateWithinAdvanceBookingWindow({
    date: getDatePartsInTimeZone(args.instant, args.timeZone).date,
    timeZone: args.timeZone,
    maxAdvanceBookingDays: args.maxAdvanceBookingDays,
    now: args.now,
  })
}
