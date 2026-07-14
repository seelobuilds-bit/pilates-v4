import { db } from "@/lib/db"
import { buildScheduleClientAlertCounts } from "@/lib/schedule-alerts"
import { getZonedDateFilterRangeUtc } from "@/lib/timezone"
import type { BookingStatus, StudioCountry } from "@prisma/client"
import { resolveProviderDefaultCurrency } from "./provider-default-currency"

const OCCUPIED_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]
const CANCELLED_CLASS_AUDIT_MARKER = "Class cancelled by studio"

export type StudioBrandingSummary = {
  id: string
  name: string
  subdomain: string
  primaryColor: string | null
  stripeCurrency: string | null
  paymentProvider?: string | null
  paymentAccounts?: Array<{
    currency: string
    locationId: string | null
    isDefault: boolean
    status: string
    chargesEnabled: boolean
    payoutsEnabled: boolean
    onboardingComplete: boolean
    disabledAt: Date | null
  }>
  timezone?: string | null
  country?: StudioCountry | null
  locationScopedCreditsEnabled?: boolean | null
  appConfig?: unknown
}

type ScheduleFilterOptions = {
  studioId: string
  startDate: string | null
  endDate: string | null
  recurringGroupId: string | null
  futureOnly: boolean
  applyGlobalFutureOnly: boolean
  referenceNow?: Date
  timeZone?: string
}

export function buildStudioScheduleWhere(options: ScheduleFilterOptions) {
  const {
    studioId,
    startDate,
    endDate,
    recurringGroupId,
    futureOnly,
    applyGlobalFutureOnly,
    referenceNow = new Date(),
    timeZone = "UTC",
  } = options

  const whereClause: {
    studioId: string
    startTime?: { gte?: Date; lte?: Date }
    recurringGroupId?: string
    OR?: Array<{ notes: null } | { NOT: { notes: { contains: string } } }>
  } = { studioId }

  whereClause.OR = [
    { notes: null },
    { NOT: { notes: { contains: CANCELLED_CLASS_AUDIT_MARKER } } },
  ]

  if (recurringGroupId) {
    whereClause.recurringGroupId = recurringGroupId
    if (futureOnly) {
      whereClause.startTime = { gte: referenceNow }
    }
    return whereClause
  }

  if (startDate || endDate) {
    whereClause.startTime = getZonedDateFilterRangeUtc({ startDate, endDate, timeZone })
    return whereClause
  }

  if (applyGlobalFutureOnly && futureOnly) {
    whereClause.startTime = { gte: referenceNow }
  }

  return whereClause
}

export async function fetchStudioScheduleClasses(whereClause: {
  studioId: string
  startTime?: { gte?: Date; lte?: Date }
  recurringGroupId?: string
  OR?: Array<{ notes: null } | { NOT: { notes: { contains: string } } }>
}) {
  const classes = await db.classSession.findMany({
    where: whereClause,
    include: {
      classType: true,
      teacher: {
        include: {
          user: {
            select: { id: true, firstName: true, lastName: true },
          },
        },
      },
      location: true,
      bookings: {
        where: {
          status: { in: OCCUPIED_BOOKING_STATUSES },
        },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          status: true,
          client: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              healthIssues: true,
              classNotes: true,
            },
          },
        },
      },
      _count: {
        select: {
          bookings: {
            where: {
              status: { in: OCCUPIED_BOOKING_STATUSES },
            },
          },
        },
      },
    },
    orderBy: { startTime: "asc" },
  })

  return classes.map((classSession) => ({
    ...classSession,
    ...buildScheduleClientAlertCounts(classSession.bookings),
  }))
}

export function fetchStudioBlockedTimes(args: {
  studioId: string
  start: string | null
  end: string | null
  teacherId: string | null
}) {
  const { studioId, start, end, teacherId } = args

  const where: {
    teacher: { studioId: string }
    teacherId?: string
    OR?: Array<{
      startTime?: { gte?: Date; lte?: Date }
      endTime?: { gte?: Date; lte?: Date }
      AND?: Array<{ startTime?: { lte: Date }; endTime?: { gte: Date } }>
    }>
  } = {
    teacher: { studioId },
  }

  if (teacherId) {
    where.teacherId = teacherId
  }

  if (start && end) {
    const startDate = new Date(start)
    const endDate = new Date(end)
    where.OR = [
      { startTime: { gte: startDate, lte: endDate } },
      { endTime: { gte: startDate, lte: endDate } },
      { AND: [{ startTime: { lte: startDate } }, { endTime: { gte: endDate } }] },
    ]
  }

  return db.teacherBlockedTime.findMany({
    where,
    include: {
      teacher: {
        include: {
          user: {
            select: { firstName: true, lastName: true },
          },
        },
      },
    },
    orderBy: { startTime: "asc" },
  })
}

export function fetchStudioBrandingSummary(studioId: string) {
  return db.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      name: true,
      subdomain: true,
      primaryColor: true,
      stripeCurrency: true,
      paymentProvider: true,
      paymentAccounts: {
        where: { provider: "RYFT", disabledAt: null },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        select: {
          currency: true,
          locationId: true,
          isDefault: true,
          status: true,
          chargesEnabled: true,
          payoutsEnabled: true,
          onboardingComplete: true,
          disabledAt: true,
        },
      },
      timezone: true,
      country: true,
      locationScopedCreditsEnabled: true,
      appConfig: {
        select: {
          bookingFlowConfig: true,
        },
      },
    },
  })
}

export function toMobileStudioSummary(studio: StudioBrandingSummary) {
  return {
    id: studio.id,
    name: studio.name,
    subdomain: studio.subdomain,
    primaryColor: studio.primaryColor,
    currency: resolveProviderDefaultCurrency(studio),
    timezone: studio.timezone,
  }
}
