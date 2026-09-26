import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getStudioFeatureValue } from "@/lib/studio-features/store"
import { buildStudioAccountUrl } from "@/lib/studio-links"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { isMissingTextSchema } from "./account"
import {
  confirmationDedupeKey,
  groupTextsByClient,
  isClassReminderDue,
  reminderDedupeKey,
  waitlistTextDedupeKey,
} from "./logic"
import { getStudioTextReadiness, sendStudioText, type StudioTextReadiness, type SendStudioTextResult } from "./send"
import {
  GROUPED_TEXT_WORDING,
  renderTextTemplate,
  resolveTextTemplateBody,
  textDateLabel,
  textDayLabel,
  textLink,
  textTimeLabel,
  type AutomaticTextTemplateType,
} from "./wording"

// The four automatic texts. Booking confirmations and reminders are found by a sweep that runs
// every minute (/api/cron/texts), so no booking path needs to know about texts. Waitlist and
// cancelled-class texts are sent at the moment those emails go.

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const CONFIRMATION_LOOKBACK_MS = 6 * HOUR_MS
// A checkout can create several bookings over a few seconds: wait so they share one text.
const CONFIRMATION_SETTLE_MS = 45 * 1000
const SWEEP_BATCH = 500

async function loadTextTemplate(studioId: string, type: AutomaticTextTemplateType) {
  const row = await db.systemSmsTemplate.findUnique({
    where: { studioId_type: { studioId, type } },
    select: { body: true, isEnabled: true },
  })
  return { enabled: row ? row.isEnabled : true, body: resolveTextTemplateBody(type, row?.body) }
}

async function loadStudioForTexts(studioId: string) {
  return db.studio.findUnique({ where: { id: studioId }, select: { id: true, name: true, subdomain: true, timezone: true, country: true } })
}

/** When a kind of text was last switched on (main switch, its own switch, or the test text). */
async function textsOnSince(studioId: string, switchKey: string, verifiedAt: Date | null) {
  const rows = await db.studioFeatureSetting.findMany({
    where: { studioId, key: { in: ["texts.enabled", switchKey] } },
    select: { updatedAt: true },
  })
  const times = [...rows.map((row) => row.updatedAt.getTime()), verifiedAt?.getTime() ?? 0]
  return new Date(Math.max(...times))
}

const classSelect = {
  id: true,
  startTime: true,
  timezone: true,
  classType: { select: { name: true } },
  location: { select: { name: true, timezone: true } },
  teacher: { select: { user: { select: { firstName: true, lastName: true } } } },
} as const

type TextClass = {
  id: string
  startTime: Date
  timezone: string | null
  classType: { name: string }
  location: { name: string; timezone: string | null }
  teacher: { user: { firstName: string; lastName: string } }
}

