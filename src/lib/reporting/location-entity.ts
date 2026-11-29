import {
  addRevenueToMonthlyBuckets,
  buildMonthlyBucketLookup,
  buildMonthlyRevenueBuckets,
} from "./monthly"
import { roundTo } from "./metrics"
import { resolveBookingRevenue } from "./revenue"
import { buildNonCancelledBookingAggregate } from "./booking-aggregates"
import { convertReportCurrency, roundReportCurrency } from "./currency-conversion"
import {
  standalonePaymentDate,
  standalonePaymentRevenue,
  type StandaloneReportPayment,
} from "./standalone-payments"
import { getDatePartsInTimeZone, resolveClassSessionTimeZone } from "../timezone"
import { formatLocalDateTime } from "../date-locale"

export type LocationEntitySessionLike = {
  startTime: Date
  timezone?: string | null
  teacher: {
    user: {
      firstName: string
      lastName: string
    }
  }
}

export type LocationEntityBookingLike = {
  clientId: string
  status: string
  paidAmount: number | null
  createdAt: Date
  client: {
    firstName: string
    lastName: string
    isActive: boolean
  }
  classSession: {
    startTime: Date
    timezone?: string | null
    classType: {
      name: string
      price: number
    }
  }
  payment?: {
    status?: string | null
    currency: string
  } | null
}

export function buildLocationEntityStats(params: {
  classSessions: LocationEntitySessionLike[]
  bookings: LocationEntityBookingLike[]
  standalonePayments?: StandaloneReportPayment[]
  endDate: Date
  displayCurrency?: string
  locationTimeZone?: string | null
}) {
  const { classSessions, bookings, standalonePayments = [], endDate, displayCurrency = "usd", locationTimeZone } = params
  const { nonCancelledBookings } = buildNonCancelledBookingAggregate({
    bookings,
    getStatus: (booking) => booking.status,
    getRevenue: (booking) => resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price, booking.payment),
  })

  const bookingRevenue = nonCancelledBookings.reduce((sum, booking) => {
    const amount = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price, booking.payment)
    return sum + convertReportCurrency(amount, booking.payment?.currency || displayCurrency, displayCurrency)
  }, 0)

  const standaloneRevenue = standalonePayments.reduce((sum, payment) => {
    const amount = standalonePaymentRevenue(payment, "net")
    return sum + convertReportCurrency(amount, payment.currency, displayCurrency)
  }, 0)

  const activeClientIds = new Set(
    nonCancelledBookings.filter((booking) => booking.client.isActive).map((booking) => booking.clientId)
  )

  const classCounts = new Map<string, number>()
  const teacherCounts = new Map<string, number>()
  const bookingsByDayMap = new Map<string, number>([
    ["Mon", 0],
    ["Tue", 0],
    ["Wed", 0],
    ["Thu", 0],
    ["Fri", 0],
    ["Sat", 0],
    ["Sun", 0],
  ])

  for (const booking of nonCancelledBookings) {
    const className = booking.classSession.classType.name
    classCounts.set(className, (classCounts.get(className) || 0) + 1)

    const sessionTimeZone = resolveClassSessionTimeZone({
      classSessionTimeZone: booking.classSession.timezone,
      locationTimeZone,
      studioTimeZone: null,
      country: null,
    })
    const dayKey = getDatePartsInTimeZone(booking.classSession.startTime, sessionTimeZone).weekdayShort
    bookingsByDayMap.set(dayKey, (bookingsByDayMap.get(dayKey) || 0) + 1)
  }

  for (const session of classSessions) {
    const teacherName = `${session.teacher.user.firstName} ${session.teacher.user.lastName}`.trim()
    teacherCounts.set(teacherName, (teacherCounts.get(teacherName) || 0) + 1)
  }

  const monthlyBuckets = buildMonthlyRevenueBuckets(endDate, 6)
  const monthlyLookup = buildMonthlyBucketLookup(monthlyBuckets)
  for (const booking of nonCancelledBookings) {
    const date = new Date(booking.classSession.startTime)
    const amount = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price, booking.payment)
    addRevenueToMonthlyBuckets(
      monthlyLookup,
      date,
      convertReportCurrency(amount, booking.payment?.currency || displayCurrency, displayCurrency)
    )
  }

  for (const payment of standalonePayments) {
    const amount = standalonePaymentRevenue(payment, "net")
    addRevenueToMonthlyBuckets(
      monthlyLookup,
      standalonePaymentDate(payment),
      convertReportCurrency(amount, payment.currency, displayCurrency)
    )
  }

  return {
    currency: displayCurrency,
    totalBookings: nonCancelledBookings.length,
    totalRevenue: roundReportCurrency(bookingRevenue + standaloneRevenue),
    activeClients: activeClientIds.size,
    avgClassSize: classSessions.length > 0 ? roundTo(nonCancelledBookings.length / classSessions.length, 2) : 0,
    topClasses: Array.from(classCounts.entries())
      .map(([name, bookingsCount]) => ({ name, bookings: bookingsCount }))
      .sort((a, b) => b.bookings - a.bookings)
      .slice(0, 5),
    topTeachers: Array.from(teacherCounts.entries())
      .map(([name, classes]) => ({ name, classes, rating: null }))
      .sort((a, b) => b.classes - a.classes)
      .slice(0, 5),
    ratingDataAvailable: false,
    recentBookings: nonCancelledBookings.slice(0, 10).map((booking) => ({
      clientName: `${booking.client.firstName} ${booking.client.lastName}`.trim(),
      className: booking.classSession.classType.name,
      date: formatLocalDateTime(new Date(booking.createdAt), {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
    })),
    bookingsByDay: Array.from(bookingsByDayMap.entries()).map(([day, count]) => ({ day, count })),
    monthlyRevenue: monthlyBuckets.map(({ month, revenue }) => ({
      month,
      revenue: roundTo(revenue, 2),
    })),
  }
}
