import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildProviderPaymentReport,
  buildProviderReportQueryScopes,
  providerReportCsvCell,
  type ProviderReportingPayment,
  type ProviderReportingRefund,
} from "../../src/lib/payments/provider-reporting"

const base = {
  amount: 10_000,
  amountMinor: 10_000,
  currency: "eur",
  status: "SUCCEEDED",
  refundedAmount: null,
  provider: "MOLLIE",
  providerAccountId: "account-1",
  locationId: "location-1",
  settledAt: new Date("2026-07-10T12:00:00.000Z"),
  providerAccount: {
    label: "Dublin Mollie",
    externalMerchantAccountId: "org_1",
  },
  providerLocation: { name: "Dublin" },
  refunds: [],
} satisfies Omit<ProviderReportingPayment, "id">

function refundPayment(
  id: string,
  payment: Omit<ProviderReportingPayment, "id">
): ProviderReportingRefund["payment"] {
  return {
    id,
    amount: payment.amount,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    provider: payment.provider,
    providerAccountId: payment.providerAccountId,
    locationId: payment.locationId,
    providerAccount: payment.providerAccount,
    providerLocation: payment.providerLocation,
  }
}

const report = buildProviderPaymentReport({
  payments: [
    { ...base, id: "payment-1" },
    {
      ...base,
      id: "payment-2",
      status: "PARTIALLY_REFUNDED",
      refunds: [{ amountMinor: 2_500, status: "SUCCEEDED" }],
    },
    {
      ...base,
      id: "payment-3",
      currency: "gbp",
      amount: 5_000,
      amountMinor: 5_000,
      status: "FAILED",
    },
    {
      ...base,
      id: "payment-4",
      amount: Number.NaN,
      amountMinor: null,
    },
    {
      ...base,
      id: "payment-5",
      provider: null,
      providerAccountId: null,
      providerAccount: null,
      locationId: null,
      providerLocation: null,
      status: "REFUNDED",
    },
  ],
  refunds: [
    {
      id: "refund-2",
      amountMinor: 2_500,
      status: "SUCCEEDED",
      completedAt: new Date("2026-07-15T12:00:00.000Z"),
      providerRefundId: "mollie_refund_2",
      reason: null,
      payment: refundPayment("payment-2", base),
    },
    {
      id: "refund-5",
      amountMinor: 10_000,
      status: "SUCCEEDED",
      completedAt: new Date("2026-07-16T12:00:00.000Z"),
      providerRefundId: "legacy_refund_5",
      reason: null,
      payment: refundPayment("payment-5", {
        ...base,
        provider: null,
        providerAccountId: null,
        providerAccount: null,
        locationId: null,
        providerLocation: null,
      }),
    },
  ],
  operationCounts: [
    { status: "SUCCEEDED", count: 2 },
    { status: "OUTCOME_UNKNOWN", count: 1 },
  ],
  webhookCounts: [{ status: "DEAD_LETTER", count: 1 }],
})

assert.deepEqual(report.financialScope, {
  kind: "PAYMENTS_MINUS_SUCCESSFUL_REFUNDS",
  label: "Successful payments less successful refunds",
  includesProcessorFees: false,
  includesDisputes: false,
  includesReserves: false,
  includesPayoutSettlement: false,
  paymentTimeBasis: "FIRST_CONFIRMED_SUCCESS",
  legacyCreatedAtFallback: true,
  approximateSettlementTimePayments: 0,
  warning:
    "This is payment and refund activity, not processor net settlement or a payout reconciliation. Historical payments without a settlement timestamp use their creation time and are approximate.",
})

assert.deepEqual(report.currencies, [
  {
    currency: "eur",
    grossMinor: 30_000,
    refundedMinor: 12_500,
    netMinor: 17_500,
    payments: 3,
  },
  {
    currency: "gbp",
    grossMinor: 0,
    refundedMinor: 0,
    netMinor: 0,
    payments: 1,
  },
])
assert.equal(report.breakdown.length, 3)
assert.equal(
  report.breakdown
    .filter((row) => row.provider === "MOLLIE")
    .reduce((total, row) => total + row.failed, 0),
  1
)
assert.equal(
  report.breakdown.find((row) => row.provider === "LEGACY_STRIPE")?.netMinor,
  0
)
assert.deepEqual(report.operations, { SUCCEEDED: 2, OUTCOME_UNKNOWN: 1 })
assert.deepEqual(report.webhooks, { DEAD_LETTER: 1 })
assert.deepEqual(report.anomalies, [
  { paymentId: "payment-4", reason: "INVALID_AMOUNT_OR_CURRENCY" },
])

