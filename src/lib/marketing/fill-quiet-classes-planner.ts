// "Fill quiet classes": the database side. Finds the upcoming classes that are running low and, for
// each, the regulars who should get the email. The automation worker queues jobs from this plan; the
// builder's "Who would get it right now" preview shows the same plan without queuing anything.
// The rules themselves live in fill-quiet-classes.ts (pure, tested).

import type { Client } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveBookingFlowPresentationConfig } from "@/lib/booking-flow-presentation"
import { buildClassBookingLinkPath, signClassBookingLink } from "@/lib/class-booking-link"
import { NOT_CANCELLED_BY_STUDIO, PLACE_HOLDING_BOOKING_STATUSES, isCancelledByStudio } from "@/lib/class-capacity"
import { loadHiddenEventClassTypeIds } from "@/lib/class-event-visibility"
import { canReachMarketingClient, normalizeMarketingRecipientAddress } from "@/lib/marketing/reachability"
import { resolveClassSessionTimeZone, resolveStudioTimeZone } from "@/lib/timezone"
import {
  FILL_QUIET_CLASSES_TRIGGER,
  buildFillQuietClassVars,
  fillQuietClassesWindow,
  findRegularMembers,
  isClassQuiet,
  pickFillQuietClassRecipients,
  type FillQuietClassesSettings,
  type PastClassVisit,
  type RegularMember,
} from "./fill-quiet-classes"

const DAY_MS = 24 * 3600000
/** A past booking counts as "came to that class" unless it was cancelled or never paid for. */
const VISIT_STATUSES = ["CONFIRMED", "COMPLETED", "NO_SHOW"] as const
/** Booked into the class already (paid or holding a place). */
const IN_CLASS_BOOKING_STATUSES = PLACE_HOLDING_BOOKING_STATUSES
const ON_WAITLIST_STATUSES = ["WAITING", "NOTIFIED"] as const
/** Job rows that mean "this person was emailed, or is about to be". A cancelled or skipped row does not. */
const COUNTED_JOB_STATUSES = ["PENDING", "PROCESSING", "SENT", "FAILED"] as const
const MAX_CLASSES_PER_PASS = 200

export type FillQuietClassesStudio = {
  id: string
  name: string
  subdomain: string
  country: string
  timeZone: string
  hiddenClassTypeIds: string[]
  hiddenTeacherIds: string[]
  hideClassTypeNames: boolean
  hideTeacherNames: boolean
}

export async function loadFillQuietClassesStudio(studioId: string): Promise<FillQuietClassesStudio | null> {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      name: true,
      subdomain: true,
      country: true,
      timezone: true,
      appConfig: { select: { bookingFlowConfig: true } },
    },
  })
  if (!studio) return null
  const presentation = resolveBookingFlowPresentationConfig(studio.appConfig?.bookingFlowConfig)
  const hiddenEventClassTypeIds = await loadHiddenEventClassTypeIds(studio.id)
  return {
    id: studio.id,
    name: studio.name,
    subdomain: studio.subdomain,
    country: studio.country,
    timeZone: resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country }),
    // Classes kept off the booking page are never promoted.
    hiddenClassTypeIds: [...new Set([...presentation.hiddenClassTypeIds, ...hiddenEventClassTypeIds])],
    hiddenTeacherIds: presentation.hiddenTeacherIds,
    hideClassTypeNames: presentation.hideClassTypeNames,
    hideTeacherNames: presentation.hideTeacherNames,
  }
}

export type FillQuietClassRecipient = { client: Client; visits: number; lastVisit: Date }

export type FillQuietClassPlan = {
  classSessionId: string
  startTime: Date
  timeZone: string
  className: string
  locationName: string
  teacherName: string
  capacity: number
  booked: number
  spotsLeft: number
  /** Everyone who counts as a regular, before anyone is left out. */
  regulars: number
  /** Already emailed (or queued) about this class. */
  alreadyEmailed: number
  /** Who gets it in this pass, best matches first. */
  recipients: FillQuietClassRecipient[]
  /** The fill-in details for the email (without the per-person link check). */
  vars: Record<string, string>
}

