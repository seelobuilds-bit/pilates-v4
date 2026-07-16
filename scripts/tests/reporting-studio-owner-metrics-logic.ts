import assert from "node:assert/strict"
import { buildStudioOwnerWindowMetrics } from "../../src/lib/reporting/studio-owner-window-metrics"

const summary = buildStudioOwnerWindowMetrics({
  currentBookings: [
    {
      status: "CONFIRMED",
      paidAmount: 20,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: { classType: { price: 25 } },
    },
    {
      status: "COMPLETED",
      paidAmount: null,
      payment: null,
      classSession: { classType: { price: 25 } },
    },
    {
      status: "NO_SHOW",
      paidAmount: 30,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: { classType: { price: 30 } },
    },
    {
      status: "CANCELLED",
      paidAmount: 999,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: { classType: { price: 999 } },
    },
  ],
  previousBookings: [
    {
      status: "CONFIRMED",
      paidAmount: null,
      payment: null,
      classSession: { classType: { price: 40 } },
    },
    {
      status: "CANCELLED",
      paidAmount: 100,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: { classType: { price: 100 } },
    },
  ],
  currentStoreOrders: [
    {
      id: "order-1",
      orderNumber: "SO-1001",
      paymentStatus: "paid",
      total: 30,
      paidAt: new Date("2026-03-10T12:00:00.000Z"),
      createdAt: new Date("2026-03-10T11:55:00.000Z"),
      payment: { status: "SUCCEEDED", refundedAmount: 5 },
    },
  ],
  previousStoreOrders: [
    {
      id: "order-prev",
      orderNumber: "SO-0999",
      paymentStatus: "paid",
      total: 12,
      paidAt: new Date("2026-02-10T12:00:00.000Z"),
      createdAt: new Date("2026-02-10T11:55:00.000Z"),
      payment: { status: "SUCCEEDED", refundedAmount: 0 },
    },
  ],
  currentStandalonePayments: [
    {
      id: "payment-current-1",
      amount: 2_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Reformer booking",
      createdAt: new Date("2026-03-10T10:00:00.000Z"),
    },
    {
      id: "payment-current-2",
      amount: 3_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Tower booking",
      createdAt: new Date("2026-03-11T10:00:00.000Z"),
    },
  ],
  previousStandalonePayments: [],
  currentSessions: [
    {
      capacity: 10,
      bookings: [{ status: "COMPLETED" }, { status: "CONFIRMED" }, { status: "CANCELLED" }],
    },
    {
      capacity: 8,
      bookings: [{ status: "NO_SHOW" }, { status: "COMPLETED" }],
    },
  ],
  previousSessions: [
    {
      capacity: 10,
      bookings: [{ status: "COMPLETED" }, { status: "CANCELLED" }],
    },
  ],
  currentNewClients: 3,
  previousNewClients: 1,
  periodEnd: new Date("2026-03-15T12:00:00.000Z"),
  displayCurrency: "usd",
})

assert.equal(summary.currentRevenue, 75)
assert.equal(summary.previousRevenue, 12)
assert.equal(summary.currentBooked, 3)
assert.equal(summary.previousBooked, 1)
assert.equal(summary.currentClasses, 2)
assert.equal(summary.previousClasses, 1)
assert.equal(summary.currentFillRate, 22.2)
assert.equal(summary.previousFillRate, 10)
assert.equal(summary.currentNewClients, 3)
assert.equal(summary.previousNewClients, 1)

console.log("Reporting studio owner metrics logic passed")
