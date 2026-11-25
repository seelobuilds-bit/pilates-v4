import { Prisma } from "@prisma/client"
import { getDatePartsInTimeZone, resolveClassSessionTimeZone } from "./timezone"

// One class a day (Tommy, 25 Nov 2026). An "unlimited for N days" special offer, such as Reformed's
// "Refer a friend", is sold as N class credits: one for each day it lasts. Nothing stopped a member
// spending several of them on the same day, on two classes or on extra places for friends (one member
// used 7 in one evening's bookings, 3 of them guest places). These credits now pay for one place per
// class day: the calendar day where the class runs. A second place that day is paid from the member's
// other credits if they have any; otherwise the booking is refused with a plain reason, and the member
// can pay for that place by card. A cancelled booking frees its day again.
//
// Only the paths that book before any payment ask for the rule (web, app and staff bookings) and the
// card checkout checks it before the payment starts, so a payment that has gone through is never
// refused by it.

export const ONE_CLASS_A_DAY_CODE = "ONE_CLASS_A_DAY"

/** location-scoped-credits.ts's BOOKING_CREDIT_DEBIT_REVERSAL_REASON (that file imports this one). */
const CREDIT_DEBIT_REVERSAL_REASON = "booking_credit_debit_reversal"

type RawTx = Pick<Prisma.TransactionClient, "$queryRaw">

export type ClassDay = {
  /** YYYY-MM-DD in the class's own time zone. */
  dayKey: string
  /** "Sunday 29 November" */
  dayLabel: string
}

export type OneClassADayBlock = ClassDay & {
  grantId: string
  /** The credits' name, for example "Refer a friend". */
  title: string
}

type ClassTimeRow = {
  startTime: Date
  classTimeZone: string | null
  locationTimeZone: string | null
  studioTimeZone: string | null
  country: string | null
}

const dayLabelFormatters = new Map<string, Intl.DateTimeFormat>()

export function classDayOf(row: ClassTimeRow): ClassDay {
  const timeZone = resolveClassSessionTimeZone({
    classSessionTimeZone: row.classTimeZone,
    locationTimeZone: row.locationTimeZone,
    studioTimeZone: row.studioTimeZone,
    country: row.country,
  })
  const startTime = new Date(row.startTime)
  let formatter = dayLabelFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long" })
    dayLabelFormatters.set(timeZone, formatter)
  }
  return {
    dayKey: getDatePartsInTimeZone(startTime, timeZone).date,
    dayLabel: formatter.format(startTime).replace(",", ""),
  }
}

function passName(title: string) {
  return /\bpass\b/i.test(title) ? title : `${title} pass`
}

/** For the member, on the website and in the apps. */
export function oneClassADayMessage(block: Pick<OneClassADayBlock, "title" | "dayLabel">) {
  return `Your ${passName(block.title)} covers one class a day, so it can't pay for another place on ${block.dayLabel}. You can still pay for this place by card.`
}

/** For the studio's staff and instructors booking a client in. */
export function oneClassADayStaffMessage(block: Pick<OneClassADayBlock, "title" | "dayLabel">) {
  return `This client's ${passName(block.title)} covers one class a day, so it can't pay for another place on ${block.dayLabel}. Book that place without charge or by card instead.`
}

export class OneClassADayError extends Error {
  readonly code = ONE_CLASS_A_DAY_CODE

  constructor(
    readonly block: OneClassADayBlock,
    message = oneClassADayMessage(block)
  ) {
    super(message)
    this.name = "OneClassADayError"
  }
}

function uniqueIds(ids: ReadonlyArray<string | null | undefined>) {
  return [...new Set(ids.filter((id): id is string => Boolean(id)))]
}

/**
 * Which of these credit grants were bought through an "unlimited for N days" special offer, with
 * the name to show. The offer purchase's redemption shares the grant's payment.
 */
export async function loadOneClassADayGrants(tx: RawTx, grantIds: ReadonlyArray<string | null | undefined>) {
  const ids = uniqueIds(grantIds)
  const titles = new Map<string, string>()
  if (ids.length === 0) return titles
  const rows = await tx.$queryRaw<Array<{ id: string; title: string | null; offerName: string | null }>>(Prisma.sql`
    SELECT g.id, g.title, o.name AS "offerName"
    FROM "ClientCreditGrant" g
    JOIN "SpecialOfferRedemption" r ON r."paymentId" = g."paymentId"
    JOIN "SpecialOffer" o ON o.id = r."offerId"
    WHERE g.id IN (${Prisma.join(ids)})
      AND o.unlimited = true
  `)
  for (const row of rows) {
    titles.set(row.id, row.title?.trim() || row.offerName?.trim() || "class")
  }
  return titles
}

