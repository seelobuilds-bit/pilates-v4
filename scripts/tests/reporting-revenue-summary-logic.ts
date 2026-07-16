import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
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

const fastReportSource = readFileSync(
  "src/lib/reporting/studio-report-fast-response.ts",
  "utf8"
)
assert.match(
  fastReportSource,
  /WHEN EXISTS \([\s\S]*FROM "PaymentRefund" pr_any[\s\S]*SUM\(pr_succeeded\."amountMinor"\)[\s\S]*pr_succeeded\."status" = 'SUCCEEDED'/,
  "Fast reporting must prefer the canonical succeeded PaymentRefund ledger"
)
assert.match(
  fastReportSource,
  /WHEN p\."refundedAmount" <=[\s\S]*COALESCE\(p\."amount", 0\) \/ \$\{paymentMinorUnitMultiplierSql\}[\s\S]*p\."refundedAmount" = TRUNC\(p\."refundedAmount"\)[\s\S]*THEN p\."refundedAmount" \/ \$\{paymentMinorUnitMultiplierSql\}/,
  "Fast reporting must normalize current major-unit and historic minor-unit refund fields before subtraction"
)
assert.match(
  fastReportSource,
  /ZERO_DECIMAL_CURRENCY_CODES[\s\S]*paymentMinorUnitMultiplierSql[\s\S]*THEN 1\.0[\s\S]*ELSE 100\.0/,
  "Fast reporting must use the payment currency's minor-unit multiplier"
)
assert.doesNotMatch(
  fastReportSource,
  /COALESCE\(p\."amount", 0\) \/ 100\.0/,
  "Fast reporting must not assume every payment currency has two decimal places"
)
assert.doesNotMatch(
  fastReportSource,
  /COALESCE\(p\."amount", 0\) - \$\{paymentRefundSql\}/,
  "Fast reporting must not subtract a major-unit refund directly from a minor-unit payment"
)
assert.match(
  fastReportSource,
  /p\."currency" AS currency,[\s\S]*GROUP BY DATE_TRUNC\('day', p\."createdAt"\), p\."currency"/,
  "Fast daily revenue must preserve source currency until conversion"
)

console.log("Reporting revenue summary logic passed")
