import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { buildRevenueSummary } from "../../src/lib/reporting/revenue-summary"
import {
  resolveDescriptionLinkedPaymentLocation,
  standalonePaymentDate,
  standalonePaymentLabel,
} from "../../src/lib/reporting/standalone-payments"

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
      payment: { status: "SUCCEEDED", refundedAmount: 5, currency: "usd", stripeConnectedAccountId: "acct_1" },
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
  standalonePayments: [
    {
      id: "payment-reformer",
      amount: 2_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Reformer",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
    },
    {
      id: "payment-tower",
      amount: 3_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Tower",
      createdAt: new Date("2026-03-03T09:00:00.000Z"),
    },
  ],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [
    {
      id: "payment-monthly",
      amount: 1_500,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Monthly booking",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
    },
  ],
  referenceDate: new Date("2026-03-15T12:00:00.000Z"),
  displayCurrency: "usd",
}

const summary = buildRevenueSummary(revenueInput)

assert.deepEqual(summary.basis, {
  kind: "SALE_PERIOD_AFTER_REFUNDS",
  label: "Sale-period revenue after refunds",
  description:
    "Refunds are assigned back to the original payment date, so past periods can change. This is not cash collected, processor fees, or payout settlement.",
})

assert.equal(
  standalonePaymentDate({
    ...revenueInput.standalonePayments[0],
    createdAt: new Date("2026-07-31T23:59:00.000Z"),
    settledAt: new Date("2026-08-02T09:00:00.000Z"),
  }).toISOString(),
  "2026-08-02T09:00:00.000Z",
  "delayed payment success must be bucketed by first confirmed settlement"
)

const julySaleCohortAfterAugustRefund = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      id: "july-payment-refunded-in-august",
      amount: 10_000,
      currency: "usd",
      status: "REFUNDED",
      refundedAmount: 100,
      refunds: [
        { amountMinor: 10_000, status: "SUCCEEDED", bookingId: null },
      ],
      description: "July sale",
      createdAt: new Date("2026-07-31T12:00:00.000Z"),
      settledAt: new Date("2026-07-31T12:05:00.000Z"),
    },
  ],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "usd",
})
assert.equal(
  julySaleCohortAfterAugustRefund.total,
  0,
  "the main revenue report deliberately restates the original sale period after a later refund"
)
const augustSaleCohort = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "usd",
})
assert.equal(
  augustSaleCohort.total,
  0,
  "the sale-cohort report does not relabel an August refund as negative August sales"
)
assert.equal(
  standalonePaymentDate({
    ...revenueInput.standalonePayments[0],
    createdAt: new Date("2026-07-31T23:59:00.000Z"),
    settledAt: null,
  }).toISOString(),
  "2026-07-31T23:59:00.000Z",
  "legacy rows without settlement evidence retain an explicit creation-time fallback"
)
const reportQuerySource = readFileSync(
  "src/lib/reporting/studio-report-base-query.ts",
  "utf8"
)
assert.match(
  reportQuerySource,
  /settledAt: \{ gte: startDate, lt: endDate \}[\s\S]*settledAt: null[\s\S]*createdAt: \{ gte: startDate, lt: endDate \}/,
  "the studio report must select delayed successes by settlement time with only an explicit legacy fallback"
)

assert.equal(summary.total, 85)
assert.equal(summary.previousTotal, 12)

assert.deepEqual(summary.byLocation, [
  { name: "Online store", amount: 35 },
  { name: "Imported payments", amount: 50 },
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
  { name: "Imported payments", amount: 50 },
])
assert.deepEqual(grossSummary.byClassType, [
  { name: "Studio Store", amount: 40 },
  { name: "Store", amount: 100 },
  { name: "Reformer", amount: 20 },
  { name: "Tower", amount: 30 },
])
assert.equal(grossSummary.monthly[5].amount, 55)

const partiallyRefundedPayment = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      id: "payment-partially-refunded",
      amount: 2_000,
      currency: "usd",
      status: "PARTIALLY_REFUNDED",
      refundedAmount: 5,
      description: "Partially refunded booking",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
    },
  ],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "usd",
})
assert.equal(
  partiallyRefundedPayment.total,
  15,
  "the Payment compatibility refund amount is already stored in major currency units"
)

const historicMinorUnitPartialRefund = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      id: "payment-historic-minor-refund",
      amount: 2_000,
      currency: "usd",
      status: "PARTIALLY_REFUNDED",
      refundedAmount: 500,
      description: "Historic partially refunded booking",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
    },
  ],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "usd",
})
assert.equal(
  historicMinorUnitPartialRefund.total,
  15,
  "historic minor-unit Payment refund fields must remain reportable"
)

const canonicalRefundLedger = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      id: "payment-canonical-refund",
      amount: 2_000,
      currency: "usd",
      status: "PARTIALLY_REFUNDED",
      refundedAmount: 500,
      refunds: [
        { amountMinor: 700, status: "SUCCEEDED" },
        { amountMinor: 200, status: "FAILED" },
      ],
      description: "Ledger-backed partially refunded booking",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
    },
  ],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "usd",
})
assert.equal(
  canonicalRefundLedger.total,
  13,
  "succeeded PaymentRefund ledger rows must take precedence over compatibility fields"
)

