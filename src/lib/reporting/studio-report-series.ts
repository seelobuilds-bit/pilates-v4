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
  standalonePaymentRevenue,
  type StandaloneReportPayment,
} from "./standalone-payments"
import { convertReportCurrency } from "./currency-conversion"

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

function startOfDay(value: Date) {
  const next = new Date(value)
  next.setUTCHours(0, 0, 0, 0)
  return next
}

function toKey(value: Date) {
  return startOfDay(value).toISOString().slice(0, 10)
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
  const gross = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price, booking.payment)
  if (refundMode === "gross") return gross
  if (booking.payment?.status === "REFUNDED" || booking.payment?.status === "FAILED") return 0
  return Math.max(0, gross - (booking.payment?.refundedAmount ?? 0))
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
}) {
  const { bookings, storeOrders = [], standalonePayments = [], classSessions, studioClients, cancelledBookingsInPeriod, startDate, reportEndDate, refundMode = "net", displayCurrency } = args
  const map = new Map<string, StudioReportSeriesPoint>()
  const uniqueClientsByDate = new Map<string, Set<string>>()
  const attendanceByDate = new Map<string, { attendance: number; capacity: number }>()

  const cursor = startOfDay(startDate)
  const end = startOfDay(reportEndDate)
  while (cursor < end) {
    const key = toKey(cursor)
    map.set(key, createSeriesPoint(key))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }

  const ensurePoint = (date: Date) => {
    const key = toKey(date)
    const existing = map.get(key)
    if (existing) return existing
    const next = createSeriesPoint(key)
    map.set(key, next)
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
    const amount = standalonePaymentRevenue(payment, refundMode)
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
    const createdAt = startOfDay(client.createdAt)
    if (createdAt < startOfDay(startDate) || createdAt >= startOfDay(reportEndDate)) continue
    const point = ensurePoint(createdAt)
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
