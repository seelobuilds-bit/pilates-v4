"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { AlertTriangle, CalendarPlus, CopyPlus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { weekdayPlural } from "@/lib/class-series"
import { formatDateKey } from "@/components/schedule/class-cancel-dialog"

interface TimetableEndings {
  warnWeeks: number
  locationCount?: number
  weekly: {
    lastClassId: string
    classTypeName: string
    locationName: string
    weekday: number
    localTime: string
    lastLocalDate: string
  }[]
  locations: { locationId: string; locationName: string; lastLocalDate: string }[]
}

const HIDDEN_KEY = "current.schedule.timetableEndingHiddenOn"
const SHOWN_AT_FIRST = 3

function todayKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
}

function readHiddenOn() {
  try {
    return window.localStorage.getItem(HIDDEN_KEY)
  } catch {
    return null
  }
}

/**
 * The Schedule page warning: regular weekly classes, or the whole timetable, that
 * stop within the studio's warning time (Features & rules). Each weekly class links
 * to its class page with Extend open; Copy week fills whole weeks at once.
 */
export function TimetableEndingBanner({ onCopyWeek }: { onCopyWeek: () => void }) {
  const [endings, setEndings] = useState<TimetableEndings | null>(null)
  const [hidden, setHidden] = useState(true)
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    setHidden(readHiddenOn() === todayKey())
    let cancelled = false
    fetch("/api/studio/schedule/ending-soon", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: TimetableEndings | null) => {
        if (!cancelled) setEndings(data)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  if (hidden || !endings || (endings.weekly.length === 0 && endings.locations.length === 0)) return null

  const hideForToday = () => {
    try {
      window.localStorage.setItem(HIDDEN_KEY, todayKey())
    } catch {
      // Private windows can refuse storage; hiding still works until the page reloads.
    }
    setHidden(true)
  }

  const visibleWeekly = showAll ? endings.weekly : endings.weekly.slice(0, SHOWN_AT_FIRST)
  const moreCount = endings.weekly.length - visibleWeekly.length
  const singleLocation = (endings.locationCount ?? 1) <= 1

  return (
    <Card className="mb-4 border border-amber-200 bg-amber-50 shadow-sm">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold text-amber-900">
                {endings.locations.length > 0 ? "Your timetable runs out soon" : "Some regular classes stop soon"}
              </p>
              {endings.locations.map((location) => (
                <p key={location.locationId} className="text-sm text-amber-900">
                  {singleLocation
                    ? `The last class on the timetable is on ${formatDateKey(location.lastLocalDate)}. After that, nothing can be booked.`
                    : `${location.locationName}: the last class is on ${formatDateKey(location.lastLocalDate)}. After that, nothing can be booked there.`}
                </p>
              ))}
              {endings.weekly.length > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {visibleWeekly.map((item) => (
                    <li key={item.lastClassId} className="flex flex-col gap-1 text-sm text-amber-950 sm:flex-row sm:items-center sm:gap-3">
                      <span>
                        {item.classTypeName} · {weekdayPlural(item.weekday)} {item.localTime}
                        {singleLocation ? "" : ` · ${item.locationName}`} · last one {formatDateKey(item.lastLocalDate)}
                      </span>
                      <Link
                        href={`/studio/schedule/${item.lastClassId}?extend=1`}
                        className="inline-flex items-center gap-1 text-sm font-medium text-violet-700 hover:underline"
                      >
                        <CalendarPlus className="h-3.5 w-3.5" />
                        Extend
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {moreCount > 0 && (
                <button type="button" className="text-sm font-medium text-amber-900 underline" onClick={() => setShowAll(true)}>
                  … and {moreCount} more weekly class{moreCount === 1 ? "" : "es"}
                </button>
              )}
              <p className="pt-1 text-xs text-amber-800">
                Shown {endings.warnWeeks} week{endings.warnWeeks === 1 ? "" : "s"} before classes run out. Copy week fills a whole week at once.
              </p>
            </div>
          </div>
          <button type="button" onClick={hideForToday} className="rounded p-1 text-amber-700 hover:bg-amber-100" aria-label="Hide for today">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button size="sm" onClick={onCopyWeek}>
            <CopyPlus className="mr-2 h-4 w-4" />
            Copy week
          </Button>
          <Button size="sm" variant="outline" className="bg-white" onClick={hideForToday}>
            Hide for today
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
