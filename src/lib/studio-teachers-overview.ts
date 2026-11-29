import { db } from "@/lib/db"
import { NOT_CANCELLED_BY_STUDIO } from "@/lib/class-capacity"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { namesByUse } from "@/lib/studio-locations-overview"

// The Teachers list: what each teacher teaches, where, how busy their next week is and their
// next class. Classes and locations come from the schedule from a month ago to three months
// ahead, the same window the Classes and Locations pages use.

const DAY_MS = 24 * 60 * 60 * 1000
const LOOKBACK_DAYS = 30
const LOOKAHEAD_DAYS = 90

export type TeachersOverviewRow = {
  id: string
  name: string
  initials: string
  email: string
  specialties: string[]
  isActive: boolean
  /** Classes on the schedule in the next 7 days. */
  nextWeekCount: number
  /** Most classes first. */
  classTypes: string[]
  locations: string[]
  nextClass: { startTime: string; timeZone: string; className: string; locationName: string } | null
}

export async function loadStudioTeachersOverview(studioId: string, now = new Date()): Promise<TeachersOverviewRow[]> {
  const [studio, teachers] = await Promise.all([
    db.studio.findUnique({ where: { id: studioId }, select: { timezone: true, country: true } }),
    db.teacher.findMany({
      where: { studioId },
      select: {
        id: true,
        isActive: true,
        specialties: true,
        user: { select: { firstName: true, lastName: true, email: true } },
      },
    }),
  ])
  if (teachers.length === 0) return []

  const teacherIds = teachers.map((teacher) => teacher.id)
  const base = { studioId, teacherId: { in: teacherIds }, ...NOT_CANCELLED_BY_STUDIO }
  const [nextWeek, use, nextClasses] = await Promise.all([
    db.classSession.groupBy({
      by: ["teacherId"],
      where: { ...base, startTime: { gte: now, lt: new Date(now.getTime() + 7 * DAY_MS) } },
      _count: { _all: true },
    }),
    db.classSession.groupBy({
      by: ["teacherId", "classTypeId", "locationId"],
      where: {
        ...base,
        startTime: {
          gte: new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS),
          lte: new Date(now.getTime() + LOOKAHEAD_DAYS * DAY_MS),
        },
      },
      _count: { _all: true },
    }),
    db.classSession.findMany({
      where: { ...base, startTime: { gte: now } },
      orderBy: { startTime: "asc" },
      distinct: ["teacherId"],
      select: {
        teacherId: true,
        startTime: true,
        timezone: true,
        classType: { select: { name: true } },
        location: { select: { name: true, timezone: true } },
      },
    }),
  ])

  const classTypeIds = Array.from(new Set(use.map((entry) => entry.classTypeId)))
  const locationIds = Array.from(new Set(use.map((entry) => entry.locationId)))
  const [classTypes, locations] = await Promise.all([
    classTypeIds.length ? db.classType.findMany({ where: { id: { in: classTypeIds }, studioId }, select: { id: true, name: true } }) : Promise.resolve([]),
    locationIds.length ? db.location.findMany({ where: { id: { in: locationIds }, studioId }, select: { id: true, name: true } }) : Promise.resolve([]),
  ])
  const classTypeName = new Map(classTypes.map((classType) => [classType.id, classType.name]))
  const locationName = new Map(locations.map((location) => [location.id, location.name]))
  const nextWeekBy = new Map(nextWeek.map((entry) => [entry.teacherId, entry._count._all]))
  const nextClassBy = new Map(nextClasses.map((session) => [session.teacherId, session]))

  const rows = teachers.map((teacher): TeachersOverviewRow => {
    const theirs = use.filter((entry) => entry.teacherId === teacher.id)
    const next = nextClassBy.get(teacher.id)
    const firstName = (teacher.user.firstName || "").trim()
    const lastName = (teacher.user.lastName || "").trim()
    return {
      id: teacher.id,
      name: `${firstName} ${lastName}`.trim() || teacher.user.email,
      initials: `${firstName[0] || ""}${lastName[0] || ""}`.toUpperCase() || "?",
      email: teacher.user.email,
      specialties: teacher.specialties.filter((specialty) => specialty.trim()),
      isActive: teacher.isActive,
      nextWeekCount: nextWeekBy.get(teacher.id) || 0,
      classTypes: namesByUse(theirs.map((entry) => ({ key: entry.classTypeId, count: entry._count._all })), classTypeName),
      locations: namesByUse(theirs.map((entry) => ({ key: entry.locationId, count: entry._count._all })), locationName),
      nextClass: next
        ? {
            startTime: next.startTime.toISOString(),
            timeZone: resolveClassSessionTimeZone({
              classSessionTimeZone: next.timezone,
              locationTimeZone: next.location.timezone,
              studioTimeZone: studio?.timezone,
              country: studio?.country,
            }),
            className: next.classType.name,
            locationName: next.location.name,
          }
        : null,
    }
  })

  // Active first, then by name.
  return rows.sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name))
}
