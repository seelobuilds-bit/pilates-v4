import { Prisma } from "@prisma/client"
import { getDatePartsInTimeZone, resolveClassSessionTimeZone } from "./timezone"

// Unlimited passes (Tommy and Charlie, 25 Nov 2026). An "unlimited for N days" special offer, such as
// Reformed's "Refer a friend", is sold as N class credits. Nothing stopped a member spending several
// of them on one day, on two classes or on extra places for friends (one member used 7 in one
// evening's bookings, 3 of them guest places), or booking classes long after the N days. The rules:
//
// - One class a day: the credits pay for one place per class day (the calendar day where the class
//   runs). A cancellation that gives the credit back frees its day again; a late one doesn't.
// - N days from the first class: the N days start on the day of the member's first booked class,
//   not when they buy, and every class paid with the pass must fall inside them. Until a class is
//   booked the pass doesn't run down (its credits carry no end date), and once the N days are over
//   a nightly job expires what's left (unlimited-pass-expiry.ts).
//
// A place the pass can't pay for is paid from the member's other credits if they have any; otherwise
// the booking is refused with a plain reason, and the member can pay by card. Only the paths that book
// before any payment ask for the rules (web, app and staff bookings), and the card checkout checks
// them before the payment starts, so a payment that has gone through is never refused by them.

export const ONE_CLASS_A_DAY_CODE = "ONE_CLASS_A_DAY"

/** location-scoped-credits.ts's BOOKING_CREDIT_DEBIT_REVERSAL_REASON (that file imports this one). */
const CREDIT_DEBIT_REVERSAL_REASON = "booking_credit_debit_reversal"

const DAY_MS = 24 * 60 * 60 * 1000

type RawTx = Pick<Prisma.TransactionClient, "$queryRaw">

export type ClassDay = {
  /** YYYY-MM-DD in the class's own time zone. */
  dayKey: string
  /** "Sunday 29 November" */
  dayLabel: string
  timeZone: string
}

/** An unlimited pass: its name and how many days it lasts from the first class. */
export type UnlimitedPass = {
  title: string
  days: number | null
}

export type OneClassADayBlock = {
  grantId: string
  /** The credits' name, for example "Refer a friend". */
  title: string
  /** DAY_USED: the pass already pays for a class that day. OUTSIDE_DAYS: the day is past its N days. */
  reason: "DAY_USED" | "OUTSIDE_DAYS"
  /** The refused class's day. */
  dayKey: string
  dayLabel: string
  /** OUTSIDE_DAYS: the pass's N days, from its first class ("25 November" to "8 December"). */
  days?: number
  firstDayLabel?: string
  lastDayLabel?: string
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
    timeZone,
  }
}

function dayNumber(dayKey: string) {
  const [year, month, day] = dayKey.split("-").map(Number)
  return Date.UTC(year, month - 1, day) / DAY_MS
}

/** The YYYY-MM-DD `days` after this one. */
export function addDaysToDayKey(dayKey: string, days: number) {
  return new Date((dayNumber(dayKey) + days) * DAY_MS).toISOString().slice(0, 10)
}

const dateOnlyFormatter = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long" })

/** "8 December" for 2026-12-08. */
function dayKeyLabel(dayKey: string) {
  return dateOnlyFormatter.format(new Date(dayNumber(dayKey) * DAY_MS))
}

function passName(title: string) {
  return /\bpass\b/i.test(title) ? title : `${title} pass`
}

function refusal(block: Pick<OneClassADayBlock, "title" | "reason" | "dayLabel" | "days" | "firstDayLabel" | "lastDayLabel">, whose: "Your" | "This client's") {
  const owner = whose === "Your" ? "your" : "their"
  return block.reason === "OUTSIDE_DAYS" && block.days
    ? `${whose} ${passName(block.title)} covers ${block.days} days from ${owner} first class (${block.firstDayLabel} to ${block.lastDayLabel}), so it can't pay for a class on ${block.dayLabel}.`
    : `${whose} ${passName(block.title)} covers one class a day, so it can't pay for another place on ${block.dayLabel}.`
}

/** For the member, on the website and in the apps. */
export function oneClassADayMessage(block: Pick<OneClassADayBlock, "title" | "reason" | "dayLabel" | "days" | "firstDayLabel" | "lastDayLabel">) {
  return `${refusal(block, "Your")} You can still pay for this place by card.`
}