/** The signed link that opens this one class's booking, even beyond the studio's normal booking window. */
export function buildFillQuietClassBookingLink(baseUrl: string, studio: { id: string; subdomain: string }, classSessionId: string) {
  const code = signClassBookingLink({ studioId: studio.id, classSessionId })
  return `${baseUrl.replace(/\/+$/, "")}${buildClassBookingLinkPath({ subdomain: studio.subdomain, classSessionId, code })}`
}

/**
 * The plan for one "fill quiet classes" automation right now. Reads only. `filterToGroups`, when
 * given, returns which of the ids are in the automation's chosen groups.
 */
export async function planFillQuietClasses(params: {
  studio: FillQuietClassesStudio
  automation: { id: string; locationId: string | null }
  settings: FillQuietClassesSettings
  now: Date
  baseUrl: string
  filterToGroups?: (clientIds: string[]) => Promise<Set<string>>
}): Promise<FillQuietClassPlan[]> {
  const { studio, automation, settings, now } = params
  const window = fillQuietClassesWindow(now, settings)

  const sessions = await db.classSession.findMany({
    where: {
      studioId: studio.id,
      startTime: { gte: window.from, lte: window.to },
      capacity: { gt: 0 },
      ...NOT_CANCELLED_BY_STUDIO,
      ...(automation.locationId ? { locationId: automation.locationId } : {}),
      ...(studio.hiddenClassTypeIds.length ? { classTypeId: { notIn: studio.hiddenClassTypeIds } } : {}),
      ...(studio.hiddenTeacherIds.length ? { teacherId: { notIn: studio.hiddenTeacherIds } } : {}),
    },
    select: {
      id: true,
      startTime: true,
      capacity: true,
      timezone: true,
      classTypeId: true,
      locationId: true,
      classType: { select: { name: true } },
      teacher: { select: { user: { select: { firstName: true, lastName: true } } } },
      location: { select: { name: true, timezone: true } },
    },
    orderBy: { startTime: "asc" },
    take: MAX_CLASSES_PER_PASS,
  })
  if (sessions.length === 0) return []

  const counts = await db.booking.groupBy({
    by: ["classSessionId"],
    where: { classSessionId: { in: sessions.map((session) => session.id) }, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } },
    _count: { _all: true },
  })
  const bookedBySession = new Map(counts.map((row) => [row.classSessionId, row._count._all]))
  const timeZoneOf = (session: { timezone: string | null; location: { timezone: string | null } }) =>
    resolveClassSessionTimeZone({
      classSessionTimeZone: session.timezone,
      locationTimeZone: session.location.timezone,
      studioTimeZone: studio.timeZone,
      country: studio.country,
    })

  const quiet = sessions.filter((session) =>
    isClassQuiet({ booked: bookedBySession.get(session.id) ?? 0, capacity: session.capacity }, settings)
  )
  if (quiet.length === 0) return []

  // Every past class of the same types at the same places in the look-back, with who came.
  const lookbackFrom = new Date(now.getTime() - settings.lookbackWeeks * 7 * DAY_MS)
  const pastSessions = await db.classSession.findMany({
    where: {
      studioId: studio.id,
      classTypeId: { in: [...new Set(quiet.map((session) => session.classTypeId))] },
      locationId: { in: [...new Set(quiet.map((session) => session.locationId))] },
      startTime: { gte: lookbackFrom, lt: now },
    },
    select: { id: true, startTime: true, timezone: true, classTypeId: true, locationId: true, location: { select: { timezone: true } } },
  })
  const pastById = new Map(pastSessions.map((session) => [session.id, session]))
  const pastBookings = pastSessions.length
    ? await db.booking.findMany({
        where: { studioId: studio.id, classSessionId: { in: pastSessions.map((session) => session.id) }, status: { in: [...VISIT_STATUSES] } },
        select: { clientId: true, classSessionId: true },
      })
    : []
  const visits: PastClassVisit[] = []
  for (const booking of pastBookings) {
    const session = pastById.get(booking.classSessionId)
    if (!session) continue
    visits.push({
      clientId: booking.clientId,
      classSessionId: session.id,
      startTime: session.startTime,
      classTypeId: session.classTypeId,
      locationId: session.locationId,
      timeZone: timeZoneOf(session),
    })
  }

  const regularsBySession = new Map<string, RegularMember[]>()
  for (const session of quiet) {
    regularsBySession.set(
      session.id,
      findRegularMembers(
        { startTime: session.startTime, classTypeId: session.classTypeId, locationId: session.locationId, timeZone: timeZoneOf(session) },
        visits,
        settings.minVisits
      )
    )
  }
  const candidateIds = [...new Set([...regularsBySession.values()].flat().map((member) => member.clientId))]
  const quietIds = quiet.map((session) => session.id)

  const [clients, inClassBookings, waitlist, recentJobs, classJobs] = await Promise.all([
    candidateIds.length ? db.client.findMany({ where: { studioId: studio.id, id: { in: candidateIds } } }) : Promise.resolve([] as Client[]),
    candidateIds.length
      ? db.booking.findMany({
          where: { classSessionId: { in: quietIds }, clientId: { in: candidateIds }, status: { in: [...IN_CLASS_BOOKING_STATUSES] } },
          select: { classSessionId: true, clientId: true },
        })
      : Promise.resolve([]),
    candidateIds.length
      ? db.waitlist.findMany({
          where: { classSessionId: { in: quietIds }, clientId: { in: candidateIds }, status: { in: [...ON_WAITLIST_STATUSES] } },
          select: { classSessionId: true, clientId: true },
        })
      : Promise.resolve([]),
    candidateIds.length
      ? db.automationJob.findMany({
          where: {
            studioId: studio.id,
            trigger: FILL_QUIET_CLASSES_TRIGGER,
            clientId: { in: candidateIds },
            OR: [
              { status: { in: ["PENDING", "PROCESSING"] } },
              ...(settings.cooldownDays > 0 ? [{ sentAt: { gte: new Date(now.getTime() - settings.cooldownDays * DAY_MS) } }] : []),
            ],
          },
          select: { clientId: true },
        })
      : Promise.resolve([]),
    db.automationJob.findMany({
      where: { classSessionId: { in: quietIds }, trigger: FILL_QUIET_CLASSES_TRIGGER, status: { in: [...COUNTED_JOB_STATUSES] } },
      select: { classSessionId: true, clientId: true },
    }),
  ])

  // Earlier bounces or spam complaints at this studio: never emailed again by marketing.
  const suppressedRows = clients.length
    ? await db.campaignDelivery.findMany({
        where: {
          studioId: studio.id,
          channel: "EMAIL",
          status: { in: ["BOUNCED", "COMPLAINED"] },
          toAddress: { in: clients.map((client) => client.email).filter(Boolean), mode: "insensitive" },
        },
        select: { toAddress: true },
      })
    : []
  const suppressed = new Set(suppressedRows.map((row) => normalizeMarketingRecipientAddress("EMAIL", row.toAddress)))
  const clientById = new Map(clients.map((client) => [client.id, client]))
  const cannotEmail = new Set(
    candidateIds.filter((id) => {
      const client = clientById.get(id)
      return !client || !canReachMarketingClient("EMAIL", client) || suppressed.has(normalizeMarketingRecipientAddress("EMAIL", client.email))
    })
  )
  const inGroups = params.filterToGroups ? await params.filterToGroups(candidateIds.filter((id) => !cannotEmail.has(id))) : null
  const outsideGroups = inGroups ? new Set(candidateIds.filter((id) => !inGroups.has(id))) : undefined

  const inClassBySession = new Map<string, Set<string>>()
  for (const row of [...inClassBookings, ...waitlist]) {
    const set = inClassBySession.get(row.classSessionId) || new Set<string>()
    set.add(row.clientId)
    inClassBySession.set(row.classSessionId, set)
  }
  const emailedBySession = new Map<string, Set<string>>()
  for (const row of classJobs) {
    if (!row.classSessionId) continue
    const set = emailedBySession.get(row.classSessionId) || new Set<string>()
    set.add(row.clientId)
    emailedBySession.set(row.classSessionId, set)
  }
  // Grows as this pass picks people, so nobody gets two of these emails from one pass either.
  const emailedRecently = new Set(recentJobs.map((row) => row.clientId))

  const plans: FillQuietClassPlan[] = []
  for (const session of quiet) {
    const booked = bookedBySession.get(session.id) ?? 0
    const regulars = regularsBySession.get(session.id) || []
    const emailedForThisClass = emailedBySession.get(session.id) || new Set<string>()
    const picks = pickFillQuietClassRecipients({
      regulars,
      exclusions: {
        alreadyInClass: inClassBySession.get(session.id) || new Set<string>(),
        cannotEmail,
        emailedRecently,
        emailedForThisClass,
        outsideGroups,
      },
      maxPerClass: settings.maxPerClass,
      alreadyQueued: emailedForThisClass.size,
    })
    for (const pick of picks) emailedRecently.add(pick.clientId)
    const timeZone = timeZoneOf(session)
    const className = studio.hideClassTypeNames ? "Class" : session.classType.name
    const teacherName = studio.hideTeacherNames
      ? ""
      : `${session.teacher.user.firstName || ""} ${session.teacher.user.lastName || ""}`.trim()
    const spotsLeft = Math.max(0, session.capacity - booked)
    plans.push({
      classSessionId: session.id,
      startTime: session.startTime,
      timeZone,
      className,
      locationName: session.location.name,
      teacherName,
      capacity: session.capacity,
      booked,
      spotsLeft,
      regulars: regulars.length,
      alreadyEmailed: emailedForThisClass.size,
      recipients: picks.flatMap((pick) => {
        const client = clientById.get(pick.clientId)
        return client ? [{ client, visits: pick.visits, lastVisit: pick.lastVisit }] : []
      }),
      vars: buildFillQuietClassVars({
        className,
        startTime: session.startTime,
        timeZone,
        now,
        locationName: session.location.name,
        teacherName,
        spotsLeft,
        visits: 0,
        classBookingLink: buildFillQuietClassBookingLink(params.baseUrl, studio, session.id),
      }),
    })
  }
  return plans
}

