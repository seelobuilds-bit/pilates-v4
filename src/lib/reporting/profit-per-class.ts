import { convertReportCurrency } from "./currency-conversion"
import { isAttendedBookingStatus } from "./attendance"
import { normalizeCurrencyCode } from "../currency-minor-units"

// Reports > Utilisation > Profit per class (balance push, 29 Nov 2026). Which classes make money
// and which don't, in money and fill rate. Kept free of the database so the money rules can be
// checked by scripts/tests/reporting-profit-per-class-logic.ts; profit-per-class-loader.ts reads
// the rows. It is its own section with its own request, so no existing Reports figure changes.
//
// Money rules (amounts include VAT, like the rest of Reports):
// - Money in: what each place in the class was worth when the class ran.
//   - Drop-in: the price paid for that place, less any refund.
//   - Class pack, intro offer, gift or other credit bought for money: its price divided by the
//     classes it holds (a 10-class pack for €150 = €15 a class). Credits never used aren't counted.
//   - Membership: each billing period's price shared across the classes booked with it
//     (€100 a month and 5 classes booked that month = €20 each).
//   - A cancellation credit (given back when someone cancels a drop-in in time) carries the
//     original drop-in price to the class it is used for.
//   - Free places, staff top-ups and refunded payments count as €0.
//   - A cancelled booking only counts when the studio kept the money (a late cancel). When a
//     cancellation credit was given for it, its money moves with that credit instead.
//   - Older "buy a pack and book" checkouts linked the whole pack payment to the first class;
//     that class counts as one credit from the pack, not the pack price.
// - Instructor pay, per class: their pay in Accounting > Wages when they have one (per class, or
//   hourly x class length, plus employer costs); otherwise the pay rate on their instructor page
//   (per class, per hour, per person who came, or a percentage of the money in).
//   Salaried staff count in running costs instead.
// - Running costs: what is entered in Accounting for the dates in the report: regular costs
//   (rent and so on) spread evenly by day, one-off costs on the day paid, salaried staff and hours
//   not spent teaching, and loan or finance repayments (Reformer finance). Wages entered as costs
//   are left out, so instructor pay isn't counted twice, and so are tax payments (VAT is already
//   inside the money in). Costs for one location are shared across that location's class
//   hours; costs for the whole studio across every location's class hours.

export const EXCLUDED_RUNNING_COST_CATEGORIES = new Set(["WAGES", "TAX"])

/** How each grant kind is valued. Memberships share their price across the classes booked. */
export type CreditGrantKind = "PACK" | "MEMBERSHIP" | "GIFT" | "IMPORT" | "MANUAL" | "REFUND" | "LEGACY" | string

export type ProfitCreditGrant = {
  id: string
  kind: CreditGrantKind
  status: string
  totalCredits: number
  /** Price paid for this grant, in major units (euro, not cents). */
  amountPaid: number | null
  currency: string | null
  /** Share of the grant's payment the studio kept after refunds, 0..1. 1 when there's no payment. */
  keptShare: number
  /** Membership grants: classes booked with it over its whole life (net of cancellations). */
  classesBookedWithIt?: number
  /** Cancellation credits: the drop-in price of the place it replaced, in major units. */
  replacedPlaceValue?: { amount: number; currency: string } | null
}

export type ProfitBooking = {
  id: string
  classSessionId: string
  status: string
  /** Exact cash for this place in minor units, when the app recorded it. */
  cashPaidAmountMinor: number | null
  /** Older field: cash for this place in major units. */
  paidAmount: number | null
  payment: { currency: string; status: string; keptShare: number } | null
  /** Succeeded refunds tied to this booking, minor units of the payment currency. */
  bookingRefundedMinor: number
  /** Credits this booking used, net of credits given back, per grant. */
  creditUses: Array<{ grantId: string; credits: number }>
  /** A cancellation credit was given for this booking (so its money moved to that credit). */
  cancellationCreditIssued: boolean
  /**
   * Older pack-and-book checkout: no exact seat cash, and the payment bought credits. Its
   * paidAmount holds pack money, so the booking's cash counts as nothing (the loader counts one
   * credit from that pack instead when the booking spent none).
   */
  legacyBenefitPayment?: boolean
}

export type ProfitSession = {
  id: string
  startTime: Date
  endTime: Date
  capacity: number
  timeZone: string
  classTypeId: string
  classTypeName: string
  classTypeDurationMinutes: number | null
  teacherId: string
  teacherName: string
  locationId: string
  locationName: string
}

