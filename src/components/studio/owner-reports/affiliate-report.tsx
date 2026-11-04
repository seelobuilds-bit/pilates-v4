"use client"

import { useEffect, useMemo, useState } from "react"
import { Info, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import type { AffiliateReport as AffiliateReportData } from "@/lib/affiliate-reports-logic"
import { CsvButton, formatDay, formatMinor, formatMoney, periodQuery, ReportPeriodPicker, StatTiles, type ReportPeriod } from "./report-period"

type Response = AffiliateReportData & { period: { firstDay: string; lastDay: string; days: number }; timeZone: string }

const ENDPOINT = "/api/studio/affiliates/report"

function rate(value: number | null) {
  return value === null ? "–" : `${value}%`
}

// Vault > Affiliates: what each teacher's affiliate links brought in, and the commission.
export function AffiliateReport() {
  const [period, setPeriod] = useState<ReportPeriod>({ days: 90 })
  const [custom, setCustom] = useState({ startDate: "", endDate: "" })
  const [data, setData] = useState<Response | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const query = useMemo(() => periodQuery(period).toString(), [period])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    void fetch(`${ENDPOINT}?${query}`, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error || "The report could not be loaded.")
        if (!cancelled) {
          setData(body)
          if (!custom.startDate) setCustom({ startDate: body.period.firstDay, endDate: body.period.lastDay })
        }
      })
      .catch((reason) => !cancelled && setError(reason instanceof Error ? reason.message : "The report could not be loaded."))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
    // custom is only filled in once, from the first answer.
  }, [query])

  const totals = data?.vault.totals
  const hasLinks = Boolean(data && (data.vault.links.length > 0 || data.store.links.length > 0))

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Affiliate report</h2>
          <p className="mt-1 max-w-3xl text-sm text-gray-500">
            Teachers&apos; affiliate links: who clicked, who signed up or bought through them in this period, and the commission.
          </p>
        </div>
        <ReportPeriodPicker period={period} onChange={setPeriod} custom={custom} onCustomChange={setCustom} />
      </div>

      {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {!data && loading ? (
        <div className="py-8 text-center text-gray-500">
          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
          Loading the report…
        </div>
      ) : null}

      {data && totals ? (
        <div className={`space-y-6 ${loading ? "opacity-60" : ""}`}>
          {!hasLinks ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6 text-sm text-gray-500">No affiliate links yet. Teachers make them from their own Vault and store pages.</CardContent>
            </Card>
          ) : null}

          {data.vault.included && data.vault.links.length > 0 ? (
            <StatTiles
              items={[
                { label: "Sign-ups through links", value: totals.signUps },
                { label: "Sales through links", value: totals.sales },
                { label: "Money taken", value: formatMoney(totals.money, "0") },
                { label: "Estimated commission", value: formatMoney(totals.estimatedCommission, "0"), note: "From each link's commission rate" },
                { label: "Commission owed (recorded)", value: formatMoney(totals.commission.pending, "0") },
                { label: "Commission approved (recorded)", value: formatMoney(totals.commission.approved, "0") },
                { label: "Commission paid (recorded)", value: formatMoney(totals.commission.paid, "0") },
                {
                  label: "Clicks (all time)",
                  value: totals.clicksAllTime,
                  note: `Sign-up rate ${rate(totals.signUpRateAllTime)} · ${totals.activeLinks} of ${totals.links} links on`,
                },
              ]}
            />
          ) : null}

          {data.gaps.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="flex items-center gap-2 font-medium">
                <Info className="h-4 w-4" />
                Not everything is recorded
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {data.gaps.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {data.affiliates.length > 0 ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="font-semibold text-gray-900">By affiliate</h3>
                    <p className="text-sm text-gray-500">Each teacher, all their links together.</p>
                  </div>
                  <CsvButton href={`${ENDPOINT}?${query}&download=affiliates`} />
                </div>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-gray-500">
                        <th className="py-2 pr-3 font-medium">Affiliate</th>
                        <th className="py-2 pr-3 text-right font-medium">Links</th>
                        <th className="py-2 pr-3 text-right font-medium">Clicks (all time)</th>
                        <th className="py-2 pr-3 text-right font-medium">Sign-ups</th>
                        <th className="py-2 pr-3 text-right font-medium">Sales</th>
                        <th className="py-2 pr-3 text-right font-medium">Money taken</th>
                        <th className="py-2 pr-3 text-right font-medium">Estimated commission</th>
                        <th className="py-2 text-right font-medium">Owed / approved / paid</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.affiliates.map((row) => (
                        <tr key={row.teacherId} className="border-b last:border-0">
                          <td className="py-2 pr-3">
                            <p className="font-medium text-gray-900">{row.name}</p>
                            {row.email ? <p className="text-xs text-gray-500">{row.email}</p> : null}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            {row.courseLinks + row.storeLinks}
                            {row.storeLinks ? <span className="block text-xs text-gray-500">{row.storeLinks} store</span> : null}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">{row.courseLinks ? row.clicksAllTime : "Not recorded"}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{row.courseLinks ? row.signUps : "Not recorded"}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{row.courseLinks ? row.sales : "Not recorded"}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{formatMoney(row.money, "–")}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{formatMoney(row.estimatedCommission, "–")}</td>
                          <td className="py-2 text-right text-xs tabular-nums text-gray-700">
                            {formatMoney(row.commission.pending, "0")} / {formatMoney(row.commission.approved, "0")} / {formatMoney(row.commission.paid, "0")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {hasLinks ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="font-semibold text-gray-900">By link</h3>
                    <p className="text-sm text-gray-500">Course links first, then store links.</p>
                  </div>
                  <CsvButton href={`${ENDPOINT}?${query}&download=links`} />
                </div>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[820px] text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-gray-500">
                        <th className="py-2 pr-3 font-medium">Link</th>
                        <th className="py-2 pr-3 font-medium">Affiliate</th>
                        <th className="py-2 pr-3 text-right font-medium">Clicks (all time)</th>
                        <th className="py-2 pr-3 text-right font-medium">Sign-ups</th>
                        <th className="py-2 pr-3 text-right font-medium">Sales</th>
                        <th className="py-2 pr-3 text-right font-medium">Money taken</th>
                        <th className="py-2 pr-3 text-right font-medium">Commission</th>
                        <th className="py-2 text-right font-medium">Sign-up rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.vault.links.map((link) => (
                        <tr key={link.id} className="border-b last:border-0">
                          <td className="py-2 pr-3">
                            <p className="font-medium text-gray-900">{link.courseTitle}</p>
                            <p className="text-xs text-gray-500">
                              Code {link.code} · {link.commissionPercent}%{link.isActive ? "" : " · off"}
                            </p>
                          </td>
                          <td className="py-2 pr-3 text-gray-700">{link.teacherName}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{link.clicksAllTime}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{link.signUps}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{link.sales}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{formatMinor(link.money, link.currency)}</td>
                          <td className="py-2 pr-3 text-right text-xs tabular-nums text-gray-700">
                            <span className="block text-sm text-gray-900">{formatMinor(link.estimatedCommission, link.currency)} est.</span>
                            {link.recordedSales > 0
                              ? `${formatMinor(link.commission.pending, link.currency)} owed · ${formatMinor(link.commission.approved, link.currency)} approved · ${formatMinor(link.commission.paid, link.currency)} paid`
                              : "No commission entries"}
                          </td>
                          <td className="py-2 text-right tabular-nums">{rate(link.signUpRateAllTime)}</td>
                        </tr>
                      ))}
                      {data.store.links.map((link) => (
                        <tr key={link.id} className="border-b last:border-0">
                          <td className="py-2 pr-3">
                            <p className="font-medium text-gray-900">{link.title}</p>
                            <p className="text-xs text-gray-500">
                              {link.platform} store link{link.code ? ` · code ${link.code}` : ""} · added {formatDay(link.createdAt, data.timeZone)}
                              {link.isActive ? "" : " · off"}
                            </p>
                          </td>
                          <td className="py-2 pr-3 text-gray-700">{link.teacherName}</td>
                          <td colSpan={6} className="py-2 text-right">
                            <Badge variant="outline" className="rounded-full font-normal text-gray-500">Not recorded</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