/** The class day of each booking (bookings made earlier in the same transaction included). */
export async function loadClassDaysForBookings(tx: RawTx, bookingIds: ReadonlyArray<string | null | undefined>) {
  const ids = uniqueIds(bookingIds)
  const days = new Map<string, ClassDay>()
  if (ids.length === 0) return days
  const rows = await tx.$queryRaw<Array<ClassTimeRow & { id: string }>>(Prisma.sql`
    SELECT b.id, cs."startTime", cs.timezone AS "classTimeZone", loc.timezone AS "locationTimeZone",
           s.timezone AS "studioTimeZone", s.country::text AS country
    FROM "Booking" b
    JOIN "ClassSession" cs ON cs.id = b."classSessionId"
    JOIN "Location" loc ON loc.id = cs."locationId"
    JOIN "Studio" s ON s.id = cs."studioId"
    WHERE b.id IN (${Prisma.join(ids)})
  `)
  for (const row of rows) days.set(row.id, classDayOf(row))
  return days
}

/** The class day of each class, for checking a checkout before its bookings exist. */
export async function loadClassDaysForSessions(tx: RawTx, classSessionIds: ReadonlyArray<string | null | undefined>) {
  const ids = uniqueIds(classSessionIds)
  const days = new Map<string, ClassDay>()
  if (ids.length === 0) return days
  const rows = await tx.$queryRaw<Array<ClassTimeRow & { id: string }>>(Prisma.sql`
    SELECT cs.id, cs."startTime", cs.timezone AS "classTimeZone", loc.timezone AS "locationTimeZone",
           s.timezone AS "studioTimeZone", s.country::text AS country
    FROM "ClassSession" cs
    JOIN "Location" loc ON loc.id = cs."locationId"
    JOIN "Studio" s ON s.id = cs."studioId"
    WHERE cs.id IN (${Prisma.join(ids)})
  `)
  for (const row of rows) days.set(row.id, classDayOf(row))
  return days
}

/**
 * The class days each grant already pays for: bookings that are not cancelled and still hold a
 * credit from it (its spends, less any spend given back). Only those rows count: a pass bought
 * together with its first class also writes its purchase (+14) against that booking.
 * `ignoreBookingIds` leaves out the bookings being paid for right now.
 */
export async function loadUsedClassDays(
  tx: RawTx,
  grantIds: ReadonlyArray<string | null | undefined>,
  ignoreBookingIds: ReadonlyArray<string | null | undefined> = []
) {
  const ids = uniqueIds(grantIds)
  const used = new Map<string, Map<string, ClassDay>>()
  if (ids.length === 0) return used
  const ignore = uniqueIds(ignoreBookingIds)
  const rows = await tx.$queryRaw<Array<ClassTimeRow & { grantId: string }>>(Prisma.sql`
    SELECT l."clientCreditGrantId" AS "grantId", cs."startTime", cs.timezone AS "classTimeZone",
           loc.timezone AS "locationTimeZone", s.timezone AS "studioTimeZone", s.country::text AS country
    FROM "ClientCreditLedger" l
    JOIN "Booking" b ON b.id = l."bookingId"
    JOIN "ClassSession" cs ON cs.id = b."classSessionId"
    JOIN "Location" loc ON loc.id = cs."locationId"
    JOIN "Studio" s ON s.id = cs."studioId"
    WHERE l."clientCreditGrantId" IN (${Prisma.join(ids)})
      AND (l.delta < 0 OR l.reason = ${CREDIT_DEBIT_REVERSAL_REASON})
      AND b.status <> 'CANCELLED'
      ${ignore.length > 0 ? Prisma.sql`AND b.id NOT IN (${Prisma.join(ignore)})` : Prisma.empty}
    GROUP BY l."clientCreditGrantId", b.id, cs."startTime", cs.timezone, loc.timezone, s.timezone, s.country
    HAVING SUM(l.delta) < 0
  `)
  for (const row of rows) {
    const day = classDayOf(row)
    const days = used.get(row.grantId) || new Map<string, ClassDay>()
    days.set(day.dayKey, day)
    used.set(row.grantId, days)
  }
  return used
}