export type ProfitWageProfile = {
  teacherId: string | null
  locationId: string | null
  payType: "HOURLY" | "PER_CLASS" | "SALARY" | string
  hourlyRateMinor: number | null
  perClassRateMinor: number | null
  annualSalaryMinor: number | null
  employerCostPercent: number
  countClassesAsHours: boolean
  currency: string
  /** YYYY-MM-DD, inclusive */
  startDate: string | null
  endDate: string | null
  isActive: boolean
  /** Hours worked outside classes on days inside the report, entered on the Wages tab. */
  otherHoursInRange: number
}

export type ProfitTeacherPayRate = {
  teacherId: string
  type: "PER_CLASS" | "PER_HOUR" | "PER_STUDENT" | "PERCENTAGE" | string
  rate: number
  /** { classTypeId: rate } */
  classTypeRates: Record<string, number> | null
}

export type ProfitRegularCost = {
  category: string
  amountMinor: number
  currency: string
  frequency: string
  startDate: string
  endDate: string | null
  isActive: boolean
  locationId: string | null
}

export type ProfitPaidCost = {
  category: string
  amountMinor: number
  currency: string
  date: string
  recurringCostId: string | null
  locationId: string | null
}

const DAY_MS = 86_400_000

function round2(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function positive(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0
}

function convert(amount: number, from: string | null | undefined, to: string) {
  return convertReportCurrency(amount, from || to, to)
}

// ---------------------------------------------------------------------------------------------
// Money in

/**
 * Share of a payment kept after refunds that aren't tied to one booking, 0..1 (amounts in the
 * same unit). Refunds tied to a booking come off that booking alone (bookingCashValue), so they
 * are taken out of the payment first: one place refunded from a two-place checkout leaves the
 * other place whole.
 */
export function keptShareOfPayment(input: { amount: number; status: string; refundedAmount: number; bookingTiedRefundedAmount?: number }) {
  if (input.status === "REFUNDED") return 0
  if (input.status !== "SUCCEEDED" && input.status !== "PARTIALLY_REFUNDED") return 0
  const amount = positive(input.amount)
  if (amount <= 0) return 1
  const tied = Math.min(amount, positive(input.bookingTiedRefundedAmount))
  const base = amount - tied
  if (base <= 0) return 0
  const untied = Math.max(0, positive(input.refundedAmount) - tied)
  return Math.min(1, Math.max(0, (base - untied) / base))
}

/** What one credit from a grant is worth, in the grant's currency (major units). */
export function creditUnitValue(grant: ProfitCreditGrant): number {
  if (grant.status === "REFUNDED" || grant.status === "VOID") return 0
  if (grant.kind === "REFUND") {
    // A cancellation credit carries the drop-in price it replaced.
    return positive(grant.replacedPlaceValue?.amount) * Math.min(1, Math.max(0, grant.keptShare))
  }
  const price = positive(grant.amountPaid) * Math.min(1, Math.max(0, grant.keptShare))
  if (price <= 0) return 0
  if (grant.kind === "MEMBERSHIP") {
    const booked = positive(grant.classesBookedWithIt)
    return booked > 0 ? price / booked : 0
  }
  const credits = positive(grant.totalCredits)
  return credits > 0 ? price / credits : 0
}

export function grantValueCurrency(grant: ProfitCreditGrant, fallback: string) {
  if (grant.kind === "REFUND" && grant.replacedPlaceValue?.currency) return grant.replacedPlaceValue.currency
  return grant.currency || fallback
}

/** The cash a booking paid for its own place, after refunds, in the payment currency (major units). */
export function bookingCashValue(
  booking: Pick<ProfitBooking, "cashPaidAmountMinor" | "paidAmount" | "payment" | "bookingRefundedMinor" | "legacyBenefitPayment">
) {
  if (!booking.payment || booking.legacyBenefitPayment) return 0
  const gross =
    booking.cashPaidAmountMinor !== null && booking.cashPaidAmountMinor !== undefined
      ? positive(booking.cashPaidAmountMinor) / 100
      : positive(booking.paidAmount)
  if (gross <= 0) return 0
  if (booking.bookingRefundedMinor > 0) return Math.max(0, gross - booking.bookingRefundedMinor / 100)
  return gross * Math.min(1, Math.max(0, booking.payment.keptShare))
}

/**
 * Money in for one booking, in `currency`. Cancelled bookings count only what the studio kept:
 * credits still spent on it, or a drop-in with no refund and no cancellation credit.
 */
export function bookingMoneyIn(
  booking: ProfitBooking,
  grants: ReadonlyMap<string, ProfitCreditGrant>,
  currency: string
): number {
  // Cancelled in time and given a cancellation credit: the money moved to that credit.
  if (booking.status === "CANCELLED" && booking.cancellationCreditIssued) return 0
  let total = 0
  for (const use of booking.creditUses) {
    if (use.credits <= 0) continue
    const grant = grants.get(use.grantId)
    if (!grant) continue
    total += convert(use.credits * creditUnitValue(grant), grantValueCurrency(grant, currency), currency)
  }
  total += convert(bookingCashValue(booking), booking.payment?.currency, currency)
  return total
}

// ---------------------------------------------------------------------------------------------
// Instructor pay

export type InstructorPaySource = "wages" | "pay_rate" | "none"

export function classLengthHours(session: Pick<ProfitSession, "startTime" | "endTime" | "classTypeDurationMinutes">) {
  const ms = session.endTime.getTime() - session.startTime.getTime()
  if (Number.isFinite(ms) && ms > 0 && ms <= DAY_MS) return ms / 3_600_000
  const minutes = session.classTypeDurationMinutes
  return minutes && minutes > 0 ? minutes / 60 : 1
}

export function wageProfileCoversDate(profile: Pick<ProfitWageProfile, "startDate" | "endDate" | "isActive">, date: string) {
  if (!profile.isActive && !profile.endDate) return false
  return (!profile.startDate || date >= profile.startDate) && (!profile.endDate || date <= profile.endDate)
}

/**
 * What the instructor costs for one class, in `currency`. Accounting > Wages comes first; then
 * the instructor's own pay rate. TeacherPayRate has no reliable currency (older rows say USD by
 * default), so its amounts are read as the report's currency.
 */
export function instructorPayForClass(input: {
  session: ProfitSession
  localDate: string
  attended: number
  moneyIn: number
  currency: string
  wageProfile: ProfitWageProfile | null
  payRate: ProfitTeacherPayRate | null
}): { amount: number; source: InstructorPaySource } {
  const { session, wageProfile, payRate } = input
  const hours = classLengthHours(session)
  if (wageProfile && wageProfileCoversDate(wageProfile, input.localDate)) {
    let baseMinor = 0
    if (wageProfile.payType === "PER_CLASS") baseMinor = positive(wageProfile.perClassRateMinor)
    else if (wageProfile.payType === "HOURLY") baseMinor = wageProfile.countClassesAsHours ? hours * positive(wageProfile.hourlyRateMinor) : 0
    // SALARY: paid whether or not the class runs, so it sits in running costs.
    if (wageProfile.payType !== "SALARY") {
      const withEmployer = baseMinor * (1 + positive(wageProfile.employerCostPercent) / 100)
      return { amount: convert(withEmployer / 100, wageProfile.currency, input.currency), source: "wages" }
    }
    return { amount: 0, source: "wages" }
  }
  if (payRate) {
    const override = payRate.classTypeRates?.[session.classTypeId]
    const rate = positive(typeof override === "number" ? override : payRate.rate)
    switch (payRate.type) {
      case "PER_HOUR":
        return { amount: rate * hours, source: "pay_rate" }
      case "PER_STUDENT":
        return { amount: rate * Math.max(0, input.attended), source: "pay_rate" }
      case "PERCENTAGE":
        return { amount: (Math.max(0, input.moneyIn) * rate) / 100, source: "pay_rate" }
      default:
        return { amount: rate, source: "pay_rate" }
    }
  }
  return { amount: 0, source: "none" }
}

// ---------------------------------------------------------------------------------------------
// Running costs

/** Days from `from` to `to` inclusive (YYYY-MM-DD); 0 when the range is empty. */
export function daysInclusive(from: string, to: string) {
  if (to < from) return 0
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1
}

const COST_PER_DAY_FACTOR: Record<string, number> = {
  WEEKLY: 1 / 7,
  FORTNIGHTLY: 1 / 14,
  FOUR_WEEKLY: 1 / 28,
  MONTHLY: 12 / 365,
  QUARTERLY: 4 / 365,
  YEARLY: 1 / 365,
}

/** A regular cost's share of the days `from`..`to`, in its own currency (minor units). */
export function regularCostForDays(cost: ProfitRegularCost, from: string, to: string) {
  if (!cost.isActive && !cost.endDate) return 0
  const begin = cost.startDate > from ? cost.startDate : from
  const end = cost.endDate && cost.endDate < to ? cost.endDate : to
  const days = daysInclusive(begin, end)
  if (days <= 0) return 0
  return positive(cost.amountMinor) * (COST_PER_DAY_FACTOR[cost.frequency] ?? COST_PER_DAY_FACTOR.MONTHLY) * days
}

/** Staff costs that don't follow classes: salaries by day and hours worked outside classes. Minor units. */
export function staffRunningCostForDays(profile: ProfitWageProfile, from: string, to: string) {
  const employer = 1 + positive(profile.employerCostPercent) / 100
  let minor = 0
  if (profile.payType === "SALARY" && positive(profile.annualSalaryMinor) > 0) {
    if (profile.isActive || profile.endDate) {
      const begin = profile.startDate && profile.startDate > from ? profile.startDate : from
      const end = profile.endDate && profile.endDate < to ? profile.endDate : to
      minor += (positive(profile.annualSalaryMinor) / 365) * daysInclusive(begin, end)
    }
  } else if (positive(profile.hourlyRateMinor) > 0) {
    minor += positive(profile.otherHoursInRange) * positive(profile.hourlyRateMinor)
  }
  return minor * employer
}

export type RunningCostPool = {
  /** Costs for the whole studio, in the report currency. */
  studioWide: number
  /** Costs tied to one location, in the report currency. */
  byLocation: Map<string, number>
  total: number
  /** Something was entered in Accounting (costs or staff), even if nothing fell in these dates. */
  anythingEntered: boolean
}

export function buildRunningCostPool(input: {
  from: string
  to: string
  currency: string
  regularCosts: readonly ProfitRegularCost[]
  paidCosts: readonly ProfitPaidCost[]
  wageProfiles: readonly ProfitWageProfile[]
}): RunningCostPool {
  const byLocation = new Map<string, number>()
  let studioWide = 0
  const add = (locationId: string | null, minor: number, currency: string) => {
    if (!(minor > 0)) return
    const amount = convert(minor / 100, currency, input.currency)
    if (locationId) byLocation.set(locationId, (byLocation.get(locationId) ?? 0) + amount)
    else studioWide += amount
  }
  for (const cost of input.regularCosts) {
    if (EXCLUDED_RUNNING_COST_CATEGORIES.has(cost.category)) continue
    add(cost.locationId, regularCostForDays(cost, input.from, input.to), cost.currency)
  }
  for (const cost of input.paidCosts) {
    // A paid cost linked to a regular cost is that cost's payment, already spread by day above.
    if (cost.recurringCostId) continue
    if (EXCLUDED_RUNNING_COST_CATEGORIES.has(cost.category)) continue
    if (cost.date < input.from || cost.date > input.to) continue
    add(cost.locationId, cost.amountMinor, cost.currency)
  }
  for (const profile of input.wageProfiles) {
    add(profile.locationId, staffRunningCostForDays(profile, input.from, input.to), profile.currency)
  }
  const total = studioWide + [...byLocation.values()].reduce((sum, value) => sum + value, 0)
  return {
    studioWide,
    byLocation,
    total,
    anythingEntered: input.regularCosts.length > 0 || input.paidCosts.length > 0 || input.wageProfiles.length > 0,
  }
}

/**
 * Running cost per class hour: studio-wide costs over every location's class hours, plus each
 * location's own costs over its own class hours. Costs for a location with no classes in the
 * dates can't be shared out and are returned as `unshared`.
 */
export function runningCostRates(pool: RunningCostPool, hoursByLocation: ReadonlyMap<string, number>) {
  const totalHours = [...hoursByLocation.values()].reduce((sum, hours) => sum + hours, 0)
  const studioRate = totalHours > 0 ? pool.studioWide / totalHours : 0
  const locationRate = new Map<string, number>()
  let unshared = totalHours > 0 ? 0 : pool.studioWide
  for (const [locationId, amount] of pool.byLocation) {
    const hours = hoursByLocation.get(locationId) ?? 0
    if (hours > 0) locationRate.set(locationId, amount / hours)
    else unshared += amount
  }
  return {
    perHour: (locationId: string) => studioRate + (locationRate.get(locationId) ?? 0),
    unshared,
  }
}

// ---------------------------------------------------------------------------------------------
// Rows

export type ProfitClassLine = {
  sessionId: string
  startTime: string
  localDate: string
  /** "Mon" */
  weekday: string
  /** 0 = Monday */
  weekdayIndex: number
  /** "07:00" */
  time: string
  classTypeId: string
  classTypeName: string
  teacherId: string
  teacherName: string
  locationId: string
  locationName: string
  capacity: number
  attended: number
  fillPercent: number
  moneyIn: number
  instructorCost: number
  instructorPaySource: InstructorPaySource
  runningCost: number
  profit: number
}

export type ProfitGroupRow = {
  key: string
  label: string
  /** Extra words under the label (for single classes: instructor and location). */
  detail?: string
  classes: number
  fillPercent: number
  moneyIn: number
  instructorCost: number
  runningCost: number
  profit: number
  /** Profit as a percentage of money in; null when no money came in. */
  marginPercent: number | null
  isLoss: boolean
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

const localFormatters = new Map<string, Intl.DateTimeFormat>()
function localParts(moment: Date, timeZone: string) {
  let formatter = localFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hourCycle: "h23",
    })
    localFormatters.set(timeZone, formatter)
  }
  const parts = formatter.formatToParts(moment)
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? ""
  const weekday = read("weekday").slice(0, 3)
  return {
    date: `${read("year")}-${read("month")}-${read("day")}`,
    time: `${read("hour")}:${read("minute")}`,
    weekday,
    weekdayIndex: Math.max(0, WEEKDAYS.indexOf(weekday)),
  }
}