/** For the studio's staff and instructors booking a client in. */
export function oneClassADayStaffMessage(block: Pick<OneClassADayBlock, "title" | "reason" | "dayLabel" | "days" | "firstDayLabel" | "lastDayLabel">) {
  return `${refusal(block, "This client's")} Book that place without charge or by card instead.`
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
 * A pass's terms as sold, kept on the offer's redemption when it is reserved (special-offers.ts),
 * so editing the offer later (unticking Unlimited, changing the days) never changes passes people
 * have bought. Older redemptions have none and follow the offer as it is.
 */
export function passTermsForOffer(offer: { unlimited?: boolean | null; validityDays: number | null }) {
  return {
    unlimited: Boolean(offer.unlimited && offer.validityDays),
    days: offer.unlimited && offer.validityDays ? offer.validityDays : null,
  }
}

const PASS_TERMS_SQL = Prisma.sql`
  CASE WHEN r.metadata->'passTerms' IS NOT NULL
       THEN (r.metadata->'passTerms'->>'unlimited') = 'true'
       ELSE o.unlimited END AS unlimited,
  CASE WHEN r.metadata->'passTerms' IS NOT NULL
       THEN (r.metadata->'passTerms'->>'days')::int
       ELSE o."validityDays" END AS days`

/**
 * Which of these credit grants were bought through an "unlimited for N days" special offer, with
 * the name to show and N. The offer purchase's redemption shares the grant's payment.
 */
export async function loadOneClassADayGrants(tx: RawTx, grantIds: ReadonlyArray<string | null | undefined>) {
  const ids = uniqueIds(grantIds)
  const passes = new Map<string, UnlimitedPass>()
  if (ids.length === 0) return passes
  const rows = await tx.$queryRaw<Array<{ id: string; title: string | null; offerName: string | null; unlimited: boolean | null; days: number | null }>>(Prisma.sql`
    SELECT g.id, g.title, o.name AS "offerName", ${PASS_TERMS_SQL}
    FROM "ClientCreditGrant" g
    JOIN "SpecialOfferRedemption" r ON r."paymentId" = g."paymentId"
    JOIN "SpecialOffer" o ON o.id = r."offerId"
    WHERE g.id IN (${Prisma.join(ids)})
  `)
  for (const row of rows) {
    if (row.unlimited !== true) continue
    passes.set(row.id, {
      title: row.title?.trim() || row.offerName?.trim() || "class",
      days: row.days && row.days > 0 ? Number(row.days) : null,
    })
  }
  return passes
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
 * The class days each grant already pays for: bookings that still hold a credit from it (its
 * spends, less any spend given back). A cancellation that gave the credit back frees its day; a
 * late cancellation, where the studio kept the credit, still counts as that day's class, like a
 * no-show. Only spends and give-backs are counted: a pass bought together with its first class
 * also writes its purchase (+14) against that booking. `ignoreBookingIds` leaves out the bookings
 * being paid for right now.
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
      ${ignore.length > 0 ? Prisma.sql`AND b.id NOT IN (${Prisma.join(ignore)})` : Prisma.empty}
    GROUP BY l."clientCreditGrantId", b.id, cs."startTime", cs.timezone, loc.timezone, s.timezone, s.country
    HAVING SUM(l.delta) < 0
  `)
  for (const row of rows) {
    const day = classDayOf(row)
    const days = used.get(row.grantId) || new Map<string, ClassDay>()
    if (!days.has(day.dayKey)) days.set(day.dayKey, day)
    used.set(row.grantId, days)
  }
  return used
}

/**
 * Keeps unlimited passes to their rules while a spend is planned: `check` before choosing a grant
 * for a place (null = fine, otherwise why not), `take` once chosen. Other grants, and places with
 * no known class day, are never limited.
 */
export class OneClassADayTracker {
  private readonly usedDays: Map<string, Map<string, ClassDay>>

  constructor(
    private readonly passes: ReadonlyMap<string, UnlimitedPass>,
    usedDays: ReadonlyMap<string, ReadonlyMap<string, ClassDay>> = new Map()
  ) {
    this.usedDays = new Map([...usedDays].map(([grantId, days]) => [grantId, new Map(days)]))
  }

  /** The same passes, counted against other days (a fresh read under the lock). */
  withUsedDays(usedDays: ReadonlyMap<string, ReadonlyMap<string, ClassDay>>) {
    return new OneClassADayTracker(this.passes, usedDays)
  }

  limits(grantId: string) {
    return this.passes.has(grantId)
  }

  check(grantId: string, day: ClassDay | null | undefined): OneClassADayBlock | null {
    const pass = this.passes.get(grantId)
    if (!day || !pass) return null
    const used = this.usedDays.get(grantId)
    const refused = { grantId, title: pass.title, dayKey: day.dayKey, dayLabel: day.dayLabel }
    if (used?.has(day.dayKey)) return { ...refused, reason: "DAY_USED" }
    if (pass.days && used && used.size > 0) {
      const usedKeys = [...used.keys()].sort()
      const firstDay = usedKeys[0]
      const earliest = day.dayKey < firstDay ? day.dayKey : firstDay
      const latest = day.dayKey > usedKeys[usedKeys.length - 1] ? day.dayKey : usedKeys[usedKeys.length - 1]
      // Every class must fit in the N days that start with the first one.
      if (dayNumber(latest) - dayNumber(earliest) > pass.days - 1) {
        return {
          ...refused,
          reason: "OUTSIDE_DAYS",
          days: pass.days,
          firstDayLabel: dayKeyLabel(firstDay),
          lastDayLabel: dayKeyLabel(addDaysToDayKey(firstDay, pass.days - 1)),
        }
      }
    }
    return null
  }

  take(grantId: string, day: ClassDay | null | undefined) {
    if (!day || !this.passes.has(grantId)) return
    const days = this.usedDays.get(grantId) || new Map<string, ClassDay>()
    if (!days.has(day.dayKey)) days.set(day.dayKey, day)
    this.usedDays.set(grantId, days)
  }

  /**
   * When this pass would really end if it paid for `day`: the last of its N days from its first
   * class (this one, if none is booked yet). Null when it isn't a pass or has no days.
   */
  effectiveEnd(grantId: string, day: ClassDay | null | undefined) {
    const pass = this.passes.get(grantId)
    if (!pass?.days) return null
    const keys = [...(this.usedDays.get(grantId)?.keys() || [])]
    if (day) keys.push(day.dayKey)
    if (keys.length === 0) return null
    keys.sort()
    return new Date((dayNumber(addDaysToDayKey(keys[0], pass.days - 1)) + 1) * DAY_MS - 1)
  }
}

/**
 * Credits are spent soonest-ending first. A pass bought with no end date would otherwise come last,
 * after a member's other credits, and run out unused; here it counts as ending when its N days
 * from the first class would. Other grants keep their own end dates (none: last); ties keep the
 * given order.
 */
export function orderForSpend<T extends { id: string; expiresAt: Date | null }>(
  grants: readonly T[],
  tracker: OneClassADayTracker,
  day: ClassDay | null | undefined
) {
  const endOf = (grant: T) => {
    if (!tracker.limits(grant.id)) return grant.expiresAt
    // A pass sold before 25 Nov 2026 still has its old end date: whichever comes first.
    const effective = tracker.effectiveEnd(grant.id, day)
    if (!effective) return grant.expiresAt
    return grant.expiresAt && grant.expiresAt < effective ? grant.expiresAt : effective
  }
  return grants
    .map((grant, index) => ({ grant, index, end: endOf(grant) }))
    .sort((a, b) => {
      if (a.end && b.end && a.end.getTime() !== b.end.getTime()) return a.end.getTime() - b.end.getTime()
      if (a.end && !b.end) return -1
      if (!a.end && b.end) return 1
      return a.index - b.index
    })
    .map((entry) => entry.grant)
}

/**
 * The booking page's credit chooser lists a member's credits in spend order and picks the first.
 * Unlimited passes are placed by when they would really end for this class, and left out when
 * they can't pay for it (that day already used, or past their days).
 */
export async function arrangeCreditChoicesForClass<T extends { id: string; expiresAt: Date | null }>(
  tx: RawTx,
  grants: readonly T[],
  classSessionId: string
): Promise<T[]> {
  if (grants.length === 0) return [...grants]
  const passes = await loadOneClassADayGrants(tx, grants.map((grant) => grant.id))
  if (passes.size === 0) return [...grants]
  const day = (await loadClassDaysForSessions(tx, [classSessionId])).get(classSessionId) || null
  const tracker = new OneClassADayTracker(passes, await loadUsedClassDays(tx, [...passes.keys()]))
  return orderForSpend(
    grants.filter((grant) => !tracker.check(grant.id, day)),
    tracker,
    day
  )
}

/**
 * Everything a spend needs to apply the rules to these places, or null when none of the grants is
 * an unlimited pass (the usual case: one small read, nothing else).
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
  const passes = await loadOneClassADayGrants(tx, input.grantIds)
  if (passes.size === 0) return null
  const days = await loadClassDaysForBookings(tx, bookingIds)
  const used = await loadUsedClassDays(tx, [...passes.keys()], bookingIds)
  return {
    tracker: new OneClassADayTracker(passes, used),
    dayOfBooking: (bookingId: string | null | undefined) => (bookingId ? days.get(bookingId) || null : null),
  }
}

/**
 * For a spend of one place from this grant: null when the rules don't apply (not an unlimited
 * pass, or no class day), otherwise `block` says why the pass can't pay for this booking's class,
 * or null if it can. Asked before the grant is locked, and again once it is.
 */
export async function checkOneClassADayForBooking(tx: RawTx, grantId: string, bookingId: string) {
  const passes = await loadOneClassADayGrants(tx, [grantId])
  if (passes.size === 0) return null
  const day = (await loadClassDaysForBookings(tx, [bookingId])).get(bookingId)
  if (!day) return null
  const used = await loadUsedClassDays(tx, [grantId], [bookingId])
  return { block: new OneClassADayTracker(passes, used).check(grantId, day) }
}

/**
 * Before a card checkout starts: whether the existing credits it would use break the rules (two
 * places on one day from the same pass, a day it already pays for, or a day past its N days).
 * Null when fine.
 */
export async function findOneClassADayConflict(
  tx: RawTx,
  seats: ReadonlyArray<{ classSessionId: string; grantId: string | null | undefined }>
) {
  const funded = seats.filter((seat): seat is { classSessionId: string; grantId: string } => Boolean(seat.grantId))
  if (funded.length === 0) return null
  const passes = await loadOneClassADayGrants(tx, funded.map((seat) => seat.grantId))
  if (passes.size === 0) return null
  const limited = funded.filter((seat) => passes.has(seat.grantId))
  const days = await loadClassDaysForSessions(tx, limited.map((seat) => seat.classSessionId))
  const tracker = new OneClassADayTracker(passes, await loadUsedClassDays(tx, [...passes.keys()]))
  for (const seat of limited) {
    const day = days.get(seat.classSessionId) || null
    const block = tracker.check(seat.grantId, day)
    if (block) return block
    tracker.take(seat.grantId, day)
  }
  return null
}

/**
 * Unlimited passes with credits left whose N days are over, counted from their first class (by the
 * calendar where that class ran). A pass with no class booked yet hasn't started, so it never
 * appears. `grantIds` narrows the search (the nightly job re-checks one pass under its lock).
 */
export async function findFinishedUnlimitedPasses(tx: RawTx, now = new Date(), grantIds?: readonly string[]) {
  if (grantIds && grantIds.length === 0) return []
  const rows = await tx.$queryRaw<Array<{ id: string; studioId: string; days: number }>>(Prisma.sql`
    SELECT id, "studioId", days FROM (
      SELECT DISTINCT g.id, g."studioId", ${PASS_TERMS_SQL}
      FROM "ClientCreditGrant" g
      JOIN "SpecialOfferRedemption" r ON r."paymentId" = g."paymentId"
      JOIN "SpecialOffer" o ON o.id = r."offerId"
      WHERE g.status = 'ACTIVE'
        AND g."remainingCredits" > 0
        ${grantIds ? Prisma.sql`AND g.id IN (${Prisma.join([...grantIds])})` : Prisma.empty}
    ) passes
    WHERE unlimited = true AND days > 0
  `)
  if (rows.length === 0) return []
  const used = await loadUsedClassDays(tx, rows.map((row) => row.id))
  const finished: Array<{ grantId: string; studioId: string; lastDayKey: string }> = []
  for (const row of rows) {
    const days = [...(used.get(row.id)?.values() || [])].sort((a, b) => a.dayKey.localeCompare(b.dayKey))
    if (days.length === 0) continue
    const lastDayKey = addDaysToDayKey(days[0].dayKey, Number(row.days) - 1)
    const today = getDatePartsInTimeZone(now, days[0].timeZone).date
    if (today > lastDayKey) finished.push({ grantId: row.id, studioId: row.studioId, lastDayKey })
  }
  return finished
}
