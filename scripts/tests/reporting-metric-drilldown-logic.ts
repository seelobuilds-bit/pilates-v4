import assert from "node:assert/strict"
import {
  buildStudioReportMetricDrilldown,
  isStudioReportMetricDrilldownId,
} from "../../src/lib/reporting/report-metric-drilldown"

const startDate = new Date("2026-03-01T00:00:00.000Z")
const reportEndDate = new Date("2026-03-04T00:00:00.000Z")

const classSessions = [
  {
    id: "class-1",
    studioId: "studio-1",
    teacherId: "teacher-1",
    classTypeId: "type-1",
    capacity: 10,
    startTime: new Date("2026-03-01T09:00:00.000Z"),
    classType: { name: "Reformer", price: 25 },
    location: { id: "loc-1", name: "Dublin" },
    teacher: { user: { firstName: "Ana", lastName: "Lee" } },
    bookings: [
      { status: "CONFIRMED", paidAmount: 30, clientId: "client-1" },
      { status: "ATTENDED", paidAmount: 25, clientId: "client-2" },
      { status: "CANCELLED", paidAmount: 25, clientId: "client-3" },
    ],
    _count: { waitlists: 2 },
  },
  {
    id: "class-2",
    studioId: "studio-1",
    teacherId: "teacher-2",
    classTypeId: "type-2",
    capacity: 5,
    startTime: new Date("2026-03-02T10:00:00.000Z"),
    classType: { name: "Mat", price: 18 },
    location: { id: "loc-2", name: "Galway" },
    teacher: { user: { firstName: "Ben", lastName: "Fox" } },
    bookings: [
      { status: "ATTENDED", paidAmount: null, clientId: "client-1" },
      { status: "NO_SHOW", paidAmount: 18, clientId: "client-4" },
    ],
    _count: { waitlists: 0 },
  },
]

const data = {
  bookings: [
    {
      status: "CONFIRMED",
      clientId: "client-1",
      paidAmount: 30,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: {
        startTime: classSessions[0].startTime,
        teacherId: "teacher-1",
        classType: { name: "Reformer", price: 25 },
        location: { name: "Dublin" },
      },
    },
    {
      status: "ATTENDED",
      clientId: "client-2",
      paidAmount: 25,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: {
        startTime: classSessions[0].startTime,
        teacherId: "teacher-1",
        classType: { name: "Reformer", price: 25 },
        location: { name: "Dublin" },
      },
    },
    {
      status: "ATTENDED",
      clientId: "client-1",
      paidAmount: null,
      payment: null,
      classSession: {
        startTime: classSessions[1].startTime,
        teacherId: "teacher-2",
        classType: { name: "Mat", price: 18 },
        location: { name: "Galway" },
      },
    },
  ],
  storeOrders: [
    {
      id: "order-1",
      orderNumber: "SO-1001",
      paymentStatus: "paid",
      total: 40,
      paidAt: new Date("2026-03-02T12:00:00.000Z"),
      createdAt: new Date("2026-03-02T11:55:00.000Z"),
      store: { storeName: "Studio Store" },
      payment: { status: "SUCCEEDED", refundedAmount: 5, currency: "eur", stripeConnectedAccountId: "acct_1" },
    },
    {
      id: "order-refunded",
      orderNumber: "SO-1002",
      paymentStatus: "paid",
      total: 99,
      paidAt: new Date("2026-03-03T12:00:00.000Z"),
      createdAt: new Date("2026-03-03T11:55:00.000Z"),
      payment: { status: "REFUNDED", refundedAmount: 99 },
    },
  ],
  standalonePayments: [
    {
      id: "payment-reformer",
      amount: 3_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Reformer booking",
      createdAt: new Date("2026-03-01T09:00:00.000Z"),
      bookings: [
        {
          cashPaidAmountMinor: 3_000,
          classSession: {
            classType: { name: "Reformer" },
            location: { id: "loc-1", name: "Dublin" },
          },
        },
      ],
    },
    {
      id: "payment-reformer-second-seat",
      amount: 2_500,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Reformer booking",
      createdAt: new Date("2026-03-01T09:05:00.000Z"),
      bookings: [
        {
          cashPaidAmountMinor: 2_500,
          classSession: {
            classType: { name: "Reformer" },
            location: { id: "loc-1", name: "Dublin" },
          },
        },
      ],
    },
  ],
  classSessions,
  studioClients: [
    { id: "client-1", createdAt: new Date("2026-02-20T00:00:00.000Z"), credits: 3, isActive: true },
    { id: "client-2", createdAt: new Date("2026-03-01T12:00:00.000Z"), credits: 0, isActive: true },
    { id: "client-3", createdAt: new Date("2026-03-03T12:00:00.000Z"), credits: 0, isActive: false },
  ],
  cancelledBookingsInPeriod: [
    {
      clientId: "client-5",
      cancellationReason: "Late cancellation (NO_REFUND)",
      paidAmount: 22,
      classSession: { startTime: new Date("2026-03-03T08:00:00.000Z"), capacity: 8 },
      payment: { refundedAmount: 0 },
    },
    {
      clientId: "client-6",
      cancellationReason: "Refunded cancellation",
      paidAmount: 22,
      classSession: { startTime: new Date("2026-03-03T09:00:00.000Z"), capacity: 8 },
      payment: { refundedAmount: 22 },
    },
  ],
  locations: [
    { id: "loc-1", name: "Dublin", isActive: true },
    { id: "loc-2", name: "Galway", isActive: true },
  ],
}

