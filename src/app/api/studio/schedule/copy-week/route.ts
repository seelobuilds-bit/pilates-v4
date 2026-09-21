import { NextRequest, NextResponse } from "next/server"
import crypto from "crypto"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import {
  getZonedDayRangeUtc,
  isDateOnly,
  resolveClassSessionTimeZone,
  resolveStudioTimeZone,
} from "@/lib/timezone"
import {
  WEEK_COPY_MAX_WEEKS,
  getMondayDateKey,
  listTargetWeekStarts,
  planWeekCopy,
  shiftDateKey,
  type WeekCopySkipReason,
} from "@/lib/schedule-week-copy"

const CANCELLED_CLASS_AUDIT_MARKER = "Class cancelled by studio"
const CREATE_CHUNK_SIZE = 500
const SKIPPED_SAMPLE_SIZE = 40

const notCancelled = {
  OR: [{ notes: null }, { NOT: { notes: { contains: CANCELLED_CLASS_AUDIT_MARKER } } }],
}

// Copies every class in one week of the schedule into later weeks. Slots where
// the teacher or room is already taken, or the teacher has blocked time, are
// skipped, so running it twice never doubles a class up.
export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const studioId = session.user.studioId
    const body = await request.json()
    const { sourceWeekStart, firstTargetDate, repeatUntil, locationId, teacherId, classTypeId } = body
    const preview = body.preview === true

    if (!isDateOnly(sourceWeekStart) || !isDateOnly(firstTargetDate) || !isDateOnly(repeatUntil)) {
      return NextResponse.json({ error: "Choose the week to copy and the dates to copy it into." }, { status: 400 })
    }

    const sourceMonday = getMondayDateKey(sourceWeekStart)
    const targetWeekStarts = listTargetWeekStarts({ sourceWeekStart, firstTargetDate, repeatUntil })
    if (targetWeekStarts.length === 0) {
      return NextResponse.json({ error: "The end date needs to be after the first week you are copying into." }, { status: 400 })
    }
    const requestedWeeks = listTargetWeekStarts({ sourceWeekStart, firstTargetDate, repeatUntil, maxWeeks: WEEK_COPY_MAX_WEEKS + 1 })
    if (requestedWeeks.length > WEEK_COPY_MAX_WEEKS) {
      return NextResponse.json({ error: `You can copy into at most ${WEEK_COPY_MAX_WEEKS} weeks at a time.` }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: { timezone: true, country: true },
    })
    const studioTimeZone = resolveStudioTimeZone({ studioTimeZone: studio?.timezone, country: studio?.country })

    const sourceRangeStart = getZonedDayRangeUtc(sourceMonday, studioTimeZone).start
    const sourceRangeEnd = getZonedDayRangeUtc(shiftDateKey(sourceMonday, 6), studioTimeZone).end

    const sourceSessions = await db.classSession.findMany({
      where: {
        studioId,
        startTime: { gte: sourceRangeStart, lte: sourceRangeEnd },
        ...(typeof locationId === "string" && locationId ? { locationId } : {}),
        ...(typeof teacherId === "string" && teacherId ? { teacherId } : {}),
        ...(typeof classTypeId === "string" && classTypeId ? { classTypeId } : {}),
        ...notCancelled,
      },
      select: {
        id: true,
        classTypeId: true,
        teacherId: true,
        locationId: true,
        capacity: true,
        startTime: true,
        endTime: true,
        timezone: true,
        recurringGroupId: true,
        location: { select: { timezone: true } },
      },
      orderBy: { startTime: "asc" },
    })

    if (sourceSessions.length === 0) {
      return NextResponse.json({ error: "There are no classes in that week to copy." }, { status: 400 })
    }

    const firstTargetMonday = targetWeekStarts[0]
    const lastTargetMonday = targetWeekStarts[targetWeekStarts.length - 1]
    // A day of padding either side covers classes that run past midnight or sit in another timezone.
    const targetRangeStart = getZonedDayRangeUtc(shiftDateKey(firstTargetMonday, -1), studioTimeZone).start
    const targetRangeEnd = getZonedDayRangeUtc(shiftDateKey(lastTargetMonday, 7), studioTimeZone).end

    const [existingClasses, blockedTimes] = await Promise.all([
      db.classSession.findMany({
        where: {
          studioId,
          startTime: { lte: targetRangeEnd },
          endTime: { gte: targetRangeStart },
          ...notCancelled,
        },
        select: { teacherId: true, locationId: true, startTime: true, endTime: true },
      }),
      db.teacherBlockedTime.findMany({
        where: {
          teacherId: { in: Array.from(new Set(sourceSessions.map((cls) => cls.teacherId))) },
          startTime: { lte: targetRangeEnd },
          endTime: { gte: targetRangeStart },
        },
        select: { teacherId: true, startTime: true, endTime: true },
      }),
    ])

    const { toCreate, skipped } = planWeekCopy({
      sourceWeekStart: sourceMonday,
      targetWeekStarts,
      sourceClasses: sourceSessions.map((cls) => ({
        id: cls.id,
        classTypeId: cls.classTypeId,
        teacherId: cls.teacherId,
        locationId: cls.locationId,
        capacity: cls.capacity,
        startTime: cls.startTime,
        endTime: cls.endTime,
        timeZone: resolveClassSessionTimeZone({
          classSessionTimeZone: cls.timezone,
          locationTimeZone: cls.location?.timezone,
          studioTimeZone,
        }),
        recurringGroupId: cls.recurringGroupId,
      })),
      existingClasses,
      blockedTimes,
    })

    const skippedByReason = skipped.reduce<Record<WeekCopySkipReason, number>>(
      (counts, item) => ({ ...counts, [item.reason]: counts[item.reason] + 1 }),
      { teacher_busy: 0, location_busy: 0, teacher_blocked: 0, in_past: 0 }
    )

    const summary = {
      sourceClasses: sourceSessions.length,
      weeks: targetWeekStarts.length,
      firstWeekStart: firstTargetMonday,
      lastWeekStart: lastTargetMonday,
      willCreate: toCreate.length,
      skipped: skipped.length,
      skippedByReason,
      skippedSample: skipped.slice(0, SKIPPED_SAMPLE_SIZE).map((item) => ({
        startTime: item.startTime,
        reason: item.reason,
      })),
    }

    if (preview) {
      return NextResponse.json({ preview: true, ...summary })
    }

    if (toCreate.length === 0) {
      return NextResponse.json(
        { error: "Nothing to copy. Every one of those time slots already has a class or is blocked.", ...summary },
        { status: 400 }
      )
    }

    // One series per copied slot, so "reassign all" and "cancel all future" work on the copies.
    const groupIdBySource = new Map<string, string>()
    for (const cls of sourceSessions) {
      groupIdBySource.set(cls.id, cls.recurringGroupId || crypto.randomUUID())
    }

    const rows = toCreate.map((cls) => ({
      studioId,
      classTypeId: cls.classTypeId,
      teacherId: cls.teacherId,
      locationId: cls.locationId,
      startTime: cls.startTime,
      endTime: cls.endTime,
      timezone: cls.timeZone,
      capacity: cls.capacity,
      recurringGroupId: groupIdBySource.get(cls.sourceClassId) ?? null,
    }))

    const chunks: Array<typeof rows> = []
    for (let index = 0; index < rows.length; index += CREATE_CHUNK_SIZE) {
      chunks.push(rows.slice(index, index + CREATE_CHUNK_SIZE))
    }
    const results = await db.$transaction(chunks.map((chunk) => db.classSession.createMany({ data: chunk })))
    const created = results.reduce((total, result) => total + result.count, 0)

    return NextResponse.json({ success: true, created, ...summary })
  } catch (error) {
    console.error("Failed to copy schedule week:", error)
    return NextResponse.json({ error: "Failed to copy the week. Nothing was changed." }, { status: 500 })
  }
}
