"use client"

// An instructor's week on their profile page: the same toolbar, week grid and class cards as the
// Schedule page, showing only their classes and their time off.
//
//   <TeacherWeekSchedule teacherId={teacher.id} teacherFirstName={teacher.user.firstName} />
//
// It loads its own data (the studio's schedule for the week, filtered to this instructor, like the
// Schedule page's instructor filter), so the profile page only has to give it a place.

import Link from "next/link"
import { useEffect, useState, useSyncExternalStore } from "react"
import { CalendarDays, Loader2 } from "lucide-react"
import { PageToolbar, ToolbarDateNav, ToolbarGroup } from "@/components/ui/page-toolbar"
import { formatScheduleWeekLabel } from "@/lib/schedule-period-label"
import { getScheduleWeekDates, groupClassesByWeekday, groupTimeOffByWeekday } from "@/lib/schedule-week"
import { SCHEDULE_WEEK_PARAM, weekStartKeyFromOffset } from "@/lib/schedule-view-memory"
import { ScheduleClassCard, type ScheduleCardClass } from "./schedule-class-card"
import { ScheduleTimeOffCard, ScheduleWeekGrid, locationDotColors } from "./schedule-week-grid"

type TeacherClass = ScheduleCardClass & { locationId: string }
type TimeOff = { id: string; startTime: string; endTime: string; reason: string | null }

// The week depends on today's date, which the server may see differently, so it is written only in the browser.
const subscribeNever = () => () => {}

function weekRangeQuery(offset: number) {
  const dates = getScheduleWeekDates(offset)
  const end = new Date(dates[6])
  end.setHours(23, 59, 59, 999)
  return `start=${encodeURIComponent(dates[0].toISOString())}&end=${encodeURIComponent(end.toISOString())}`
}

