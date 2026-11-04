import type { Prisma } from "@prisma/client"
import { getBookingStartDate, getMaxAdvanceBookingDays } from "@/lib/booking-window"
import { PLACE_HOLDING_BOOKING_STATUSES, isCancelledByStudio } from "@/lib/class-capacity"
import { db } from "@/lib/db"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { storyDesignClasses, type StoryDesign, type StoryDesignClass } from "./design"
import { buildStudioTimetableUrl } from "./links"
import { storyPostClassIds, storyShortDateLabel, storyTimeLabel, usesUsDateStyle } from "./logic"
import {
  STORY_ALTERNATIVE_HORIZON_DAYS,
  chooseStoryAlternatives,
  storyClassAsNow,
  storyClassState,
  storyUnavailableReason,
  type StoryAlternativeLine,
  type StoryClassState,
  type StoryUnavailableReason,
} from "./reply-offer"
import { loadStoryClasses, loadStoryStudio, type StoryClassRow } from "./runner"
import { storyClassBookingPath } from "./short-link"

// Live state of a story's classes (full, finished, cancelled...) and, when none can be booked any
// more, other classes with space. Shared by the reply DM, the short links and the story page so
// they never disagree.

export type StoryAvailabilityPost = {
  studioId: string
  shortCode: string
  classSessionId: string
  classSessionIds?: string[] | null
  classStartTime: Date
  design: Prisma.JsonValue
}

export type StoryClassAvailability = {
  /** 1-based, as in /s/<code>/<n>. */
  position: number
  classSessionId: string
  /** The class as saved on the story, with the date and time it has now (storyClassAsNow). */
  saved: StoryDesignClass
  /** The class's start now (the studio may have moved it since the story); the saved time if it was removed. */
  startTime: Date
  state: StoryClassState
  spotsLeft: number
}

export type StoryAlternative = StoryAlternativeLine & { classSessionId: string; spotsLeft: number; locationName: string | null }

export type StoryAvailability = {
  subdomain: string
  classes: StoryClassAvailability[]
  /** Filled only when no class on the story can be booked (and alternatives were asked for). */
  alternatives: StoryAlternative[]
  unavailableReason: StoryUnavailableReason | null
  timetableUrl: string
}

function classTimeZone(session: { timezone: string | null; location: { timezone: string | null } }, studio: { timeZone: string; country: string }) {
  return resolveClassSessionTimeZone({
    classSessionTimeZone: session.timezone,
    locationTimeZone: session.location.timezone,
    studioTimeZone: studio.timeZone,
    country: studio.country,
  })
}

export async function loadStoryAvailability(params: { post: StoryAvailabilityPost; baseUrl: string; now?: Date; withAlternatives?: boolean }): Promise<StoryAvailability | null> {
  const now = params.now ?? new Date()
  const { post } = params
  const studio = await loadStoryStudio(post.studioId)
  if (!studio) return null
  const visibility = { hiddenClassTypeIds: studio.hiddenClassTypeIds, hiddenTeacherIds: studio.hiddenTeacherIds }
  const ids = storyPostClassIds(post)
  const [sessions, counts] = await Promise.all([
    db.classSession.findMany({
      where: { id: { in: ids }, studioId: post.studioId },
      select: { id: true, startTime: true, capacity: true, notes: true, classTypeId: true, teacherId: true, timezone: true, location: { select: { timezone: true } } },
    }),
    db.booking.groupBy({
      by: ["classSessionId"],
      where: { classSessionId: { in: ids }, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } },
      _count: { _all: true },
    }),
  ])
  const sessionById = new Map(sessions.map((session) => [session.id, session]))
  const bookedById = new Map(counts.map((row) => [row.classSessionId, row._count._all]))
  const saved = storyDesignClasses(post.design as unknown as StoryDesign, { classSessionId: post.classSessionId, startTime: post.classStartTime })

  const classes = ids.map((classSessionId, index): StoryClassAvailability => {
    const session = sessionById.get(classSessionId)
    const booked = bookedById.get(classSessionId) ?? 0
    const state = storyClassState(
      session
        ? { startTime: session.startTime, capacity: session.capacity, booked, cancelled: isCancelledByStudio(session.notes), classTypeId: session.classTypeId, teacherId: session.teacherId }
        : null,
      visibility,
      now
    )
    // The studio may have moved the class since the story went up: say (and link) the time it is now.
    const savedClass = storyClassAsNow(
      saved.find((item) => item.classSessionId === classSessionId) ?? saved[index] ?? saved[0],
      session ? { startTime: session.startTime, timeZone: classTimeZone(session, studio) } : null,
      usesUsDateStyle(studio.country)
    )
    return {
      position: index + 1,
      classSessionId,
      saved: savedClass,
      startTime: session?.startTime ?? new Date(savedClass.startTime),
      state,
      spotsLeft: session ? Math.max(0, session.capacity - booked) : 0,
    }
  })

  const timetableUrl = buildStudioTimetableUrl(params.baseUrl, studio.subdomain)
  const anyOpen = classes.some((item) => item.state === "open")
  if (anyOpen || params.withAlternatives === false) {
    return { subdomain: studio.subdomain, classes, alternatives: [], unavailableReason: anyOpen ? null : storyUnavailableReason(classes.map((item) => item.state)), timetableUrl }
  }

  // The stories' own list of classes: the same hidden class types, events and teachers left out, the same name stand-ins.
  const [candidates, appConfig] = await Promise.all([
    loadStoryClasses(studio, now, STORY_ALTERNATIVE_HORIZON_DAYS * 24),
    db.studioAppConfig.findUnique({ where: { studioId: studio.id }, select: { bookingFlowConfig: true } }),
  ])
  // The normal (non-member) window the public timetable and checkout use.
  const bookingWindow = {
    maxAdvanceBookingDays: getMaxAdvanceBookingDays(appConfig?.bookingFlowConfig),
    bookingStartDate: getBookingStartDate(appConfig?.bookingFlowConfig),
  }
  const targets = sessions.map((session) => ({
    classTypeId: session.classTypeId,
    teacherId: session.teacherId,
    startTime: session.startTime,
    timeZone: classTimeZone(session, studio),
  }))
  const picked = chooseStoryAlternatives<StoryClassRow>({ targets, candidates, excludeIds: ids, visibility, bookingWindow, now })
  const usStyle = usesUsDateStyle(studio.country)
  const base = params.baseUrl.replace(/\/+$/, "")
  const alternatives = picked.map((row) => ({
    classSessionId: row.id,
    className: row.name,
    dateLabel: storyShortDateLabel(row.startTime, row.timeZone, usStyle),
    timeLabel: storyTimeLabel(row.startTime, row.timeZone),
    teacherName: row.teacherFirstName,
    locationName: studio.activeLocationCount > 1 ? row.locationName : null,
    spotsLeft: Math.max(0, row.capacity - row.booked),
    bookingUrl: `${base}${storyClassBookingPath({ subdomain: studio.subdomain, studioId: studio.id, classSessionId: row.id, startTime: row.startTime, now })}`,
  }))
  return { subdomain: studio.subdomain, classes, alternatives, unavailableReason: storyUnavailableReason(classes.map((item) => item.state)), timetableUrl }
}
