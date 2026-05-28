import {
  addRevenueToMonthlyBuckets,
  buildMonthlyBucketLookup,
  buildMonthlyRevenueBuckets,
} from "./monthly"
import { resolveBookingRevenue } from "./revenue"
import {
  type RevenueRefundMode,
  resolveStoreOrderRevenue,
  storeRevenueDate,
  storeSourceName,
  type StoreRevenueOrderLike,
} from "./store-revenue"
import {
  standalonePaymentDate,
  standalonePaymentLabel,
  standalonePaymentRevenue,
  type StandaloneReportPayment,
} from "./standalone-payments"

type RevenueBookingLike = {
  status: string
  paidAmount: number | null
  payment?: {
    status?: string | null
    refundedAmount?: number | null
  } | null
  classSession: {
    startTime?: Date
    classType: {
      name?: string
      price: number | null
    }
    location?: {
      name: string
    }
  }
}

type RevenueSummary = {
  total: number
  previousTotal: number
  byLocation: Array<{ name: string; amount: number }>
  byClassType: Array<{ name: string; amount: number }>
  monthly: Array<{ month: string; amount: number; target: number }>
}

function resolveReportedBookingRevenue(booking: RevenueBookingLike, refundMode: RevenueRefundMode) {
  const gross = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price)
  if (refundMode === "gross") return gross
  if (booking.payment?.status === "REFUNDED" || booking.payment?.status === "FAILED") return 0

  const refunded = booking.payment?.refundedAmount ?? 0
  return Math.max(0, gross - refunded)
}

export function buildRevenueSummary({
  bookings,
  previousBookings,
  monthlyBookings,
  storeOrders = [],
  previousStoreOrders = [],
  monthlyStoreOrders = [],
  standalonePayments = [],
  previousStandalonePayments = [],
  monthlyStandalonePayments = [],
  referenceDate = new Date(),
  refundMode = "net",
}: {
  bookings: RevenueBookingLike[]
  previousBookings: RevenueBookingLike[]
  monthlyBookings: RevenueBookingLike[]
  storeOrders?: StoreRevenueOrderLike[]
  previousStoreOrders?: StoreRevenueOrderLike[]
  monthlyStoreOrders?: StoreRevenueOrderLike[]
  standalonePayments?: StandaloneReportPayment[]
  previousStandalonePayments?: StandaloneReportPayment[]
  monthlyStandalonePayments?: StandaloneReportPayment[]
  referenceDate?: Date
  refundMode?: RevenueRefundMode
}): RevenueSummary {
  const revenueByLocation: Record<string, number> = {}
  const revenueByClassType: Record<string, number> = {}
  let totalRevenue = 0

  for (const booking of bookings) {
    if (booking.status === "CANCELLED") continue
    const amount = resolveReportedBookingRevenue(booking, refundMode)
    totalRevenue += amount

    const locationName = booking.classSession.location?.name
    if (locationName) {
      revenueByLocation[locationName] = (revenueByLocation[locationName] || 0) + amount
    }

    const className = booking.classSession.classType.name
    if (className) {
      revenueByClassType[className] = (revenueByClassType[className] || 0) + amount
    }
  }

  for (const order of storeOrders) {
    const amount = resolveStoreOrderRevenue(order, { refundMode })
    if (amount <= 0) continue
    totalRevenue += amount

    const sourceName = storeSourceName(order)
    revenueByClassType[sourceName] = (revenueByClassType[sourceName] || 0) + amount
    revenueByLocation["Online store"] = (revenueByLocation["Online store"] || 0) + amount
  }

  for (const payment of standalonePayments) {
    const amount = standalonePaymentRevenue(payment, refundMode)
    if (amount <= 0) continue
    totalRevenue += amount

    const sourceName = standalonePaymentLabel(payment)
    revenueByClassType[sourceName] = (revenueByClassType[sourceName] || 0) + amount
    revenueByLocation["Imported payments"] = (revenueByLocation["Imported payments"] || 0) + amount
  }

  const previousBookingRevenue = previousBookings.reduce((sum, booking) => {
    if (booking.status === "CANCELLED") return sum
    const amount = resolveReportedBookingRevenue(booking, refundMode)
    return sum + amount
  }, 0)
  const previousStoreRevenue = previousStoreOrders.reduce(
    (sum, order) => sum + resolveStoreOrderRevenue(order, { refundMode }),
    0
  )
  const previousStandaloneRevenue = previousStandalonePayments.reduce(
    (sum, payment) => sum + standalonePaymentRevenue(payment, refundMode),
    0
  )
  const previousTotalRevenue = previousBookingRevenue + previousStoreRevenue + previousStandaloneRevenue

  const monthlyRevenueBuckets = buildMonthlyRevenueBuckets(referenceDate, 6)
  const monthlyRevenueLookup = buildMonthlyBucketLookup(monthlyRevenueBuckets)

  for (const booking of monthlyBookings) {
    if (booking.status === "CANCELLED") continue
    if (!booking.classSession.startTime) continue
    const amount = resolveReportedBookingRevenue(booking, refundMode)
    addRevenueToMonthlyBuckets(monthlyRevenueLookup, new Date(booking.classSession.startTime), amount)
  }

  for (const order of monthlyStoreOrders) {
    const amount = resolveStoreOrderRevenue(order, { refundMode })
    if (amount <= 0) continue
    addRevenueToMonthlyBuckets(monthlyRevenueLookup, storeRevenueDate(order), amount)
  }

  for (const payment of monthlyStandalonePayments) {
    const amount = standalonePaymentRevenue(payment, refundMode)
    if (amount <= 0) continue
    addRevenueToMonthlyBuckets(monthlyRevenueLookup, standalonePaymentDate(payment), amount)
  }

  return {
    total: Number(totalRevenue.toFixed(2)),
    previousTotal: Number(previousTotalRevenue.toFixed(2)),
    byLocation: Object.entries(revenueByLocation).map(([name, amount]) => ({ name, amount })),
    byClassType: Object.entries(revenueByClassType).map(([name, amount]) => ({ name, amount })),
    monthly: monthlyRevenueBuckets.map((bucket) => ({
      month: bucket.month,
      amount: bucket.revenue,
      target: bucket.revenue,
    })),
  }
}
