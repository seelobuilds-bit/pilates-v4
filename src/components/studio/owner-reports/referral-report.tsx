"use client"

import { useEffect, useMemo, useState } from "react"
import { Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import type { ReferralReport as ReferralReportData } from "@/lib/referral-reports-logic"
import { CsvButton, formatDay, formatMoney, periodQuery, ReportPeriodPicker, StatTiles, type ReportPeriod } from "./report-period"

type Response = ReferralReportData & { period: { firstDay: string; lastDay: string; days: number }; timeZone: string }

const ENDPOINT = "/api/studio/referrals/report"

// Marketing > Offers > Refer a friend > Report: how sharing turned into friends, sales and rewards.
export function ReferralReport() {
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

  const totals = data?.totals
  const timeZone = data?.timeZone || "UTC"

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Refer a friend report</h2>
          <p className="mt-1 max-w-3xl text-sm text-gray-500">
            Friends who joined through a member&apos;s link in this period, and everything they have done since. Rewards are the ones given in this period.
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
          <StatTiles
            items={[
              { label: "Friends joined", value: totals.friendsJoined },
              { label: "Friends who booked", value: totals.friendsBooked },
              { label: "Friends who paid", value: totals.friendsPaid },
              { label: "Money friends spent", value: formatMoney(totals.friendsMoney, "0"), note: "After refunds" },
              { label: "Rewards given", value: totals.rewardsGiven },
              { label: "Rewards used", value: totals.rewardsUsed },
              { label: "Cost of rewards used", value: formatMoney(totals.rewardsCost, "0"), note: "Discount members got" },
              {
                label: "Link opens (all time)",
                value: totals.linkOpensAllTime,
                note: `${totals.linksShared} member links · opens have no dates, so this is not for the period`,
              },
            ]}
          />

          <Card className="border-0 shadow-sm">
            <CardContent className="p-5">
              <h3 className="font-semibold text-gray-900">What friends bought</h3>
              <p className="mt-1 text-sm text-gray-500">Number of purchases. Renewals, gifts and online courses are not counted here but are in the money total.</p>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {([
                  ["Drop-in classes", totals.purchases.single],
                  ["Intro offers", totals.purchases.intro],
                  ["Class packs", totals.purchases.pack],
                  ["Memberships", totals.purchases.membership],
                ] as const).map(([label, value]) => (
                  <div key={label} className="rounded-lg bg-gray-50 p-3">
                    <p className="text-xl font-semibold tabular-nums text-gray-900">{value}</p>
                    <p className="text-xs text-gray-500">{label}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold text-gray-900">Top members</h3>
                  <p className="text-sm text-gray-500">Members whose friends joined, or who got a reward, in this period.</p>
                </div>
                <CsvButton href={`${ENDPOINT}?${query}&download=members`} disabled={data.referrers.length === 0} />
              </div>
              {data.referrers.length === 0 ? (
                <p className="mt-4 text-sm text-gray-500">No friends joined in this period.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-gray-500">
                        <th className="py-2 pr-3 font-medium">Member</th>
                        <th className="py-2 pr-3 text-right font-medium">Friends joined</th>
                        <th className="py-2 pr-3 text-right font-medium">Friends who paid</th>
                        <th className="py-2 pr-3 text-right font-medium">Money from their friends</th>
                        <th className="py-2 pr-3 text-right font-medium">Rewards earned</th>
                        <th className="py-2 text-right font-medium">Rewards used</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.referrers.slice(0, 50).map((row) => (
                        <tr key={row.memberId} className="border-b last:border-0">
                          <td className="py-2 pr-3">
                            <p className="font-medium text-gray-900">{row.name}</p>
                            <p className="text-xs text-gray-500">{row.email}</p>
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">{row.friendsJoined}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{row.friendsPaid}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{formatMoney(row.money, "–")}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{row.rewardsEarned}</td>
                          <td className="py-2 text-right tabular-nums">{row.rewardsUsed}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.referrers.length > 50 ? <p className="mt-2 text-xs text-gray-500">Showing the top 50. The CSV has all {data.referrers.length}.</p> : null}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold text-gray-900">Friends who joined</h3>
                  <p className="text-sm text-gray-500">Newest first.</p>
                </div>
                <CsvButton href={`${ENDPOINT}?${query}&download=friends`} disabled={data.friends.length === 0} />
              </div>
              {data.friends.length === 0 ? (
                <p className="mt-4 text-sm text-gray-500">No friends joined in this period.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-gray-500">
                        <th className="py-2 pr-3 font-medium">Friend</th>
                        <th className="py-2 pr-3 font-medium">Referred by</th>
                        <th className="py-2 pr-3 font-medium">Joined</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 font-medium">First purchase</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.friends.map((row) => (
                        <tr key={row.referralId} className="border-b last:border-0">
                          <td className="py-2 pr-3 font-medium text-gray-900">{row.friendName}</td>
                          <td className="py-2 pr-3 text-gray-700">{row.referrerName}</td>
                          <td className="py-2 pr-3 whitespace-nowrap text-gray-700">{formatDay(row.joinedAt, timeZone)}</td>
                          <td className="py-2 pr-3">
                            <Badge variant="outline" className="rounded-full font-normal">{row.statusLabel}</Badge>
                          </td>
                          <td className="py-2 text-gray-700">
                            {row.firstPurchase ? (
                              <span>
                                {row.firstPurchase.label}
                                <span className="block text-xs text-gray-500">{formatDay(row.firstPurchase.at, timeZone)}</span>
                              </span>
                            ) : row.booked ? (
                              "Booked, nothing bought yet"
                            ) : (
                              "Nothing yet"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.friendRowsHidden > 0 ? (
                    <p className="mt-2 text-xs text-gray-500">Showing the newest {data.friends.length}. The CSV has all {data.friends.length + data.friendRowsHidden}.</p>
                  ) : null}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  )
}
