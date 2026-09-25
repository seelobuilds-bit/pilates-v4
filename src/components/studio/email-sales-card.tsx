"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Loader2, ShoppingBag } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import type { EmailSalesSummary } from "@/lib/marketing/email-sales"

function formatMoney(value: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(value)
  } catch {
    return `${value.toFixed(2)} ${currency}`
  }
}

function formatDay(iso: string) {
  return new Date(iso).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric" })
}

/** "Sales after this email" for a campaign or an automation, loaded on its own so the page never waits for it. */
export function EmailSalesCard({ kind, id }: { kind: "campaign" | "automation"; id: string }) {
  const [sales, setSales] = useState<EmailSalesSummary | null>(null)
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await fetch(`/api/studio/${kind === "campaign" ? "campaigns" : "automations"}/${id}/sales`, { cache: "no-store" })
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (!res.ok || !data?.sales) throw new Error(data?.error || "Failed to load sales")
        setSales(data.sales as EmailSalesSummary)
        setStatus("ready")
      } catch (error) {
        if (cancelled) return
        console.error("Failed to load sales after email", error)
        setStatus("error")
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [kind, id])

  const days = sales?.windowDays ?? 7
  const explanation = `A sale counts when someone buys within ${days} ${days === 1 ? "day" : "days"} of opening or clicking this email. Refunds are taken off. If two emails could claim the same sale, the most recent one gets it, so no sale is counted twice.`

  return (
    <Card className="border-0 shadow-sm" data-testid="email-sales-card">
      <CardContent className="space-y-4 p-6">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-5 w-5 text-emerald-600" />
            <h2 className="text-lg font-semibold text-gray-900">Sales after this email</h2>
          </div>
          <p className="text-xs text-gray-500">
            Within {days} {days === 1 ? "day" : "days"} of opening or clicking
          </p>
        </div>

        {status === "loading" ? (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Working out sales…
          </div>
        ) : status === "error" || !sales ? (
          <p className="text-sm text-red-600">Sales couldn&apos;t be loaded. Refresh the page to try again.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2 text-sm">
              <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-800">
                {sales.buyers} {sales.buyers === 1 ? "person" : "people"} bought
              </span>
              <span className="rounded-full bg-gray-100 px-3 py-1 font-medium text-gray-700">
                {sales.purchaseCount} {sales.purchaseCount === 1 ? "purchase" : "purchases"}
              </span>
              <span className="rounded-full bg-gray-100 px-3 py-1 font-medium text-gray-700 tabular-nums">
                {sales.totals.length > 0
                  ? `${sales.totals.map((total) => formatMoney(total.value, total.currency)).join(" + ")} after refunds`
                  : "No sales value yet"}
              </span>
              <span className="rounded-full bg-gray-100 px-3 py-1 text-gray-500">
                {sales.engagedPeople} opened or clicked
              </span>
            </div>

            {sales.rows.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-gray-100">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wide text-gray-500">
                      <th className="px-3 py-2 font-medium">Customer</th>
                      <th className="px-3 py-2 font-medium">Bought</th>
                      <th className="px-3 py-2 text-right font-medium">Value</th>
                      <th className="px-3 py-2 font-medium">When</th>
                      <th className="px-3 py-2 font-medium">After they</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.rows.map((row) => (
                      <tr key={row.purchaseId} className="border-b border-gray-50 last:border-0">
                        <td className="px-3 py-2">
                          <Link href={`/studio/clients/${row.clientId}`} className="font-medium text-gray-900 hover:text-violet-700">
                            {row.clientName}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-gray-700">{row.label}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-900">{formatMoney(row.value, row.currency)}</td>
                        <td className="px-3 py-2 text-gray-600">{formatDay(row.at)}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              row.engagement === "clicked" ? "bg-teal-50 text-teal-700" : "bg-gray-100 text-gray-600"
                            }`}
                          >
                            {row.engagement === "clicked" ? "clicked" : "opened"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-gray-500">
                No purchases yet from people who opened or clicked this email.
              </p>
            )}
          </>
        )}

        <p className="text-xs leading-5 text-gray-500">
          {explanation} Automatic membership renewals, online-course payments, payments that only settle old unpaid fees, gifts received and credits added by staff are not counted as sales.
        </p>
      </CardContent>
    </Card>
  )
}
