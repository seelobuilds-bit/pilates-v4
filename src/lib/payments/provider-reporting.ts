import type { PaymentProviderName } from "./provider-types"

export type ProviderPaymentReportFilters = Readonly<{
  studioId: string
  from: Date
  to: Date
  provider: PaymentProviderName | null
  providerAccountId: string | null
  locationId: string | null
  currency: string | null
}>

type ProviderReportFilterDimension =
  | "provider"
  | "providerAccountId"
  | "locationId"
  | "currency"

export type ProviderReportMetricScope = Readonly<{
  available: boolean
  appliedFilters: readonly ProviderReportFilterDimension[]
  unsupportedFilters: readonly ProviderReportFilterDimension[]
  reason: string | null
}>

/**
 * Builds all reporting scopes together so transactions and operational totals
 * cannot silently drift apart when another filter is added. Webhook rows are
 * account-scoped provider messages: they do not persist a trustworthy currency
 * or location dimension, so those totals are explicitly unavailable rather
 * than returning a misleading studio- or account-wide count.
 */
export function buildProviderReportQueryScopes(filters: ProviderPaymentReportFilters) {
  const activeFilters: ProviderReportFilterDimension[] = []
  if (filters.provider) activeFilters.push("provider")
  if (filters.providerAccountId) activeFilters.push("providerAccountId")
  if (filters.locationId) activeFilters.push("locationId")
  if (filters.currency) activeFilters.push("currency")

  const paymentDimensions = {
    studioId: filters.studioId,
    ...(filters.provider ? { provider: filters.provider } : {}),
    ...(filters.providerAccountId
      ? { providerAccountId: filters.providerAccountId }
      : {}),
    ...(filters.locationId ? { locationId: filters.locationId } : {}),
    ...(filters.currency ? { currency: filters.currency } : {}),
  }
  const paymentWhere = {
    ...paymentDimensions,
    createdAt: { gte: filters.from, lte: filters.to },
  }
  const cashPaymentWhere = {
    ...paymentDimensions,
    status: {
      in: [
        "SUCCEEDED" as const,
        "PARTIALLY_REFUNDED" as const,
        "REFUNDED" as const,
      ],
    },
    OR: [
      { settledAt: { gte: filters.from, lte: filters.to } },
      {
        settledAt: null,
        createdAt: { gte: filters.from, lte: filters.to },
      },
    ],
  }
  const refundWhere = {
    studioId: filters.studioId,
    status: "SUCCEEDED" as const,
    completedAt: { gte: filters.from, lte: filters.to },
    payment: {
      is: {
        studioId: filters.studioId,
        ...(filters.provider ? { provider: filters.provider } : {}),
        ...(filters.providerAccountId
          ? { providerAccountId: filters.providerAccountId }
          : {}),
        ...(filters.locationId ? { locationId: filters.locationId } : {}),
        ...(filters.currency ? { currency: filters.currency } : {}),
      },
    },
  }
  const operationWhere = {
    studioId: filters.studioId,
    createdAt: { gte: filters.from, lte: filters.to },
    ...(filters.provider
      ? { providerAccount: { provider: filters.provider } }
      : {}),
    ...(filters.providerAccountId
      ? { providerAccountId: filters.providerAccountId }
      : {}),
    ...(filters.currency ? { currency: filters.currency } : {}),
    ...(filters.locationId
      ? {
          OR: [
            { payment: { is: { locationId: filters.locationId } } },
            {
              refund: {
                is: {
                  payment: { is: { locationId: filters.locationId } },
                },
              },
            },
          ],
        }
      : {}),
  }
  const unsupportedWebhookFilters: ProviderReportFilterDimension[] = []
  if (filters.locationId) unsupportedWebhookFilters.push("locationId")
  if (filters.currency) unsupportedWebhookFilters.push("currency")
  const webhookAppliedFilters = activeFilters.filter(
    (filter) => !unsupportedWebhookFilters.includes(filter)
  )
  const webhookWhere =
    unsupportedWebhookFilters.length > 0
      ? null
      : {
          studioId: filters.studioId,
          receivedAt: { gte: filters.from, lte: filters.to },
          ...(filters.provider
            ? { providerAccount: { provider: filters.provider } }
            : {}),
          ...(filters.providerAccountId
            ? { providerAccountId: filters.providerAccountId }
            : {}),
        }
  const availableScope = {
    available: true,
    appliedFilters: activeFilters,
    unsupportedFilters: [],
    reason: null,
  } satisfies ProviderReportMetricScope

  return {
    paymentWhere,
    cashPaymentWhere,
    refundWhere,
    operationWhere,
    webhookWhere,
    metricScopes: {
      transactions: availableScope,
      financial: availableScope,
      refunds: availableScope,
      operations: availableScope,
      webhooks: {
        available: unsupportedWebhookFilters.length === 0,
        appliedFilters: webhookAppliedFilters,
        unsupportedFilters: unsupportedWebhookFilters,
        reason:
          unsupportedWebhookFilters.length > 0
            ? "Webhook events cannot be attributed reliably to a payment location or currency."
            : null,
      } satisfies ProviderReportMetricScope,
    },
  }
}

