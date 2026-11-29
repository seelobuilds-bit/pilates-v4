import { db } from "@/lib/db"
import { NOT_CANCELLED_BY_STUDIO } from "@/lib/class-capacity"
import { runDbQueries } from "@/lib/db-query-mode"
import { BOOKING_CREDIT_DEBIT_REVERSAL_REASON } from "@/lib/location-scoped-credits"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import {
  buildClassLines,
  buildProfitPerClassReport,
  buildRunningCostPool,
  classLengthHours,
  creditUnitValue,
  keptShareOfPayment,
  localDayOf,
  runningCostRates,
  type ProfitBooking,
  type ProfitCreditGrant,
  type ProfitPerClassReport,
  type ProfitSession,
  type ProfitTeacherPayRate,
  type ProfitWageProfile,
} from "./profit-per-class"
import { convertReportCurrency } from "./currency-conversion"
import { resolveStudioReportRangeFromSearchParams } from "./studio-report-request"
import { resolveStudioReportTimeZone } from "./studio-report-timezone"

// Reads the rows for Reports > Utilisation > Profit per class (the rules are in
// profit-per-class.ts). Read-only: Accounting, bookings and payments are only read. Its own short
// cache, the same pattern as studio-report-loader.ts: 2 minutes, one load per key at a time, and
// every query is awaited inside the request (no background rebuilds).

const PROFIT_CACHE_TTL_MS = 120_000
const MAX_PROFIT_CACHE_ENTRIES = 50

export type ProfitPerClassResponse = ProfitPerClassReport & {
  range: { from: string; to: string }
  accountingOn: boolean
}

const cache = new Map<string, { expiresAt: number; data?: ProfitPerClassResponse; promise?: Promise<ProfitPerClassResponse> }>()

function pruneCache() {
  const now = Date.now()
  for (const [key, entry] of cache.entries()) {
    if (!entry.promise && entry.expiresAt <= now) cache.delete(key)
  }
  while (cache.size >= MAX_PROFIT_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value
    if (!oldest) return
    cache.delete(oldest)
  }
}

export async function loadProfitPerClassReport(args: {
  studioId: string
  locationId: string | null
  searchParams: URLSearchParams
  /** Skip the 2-minute cache (after the owner changes a pay rate). */
  fresh?: boolean
}): Promise<ProfitPerClassResponse> {
  const timeZone = await resolveStudioReportTimeZone(args.studioId, args.searchParams)
  const { startDate, reportEndDate } = resolveStudioReportRangeFromSearchParams(args.searchParams, { timeZone })
  const requestedCurrency = args.searchParams.get("currency")?.trim().toLowerCase() || null
  const key = [args.studioId, startDate.toISOString(), reportEndDate.toISOString(), args.locationId || "all", requestedCurrency || "default"].join(":")

  const now = Date.now()
  const cached = cache.get(key)
  if (!args.fresh) {
    if (cached?.data && cached.expiresAt > now) return cached.data
    if (cached?.promise) return cached.promise
  }

  const promise: Promise<ProfitPerClassResponse> = loadUncached({ ...args, timeZone, startDate, reportEndDate, requestedCurrency })
    .then((data) => {
      // A fresh load may have replaced this one meanwhile; only the latest load writes.
      if (cache.get(key)?.promise === promise) {
        pruneCache()
        cache.set(key, { expiresAt: Date.now() + PROFIT_CACHE_TTL_MS, data })
      }
      return data
    })
    .catch((error) => {
      if (cache.get(key)?.promise === promise) cache.delete(key)
      throw error
    })
  cache.set(key, { expiresAt: now + PROFIT_CACHE_TTL_MS, promise })
  return promise
}

function parseClassTypeRates(value: string | null): Record<string, number> | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    const rates: Record<string, number> = {}
    for (const [classTypeId, rate] of Object.entries(parsed as Record<string, unknown>)) {
      const number = typeof rate === "number" ? rate : Number(rate)
      if (Number.isFinite(number) && number >= 0) rates[classTypeId] = number
    }
    return Object.keys(rates).length > 0 ? rates : null
  } catch {
    return null
  }
}

type RefundRow = { amountMinor: number; status: string; bookingId?: string | null }

function succeededRefundMinor(refunds: ReadonlyArray<RefundRow>) {
  return refunds.reduce((sum, refund) => (refund.status === "SUCCEEDED" ? sum + refund.amountMinor : sum), 0)
}

