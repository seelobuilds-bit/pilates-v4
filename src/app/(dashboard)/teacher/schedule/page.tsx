"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { formatDateInTimeZone, formatTimeRangeInTimeZone, resolveClassSessionTimeZone } from "@/lib/timezone"
import { BookedFaces } from "@/components/schedule/schedule-class-card"
import { 
  Calendar, 
  Clock, 
  MapPin, 
  Users,
  ChevronLeft,
  ChevronRight,
  Ban,
  Trash2,
  Loader2,
  X,
  AlertTriangle,
  Send,
  List,
  Search
} from "lucide-react"
import { formatLocalDate } from "@/lib/date-locale"

interface ClassSession {
  id: string
  startTime: string
  endTime: string
  timezone?: string | null
  capacity: number
  classType: { name: string }
  location: { name: string; timezone?: string | null }
  teacher: {
    id: string
    user: { firstName: string; lastName: string }
  }
  canManageClass: boolean
  _count: { bookings: number }
  bookings?: {
    id: string
    status: string
    client: {
      id: string
      firstName: string
      lastName: string
    }
  }[]
  healthAlertCount: number
  noteAlertCount: number
  clientAlertCount: number
}

interface BlockedTime {
  id: string
  startTime: string
  endTime: string
  reason: string | null
}

const WEEKDAY_TO_INDEX: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
}

const SHORT_WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const SHORT_MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function getMondayFirstDayIndex(day: number) {
  return (day + 6) % 7
}

function formatShortMonthDay(date: Date) {
  return `${date.getDate()} ${SHORT_MONTH_LABELS[date.getMonth()]}`
}

function formatDisplayDate(date: Date) {
  return `${formatShortMonthDay(date)} ${date.getFullYear()}`
}

function getSessionTimeZone(cls: ClassSession) {
  return resolveClassSessionTimeZone({
    classSessionTimeZone: cls.timezone,
    locationTimeZone: cls.location?.timezone,
  })
}

function formatSessionDateLabel(cls: ClassSession) {
  return formatDateInTimeZone(cls.startTime, getSessionTimeZone(cls), {
    weekday: "short",
    month: "short",
    day: "numeric",
  })
}

function formatSessionTimeRange(cls: ClassSession) {
  return formatTimeRangeInTimeZone(cls.startTime, cls.endTime, getSessionTimeZone(cls))
}

function getRosterNames(cls: ClassSession) {
  return (cls.bookings || []).map((booking) => `${booking.client.firstName} ${booking.client.lastName}`.trim())
}

// Who's booked as small initials (full list on hover or tap), unless the studio turned
// "Show who's booked on the schedule" off, when only the counts beside it show.
function RosterPreview({ cls, limit, showNames = true }: { cls: ClassSession; limit?: number; showNames?: boolean }) {
  const names = getRosterNames(cls)

  return (
    <div className="mt-3 space-y-1.5">
      <p className="text-xs text-gray-500">
        Instructor: {cls.teacher.user.firstName} {cls.teacher.user.lastName}
        {!cls.canManageClass ? " · View only" : " · Your class"}
      </p>
      {!showNames ? null : names.length === 0 ? (
        <p className="text-xs text-gray-400">No clients booked yet</p>
      ) : (
        <BookedFaces cls={cls} max={limit ?? 4} />
      )}
    </div>
  )
}

function getSessionWeekdayIndex(cls: ClassSession) {
  const weekday = formatLocalDate(new Date(cls.startTime), {
    timeZone: getSessionTimeZone(cls),
    weekday: "short",
  })
  return WEEKDAY_TO_INDEX[weekday] ?? getMondayFirstDayIndex(new Date(cls.startTime).getDay())
}

