import assert from "node:assert/strict"
import { buildRevenueSummary } from "../../src/lib/reporting/revenue-summary"

const revenueInput = {
  bookings: [
    {
      status: "CONFIRMED",
      paidAmount: 20,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: {
        classType: { name: "Reformer", price: 25 },
        location: { name: "Central" },
      },
    },
    {
      status: "COMPLETED",
      paidAmount: null,
      payment: null,
      classSession: {
        classType: { name: "Reformer", price: 25 },
        location: { name: "Central" },
      },
    },
    {
      status: "NO_SHOW",
      paidAmount: 30,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: {
        classType: { name: "Tower", price: 30 },
        location: { name: "North" },
      },
    },
    {
      status: "CANCELLED",
      paidAmount: 999,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: {
        classType: { name: "Ignored", price: 999 },
        location: { name: "Ignored" },
      },
    },
  ],
  storeOrders: [
    {
      id: "order-1",
      orderNumber: "SO-1001",
      paymentStatus: "paid",
      total: 40,
      paidAt: new Date("2026-03-02T10:00:00.000Z"),
      createdAt: new Date("2026-03-02T09:55:00.000Z"),
      store: { storeName: "Studio Store" },
      payment: { status: "SUCCEEDED", refundedAmount: 5, currency: "eur", stripeConnectedAccountId: "acct_1" },
    },
    {
      id: "order-refunded",
      orderNumber: "SO-1002",
      paymentStatus: "paid",
      total: 100,
      paidAt: new Date("2026-03-03T10:00:00.000Z"),
      createdAt: new Date("2026-03-03T09:55:00.000Z"),
      payment: { status: "REFUNDED", refundedAmount: 100 },
    },
  ],
  previousBookings: [
    {
      status: "CONFIRMED",
      paidAmount: null,
      payment: null,
      classSession: {
        classType: { price: 40 },
      },
    },
    {
      status: "CANCELLED",
      paidAmount: 100,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: {
        classType: { price: 100 },
      },
    },
  ],
  previousStoreOrders: [
    {
      id: "order-prev",
      orderNumber: "SO-0999",
      paymentStatus: "paid",
      total: 12,
      paidAt: new Date("2026-02-01T10:00:00.000Z"),
      createdAt: new Date("2026-02-01T09:55:00.000Z"),
      payment: { status: "SUCCEEDED", refundedAmount: 0 },
    },
  ],
  monthlyBookings: [
    {
      status: "COMPLETED",
      paidAmount: 15,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: {
        startTime: new Date("2026-03-02T09:00:00.000Z"),
        classType: { price: 25 },
      },
    },
    {
      status: "COMPLETED",
      paidAmount: null,
      payment: null,
      classSession: {
        startTime: new Date("2026-02-10T09:00:00.000Z"),
        classType: { price: 35 },
      },
    },
    {
      status: "CANCELLED",
      paidAmount: 999,
      payment: { status: "SUCCEEDED", refundedAmount: 0, currency: "usd" },
      classSession: {
        startTime: new Date("2026-03-03T09:00:00.000Z"),
        classType: { price: 999 },
      },
    },
  ],
  monthlyStoreOrders: [
    {
      id: "order-monthly",
      orderNumber: "SO-1001",
      paymentStatus: "paid",
      total: 40,
      paidAt: new Date("2026-03-02T10:00:00.000Z"),
      createdAt: new Date("2026-03-02T09:55:00.000Z"),
      payment: { status: "SUCCEEDED", refundedAmount: 5 },
    },
  ],
  referenceDate: new Date("2026-03-15T12:00:00.000Z"),
}

const summary = buildRevenueSummary(revenueInput)

assert.equal(summary.total, 85)
assert.equal(summary.previousTotal, 12)

assert.deepEqual(summary.byLocation, [
  { name: "Central", amount: 20 },
  { name: "North", amount: 30 },
  { name: "Online store", amount: 35 },
])
assert.deepEqual(summary.byClassType, [
  { name: "Reformer", amount: 20 },
  { name: "Tower", amount: 30 },
  { name: "Studio Store", amount: 35 },
])

assert.equal(summary.monthly.length, 6)
assert.deepEqual(summary.monthly.map((bucket) => bucket.month), ["Oct", "Nov", "Dec", "Jan", "Feb", "Mar"])
assert.equal(summary.monthly[4].amount, 0)
assert.equal(summary.monthly[5].amount, 50)
assert.equal(summary.monthly[4].target, 0)
assert.equal(summary.monthly[5].target, 50)

const grossSummary = buildRevenueSummary({ ...revenueInput, refundMode: "gross" })
assert.equal(grossSummary.total, 190)
assert.equal(grossSummary.previousTotal, 12)
assert.deepEqual(grossSummary.byLocation, [
  { name: "Central", amount: 20 },
  { name: "North", amount: 30 },
  { name: "Online store", amount: 140 },
])
assert.deepEqual(grossSummary.byClassType, [
  { name: "Reformer", amount: 20 },
  { name: "Tower", amount: 30 },
  { name: "Studio Store", amount: 40 },
  { name: "Store", amount: 100 },
])
assert.equal(grossSummary.monthly[5].amount, 55)

console.log("Reporting revenue summary logic passed")
