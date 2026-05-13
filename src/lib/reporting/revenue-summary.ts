import {
  addRevenueToMonthlyBuckets,
  buildMonthlyBucketLookup,
  buildMonthlyRevenueBuckets,
} from "./monthly"
import { resolveBookingRevenue } from "./revenue"
import {
  resolveStoreOrderRevenue,
  storeRevenueDate,
  storeSourceName,
  type StoreRevenueOrderLike,
} from "./store-revenue"

type RevenueBookingLike = {
  status: string
  paidAmount: number | null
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

export function buildRevenueSummary({
  bookings,
  previousBookings,
  monthlyBookings,
  storeOrders = [],
  previousStoreOrders = [],
  monthlyStoreOrders = [],
  referenceDate = new Date(),
}: {
  bookings: RevenueBookingLike[]
  previousBookings: RevenueBookingLike[]
  monthlyBookings: RevenueBookingLike[]
  storeOrders?: StoreRevenueOrderLike[]
  previousStoreOrders?: StoreRevenueOrderLike[]
  monthlyStoreOrders?: StoreRevenueOrderLike[]
  referenceDate?: Date
}): RevenueSummary {
  const revenueByLocation: Record<string, number> = {}
  const revenueByClassType: Record<string, number> = {}
  let totalRevenue = 0

  for (const booking of bookings) {
    if (booking.status === "CANCELLED") continue
    const amount = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price)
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
    const amount = resolveStoreOrderRevenue(order)
    if (amount <= 0) continue
    totalRevenue += amount

    const sourceName = storeSourceName(order)
    revenueByClassType[sourceName] = (revenueByClassType[sourceName] || 0) + amount
    revenueByLocation["Online store"] = (revenueByLocation["Online store"] || 0) + amount
  }

  const previousBookingRevenue = previousBookings.reduce((sum, booking) => {
    if (booking.status === "CANCELLED") return sum
    const amount = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price)
    return sum + amount
  }, 0)
  const previousStoreRevenue = previousStoreOrders.reduce(
    (sum, order) => sum + resolveStoreOrderRevenue(order),
    0
  )
  const previousTotalRevenue = previousBookingRevenue + previousStoreRevenue

  const monthlyRevenueBuckets = buildMonthlyRevenueBuckets(referenceDate, 6)
  const monthlyRevenueLookup = buildMonthlyBucketLookup(monthlyRevenueBuckets)

  for (const booking of monthlyBookings) {
    if (booking.status === "CANCELLED") continue
    if (!booking.classSession.startTime) continue
    const amount = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price)
    addRevenueToMonthlyBuckets(monthlyRevenueLookup, new Date(booking.classSession.startTime), amount)
  }

  for (const order of monthlyStoreOrders) {
    const amount = resolveStoreOrderRevenue(order)
    if (amount <= 0) continue
    addRevenueToMonthlyBuckets(monthlyRevenueLookup, storeRevenueDate(order), amount)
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
