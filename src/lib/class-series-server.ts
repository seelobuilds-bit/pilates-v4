import crypto from "crypto"
import { cancelClassSessionsForStudio } from "@/lib/class-session-cancellation"
import {
  SERIES_CANCEL_CHUNK_SIZE,
  SERIES_EXTEND_MAX_DAYS,
  type SeriesCancelScope,
  type SeriesCandidateClass,
  type SeriesExtendSkipReason,
  type SeriesKind,
  type SeriesRelation,
  extensionTemplates,
  findTimetableEndings,
  planSeriesExtension,
  relationToViewedClass,
  selectSeriesClassIds,
  seriesKindFor,
  weeklySlotOf,
} from "@/lib/class-series"
import { db } from "@/lib/db"
import { diffDateKeysInDays, shiftDateKey } from "@/lib/schedule-week-copy"
import { getDatePartsInTimeZone, isDateOnly, resolveClassSessionTimeZone, resolveStudioTimeZone } from "@/lib/timezone"

const CANCELLED_CLASS_AUDIT_MARKER = "Class cancelled by studio"
const notCancelled = {
  OR: [{ notes: null }, { NOT: { notes: { contains: CANCELLED_CLASS_AUDIT_MARKER } } }],
}
// Weekly matches further back than this only tell us the class is regular; they are never cancelled or extended from.
const SERIES_LOOKBACK_MS = 12 * 7 * 24 * 60 * 60 * 1000
const ENDING_LOOKBACK_MS = 8 * 7 * 24 * 60 * 60 * 1000
const CREATE_CHUNK_SIZE = 500

export class ClassSeriesError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

type SeriesMemberRow = SeriesCandidateClass & {
  capacity: number
  relation: SeriesRelation
  teacherName: string
}

