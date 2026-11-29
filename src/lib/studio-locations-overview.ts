import { db } from "@/lib/db"
import { NOT_CANCELLED_BY_STUDIO } from "@/lib/class-capacity"

// The Locations list: what runs at each studio, who teaches there and how busy the next week is.
// Teachers and classes come from what is on the schedule from a month ago to three months ahead,
// the same window the Classes page uses for "Who teaches it".

const DAY_MS = 24 * 60 * 60 * 1000
const LOOKBACK_DAYS = 30
const LOOKAHEAD_DAYS = 90

export type LocationsOverviewRow = {
  id: string
  name: string
  addressLine: string
  phone: string | null
  imageUrl: string | null
  isActive: boolean
  /** Classes on the schedule in the next 7 days. */
  nextWeekCount: number
  upcomingCount: number
  /** Most classes first. */
  teachers: string[]
  classTypes: string[]
}

export function locationAddressLine(location: { address?: string | null; city?: string | null; state?: string | null; zipCode?: string | null }) {
  const city = (location.city || "").trim()
  const state = (location.state || "").trim()
  return [location.address, city, state && state.toLowerCase() !== city.toLowerCase() ? state : "", location.zipCode]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(", ")
}

/** Names ordered by how many classes they have, most first. */
export function namesByUse<T extends string>(entries: { key: T; count: number }[], nameOf: Map<T, string>) {
  const totals = new Map<T, number>()
  for (const entry of entries) totals.set(entry.key, (totals.get(entry.key) || 0) + entry.count)
  return Array.from(totals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([key]) => nameOf.get(key))
    .filter((name): name is string => Boolean(name))
}

export async function loadStudioLocationsOverview(studioId: string, now = new Date()): Promise<LocationsOverviewRow[]> {
  const locations = await db.location.findMany({
    where: { studioId },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    select: { id: true, name: true, address: true, city: true, state: true, zipCode: true, phone: true, imageUrl: true, isActive: true },
  })
  if (locations.length === 0) return []

  const locationIds = locations.map((location) => location.id)
  const base = { studioId, locationId: { in: locationIds }, ...NOT_CANCELLED_BY_STUDIO }
  const [nextWeek, upcoming, use] = await Promise.all([
    db.classSession.groupBy({
      by: ["locationId"],
      where: { ...base, startTime: { gte: now, lt: new Date(now.getTime() + 7 * DAY_MS) } },
      _count: { _all: true },
    }),
    db.classSession.groupBy({
      by: ["locationId"],
      where: { ...base, startTime: { gte: now } },
      _count: { _all: true },
    }),
    db.classSession.groupBy({
      by: ["locationId", "teacherId", "classTypeId"],
      where: {
        ...base,
        startTime: {
          gte: new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS),
          lte: new Date(now.getTime() + LOOKAHEAD_DAYS * DAY_MS),
        },
      },
      _count: { _all: true },
    }),
  ])

  const teacherIds = Array.from(new Set(use.map((entry) => entry.teacherId)))
  const classTypeIds = Array.from(new Set(use.map((entry) => entry.classTypeId)))
  const [teachers, classTypes] = await Promise.all([
    teacherIds.length
      ? db.teacher.findMany({ where: { id: { in: teacherIds }, studioId }, select: { id: true, user: { select: { firstName: true, lastName: true } } } })
      : Promise.resolve([]),
    classTypeIds.length
      ? db.classType.findMany({ where: { id: { in: classTypeIds }, studioId }, select: { id: true, name: true } })
      : Promise.resolve([]),
  ])
  const teacherName = new Map(teachers.map((teacher) => [teacher.id, `${teacher.user.firstName} ${teacher.user.lastName}`.trim()]))
  const classTypeName = new Map(classTypes.map((classType) => [classType.id, classType.name]))
  const nextWeekBy = new Map(nextWeek.map((entry) => [entry.locationId, entry._count._all]))
  const upcomingBy = new Map(upcoming.map((entry) => [entry.locationId, entry._count._all]))

  return locations.map((location) => {
    const here = use.filter((entry) => entry.locationId === location.id)
    return {
      id: location.id,
      name: location.name,
      addressLine: locationAddressLine(location),
      phone: location.phone?.trim() || null,
      imageUrl: location.imageUrl?.trim() || null,
      isActive: location.isActive,
      nextWeekCount: nextWeekBy.get(location.id) || 0,
      upcomingCount: upcomingBy.get(location.id) || 0,
      teachers: namesByUse(here.map((entry) => ({ key: entry.teacherId, count: entry._count._all })), teacherName),
      classTypes: namesByUse(here.map((entry) => ({ key: entry.classTypeId, count: entry._count._all })), classTypeName),
    }
  })
}