/** Payment.amount is in cents (minor units). Refunds tied to a booking come off that booking only. */
function paymentKeptShare(payment: { amount: number; status: string; refunds: ReadonlyArray<RefundRow> } | null) {
  if (!payment) return 1
  return keptShareOfPayment({
    amount: payment.amount,
    status: payment.status,
    refundedAmount: succeededRefundMinor(payment.refunds),
    bookingTiedRefundedAmount: succeededRefundMinor(payment.refunds.filter((refund) => Boolean(refund.bookingId))),
  })
}

const PAYMENT_SELECT = {
  amount: true,
  currency: true,
  status: true,
  refunds: { select: { amountMinor: true, status: true, bookingId: true } },
  creditGrants: { select: { id: true } },
} as const

function originalBookingIdOf(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null
  const value = (metadata as Record<string, unknown>).originalBookingId
  return typeof value === "string" && value.length > 0 ? value : null
}

/** Credits each booking used from each grant: debits, less credits given back by a reversal. */
function netCreditUsesByBooking(
  rows: ReadonlyArray<{ bookingId: string | null; delta: number; reason: string; clientCreditGrantId: string | null }>
) {
  const usesByBooking = new Map<string, Map<string, number>>()
  for (const row of rows) {
    if (!row.bookingId || !row.clientCreditGrantId) continue
    if (row.delta >= 0 && row.reason !== BOOKING_CREDIT_DEBIT_REVERSAL_REASON) continue
    const uses = usesByBooking.get(row.bookingId) ?? new Map<string, number>()
    uses.set(row.clientCreditGrantId, (uses.get(row.clientCreditGrantId) ?? 0) - row.delta)
    usesByBooking.set(row.bookingId, uses)
  }
  return usesByBooking
}

function loadGrantRows(studioId: string, ids: string[]) {
  if (ids.length === 0) return Promise.resolve([])
  return db.clientCreditGrant.findMany({
    where: { id: { in: ids }, studioId },
    select: { id: true, kind: true, status: true, totalCredits: true, amountPaid: true, currency: true, metadata: true, payment: { select: PAYMENT_SELECT } },
  })
}

function isoDate(value: Date) {
  return value.toISOString().slice(0, 10)
}