/**
 * Keeps one-class-a-day grants to one place per class day while a spend is planned: `allows`
 * before choosing a grant for a place, `take` once chosen. Other grants, and places with no
 * known class day, are never limited.
 */
export class OneClassADayTracker {
  private readonly usedDays: Map<string, Set<string>>

  constructor(
    private readonly titles: ReadonlyMap<string, string>,
    usedDays: ReadonlyMap<string, ReadonlyMap<string, ClassDay>> = new Map()
  ) {
    this.usedDays = new Map(
      [...usedDays].map(([grantId, days]) => [grantId, new Set(days.keys())])
    )
  }

  limits(grantId: string) {
    return this.titles.has(grantId)
  }

  allows(grantId: string, day: ClassDay | null | undefined) {
    if (!day || !this.titles.has(grantId)) return true
    return !this.usedDays.get(grantId)?.has(day.dayKey)
  }

  take(grantId: string, day: ClassDay | null | undefined) {
    if (!day || !this.titles.has(grantId)) return
    const days = this.usedDays.get(grantId) || new Set<string>()
    days.add(day.dayKey)
    this.usedDays.set(grantId, days)
  }

  block(grantId: string, day: ClassDay): OneClassADayBlock {
    return { grantId, title: this.titles.get(grantId) || "class", dayKey: day.dayKey, dayLabel: day.dayLabel }
  }
}

/**
 * Everything a spend needs to apply the rule to these places, or null when none of the grants is
 * limited (the usual case: one small read, nothing else).
 */
export async function prepareOneClassADayRule(
  tx: RawTx,
  input: {
    grantIds: ReadonlyArray<string | null | undefined>
    bookingIds: ReadonlyArray<string | null | undefined>
  }
) {
  const bookingIds = uniqueIds(input.bookingIds)
  if (bookingIds.length === 0) return null
  const titles = await loadOneClassADayGrants(tx, input.grantIds)
  if (titles.size === 0) return null
  const days = await loadClassDaysForBookings(tx, bookingIds)
  const used = await loadUsedClassDays(tx, [...titles.keys()], bookingIds)
  return {
    tracker: new OneClassADayTracker(titles, used),
    dayOfBooking: (bookingId: string | null | undefined) => (bookingId ? days.get(bookingId) || null : null),
  }
}

/**
 * For a spend of one place from this grant: null when the rule doesn't apply (not a
 * one-class-a-day pass, or no class day), otherwise `block` says whether the pass already pays
 * for this booking's class day. Asked before the grant is locked, and again once it is.
 */
export async function checkOneClassADayForBooking(tx: RawTx, grantId: string, bookingId: string) {
  const titles = await loadOneClassADayGrants(tx, [grantId])
  if (titles.size === 0) return null
  const day = (await loadClassDaysForBookings(tx, [bookingId])).get(bookingId)
  if (!day) return null
  const used = await loadUsedClassDays(tx, [grantId], [bookingId])
  return { block: used.get(grantId)?.has(day.dayKey) ? new OneClassADayTracker(titles).block(grantId, day) : null }
}

/**
 * Before a card checkout starts: whether the existing credits it would use break the rule (two
 * places on one day from the same pass, or a day the pass already pays for). Null when fine.
 */
export async function findOneClassADayConflict(
  tx: RawTx,
  seats: ReadonlyArray<{ classSessionId: string; grantId: string | null | undefined }>
) {
  const funded = seats.filter((seat): seat is { classSessionId: string; grantId: string } => Boolean(seat.grantId))
  if (funded.length === 0) return null
  const titles = await loadOneClassADayGrants(tx, funded.map((seat) => seat.grantId))
  if (titles.size === 0) return null
  const limited = funded.filter((seat) => titles.has(seat.grantId))
  const days = await loadClassDaysForSessions(tx, limited.map((seat) => seat.classSessionId))
  const tracker = new OneClassADayTracker(titles, await loadUsedClassDays(tx, [...titles.keys()]))
  for (const seat of limited) {
    const day = days.get(seat.classSessionId) || null
    if (day && !tracker.allows(seat.grantId, day)) return tracker.block(seat.grantId, day)
    tracker.take(seat.grantId, day)
  }
  return null
}
