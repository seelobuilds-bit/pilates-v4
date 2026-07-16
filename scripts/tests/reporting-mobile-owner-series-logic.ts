import assert from "node:assert/strict"
import { buildMobileOwnerSeries } from "../../src/lib/reporting/mobile-owner-report-series"

const series = buildMobileOwnerSeries({
  startDate: new Date("2026-03-01T00:00:00.000Z"),
  endDate: new Date("2026-03-05T00:00:00.000Z"),
  bookings: [
    {
      status: "CONFIRMED",
      paidAmount: 20,
      payment: { status: "SUCCEEDED" },
      classSession: {
        startTime: new Date("2026-03-01T12:00:00.000Z"),
        classType: { price: 25 },
      },
    },
    {
      status: "CANCELLED",
      paidAmount: 50,
      payment: { status: "SUCCEEDED" },
      classSession: {
        startTime: new Date("2026-03-02T12:00:00.000Z"),
        classType: { price: 50 },
      },
    },
    {
      status: "CONFIRMED",
      paidAmount: 25,
      payment: null,
      classSession: {
        startTime: new Date("2026-03-02T12:00:00.000Z"),
        classType: { price: 25 },
      },
    },
  ],
  storeOrders: [
    {
      id: "order-1",
      orderNumber: "SO-1001",
      paymentStatus: "paid",
      total: 18,
      paidAt: new Date("2026-03-01T16:00:00.000Z"),
      createdAt: new Date("2026-03-01T15:55:00.000Z"),
      payment: { status: "SUCCEEDED", refundedAmount: 3 },
    },
  ],
  standalonePayments: [
    {
      id: "payment-1",
      amount: 2_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Reformer booking",
      createdAt: new Date("2026-03-01T12:00:00.000Z"),
    },
  ],
  sessions: [
    {
      startTime: new Date("2026-03-01T08:00:00.000Z"),
      capacity: 10,
      bookings: [{ status: "COMPLETED" }, { status: "CONFIRMED" }, { status: "CANCELLED" }],
    },
  ],
  newClients: [{ createdAt: new Date("2026-03-01T06:00:00.000Z") }],
  displayCurrency: "usd",
})

assert.equal(series.length, 4)
assert.deepEqual(series[0].metrics, {
  revenue: 35,
  bookings: 1,
  classes: 1,
  "fill-rate": 20,
  "new-clients": 1,
})
assert.deepEqual(series[1].metrics, {
  revenue: 0,
  bookings: 1,
  classes: 0,
  "fill-rate": 0,
  "new-clients": 0,
})

const mixedCurrencyRoundingSeries = buildMobileOwnerSeries({
  startDate: new Date("2026-03-01T00:00:00.000Z"),
  endDate: new Date("2026-03-03T00:00:00.000Z"),
  bookings: [],
  standalonePayments: [
    {
      id: "payment-gbp-1",
      amount: 1_000,
      currency: "gbp",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "GBP booking one",
      createdAt: new Date("2026-03-01T12:00:00.000Z"),
    },
    {
      id: "payment-gbp-2",
      amount: 1_000,
      currency: "gbp",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "GBP booking two",
      createdAt: new Date("2026-03-02T12:00:00.000Z"),
    },
  ],
  sessions: [],
  newClients: [],
  displayCurrency: "eur",
})
assert.equal(
  mixedCurrencyRoundingSeries.reduce(
    (sum, point) => sum + point.metrics.revenue,
    0
  ),
  23.53,
  "rounded chart buckets must sum to the rounded mixed-currency headline"
)

console.log("Reporting mobile owner series logic passed")