export type ProviderReportingPayment = Readonly<{
  id: string
  amount: number
  amountMinor: number | null
  currency: string
  status: string
  refundedAmount: number | null
  provider: string | null
  providerAccountId: string | null
  locationId: string | null
  settledAt?: Date | null
  providerAccount: {
    label: string
    externalMerchantAccountId: string
  } | null
  providerLocation: { name: string } | null
  refunds: readonly { amountMinor: number; status: string }[]
}>

export type ProviderReportingOperationCount = Readonly<{
  status: string
  count: number
}>

export type ProviderReportingRefund = Readonly<{
  id: string
  amountMinor: number
  status: string
  completedAt: Date | null
  providerRefundId: string | null
  reason: string | null
  payment: Omit<
    ProviderReportingPayment,
    "status" | "refundedAmount" | "refunds"
  >
}>

/**
 * Quotes a reporting value for CSV and prevents spreadsheet applications from
 * interpreting provider- or customer-controlled text as a formula.
 */
export function providerReportCsvCell(value: unknown) {
  const raw =
    value instanceof Date ? value.toISOString() : value == null ? "" : String(value)
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  return `"${safe.replaceAll('"', '""')}"`
}

function safeGrossMinor(payment: { amount: number; amountMinor: number | null }) {
  const value = payment.amountMinor ?? payment.amount
  if (!Number.isSafeInteger(value) || value < 0) return null
  return value
}

function paymentIsCashEvidence(status: string) {
  return status === "SUCCEEDED" || status === "PARTIALLY_REFUNDED" || status === "REFUNDED"
}

type ProviderPaymentReportInput = {
  payments: readonly ProviderReportingPayment[]
  refunds: readonly ProviderReportingRefund[]
  operationCounts: readonly ProviderReportingOperationCount[]
  webhookCounts: readonly ProviderReportingOperationCount[] | null
}