const from = new Date("2026-07-01T00:00:00.000Z")
const to = new Date("2026-07-31T23:59:59.999Z")
const fullyFilteredScopes = buildProviderReportQueryScopes({
  studioId: "studio-1",
  from,
  to,
  provider: "MOLLIE",
  providerAccountId: "account-1",
  locationId: "location-1",
  currency: "eur",
})
assert.deepEqual(fullyFilteredScopes.paymentWhere, {
  studioId: "studio-1",
  createdAt: { gte: from, lte: to },
  provider: "MOLLIE",
  providerAccountId: "account-1",
  locationId: "location-1",
  currency: "eur",
})
assert.deepEqual(fullyFilteredScopes.cashPaymentWhere, {
  studioId: "studio-1",
  provider: "MOLLIE",
  providerAccountId: "account-1",
  locationId: "location-1",
  currency: "eur",
  status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"] },
  OR: [
    { settledAt: { gte: from, lte: to } },
    { settledAt: null, createdAt: { gte: from, lte: to } },
  ],
})
assert.deepEqual(fullyFilteredScopes.refundWhere, {
  studioId: "studio-1",
  status: "SUCCEEDED",
  completedAt: { gte: from, lte: to },
  payment: {
    is: {
      studioId: "studio-1",
      provider: "MOLLIE",
      providerAccountId: "account-1",
      locationId: "location-1",
      currency: "eur",
    },
  },
})
assert.deepEqual(fullyFilteredScopes.operationWhere, {
  studioId: "studio-1",
  createdAt: { gte: from, lte: to },
  providerAccount: { provider: "MOLLIE" },
  providerAccountId: "account-1",
  currency: "eur",
  OR: [
    { payment: { is: { locationId: "location-1" } } },
    {
      refund: {
        is: { payment: { is: { locationId: "location-1" } } },
      },
    },
  ],
})
assert.equal(fullyFilteredScopes.webhookWhere, null)
assert.deepEqual(fullyFilteredScopes.metricScopes.webhooks, {
  available: false,
  appliedFilters: ["provider", "providerAccountId"],
  unsupportedFilters: ["locationId", "currency"],
  reason:
    "Webhook events cannot be attributed reliably to a payment location or currency.",
})

const accountFilteredScopes = buildProviderReportQueryScopes({
  studioId: "studio-1",
  from,
  to,
  provider: "SQUARE",
  providerAccountId: "account-2",
  locationId: null,
  currency: null,
})
assert.deepEqual(accountFilteredScopes.webhookWhere, {
  studioId: "studio-1",
  receivedAt: { gte: from, lte: to },
  providerAccount: { provider: "SQUARE" },
  providerAccountId: "account-2",
})
assert.deepEqual(accountFilteredScopes.metricScopes.webhooks, {
  available: true,
  appliedFilters: ["provider", "providerAccountId"],
  unsupportedFilters: [],
  reason: null,
})

const locationScopedReport = buildProviderPaymentReport({
  payments: [{ ...base, id: "payment-location" }],
  refunds: [],
  operationCounts: [{ status: "SUCCEEDED", count: 1 }],
  webhookCounts: null,
})
assert.equal(locationScopedReport.webhooks, null)

const legacyTimingReport = buildProviderPaymentReport({
  payments: [
    {
      ...base,
      id: "legacy-timing-payment",
      provider: null,
      providerAccountId: null,
      providerAccount: null,
      settledAt: null,
    },
  ],
  refunds: [],
  operationCounts: [],
  webhookCounts: [],
})
assert.equal(
  legacyTimingReport.financialScope.approximateSettlementTimePayments,
  1
)

const crossPeriodRefund = buildProviderPaymentReport({
  payments: [],
  refunds: [
    {
      id: "refund-in-august",
      amountMinor: 10_000,
      status: "SUCCEEDED",
      completedAt: new Date("2026-08-02T12:00:00.000Z"),
      providerRefundId: "re_august",
      reason: "customer_request",
      payment: refundPayment("payment-created-in-july", base),
    },
  ],
  operationCounts: [],
  webhookCounts: [],
})
assert.deepEqual(crossPeriodRefund.currencies, [
  {
    currency: "eur",
    grossMinor: 0,
    refundedMinor: 10_000,
    netMinor: -10_000,
    payments: 0,
  },
])
assert.equal(providerReportCsvCell("normal"), '"normal"')
assert.equal(providerReportCsvCell('a"b'), '"a""b"')
for (const dangerous of ["=1+1", "+SUM(A1:A2)", "-2+3", "@cmd", "\tformula", "\rformula"]) {
  assert.equal(
    providerReportCsvCell(dangerous),
    `"'${dangerous.replaceAll('"', '""')}"`,
    "CSV exports must not let spreadsheet programs execute untrusted values"
  )
}

const route = readFileSync(
  join(
    process.cwd(),
    "src/app/api/studio/payment-providers/reporting/route.ts"
  ),
  "utf8"
)
assert.match(route, /requireOwnerStudioAccess/)
assert.match(route, /MAX_REPORT_PAYMENTS/)
assert.match(route, /providerAccountId/)
assert.match(route, /locationId/)
assert.match(route, /buildProviderReportQueryScopes/)
assert.match(route, /metricScopes/)
assert.match(
  route,
  /paymentRefund\.findMany[\s\S]*queryScopes\.refundWhere[\s\S]*completedAt: "desc"/,
  "refund cash flow must be queried by its own completion-date scope"
)
assert.match(
  route,
  /payment\.findMany\([\s\S]*queryScopes\.cashPaymentWhere[\s\S]*settledAt: "desc"/,
  "successful cash evidence must be selected by its settlement-date scope"
)
assert.match(route, /refundTransactions: refunds/)
assert.match(route, /format.*csv/)
assert.match(route, /providerReportCsvCell/)
assert.doesNotMatch(route, /credentialRef|credentialVersions|secrets/)

console.log("provider reporting logic passed")
