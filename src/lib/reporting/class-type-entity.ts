import {
  addCountToMonthlyBuckets,
  buildMonthlyBucketLookup,
  buildMonthlyCountBuckets,
} from "./monthly"
import { roundTo } from "./metrics"
import { resolveBookingRevenue } from "./revenue"
import { buildNonCancelledBookingAggregate } from "./booking-aggregates"
import { formatDateInTimeZone, formatTimeInTimeZone, resolveClassSessionTimeZone } from "../timezone"

export type ClassTypeEntitySessionLike = {
  startTime: Date
  timezone?: string | null
  capacity: number
  locationId: string
  teacherId: string
  teacher: {
    user: {
      firstName: string
      lastName: string
    }
  }
  location: {
    name: string
    timezone?: string | null
  }
  _count: {
    bookings: number
  }
}

export type ClassTypeEntityBookingLike = {
  status: string
  paidAmount: number | null
  classSession: {
    startTime: Date
    location: {
      name: string
    }
  }
}

function resolveClassTypeBookingRevenue(paidAmount: number | null, classPrice: number) {
  return paidAmount !== null && paidAmount > 0
    ? resolveBookingRevenue(paidAmount, classPrice)
    : resolveBookingRevenue(null, classPrice)
}

export function buildClassTypeEntityStats(params: {
  classSessions: ClassTypeEntitySessionLike[]
  bookings: ClassTypeEntityBookingLike[]
  classPrice: number
  endDate: Date
}) {
  const { classSessions, bookings, classPrice, endDate } = params
  const { nonCancelledBookings, totalRevenue } = buildNonCancelledBookingAggregate({
    bookings,
    getStatus: (booking) => booking.status,
    getRevenue: (booking) => resolveClassTypeBookingRevenue(booking.paidAmount, classPrice),
  })

  const teacherCounts = new Map<string, number>()
  const locationBookingCounts = new Map<string, number>()
  const timeSlotCounts = new Map<string, number>()

  for (const session of classSessions) {
    const teacherName = `${session.teacher.user.firstName} ${session.teacher.user.lastName}`.trim()
    teacherCounts.set(teacherName, (teacherCounts.get(teacherName) || 0) + 1)

    const sessionTimeZone = resolveClassSessionTimeZone({
      classSessionTimeZone: session.timezone,
      locationTimeZone: session.location.timezone,
      studioTimeZone: null,
      country: null,
    })
    const slot = formatTimeInTimeZone(session.startTime, sessionTimeZone, {
      hour: "numeric",
      minute: "2-digit",
    })
    timeSlotCounts.set(slot, (timeSlotCounts.get(slot) || 0) + 1)
  }

  for (const booking of nonCancelledBookings) {
    const locationName = booking.classSession.location.name
    locationBookingCounts.set(locationName, (locationBookingCounts.get(locationName) || 0) + 1)
  }

  const monthlyBuckets = buildMonthlyCountBuckets(endDate, 6)
  const monthlyLookup = buildMonthlyBucketLookup(monthlyBuckets)
  for (const booking of nonCancelledBookings) {
    addCountToMonthlyBuckets(monthlyLookup, new Date(booking.classSession.startTime))
  }

  const recentClasses = classSessions.slice(0, 10).map((session) => {
    const sessionTimeZone = resolveClassSessionTimeZone({
      classSessionTimeZone: session.timezone,
      locationTimeZone: session.location.timezone,
      studioTimeZone: null,
      country: null,
    })
    return {
      date: `${formatDateInTimeZone(session.startTime, sessionTimeZone, {
        month: "short",
        day: "numeric",
      })} ${formatTimeInTimeZone(session.startTime, sessionTimeZone, {
        hour: "numeric",
        minute: "2-digit",
      })}`,
      teacher: `${session.teacher.user.firstName} ${session.teacher.user.lastName}`.trim(),
      location: session.location.name,
      attendance: session._count.bookings,
      capacity: session.capacity,
    }
  })

  return {
    totalBookings: bookings.length,
    totalRevenue: roundTo(totalRevenue, 2),
    avgAttendance: classSessions.length > 0 ? roundTo(nonCancelledBookings.length / classSessions.length, 2) : 0,
    avgRating: null,
    ratingDataAvailable: false,
    topTeachers: Array.from(teacherCounts.entries())
      .map(([name, classes]) => ({ name, classes, rating: null }))
      .sort((a, b) => b.classes - a.classes)
      .slice(0, 5),
    topLocations: Array.from(locationBookingCounts.entries())
      .map(([name, bookingsCount]) => ({ name, bookings: bookingsCount }))
      .sort((a, b) => b.bookings - a.bookings)
      .slice(0, 5),
    monthlyBookings: monthlyBuckets.map(({ month, count }) => ({ month, count })),
    popularTimes: Array.from(timeSlotCounts.entries())
      .map(([time, count]) => ({ time, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
    recentClasses,
  }
}
