"use client"

// The Day view: one day as a timeline, hours down the side and, when the whole studio is
// showing, one column per location. Each class sits at its start time and is as tall as it
// is long, so a busy morning across several studios reads at a glance. Classes that overlap
// in the same location sit side by side.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { getDatePartsInTimeZone } from "@/lib/timezone"
import { getClassTimeZone, type ScheduleCardClass, type TimelineCardSize } from "./schedule-class-card"

export type TimelineColumn = { id: string; name: string; dot: string | null }

/** 2px a minute (120px an hour): a 40-minute class has room for who's booked. */
const PX_PER_MINUTE = 2
const MIN_CARD_HEIGHT = 52
const CARD_GAP = 3
const GUTTER = 60
const MIN_COLUMN_WIDTH = 160

function minutesOfDay(value: string | Date, timeZone: string) {
  const [hours, minutes] = getDatePartsInTimeZone(value, timeZone).time.split(":").map(Number)
  return hours * 60 + minutes
}

function hourLabel(hour: number) {
  const h = hour % 24
  if (h === 0) return "12 AM"
  if (h === 12) return "12 PM"
  return h < 12 ? `${h} AM` : `${h - 12} PM`
}

type Placed<T> = { cls: T; start: number; top: number; height: number; lane: number; lanes: number; size: TimelineCardSize }

/** Positions for one column; overlapping classes share the width. */
function placeClasses<T extends ScheduleCardClass>(classes: T[], dayStart: number): Placed<T>[] {
  const items = classes
    .map((cls) => {
      const start = minutesOfDay(cls.startTime, getClassTimeZone(cls))
      const length = Math.max(5, Math.round((new Date(cls.endTime).getTime() - new Date(cls.startTime).getTime()) / 60000))
      const end = Math.min(24 * 60, start + length)
      const height = Math.max(MIN_CARD_HEIGHT, (end - start) * PX_PER_MINUTE - CARD_GAP)
      // A short class still takes up its card's height on screen, so overlaps count that.
      const shownEnd = Math.max(end, start + (height + CARD_GAP) / PX_PER_MINUTE)
      return { cls, start, shownEnd, height }
    })
    .sort((a, b) => a.start - b.start || b.shownEnd - a.shownEnd)

  const placed: Placed<T>[] = []
  let group: Array<(typeof items)[number] & { lane: number }> = []
  let laneEnds: number[] = []
  let groupEnd = -1
  const finishGroup = () => {
    for (const item of group) {
      placed.push({
        cls: item.cls,
        start: item.start,
        top: (item.start - dayStart) * PX_PER_MINUTE,
        height: item.height,
        lane: item.lane,
        lanes: laneEnds.length,
        size: item.height >= 76 ? "full" : item.height >= 62 ? "short" : "slim",
      })
    }
    group = []
    laneEnds = []
  }
  for (const item of items) {
    if (item.start >= groupEnd) {
      finishGroup()
      groupEnd = -1
    }
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= item.start)
    if (lane === -1) {
      lane = laneEnds.length
      laneEnds.push(item.shownEnd)
    } else {
      laneEnds[lane] = item.shownEnd
    }
    group.push({ ...item, lane })
    groupEnd = Math.max(groupEnd, item.shownEnd)
  }
  finishGroup()
  return placed
}

/** Earliest start and latest end (minutes after midnight, each class in its own time) of a set of classes. */
function minuteSpan(classes: ScheduleCardClass[]) {
  let earliest = 24 * 60
  let latest = 0
  for (const cls of classes) {
    const start = minutesOfDay(cls.startTime, getClassTimeZone(cls))
    const length = Math.round((new Date(cls.endTime).getTime() - new Date(cls.startTime).getTime()) / 60000)
    earliest = Math.min(earliest, start)
    latest = Math.max(latest, Math.min(24 * 60, start + Math.max(length, MIN_CARD_HEIGHT / PX_PER_MINUTE)))
  }
  return classes.length > 0 ? { start: earliest, end: latest } : null
}

/**
 * The studio's opening hours for the Day view: from the earliest class to the latest one in the
 * whole week, across every location, rounded out to whole hours and never shorter than 7am to 8pm.
 * Every day then shows the full studio day, so a quiet Sunday doesn't shrink to a few hours.
 */
