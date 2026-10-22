"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  CalendarPlus,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  RefreshCw,
  Repeat,
  Ticket,
  UserX,
  XCircle,
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import type { ClientActivityCategory, ClientActivityEvent, ClientActivityTone } from "@/lib/client-activity-stream"

interface ActivityResponse {
  timeZone: string
  cancellationWindowHours: number
  eventCancellationWindowHours?: number
  total: number
  counts: Record<ClientActivityCategory, number>
  hasMore: boolean
  events: ClientActivityEvent[]
}

const PAGE_SIZE = 100

const FILTERS: Array<{ id: string; label: string; categories: ClientActivityCategory[] }> = [
  { id: "all", label: "Everything", categories: [] },
  { id: "bookings", label: "Bookings", categories: ["booking"] },
  { id: "cancellations", label: "Cancellations", categories: ["cancellation"] },
  { id: "purchases", label: "Purchases & refunds", categories: ["purchase", "membership"] },
  { id: "credits", label: "Credits", categories: ["credit"] },
  { id: "attendance", label: "Attendance", categories: ["attendance"] },
  { id: "waitlist", label: "Waiting list", categories: ["waitlist"] },
]

const TONE_STYLES: Record<ClientActivityTone, { icon: string; headline: string }> = {
  // Not the violet utility classes: the dashboard recolours those to the studio's brand
  // colour, and a red brand would make every booking look like a cancellation.
  violet: { icon: "bg-gray-900 text-white", headline: "text-gray-800" },
  red: { icon: "bg-red-100 text-red-700", headline: "text-red-700" },
  emerald: { icon: "bg-emerald-100 text-emerald-700", headline: "text-emerald-700" },
  blue: { icon: "bg-blue-100 text-blue-700", headline: "text-blue-700" },
  amber: { icon: "bg-amber-100 text-amber-800", headline: "text-amber-800" },
  gray: { icon: "bg-gray-100 text-gray-600", headline: "text-gray-600" },
}

function ActivityIcon({ event }: { event: ClientActivityEvent }) {
  const className = "h-4 w-4"
  if (event.category === "booking") return <CalendarPlus className={className} />
  if (event.category === "cancellation") return <XCircle className={className} />
  if (event.category === "attendance") return event.tone === "emerald" ? <CheckCircle2 className={className} /> : <UserX className={className} />
  if (event.category === "purchase") return <CreditCard className={className} />
  if (event.category === "membership") return <Repeat className={className} />
  if (event.category === "waitlist") return <Clock className={className} />
  return <Ticket className={className} />
}

