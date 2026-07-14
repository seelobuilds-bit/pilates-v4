import assert from "node:assert/strict"
import { buildRevenueSummary } from "../../src/lib/reporting/revenue-summary"
import { standalonePaymentLocationShare } from "../../src/lib/reporting/standalone-payments"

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
  standalonePayments: [
    {
      id: "payment-booking-1",
      amount: 2_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Reformer booking",
      createdAt: new Date("2026-03-01T09:00:00.000Z"),
      bookings: [
        {
          cashPaidAmountMinor: 2_000,
          classSession: {
            classType: { name: "Reformer" },
            location: { id: "central", name: "Central" },
          },
        },
      ],
    },
    {
      id: "payment-booking-2",
      amount: 3_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Tower booking",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
      bookings: [
        {
          cashPaidAmountMinor: 3_000,
          classSession: {
            classType: { name: "Tower" },
            location: { id: "north", name: "North" },
          },
        },
      ],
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
  monthlyStandalonePayments: [
    {
      id: "payment-monthly-booking",
      amount: 1_500,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Reformer booking",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
      bookings: [
        {
          cashPaidAmountMinor: 1_500,
          classSession: {
            classType: { name: "Reformer" },
            location: { id: "central", name: "Central" },
          },
        },
      ],
    },
  ],
  referenceDate: new Date("2026-03-15T12:00:00.000Z"),
}

const summary = buildRevenueSummary(revenueInput)

assert.equal(summary.total, 85)
assert.equal(summary.previousTotal, 12)

assert.deepEqual(summary.byLocation, [
  { name: "Online store", amount: 35 },
  { name: "Central", amount: 20 },
  { name: "North", amount: 30 },
])
assert.deepEqual(summary.byClassType, [
  { name: "Studio Store", amount: 35 },
  { name: "Reformer", amount: 20 },
  { name: "Tower", amount: 30 },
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
  { name: "Online store", amount: 140 },
  { name: "Central", amount: 20 },
  { name: "North", amount: 30 },
])
assert.deepEqual(grossSummary.byClassType, [
  { name: "Studio Store", amount: 40 },
  { name: "Store", amount: 100 },
  { name: "Reformer", amount: 20 },
  { name: "Tower", amount: 30 },
])
assert.equal(grossSummary.monthly[5].amount, 55)

const sharedPaymentBookings = [
  {
    status: "CONFIRMED",
    paidAmount: 25,
    payment: { status: "PARTIALLY_REFUNDED", refundedAmount: 10, currency: "usd" },
    classSession: {
      classType: { name: "Reformer", price: 20 },
      location: { name: "Central" },
    },
  },
  {
    status: "CONFIRMED",
    paidAmount: 25,
    payment: { status: "PARTIALLY_REFUNDED", refundedAmount: 10, currency: "usd" },
    classSession: {
      classType: { name: "Tower", price: 30 },
      location: { name: "North" },
    },
  },
]
const sharedPayment = {
  id: "payment-shared",
  amount: 5_000,
  currency: "usd",
  status: "PARTIALLY_REFUNDED",
  refundedAmount: 1_000,
  description: "Two class booking",
  createdAt: new Date("2026-03-02T09:00:00.000Z"),
  bookings: [
    {
      cashPaidAmountMinor: 2_000,
      classSession: {
        classType: { name: "Reformer" },
        location: { id: "central", name: "Central" },
      },
    },
    {
      cashPaidAmountMinor: 3_000,
      classSession: {
        classType: { name: "Tower" },
        location: { id: "north", name: "North" },
      },
    },
  ],
}

const sharedNetSummary = buildRevenueSummary({
  bookings: sharedPaymentBookings,
  previousBookings: [],
  monthlyBookings: sharedPaymentBookings.map((booking) => ({
    ...booking,
    classSession: {
      ...booking.classSession,
      startTime: new Date("2026-03-02T09:00:00.000Z"),
    },
  })),
  standalonePayments: [sharedPayment],
  monthlyStandalonePayments: [sharedPayment],
  referenceDate: new Date("2026-03-15T12:00:00.000Z"),
})

assert.equal(sharedNetSummary.total, 40, "one payment linked to two seats must be counted once")
assert.deepEqual(sharedNetSummary.byClassType, [
  { name: "Reformer", amount: 16 },
  { name: "Tower", amount: 24 },
])
assert.deepEqual(sharedNetSummary.byLocation, [
  { name: "Central", amount: 16 },
  { name: "North", amount: 24 },
])
assert.equal(sharedNetSummary.monthly[5].amount, 40)

const sharedGrossSummary = buildRevenueSummary({
  bookings: sharedPaymentBookings,
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [sharedPayment],
  refundMode: "gross",
})
assert.equal(sharedGrossSummary.total, 50)
assert.deepEqual(sharedGrossSummary.byClassType, [
  { name: "Reformer", amount: 20 },
  { name: "Tower", amount: 30 },
])

assert.equal(standalonePaymentLocationShare(sharedPayment, "central"), 0.4)
assert.equal(standalonePaymentLocationShare(sharedPayment, "north"), 0.6)
const centralOnlySummary = buildRevenueSummary({
  bookings: sharedPaymentBookings.slice(0, 1),
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      ...sharedPayment,
      reportingAllocationShare: 0.4,
      reportingLocationId: "central",
      reportingLocationName: "Central",
    },
  ],
})
assert.equal(centralOnlySummary.total, 16)
assert.deepEqual(centralOnlySummary.byClassType, [{ name: "Reformer", amount: 16 }])
assert.deepEqual(centralOnlySummary.byLocation, [{ name: "Central", amount: 16 }])

assert.equal(
  standalonePaymentLocationShare(
    {
      ...sharedPayment,
      bookings: sharedPayment.bookings.map((booking) => ({
        ...booking,
        cashPaidAmountMinor: null,
      })),
    },
    "central"
  ),
  0,
  "an ambiguous historical shared payment must not be counted in every location"
)

const creditPackSummary = buildRevenueSummary({
  bookings: sharedPaymentBookings.slice(0, 1),
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      id: "payment-pack",
      amount: 10_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "10 Class Pack",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
      bookings: [
        {
          cashPaidAmountMinor: 0,
          classSession: {
            classType: { name: "Reformer" },
            location: { id: "central", name: "Central" },
          },
        },
      ],
    },
  ],
})
assert.equal(creditPackSummary.total, 100)
assert.deepEqual(creditPackSummary.byClassType, [{ name: "10 Class Pack", amount: 100 }])
assert.deepEqual(creditPackSummary.byLocation, [{ name: "Central", amount: 100 }])

console.log("Reporting revenue summary logic passed")