export default function TeacherSchedulePage() {
  const dateRailRef = useRef<HTMLDivElement | null>(null)
  const [selectedDate, setSelectedDate] = useState(() => {
    const today = new Date()
    const year = today.getFullYear()
    const month = String(today.getMonth() + 1).padStart(2, "0")
    const day = String(today.getDate()).padStart(2, "0")
    return `${year}-${month}-${day}`
  })
  const [classes, setClasses] = useState<ClassSession[]>([])
  const [blockedTimes, setBlockedTimes] = useState<BlockedTime[]>([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<"calendar" | "list">("calendar")
  const [searchQuery, setSearchQuery] = useState("")
  // "Instructors see their own classes first" (Features & rules). Off: every class, as before.
  const [ownClassesFirst, setOwnClassesFirst] = useState(false)
  const [classView, setClassView] = useState<"mine" | "all">("all")
  const [viewStorageKey, setViewStorageKey] = useState<string | null>(null)
  
  // Block time modal state
  const [showBlockModal, setShowBlockModal] = useState(false)
  const [blockMode, setBlockMode] = useState<"single" | "range">("single")
  const [blockDate, setBlockDate] = useState("")
  const [blockEndDate, setBlockEndDate] = useState("")
  const [blockStartTime, setBlockStartTime] = useState("09:00")
  const [blockEndTime, setBlockEndTime] = useState("17:00")
  const [blockReason, setBlockReason] = useState("")
  const [blockingTime, setBlockingTime] = useState(false)
  const [blockError, setBlockError] = useState<string | null>(null)
  
  // Delete confirmation
  const [deletingId, setDeletingId] = useState<string | null>(null)
  // Settings: "Show who's booked on the schedule" (on unless the studio turned it off).
  const [showBookedNames, setShowBookedNames] = useState(true)
  // Settings: "Instructors can see the whole studio's schedule". Off: only their own classes arrive.
  const [ownClassesOnly, setOwnClassesOnly] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch("/api/teacher/schedule/view-settings", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((settings: { ownClassesFirst?: boolean; teacherId?: string; showBookedNames?: boolean; canSeeWholeStudio?: boolean } | null) => {
        if (!cancelled && settings?.showBookedNames === false) setShowBookedNames(false)
        if (!cancelled && settings?.canSeeWholeStudio === false) {
          setOwnClassesOnly(true)
          return
        }
        if (cancelled || !settings?.ownClassesFirst || !settings.teacherId) return
        const storageKey = `current.teacherSchedule.view.${settings.teacherId}`
        let remembered: string | null = null
        try {
          remembered = window.localStorage.getItem(storageKey)
        } catch {
          remembered = null
        }
        setViewStorageKey(storageKey)
        setOwnClassesFirst(true)
        setClassView(remembered === "all" ? "all" : "mine")
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const chooseClassView = (next: "mine" | "all") => {
    setClassView(next)
    if (!viewStorageKey) return
    try {
      window.localStorage.setItem(viewStorageKey, next)
    } catch {
      // The choice still applies until the page is reloaded.
    }
  }

  useEffect(() => {
    if (typeof window === "undefined") return
    const mediaQuery = window.matchMedia("(max-width: 767px)")
    const syncMobileView = () => {
      if (mediaQuery.matches) {
        setViewMode("list")
      }
    }

    syncMobileView()
    mediaQuery.addEventListener("change", syncMobileView)
    return () => mediaQuery.removeEventListener("change", syncMobileView)
  }, [])

  const formatInputDate = (date: Date) => {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, "0")
    const day = String(date.getDate()).padStart(2, "0")
    return `${year}-${month}-${day}`
  }

  const getWeekDates = (anchorDateValue: string) => {
    const anchorDate = new Date(`${anchorDateValue}T12:00:00`)
    const safeAnchorDate = Number.isNaN(anchorDate.getTime()) ? new Date() : anchorDate
    const daysSinceMonday = getMondayFirstDayIndex(safeAnchorDate.getDay())
    const startOfWeek = new Date(safeAnchorDate)
    startOfWeek.setDate(safeAnchorDate.getDate() - daysSinceMonday)
    startOfWeek.setHours(0, 0, 0, 0)

    const dates = []
    for (let i = 0; i < 7; i++) {
      const date = new Date(startOfWeek)
      date.setDate(startOfWeek.getDate() + i)
      dates.push(date)
    }
    return dates
  }

  useEffect(() => {
    async function fetchSchedule() {
      setLoading(true)
      try {
        // Fetch classes
        const res = await fetch(`/api/teacher/schedule?date=${selectedDate}`, { cache: "no-store" })
        if (res.ok) {
          const data = await res.json()
          setClasses(data)
        }

        // Fetch blocked times
        const weekDates = getWeekDates(selectedDate)
        const start = weekDates[0].toISOString()
        const end = new Date(weekDates[6])
        end.setHours(23, 59, 59, 999)
        
        const blockedRes = await fetch(`/api/teacher/blocked-times?start=${start}&end=${end.toISOString()}`, {
          cache: "no-store"
        })
        if (blockedRes.ok) {
          const blockedData = await blockedRes.json()
          setBlockedTimes(blockedData)
        }
      } catch (error) {
        console.error("Failed to fetch schedule:", error)
      } finally {
        setLoading(false)
      }
    }
    fetchSchedule()
  }, [selectedDate])

  const weekDates = getWeekDates(selectedDate)
  const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
  const dateCarouselDates = useMemo(() => {
    const firstVisibleDate = new Date(weekDates[0])
    firstVisibleDate.setDate(firstVisibleDate.getDate() - 7)

    return Array.from({ length: 21 }, (_, index) => {
      const date = new Date(firstVisibleDate)
      date.setDate(firstVisibleDate.getDate() + index)
      return date
    })
  }, [weekDates])

  const canSwitchToAllClasses = ownClassesFirst && !ownClassesOnly
  const showingOwnClasses = ownClassesOnly || (ownClassesFirst && classView === "mine")
  const scopedClasses = useMemo(
    () => (showingOwnClasses ? classes.filter((cls) => cls.canManageClass) : classes),
    [classes, showingOwnClasses]
  )

  const filteredClasses = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase()
    if (!normalizedQuery) return scopedClasses

    return scopedClasses.filter((cls) => {
      const dateText = formatSessionDateLabel(cls).toLowerCase()
      return (
        cls.classType.name.toLowerCase().includes(normalizedQuery) ||
        cls.location.name.toLowerCase().includes(normalizedQuery) ||
        `${cls.teacher.user.firstName} ${cls.teacher.user.lastName}`.toLowerCase().includes(normalizedQuery) ||
        dateText.includes(normalizedQuery)
      )
    })
  }, [scopedClasses, searchQuery])

  const listFilteredClasses = useMemo(
    () =>
      [...filteredClasses].sort(
        (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
      ),
    [filteredClasses]
  )

  // Group classes by day
  const classesByDay: Record<number, ClassSession[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }
  filteredClasses.forEach((cls) => {
    const day = getSessionWeekdayIndex(cls)
    classesByDay[day].push(cls)
  })

  // Group blocked times by day
  const blockedByDay: Record<number, BlockedTime[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }
  blockedTimes.forEach((bt) => {
    const day = getMondayFirstDayIndex(new Date(bt.startTime).getDay())
    blockedByDay[day].push(bt)
  })

  const formatDateRange = () => {
    const start = weekDates[0]
    const end = weekDates[6]
    const startMonth = SHORT_MONTH_LABELS[start.getMonth()]
    const endMonth = SHORT_MONTH_LABELS[end.getMonth()]
    if (startMonth === endMonth) {
      return `${startMonth} ${start.getDate()} - ${end.getDate()}, ${start.getFullYear()}`
    }
    return `${startMonth} ${start.getDate()} - ${endMonth} ${end.getDate()}, ${end.getFullYear()}`
  }

  const shiftSelectedWeek = (days: number) => {
    const nextDate = new Date(`${selectedDate}T12:00:00`)
    nextDate.setDate(nextDate.getDate() + days)
    setSelectedDate(formatInputDate(nextDate))
  }

  const handleSelectedDateChange = (value: string) => {
    if (!value || Number.isNaN(new Date(`${value}T12:00:00`).getTime())) return
    setSelectedDate(value)
  }

  const scrollDateRail = (direction: "previous" | "next") => {
    dateRailRef.current?.scrollBy({
      left: direction === "previous" ? -280 : 280,
      behavior: "smooth",
    })
  }

  useEffect(() => {
    const selectedButton = dateRailRef.current?.querySelector<HTMLButtonElement>(
      `[data-date="${selectedDate}"]`
    )
    selectedButton?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "center",
    })
  }, [selectedDate])

  const todayDate = formatInputDate(new Date())
  const selectedDateIndex = getMondayFirstDayIndex(new Date(`${selectedDate}T12:00:00`).getDay())
  const selectedDateClasses = [...(classesByDay[selectedDateIndex] || [])].sort(
    (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
  )
  const selectedDateBlocked = blockedByDay[selectedDateIndex] || []
  const currentWeekEnd = new Date(weekDates[6])
  currentWeekEnd.setHours(23, 59, 59, 999)
  const isCurrentWeek =
    new Date(`${todayDate}T12:00:00`) >= weekDates[0] && new Date(`${todayDate}T12:00:00`) <= currentWeekEnd

  const handleBlockTime = async () => {
    if (!blockDate || !blockStartTime || !blockEndTime) return
    if (blockMode === "range" && !blockEndDate) return
    
    setBlockingTime(true)
    setBlockError(null)
    
    try {
      let requestBody: Record<string, unknown>
      
      if (blockMode === "range") {
        // Date range mode
        requestBody = {
          startDate: blockDate,
          endDate: blockEndDate,
          dailyStartTime: blockStartTime,
          dailyEndTime: blockEndTime,
          reason: blockReason || null
        }
      } else {
        // Single day mode
        const startDateTime = new Date(`${blockDate}T${blockStartTime}:00`)
        const endDateTime = new Date(`${blockDate}T${blockEndTime}:00`)
        requestBody = {
          startTime: startDateTime.toISOString(),
          endTime: endDateTime.toISOString(),
          reason: blockReason || null
        }
      }
      
      const res = await fetch('/api/teacher/blocked-times', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody)
      })
      
      if (res.ok) {
        await res.json()
        // Refresh blocked times from server
        const weekDates = getWeekDates(selectedDate)
        const start = weekDates[0].toISOString()
        const end = new Date(weekDates[6])
        end.setHours(23, 59, 59, 999)
        
        const blockedRes = await fetch(`/api/teacher/blocked-times?start=${start}&end=${end.toISOString()}`)
        if (blockedRes.ok) {
          const blockedData = await blockedRes.json()
          setBlockedTimes(blockedData)
        }
        
        setShowBlockModal(false)
        setBlockDate("")
        setBlockEndDate("")
        setBlockStartTime("09:00")
        setBlockEndTime("17:00")
        setBlockReason("")
        setBlockMode("single")
      } else {
        const data = await res.json()
        setBlockError(data.error || "Failed to block time")
      }
    } catch (error) {
      console.error("Failed to block time:", error)
      setBlockError("Failed to block time")
    } finally {
      setBlockingTime(false)
    }
  }

  const handleDeleteBlockedTime = async (id: string) => {
    setDeletingId(id)
    try {
      const res = await fetch(`/api/teacher/blocked-times?id=${id}`, {
        method: 'DELETE'
      })
      
      if (res.ok) {
        setBlockedTimes(prev => prev.filter(bt => bt.id !== id))
      }
    } catch (error) {
      console.error("Failed to delete blocked time:", error)
    } finally {
      setDeletingId(null)
    }
  }

  // Set default block date to tomorrow
  const openBlockModal = () => {
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    setBlockDate(formatInputDate(tomorrow))
    setBlockEndDate("")
    setBlockMode("single")
    setBlockError(null)
    setShowBlockModal(true)
  }

  const renderAlertBadges = (cls: ClassSession, compact = false) => (
    <>
      {cls.healthAlertCount > 0 && (
        <span
          className={`inline-flex items-center gap-1 rounded-full bg-red-100 font-medium text-red-700 ${
            compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
          }`}
        >
          <AlertTriangle className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
          {compact ? cls.healthAlertCount : `${cls.healthAlertCount} health`}
        </span>
      )}
      {cls.noteAlertCount > 0 && (
        <span
          className={`inline-flex items-center gap-1 rounded-full bg-amber-100 font-medium text-amber-800 ${
            compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
          }`}
        >
          <AlertTriangle className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
          {compact ? cls.noteAlertCount : `${cls.noteAlertCount} note${cls.noteAlertCount === 1 ? "" : "s"}`}
        </span>
      )}
    </>
  )

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      {/* Header */}
      <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{ownClassesOnly ? "My Schedule" : "Studio Schedule"}</h1>
            <p className="mt-1 hidden text-gray-500 sm:block">
              {ownClassesOnly
                ? "Your classes."
                : showingOwnClasses
                  ? "Your classes. Switch to All classes to see the whole studio."
                  : "View every instructor's classes; manage your own"}
            </p>
          </div>
          {canSwitchToAllClasses && (
            <div className="inline-flex rounded-lg border bg-white p-1" role="group" aria-label="Which classes to show">
              <Button
                type="button"
                size="sm"
                variant={classView === "mine" ? "default" : "ghost"}
                className={classView === "mine" ? "bg-violet-600 hover:bg-violet-700" : "text-gray-600"}
                aria-pressed={classView === "mine"}
                onClick={() => chooseClassView("mine")}
              >
                My classes
              </Button>
              <Button
                type="button"
                size="sm"
                variant={classView === "all" ? "default" : "ghost"}
                className={classView === "all" ? "bg-violet-600 hover:bg-violet-700" : "text-gray-600"}
                aria-pressed={classView === "all"}
                onClick={() => chooseClassView("all")}
              >
                All classes
              </Button>
            </div>
          )}
        </div>
        <Button 
          onClick={openBlockModal}
          variant="outline"
          className="w-full border-red-200 text-red-600 hover:bg-red-50 sm:w-auto"
        >
          <Ban className="h-4 w-4 mr-2" />
          Block Time Off
        </Button>
      </div>

      <Card className="mb-4 border-0 shadow-sm sm:mb-6">
        <CardContent className="space-y-3 p-2.5 sm:p-3 md:p-4">
          <div className="hidden items-center justify-between gap-4 md:flex">
            <Button variant="ghost" size="sm" onClick={() => shiftSelectedWeek(-7)}>
              <ChevronLeft className="h-4 w-4 mr-1" />
              Previous
            </Button>
            <div className="min-w-0 text-center">
              <p className="font-semibold text-gray-900">{formatDateRange()}</p>
              <p className="text-xs text-gray-500">
                {scopedClasses.length} classes · {scopedClasses.reduce((sum, c) => sum + c._count.bookings, 0)} bookings ·{" "}
                {scopedClasses.length > 0
                  ? Math.round(scopedClasses.reduce((sum, c) => sum + (c._count.bookings / c.capacity) * 100, 0) / scopedClasses.length)
                  : 0}
                % fill
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!isCurrentWeek && (
                <Button variant="outline" size="sm" onClick={() => setSelectedDate(todayDate)}>
                  This Week
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => shiftSelectedWeek(7)}>
                Next
                <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => scrollDateRail("previous")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gray-100 bg-white text-gray-500 shadow-sm transition-colors hover:bg-gray-50"
              aria-label="Scroll dates back"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div
              ref={dateRailRef}
              className="app-scrollbar flex min-w-0 flex-1 snap-x gap-2 overflow-x-auto overscroll-x-contain pb-1 touch-pan-x"
            >
              {dateCarouselDates.map((date) => {
                const dateValue = formatInputDate(date)
                const isSelected = dateValue === selectedDate
                const isToday = dateValue === todayDate

                return (
                  <button
                    key={dateValue}
                    type="button"
                    data-date={dateValue}
                    onClick={() => handleSelectedDateChange(dateValue)}
                    className={`min-w-[72px] shrink-0 snap-center rounded-xl border px-2.5 py-2 text-center transition-colors sm:min-w-[84px] sm:px-3 ${
                      isSelected
                        ? "border-violet-300 bg-violet-600 text-white shadow-sm"
                        : isToday
                          ? "border-violet-200 bg-violet-50 text-violet-700"
                          : "border-gray-100 bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    <span className={`block text-[11px] font-semibold uppercase ${isSelected ? "text-white/80" : "text-gray-500"}`}>
                      {SHORT_WEEKDAY_LABELS[date.getDay()]}
                    </span>
                    <span className="block text-lg font-bold">{date.getDate()}</span>
                    <span className={`block text-[11px] ${isSelected ? "text-white/80" : "text-gray-400"}`}>
                      {SHORT_MONTH_LABELS[date.getMonth()]}
                    </span>
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              onClick={() => scrollDateRail("next")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gray-100 bg-white text-gray-500 shadow-sm transition-colors hover:bg-gray-50"
              aria-label="Scroll dates forward"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="hidden items-center justify-between gap-3 border-t border-gray-100 pt-3 md:flex">
            <div className="relative w-full max-w-sm">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <Input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search class, location or instructor"
                className="pl-9"
              />
            </div>
            <div className="flex items-center gap-3">
              <div className="w-[160px]">
                <Label htmlFor="teacher-schedule-date" className="sr-only">
                  Jump to date
                </Label>
                <Input
                  id="teacher-schedule-date"
                  type="date"
                  value={selectedDate}
                  onChange={(event) => handleSelectedDateChange(event.target.value)}
                />
              </div>
              <div className="inline-flex items-center rounded-lg border bg-white p-1">
                <Button
                  variant={viewMode === "calendar" ? "default" : "ghost"}
                  size="sm"
                  className={viewMode === "calendar" ? "bg-violet-600 hover:bg-violet-700" : ""}
                  onClick={() => setViewMode("calendar")}
                >
                  <Calendar className="h-4 w-4 mr-2" />
                  Calendar
                </Button>
                <Button
                  variant={viewMode === "list" ? "default" : "ghost"}
                  size="sm"
                  className={viewMode === "list" ? "bg-violet-600 hover:bg-violet-700" : ""}
                  onClick={() => setViewMode("list")}
                >
                  <List className="h-4 w-4 mr-2" />
                  List
                </Button>
              </div>
            </div>
          </div>
          {searchQuery && (
            <p className="hidden text-xs text-gray-500 md:block">
              Showing {listFilteredClasses.length} result{listFilteredClasses.length === 1 ? "" : "s"} this week.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="mb-5 border-0 shadow-sm md:hidden">
        <CardContent className="p-3.5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">
                {formatDisplayDate(new Date(`${selectedDate}T12:00:00`))}
              </p>
              <p className="text-xs text-gray-500">
                {selectedDateClasses.length === 0
                  ? "No classes scheduled"
                  : `${selectedDateClasses.length} class${selectedDateClasses.length === 1 ? "" : "es"} scheduled`}
              </p>
            </div>
            <Input
              type="date"
              value={selectedDate}
              onChange={(event) => handleSelectedDateChange(event.target.value)}
              className="h-9 w-[136px] shrink-0 text-xs"
            />
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-violet-600" />
            </div>
          ) : selectedDateClasses.length > 0 || selectedDateBlocked.length > 0 ? (
            <div className="space-y-2">
              {selectedDateBlocked.map((bt) => (
                <div key={bt.id} className="rounded-xl border border-red-100 bg-red-50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                      <Ban className="h-3 w-3" />
                      Blocked
                    </p>
                    <button
                      type="button"
                      onClick={() => handleDeleteBlockedTime(bt.id)}
                      disabled={deletingId === bt.id}
                      className="rounded p-1 hover:bg-red-100"
                    >
                      {deletingId === bt.id ? (
                        <Loader2 className="h-3 w-3 animate-spin text-red-500" />
                      ) : (
                        <Trash2 className="h-3 w-3 text-red-500" />
                      )}
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-red-700">
                    {new Date(bt.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} -{" "}
                    {new Date(bt.endTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                  </p>
                </div>
              ))}

              {selectedDateClasses.map((cls) => (
                <Link key={cls.id} href={`/teacher/schedule/${cls.id}`} className="block">
                  <div className="rounded-xl border border-gray-100 bg-white p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-gray-900">{cls.classType.name}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {formatSessionTimeRange(cls)}
                          </span>
                          <span className="text-gray-300">•</span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            {cls.location.name}
                          </span>
                        </p>
                      </div>
                      <Badge variant="secondary" className="shrink-0 text-xs">
                        {cls._count.bookings}/{cls.capacity}
                      </Badge>
                    </div>
                    <RosterPreview cls={cls} showNames={showBookedNames} />
                    {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                      <div className="mt-2 flex flex-wrap items-center gap-1">{renderAlertBadges(cls, true)}</div>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50 p-5 text-center text-sm text-gray-500">
              {showingOwnClasses ? "You have no classes on this day." : "No classes scheduled for this day."}
              {showingOwnClasses && canSwitchToAllClasses && (
                <button type="button" className="mt-2 block w-full font-medium text-violet-700" onClick={() => chooseClassView("all")}>
                  Show all classes
                </button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Weekly Calendar */}
      <Card className="hidden border-0 shadow-sm md:block">
        <CardContent className="p-6">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-violet-600"></div>
            </div>
          ) : (
            <>
              {viewMode === "list" ? (
                <div className="space-y-3">
                  {listFilteredClasses.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-5 text-sm text-gray-500">
                      {showingOwnClasses && !searchQuery.trim()
                        ? "You have no classes this week."
                        : "No classes match your filters this week."}
                      {showingOwnClasses && canSwitchToAllClasses && (
                        <button type="button" className="ml-2 font-medium text-violet-700" onClick={() => chooseClassView("all")}>
                          Show all classes
                        </button>
                      )}
                    </div>
                  ) : (
                    listFilteredClasses.map((cls) => (
                      <Link key={cls.id} href={`/teacher/schedule/${cls.id}`}>
                        <div className="grid gap-3 rounded-xl border bg-white p-4 shadow-sm hover:bg-gray-50 sm:grid-cols-[1.8fr_1.2fr_auto] sm:items-center sm:shadow-none">
                          <div>
                            <p className="font-medium text-gray-900">{cls.classType.name}</p>
                            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-500">
                              <span>{formatSessionDateLabel(cls)}</span>
                              <span className="text-gray-300">•</span>
                              <span>{formatSessionTimeRange(cls)}</span>
                            </p>
                          </div>
                          <p className="text-sm text-gray-600 flex items-center gap-2">
                            <MapPin className="h-4 w-4 text-gray-400" />
                            {cls.location.name}
                          </p>
                          <div className="sm:col-span-2">
                            <RosterPreview cls={cls} showNames={showBookedNames} />
                          </div>
                          <div className="flex items-center gap-2 justify-self-start sm:justify-self-end">
                            <Badge variant="secondary">
                              {cls._count.bookings}/{cls.capacity}
                            </Badge>
                            {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                              <div className="flex flex-wrap items-center gap-1">{renderAlertBadges(cls, true)}</div>
                            )}
                          </div>
                        </div>
                      </Link>
                    ))
                  )}
                </div>
              ) : (
                <div className="space-y-3 md:hidden">
                {weekDates.map((date, i) => {
                  const dayClasses = classesByDay[i]
                  const dayBlocked = blockedByDay[i]
                  const isToday = formatInputDate(date) === todayDate
                  return (
                    <div
                      key={i}
                      className={`rounded-xl border p-3 ${
                        isToday ? "border-violet-200 bg-violet-50/60" : "border-gray-100 bg-white"
                      }`}
                    >
                      <div className="mb-3 flex items-center justify-between">
                        <div>
                          <p className="text-sm font-semibold text-gray-900">{dayNames[i]}</p>
                          <p className="text-xs text-gray-500">{formatDisplayDate(date)}</p>
                        </div>
                        <Badge variant="secondary" className="text-xs">
                          {dayClasses.length} class{dayClasses.length === 1 ? "" : "es"}
                        </Badge>
                      </div>

                      <div className="space-y-2">
                        {dayBlocked.map((bt) => (
                          <div key={bt.id} className="p-3 bg-red-50 rounded-lg border-l-4 border-l-red-500 group">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-1 text-red-600">
                                <Ban className="h-3 w-3" />
                                <span className="text-xs font-medium">Blocked</span>
                              </div>
                              <button
                                onClick={() => handleDeleteBlockedTime(bt.id)}
                                disabled={deletingId === bt.id}
                                className="p-1 rounded opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity hover:bg-red-100"
                              >
                                {deletingId === bt.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin text-red-500" />
                                ) : (
                                  <Trash2 className="h-3 w-3 text-red-500" />
                                )}
                              </button>
                            </div>
                            <p className="text-xs text-red-700 mt-1">
                              {new Date(bt.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} -{" "}
                              {new Date(bt.endTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                            </p>
                          </div>
                        ))}

                        {dayClasses.map((cls) => (
                          <Link key={cls.id} href={`/teacher/schedule/${cls.id}`}>
                            <div className="p-3 bg-violet-50 rounded-lg border-l-4 border-l-violet-500">
                              <div className="flex items-start justify-between gap-2">
                                <p className="font-medium text-sm text-gray-900">{cls.classType.name}</p>
                                <span className="text-xs font-medium text-gray-600">
                                  {cls._count.bookings}/{cls.capacity}
                                </span>
                              </div>
                              <p className="text-xs text-gray-500 mt-1">
                                {formatSessionTimeRange(cls)}
                              </p>
                              <p className="text-xs text-gray-400 mt-1">{cls.location.name}</p>
                              <RosterPreview cls={cls} showNames={showBookedNames} />
                              {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                                <div className="mt-1 flex flex-wrap items-center gap-1">{renderAlertBadges(cls)}</div>
                              )}
                            </div>
                          </Link>
                        ))}

                        {dayClasses.length === 0 && dayBlocked.length === 0 && (
                          <p className="text-xs text-gray-400 py-2">No classes</p>
                        )}
                      </div>
                    </div>
                  )
                })}
                </div>
              )}

              {viewMode === "calendar" && (
                <div className="app-scrollbar overflow-x-auto pb-2">
                <div className="grid min-w-[840px] grid-cols-7 gap-3">
              {/* Day Headers */}
              {weekDates.map((date, i) => {
                const isToday = formatInputDate(date) === todayDate
                const hasBlockedTime = blockedByDay[i].length > 0
                return (
                  <div key={i} className={`text-center p-3 rounded-xl ${isToday ? 'bg-violet-100' : hasBlockedTime ? 'bg-red-50' : 'bg-gray-50'}`}>
                    <p className={`text-xs font-medium ${isToday ? 'text-violet-600' : hasBlockedTime ? 'text-red-600' : 'text-gray-500'}`}>
                      {dayNames[i]}
                    </p>
                    <p className={`text-lg font-bold ${isToday ? 'text-violet-600' : hasBlockedTime ? 'text-red-600' : 'text-gray-900'}`}>
                      {date.getDate()}
                    </p>
                    {hasBlockedTime && (
                      <Badge variant="secondary" className="text-xs bg-red-100 text-red-700 mt-1">
                        <Ban className="h-2.5 w-2.5 mr-1" />
                        Blocked
                      </Badge>
                    )}
                  </div>
                )
              })}

              {/* Classes and Blocked Times for each day */}
              {weekDates.map((_, dayIndex) => (
                <div key={dayIndex} className="space-y-2 min-h-[200px]">
                  {/* Blocked Times */}
                  {blockedByDay[dayIndex].map((bt) => (
                    <div key={bt.id} className="p-3 bg-red-50 rounded-lg border-l-4 border-l-red-500 group relative">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1 text-red-600">
                          <Ban className="h-3 w-3" />
                          <span className="text-xs font-medium">Blocked</span>
                        </div>
                        <button 
                          onClick={() => handleDeleteBlockedTime(bt.id)}
                          disabled={deletingId === bt.id}
                          className="p-1 rounded opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity hover:bg-red-100"
                        >
                          {deletingId === bt.id ? (
                            <Loader2 className="h-3 w-3 animate-spin text-red-500" />
                          ) : (
                            <Trash2 className="h-3 w-3 text-red-500" />
                          )}
                        </button>
                      </div>
                      <p className="text-xs text-red-700 flex items-center gap-1 mt-1">
                        <Clock className="h-3 w-3" />
                        {new Date(bt.startTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} - 
                        {new Date(bt.endTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                      </p>
                      {bt.reason && (
                        <p className="text-xs text-red-500 mt-1 truncate">{bt.reason}</p>
                      )}
                    </div>
                  ))}
                  
                  {/* Classes */}
                  {classesByDay[dayIndex].length > 0 ? (
                    classesByDay[dayIndex].map((cls) => (
                      <Link key={cls.id} href={`/teacher/schedule/${cls.id}`}>
                        <div className="p-3 bg-violet-50 rounded-lg border-l-4 border-l-violet-500 hover:bg-violet-100 hover:shadow-md transition-all cursor-pointer">
                          <p className="font-medium text-sm text-gray-900">{cls.classType.name}</p>
                          <p className="text-xs text-gray-500 flex items-center gap-1 mt-1">
                            <Clock className="h-3 w-3" />
                            {formatSessionTimeRange(cls)}
                          </p>
                          <p className="text-xs text-gray-400 mt-1 flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            {cls.location.name}
                          </p>
                          <RosterPreview cls={cls} showNames={showBookedNames} />
                          <div className="flex items-center justify-between mt-2">
                            <div className="flex items-center gap-1">
                              <Users className="h-3 w-3 text-gray-400" />
                              <span className={`text-xs font-medium ${cls._count.bookings >= cls.capacity ? 'text-emerald-600' : 'text-gray-600'}`}>
                                {cls._count.bookings}/{cls.capacity}
                              </span>
                            </div>
                            <div className="flex items-center gap-1">
                              {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                                <div className="flex flex-wrap items-center gap-1">{renderAlertBadges(cls, true)}</div>
                              )}
                              {cls._count.bookings > 0 && (
                                <Send className="h-3 w-3 text-violet-400" />
                              )}
                            </div>
                          </div>
                        </div>
                      </Link>
                    ))
                  ) : blockedByDay[dayIndex].length === 0 ? (
                    <div className="h-full flex items-center justify-center">
                      <p className="text-xs text-gray-400">No classes</p>
                    </div>
                  ) : null}
                </div>
              ))}
                </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Block Time Modal */}
      {showBlockModal && (
        <>
          <div className="fixed inset-0 bg-black/50 z-50" onClick={() => setShowBlockModal(false)} />
          <div className="fixed inset-x-3 top-1/2 z-50 -translate-y-1/2 sm:inset-x-auto sm:left-1/2 sm:w-full sm:max-w-md sm:-translate-x-1/2">
            <Card className="border-0 shadow-xl">
              <CardContent className="p-6">
                <div className="flex items-center justify-between mb-6">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-red-100 flex items-center justify-center">
                      <Ban className="h-5 w-5 text-red-600" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-gray-900">Block Time Off</h3>
                      <p className="text-sm text-gray-500">Mark yourself as unavailable</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setShowBlockModal(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>

                {blockError && (
                  <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-red-600 mt-0.5 flex-shrink-0" />
                    <p className="text-sm text-red-700">{blockError}</p>
                  </div>
                )}

                <div className="space-y-4">
                  {/* Mode Toggle */}
                  <div className="flex gap-2 p-1 bg-gray-100 rounded-lg">
                    <button
                      onClick={() => setBlockMode("single")}
                      className={`flex-1 px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                        blockMode === "single" 
                          ? "bg-white text-gray-900 shadow-sm" 
                          : "text-gray-500 hover:text-gray-700"
                      }`}
                    >
                      Single Day
                    </button>
                    <button
                      onClick={() => setBlockMode("range")}
                      className={`flex-1 px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                        blockMode === "range" 
                          ? "bg-white text-gray-900 shadow-sm" 
                          : "text-gray-500 hover:text-gray-700"
                      }`}
                    >
                      Date Range
                    </button>
                  </div>

                  {blockMode === "single" ? (
                    <div>
                      <Label>Date</Label>
                      <div className="relative mt-1.5">
                        <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <Input
                          type="date"
                          value={blockDate}
                          onChange={(e) => setBlockDate(e.target.value)}
                          min={new Date().toISOString().split('T')[0]}
                          className="pl-10"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <Label>Start Date</Label>
                        <div className="relative mt-1.5">
                          <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                          <Input
                            type="date"
                            value={blockDate}
                            onChange={(e) => {
                              setBlockDate(e.target.value)
                              // Auto-set end date if not set or earlier
                              if (!blockEndDate || e.target.value > blockEndDate) {
                                setBlockEndDate(e.target.value)
                              }
                            }}
                            min={new Date().toISOString().split('T')[0]}
                            className="pl-10"
                          />
                        </div>
                      </div>
                      <div>
                        <Label>End Date</Label>
                        <div className="relative mt-1.5">
                          <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                          <Input
                            type="date"
                            value={blockEndDate}
                            onChange={(e) => setBlockEndDate(e.target.value)}
                            min={blockDate || new Date().toISOString().split('T')[0]}
                            className="pl-10"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <Label>{blockMode === "range" ? "Daily Start Time" : "Start Time"}</Label>
                      <div className="relative mt-1.5">
                        <Clock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <Input
                          type="time"
                          value={blockStartTime}
                          onChange={(e) => setBlockStartTime(e.target.value)}
                          className="pl-10"
                        />
                      </div>
                    </div>
                    <div>
                      <Label>{blockMode === "range" ? "Daily End Time" : "End Time"}</Label>
                      <div className="relative mt-1.5">
                        <Clock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <Input
                          type="time"
                          value={blockEndTime}
                          onChange={(e) => setBlockEndTime(e.target.value)}
                          className="pl-10"
                        />
                      </div>
                    </div>
                  </div>

                  {blockMode === "range" && blockDate && blockEndDate && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
                      <p className="text-sm text-amber-800">
                        <strong>
                          {Math.ceil((new Date(blockEndDate).getTime() - new Date(blockDate).getTime()) / (1000 * 60 * 60 * 24)) + 1} days
                        </strong> will be blocked from {blockStartTime} to {blockEndTime} each day
                      </p>
                    </div>
                  )}

                  <div>
                    <Label>Reason (Optional)</Label>
                    <Textarea
                      value={blockReason}
                      onChange={(e) => setBlockReason(e.target.value)}
                      placeholder="e.g., Personal appointment, Vacation, Training..."
                      className="mt-1.5"
                      rows={2}
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-3 mt-6">
                  <Button variant="outline" onClick={() => setShowBlockModal(false)}>
                    Cancel
                  </Button>
                  <Button 
                    onClick={handleBlockTime}
                    disabled={blockingTime || !blockDate || !blockStartTime || !blockEndTime || (blockMode === "range" && !blockEndDate)}
                    className="bg-red-600 hover:bg-red-700"
                  >
                    {blockingTime ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        Blocking...
                      </>
                    ) : (
                      <>
                        <Ban className="h-4 w-4 mr-2" />
                        {blockMode === "range" ? "Block Days" : "Block Time"}
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
