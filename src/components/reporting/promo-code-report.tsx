"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import type { PromotionCodeReport, PromotionReportRow } from "@/lib/reporting/promotion-codes"
import { formatCurrency } from "@/lib/utils"

// Reports > Promo codes: every code and special offer used in the chosen period and location.

function money(amountMinor: number, currency: string) {
  return formatCurrency(toMajorCurrencyAmount(amountMinor, currency), currency, "en-IE")
}

function ReportTable({ rows, nameLabel, showDiscount }: { rows: PromotionReportRow[]; nameLabel: string; showDiscount: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
            <th className="py-2 pr-4">{nameLabel}</th>
            {showDiscount ? <th className="py-2 pr-4">Name</th> : null}
            <th className="py-2 pr-4 text-right">Uses</th>
            <th className="py-2 pr-4 text-right">Classes booked</th>
            <th className="py-2 pr-4 text-right">Money taken</th>
            {showDiscount ? <th className="py-2 text-right">Discount given</th> : null}
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map((row) => (
            <tr key={row.key} className="border-b last:border-0">
              <td className="py-2.5 pr-4 font-semibold text-gray-900">{showDiscount ? <span className="font-mono">{row.code}</span> : row.name}</td>
              {showDiscount ? <td className="py-2.5 pr-4 text-gray-600">{row.name}</td> : null}
              <td className="py-2.5 pr-4 text-right">{row.uses}</td>
              <td className="py-2.5 pr-4 text-right">{row.bookings}</td>
              <td className="py-2.5 pr-4 text-right">{money(row.moneyTakenMinor, row.currency)}</td>
              {showDiscount ? <td className="py-2.5 text-right">{money(row.discountMinor, row.currency)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function PromoCodeReport({ endpoint, query, locationLabel }: { endpoint: string; query: string; locationLabel: string }) {
  const [report, setReport] = useState<PromotionCodeReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    fetch(`${endpoint}${query ? `?${query}` : ""}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || "The promo code report could not be loaded.")
        setReport(data as PromotionCodeReport)
      })
      .catch((reason) => {
        if (controller.signal.aborted) return
        setError(reason instanceof Error ? reason.message : "The promo code report could not be loaded.")
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [endpoint, query])

  return (
    <div className="space-y-6">
      <Card className="border-0 shadow-sm">
        <CardContent className="p-6">
          <div className="mb-5">
            <h3 className="font-semibold text-gray-900">Promo codes</h3>
            <p className="mt-1 text-sm text-gray-500">
              How often each code was used {locationLabel}, the classes booked with it, the money taken and the discount given. Refunded purchases are left out.
            </p>
          </div>
          {loading ? (
            <div className="flex items-center justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-violet-600" /></div>
          ) : error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
          ) : report && report.codes.length > 0 ? (
            <ReportTable rows={report.codes} nameLabel="Code" showDiscount />
          ) : (
            <p className="rounded-xl border border-dashed p-8 text-center text-sm text-gray-500">No promo codes were used in this period.</p>
          )}
        </CardContent>
      </Card>

      {!loading && !error && report && report.offers.length > 0 ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="mb-5">
              <h3 className="font-semibold text-gray-900">Special offers</h3>
              <p className="mt-1 text-sm text-gray-500">Offers bought through their own link in this period.</p>
            </div>
            <ReportTable rows={report.offers} nameLabel="Offer" showDiscount={false} />
          </CardContent>
        </Card>
      ) : null}

      {!loading && !error && report && report.totals.length > 0 ? (
        <p className="text-sm text-gray-500">
          Total:{" "}
          {report.totals
            .map((total) => `${total.uses} use${total.uses === 1 ? "" : "s"}, ${money(total.moneyTakenMinor, total.currency)} taken, ${money(total.discountMinor, total.currency)} discount`)
            .join(" · ")}
        </p>
      ) : null}
    </div>
  )
}