export function localDayOf(moment: Date, timeZone: string) {
  return localParts(moment, timeZone).date
}

export function buildClassLines(input: {
  sessions: readonly ProfitSession[]
  bookings: readonly ProfitBooking[]
  grants: ReadonlyMap<string, ProfitCreditGrant>
  currency: string
  wageProfileByTeacher: ReadonlyMap<string, ProfitWageProfile>
  payRateByTeacher: ReadonlyMap<string, ProfitTeacherPayRate>
  /** Running cost per class hour at a location, in the report currency. */
  runningCostPerHour: (locationId: string) => number
}): ProfitClassLine[] {
  const bookingsBySession = new Map<string, ProfitBooking[]>()
  for (const booking of input.bookings) {
    const list = bookingsBySession.get(booking.classSessionId)
    if (list) list.push(booking)
    else bookingsBySession.set(booking.classSessionId, [booking])
  }
  return input.sessions.map((session) => {
    const bookings = bookingsBySession.get(session.id) ?? []
    const attended = bookings.filter((booking) => isAttendedBookingStatus(booking.status)).length
    const moneyIn = bookings.reduce((sum, booking) => sum + bookingMoneyIn(booking, input.grants, input.currency), 0)
    const local = localParts(session.startTime, session.timeZone)
    const pay = instructorPayForClass({
      session,
      localDate: local.date,
      attended,
      moneyIn,
      currency: input.currency,
      wageProfile: input.wageProfileByTeacher.get(session.teacherId) ?? null,
      payRate: input.payRateByTeacher.get(session.teacherId) ?? null,
    })
    const runningCost = input.runningCostPerHour(session.locationId) * classLengthHours(session)
    return {
      sessionId: session.id,
      startTime: session.startTime.toISOString(),
      localDate: local.date,
      weekday: local.weekday,
      weekdayIndex: local.weekdayIndex,
      time: local.time,
      classTypeId: session.classTypeId,
      classTypeName: session.classTypeName,
      teacherId: session.teacherId,
      teacherName: session.teacherName,
      locationId: session.locationId,
      locationName: session.locationName,
      capacity: session.capacity,
      attended,
      fillPercent: session.capacity > 0 ? Math.min(100, (attended / session.capacity) * 100) : 0,
      moneyIn,
      instructorCost: pay.amount,
      instructorPaySource: pay.source,
      runningCost,
      profit: moneyIn - pay.amount - runningCost,
    }
  })
}

