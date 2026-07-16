import { isAttendedBookingStatus } from "./attendance"
import {
  isReportableNonRefundableCancellation,
  nonRefundableCancellationRevenueKept,
} from "./non-refundable-cancellations"
import { resolveBookingRevenue } from "./revenue"
import { ratioPercentage, roundCurrency, roundTo } from "./metrics"
import {
  type RevenueRefundMode,
  resolveStoreOrderRevenue,
  storeRevenueDate,
  type StoreRevenueOrderLike,
} from "./store-revenue"
import {
  standalonePaymentDate,
  standalonePaymentRevenueSlices,
  type StandaloneReportPayment,
} from "./standalone-payments"
import { convertReportCurrency } from "./currency-conversion"
import { getDatePartsInTimeZone } from "../timezone"

type SeriesBookingLike = {
  status: string
  clientId: string
  paidAmount: number | null
  currency?: string | null
  payment?: {
    status?: string | null
    refundedAmount?: number | null
    currency?: string | null
  } | null
  classSession: {
    startTime: Date
    classType: {
      price: number | null
    }
  }
}

type SeriesClassSessionLike = {
  startTime: Date
  capacity: number
  bookings: Array<{
    status: string
    clientId?: string
    paidAmount?: number | null
  }>
}

type SeriesClientLike = {
  createdAt: Date
}

type SeriesLateCancellationLike = {
  clientId: string
  cancellationReason: string | null
  paidAmount: number | null
  classSession: {
    startTime: Date
    capacity: number
  }
  payment: {
    refundedAmount: number | null
  } | null
}

export type StudioReportSeriesPoint = {
  date: string
  revenue: number
  bookings: number
  classes: number
  attendance: number
  fillRate: number
  uniqueClients: number
  newClients: number
  lateCancellationCount: number
  lateCancellationRevenueKept: number
}

function shiftDateOnly(value: string, days: number) {
  const [year, month, day] = value.split("-").map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, day + days, 12))
  return shifted.toISOString().slice(0, 10)
}

function toKey(value: Date, timeZone: string) {
  return getDatePartsInTimeZone(value, timeZone).date
}

function createSeriesPoint(date: string): StudioReportSeriesPoint {
  return {
    date,
    revenue: 0,
    bookings: 0,
    classes: 0,
    attendance: 0,
    fillRate: 0,
    uniqueClients: 0,
    newClients: 0,
    lateCancellationCount: 0,
    lateCancellationRevenueKept: 0,
  }
}

function resolveReportedBookingRevenue(booking: SeriesBookingLike, refundMode: RevenueRefundMode) {
  if (booking.payment) return 0
  const gross = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price, booking.payment)
  if (refundMode === "gross") return gross
  return gross
}

export function buildStudioReportSeries(args: {
  bookings: SeriesBookingLike[]
  storeOrders?: StoreRevenueOrderLike[]
  standalonePayments?: StandaloneReportPayment[]
  classSessions: SeriesClassSessionLike[]
  studioClients: SeriesClientLike[]
  cancelledBookingsInPeriod: SeriesLateCancellationLike[]
  startDate: Date
  reportEndDate: Date
  refundMode?: RevenueRefundMode
  displayCurrency?: string
  locationId?: string
  timeZone?: string
}) {
  const { bookings, storeOrders = [], standalonePayments = [], classSessions, studioClients, cancelledBookingsInPeriod, startDate, reportEndDate, refundMode = "net", displayCurrency, locationId, timeZone = "UTC" } = args
  const map = new Map<string, StudioReportSeriesPoint>()
  const uniqueClientsByDate = new Map<string, Set<string>>()
  const attendanceByDate = new Map<string, { attendance: number; capacity: number }>()

  const startKey = toKey(startDate, timeZone)
  const endKey = toKey(reportEndDate, timeZone)
  let key = startKey
  while (key < endKey) {
    map.set(key, createSeriesPoint(key))
    key = shiftDateOnly(key, 1)
  }

  const ensurePoint = (date: Date) => {
    const dateKey = toKey(date, timeZone)
    const existing = map.get(dateKey)
    if (existing) return existing
    const next = createSeriesPoint(dateKey)
    map.set(dateKey, next)
    return next
  }

  for (const booking of bookings) {
    const point = ensurePoint(booking.classSession.startTime)
    if (booking.status !== "CANCELLED") {
      const amount = resolveReportedBookingRevenue(booking, refundMode)
      point.revenue += displayCurrency
        ? convertReportCurrency(amount, booking.payment?.currency || booking.currency || displayCurrency, displayCurrency)
        : amount
      point.bookings += 1
      if (!uniqueClientsByDate.has(point.date)) {
        uniqueClientsByDate.set(point.date, new Set())
      }
      uniqueClientsByDate.get(point.date)?.add(booking.clientId)
    }
  }

  for (const order of storeOrders) {
    const amount = resolveStoreOrderRevenue(order, { refundMode })
    if (amount <= 0) continue
    const point = ensurePoint(storeRevenueDate(order))
    point.revenue += displayCurrency ? convertReportCurrency(amount, order.payment?.currency || displayCurrency, displayCurrency) : amount
  }

  for (const payment of standalonePayments) {
    const amount = standalonePaymentRevenueSlices(payment, refundMode, {
      locationId,
    }).reduce((sum, slice) => sum + slice.amount, 0)
    if (amount <= 0) continue
    const point = ensurePoint(standalonePaymentDate(payment))
    point.revenue += displayCurrency ? convertReportCurrency(amount, payment.currency, displayCurrency) : amount
  }

  for (const session of classSessions) {
    const point = ensurePoint(session.startTime)
    point.classes += 1
    const attendedCount = session.bookings.filter((booking) => isAttendedBookingStatus(booking.status)).length
    const attendanceEntry = attendanceByDate.get(point.date) || { attendance: 0, capacity: 0 }
    attendanceEntry.attendance += attendedCount
    attendanceEntry.capacity += session.capacity
    attendanceByDate.set(point.date, attendanceEntry)
    point.attendance += attendedCount
  }

  for (const client of studioClients) {
    const createdAtKey = toKey(client.createdAt, timeZone)
    if (createdAtKey < startKey || createdAtKey >= endKey) continue
    const point = ensurePoint(client.createdAt)
    point.newClients += 1
  }

  for (const booking of cancelledBookingsInPeriod) {
    if (!isReportableNonRefundableCancellation(booking)) {
      continue
    }
    const point = ensurePoint(booking.classSession.startTime)
    point.lateCancellationCount += 1
    point.lateCancellationRevenueKept += nonRefundableCancellationRevenueKept(booking)
  }

  return Array.from(map.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((point) => {
      const uniqueClients = uniqueClientsByDate.get(point.date)?.size || 0
      const attendance = attendanceByDate.get(point.date)
      return {
        ...point,
        revenue: roundCurrency(point.revenue),
        uniqueClients,
        fillRate: attendance ? ratioPercentage(attendance.attendance, attendance.capacity, 1) : 0,
        lateCancellationRevenueKept: roundCurrency(point.lateCancellationRevenueKept),
        bookings: roundTo(point.bookings, 0),
        classes: roundTo(point.classes, 0),
        attendance: roundTo(point.attendance, 0),
      }
    })
}
