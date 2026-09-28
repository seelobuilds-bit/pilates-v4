import crypto from "crypto"
import type { Prisma, PrismaClient } from "@prisma/client"
import {
  ESTABLISHED_SERIES_MIN_CLASSES,
  planWeeklySeriesLinks,
  weeklySlotKey,
  weeklySlotRefOf,
  type SeriesLinkCandidate,
  type WeeklyClassLink,
  type WeeklySlotRef,
} from "@/lib/class-series"
import { resolveClassSessionTimeZone, resolveStudioTimeZone } from "@/lib/timezone"

// Links upcoming classes that clearly belong to one weekly class into one series
// (see planWeeklySeriesLinks). Only recurringGroupId is ever written: times,
// instructors, rooms, sizes and bookings stay exactly as they are. Takes the
// client to use, so the tools can run it inside their own transaction and the
// one-off link-up script can pass its own connection.

type LinkClient = Prisma.TransactionClient | PrismaClient

const CANCELLED_CLASS_AUDIT_MARKER = "Class cancelled by studio"
const notCancelled = {
  OR: [{ notes: null }, { NOT: { notes: { contains: CANCELLED_CLASS_AUDIT_MARKER } } }],
}

export async function loadWeeklyLinkCandidates(
  client: LinkClient,
  studioId: string,
  options: { now: Date; slots?: readonly WeeklySlotRef[] }
) {
  if (options.slots && options.slots.length === 0) return { classes: [], groupSizes: new Map<string, number>() }
  const studio = await client.studio.findUnique({ where: { id: studioId }, select: { timezone: true, country: true } })
  const studioTimeZone = resolveStudioTimeZone({ studioTimeZone: studio?.timezone, country: studio?.country })
  const rows = await client.classSession.findMany({
    where: {
      studioId,
      startTime: { gt: options.now },
      ...notCancelled,
      ...(options.slots
        ? {
            classTypeId: { in: [...new Set(options.slots.map((slot) => slot.classTypeId))] },
            locationId: { in: [...new Set(options.slots.map((slot) => slot.locationId))] },
          }
        : {}),
    },
    select: {
      id: true,
      startTime: true,
      timezone: true,
      classTypeId: true,
      locationId: true,
      recurringGroupId: true,
      location: { select: { timezone: true } },
    },
    orderBy: { startTime: "asc" },
  })
  const wanted = options.slots ? new Set(options.slots.map(weeklySlotKey)) : null
  const classes: SeriesLinkCandidate[] = []
  for (const row of rows) {
    const candidate: SeriesLinkCandidate = {
      id: row.id,
      startTime: row.startTime,
      timeZone: resolveClassSessionTimeZone({
        classSessionTimeZone: row.timezone,
        locationTimeZone: row.location?.timezone,
        studioTimeZone,
      }),
      classTypeId: row.classTypeId,
      locationId: row.locationId,
      recurringGroupId: row.recurringGroupId,
    }
    if (wanted && !wanted.has(weeklySlotKey(weeklySlotRefOf(candidate)))) continue
    classes.push(candidate)
  }

  const groupIds = [...new Set(classes.map((cls) => cls.recurringGroupId).filter((id): id is string => Boolean(id)))]
  const groupSizes = new Map<string, number>()
  if (groupIds.length > 0) {
    const counts = await client.classSession.groupBy({
      by: ["recurringGroupId"],
      where: { studioId, recurringGroupId: { in: groupIds }, ...notCancelled },
      _count: { _all: true },
    })
    for (const row of counts) {
      if (row.recurringGroupId) groupSizes.set(row.recurringGroupId, row._count._all)
    }
  }
  return { classes, groupSizes }
}

export async function planStudioWeeklyLinks(
  client: LinkClient,
  studioId: string,
  options: { now: Date; slots?: readonly WeeklySlotRef[]; createGroupId?: () => string }
) {
  const { classes, groupSizes } = await loadWeeklyLinkCandidates(client, studioId, options)
  return {
    classes,
    groupSizes,
    ...planWeeklySeriesLinks({ classes, groupSizes, createGroupId: options.createGroupId ?? (() => crypto.randomUUID()) }),
  }
}

/**
 * Writes the planned links. Each class only moves if it still has the link it had
 * when planned, is still upcoming and was not cancelled in the meantime, so a stale
 * plan can never pull a class out of a series. Returns how many classes were linked.
 */
export async function applyWeeklyLinks(client: LinkClient, studioId: string, links: readonly WeeklyClassLink[], now: Date) {
  const batches = new Map<string, { from: string | null; to: string; ids: string[] }>()
  for (const link of links) {
    const key = `${link.fromGroupId ?? ""}>${link.toGroupId}`
    const batch = batches.get(key) ?? { from: link.fromGroupId, to: link.toGroupId, ids: [] }
    batch.ids.push(link.classId)
    batches.set(key, batch)
  }
  let linked = 0
  for (const batch of batches.values()) {
    const result = await client.classSession.updateMany({
      where: {
        id: { in: batch.ids },
        studioId,
        recurringGroupId: batch.from,
        startTime: { gt: now },
        ...notCancelled,
      },
      data: { recurringGroupId: batch.to },
    })
    linked += result.count
  }
  return linked
}

/** Links the loose classes in these weekly slots into their series. Used after a tool adds classes. */
export async function linkWeeklyClassSlots(client: LinkClient, studioId: string, slots: readonly WeeklySlotRef[], now = new Date()) {
  if (slots.length === 0) return 0
  const { links } = await planStudioWeeklyLinks(client, studioId, { now, slots })
  return applyWeeklyLinks(client, studioId, links, now)
}

function seriesIdsBySlot(classes: readonly SeriesLinkCandidate[], groupSizes: ReadonlyMap<string, number>) {
  const bySlot = new Map<string, Set<string>>()
  for (const cls of classes) {
    const groupId = cls.recurringGroupId
    if (!groupId || (groupSizes.get(groupId) ?? 0) < ESTABLISHED_SERIES_MIN_CLASSES) continue
    const key = weeklySlotKey(weeklySlotRefOf(cls))
    bySlot.set(key, (bySlot.get(key) ?? new Set()).add(groupId))
  }
  return bySlot
}

/** The one real series already running in these weekly slots, if there is exactly one. */
export async function findSeriesInWeeklySlots(client: LinkClient, studioId: string, slots: readonly WeeklySlotRef[], now = new Date()) {
  const { classes, groupSizes } = await loadWeeklyLinkCandidates(client, studioId, { now, slots })
  const series = new Set([...seriesIdsBySlot(classes, groupSizes).values()].flatMap((ids) => [...ids]))
  return series.size === 1 ? [...series][0] : null
}

/** For each weekly slot that has exactly one real series running, that series (keyed by weeklySlotKey). */
export async function findSeriesBySlot(client: LinkClient, studioId: string, slots: readonly WeeklySlotRef[], now = new Date()) {
  const { classes, groupSizes } = await loadWeeklyLinkCandidates(client, studioId, { now, slots })
  const result = new Map<string, string>()
  for (const [key, ids] of seriesIdsBySlot(classes, groupSizes)) {
    if (ids.size === 1) result.set(key, [...ids][0])
  }
  return result
}

export function weeklySlotsOfClasses(
  classes: readonly { startTime: Date; timeZone: string; classTypeId: string; locationId: string }[]
): WeeklySlotRef[] {
  const slots = new Map<string, WeeklySlotRef>()
  for (const cls of classes) {
    const ref = weeklySlotRefOf(cls)
    slots.set(weeklySlotKey(ref), ref)
  }
  return [...slots.values()]
}