function buildProviderPaymentReportValue(input: ProviderPaymentReportInput) {
  const currencies = new Map<
    string,
    { currency: string; grossMinor: number; refundedMinor: number; netMinor: number; payments: number }
  >()
  const breakdown = new Map<
    string,
    {
      provider: string
      providerAccountId: string | null
      accountLabel: string
      merchantAccountId: string | null
      locationId: string | null
      locationName: string
      currency: string
      grossMinor: number
      refundedMinor: number
      netMinor: number
      payments: number
      succeeded: number
      failed: number
      inFlight: number
    }
  >()
  const anomalies: Array<{ paymentId: string; reason: string }> = []

  for (const payment of input.payments) {
    const currency = payment.currency.trim().toLowerCase()
    const grossMinor = safeGrossMinor(payment)
    if (!currency || grossMinor === null) {
      anomalies.push({ paymentId: payment.id, reason: "INVALID_AMOUNT_OR_CURRENCY" })
      continue
    }
    const recognizedGrossMinor = paymentIsCashEvidence(payment.status) ? grossMinor : 0
    const netMinor = recognizedGrossMinor
    const provider = payment.provider || "LEGACY_STRIPE"
    const key = [
      provider,
      payment.providerAccountId || "legacy",
      payment.locationId || "all",
      currency,
    ].join(":")
    const row = breakdown.get(key) || {
      provider,
      providerAccountId: payment.providerAccountId,
      accountLabel: payment.providerAccount?.label || "Legacy Stripe",
      merchantAccountId: payment.providerAccount?.externalMerchantAccountId || null,
      locationId: payment.locationId,
      locationName: payment.providerLocation?.name || "Not assigned",
      currency,
      grossMinor: 0,
      refundedMinor: 0,
      netMinor: 0,
      payments: 0,
      succeeded: 0,
      failed: 0,
      inFlight: 0,
    }
    row.grossMinor += recognizedGrossMinor
    row.netMinor += netMinor
    row.payments += 1
    if (paymentIsCashEvidence(payment.status)) row.succeeded += 1
    else if (payment.status === "FAILED" || payment.status === "CANCELED") row.failed += 1
    else row.inFlight += 1
    breakdown.set(key, row)

    const currencyRow = currencies.get(currency) || {
      currency,
      grossMinor: 0,
      refundedMinor: 0,
      netMinor: 0,
      payments: 0,
    }
    currencyRow.grossMinor += recognizedGrossMinor
    currencyRow.netMinor += netMinor
    currencyRow.payments += 1
    currencies.set(currency, currencyRow)
  }

  // Refund cash flow is scoped by refund completion time, independently of
  // the original payment date. An August refund of a July payment therefore
  // reduces August net revenue without rewriting July when that report reruns.
  for (const refund of input.refunds) {
    const payment = refund.payment
    const currency = payment.currency.trim().toLowerCase()
    const grossMinor = safeGrossMinor(payment)
    if (
      refund.status !== "SUCCEEDED" ||
      !refund.completedAt ||
      !currency ||
      grossMinor === null ||
      !Number.isSafeInteger(refund.amountMinor) ||
      refund.amountMinor < 0 ||
      refund.amountMinor > grossMinor
    ) {
      anomalies.push({
        paymentId: payment.id,
        reason: `INVALID_REFUND:${refund.id}`,
      })
      continue
    }
    const provider = payment.provider || "LEGACY_STRIPE"
    const key = [
      provider,
      payment.providerAccountId || "legacy",
      payment.locationId || "all",
      currency,
    ].join(":")
    const row = breakdown.get(key) || {
      provider,
      providerAccountId: payment.providerAccountId,
      accountLabel: payment.providerAccount?.label || "Legacy Stripe",
      merchantAccountId:
        payment.providerAccount?.externalMerchantAccountId || null,
      locationId: payment.locationId,
      locationName: payment.providerLocation?.name || "Not assigned",
      currency,
      grossMinor: 0,
      refundedMinor: 0,
      netMinor: 0,
      payments: 0,
      succeeded: 0,
      failed: 0,
      inFlight: 0,
    }
    row.refundedMinor += refund.amountMinor
    row.netMinor -= refund.amountMinor
    breakdown.set(key, row)

    const currencyRow = currencies.get(currency) || {
      currency,
      grossMinor: 0,
      refundedMinor: 0,
      netMinor: 0,
      payments: 0,
    }
    currencyRow.refundedMinor += refund.amountMinor
    currencyRow.netMinor -= refund.amountMinor
    currencies.set(currency, currencyRow)
  }

  const approximateSettlementTimePayments = input.payments.filter(
    (payment) => paymentIsCashEvidence(payment.status) && !payment.settledAt
  ).length
  return {
    financialScope: {
      kind: "PAYMENTS_MINUS_SUCCESSFUL_REFUNDS" as const,
      label: "Successful payments less successful refunds" as const,
      includesProcessorFees: false as const,
      includesDisputes: false as const,
      includesReserves: false as const,
      includesPayoutSettlement: false as const,
      paymentTimeBasis: "FIRST_CONFIRMED_SUCCESS" as const,
      legacyCreatedAtFallback: true as const,
      approximateSettlementTimePayments,
      warning:
        "This is payment and refund activity, not processor net settlement or a payout reconciliation. Historical payments without a settlement timestamp use their creation time and are approximate." as const,
    },
    currencies: [...currencies.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    breakdown: [...breakdown.values()].sort(
      (a, b) =>
        a.provider.localeCompare(b.provider) ||
        a.accountLabel.localeCompare(b.accountLabel) ||
        a.locationName.localeCompare(b.locationName) ||
        a.currency.localeCompare(b.currency)
    ),
    operations: Object.fromEntries(input.operationCounts.map((row) => [row.status, row.count])),
    webhooks:
      input.webhookCounts === null
        ? null
        : Object.fromEntries(input.webhookCounts.map((row) => [row.status, row.count])),
    anomalies,
  }
}

type BuiltProviderPaymentReport = ReturnType<typeof buildProviderPaymentReportValue>
type BuiltProviderPaymentReportWithWebhooks<T> = Omit<
  BuiltProviderPaymentReport,
  "webhooks"
> & { webhooks: T }

export function buildProviderPaymentReport(
  input: Omit<ProviderPaymentReportInput, "webhookCounts"> & {
    webhookCounts: readonly ProviderReportingOperationCount[]
  }
): BuiltProviderPaymentReportWithWebhooks<Record<string, number>>
export function buildProviderPaymentReport(
  input: Omit<ProviderPaymentReportInput, "webhookCounts"> & { webhookCounts: null }
): BuiltProviderPaymentReportWithWebhooks<null>
export function buildProviderPaymentReport(
  input: ProviderPaymentReportInput
): BuiltProviderPaymentReport
export function buildProviderPaymentReport(input: ProviderPaymentReportInput) {
  return buildProviderPaymentReportValue(input)
}
