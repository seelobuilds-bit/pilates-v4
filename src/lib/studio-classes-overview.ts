import { db } from "@/lib/db"
import { NOT_CANCELLED_BY_STUDIO, PLACE_HOLDING_BOOKING_STATUSES } from "@/lib/class-capacity"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { buildClassBookingLinkPath, signClassBookingLink } from "@/lib/class-booking-link"
import { buildPublicEvent } from "@/lib/public-events"
import { resolveBookingFlowPresentationConfig } from "@/lib/booking-flow-presentation"
import { classTypeColor } from "@/lib/class-type-color"

// Everything the Classes page lists (Classes and "Events & pop-ups"), in one read-only pass.
// Owner view: real teacher names, archived class types included.

const DAY_MS = 24 * 60 * 60 * 1000
// "Who teaches it": teachers of this class from a month back to three months ahead.
const TEACHER_LOOKBACK_DAYS = 30
const TEACHER_LOOKAHEAD_DAYS = 90
// Upcoming dates listed under each event; the rest are counted ("+3 more dates").
const EVENT_DATES_SHOWN = 30
const EVENT_SESSIONS_LIMIT = 300

export type ClassesOverviewEventDate = {
  id: string
  startTime: string
  endTime: string
  timeZone: string
  locationName: string
  teacherName: string
  price: number
  currency: string
  capacity: number
  spotsLeft: number
  isFull: boolean
  /** Signed "Copy booking link" path: opens this date's checkout straight away. */
  bookingLinkPath: string | null
}

export type ClassesOverviewRow = {
  id: string
  name: string
  description: string | null
  color: string
  duration: number
  capacity: number
  price: number
  isActive: boolean
  kind: "class" | "event"
  event: { showOnBookingPage: boolean; creditsCanPay: boolean } | null
  /** Hidden from the booking page in Booking flow settings. */
  hiddenFromBooking: boolean
  teachers: string[]
  upcomingCount: number
  totalSessions: number
  eventDates: ClassesOverviewEventDate[]
  moreEventDates: number
}

export type ClassesOverview = {
  currency: string
  rows: ClassesOverviewRow[]
}