async function loadUncached(args: {
  studioId: string
  locationId: string | null
  timeZone: string
  startDate: Date
  reportEndDate: Date
  requestedCurrency: string | null
}): Promise<ProfitPerClassResponse> {
  const { studioId, locationId, timeZone } = args
  const nowDate = new Date()
  // Classes that have started: a class later today hasn't run yet.
  const sessionsEnd = new Date(Math.min(args.reportEndDate.getTime(), nowDate.getTime()))
  const from = localDayOf(args.startDate, timeZone)
  const lastDay = localDayOf(new Date(args.reportEndDate.getTime() - 1), timeZone)
  const today = localDayOf(nowDate, timeZone)
  const to = lastDay < today ? lastDay : today
  const sessionWindow = { gte: args.startDate, lt: sessionsEnd }

  const [studio, accountingOn, sessionRows] = await runDbQueries([
    () => db.studio.findUnique({ where: { id: studioId }, select: { stripeCurrency: true, timezone: true, country: true } }),
    () => isStudioFeatureOn(studioId, "accounts.accountancyTab"),
    // Every location: studio-wide costs are shared over every location's class hours.
    () =>
      db.classSession.findMany({
        where: { studioId, startTime: sessionWindow, ...NOT_CANCELLED_BY_STUDIO },
        select: {
          id: true,
          startTime: true,
          endTime: true,
          capacity: true,
          timezone: true,
          classTypeId: true,
          teacherId: true,
          locationId: true,
          classType: { select: { name: true, duration: true } },
          teacher: { select: { user: { select: { firstName: true, lastName: true } } } },
          location: { select: { name: true, timezone: true } },
        },
        orderBy: { startTime: "asc" },
      }),
  ])
  const currency = normalizeCurrencyCode(args.requestedCurrency || studio?.stripeCurrency || "eur")

  const sessions: ProfitSession[] = sessionRows.map((row) => ({
    id: row.id,
    startTime: row.startTime,
    endTime: row.endTime,
    capacity: row.capacity,
    timeZone: resolveClassSessionTimeZone({
      classSessionTimeZone: row.timezone,
      locationTimeZone: row.location.timezone,
      studioTimeZone: studio?.timezone,
      country: studio?.country,
    }),
    classTypeId: row.classTypeId,
    classTypeName: row.classType.name,
    classTypeDurationMinutes: row.classType.duration ?? null,
    teacherId: row.teacherId,
    teacherName: `${row.teacher.user.firstName} ${row.teacher.user.lastName}`.replace(/\s+/g, " ").trim() || "Instructor",
    locationId: row.locationId,
    locationName: row.location.name,
  }))
  const hoursByLocation = new Map<string, number>()
  for (const session of sessions) hoursByLocation.set(session.locationId, (hoursByLocation.get(session.locationId) ?? 0) + classLengthHours(session))
  const shownSessions = locationId ? sessions.filter((session) => session.locationId === locationId) : sessions
  const teacherIds = [...new Set(shownSessions.map((session) => session.teacherId))]
  const bookingWhere = {
    studioId,
    classSession: { studioId, startTime: sessionWindow, ...NOT_CANCELLED_BY_STUDIO, ...(locationId ? { locationId } : {}) },
  }

  const [bookingRows, ledgerRows, wageRows, payRateRows, teacherPayroll, regularCosts, paidCosts, timeEntries] = await runDbQueries([
    () =>
      shownSessions.length === 0
        ? Promise.resolve([])
        : db.booking.findMany({
            where: bookingWhere,
            select: {
              id: true,
              classSessionId: true,
              status: true,
              cashPaidAmountMinor: true,
              paidAmount: true,
              payment: { select: PAYMENT_SELECT },
              refunds: { select: { amountMinor: true, status: true } },
            },
          }),
    () =>
      shownSessions.length === 0
        ? Promise.resolve([])
        : db.clientCreditLedger.findMany({
            where: { studioId, booking: bookingWhere, clientCreditGrantId: { not: null } },
            select: { bookingId: true, delta: true, reason: true, clientCreditGrantId: true, clientCreditGrant: { select: { kind: true } } },
          }),
    () =>
      db.staffWageProfile.findMany({
        where: { studioId },
        select: {
          id: true,
          teacherId: true,
          locationId: true,
          payType: true,
          hourlyRateMinor: true,
          perClassRateMinor: true,
          annualSalaryMinor: true,
          employerCostPercent: true,
          countClassesAsHours: true,
          currency: true,
          startDate: true,
          endDate: true,
          isActive: true,
        },
      }),
    () =>
      teacherIds.length === 0
        ? Promise.resolve([])
        : db.teacherPayRate.findMany({
            where: { teacherId: { in: teacherIds }, teacher: { studioId } },
            select: { teacherId: true, type: true, rate: true, classTypeRates: true },
          }),
    () =>
      teacherIds.length === 0
        ? Promise.resolve([])
        : db.teacher.findMany({ where: { id: { in: teacherIds }, studioId }, select: { id: true, payrollHourlyRate: true } }),
    () =>
      db.accountingRecurringCost.findMany({
        where: { studioId },
        select: { category: true, amountMinor: true, currency: true, frequency: true, startDate: true, endDate: true, isActive: true, locationId: true },
      }),
    () =>
      db.accountingExpense.findMany({
        where: { studioId, date: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) } },
        select: { category: true, amountMinor: true, currency: true, date: true, recurringCostId: true, locationId: true },
      }),
    () =>
      db.staffTimeEntry.findMany({
        where: { studioId, kind: "WORKED", date: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) } },
        select: { profileId: true, hours: true },
      }),
  ])

  // Credits each booking used, net of credits given back, per grant.
  const usesByBooking = netCreditUsesByBooking(ledgerRows)
  // A cancellation credit given for a booking: its value moves to the class where it is used.
  const cancellationCreditBookings = new Set(
    ledgerRows
      .filter((row) => row.bookingId && row.delta > 0 && row.reason !== BOOKING_CREDIT_DEBIT_REVERSAL_REASON && row.clientCreditGrant?.kind === "REFUND")
      .map((row) => row.bookingId as string)
  )
  // Older pack-and-book checkouts: no exact seat cash, and the payment bought credits. The class
  // counts as one credit from that pack (when it spent none), never the pack price.
  const legacyBenefitBookings = new Set<string>()
  for (const row of bookingRows) {
    const paymentGrants = row.payment?.creditGrants ?? []
    if (row.cashPaidAmountMinor !== null || paymentGrants.length === 0) continue
    legacyBenefitBookings.add(row.id)
    const spent = [...(usesByBooking.get(row.id)?.values() ?? [])].some((credits) => credits > 0)
    if (!spent && row.status !== "CANCELLED") usesByBooking.set(row.id, new Map([[paymentGrants[0].id, 1]]))
  }

  const usedGrantIds = [...new Set([...usesByBooking.values()].flatMap((uses) => [...uses.keys()]))]
  const grantRows = await loadGrantRows(studioId, usedGrantIds)
  const originalBookingIds = [
    ...new Set(grantRows.filter((grant) => grant.kind === "REFUND").map((grant) => originalBookingIdOf(grant.metadata)).filter((id): id is string => Boolean(id))),
  ]
  const originalBookings =
    originalBookingIds.length === 0
      ? []
      : await db.booking.findMany({
          where: { id: { in: originalBookingIds }, studioId },
          select: {
            id: true,
            cashPaidAmountMinor: true,
            paidAmount: true,
            payment: { select: PAYMENT_SELECT },
            creditLedger: { where: { clientCreditGrantId: { not: null } }, select: { bookingId: true, delta: true, reason: true, clientCreditGrantId: true } },
          },
        })
  const originalUses = new Map(originalBookings.map((booking) => [booking.id, netCreditUsesByBooking(booking.creditLedger).get(booking.id) ?? new Map<string, number>()]))
  const knownGrantIds = new Set(grantRows.map((grant) => grant.id))
  const extraGrantIds = [...new Set([...originalUses.values()].flatMap((uses) => [...uses.keys()]))].filter((id) => !knownGrantIds.has(id))
  const allGrantRows = extraGrantIds.length === 0 ? grantRows : [...grantRows, ...(await loadGrantRows(studioId, extraGrantIds))]

  const membershipGrantIds = allGrantRows.filter((grant) => grant.kind === "MEMBERSHIP").map((grant) => grant.id)
  const membershipLedger =
    membershipGrantIds.length === 0
      ? []
      : await db.clientCreditLedger.findMany({
          where: {
            studioId,
            clientCreditGrantId: { in: membershipGrantIds },
            bookingId: { not: null },
            OR: [{ delta: { lt: 0 } }, { reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON }],
          },
          select: { clientCreditGrantId: true, delta: true },
        })
  const bookedWithMembership = new Map<string, number>()
  for (const row of membershipLedger) {
    if (!row.clientCreditGrantId) continue
    bookedWithMembership.set(row.clientCreditGrantId, (bookedWithMembership.get(row.clientCreditGrantId) ?? 0) - row.delta)
  }

  const grants = new Map<string, ProfitCreditGrant>()
  for (const grant of allGrantRows) {
    const paymentGrantCount = Math.max(1, grant.payment?.creditGrants.length ?? 1)
    grants.set(grant.id, {
      id: grant.id,
      kind: grant.kind,
      status: grant.status,
      totalCredits: grant.totalCredits,
      amountPaid:
        grant.amountPaid !== null && grant.amountPaid !== undefined
          ? grant.amountPaid
          : // No price on the grant: its share of the payment that bought it (cents to euro).
            grant.payment
            ? grant.payment.amount / 100 / paymentGrantCount
            : null,
      currency: grant.currency || grant.payment?.currency || null,
      keptShare: paymentKeptShare(grant.payment),
      classesBookedWithIt: bookedWithMembership.get(grant.id) ?? 0,
    })
  }
  // Cancellation credits carry the value of the place they replaced: its cash, or the credits it used.
  const originalById = new Map(originalBookings.map((booking) => [booking.id, booking]))
  for (const grant of allGrantRows) {
    if (grant.kind !== "REFUND") continue
    const original = originalById.get(originalBookingIdOf(grant.metadata) ?? "")
    const entry = grants.get(grant.id)
    if (!original || !entry) continue
    const legacy = original.cashPaidAmountMinor === null && (original.payment?.creditGrants.length ?? 0) > 0
    const cash =
      original.payment && !legacy
        ? original.cashPaidAmountMinor !== null
          ? Math.max(0, original.cashPaidAmountMinor) / 100
          : Math.max(0, original.paidAmount ?? 0)
        : 0
    let value = convertReportCurrency(cash * paymentKeptShare(original.payment), original.payment?.currency || currency, currency)
    if (value <= 0) {
      for (const [grantId, credits] of originalUses.get(original.id) ?? []) {
        const used = grants.get(grantId)
        if (!used || used.kind === "REFUND" || credits <= 0) continue
        value += convertReportCurrency(credits * creditUnitValue(used), used.currency || currency, currency)
      }
    }
    entry.replacedPlaceValue = { amount: value, currency }
  }

  const bookings: ProfitBooking[] = bookingRows.map((row) => ({
    id: row.id,
    classSessionId: row.classSessionId,
    status: row.status,
    cashPaidAmountMinor: row.cashPaidAmountMinor,
    paidAmount: row.paidAmount,
    payment: row.payment
      ? { currency: row.payment.currency, status: row.payment.status, keptShare: paymentKeptShare(row.payment) }
      : null,
    bookingRefundedMinor: succeededRefundMinor(row.refunds),
    creditUses: [...(usesByBooking.get(row.id) ?? new Map<string, number>()).entries()].map(([grantId, credits]) => ({ grantId, credits })),
    cancellationCreditIssued: cancellationCreditBookings.has(row.id),
    legacyBenefitPayment: legacyBenefitBookings.has(row.id),
  }))

  const otherHoursByProfile = new Map<string, number>()
  for (const entry of timeEntries) otherHoursByProfile.set(entry.profileId, (otherHoursByProfile.get(entry.profileId) ?? 0) + entry.hours)
  const wageProfiles: ProfitWageProfile[] = wageRows.map((row) => ({
    teacherId: row.teacherId,
    locationId: row.locationId,
    payType: row.payType,
    hourlyRateMinor: row.hourlyRateMinor,
    perClassRateMinor: row.perClassRateMinor,
    annualSalaryMinor: row.annualSalaryMinor,
    employerCostPercent: row.employerCostPercent,
    countClassesAsHours: row.countClassesAsHours,
    currency: row.currency,
    startDate: row.startDate ? isoDate(row.startDate) : null,
    endDate: row.endDate ? isoDate(row.endDate) : null,
    isActive: row.isActive,
    otherHoursInRange: otherHoursByProfile.get(row.id) ?? 0,
  }))
  const wageProfileByTeacher = new Map<string, ProfitWageProfile>()
  for (const profile of wageProfiles) if (profile.teacherId) wageProfileByTeacher.set(profile.teacherId, profile)

  const payRateByTeacher = new Map<string, ProfitTeacherPayRate>()
  for (const teacher of teacherPayroll) {
    // Payroll's hourly rate (Team > Payroll) is the last place a rate can come from.
    if (teacher.payrollHourlyRate && teacher.payrollHourlyRate > 0) {
      payRateByTeacher.set(teacher.id, { teacherId: teacher.id, type: "PER_HOUR", rate: teacher.payrollHourlyRate, classTypeRates: null })
    }
  }
  for (const row of payRateRows) {
    const classTypeRates = parseClassTypeRates(row.classTypeRates)
    if (!(row.rate > 0) && !classTypeRates) continue
    payRateByTeacher.set(row.teacherId, { teacherId: row.teacherId, type: row.type, rate: row.rate, classTypeRates })
  }

  const pool = buildRunningCostPool({
    from,
    to,
    currency,
    regularCosts: regularCosts.map((cost) => ({
      ...cost,
      startDate: isoDate(cost.startDate),
      endDate: cost.endDate ? isoDate(cost.endDate) : null,
    })),
    paidCosts: paidCosts.map((cost) => ({ ...cost, date: isoDate(cost.date) })),
    wageProfiles,
  })
  const rates = runningCostRates(pool, hoursByLocation)
  // When one location is shown, only that location's share of the costs is reported.
  const shownCostTotal = locationId
    ? shownSessions.reduce((sum, session) => sum + rates.perHour(session.locationId) * classLengthHours(session), 0) +
      (hoursByLocation.get(locationId) ? 0 : pool.byLocation.get(locationId) ?? 0)
    : pool.total

  const lines = buildClassLines({
    sessions: shownSessions,
    bookings,
    grants,
    currency,
    wageProfileByTeacher,
    payRateByTeacher,
    runningCostPerHour: rates.perHour,
  })

  const report = buildProfitPerClassReport({
    lines,
    currency,
    runningCosts: {
      total: shownCostTotal,
      unshared: locationId ? (hoursByLocation.get(locationId) ? 0 : pool.byLocation.get(locationId) ?? 0) : rates.unshared,
      anythingEntered: pool.anythingEntered,
    },
  })
  return { ...report, range: { from, to }, accountingOn }
}
