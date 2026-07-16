import assert from "node:assert/strict"
import { buildStudioReportMetricDrilldown } from "../../src/lib/reporting/report-metric-drilldown"
import {
  buildNonRefundableCancellationReportMetrics,
  isReportableNonRefundableCancellation,
} from "../../src/lib/reporting/non-refundable-cancellations"
import { buildStudioReportSeries } from "../../src/lib/reporting/studio-report-series"

const startDate = new Date("2026-03-01T00:00:00.000Z")
const reportEndDate = new Date("2026-03-04T00:00:00.000Z")

const cancelledBookingsInPeriod = [
  {
    clientId: "client-kept-1",
    cancellationReason: "Late cancellation (NO_REFUND)",
    paidAmount: 22.5,
    classSession: {
      startTime: new Date("2026-03-02T09:00:00.000Z"),
      capacity: 10,
    },
    payment: { refundedAmount: 0 },
  },
  {
    clientId: "client-kept-2",
    cancellationReason: "Policy cancellation (NO_REFUND)",
    paidAmount: 18,
    classSession: {
      startTime: new Date("2026-03-02T12:00:00.000Z"),
      capacity: 10,
    },
    payment: null,
  },
  {
    clientId: "client-refunded",
    cancellationReason: "Late cancellation (NO_REFUND)",
    paidAmount: 20,
    classSession: {
      startTime: new Date("2026-03-03T09:00:00.000Z"),
      capacity: 10,
    },
    payment: { refundedAmount: 20 },
  },
  {
    clientId: "client-standard",
    cancellationReason: "Cancelled outside window",
    paidAmount: 20,
    classSession: {
      startTime: new Date("2026-03-03T12:00:00.000Z"),
      capacity: 10,
    },
    payment: { refundedAmount: 0 },
  },
]

assert.equal(isReportableNonRefundableCancellation(cancelledBookingsInPeriod[0]), true)
assert.equal(isReportableNonRefundableCancellation(cancelledBookingsInPeriod[2]), false)
assert.equal(isReportableNonRefundableCancellation(cancelledBookingsInPeriod[3]), false)

const metrics = buildNonRefundableCancellationReportMetrics({
  cancelledBookingsInPeriod,
  totalCapacity: 40,
})

assert.equal(metrics.count, 2)
assert.equal(metrics.revenueKept, 40.5)
assert.equal(metrics.cancellationFillRate, 5)
assert.deepEqual(metrics.rows.map((booking) => booking.clientId), ["client-kept-1", "client-kept-2"])

const series = buildStudioReportSeries({
  bookings: [],
  storeOrders: [],
  classSessions: [
    {
      startTime: new Date("2026-03-02T09:00:00.000Z"),
      capacity: 40,
      bookings: [],
    },
  ],
  studioClients: [],
  cancelledBookingsInPeriod,
  startDate,
  reportEndDate,
})

const march2 = series.find((point) => point.date === "2026-03-02")
const march3 = series.find((point) => point.date === "2026-03-03")
assert.equal(march2?.lateCancellationCount, 2)
assert.equal(march2?.lateCancellationRevenueKept, 40.5)
assert.equal(march3?.lateCancellationCount, 0)
assert.equal(march3?.lateCancellationRevenueKept, 0)

const londonSeries = buildStudioReportSeries({
  bookings: [],
  storeOrders: [],
  standalonePayments: [
    {
      id: "payment-after-utc-midnight",
      amount: 1_000,
      currency: "gbp",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Late evening payment",
      createdAt: new Date("2026-07-01T23:30:00.000Z"),
    },
  ],
  classSessions: [],
  studioClients: [],
  cancelledBookingsInPeriod: [],
  startDate: new Date("2026-06-30T23:00:00.000Z"),
  reportEndDate: new Date("2026-07-02T23:00:00.000Z"),
  timeZone: "Europe/London",
})
assert.deepEqual(
  londonSeries.map((point) => point.date),
  ["2026-07-01", "2026-07-02"],
  "full report series must create buckets in the studio timezone"
)
assert.equal(londonSeries[0]?.revenue, 0)
assert.equal(
  londonSeries[1]?.revenue,
  10,
  "a payment after UTC midnight must land on its Europe/London calendar day"
)

const drilldownData = {
  bookings: [],
  storeOrders: [],
  classSessions: [],
  studioClients: [],
  cancelledBookingsInPeriod,
}

const countDrilldown = buildStudioReportMetricDrilldown({
  metricId: "lateCancellationCount",
  data: drilldownData,
  startDate,
  reportEndDate,
})

assert.equal(countDrilldown.summary.value, 2)
assert.equal(countDrilldown.summary.rowCount, 2)
assert.deepEqual(
  countDrilldown.rows.map((row) => row.metadata?.clientId),
  ["client-kept-1", "client-kept-2"]
)

const revenueDrilldown = buildStudioReportMetricDrilldown({
  metricId: "lateCancellationRevenueKept",
  data: drilldownData,
  startDate,
  reportEndDate,
})

assert.equal(revenueDrilldown.summary.value, 40.5)
assert.deepEqual(
  revenueDrilldown.rows.map((row) => row.value),
  [22.5, 18]
)

console.log("Reporting non-refundable cancellations logic passed")