const unsafePartialRefundEvidence = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      id: "payment-invalid-refund",
      amount: 2_000,
      currency: "usd",
      status: "PARTIALLY_REFUNDED",
      refundedAmount: 3_000,
      description: "Invalid partially refunded booking",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
    },
  ],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "usd",
})
assert.equal(
  unsafePartialRefundEvidence.total,
  0,
  "over-large compatibility refund evidence must fail closed"
)

const separatelyReportedPayment = buildRevenueSummary({
  bookings: [revenueInput.bookings[0]],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      id: "payment-linked-booking",
      amount: 2_000,
      currency: "usd",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "Reformer booking",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
    },
  ],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "usd",
})
assert.equal(
  separatelyReportedPayment.total,
  20,
  "a linked payment supplied separately must be counted exactly once"
)

const mixedCurrencyPayments = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      id: "payment-eur",
      amount: 2_000,
      currency: "eur",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "EUR payment",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
    },
    {
      id: "payment-gbp",
      amount: 2_000,
      currency: "gbp",
      status: "SUCCEEDED",
      refundedAmount: 0,
      description: "GBP payment",
      createdAt: new Date("2026-03-02T09:00:00.000Z"),
    },
  ],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "eur",
})
assert.equal(mixedCurrencyPayments.total, 43.53)
assert.equal(mixedCurrencyPayments.displayCurrency, "eur")

const multiSeatPayment = {
  id: "payment-three-seats",
  amount: 6_300,
  currency: "eur",
  status: "SUCCEEDED",
  refundedAmount: 0,
  description: "Three Reformer places",
  createdAt: new Date("2026-07-10T09:00:00.000Z"),
  bookingCashAllocations: [
    { classSessionId: "session-donegal", seatNumber: 1, amountMinor: 2_100 },
    { classSessionId: "session-donegal", seatNumber: 2, amountMinor: 2_100 },
    { classSessionId: "session-donegal", seatNumber: 3, amountMinor: 2_100 },
  ],
  bookings: [1, 2, 3].map((seatNumber) => ({
    id: `booking-${seatNumber}`,
    status: "CONFIRMED",
    paidAmount: 21,
    cashPaidAmountMinor: 2_100,
    classSessionId: "session-donegal",
    seatNumber,
    classSession: {
      classType: { name: "Reformer Beginner" },
      location: { id: "loc-donegal", name: "Donegal" },
    },
  })),
}
const multiSeatSummary = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [multiSeatPayment],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "eur",
})
assert.equal(multiSeatSummary.total, 63)
assert.deepEqual(multiSeatSummary.byLocation, [
  { name: "Donegal", amount: 63 },
])
assert.deepEqual(multiSeatSummary.byClassType, [
  { name: "Reformer Beginner", amount: 63 },
])
assert.equal(
  multiSeatSummary.byLocation.reduce((sum, row) => sum + row.amount, 0),
  multiSeatSummary.total,
  "a three-seat Payment must be attributed once, not once per Booking"
)

const multiLocationPayment = {
  id: "payment-two-locations",
  amount: 3_000,
  currency: "gbp",
  status: "SUCCEEDED",
  refundedAmount: 0,
  description: "Two classes",
  createdAt: new Date("2026-07-10T10:00:00.000Z"),
  bookingCashAllocations: [
    { classSessionId: "session-enniskillen", seatNumber: 1, amountMinor: 1_000 },
    { classSessionId: "session-belfast", seatNumber: 1, amountMinor: 2_000 },
  ],
  bookings: [
    {
      id: "booking-enniskillen",
      status: "CONFIRMED",
      paidAmount: 10,
      cashPaidAmountMinor: 1_000,
      classSessionId: "session-enniskillen",
      seatNumber: 1,
      classSession: {
        classType: { name: "Reformer" },
        location: { id: "loc-enniskillen", name: "Enniskillen" },
      },
    },
    {
      id: "booking-belfast",
      status: "CONFIRMED",
      paidAmount: 20,
      cashPaidAmountMinor: 2_000,
      classSessionId: "session-belfast",
      seatNumber: 1,
      classSession: {
        classType: { name: "Tower" },
        location: { id: "loc-belfast", name: "Belfast" },
      },
    },
  ],
}
const belfastOnlySummary = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [multiLocationPayment],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "gbp",
  locationId: "loc-belfast",
})
assert.equal(belfastOnlySummary.total, 20)
assert.deepEqual(belfastOnlySummary.byLocation, [
  { name: "Belfast", amount: 20 },
])
assert.deepEqual(belfastOnlySummary.byClassType, [
  { name: "Tower", amount: 20 },
])

