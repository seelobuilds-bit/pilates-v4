import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  buildProviderPaymentReport,
  buildProviderReportQueryScopes,
  providerReportCsvCell,
} from "@/lib/payments/provider-reporting"
import {
  parsePaymentProvider,
  PaymentProviderConfigurationError,
} from "@/lib/payments/provider-types"

export const dynamic = "force-dynamic"

const MAX_REPORT_PAYMENTS = 50_000

function parseDate(value: string | null, fallback: Date) {
  if (!value) return fallback
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) throw new Error("INVALID_RANGE")
  return date
}

function parseLimit(value: string | null) {
  if (!value) return 100
  const limit = Number(value)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw new Error("INVALID_LIMIT")
  }
  return limit
}

function optionalId(value: string | null) {
  if (!value) return null
  const normalized = value.trim()
  if (!normalized || normalized.length > 200 || /\p{Cc}/u.test(normalized)) {
    throw new Error("INVALID_FILTER")
  }
  return normalized
}

export async function GET(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  try {
    const now = new Date()
    const defaultFrom = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1_000)
    const from = parseDate(request.nextUrl.searchParams.get("from"), defaultFrom)
    const to = parseDate(request.nextUrl.searchParams.get("to"), now)
    if (
      from > to ||
      to.getTime() - from.getTime() > 366 * 24 * 60 * 60 * 1_000
    ) {
      throw new Error("INVALID_RANGE")
    }
    const providerValue = optionalId(request.nextUrl.searchParams.get("provider"))
    const provider = providerValue ? parsePaymentProvider(providerValue) : null
    const providerAccountId = optionalId(request.nextUrl.searchParams.get("accountId"))
    const locationId = optionalId(request.nextUrl.searchParams.get("locationId"))
    const currencyValue = request.nextUrl.searchParams.get("currency")
    const currency = currencyValue?.trim().toLowerCase() || null
    if (currency && !/^[a-z]{3}$/.test(currency)) throw new Error("INVALID_FILTER")
    const limit = parseLimit(request.nextUrl.searchParams.get("limit"))
    const cursor = optionalId(request.nextUrl.searchParams.get("cursor"))

    const queryScopes = buildProviderReportQueryScopes({
      studioId: auth.studioId,
      from,
      to,
      provider,
      providerAccountId,
      locationId,
      currency,
    })
    const webhookGroupsPromise = queryScopes.webhookWhere
      ? db.providerWebhookEvent.groupBy({
          by: ["status"],
          where: queryScopes.webhookWhere,
          _count: { _all: true },
        })
      : Promise.resolve([])
    const paymentSelect = {
      id: true,
      amount: true,
      amountMinor: true,
      currency: true,
      status: true,
      refundedAmount: true,
      provider: true,
      providerAccountId: true,
      providerSessionId: true,
      providerTransactionId: true,
      providerChargeId: true,
      locationId: true,
      origin: true,
      collectionMethod: true,
      description: true,
      createdAt: true,
      settledAt: true,
      providerAccount: {
        select: {
          label: true,
          externalMerchantAccountId: true,
        },
      },
      providerLocation: { select: { name: true } },
      refunds: { select: { amountMinor: true, status: true } },
    } as const
    const [payments, cashPayments, refunds, operationGroups, webhookGroups] = await Promise.all([
      db.payment.findMany({
        where: queryScopes.paymentWhere,
        select: paymentSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: MAX_REPORT_PAYMENTS + 1,
      }),
      db.payment.findMany({
        where: queryScopes.cashPaymentWhere,
        select: paymentSelect,
        orderBy: [
          { settledAt: "desc" },
          { createdAt: "desc" },
          { id: "desc" },
        ],
        take: MAX_REPORT_PAYMENTS + 1,
      }),
      db.paymentRefund.findMany({
        where: queryScopes.refundWhere,
        select: {
          id: true,
          amountMinor: true,
          status: true,
          completedAt: true,
          providerRefundId: true,
          reason: true,
          payment: {
            select: {
              id: true,
              amount: true,
              amountMinor: true,
              currency: true,
              provider: true,
              providerAccountId: true,
              locationId: true,
              providerAccount: {
                select: {
                  label: true,
                  externalMerchantAccountId: true,
                },
              },
              providerLocation: { select: { name: true } },
            },
          },
        },
        orderBy: [{ completedAt: "desc" }, { id: "desc" }],
        take: MAX_REPORT_PAYMENTS + 1,
      }),
      db.paymentOperation.groupBy({
        by: ["status"],
        where: queryScopes.operationWhere,
        _count: { _all: true },
      }),
      webhookGroupsPromise,
    ])
    if (
      payments.length > MAX_REPORT_PAYMENTS ||
      cashPayments.length > MAX_REPORT_PAYMENTS ||
      refunds.length > MAX_REPORT_PAYMENTS
    ) {
      return NextResponse.json(
        { error: "This report is too large. Choose a shorter date range." },
        { status: 422 }
      )
    }
    const report = buildProviderPaymentReport({
      payments: cashPayments,
      refunds,
      operationCounts: operationGroups.map((row) => ({
        status: row.status,
        count: row._count._all,
      })),
      webhookCounts: queryScopes.metricScopes.webhooks.available
        ? webhookGroups.map((row) => ({
            status: row.status,
            count: row._count._all,
          }))
        : null,
    })

    if (request.nextUrl.searchParams.get("format") === "csv") {
      const paymentRows = payments.map((payment) => [
        payment.id,
        payment.createdAt,
        payment.provider || "LEGACY_STRIPE",
        payment.providerAccount?.label || "Legacy Stripe",
        payment.providerAccount?.externalMerchantAccountId,
        payment.providerLocation?.name,
        payment.status,
        payment.amountMinor ?? payment.amount,
        payment.currency,
        payment.origin,
        payment.collectionMethod,
        payment.providerTransactionId || payment.providerSessionId,
        payment.description,
        "PAYMENT",
        null,
      ])
      const refundRows = refunds.map((refund) => [
        refund.payment.id,
        refund.completedAt,
        refund.payment.provider || "LEGACY_STRIPE",
        refund.payment.providerAccount?.label || "Legacy Stripe",
        refund.payment.providerAccount?.externalMerchantAccountId,
        refund.payment.providerLocation?.name,
        "REFUND_SUCCEEDED",
        -refund.amountMinor,
        refund.payment.currency,
        "REFUND",
        null,
        refund.providerRefundId,
        refund.reason,
        "REFUND",
        refund.id,
      ])
      const header = [
        "payment_id",
        "created_at",
        "provider",
        "account",
        "merchant_account_id",
        "location",
        "status",
        "amount_minor",
        "currency",
        "origin",
        "collection_method",
        "provider_reference",
        "description",
        "record_type",
        "refund_id",
      ]
      const csv = [header, ...paymentRows, ...refundRows]
        .map((row) => row.map(providerReportCsvCell).join(","))
        .join("\n")
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="provider-payments-${now.toISOString().slice(0, 10)}.csv"`,
          "Cache-Control": "no-store",
        },
      })
    }

    const cursorIndex = cursor
      ? payments.findIndex((payment) => payment.id === cursor)
      : -1
    if (cursor && cursorIndex < 0) throw new Error("INVALID_CURSOR")
    const start = cursorIndex + 1
    const page = payments.slice(start, start + limit)
    return NextResponse.json(
      {
        range: { from: from.toISOString(), to: to.toISOString() },
        filters: { provider, providerAccountId, locationId, currency },
        metricScopes: queryScopes.metricScopes,
        ...report,
        transactions: page,
        refundTransactions: refunds,
        nextCursor:
          start + limit < payments.length ? page.at(-1)?.id || null : null,
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    const code = error instanceof Error ? error.message : ""
    if (
      code === "INVALID_RANGE" ||
      code === "INVALID_LIMIT" ||
      code === "INVALID_FILTER" ||
      code === "INVALID_CURSOR" ||
      error instanceof PaymentProviderConfigurationError
    ) {
      return NextResponse.json({ error: "The report filters are invalid." }, { status: 400 })
    }
    return NextResponse.json({ error: "Unable to build the payment report." }, { status: 500 })
  }
}