export function studioDayHours(weekClasses: ScheduleCardClass[]) {
  const span = minuteSpan(weekClasses)
  return {
    start: Math.max(0, Math.floor(Math.min(span?.start ?? 7 * 60, 7 * 60) / 60) * 60),
    end: Math.min(24 * 60, Math.ceil(Math.max(span?.end ?? 20 * 60, 20 * 60) / 60) * 60),
  }
}

export function DayTimeline<T extends ScheduleCardClass & { locationId: string }>({
  classes,
  columns,
  isToday,
  timeZone,
  renderCard,
  onColumnClick,
  hours: studioHours,
  dayKey,
  columnOf,
  minColumnWidth = MIN_COLUMN_WIDTH,
  laneMinWidth,
  highlightColumnId = null,
  nowColumnId = null,
  columnActionLabel = "Show only",
}: {
  /** Which column a class goes in (default: its location). The week timetable uses the day. */
  columnOf?: (cls: T) => string
  minColumnWidth?: number
  /** When set, a busy column widens so classes at the same time each keep at least this width. */
  laneMinWidth?: number
  /** A column drawn a little darker (today in the week timetable). */
  highlightColumnId?: string | null
  /** Draw the "now" line in this column only (the week timetable); otherwise across all columns. */
  nowColumnId?: string | null
  /** Tooltip on a column's heading, before its name. */
  columnActionLabel?: string
  classes: T[]
  /** The studio day to show (see studioDayHours); the day's own classes always fit as well. */
  hours?: { start: number; end: number }
  /** Changes when another day is shown, so the view scrolls to its first class again. */
  dayKey?: string
  /** One per location when the whole studio is showing; one column otherwise. */
  columns: TimelineColumn[]
  isToday: boolean
  /** Studio time, for the "now" line. */
  timeZone: string
  /** `lanes`: how many classes share the column's width at that time. */
  renderCard: (cls: T, size: TimelineCardSize, wide: boolean, lanes: number) => ReactNode
  onColumnClick?: (columnId: string) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!isToday) return
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [isToday])

  const singleColumn = columns.length <= 1

  const { dayStart, dayEnd, firstClassMinute, placedByColumn } = useMemo(() => {
    const span = minuteSpan(classes)
    const base = studioHours ?? studioDayHours(classes)
    const start = Math.floor(Math.min(base.start, span?.start ?? base.start) / 60) * 60
    const end = Math.min(24 * 60, Math.ceil(Math.max(base.end, span?.end ?? base.end) / 60) * 60)
    const byColumn = new Map<string, Placed<T>[]>()
    for (const column of columns) {
      const inColumn = singleColumn ? classes : classes.filter((cls) => (columnOf ? columnOf(cls) : cls.locationId) === column.id)
      byColumn.set(column.id, placeClasses(inColumn, start))
    }
    return { dayStart: start, dayEnd: end, firstClassMinute: span?.start ?? null, placedByColumn: byColumn }
  }, [classes, columns, singleColumn, studioHours, columnOf])

  const height = (dayEnd - dayStart) * PX_PER_MINUTE
  const hours: number[] = []
  for (let minute = dayStart; minute <= dayEnd; minute += 60) hours.push(minute / 60)
  const nowMinute = isToday ? minutesOfDay(new Date(now), timeZone) : null
  const showNow = nowMinute !== null && nowMinute >= dayStart && nowMinute <= dayEnd

  // Open on "now" when looking at today, otherwise on the day's first class.
  useEffect(() => {
    const box = scrollRef.current
    if (!box) return
    const target = showNow && nowMinute !== null ? nowMinute - 60 : firstClassMinute !== null ? firstClassMinute - 15 : dayStart
    box.scrollTop = Math.max(0, (target - dayStart) * PX_PER_MINUTE)
    // Only when another day is shown, not on every refresh.
  }, [dayKey, isToday, dayStart])

  // Each column's width: busy columns (several classes at once) get more room when laneMinWidth is set.
  const columnWidths = columns.map((column) => {
    const lanes = Math.max(1, ...(placedByColumn.get(column.id) || []).map((item) => item.lanes))
    return { min: singleColumn ? 0 : Math.max(minColumnWidth, laneMinWidth ? lanes * laneMinWidth : 0), share: laneMinWidth ? lanes : 1 }
  })
  const gridColumns = `${GUTTER}px ${columnWidths.map((width) => `minmax(${width.min}px, ${width.share}fr)`).join(" ") || "1fr"}`
  const minWidth = singleColumn ? undefined : GUTTER + columnWidths.reduce((sum, width) => sum + width.min + 1, 0)
  const nowTop = showNow && nowMinute !== null ? (nowMinute - dayStart) * PX_PER_MINUTE + 8 : null

  return (
    <div
      ref={scrollRef}
      className="app-scrollbar relative max-h-[calc(100dvh-20rem)] min-h-[420px] overflow-auto overscroll-contain rounded-xl border border-gray-100 bg-white"
    >
      <div style={{ minWidth }}>
        {!singleColumn ? (
          <div className="sticky top-0 z-20 grid border-b border-gray-100 bg-white/95 backdrop-blur" style={{ gridTemplateColumns: gridColumns }}>
            <div className="sticky left-0 z-10 bg-white/95" />
            {columns.map((column) => {
              const count = placedByColumn.get(column.id)?.length ?? 0
              return (
                <button
                  key={column.id}
                  type="button"
                  onClick={() => onColumnClick?.(column.id)}
                  title={`${columnActionLabel} ${column.name}`}
                  className={`flex min-w-0 items-center gap-1.5 border-l border-gray-100 px-3 py-2 text-left text-sm font-semibold transition-colors ${
                    column.id === highlightColumnId ? "bg-violet-50 text-violet-700 hover:bg-violet-100" : "text-gray-800 hover:bg-gray-50"
                  }`}
                >
                  {column.dot ? <span className={`h-2 w-2 shrink-0 rounded-full ${column.dot}`} aria-hidden="true" /> : null}
                  <span className="min-w-0">
                    <span className="block truncate leading-tight">{column.name}</span>
                    <span className="block text-xs font-normal tabular-nums text-gray-400">
                      {count} {count === 1 ? "class" : "classes"}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        ) : null}

        <div className="relative grid" style={{ gridTemplateColumns: gridColumns, height: height + 16 }}>
          {/* Hours down the side */}
          <div className="sticky left-0 z-10 bg-white">
            {hours.map((hour) => (
              <span
                key={hour}
                className="absolute right-2 -translate-y-1/2 text-[11px] font-medium tabular-nums text-gray-400"
                style={{ top: (hour * 60 - dayStart) * PX_PER_MINUTE + 8 }}
              >
                {hourLabel(hour)}
              </span>
            ))}
          </div>

          {columns.map((column) => (
            <div
              key={column.id}
              className={`relative border-l border-gray-100 ${column.id === highlightColumnId ? "bg-violet-50/40" : ""}`}
              style={{
                backgroundImage:
                  "linear-gradient(to bottom, rgb(229 231 235) 1px, transparent 1px), linear-gradient(to bottom, rgb(243 244 246) 1px, transparent 1px)",
                backgroundSize: `100% ${60 * PX_PER_MINUTE}px, 100% ${30 * PX_PER_MINUTE}px`,
                backgroundPosition: "0 8px, 0 8px",
              }}
            >
              {(placedByColumn.get(column.id) || []).map((item) => (
                <div
                  key={item.cls.id}
                  className="absolute"
                  style={{
                    top: item.top + 8 + 1,
                    height: item.height,
                    left: `calc(${(item.lane / item.lanes) * 100}% + ${item.lanes > 2 ? 1 : 4}px)`,
                    width: `calc(${100 / item.lanes}% - ${item.lanes > 2 ? 2 : 8}px)`,
                  }}
                >
                  {renderCard(item.cls, item.size, singleColumn && item.lanes === 1, item.lanes)}
                </div>
              ))}
              {nowColumnId === column.id && nowTop !== null ? (
                <div className="pointer-events-none absolute inset-x-0 z-[5] flex items-center" style={{ top: nowTop }} aria-hidden="true">
                  <span className="-ml-1 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-rose-500" />
                  <span className="h-px flex-1 -translate-y-1/2 bg-rose-500" />
                </div>
              ) : null}
            </div>
          ))}

          {nowColumnId === null && showNow && nowMinute !== null ? (
            <div
              className="pointer-events-none absolute right-0 z-[5] flex items-center"
              style={{ top: (nowMinute - dayStart) * PX_PER_MINUTE + 8, left: GUTTER - 6 }}
              aria-hidden="true"
            >
              <span className="h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-rose-500" />
              <span className="h-px flex-1 -translate-y-1/2 bg-rose-500" />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