function toRow(key: string, label: string, lines: readonly ProfitClassLine[], detail?: string): ProfitGroupRow {
  const moneyIn = lines.reduce((sum, line) => sum + line.moneyIn, 0)
  const instructorCost = lines.reduce((sum, line) => sum + line.instructorCost, 0)
  const runningCost = lines.reduce((sum, line) => sum + line.runningCost, 0)
  const profit = moneyIn - instructorCost - runningCost
  const fill = lines.length > 0 ? lines.reduce((sum, line) => sum + line.fillPercent, 0) / lines.length : 0
  const roundedProfit = round2(profit)
  return {
    key,
    label,
    ...(detail ? { detail } : {}),
    classes: lines.length,
    fillPercent: Math.round(fill),
    moneyIn: round2(moneyIn),
    instructorCost: round2(instructorCost),
    runningCost: round2(runningCost),
    profit: roundedProfit,
    marginPercent: moneyIn > 0 ? Math.round((profit / moneyIn) * 100) : null,
    isLoss: roundedProfit < 0,
  }
}

/** Weakest first: lowest profit, then lowest fill, then name. */
export function sortWeakestFirst(rows: ProfitGroupRow[]) {
  return rows.sort((a, b) => a.profit - b.profit || a.fillPercent - b.fillPercent || a.label.localeCompare(b.label))
}