assert.equal(isStudioReportMetricDrilldownId("revenue"), true)
assert.equal(isStudioReportMetricDrilldownId("not-a-metric"), false)

const revenue = buildStudioReportMetricDrilldown({
  metricId: "revenue",
  data,
  startDate,
  reportEndDate,
  locationId: "loc-1",
})

assert.equal(revenue.metric.format, "currency")
assert.equal(revenue.summary.value, 90)
assert.equal(revenue.summary.rowCount, 3)
assert.equal(revenue.selectedLocationId, "loc-1")
assert.equal(revenue.locations.length, 2)
assert.equal(revenue.series.find((point) => point.date === "2026-03-01")?.value, 55)
assert.equal(revenue.series.find((point) => point.date === "2026-03-02")?.value, 35)
assert.equal(revenue.rows.find((row) => row.metadata?.source === "STORE")?.label, "Store order SO-1001")
assert.equal(revenue.rows.find((row) => row.id === "revenue-payment-payment-reformer")?.label, "Reformer")
assert.equal(revenue.rows.find((row) => row.id === "revenue-payment-payment-reformer")?.secondaryLabel, "Dublin")

const grossRevenue = buildStudioReportMetricDrilldown({
  metricId: "revenue",
  data,
  startDate,
  reportEndDate,
  locationId: "loc-1",
  refundMode: "gross",
})

assert.equal(grossRevenue.summary.value, 194)
assert.equal(grossRevenue.summary.rowCount, 4)
assert.equal(grossRevenue.series.find((point) => point.date === "2026-03-02")?.value, 40)
assert.equal(grossRevenue.series.find((point) => point.date === "2026-03-03")?.value, 99)
assert.equal(grossRevenue.rows.find((row) => row.id.includes("order-refunded"))?.value, 99)

const uniqueClients = buildStudioReportMetricDrilldown({
  metricId: "uniqueClients",
  data,
  startDate,
  reportEndDate,
})

assert.equal(uniqueClients.summary.value, 2)
assert.deepEqual(uniqueClients.rows.map((row) => row.metadata?.clientId).sort(), ["client-1", "client-2"])

const fillRate = buildStudioReportMetricDrilldown({
  metricId: "fillRate",
  data,
  startDate,
  reportEndDate,
})

assert.equal(fillRate.summary.value, 13.3)
assert.equal(fillRate.rows.find((row) => row.id === "class-class-1")?.metadata?.waitlist, 2)

const lateRevenue = buildStudioReportMetricDrilldown({
  metricId: "lateCancellationRevenueKept",
  data,
  startDate,
  reportEndDate,
})

assert.equal(lateRevenue.summary.value, 22)
assert.equal(lateRevenue.summary.rowCount, 1)

console.log("Reporting metric drilldown logic passed")