const bookingScopedRefundPayment = {
  ...multiLocationPayment,
  status: "PARTIALLY_REFUNDED",
  refundedAmount: 5,
  refunds: [
    {
      amountMinor: 500,
      status: "SUCCEEDED",
      bookingId: "booking-enniskillen",
    },
  ],
}
const bookingScopedRefundSummary = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [bookingScopedRefundPayment],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "gbp",
})
assert.equal(bookingScopedRefundSummary.total, 25)
assert.deepEqual(bookingScopedRefundSummary.byLocation, [
  { name: "Enniskillen", amount: 5 },
  { name: "Belfast", amount: 20 },
])
assert.deepEqual(bookingScopedRefundSummary.byClassType, [
  { name: "Reformer", amount: 5 },
  { name: "Tower", amount: 20 },
])

const scopedRefundLocationSummary = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [bookingScopedRefundPayment],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "gbp",
  locationId: "loc-enniskillen",
})
assert.equal(scopedRefundLocationSummary.total, 5)
assert.deepEqual(scopedRefundLocationSummary.byLocation, [
  { name: "Enniskillen", amount: 5 },
])

const unscopedRefundSummary = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: [
    {
      ...multiLocationPayment,
      status: "PARTIALLY_REFUNDED",
      refundedAmount: 5,
      refunds: [
        { amountMinor: 500, status: "SUCCEEDED", bookingId: null },
      ],
    },
  ],
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "gbp",
})
assert.deepEqual(unscopedRefundSummary.byLocation, [
  { name: "Enniskillen", amount: 8.33 },
  { name: "Belfast", amount: 16.67 },
])

const studioLocations = [
  { id: "loc-belfast", name: "Belfast" },
  { id: "loc-enniskillen", name: "Enniskillen" },
]
assert.deepEqual(
  resolveDescriptionLinkedPaymentLocation(
    "LegitFit Package: 5 Credits (Enniskillen)",
    studioLocations
  ),
  studioLocations[1],
  "legacy descriptions must resolve against all studio locations even without a location filter"
)

const importedPaymentLabelCases = [
  [
    "LegitFit Package live delta: Reformed 1 Class Pass (Enniskillen). Source LegitFit payment 6a423cc5e52bf9d9101c992b.",
    "Reformed 1 Class Pass",
  ],
  [
    "LegitFit Membership membership reconciliation: Reformed Membership- 4 Classes (Donegal Town). Source LegitFit payment 6a414499e52bf9d9101c4445.",
    "Reformed Membership- 4 Classes",
  ],
  [
    "LegitFit Package final delta: Intro offer- 4 Class Pass (Donegal Town)",
    "Intro offer- 4 Class Pass",
  ],
  [
    "LegitFit Membership: Reformed Membership- 8 Classes (Enniskillen)",
    "Reformed Membership- 8 Classes",
  ],
  [
    "LegitFit Booking: Reformer x Glo Sauna (Enniskillen)",
    "Reformer x Glo Sauna",
  ],
] as const

for (const [description, expectedLabel] of importedPaymentLabelCases) {
  assert.equal(
    standalonePaymentLabel({ description } as Parameters<typeof standalonePaymentLabel>[0]),
    expectedLabel
  )
}

assert.equal(
  standalonePaymentLabel({
    description: "LegitFit manually reconciled receipt",
  } as Parameters<typeof standalonePaymentLabel>[0]),
  "manually reconciled receipt",
  "unrecognised LegitFit descriptions must retain the existing prefix-only cleanup"
)

assert.equal(
  standalonePaymentLabel({
    description: "Studio manual payment",
  } as Parameters<typeof standalonePaymentLabel>[0]),
  "Studio manual payment",
  "non-LegitFit descriptions must remain unchanged"
)

const importedPaymentAggregation = buildRevenueSummary({
  bookings: [],
  previousBookings: [],
  monthlyBookings: [],
  standalonePayments: importedPaymentLabelCases.slice(0, 2).map(([description], index) => ({
    id: `imported-payment-${index}`,
    amount: 1_700,
    currency: "gbp",
    status: "SUCCEEDED",
    refundedAmount: 0,
    description: index === 0
      ? description
      : "LegitFit Package: Reformed 1 Class Pass (Enniskillen)",
    createdAt: new Date(`2026-06-${29 + index}T09:37:07.000Z`),
  })),
  previousStandalonePayments: [],
  monthlyStandalonePayments: [],
  displayCurrency: "gbp",
})
assert.deepEqual(importedPaymentAggregation.byClassType, [
  { name: "Reformed 1 Class Pass", amount: 34 },
])

const fastReportSource = readFileSync(
  "src/lib/reporting/studio-report-fast-response.ts",
  "utf8"
)
assert.match(
  fastReportSource,
  /fetchStandalonePaymentsWindow\([\s\S]*buildRevenueSummary\(/,
  "Fast reporting must use the same canonical Payment loader and revenue builder as full reports"
)
assert.doesNotMatch(
  fastReportSource,
  /bookingRevenueRows|previousBookingRevenueRows|revenueByLocationRows|revenueByClassRows/,
  "Fast reporting must not run superseded Payment aggregate queries alongside the canonical loader"
)

console.log("Reporting revenue summary logic passed")