export function groupLines(lines: readonly ProfitClassLine[], keyOf: (line: ProfitClassLine) => { key: string; label: string }) {
  const groups = new Map<string, { label: string; lines: ProfitClassLine[] }>()
  for (const line of lines) {
    const { key, label } = keyOf(line)
    const group = groups.get(key)
    if (group) group.lines.push(line)
    else groups.set(key, { label, lines: [line] })
  }
  return sortWeakestFirst([...groups.entries()].map(([key, group]) => toRow(key, group.label, group.lines)))
}

export type ProfitPerClassReport = {
  currency: string
  totals: ProfitGroupRow
  byClassType: ProfitGroupRow[]
  bySlot: ProfitGroupRow[]
  byInstructor: ProfitGroupRow[]
  byLocation: ProfitGroupRow[]
  /** Single classes, weakest first (at most `classLimit`). */
  classes: ProfitGroupRow[]
  classCount: number
  runningCosts: { total: number; unshared: number; anythingEntered: boolean }
  /** Instructors who taught in the dates and have no pay set anywhere. */
  instructorsWithoutPay: Array<{ teacherId: string; name: string; classes: number }>
}

const DAY_LABEL = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

export function buildProfitPerClassReport(input: {
  lines: readonly ProfitClassLine[]
  currency: string
  runningCosts: { total: number; unshared: number; anythingEntered: boolean }
  classLimit?: number
}): ProfitPerClassReport {
  const { lines } = input
  const classLimit = input.classLimit ?? 100
  const withoutPay = new Map<string, { teacherId: string; name: string; classes: number }>()
  for (const line of lines) {
    if (line.instructorPaySource !== "none") continue
    const entry = withoutPay.get(line.teacherId) ?? { teacherId: line.teacherId, name: line.teacherName, classes: 0 }
    entry.classes += 1
    withoutPay.set(line.teacherId, entry)
  }
  const classes = sortWeakestFirst(
    lines.map((line) =>
      toRow(
        line.sessionId,
        `${line.classTypeName} · ${DAY_LABEL.format(new Date(`${line.localDate}T12:00:00Z`))}, ${line.time}`,
        [line],
        `${line.teacherName} · ${line.locationName}`
      )
    )
  ).slice(0, classLimit)

  return {
    currency: normalizeCurrencyCode(input.currency),
    totals: toRow("all", "All classes", lines),
    byClassType: groupLines(lines, (line) => ({ key: line.classTypeId, label: line.classTypeName })),
    bySlot: groupLines(lines, (line) => ({ key: `${line.weekdayIndex}-${line.time}`, label: `${line.weekday} ${line.time}` })),
    byInstructor: groupLines(lines, (line) => ({ key: line.teacherId, label: line.teacherName })),
    byLocation: groupLines(lines, (line) => ({ key: line.locationId, label: line.locationName })),
    classes,
    classCount: lines.length,
    runningCosts: {
      total: round2(input.runningCosts.total),
      unshared: round2(input.runningCosts.unshared),
      anythingEntered: input.runningCosts.anythingEntered,
    },
    instructorsWithoutPay: [...withoutPay.values()].sort((a, b) => b.classes - a.classes || a.name.localeCompare(b.name)),
  }
}
