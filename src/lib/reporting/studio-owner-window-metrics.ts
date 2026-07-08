import { BookingStatus } from "@prisma/client"
import { countAttendedBookings } from "./attendance"
import { ratioPercentage, roundCurrency } from "./metrics"
import { buildRevenueSummary } from "./revenue-summary"
import type { StandaloneReportPayment } from "./standalone-payments"
import type { StoreRevenueOrderLike } from "./store-revenue"

const NON_CANCELLED_STATUSES = new Set<BookingStatus>(["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"])

type BookingLike = {
  status: BookingStatus
  paidAmount: number | null
  payment?: {
    status?: string | null
    refundedAmount?: number | null
    currency?: string | null
  } | null
  classSession: {
    classType: {
      price: number
    }
  }
}

type SessionLike = {
  capacity: number
  bookings: Array<{
    status: BookingStatus
  }>
}

export function buildStudioOwnerWindowMetrics(args: {
  currentBookings: BookingLike[]
  previousBookings: BookingLike[]
  currentStoreOrders?: StoreRevenueOrderLike[]
  previousStoreOrders?: StoreRevenueOrderLike[]
  currentStandalonePayments?: StandaloneReportPayment[]
  previousStandalonePayments?: StandaloneReportPayment[]
  currentSessions: SessionLike[]
  previousSessions: SessionLike[]
  currentNewClients: number
  previousNewClients: number
  periodEnd: Date
  displayCurrency?: string
  ledgerPaymentsForRevenue?: boolean
}) {
  const {
    currentBookings,
    previousBookings,
    currentStoreOrders = [],
    previousStoreOrders = [],
    currentStandalonePayments = [],
    previousStandalonePayments = [],
    currentSessions,
    previousSessions,
    currentNewClients,
    previousNewClients,
    periodEnd,
    displayCurrency,
    ledgerPaymentsForRevenue = false,
  } = args

  const revenueSummary = buildRevenueSummary({
    bookings: ledgerPaymentsForRevenue ? [] : currentBookings,
    previousBookings: ledgerPaymentsForRevenue ? [] : previousBookings,
    monthlyBookings: [],
    storeOrders: currentStoreOrders,
    previousStoreOrders,
    standalonePayments: currentStandalonePayments,
    previousStandalonePayments,
    referenceDate: periodEnd,
    displayCurrency,
  })

  const currentBooked = currentBookings.filter((booking) => NON_CANCELLED_STATUSES.has(booking.status)).length
  const previousBooked = previousBookings.filter((booking) => NON_CANCELLED_STATUSES.has(booking.status)).length

  const currentCapacity = currentSessions.reduce((sum, session) => sum + session.capacity, 0)
  const previousCapacity = previousSessions.reduce((sum, session) => sum + session.capacity, 0)
  const currentAttended = currentSessions.reduce(
    (sum, session) => sum + countAttendedBookings(session.bookings),
    0
  )
  const previousAttended = previousSessions.reduce(
    (sum, session) => sum + countAttendedBookings(session.bookings),
    0
  )

  return {
    currentRevenue: roundCurrency(revenueSummary.total),
    previousRevenue: roundCurrency(revenueSummary.previousTotal),
    displayCurrency: revenueSummary.displayCurrency,
    currentBooked,
    previousBooked,
    currentClasses: currentSessions.length,
    previousClasses: previousSessions.length,
    currentFillRate: ratioPercentage(currentAttended, currentCapacity, 1),
    previousFillRate: ratioPercentage(previousAttended, previousCapacity, 1),
    currentNewClients,
    previousNewClients,
  }
}