export function TeacherWeekSchedule({ teacherId, teacherFirstName }: { teacherId: string; teacherFirstName: string }) {
  const inBrowser = useSyncExternalStore(subscribeNever, () => true, () => false)
  const [weekOffset, setWeekOffset] = useState(0)
  const [classes, setClasses] = useState<TeacherClass[] | null>(null)
  const [timeOff, setTimeOff] = useState<TimeOff[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [showBookedNames, setShowBookedNames] = useState(true)
  const [dotByLocation, setDotByLocation] = useState<Record<string, string>>({})

  // The studio's "Show who's booked on the schedule" setting, and the location colours in studio order.
  useEffect(() => {
    let cancelled = false
    async function loadSettings() {
      const [settingsRes, locationsRes] = await Promise.all([
        fetch("/api/studio/schedule/view-settings", { cache: "no-store" }).catch(() => null),
        fetch("/api/studio/locations").catch(() => null),
      ])
      if (cancelled) return
      const settings = settingsRes?.ok ? await settingsRes.json().catch(() => null) : null
      if (settings && typeof settings.showBookedNames === "boolean") setShowBookedNames(settings.showBookedNames)
      const locations = locationsRes?.ok ? await locationsRes.json().catch(() => null) : null
      if (Array.isArray(locations)) setDotByLocation(locationDotColors(locations.map((location: { id: string }) => location.id)))
    }
    void loadSettings()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function loadWeek() {
      setClasses(null)
      setLoadFailed(false)
      const range = weekRangeQuery(weekOffset)
      try {
        const [classesRes, timeOffRes] = await Promise.all([
          fetch(`/api/studio/schedule?${range}`),
          fetch(`/api/studio/teachers/${encodeURIComponent(teacherId)}/blocked-times?${range}`),
        ])
        if (cancelled) return
        if (!classesRes.ok) throw new Error(`schedule ${classesRes.status}`)
        const all: Array<TeacherClass & { teacher?: { id: string } }> = await classesRes.json()
        const offList: TimeOff[] = timeOffRes.ok ? await timeOffRes.json() : []
        if (cancelled) return
        setClasses(all.filter((cls) => cls.teacher?.id === teacherId))
        setTimeOff(Array.isArray(offList) ? offList : [])
      } catch (error) {
        console.error("Failed to load the instructor's week:", error)
        if (!cancelled) {
          setClasses([])
          setLoadFailed(true)
        }
      }
    }
    void loadWeek()
    return () => {
      cancelled = true
    }
  }, [teacherId, weekOffset])

  const weekDates = getScheduleWeekDates(weekOffset)
  const shown = classes || []
  const booked = shown.reduce((sum, cls) => sum + cls._count.bookings, 0)
  const places = shown.reduce((sum, cls) => sum + Math.max(0, cls.capacity), 0)
  const fillRate = places > 0 ? Math.min(100, Math.round((booked / places) * 100)) : 0
  const severalLocations = new Set(shown.map((cls) => cls.locationId)).size > 1
  const hint = weekOffset === 0 ? "This week" : weekOffset === 1 ? "Next week" : weekOffset === -1 ? "Last week" : ""
  const fullScheduleHref = `/studio/schedule?teacher=${encodeURIComponent(teacherId)}${
    weekOffset === 0 ? "" : `&${SCHEDULE_WEEK_PARAM}=${weekStartKeyFromOffset(weekOffset)}`
  }`

  return (
    <div className="space-y-4">
      <PageToolbar>
        <ToolbarDateNav
          label={inBrowser ? formatScheduleWeekLabel(weekDates[0], weekDates[6]) : " "}
          hint={inBrowser ? hint : ""}
          onPrevious={() => setWeekOffset((current) => current - 1)}
          onNext={() => setWeekOffset((current) => current + 1)}
          onToday={() => setWeekOffset(0)}
          previousLabel="Previous week"
          nextLabel="Next week"
        />
        <ToolbarGroup align="end">
          <Link
            href={fullScheduleHref}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            Open in Schedule
          </Link>
        </ToolbarGroup>
      </PageToolbar>

      <div className="rounded-lg border border-gray-100 bg-white p-3 shadow-sm sm:p-4 lg:p-5">
        {classes === null ? (
          <div className="flex items-center justify-center gap-2 py-16 text-gray-500">
            <Loader2 className="h-5 w-5 animate-spin" />
            Loading {teacherFirstName}&apos;s week…
          </div>
        ) : (
          <>
            <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-gray-500">
                {loadFailed ? (
                  <span className="text-red-700">This week couldn&apos;t be loaded. Try again in a moment.</span>
                ) : (
                  <>
                    {teacherFirstName} teaches <strong className="font-semibold text-gray-900">{shown.length}</strong>{" "}
                    {shown.length === 1 ? "class" : "classes"}
                    {shown.length > 0 ? (
                      <>
                        {" "}· <strong className="font-semibold text-gray-900">{fillRate}%</strong> full
                        <span className="hidden sm:inline">
                          {" "}
                          ({booked} of {places} places)
                        </span>
                      </>
                    ) : null}
                    {timeOff.length > 0 ? ` · ${timeOff.length} time off` : null}
                  </>
                )}
              </p>
              <span className="hidden items-center gap-3 text-xs text-gray-400 sm:flex">
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />Busy</span>
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" />Filling</span>
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-rose-400" />Quiet</span>
              </span>
            </div>
            <ScheduleWeekGrid
              weekDates={weekDates}
              classesByDay={groupClassesByWeekday(shown)}
              blockedByDay={groupTimeOffByWeekday(timeOff)}
              minColumnHeight={220}
              renderClass={(cls, density) => (
                <Link
                  key={cls.id}
                  href={`/studio/schedule/${cls.id}`}
                  className="block rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                >
                  <ScheduleClassCard
                    cls={cls}
                    density={density}
                    showBookedNames={showBookedNames}
                    showLocation={severalLocations}
                    locationDotClass={dotByLocation[cls.locationId]}
                    locationInsteadOfInstructor
                  />
                </Link>
              )}
              renderBlocked={(item, compact) => (
                <ScheduleTimeOffCard key={item.id} startTime={item.startTime} endTime={item.endTime} reason={item.reason} compact={compact} />
              )}
            />
          </>
        )}
      </div>
    </div>
  )
}
