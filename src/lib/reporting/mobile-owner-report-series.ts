import { BookingStatus } from "@prisma/client"
import { countAttendedBookings } from "./attendance"
import {
  convertReportCurrency,
  roundReportCurrencyBucketsToAggregate,
} from "./currency-conversion"
import { ratioPercentage } from "./metrics"
import {
  standalonePaymentDate,
  standalonePaymentRevenue,
  type StandaloneReportPayment,
} from "./standalone-payments"
import {
  resolveStoreOrderRevenue,
  storeRevenueDate,
  type StoreRevenueOrderLike,
} from "./store-revenue"
import { bucketIndexForDate, buildTrendBuckets } from "./trend-series"

const NON_CANCELLED_STATUSES = new Set<BookingStatus>(["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"])

type OwnerBooking = {
  status: BookingStatus
  paidAmount: number | null
  payment?: {
    status?: string | null
  } | null
  classSession: {
    startTime: Date
    classType: {
      price: number
    }
  }
}

type OwnerSession = {
  startTime: Date
  capacity: number
  bookings: Array<{ status: BookingStatus }>
}

type OwnerClient = {
  createdAt: Date
}

export function buildMobileOwnerSeries(args: {
  startDate: Date
  endDate: Date
  bookings: OwnerBooking[]
  storeOrders?: StoreRevenueOrderLike[]
  standalonePayments: StandaloneReportPayment[]
  sessions: OwnerSession[]
  newClients: OwnerClient[]
  displayCurrency: string
}) {
  const {
    startDate,
    endDate,
    bookings,
    storeOrders = [],
    standalonePayments,
    sessions,
    newClients,
    displayCurrency,
  } = args
  const buckets = buildTrendBuckets(startDate, endDate)
  const series = buckets.map((bucket) => ({
    label: bucket.label,
    start: bucket.start.toISOString(),
    end: bucket.end.toISOString(),
    metrics: {
      revenue: 0,
      bookings: 0,
      classes: 0,
      "fill-rate": 0,
      "new-clients": 0,
    },
  }))
  const capacityByBucket = buckets.map(() => 0)
  const attendedByBucket = buckets.map(() => 0)

  for (const booking of bookings) {
    if (!NON_CANCELLED_STATUSES.has(booking.status)) continue
    const index = bucketIndexForDate(booking.classSession.startTime, buckets)
    if (index < 0) continue
    series[index].metrics.bookings += 1
  }

  for (const order of storeOrders) {
    const index = bucketIndexForDate(storeRevenueDate(order), buckets)
    if (index < 0) continue
    const revenue = convertReportCurrency(
      resolveStoreOrderRevenue(order),
      order.payment?.currency || displayCurrency,
      displayCurrency
    )
    series[index].metrics.revenue += revenue
  }

  for (const payment of standalonePayments) {
    const index = bucketIndexForDate(standalonePaymentDate(payment), buckets)
    if (index < 0) continue
    const revenue = convertReportCurrency(
      standalonePaymentRevenue(payment, "net"),
      payment.currency,
      displayCurrency
    )
    series[index].metrics.revenue += revenue
  }

  for (const session of sessions) {
    const index = bucketIndexForDate(session.startTime, buckets)
    if (index < 0) continue
    series[index].metrics.classes += 1
    capacityByBucket[index] += session.capacity
    attendedByBucket[index] += countAttendedBookings(session.bookings)
  }

  for (const client of newClients) {
    const index = bucketIndexForDate(client.createdAt, buckets)
    if (index < 0) continue
    series[index].metrics["new-clients"] += 1
  }

  series.forEach((point, index) => {
    point.metrics["fill-rate"] = ratioPercentage(attendedByBucket[index], capacityByBucket[index], 1)
  })

  const roundedRevenue = roundReportCurrencyBucketsToAggregate(
    series.map((point) => point.metrics.revenue)
  )
  series.forEach((point, index) => {
    point.metrics.revenue = roundedRevenue[index]
  })

  return series
}