function classVariables(
  classSession: TextClass,
  studio: { name: string; subdomain: string; timezone: string | null; country: string | null },
  firstName: string,
  now: Date
) {
  const timeZone = resolveClassSessionTimeZone({
    classSessionTimeZone: classSession.timezone,
    locationTimeZone: classSession.location.timezone,
    studioTimeZone: studio.timezone,
    country: studio.country,
  })
  return {
    firstName: firstName.trim(),
    className: classSession.classType.name,
    date: textDateLabel(classSession.startTime, timeZone),
    time: textTimeLabel(classSession.startTime, timeZone),
    day: textDayLabel(classSession.startTime, timeZone, now),
    locationName: classSession.location.name,
    teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`.trim(),
    manageUrl: textLink(buildStudioAccountUrl({ subdomain: studio.subdomain })),
    studioName: studio.name,
  }
}

type SweepCounts = { considered: number; sent: number; skipped: number; failed: number }

function tally(counts: SweepCounts, result: SendStudioTextResult) {
  if (result.outcome === "sent") counts.sent += 1
  else if (result.outcome === "skipped") counts.skipped += 1
  else if (result.outcome === "failed") counts.failed += 1
}

// Candidate bookings are picked in SQL with the already-texted ones left out, so a big batch of
// handled bookings (a timetable launch, a long reminder window) can never crowd out new ones.
// Times go in as UTC text: the columns are UTC timestamps without a time zone.
const utc = (date: Date) => Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`

async function bookingsInOrder<T extends { id: string }>(ids: string[], load: (ids: string[]) => Promise<T[]>) {
  if (ids.length === 0) return []
  const byId = new Map((await load(ids)).map((row) => [row.id, row]))
  return ids.map((id) => byId.get(id)).filter((row): row is T => Boolean(row))
}

const bookingSelect = {
  id: true,
  createdAt: true,
  clientId: true,
  client: { select: { firstName: true, phone: true } },
  classSession: { select: classSelect },
} as const

async function alreadyHandled(studioId: string, keys: string[]) {
  if (keys.length === 0) return new Set<string>()
  const rows = await db.studioTextMessage.findMany({ where: { studioId, dedupeKey: { in: keys } }, select: { dedupeKey: true } })
  return new Set(rows.map((row) => row.dedupeKey).filter((key): key is string => Boolean(key)))
}

export async function sendBookingConfirmationTexts(studioId: string, now = new Date(), deadline = Infinity): Promise<SweepCounts> {
  const counts: SweepCounts = { considered: 0, sent: 0, skipped: 0, failed: 0 }
  const readiness = await getStudioTextReadiness(studioId, "BOOKING_CONFIRMATION")
  if (!readiness.ready) return counts
  const [template, studio] = await Promise.all([loadTextTemplate(studioId, "BOOKING_CONFIRMATION"), loadStudioForTexts(studioId)])
  if (!template.enabled || !studio) return counts

  const onSince = await textsOnSince(studioId, "texts.bookingConfirmations", readiness.account.verifiedAt)
  const since = new Date(Math.max(onSince.getTime(), now.getTime() - CONFIRMATION_LOOKBACK_MS))
  const candidates = await db.$queryRaw<{ id: string }[]>`
    SELECT b."id"
    FROM "Booking" b
    JOIN "Client" c ON c."id" = b."clientId"
    JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
    WHERE b."studioId" = ${studioId}
      AND b."status" = 'CONFIRMED'
      AND b."isPrimarySeat" = true
      AND c."isActive" = true
      AND b."createdAt" >= ${utc(since)}
      AND b."createdAt" <= ${utc(new Date(now.getTime() - CONFIRMATION_SETTLE_MS))}
      AND cs."startTime" > ${utc(now)}
      AND NOT EXISTS (
        SELECT 1 FROM "StudioTextMessage" t
        WHERE t."studioId" = b."studioId" AND t."dedupeKey" = 'confirm:' || b."id"
      )
    ORDER BY b."createdAt" ASC
    LIMIT ${SWEEP_BATCH}
  `
  const bookings = await bookingsInOrder(
    candidates.map((row) => row.id),
    (ids) => db.booking.findMany({ where: { id: { in: ids }, studioId }, select: bookingSelect })
  )
  const pending = bookings.map((booking) => ({ ...booking, classStart: booking.classSession.startTime }))
  counts.considered = pending.length

  for (const group of groupTextsByClient(pending)) {
    if (Date.now() > deadline) break
    const first = group[0]
    const variables = classVariables(first.classSession, studio, first.client.firstName, now)
    const body = group.length > 1
      ? renderTextTemplate(GROUPED_TEXT_WORDING.BOOKING_CONFIRMATION, { ...variables, count: group.length })
      : renderTextTemplate(template.body, variables)
    const result = await sendStudioText(
      {
        studioId,
        kind: "BOOKING_CONFIRMATION",
        to: first.client.phone,
        body,
        clientId: first.clientId,
        bookingId: first.id,
        classSessionId: first.classSession.id,
        dedupeKey: confirmationDedupeKey(first.id),
        alsoReserve: group.slice(1).map((booking) => ({
          dedupeKey: confirmationDedupeKey(booking.id),
          bookingId: booking.id,
          classSessionId: booking.classSession.id,
        })),
        now,
      },
      { readiness }
    )
    tally(counts, result)
    if (result.outcome === "not_sent") break
  }
  return counts
}

export async function sendClassReminderTexts(studioId: string, now = new Date(), deadline = Infinity): Promise<SweepCounts> {
  const counts: SweepCounts = { considered: 0, sent: 0, skipped: 0, failed: 0 }
  const readiness = await getStudioTextReadiness(studioId, "CLASS_REMINDER")
  if (!readiness.ready) return counts
  const [template, studio, hoursValue] = await Promise.all([
    loadTextTemplate(studioId, "CLASS_REMINDER_24HR"),
    loadStudioForTexts(studioId),
    getStudioFeatureValue(studioId, "texts.reminderHoursBefore"),
  ])
  if (!template.enabled || !studio) return counts
  const hoursBefore = Number(hoursValue) || 24

  const notBefore = await textsOnSince(studioId, "texts.classReminders", readiness.account.verifiedAt)
  // The same rules as isClassReminderDue, in SQL, so the batch only holds reminders owed now.
  const candidates = await db.$queryRaw<{ id: string }[]>`
    SELECT b."id"
    FROM "Booking" b
    JOIN "Client" c ON c."id" = b."clientId"
    JOIN "ClassSession" cs ON cs."id" = b."classSessionId"
    WHERE b."studioId" = ${studioId}
      AND b."status" = 'CONFIRMED'
      AND b."isPrimarySeat" = true
      AND c."isActive" = true
      AND cs."startTime" > ${utc(new Date(now.getTime() + 30 * MINUTE_MS))}
      AND cs."startTime" <= ${utc(new Date(now.getTime() + hoursBefore * HOUR_MS))}
      AND cs."startTime" >= ${utc(new Date(notBefore.getTime() + hoursBefore * HOUR_MS))}
      AND b."createdAt" <= cs."startTime" - make_interval(hours => ${hoursBefore}::int)
      AND NOT EXISTS (
        SELECT 1 FROM "StudioTextMessage" t
        WHERE t."studioId" = b."studioId"
          AND t."dedupeKey" = 'reminder:' || b."id" || ':' || (EXTRACT(EPOCH FROM cs."startTime") * 1000)::bigint
      )
    ORDER BY cs."startTime" ASC
    LIMIT ${SWEEP_BATCH}
  `
  const bookings = await bookingsInOrder(
    candidates.map((row) => row.id),
    (ids) => db.booking.findMany({ where: { id: { in: ids }, studioId }, select: bookingSelect })
  )
  const pending = bookings.filter((booking) =>
    isClassReminderDue({ now, classStart: booking.classSession.startTime, bookedAt: booking.createdAt, hoursBefore, notBefore })
  )
  counts.considered = pending.length

  for (const booking of pending) {
    if (Date.now() > deadline) break
    const result = await sendStudioText(
      {
        studioId,
        kind: "CLASS_REMINDER",
        to: booking.client.phone,
        body: renderTextTemplate(template.body, classVariables(booking.classSession, studio, booking.client.firstName, now)),
        clientId: booking.clientId,
        bookingId: booking.id,
        classSessionId: booking.classSession.id,
        dedupeKey: reminderDedupeKey(booking.id, booking.classSession.startTime),
        now,
      },
      { readiness }
    )
    tally(counts, result)
    if (result.outcome === "not_sent") break
  }
  return counts
}

/** Can this studio text a waitlist place right now? Answers "no" for every studio with texts off. */
export async function isWaitlistTextReady(studioId: string) {
  const readiness = await getStudioTextReadiness(studioId, "WAITLIST_SPOT")
  if (!readiness.ready) return false
  return (await loadTextTemplate(studioId, "WAITLIST_NOTIFICATION")).enabled
}

function claimIdFromUrl(url: string) {
  try {
    return new URL(url).searchParams.get("claim")
  } catch {
    return null
  }
}

export async function sendWaitlistPlaceText(params: {
  studioId: string
  studioName: string
  clientId?: string | null
  phone: string | null | undefined
  firstName: string
  className: string
  locationName: string
  startTime: Date
  timeZone: string
  claimUrl: string
  now?: Date
}) {
  const now = params.now ?? new Date()
  const readiness = await getStudioTextReadiness(params.studioId, "WAITLIST_SPOT")
  if (!readiness.ready) return null
  const template = await loadTextTemplate(params.studioId, "WAITLIST_NOTIFICATION")
  if (!template.enabled) return null
  const body = renderTextTemplate(template.body, {
    firstName: params.firstName,
    className: params.className,
    date: textDateLabel(params.startTime, params.timeZone),
    time: textTimeLabel(params.startTime, params.timeZone),
    locationName: params.locationName,
    claimUrl: textLink(params.claimUrl),
    studioName: params.studioName,
  })
  // One text per opening: the waitlist entry and the moment it was told about this opening,
  // so a second opening soon after is texted too, and a repeat of the same one is not.
  const waitlistId = claimIdFromUrl(params.claimUrl)
  const entry = waitlistId
    ? await db.waitlist.findFirst({ where: { id: waitlistId, studioId: params.studioId }, select: { id: true, notifiedAt: true } })
    : null
  return sendStudioText(
    {
      studioId: params.studioId,
      kind: "WAITLIST_SPOT",
      to: params.phone,
      body,
      clientId: params.clientId || null,
      classSessionId: null,
      dedupeKey: waitlistTextDedupeKey(entry?.id ?? null, entry?.notifiedAt ?? null),
      now,
    },
    { readiness }
  )
}

/** Texts everyone booked into classes the studio just cancelled: one text per customer. */
export async function sendClassCancelledTexts(studioId: string, bookingIds: readonly string[], now = new Date()) {
  const counts: SweepCounts = { considered: 0, sent: 0, skipped: 0, failed: 0 }
  if (bookingIds.length === 0) return counts
  const readiness: StudioTextReadiness = await getStudioTextReadiness(studioId, "CLASS_CANCELLED")
  if (!readiness.ready) return counts
  const [template, studio] = await Promise.all([loadTextTemplate(studioId, "CLASS_CANCELLED"), loadStudioForTexts(studioId)])
  if (!template.enabled || !studio) return counts

  const bookings = await db.booking.findMany({
    where: { id: { in: [...new Set(bookingIds)] }, studioId, isPrimarySeat: true, classSession: { startTime: { gt: now } } },
    select: {
      id: true,
      clientId: true,
      client: { select: { firstName: true, phone: true, isActive: true } },
      classSession: { select: classSelect },
    },
  })
  const handled = await alreadyHandled(studioId, bookings.map((booking) => `cancelled:${booking.id}`))
  const pending = bookings
    .filter((booking) => booking.client.isActive && !handled.has(`cancelled:${booking.id}`))
    .map((booking) => ({ ...booking, classStart: booking.classSession.startTime }))
  counts.considered = pending.length

  for (const group of groupTextsByClient(pending)) {
    const first = group[0]
    const variables = classVariables(first.classSession, studio, first.client.firstName, now)
    const body = group.length > 1
      ? renderTextTemplate(GROUPED_TEXT_WORDING.CLASS_CANCELLED, { ...variables, count: group.length })
      : renderTextTemplate(template.body, variables)
    const result = await sendStudioText(
      {
        studioId,
        kind: "CLASS_CANCELLED",
        to: first.client.phone,
        body,
        clientId: first.clientId,
        bookingId: first.id,
        classSessionId: first.classSession.id,
        dedupeKey: `cancelled:${first.id}`,
        alsoReserve: group.slice(1).map((booking) => ({
          dedupeKey: `cancelled:${booking.id}`,
          bookingId: booking.id,
          classSessionId: booking.classSession.id,
        })),
        now,
      },
      { readiness }
    )
    tally(counts, result)
    if (result.outcome === "not_sent") break
  }
  return counts
}

/** The every-minute sweep: confirmations and reminders for every studio with texts on. */
export async function runTextSweeps(now = new Date(), budgetMs = 45 * 1000) {
  const deadline = Date.now() + budgetMs
  let settings: { studioId: string; value: unknown }[]
  try {
    settings = await db.studioFeatureSetting.findMany({ where: { key: "texts.enabled" }, select: { studioId: true, value: true } })
  } catch (error) {
    if (isMissingTextSchema(error)) return { studios: 0, results: [] }
    throw error
  }
  const studioIds = settings.filter((setting) => setting.value === true).map((setting) => setting.studioId)
  const results: { studioId: string; confirmations?: SweepCounts; reminders?: SweepCounts; error?: string }[] = []
  for (const studioId of studioIds) {
    if (Date.now() > deadline) break
    try {
      const confirmations = await sendBookingConfirmationTexts(studioId, now, deadline)
      const reminders = await sendClassReminderTexts(studioId, now, deadline)
      results.push({ studioId, confirmations, reminders })
    } catch (error) {
      console.error("[texts] Sweep failed for studio", studioId, error)
      results.push({ studioId, error: error instanceof Error ? error.message : "Sweep failed" })
    }
  }
  return { studios: studioIds.length, results }
}
