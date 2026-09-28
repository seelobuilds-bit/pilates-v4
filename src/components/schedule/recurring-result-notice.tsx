"use client"

import Link from "next/link"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"

export interface RecurringSkippedWeek {
  startTime: string
  text: string
}

// The weeks "Make recurring" could not add, from the schedule API's answer:
// `conflicts` (instructor or room already busy) and `skippedDates` (instructor blocked time).
export function recurringSkippedWeeks(data: unknown): RecurringSkippedWeek[] {
  const body = (data && typeof data === "object" ? data : {}) as {
    conflicts?: { date?: string; conflictType?: string; details?: string }[]
    skippedDates?: { date?: string }[]
  }
  const weeks: RecurringSkippedWeek[] = []
  for (const conflict of Array.isArray(body.conflicts) ? body.conflicts : []) {
    if (!conflict?.date) continue
    const details = conflict.details || "another class"
    weeks.push({
      startTime: conflict.date,
      text:
        conflict.conflictType === "teacher"
          ? `the instructor is already teaching ${details}`
          : `${details} already has the room`,
    })
  }
  for (const skipped of Array.isArray(body.skippedDates) ? body.skippedDates : []) {
    if (skipped?.date) weeks.push({ startTime: skipped.date, text: "the instructor has blocked this time" })
  }
  return weeks.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
}

function formatDay(value: string, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-IE", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone })
      .format(new Date(value))
      .replace(",", "")
  } catch {
    return new Date(value).toDateString()
  }
}

/**
 * What "Make recurring" did: how many classes were added and, when some weeks were
 * skipped, exactly which ones and why, so a clash with an older class is never silent.
 * Only redirects by itself when nothing was skipped.
 */
export function RecurringResultNotice({
  created,
  skipped,
  timeZone,
  scheduleHref,
}: {
  created: number
  skipped: readonly RecurringSkippedWeek[]
  timeZone: string
  scheduleHref: string
}) {
  return (
    <div className="space-y-3">
      <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
        <p className="text-emerald-800 font-medium">
          ✓ Created {created} class{created === 1 ? "" : "es"}
        </p>
        {skipped.length === 0 && <p className="text-emerald-600 text-sm mt-1">Redirecting to schedule...</p>}
      </div>
      {skipped.length > 0 && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
            <p className="text-amber-900 text-sm font-medium">
              {skipped.length} week{skipped.length === 1 ? " was" : "s were"} skipped, so there is no class then:
            </p>
          </div>
          <ul className="space-y-1 text-sm text-amber-900">
            {skipped.slice(0, 30).map((week) => (
              <li key={`${week.startTime}-${week.text}`}>
                <span className="font-medium tabular-nums">{formatDay(week.startTime, timeZone)}</span>
                <span className="text-amber-800">: {week.text}</span>
              </li>
            ))}
            {skipped.length > 30 && <li className="text-amber-800">… and {skipped.length - 30} more</li>}
          </ul>
          <Button asChild size="sm" variant="outline">
            <Link href={scheduleHref}>Back to schedule</Link>
          </Button>
        </div>
      )}
    </div>
  )
}