/** Right now, why an email about this class must not go to this person, or null when it still can. */
export async function fillQuietClassStopReason(params: {
  classSessionId: string | null
  clientId: string
  jobId: string
  studioId: string
  cooldownDays: number
  now: Date
}): Promise<{ reason: string } | { reason: null; spotsLeft: number; startTime: Date; timeZone: string }> {
  if (!params.classSessionId) return { reason: "The class was removed from the timetable" }
  const session = await db.classSession.findUnique({
    where: { id: params.classSessionId },
    select: {
      startTime: true,
      capacity: true,
      notes: true,
      timezone: true,
      location: { select: { timezone: true } },
      studio: { select: { timezone: true, country: true } },
    },
  })
  if (!session) return { reason: "The class was removed from the timetable" }
  if (session.capacity <= 0 || isCancelledByStudio(session.notes)) return { reason: "The class was cancelled" }
  if (session.startTime.getTime() - params.now.getTime() < 60 * 60000) return { reason: "The class starts too soon" }
  const [taken, inClass, onWaitlist, otherSent] = await Promise.all([
    db.booking.count({ where: { classSessionId: params.classSessionId, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } } }),
    db.booking.findFirst({
      where: { classSessionId: params.classSessionId, clientId: params.clientId, status: { in: [...IN_CLASS_BOOKING_STATUSES] } },
      select: { id: true },
    }),
    db.waitlist.findFirst({
      where: { classSessionId: params.classSessionId, clientId: params.clientId, status: { in: [...ON_WAITLIST_STATUSES] } },
      select: { id: true },
    }),
    params.cooldownDays > 0
      ? db.automationJob.findFirst({
          where: {
            studioId: params.studioId,
            clientId: params.clientId,
            trigger: FILL_QUIET_CLASSES_TRIGGER,
            id: { not: params.jobId },
            sentAt: { gte: new Date(params.now.getTime() - params.cooldownDays * DAY_MS) },
          },
          select: { id: true },
        })
      : Promise.resolve(null),
  ])
  if (taken >= session.capacity) return { reason: "The class is full now" }
  if (inClass) return { reason: "Already booked into the class" }
  if (onWaitlist) return { reason: "Already on the class waiting list" }
  if (otherSent) return { reason: "Had one of these emails recently" }
  return {
    reason: null,
    spotsLeft: session.capacity - taken,
    startTime: session.startTime,
    timeZone: resolveClassSessionTimeZone({
      classSessionTimeZone: session.timezone,
      locationTimeZone: session.location.timezone,
      studioTimeZone: session.studio.timezone,
      country: session.studio.country,
    }),
  }
}
