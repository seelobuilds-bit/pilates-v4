"use client"

// The week of the schedule: seven columns on a computer, one day under another on a phone.
// Used by the Schedule page and by the schedule on an instructor's profile, so both look the same.

import type { ReactNode } from "react"
import { Ban } from "lucide-react"
import { formatLocalDate } from "@/lib/date-locale"

const DAY_NAMES = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]

export function ScheduleWeekGrid<C extends { id: string }, B extends { id: string }>({
  weekDates,
  classesByDay,
  blockedByDay,
  renderClass,
  renderBlocked,
  renderDayAction,
  onOpenDay,
  minColumnHeight = 360,
}: {
  /** Monday to Sunday. */
  weekDates: Date[]
  classesByDay: Record<number, C[]>
  blockedByDay: Record<number, B[]>
  renderClass: (cls: C, density: "compact" | "roomy") => ReactNode
  renderBlocked: (item: B, compact: boolean) => ReactNode
  /** Something beside each day's name, e.g. "Add" or "Paste". */
  renderDayAction?: (date: Date) => ReactNode
  /** Pressing a day's name opens that day. */
  onOpenDay?: (index: number) => void
  minColumnHeight?: number
}) {
  const todayKey = new Date().toDateString()

  return (
    <>
      {/* Phone: one day under another */}
      <div className="space-y-3 md:hidden">
        {weekDates.map((date, index) => {
          const isToday = todayKey === date.toDateString()
          const dayList = classesByDay[index] || []
          const dayBlocked = blockedByDay[index] || []
          return (
            <div key={index} className={`rounded-xl border p-3 ${isToday ? "border-violet-200 bg-violet-50/60" : "border-gray-100 bg-white"}`}>
              <div className="mb-2 flex items-center justify-between gap-3">
                <div className="flex items-baseline gap-2">
                  <p className={`text-xs font-semibold ${isToday ? "text-violet-700" : "text-gray-500"}`}>{DAY_NAMES[index]}</p>
                  <p className={`text-lg font-bold ${isToday ? "text-violet-700" : "text-gray-900"}`}>
                    {formatLocalDate(date, { month: "short", day: "numeric" })}
                  </p>
                  <p className="text-xs text-gray-400">
                    {dayList.length} class{dayList.length !== 1 ? "es" : ""}
                  </p>
                </div>
                {renderDayAction?.(date)}
              </div>
              <div className="space-y-2">
                {dayBlocked.map((item) => renderBlocked(item, false))}
                {dayList.length > 0
                  ? dayList.map((cls) => renderClass(cls, "roomy"))
                  : dayBlocked.length === 0 && <p className="py-2 text-center text-xs text-gray-400">No classes</p>}
              </div>
            </div>
          )
        })}
      </div>

      {/* Computer: seven columns */}
      <div className="app-scrollbar hidden overflow-x-auto pb-1 md:block">
        <div className="grid min-w-[980px] grid-cols-7 gap-3">
          {weekDates.map((date, index) => {
            const isToday = todayKey === date.toDateString()
            const dayList = classesByDay[index] || []
            const dayBlocked = blockedByDay[index] || []
            const heading = (
              <>
                <p className={`text-[11px] font-semibold tracking-wide ${isToday ? "text-violet-700" : "text-gray-500"}`}>
                  {DAY_NAMES[index]} <span className={`text-base font-bold ${isToday ? "text-violet-700" : "text-gray-900"}`}>{date.getDate()}</span>
                </p>
                <p className="text-[11px] text-gray-400">
                  {dayList.length} class{dayList.length !== 1 ? "es" : ""}
                  {dayBlocked.length > 0 ? <span className="text-red-500"> · {dayBlocked.length} time off</span> : null}
                </p>
              </>
            )
            return (
              <div key={`head-${index}`} className={`flex items-center justify-between rounded-lg px-2.5 py-2 ${isToday ? "bg-violet-100" : "bg-gray-50"}`}>
                {onOpenDay ? (
                  <button type="button" className="min-w-0 text-left" title="Open this day" onClick={() => onOpenDay(index)}>
                    {heading}
                  </button>
                ) : (
                  <div className="min-w-0">{heading}</div>
                )}
                {renderDayAction?.(date)}
              </div>
            )
          })}

          {weekDates.map((_, index) => {
            const dayList = classesByDay[index] || []
            const dayBlocked = blockedByDay[index] || []
            return (
              <div key={`day-${index}`} className="space-y-2" style={{ minHeight: minColumnHeight }}>
                {dayBlocked.map((item) => renderBlocked(item, true))}
                {dayList.length > 0
                  ? dayList.map((cls) => renderClass(cls, "compact"))
                  : dayBlocked.length === 0 && <p className="pt-4 text-center text-xs text-gray-400">No classes</p>}
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}

function formatTimeOffRange(startTime: string, endTime: string) {
  const options: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", hour12: true }
  return `${new Date(startTime).toLocaleTimeString("en-US", options)} – ${new Date(endTime).toLocaleTimeString("en-US", options)}`
}

/** An instructor's time off in a day's column. Only shown once the schedule has loaded in the browser. */
export function ScheduleTimeOffCard({
  startTime,
  endTime,
  reason,
  who,
  compact,
}: {
  startTime: string
  endTime: string
  reason?: string | null
  /** "Ana M." on the studio schedule; left out on an instructor's own schedule. */
  who?: string | null
  compact: boolean
}) {
  const details = [who, reason].filter(Boolean).join(" · ")
  return (
    <div className={`rounded-lg border border-red-100 border-l-[3px] border-l-red-400 bg-red-50/70 ${compact ? "px-2.5 py-2" : "p-3"}`}>
      <p className="flex items-center gap-1 text-[11px] font-semibold text-red-700">
        <Ban className="h-3 w-3" />
        Time off · {formatTimeOffRange(startTime, endTime)}
      </p>
      {details ? <p className="mt-0.5 truncate text-[11px] text-red-600">{details}</p> : null}
    </div>
  )
}

/**
 * One colour per location, in the studio's location order: the small dot on cards, columns and the
 * location picker. Fixed colours (not the studio's), so six locations never share one.
 */
// Kept in a component file so Tailwind sees these class names.
export const LOCATION_DOT_COLORS = ["bg-indigo-500", "bg-blue-500", "bg-emerald-500", "bg-amber-500", "bg-pink-500", "bg-teal-500"]

export function locationDotColors(locationIds: string[]) {
  const map: Record<string, string> = {}
  locationIds.forEach((id, index) => {
    map[id] = LOCATION_DOT_COLORS[index % LOCATION_DOT_COLORS.length]
  })
  return map
}