async function loadSeriesContext(studioId: string, classId: string, now: Date) {
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { timezone: true, country: true } })
  if (!studio) return null
  const studioTimeZone = resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country })

  const viewedRow = await db.classSession.findFirst({
    where: { id: classId, studioId },
    select: {
      id: true,
      startTime: true,
      endTime: true,
      timezone: true,
      capacity: true,
      classTypeId: true,
      locationId: true,
      teacherId: true,
      recurringGroupId: true,
      classType: { select: { name: true } },
      location: { select: { name: true, timezone: true } },
    },
  })
  if (!viewedRow) return null

  const lookbackStart = new Date(Math.min(viewedRow.startTime.getTime(), now.getTime()) - SERIES_LOOKBACK_MS)
  const [groupSize, candidateRows] = await Promise.all([
    viewedRow.recurringGroupId
      ? db.classSession.count({ where: { studioId, recurringGroupId: viewedRow.recurringGroupId, ...notCancelled } })
      : Promise.resolve(0),
    db.classSession.findMany({
      where: {
        studioId,
        AND: [
          notCancelled,
          {
            OR: [
              { classTypeId: viewedRow.classTypeId, locationId: viewedRow.locationId, startTime: { gte: lookbackStart } },
              ...(viewedRow.recurringGroupId ? [{ recurringGroupId: viewedRow.recurringGroupId, startTime: { gte: lookbackStart } }] : []),
            ],
          },
        ],
      },
      select: {
        id: true,
        startTime: true,
        endTime: true,
        timezone: true,
        capacity: true,
        classTypeId: true,
        locationId: true,
        teacherId: true,
        recurringGroupId: true,
        location: { select: { timezone: true } },
        teacher: { select: { user: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: { startTime: "asc" },
    }),
  ])

  const toCandidate = (row: {
    id: string
    startTime: Date
    endTime: Date
    timezone: string | null
    classTypeId: string
    locationId: string
    teacherId: string
    recurringGroupId: string | null
    location: { timezone: string | null } | null
  }): SeriesCandidateClass => ({
    id: row.id,
    startTime: row.startTime,
    endTime: row.endTime,
    timeZone: resolveClassSessionTimeZone({
      classSessionTimeZone: row.timezone,
      locationTimeZone: row.location?.timezone,
      studioTimeZone,
    }),
    classTypeId: row.classTypeId,
    locationId: row.locationId,
    teacherId: row.teacherId,
    recurringGroupId: row.recurringGroupId,
  })

  const viewed = toCandidate(viewedRow)
  const members: SeriesMemberRow[] = []
  let viewedTeacherName = ""
  for (const row of candidateRows) {
    const candidate = toCandidate(row)
    const relation = relationToViewedClass(viewed, candidate)
    if (!relation) continue
    const teacherName = [row.teacher.user.firstName, row.teacher.user.lastName].filter(Boolean).join(" ")
    if (relation === "this") viewedTeacherName = teacherName
    members.push({ ...candidate, capacity: row.capacity, relation, teacherName })
  }
  // A class that was cancelled (kept in the history) is still the one on screen.
  if (!members.some((member) => member.id === viewed.id)) {
    members.push({ ...viewed, capacity: viewedRow.capacity, relation: "this", teacherName: viewedTeacherName })
  }

  const kind: SeriesKind = seriesKindFor({
    recurringGroupId: viewed.recurringGroupId,
    groupSize,
    weeklyMatches: members.filter((member) => member.relation === "weekly" || member.relation === "cover").length,
  })

  return { studioTimeZone, viewed, viewedRow, members, kind }
}

type SeriesContext = NonNullable<Awaited<ReturnType<typeof loadSeriesContext>>>

function memberSummaries(context: SeriesContext, now: Date) {
  return context.members.map((member) => ({
    id: member.id,
    startTime: member.startTime.toISOString(),
    started: member.startTime.getTime() <= now.getTime(),
    relation: member.relation,
  }))
}

/** What the class page and the cancel box show: how the class repeats and every class a cancel choice could cover. */
export async function loadClassSeries(studioId: string, classId: string, now = new Date()) {
  const context = await loadSeriesContext(studioId, classId, now)
  if (!context) return null
  const { viewed, viewedRow, kind } = context

  // Only the classes a choice can reach are listed: the one on screen and everything still to come.
  const listed = (kind === "single" ? context.members.filter((member) => member.relation === "this") : context.members)
    .filter((member) => member.relation === "this" || member.startTime.getTime() > now.getTime())
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  const listedIds = listed.map((member) => member.id)
  const [bookingCounts, waitlistCounts] = await Promise.all([
    db.booking.groupBy({
      by: ["classSessionId"],
      where: { classSessionId: { in: listedIds }, status: { in: ["PENDING", "CONFIRMED"] } },
      _count: { _all: true },
    }),
    db.waitlist.groupBy({
      by: ["classSessionId"],
      where: { classSessionId: { in: listedIds }, status: { in: ["WAITING", "NOTIFIED"] } },
      _count: { _all: true },
    }),
  ])
  const booked = new Map(bookingCounts.map((row) => [row.classSessionId, row._count._all]))
  const waiting = new Map(waitlistCounts.map((row) => [row.classSessionId, row._count._all]))

  const viewedSlot = weeklySlotOf(viewed)
  const regular = context.members.filter((member) => member.relation !== "cover")
  const regularUpcoming = regular
    .filter((member) => member.startTime.getTime() > now.getTime())
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  const lastRegular = [...regular].sort((a, b) => b.startTime.getTime() - a.startTime.getTime())[0]
  const lastUpcoming = regularUpcoming[regularUpcoming.length - 1]

  return {
    classId: viewed.id,
    kind,
    timeZone: viewed.timeZone,
    viewed: {
      id: viewed.id,
      startTime: viewed.startTime.toISOString(),
      started: viewed.startTime.getTime() <= now.getTime(),
      localDate: viewedSlot.localDate,
      localTime: viewedSlot.localTime,
      weekday: viewedSlot.weekday,
      className: viewedRow.classType.name,
      locationName: viewedRow.location.name,
    },
    repeat:
      kind === "single"
        ? null
        : {
            linked: kind === "series",
            weekdays: regularUpcoming.length
              ? [...new Set(regularUpcoming.map((member) => weeklySlotOf(member).weekday))]
              : [viewedSlot.weekday],
            localTime: viewedSlot.localTime,
            upcomingCount: regularUpcoming.length,
            lastStartTime: (lastUpcoming ?? lastRegular)?.startTime.toISOString() ?? null,
            lastLocalDate: lastUpcoming || lastRegular ? weeklySlotOf(lastUpcoming ?? lastRegular).localDate : null,
          },
    members: listed.map((member) => {
      const slot = weeklySlotOf(member)
      return {
        id: member.id,
        startTime: member.startTime.toISOString(),
        started: member.startTime.getTime() <= now.getTime(),
        relation: member.relation,
        localDate: slot.localDate,
        localTime: slot.localTime,
        teacherName: member.teacherName,
        booked: booked.get(member.id) ?? 0,
        waiting: waiting.get(member.id) ?? 0,
      }
    }),
  }
}

export type ClassSeriesView = NonNullable<Awaited<ReturnType<typeof loadClassSeries>>>

export function parseSeriesCancelRequest(body: unknown) {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const scope = input.scope
  if (scope !== "this" && scope !== "following" && scope !== "upcoming") {
    throw new ClassSeriesError("Choose which classes to cancel.")
  }
  const classIds = Array.isArray(input.classIds)
    ? input.classIds.filter((id): id is string => typeof id === "string" && id.length > 0)
    : null
  return { scope: scope as SeriesCancelScope, includeCover: input.includeCover === true, classIds }
}

/**
 * Cancels the classes one choice covers, using the same rules as cancelling a
 * single class: bookings cancelled, credits returned, people emailed, empty
 * classes removed. The owner's ticked list can only narrow the choice.
 */
export async function cancelClassSeries(input: {
  studioId: string
  classId: string
  scope: SeriesCancelScope
  includeCover: boolean
  classIds: string[] | null
  actorUserId: string
  now?: Date
}) {
  const now = input.now ?? new Date()
  const context = await loadSeriesContext(input.studioId, input.classId, now)
  if (!context) throw new ClassSeriesError("Class not found", 404)

  let ids = selectSeriesClassIds({
    members: memberSummaries(context, now),
    viewedId: context.viewed.id,
    scope: input.scope,
    includeCover: input.includeCover,
  })
  if (input.classIds) {
    const chosen = new Set(input.classIds)
    ids = ids.filter((id) => chosen.has(id))
  }
  if (ids.length === 0) throw new ClassSeriesError("There are no classes left to cancel for that choice.")

  const totals = {
    requestedClasses: ids.length,
    cancelledClasses: 0,
    deletedEmptyClasses: 0,
    preservedCancelledClasses: 0,
    cancelledBookings: 0,
    replacementCreditsGranted: 0,
    creditsNotRestored: 0,
    notifiedClients: 0,
    notifiedWaitlist: 0,
  }
  // Small batches keep each database transaction short. A batch that fails leaves the
  // earlier ones done; running the same choice again picks up only what is left.
  for (let index = 0; index < ids.length; index += SERIES_CANCEL_CHUNK_SIZE) {
    const result = await cancelClassSessionsForStudio(db, {
      studioId: input.studioId,
      classSessionIds: ids.slice(index, index + SERIES_CANCEL_CHUNK_SIZE),
      actorUserId: input.actorUserId,
    })
    totals.cancelledClasses += result.cancelledClasses
    totals.deletedEmptyClasses += result.deletedEmptyClasses
    totals.preservedCancelledClasses += result.preservedCancelledClasses ?? 0
    totals.cancelledBookings += result.cancelledBookings
    totals.replacementCreditsGranted += result.replacementCreditsGranted
    totals.creditsNotRestored += result.creditsNotRestored
    totals.notifiedClients += result.notifiedClients
    totals.notifiedWaitlist += result.notifiedWaitlist
  }
  return totals
}

// ---------- Extend ----------

function todayKey(timeZone: string, now: Date) {
  return getDatePartsInTimeZone(now, timeZone).date
}

async function planExtension(studioId: string, classId: string, untilDate: unknown, now: Date) {
  if (typeof untilDate !== "string" || !isDateOnly(untilDate)) throw new ClassSeriesError("Choose the date to extend the class until.")
  const context = await loadSeriesContext(studioId, classId, now)
  if (!context) throw new ClassSeriesError("Class not found", 404)

  const regular = context.members.filter((member) => member.relation !== "cover")
  const templates = extensionTemplates(regular)
  if (templates.length === 0) throw new ClassSeriesError("This class has nothing to repeat.")
  const lastDate = templates.map((template) => template.localDate).sort().slice(-1)[0]
  if (diffDateKeysInDays(untilDate, lastDate) <= 0) {
    throw new ClassSeriesError("Pick a date after the last class that is already on the timetable.")
  }
  const today = todayKey(context.viewed.timeZone, now)
  if (diffDateKeysInDays(untilDate, today) > SERIES_EXTEND_MAX_DAYS) {
    throw new ClassSeriesError("You can extend up to two years ahead at a time.")
  }

  const firstNewDate = templates.map((template) => shiftDateKey(template.localDate, 7)).sort()[0]
  // A day of padding either side covers classes near midnight and other time zones.
  const rangeStart = new Date(`${shiftDateKey(firstNewDate, -1)}T00:00:00.000Z`)
  const rangeEnd = new Date(`${shiftDateKey(untilDate, 2)}T00:00:00.000Z`)
  const teacherIds = [...new Set(templates.map((template) => template.teacherId))]
  const [existingClasses, blockedTimes] = await Promise.all([
    db.classSession.findMany({
      where: { studioId, startTime: { lt: rangeEnd }, endTime: { gt: rangeStart }, ...notCancelled },
      select: { teacherId: true, locationId: true, startTime: true, endTime: true },
    }),
    db.teacherBlockedTime.findMany({
      where: { teacherId: { in: teacherIds }, startTime: { lt: rangeEnd }, endTime: { gt: rangeStart } },
      select: { teacherId: true, startTime: true, endTime: true },
    }),
  ])

  const plan = planSeriesExtension({ templates, untilDate, existingClasses, blockedTimes, now })
  const latestRegular = [...regular].sort((a, b) => b.startTime.getTime() - a.startTime.getTime())[0]
  const recurringGroupId =
    context.kind === "series" ? context.viewed.recurringGroupId : latestRegular?.recurringGroupId ?? null
  return { context, plan, recurringGroupId }
}

function summarizeExtension(plan: ReturnType<typeof planSeriesExtension>) {
  const skipped = plan.skipped.filter((item) => item.reason !== "in_past")
  const skippedByReason = skipped.reduce<Record<Exclude<SeriesExtendSkipReason, "in_past">, number>>(
    (counts, item) => {
      if (item.reason !== "in_past") counts[item.reason] += 1
      return counts
    },
    { teacher_busy: 0, location_busy: 0, teacher_blocked: 0 }
  )
  return {
    willCreate: plan.toCreate.length,
    firstStartTime: plan.toCreate[0]?.startTime.toISOString() ?? null,
    lastStartTime: plan.toCreate[plan.toCreate.length - 1]?.startTime.toISOString() ?? null,
    skipped: skipped.length,
    skippedByReason,
    skippedDates: skipped.slice(0, 20).map((item) => ({ startTime: item.startTime.toISOString(), reason: item.reason })),
  }
}

export async function previewClassSeriesExtension(studioId: string, classId: string, untilDate: unknown, now = new Date()) {
  const { plan } = await planExtension(studioId, classId, untilDate, now)
  return summarizeExtension(plan)
}

/** Adds the missing weeks with the same class, instructor, room, size and time. Never touches bookings. */
export async function extendClassSeries(studioId: string, classId: string, untilDate: unknown, now = new Date()) {
  const { plan, recurringGroupId } = await planExtension(studioId, classId, untilDate, now)
  const summary = summarizeExtension(plan)
  if (plan.toCreate.length === 0) {
    throw new ClassSeriesError("Nothing to add: every one of those weeks already has a class then, or is blocked.")
  }
  const groupId = recurringGroupId || crypto.randomUUID()
  const rows = plan.toCreate.map((cls) => ({
    studioId,
    classTypeId: cls.classTypeId,
    teacherId: cls.teacherId,
    locationId: cls.locationId,
    startTime: cls.startTime,
    endTime: cls.endTime,
    timezone: cls.timeZone,
    capacity: cls.capacity,
    recurringGroupId: groupId,
  }))
  const chunks: Array<typeof rows> = []
  for (let index = 0; index < rows.length; index += CREATE_CHUNK_SIZE) chunks.push(rows.slice(index, index + CREATE_CHUNK_SIZE))
  const results = await db.$transaction(chunks.map((chunk) => db.classSession.createMany({ data: chunk })))
  return { ...summary, created: results.reduce((total, result) => total + result.count, 0) }
}

// ---------- Ending soon ----------

export async function loadTimetableEndings(studioId: string, warnWeeks: number, now = new Date()) {
  if (warnWeeks <= 0) return { warnWeeks, weekly: [], locations: [] }
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { timezone: true, country: true } })
  const studioTimeZone = resolveStudioTimeZone({ studioTimeZone: studio?.timezone, country: studio?.country })
  const rows = await db.classSession.findMany({
    where: { studioId, startTime: { gte: new Date(now.getTime() - ENDING_LOOKBACK_MS) }, ...notCancelled },
    select: {
      id: true,
      startTime: true,
      timezone: true,
      classTypeId: true,
      locationId: true,
      classType: { select: { name: true } },
      location: { select: { name: true, timezone: true } },
    },
  })
  const endings = findTimetableEndings({
    now,
    warnWeeks,
    classes: rows.map((row) => ({
      id: row.id,
      startTime: row.startTime,
      timeZone: resolveClassSessionTimeZone({
        classSessionTimeZone: row.timezone,
        locationTimeZone: row.location.timezone,
        studioTimeZone,
      }),
      classTypeId: row.classTypeId,
      classTypeName: row.classType.name,
      locationId: row.locationId,
      locationName: row.location.name,
    })),
  })
  const locationCount = new Set(rows.map((row) => row.locationId)).size
  return { warnWeeks, locationCount, ...endings }
}
