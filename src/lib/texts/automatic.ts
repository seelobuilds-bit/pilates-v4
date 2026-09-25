import { createHash } from "node:crypto"
import { db } from "@/lib/db"
import { getStudioFeatureValue } from "@/lib/studio-features/store"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { isMissingTextSchema } from "./account"
import { groupTextsByClient, isClassReminderDue, type TextKind } from "./logic"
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
  return db.studio.findUnique({ where: { id: studioId }, select: { id: true, name: true, timezone: true, country: true } })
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
  studio: { name: string; timezone: string | null; country: string | null },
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
    studioName: studio.name,
  }
}

async function markIncludedBookings(studioId: string, kind: TextKind, clientId: string, keys: { bookingId: string; dedupeKey: string }[]) {
  if (keys.length === 0) return
  await db.studioTextMessage.createMany({
    data: keys.map((key) => ({
      studioId,
      kind,
      direction: "OUTBOUND",
      status: "INCLUDED",
      clientId,
      bookingId: key.bookingId,
      dedupeKey: key.dedupeKey,
    })),
    skipDuplicates: true,
  })
}

type SweepCounts = { considered: number; sent: number; skipped: number; failed: number }

function tally(counts: SweepCounts, result: SendStudioTextResult) {
  if (result.outcome === "sent") counts.sent += 1
  else if (result.outcome === "skipped") counts.skipped += 1
  else if (result.outcome === "failed") counts.failed += 1
}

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
  const bookings = await db.booking.findMany({
    where: {
      studioId,
      status: "CONFIRMED",
      isPrimarySeat: true,
      createdAt: { gte: since, lte: new Date(now.getTime() - CONFIRMATION_SETTLE_MS) },
      client: { isActive: true },
      classSession: { startTime: { gt: now } },
    },
    select: {
      id: true,
      createdAt: true,
      clientId: true,
      client: { select: { firstName: true, phone: true } },
      classSession: { select: classSelect },
    },
    orderBy: { createdAt: "asc" },
    take: SWEEP_BATCH,
  })
  const handled = await alreadyHandled(studioId, bookings.map((booking) => `confirm:${booking.id}`))
  const pending = bookings
    .filter((booking) => !handled.has(`confirm:${booking.id}`))
    .map((booking) => ({ ...booking, classStart: booking.classSession.startTime }))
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
        dedupeKey: `confirm:${first.id}`,
        now,
      },
      { readiness }
    )
    tally(counts, result)
    if (result.outcome === "not_sent") break
    await markIncludedBookings(
      studioId,
      "BOOKING_CONFIRMATION",
      first.clientId,
      group.slice(1).map((booking) => ({ bookingId: booking.id, dedupeKey: `confirm:${booking.id}` }))
    )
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
  const bookings = await db.booking.findMany({
    where: {
      studioId,
      status: "CONFIRMED",
      isPrimarySeat: true,
      client: { isActive: true },
      classSession: { startTime: { gt: new Date(now.getTime() + 30 * MINUTE_MS), lte: new Date(now.getTime() + hoursBefore * HOUR_MS) } },
    },
    select: {
      id: true,
      createdAt: true,
      clientId: true,
      client: { select: { firstName: true, phone: true } },
      classSession: { select: classSelect },
    },
    orderBy: { classSession: { startTime: "asc" } },
    take: SWEEP_BATCH,
  })
  const due = bookings.filter((booking) =>
    isClassReminderDue({ now, classStart: booking.classSession.startTime, bookedAt: booking.createdAt, hoursBefore, notBefore })
  )
  const keyFor = (booking: (typeof due)[number]) => `reminder:${booking.id}:${booking.classSession.startTime.getTime()}`
  const handled = await alreadyHandled(studioId, due.map(keyFor))
  const pending = due.filter((booking) => !handled.has(keyFor(booking)))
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
        dedupeKey: keyFor(booking),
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
  // The same opening is announced once; a later opening in the same class is a new text.
  const opening = createHash("sha256").update(params.claimUrl).digest("hex").slice(0, 20)
  return sendStudioText(
    {
      studioId: params.studioId,
      kind: "WAITLIST_SPOT",
      to: params.phone,
      body,
      clientId: params.clientId || null,
      dedupeKey: `waitlist:${opening}:${Math.floor(now.getTime() / (10 * MINUTE_MS))}`,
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
        now,
      },
      { readiness }
    )
    tally(counts, result)
    if (result.outcome === "not_sent") break
    await markIncludedBookings(
      studioId,
      "CLASS_CANCELLED",
      first.clientId,
      group.slice(1).map((booking) => ({ bookingId: booking.id, dedupeKey: `cancelled:${booking.id}` }))
    )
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