export function ClientActivityStream({
  endpoint,
  classLinkBase,
  refreshKey = 0,
}: {
  // Passed in by the page (not hard-coded here) so the demo copy of the page can point at the demo API.
  endpoint: string
  classLinkBase: string
  refreshKey?: number
}) {
  const [data, setData] = useState<ActivityResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filterId, setFilterId] = useState("all")
  const [limit, setLimit] = useState(PAGE_SIZE)

  const activeFilter = FILTERS.find((filter) => filter.id === filterId) || FILTERS[0]

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ limit: String(limit) })
      if (activeFilter.categories.length > 0) params.set("categories", activeFilter.categories.join(","))
      const res = await fetch(`${endpoint}?${params.toString()}`)
      if (!res.ok) throw new Error("Request failed")
      setData(await res.json())
    } catch {
      setError("Could not load this customer's activity. Please try again.")
    } finally {
      setLoading(false)
    }
  }, [endpoint, limit, activeFilter])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const days = useMemo(() => {
    const grouped: Array<{ dateKey: string; dayLabel: string; events: ClientActivityEvent[] }> = []
    for (const event of data?.events || []) {
      const current = grouped[grouped.length - 1]
      if (current && current.dateKey === event.dateKey) {
        current.events.push(event)
      } else {
        grouped.push({ dateKey: event.dateKey, dayLabel: event.dayLabel, events: [event] })
      }
    }
    return grouped
  }, [data])

  const countFor = (categories: ClientActivityCategory[]) => {
    if (!data) return null
    const all = Object.values(data.counts).reduce((total, value) => total + value, 0)
    return categories.length === 0 ? all : categories.reduce((total, category) => total + (data.counts[category] || 0), 0)
  }

  const timeZoneLabel = !data ? "" : data.timeZone === "Europe/Dublin" ? "Irish time" : `${data.timeZone.replaceAll("_", " ")} time`

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="text-lg font-semibold text-gray-900">Customer activity</h3>
            <p className="mt-0.5 text-sm text-gray-500">
              Everything that has happened on this account, newest first: what they booked, how they paid, where each credit
              came from, cancellations and purchases.{timeZoneLabel ? ` All times are ${timeZoneLabel}.` : ""}
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading} className="shrink-0">
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Refresh
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {FILTERS.map((filter) => {
            const count = countFor(filter.categories)
            const active = filter.id === filterId
            if (count === 0 && filter.id !== "all" && !active) return null
            return (
              <button
                key={filter.id}
                type="button"
                onClick={() => {
                  setFilterId(filter.id)
                  setLimit(PAGE_SIZE)
                }}
                className={`rounded-full border px-3 py-1 text-sm font-medium transition ${
                  active ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
                }`}
              >
                {filter.label}
                {count !== null ? <span className={`ml-1.5 ${active ? "text-gray-300" : "text-gray-400"}`}>{count}</span> : null}
              </button>
            )
          })}
        </div>

        {data && data.cancellationWindowHours ? (
          <p className="mt-3 text-xs text-gray-500">
            Cancellation rule: a customer who cancels {data.cancellationWindowHours} hours or more before class gets their credit back.
            Later than that, the credit is not returned.
            {data.eventCancellationWindowHours && data.eventCancellationWindowHours !== data.cancellationWindowHours
              ? ` For events the window is ${data.eventCancellationWindowHours} hours.`
              : null}
          </p>
        ) : null}

        <div className="mt-5">
          {error ? (
            <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</p>
          ) : !data && loading ? (
            <div className="flex items-center justify-center py-16 text-gray-500">
              <Loader2 className="mr-3 h-5 w-5 animate-spin" />
              Loading activity…
            </div>
          ) : days.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-8 text-center text-sm text-gray-500">
              Nothing recorded here yet.
            </p>
          ) : (
            <div className="space-y-6">
              {days.map((day) => (
                <section key={day.dateKey}>
                  <h4 className="sticky top-0 z-10 -mx-1 mb-2 bg-white/95 px-1 py-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 backdrop-blur">
                    {day.dayLabel}
                  </h4>
                  <ol className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                    {day.events.map((event) => {
                      const tone = TONE_STYLES[event.tone]
                      return (
                        <li key={event.id} className="flex gap-3 p-3 sm:gap-4 sm:p-4">
                          <div className="w-[68px] shrink-0 pt-1 font-mono text-sm tabular-nums text-gray-900" title={event.at}>
                            {event.timeLabel}
                          </div>
                          <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${tone.icon}`}>
                            <ActivityIcon event={event} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                              <p className="font-semibold text-gray-900">
                                {event.classSessionId ? (
                                  <Link href={`${classLinkBase}/${event.classSessionId}`} className="hover:underline">
                                    {event.title}
                                  </Link>
                                ) : (
                                  event.title
                                )}
                              </p>
                              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                                {event.creditDelta !== null && event.creditDelta !== 0 ? (
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                      event.creditDelta > 0 ? "bg-emerald-100 text-emerald-700" : "bg-gray-900 text-white"
                                    }`}
                                  >
                                    {event.creditDelta > 0 ? "+" : "−"}
                                    {Math.abs(event.creditDelta)} credit{Math.abs(event.creditDelta) === 1 ? "" : "s"}
                                  </span>
                                ) : null}
                                {event.amountLabel ? (
                                  <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">{event.amountLabel}</span>
                                ) : null}
                              </div>
                            </div>
                            {event.headline ? <p className={`mt-0.5 text-sm font-medium ${tone.headline}`}>{event.headline}</p> : null}
                            {event.details.map((line) => (
                              <p key={line} className="mt-0.5 text-sm text-gray-500">
                                {line}
                              </p>
                            ))}
                          </div>
                        </li>
                      )
                    })}
                  </ol>
                </section>
              ))}
              {data?.hasMore ? (
                <div className="text-center">
                  <Button type="button" variant="outline" onClick={() => setLimit((current) => current + PAGE_SIZE * 2)} disabled={loading}>
                    {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Show older activity ({data.total - data.events.length} more)
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