export async function loadStudioClassesOverview(studioId: string, now = new Date()): Promise<ClassesOverview> {
  const [studio, classTypes] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: {
        subdomain: true,
        timezone: true,
        country: true,
        stripeCurrency: true,
        appConfig: { select: { bookingFlowConfig: true } },
        stripeAccounts: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: { currency: true, locationId: true, disabledAt: true, status: true },
        },
      },
    }),
    db.classType.findMany({
      where: { studioId },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        description: true,
        duration: true,
        capacity: true,
        price: true,
        isActive: true,
        bookingFlowConfig: true,
      },
    }),
  ])
  const currency = (studio?.stripeCurrency || "usd").toLowerCase()
  if (!studio || classTypes.length === 0) return { currency, rows: [] }

  const classTypeIds = classTypes.map((classType) => classType.id)
  const eventTypeIds = classTypes
    .filter((classType) => classEventSettingsFromConfig(classType.bookingFlowConfig).isEvent)
    .map((classType) => classType.id)

  const [totalCounts, upcomingCounts, teacherUse, eventSessions] = await Promise.all([
    db.classSession.groupBy({
      by: ["classTypeId"],
      where: { studioId, classTypeId: { in: classTypeIds } },
      _count: { _all: true },
    }),
    db.classSession.groupBy({
      by: ["classTypeId"],
      where: { studioId, classTypeId: { in: classTypeIds }, startTime: { gte: now }, ...NOT_CANCELLED_BY_STUDIO },
      _count: { _all: true },
    }),
    db.classSession.groupBy({
      by: ["classTypeId", "teacherId"],
      where: {
        studioId,
        classTypeId: { in: classTypeIds },
        startTime: {
          gte: new Date(now.getTime() - TEACHER_LOOKBACK_DAYS * DAY_MS),
          lte: new Date(now.getTime() + TEACHER_LOOKAHEAD_DAYS * DAY_MS),
        },
        ...NOT_CANCELLED_BY_STUDIO,
      },
      _count: { _all: true },
    }),
    eventTypeIds.length > 0
      ? db.classSession.findMany({
          where: { studioId, classTypeId: { in: eventTypeIds }, startTime: { gte: now }, ...NOT_CANCELLED_BY_STUDIO },
          include: {
            teacher: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
            location: true,
            _count: {
              select: {
                bookings: { where: { status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } } },
                waitlists: { where: { status: "WAITING" } },
              },
            },
          },
          orderBy: { startTime: "asc" },
          take: EVENT_SESSIONS_LIMIT,
        })
      : Promise.resolve([]),
  ])

  const teacherIds = Array.from(new Set(teacherUse.map((entry) => entry.teacherId)))
  const teachers = teacherIds.length
    ? await db.teacher.findMany({
        where: { id: { in: teacherIds }, studioId },
        select: { id: true, user: { select: { firstName: true, lastName: true } } },
      })
    : []
  const teacherNameById = new Map(
    teachers.map((teacher) => [teacher.id, `${teacher.user.firstName} ${teacher.user.lastName}`.trim()])
  )
  const teacherNamesByClassTypeId = new Map<string, string[]>()
  for (const entry of [...teacherUse].sort((a, b) => b._count._all - a._count._all)) {
    const name = teacherNameById.get(entry.teacherId)
    if (!name) continue
    const list = teacherNamesByClassTypeId.get(entry.classTypeId) || []
    if (!list.includes(name)) list.push(name)
    teacherNamesByClassTypeId.set(entry.classTypeId, list)
  }

  const totalByClassTypeId = new Map(totalCounts.map((entry) => [entry.classTypeId, entry._count._all]))
  const upcomingByClassTypeId = new Map(upcomingCounts.map((entry) => [entry.classTypeId, entry._count._all]))
  const presentation = resolveBookingFlowPresentationConfig(studio.appConfig?.bookingFlowConfig)
  const hiddenClassTypeIds = new Set(presentation.hiddenClassTypeIds)
  const classTypeById = new Map(classTypes.map((classType) => [classType.id, classType]))

  const eventDatesByClassTypeId = new Map<string, ClassesOverviewEventDate[]>()
  for (const session of eventSessions) {
    const classType = classTypeById.get(session.classTypeId)
    if (!classType) continue
    const event = buildPublicEvent({
      studio: {
        timezone: studio.timezone,
        country: studio.country,
        stripeCurrency: studio.stripeCurrency,
        bookingFlowConfig: studio.appConfig?.bookingFlowConfig,
        stripeAccounts: studio.stripeAccounts,
      },
      classType,
      session: { ...session, placesTaken: session._count.bookings, waitlistCount: session._count.waitlists },
      // Staff see the real teacher, whatever the booking page hides.
      presentation: { hideTeacherNames: false, hiddenTeacherIds: [] },
    })
    const list = eventDatesByClassTypeId.get(session.classTypeId) || []
    list.push({
      id: session.id,
      startTime: session.startTime.toISOString(),
      endTime: session.endTime.toISOString(),
      timeZone: event.timezone,
      locationName: session.location.name,
      teacherName: `${session.teacher.user.firstName} ${session.teacher.user.lastName}`.trim(),
      price: event.price,
      currency: event.currency,
      capacity: session.capacity,
      spotsLeft: event.spotsLeft,
      isFull: event.isFull,
      bookingLinkPath: studio.subdomain
        ? buildClassBookingLinkPath({
            subdomain: studio.subdomain,
            classSessionId: session.id,
            code: signClassBookingLink({ studioId, classSessionId: session.id }),
          })
        : null,
    })
    eventDatesByClassTypeId.set(session.classTypeId, list)
  }

  const rows: ClassesOverviewRow[] = classTypes.map((classType) => {
    const event = classEventSettingsFromConfig(classType.bookingFlowConfig)
    const dates = eventDatesByClassTypeId.get(classType.id) || []
    const upcomingCount = upcomingByClassTypeId.get(classType.id) || 0
    return {
      id: classType.id,
      name: classType.name,
      description: classType.description,
      color: classTypeColor(classType.id),
      duration: classType.duration,
      capacity: classType.capacity,
      price: classType.price,
      isActive: classType.isActive,
      kind: event.isEvent ? "event" : "class",
      event: event.isEvent ? { showOnBookingPage: event.showOnBookingPage, creditsCanPay: event.creditsCanPay } : null,
      hiddenFromBooking: hiddenClassTypeIds.has(classType.id),
      teachers: teacherNamesByClassTypeId.get(classType.id) || [],
      upcomingCount,
      totalSessions: totalByClassTypeId.get(classType.id) || 0,
      eventDates: dates.slice(0, EVENT_DATES_SHOWN),
      moreEventDates: Math.max(0, upcomingCount - Math.min(dates.length, EVENT_DATES_SHOWN)),
    }
  })

  return { currency, rows }
}
