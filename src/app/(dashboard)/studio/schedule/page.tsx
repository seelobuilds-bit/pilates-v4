"use client"

import { useState, useEffect, useMemo } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { SettingsShortcuts } from "@/components/settings/settings-shortcut"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import {
  formatDateInTimeZone,
  formatTimeInTimeZone,
  formatTimeRangeInTimeZone,
  getDatePartsInTimeZone,
  resolveClassSessionTimeZone,
  zonedDateTimeToUtc,
} from "@/lib/timezone"
import {
  SCHEDULE_WEEK_PARAM,
  readCopiedScheduleClass,
  rememberScheduleWeek,
  storeCopiedScheduleClass,
  toDateKey,
  weekOffsetFromDateKey,
  weekStartKeyFromOffset,
  type CopiedScheduleClass,
} from "@/lib/schedule-view-memory"
import { ChevronLeft, ChevronRight, Calendar, CalendarDays, Plus, Filter, X, Users, RefreshCw, Ban, CheckSquare, Square, Trash2, UserCog, Loader2, List, Search, MoreHorizontal, Eye, Pencil, XCircle, AlertTriangle, Copy, ClipboardPaste, CopyPlus, Sparkles } from "lucide-react"
import { BulkClassCancelDialog, ClassCancelDialog } from "@/components/schedule/class-cancel-dialog"
import { TimetableEndingBanner } from "@/components/schedule/timetable-ending-banner"
import {
  BookedFaces,
  ScheduleClassCard,
  ScheduleFillLine,
  getBookedPeople,
  type ScheduleCardBooking,
} from "@/components/schedule/schedule-class-card"
import { formatLocalDate } from "@/lib/date-locale"

interface Location {
  id: string
  name: string
  isActive: boolean
  timezone?: string | null
}

interface Teacher {
  id: string
  user: {
    firstName: string
    lastName: string
  }
}

interface ClassType {
  id: string
  name: string
}

interface ClassSession {
  id: string
  startTime: string
  endTime: string
  timezone?: string | null
  capacity: number
  locationId: string
  recurringGroupId?: string | null
  classType: ClassType
  teacher: Teacher
  location: Location
  bookings?: ScheduleCardBooking[]
  _count: { bookings: number }
  waitlistCount?: number
  isEvent?: boolean
  healthAlertCount: number
  noteAlertCount: number
  clientAlertCount: number
}

interface BlockedTime {
  id: string
  startTime: string
  endTime: string
  reason: string | null
  teacherId: string
  teacher: {
    user: {
      firstName: string
      lastName: string
    }
  }
}

interface ClassSwapRequest {
  id: string
  status: "PENDING" | "APPROVED" | "DECLINED" | "CANCELLED"
  notes: string | null
  adminNotes: string | null
  createdAt: string
  classSession: {
    id: string
    startTime: string
    endTime: string
    timezone?: string | null
    classType: { name: string }
    location: { name: string; timezone?: string | null }
  }
  fromTeacher: {
    id: string
    user: { firstName: string; lastName: string }
  }
  toTeacher: {
    id: string
    user: { firstName: string; lastName: string }
  }
}

type ScheduleView = "week" | "day" | "list"

const dayNames = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]

// One colour per location, used for the small dot on cards and tabs.
const locationDotColors = ["bg-violet-500", "bg-blue-500", "bg-emerald-500", "bg-amber-500", "bg-pink-500", "bg-teal-500"]

// Per-viewer conveniences only: which view and which location the owner last looked at.
const VIEW_STORAGE_KEY = "current.schedule.view"
const LOCATION_STORAGE_KEY = "current.schedule.location"

function readStored(key: string) {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStored(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    // Private windows can refuse storage; the schedule then opens on the defaults.
  }
}

function getWeekDates(offset: number = 0) {
  const today = new Date()
  const daysSinceMonday = (today.getDay() + 6) % 7
  const startOfWeek = new Date(today)
  startOfWeek.setDate(today.getDate() - daysSinceMonday + (offset * 7))
  startOfWeek.setHours(0, 0, 0, 0)

  const dates = []
  for (let i = 0; i < 7; i++) {
    const date = new Date(startOfWeek)
    date.setDate(startOfWeek.getDate() + i)
    dates.push(date)
  }
  return dates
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

function getMondayFirstDayIndex(day: number) {
  return (day + 6) % 7
}

function getSessionTimeZone(cls: { startTime: string; timezone?: string | null; location?: { timezone?: string | null } | null }) {
  return resolveClassSessionTimeZone({
    classSessionTimeZone: cls.timezone,
    locationTimeZone: cls.location?.timezone,
  })
}

function getSessionWeekdayIndex(cls: ClassSession) {
  const weekday = formatLocalDate(new Date(cls.startTime), {
    timeZone: getSessionTimeZone(cls),
    weekday: "short",
  })
  return WEEKDAY_TO_INDEX[weekday] ?? getMondayFirstDayIndex(new Date(cls.startTime).getDay())
}

function formatSessionDateLabel(cls: ClassSession) {
  return formatDateInTimeZone(cls.startTime, getSessionTimeZone(cls), {
    weekday: "short",
    month: "short",
    day: "numeric",
  })
}

function formatSessionTimeRange(cls: { startTime: string; endTime: string; timezone?: string | null; location?: { timezone?: string | null } | null }) {
  const timeZone = getSessionTimeZone(cls)
  return formatTimeRangeInTimeZone(cls.startTime, cls.endTime, timeZone)
}

function getFillToneFromRate(fillRate: number) {
  if (fillRate >= 85) return "text-emerald-700 bg-emerald-50 border-emerald-100"
  if (fillRate >= 40) return "text-amber-700 bg-amber-50 border-amber-100"
  return "text-red-700 bg-red-50 border-red-100"
}

function getFillSummary(classes: Array<Pick<ClassSession, "capacity" | "_count">>) {
  const totals = classes.reduce(
    (summary, cls) => ({
      booked: summary.booked + cls._count.bookings,
      capacity: summary.capacity + Math.max(0, cls.capacity),
    }),
    { booked: 0, capacity: 0 }
  )
  const fillRate = totals.capacity > 0 ? Math.min(100, Math.round((totals.booked / totals.capacity) * 100)) : 0
  return { ...totals, fillRate }
}

function getRosterNames(cls: ClassSession) {
  return getBookedPeople(cls).map((person) => person.name)
}

/** Classes of one day grouped by their start time ("07:00"), earliest first. */
function groupByStartTime(classes: ClassSession[]) {
  const groups = new Map<string, { label: string; classes: ClassSession[] }>()
  for (const cls of classes) {
    const timeZone = getSessionTimeZone(cls)
    const key = getDatePartsInTimeZone(cls.startTime, timeZone).time
    const group = groups.get(key) || { label: formatTimeInTimeZone(cls.startTime, timeZone), classes: [] }
    group.classes.push(cls)
    groups.set(key, group)
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, group]) => ({ key, ...group }))
}

function formatBlockedRange(bt: BlockedTime) {
  const options: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", hour12: true }
  return `${new Date(bt.startTime).toLocaleTimeString([], options)} – ${new Date(bt.endTime).toLocaleTimeString([], options)}`
}

interface WeekCopyPreview {
  sourceClasses: number
  weeks: number
  willCreate: number
  skipped: number
  skippedByReason: { teacher_busy: number; location_busy: number; teacher_blocked: number; in_past: number }
}

export default function SchedulePage() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const initialTeacher = searchParams.get("teacher") || ""

  // The week being viewed lives in the URL (?week=), so saving or opening a class
  // and coming back lands on the same week instead of jumping to today.
  const [weekOffset, setWeekOffset] = useState(() => weekOffsetFromDateKey(searchParams.get(SCHEDULE_WEEK_PARAM)) ?? 0)
  const [loading, setLoading] = useState(true)
  const [locations, setLocations] = useState<Location[]>([])
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [classTypes, setClassTypes] = useState<ClassType[]>([])
  const [classes, setClasses] = useState<ClassSession[]>([])
  const [blockedTimes, setBlockedTimes] = useState<BlockedTime[]>([])
  const [swapRequests, setSwapRequests] = useState<ClassSwapRequest[]>([])
  // Settings: "Show who's booked on the schedule" (on unless the studio turned it off).
  const [showBookedNames, setShowBookedNames] = useState(true)

  // Filters
  const [filterLocation, setFilterLocation] = useState<string>("all")
  const [filterTeacher, setFilterTeacher] = useState<string>(initialTeacher || "all")
  const [filterClassType, setFilterClassType] = useState<string>("all")
  const [showBlockedTimes, setShowBlockedTimes] = useState<boolean>(true)
  const [viewMode, setViewMode] = useState<ScheduleView>("week")
  const [dayIndex, setDayIndex] = useState(() => getMondayFirstDayIndex(new Date().getDay()))
  const [searchQuery, setSearchQuery] = useState("")
  const [timeScope, setTimeScope] = useState<"upcoming" | "past">("upcoming")

  // Multi-select state
  const [selectMode, setSelectMode] = useState(false)
  const [selectedClasses, setSelectedClasses] = useState<Set<string>>(new Set())
  const [bulkActionLoading, setBulkActionLoading] = useState(false)
  const [showReassignModal, setShowReassignModal] = useState(false)
  const [reassignTeacherId, setReassignTeacherId] = useState<string>("")
  const [updatingSwapRequestId, setUpdatingSwapRequestId] = useState<string | null>(null)
  const [cancelClassId, setCancelClassId] = useState<string | null>(null)
  const [showBulkCancel, setShowBulkCancel] = useState(false)

  // Copy & paste
  const [copiedClass, setCopiedClass] = useState<CopiedScheduleClass | null>(null)
  const [pastingDateKey, setPastingDateKey] = useState<string | null>(null)
  const [pasteNotice, setPasteNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null)
  const [showCopyWeekDialog, setShowCopyWeekDialog] = useState(false)
  const [copyWeekFirstDate, setCopyWeekFirstDate] = useState("")
  const [copyWeekUntil, setCopyWeekUntil] = useState("")
  const [copyWeekPreview, setCopyWeekPreview] = useState<WeekCopyPreview | null>(null)
  const [copyWeekError, setCopyWeekError] = useState<string | null>(null)
  const [copyWeekLoading, setCopyWeekLoading] = useState(false)

  const weekDates = getWeekDates(weekOffset)
  const weekStartKey = weekStartKeyFromOffset(weekOffset)

  useEffect(() => {
    setCopiedClass(readCopiedScheduleClass())
    const rememberedView = readStored(VIEW_STORAGE_KEY)
    if (rememberedView === "week" || rememberedView === "day" || rememberedView === "list") {
      setViewMode(rememberedView)
    }
    let cancelled = false
    fetch("/api/studio/schedule/view-settings", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.showBookedNames === "boolean") setShowBookedNames(data.showBookedNames)
      })
      .catch(() => {
        // Keep the default (names shown) if the switch can't be read.
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    rememberScheduleWeek(weekOffset === 0 ? null : weekStartKey)

    const params = new URLSearchParams(window.location.search)
    const currentWeekParam = params.get(SCHEDULE_WEEK_PARAM)
    if (weekOffset === 0) {
      if (currentWeekParam === null) return
      params.delete(SCHEDULE_WEEK_PARAM)
    } else {
      if (currentWeekParam === weekStartKey) return
      params.set(SCHEDULE_WEEK_PARAM, weekStartKey)
    }
    const query = params.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }, [weekOffset, weekStartKey, pathname, router])

  const changeView = (nextView: ScheduleView) => {
    setViewMode(nextView)
    writeStored(VIEW_STORAGE_KEY, nextView)
  }

  const changeLocation = (locationId: string) => {
    setFilterLocation(locationId)
    writeStored(LOCATION_STORAGE_KEY, locationId === "all" ? null : locationId)
  }

  const jumpToDate = (value: string) => {
    const offset = weekOffsetFromDateKey(value)
    if (offset !== null) setWeekOffset(offset)
  }

  const goToToday = () => {
    setWeekOffset(0)
    setDayIndex(getMondayFirstDayIndex(new Date().getDay()))
  }

  const moveDay = (step: -1 | 1) => {
    const next = dayIndex + step
    if (next < 0) {
      setWeekOffset((prev) => prev - 1)
      setDayIndex(6)
    } else if (next > 6) {
      setWeekOffset((prev) => prev + 1)
      setDayIndex(0)
    } else {
      setDayIndex(next)
    }
  }

  const handleCopyClass = (cls: ClassSession, e?: React.MouseEvent) => {
    e?.preventDefault()
    e?.stopPropagation()
    const timeZone = getSessionTimeZone(cls)
    const copied: CopiedScheduleClass = {
      sourceClassId: cls.id,
      classTypeId: cls.classType.id,
      classTypeName: cls.classType.name,
      teacherId: cls.teacher.id,
      teacherName: `${cls.teacher.user.firstName} ${cls.teacher.user.lastName}`.trim(),
      locationId: cls.locationId,
      locationName: cls.location.name,
      capacity: cls.capacity,
      time: getDatePartsInTimeZone(cls.startTime, timeZone).time,
      durationMinutes: Math.max(1, Math.round((new Date(cls.endTime).getTime() - new Date(cls.startTime).getTime()) / 60000)),
      timeZone,
    }
    storeCopiedScheduleClass(copied)
    setCopiedClass(copied)
    setPasteNotice(null)
    if (viewMode === "list") setViewMode("week")
  }

  const clearCopiedClass = () => {
    storeCopiedScheduleClass(null)
    setCopiedClass(null)
    setPasteNotice(null)
  }

  const handlePasteClass = async (date: Date) => {
    if (!copiedClass || pastingDateKey) return
    const dateKey = toDateKey(date)
    const dayLabel = date.toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long" })
    setPastingDateKey(dateKey)
    setPasteNotice(null)
    try {
      const startTime = zonedDateTimeToUtc({ date: dateKey, time: copiedClass.time, timeZone: copiedClass.timeZone })
      const endTime = new Date(startTime.getTime() + copiedClass.durationMinutes * 60000)
      const res = await fetch("/api/studio/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classTypeId: copiedClass.classTypeId,
          teacherId: copiedClass.teacherId,
          locationId: copiedClass.locationId,
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          timeZone: copiedClass.timeZone,
          capacity: copiedClass.capacity,
        }),
      })
      if (res.ok) {
        setPasteNotice({ tone: "success", text: `Added ${copiedClass.classTypeName} at ${copiedClass.time} on ${dayLabel}.` })
        await fetchSchedule()
      } else {
        const data = await res.json().catch(() => null)
        setPasteNotice({
          tone: "error",
          text: `Not added on ${dayLabel}: ${data?.message || data?.error || "something went wrong"}.`,
        })
      }
    } catch (error) {
      console.error("Failed to paste class:", error)
      setPasteNotice({ tone: "error", text: `Not added on ${dayLabel}. Please try again.` })
    } finally {
      setPastingDateKey(null)
    }
  }

  const openCopyWeekDialog = () => {
    const nextWeekStart = weekStartKeyFromOffset(weekOffset + 1)
    setCopyWeekFirstDate(nextWeekStart)
    setCopyWeekUntil(toDateKey(getWeekDates(weekOffset + 1)[6]))
    setCopyWeekPreview(null)
    setCopyWeekError(null)
    setShowCopyWeekDialog(true)
  }

  const requestWeekCopy = async (preview: boolean) => {
    const res = await fetch("/api/studio/schedule/copy-week", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceWeekStart: weekStartKey,
        firstTargetDate: copyWeekFirstDate,
        repeatUntil: copyWeekUntil,
        locationId: filterLocation !== "all" ? filterLocation : undefined,
        teacherId: filterTeacher !== "all" ? filterTeacher : undefined,
        classTypeId: filterClassType !== "all" ? filterClassType : undefined,
        preview,
      }),
    })
    const data = await res.json().catch(() => null)
    return { ok: res.ok, data }
  }

  // Live preview of what the copy will do, refreshed as the dates change.
  useEffect(() => {
    if (!showCopyWeekDialog || !copyWeekFirstDate || !copyWeekUntil) return
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const { ok, data } = await requestWeekCopy(true)
        if (cancelled) return
        setCopyWeekPreview(ok ? data : null)
        setCopyWeekError(ok ? null : data?.error || "Could not check those dates.")
      } catch {
        if (!cancelled) setCopyWeekError("Could not check those dates.")
      }
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [showCopyWeekDialog, copyWeekFirstDate, copyWeekUntil])

  const handleCopyWeek = async () => {
    setCopyWeekLoading(true)
    setCopyWeekError(null)
    try {
      const { ok, data } = await requestWeekCopy(false)
      if (ok) {
        setShowCopyWeekDialog(false)
        setPasteNotice({
          tone: "success",
          text: `Copied this week into ${data.weeks} week${data.weeks === 1 ? "" : "s"}: ${data.created} classes added${data.skipped ? `, ${data.skipped} skipped because the slot was already taken` : ""}.`,
        })
        await fetchSchedule()
      } else {
        setCopyWeekError(data?.error || "Failed to copy the week.")
      }
    } catch (error) {
      console.error("Failed to copy week:", error)
      setCopyWeekError("Failed to copy the week.")
    } finally {
      setCopyWeekLoading(false)
    }
  }

  // Toggle selection for a class
  const toggleSelectClass = (classId: string, e: React.MouseEvent) => {
    if (!selectMode) return
    e.preventDefault()
    e.stopPropagation()

    const newSelected = new Set(selectedClasses)
    if (newSelected.has(classId)) {
      newSelected.delete(classId)
    } else {
      newSelected.add(classId)
    }
    setSelectedClasses(newSelected)
  }

  // Select all visible classes
  const selectAllClasses = () => {
    setSelectedClasses(new Set(visibleClasses.map(c => c.id)))
  }

  // Clear selection
  const clearSelection = () => {
    setSelectedClasses(new Set())
    setSelectMode(false)
  }

  // Bulk delete selected classes: the in-page box shows the numbers first
  const handleBulkDelete = () => {
    if (selectedClasses.size === 0) return
    setShowBulkCancel(true)
  }

  // Bulk reassign selected classes
  const handleBulkReassign = async () => {
    if (selectedClasses.size === 0 || !reassignTeacherId) return

    setBulkActionLoading(true)
    try {
      const res = await fetch('/api/studio/schedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          classIds: Array.from(selectedClasses),
          teacherId: reassignTeacherId
        })
      })

      if (res.ok) {
        const data = await res.json()
        alert(`Successfully reassigned ${data.updated} classes`)
        // Update local state
        const newTeacher = teachers.find(t => t.id === reassignTeacherId)
        if (newTeacher) {
          setClasses(classes.map(c =>
            selectedClasses.has(c.id)
              ? { ...c, teacher: newTeacher }
              : c
          ))
        }
        clearSelection()
        setShowReassignModal(false)
        setReassignTeacherId("")
      } else {
        const data = await res.json()
        alert(data.message || data.error || 'Failed to reassign classes')
      }
    } catch (error) {
      console.error('Failed to reassign classes:', error)
      alert('Failed to reassign classes')
    } finally {
      setBulkActionLoading(false)
    }
  }

  // One dot colour per location, in the studio's location order.
  const locationDotMap: Record<string, string> = {}
  locations.forEach((loc, index) => {
    locationDotMap[loc.id] = locationDotColors[index % locationDotColors.length]
  })

  // Fetch schedule classes only (for refresh)
  const fetchSchedule = async () => {
    const startDate = weekDates[0].toISOString()
    const endDate = new Date(weekDates[6])
    endDate.setHours(23, 59, 59, 999)

    const [classesRes, blockedRes, swapRes] = await Promise.all([
      fetch(`/api/studio/schedule?start=${startDate}&end=${endDate.toISOString()}`),
      fetch(`/api/studio/blocked-times?start=${startDate}&end=${endDate.toISOString()}`),
      fetch("/api/studio/class-swaps?status=PENDING"),
    ])

    if (classesRes.ok) {
      const classesData = await classesRes.json()
      setClasses(classesData)
    }

    if (blockedRes.ok) {
      const blockedData = await blockedRes.json()
      setBlockedTimes(blockedData)
    }

    if (swapRes.ok) {
      const swapData = await swapRes.json()
      setSwapRequests(swapData)
    }
  }

  // Fetch all data on initial load and week change
  useEffect(() => {
    async function fetchData() {
      setLoading(true)
      try {
        const [locRes, teacherRes, classTypeRes] = await Promise.all([
          fetch('/api/studio/locations'),
          fetch('/api/studio/teachers'),
          fetch('/api/studio/class-types'),
        ])

        if (locRes.ok) {
          const locData: Location[] = await locRes.json()
          setLocations(locData)
          // Open on the location the owner looked at last time, while it is still open.
          const rememberedLocation = readStored(LOCATION_STORAGE_KEY)
          if (rememberedLocation && locData.some((loc) => loc.id === rememberedLocation && loc.isActive !== false)) {
            setFilterLocation((current) => (current === "all" ? rememberedLocation : current))
          }
        }

        if (teacherRes.ok) {
          const teacherData = await teacherRes.json()
          setTeachers(teacherData)
        }

        if (classTypeRes.ok) {
          const classTypeData = await classTypeRes.json()
          setClassTypes(classTypeData)
        }

        await fetchSchedule()
      } catch (error) {
        console.error("Failed to fetch schedule data:", error)
      }
      setLoading(false)
    }
    fetchData()
  }, [weekOffset])

  // Auto-refresh schedule every 30 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      fetchSchedule()
    }, 30000) // 30 seconds

    return () => clearInterval(interval)
  }, [weekOffset])

  // Filter classes
  const filteredClasses = classes.filter(cls => {
    if (filterLocation !== "all" && cls.locationId !== filterLocation) return false
    if (filterTeacher !== "all" && cls.teacher.id !== filterTeacher) return false
    if (filterClassType !== "all" && cls.classType.id !== filterClassType) return false
    return true
  })

  const listFilteredClasses = useMemo(() => {
    const now = new Date()
    const query = searchQuery.trim().toLowerCase()

    return filteredClasses
      .filter((cls) => {
        const classStart = new Date(cls.startTime)
        if (timeScope === "upcoming" && classStart < now) return false
        if (timeScope === "past" && classStart >= now) return false
        return true
      })
      .filter((cls) => {
        if (!query) return true
        const instructor = `${cls.teacher.user.firstName} ${cls.teacher.user.lastName}`.toLowerCase()
        const roster = showBookedNames ? getRosterNames(cls).join(" ").toLowerCase() : ""
        return (
          cls.classType.name.toLowerCase().includes(query) ||
          instructor.includes(query) ||
          cls.location.name.toLowerCase().includes(query) ||
          roster.includes(query)
        )
      })
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
  }, [filteredClasses, searchQuery, timeScope, showBookedNames])

  // Group classes by day
  const classesByDay: Record<number, ClassSession[]> = {}
  for (let i = 0; i < 7; i++) {
    classesByDay[i] = []
  }

  filteredClasses.forEach(cls => {
    const day = getSessionWeekdayIndex(cls)
    classesByDay[day].push(cls)
  })

  // Sort classes by time within each day
  Object.keys(classesByDay).forEach(day => {
    classesByDay[parseInt(day)].sort((a, b) =>
      new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
    )
  })

  // Filter and group blocked times by day
  const filteredBlockedTimes = blockedTimes.filter(bt => {
    if (filterTeacher !== "all" && bt.teacherId !== filterTeacher) return false
    return true
  })

  const blockedByDay: Record<number, BlockedTime[]> = {}
  for (let i = 0; i < 7; i++) {
    blockedByDay[i] = []
  }

  if (showBlockedTimes) {
    filteredBlockedTimes.forEach(bt => {
      const day = getMondayFirstDayIndex(new Date(bt.startTime).getDay())
      blockedByDay[day].push(bt)
    })
  }

  const formatDateRange = () => {
    const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }
    return `${formatLocalDate(weekDates[0], options)} - ${formatLocalDate(weekDates[6], options)}`
  }

  const activeLocations = locations.filter((location) => location.isActive !== false || classes.some((cls) => cls.locationId === location.id))
  const hasMultipleLocations = activeLocations.length > 1
  const showLocationOnCards = hasMultipleLocations && filterLocation === "all"
  const hasActiveFilters = filterLocation !== "all" || filterTeacher !== "all" || filterClassType !== "all"
  const weeklyFillSummary = getFillSummary(filteredClasses)
  const weeklyFillTone = getFillToneFromRate(weeklyFillSummary.fillRate)
  const dayClasses = classesByDay[dayIndex] || []
  const dayDate = weekDates[dayIndex]
  const visibleClasses = viewMode === "list" ? listFilteredClasses : viewMode === "day" ? dayClasses : filteredClasses

  const clearFilters = () => {
    changeLocation("all")
    setFilterTeacher("all")
    setFilterClassType("all")
  }

  // Under each day: "Paste" while a class is copied, otherwise a shortcut to add a class or event on that date.
  const renderDayAction = (date: Date) => {
    const dateKey = toDateKey(date)
    if (copiedClass) {
      return (
        <Button
          type="button"
          size="sm"
          onClick={() => void handlePasteClass(date)}
          disabled={pastingDateKey !== null}
          className="h-7 bg-violet-600 px-2.5 text-xs hover:bg-violet-700"
        >
          {pastingDateKey === dateKey ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <>
              <ClipboardPaste className="mr-1 h-3.5 w-3.5" />
              Paste
            </>
          )}
        </Button>
      )
    }
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            title="Add a class or an event on this day"
            className="inline-flex h-7 items-center rounded-md px-2 text-xs font-medium text-gray-500 transition hover:bg-white hover:text-violet-700"
          >
            <Plus className="mr-0.5 h-3.5 w-3.5" />
            Add
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center">
          <DropdownMenuItem asChild>
            <Link href={`/studio/schedule/new?date=${dateKey}`} className="flex items-center gap-2">
              <Calendar className="h-4 w-4" />
              Class
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/studio/schedule/new-event?date=${dateKey}`} className="flex items-center gap-2">
              <Sparkles className="h-4 w-4" />
              Pop-up / event
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  const handleCancelClass = (classId: string) => {
    setCancelClassId(classId)
  }

  const handleSwapRequestAction = async (requestId: string, action: "APPROVE" | "DECLINE") => {
    setUpdatingSwapRequestId(requestId)
    try {
      const response = await fetch("/api/studio/class-swaps", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, action }),
      })

      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        alert(data.error || `Failed to ${action.toLowerCase()} swap request`)
        return
      }

      setSwapRequests((prev) => prev.filter((request) => request.id !== requestId))
      if (action === "APPROVE") {
        await fetchSchedule()
      }
    } catch (error) {
      console.error(`Failed to ${action.toLowerCase()} swap request:`, error)
      alert(`Failed to ${action.toLowerCase()} swap request`)
    } finally {
      setUpdatingSwapRequestId(null)
    }
  }

  // One class card. In select mode a tap selects it; otherwise it opens the class.
  const renderClassCard = (cls: ClassSession, density: "compact" | "roomy", inLocationColumn = false) => {
    const isSelected = selectedClasses.has(cls.id)
    const card = (
      <ScheduleClassCard
        cls={cls}
        showBookedNames={showBookedNames}
        showLocation={showLocationOnCards && !inLocationColumn}
        locationDotClass={locationDotMap[cls.locationId]}
        density={density}
        selectMode={selectMode}
        selected={isSelected}
        copied={copiedClass?.sourceClassId === cls.id}
        onCopy={(e) => handleCopyClass(cls, e)}
      />
    )
    if (selectMode) {
      return (
        <div key={cls.id} role="button" tabIndex={0} className="cursor-pointer" onClick={(e) => toggleSelectClass(cls.id, e)}>
          {card}
        </div>
      )
    }
    return (
      <Link key={cls.id} href={`/studio/schedule/${cls.id}`} className="block rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
        {card}
      </Link>
    )
  }

  const renderBlockedTime = (bt: BlockedTime, compact: boolean) => (
    <div key={bt.id} className={`rounded-lg border border-red-100 border-l-[3px] border-l-red-400 bg-red-50/70 ${compact ? "px-2.5 py-2" : "p-3"}`}>
      <p className="flex items-center gap-1 text-[11px] font-semibold text-red-700">
        <Ban className="h-3 w-3" />
        Blocked · {formatBlockedRange(bt)}
      </p>
      <p className="mt-0.5 truncate text-[11px] text-red-600">
        {bt.teacher.user.firstName} {bt.teacher.user.lastName[0]}.{bt.reason ? ` · ${bt.reason}` : ""}
      </p>
    </div>
  )

  // Get selected teacher name for header
  const selectedTeacher = teachers.find(t => t.id === filterTeacher)

  // Day view columns: one per location when the whole studio is showing, so classes at the
  // same time in different studios sit side by side on the same row.
  const dayColumns = showLocationOnCards
    ? activeLocations.map((location) => ({ id: location.id, name: location.name, dot: locationDotMap[location.id] }))
    : null
  const dayTimeGroups = groupByStartTime(dayClasses)

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      <ClassCancelDialog
        open={cancelClassId !== null}
        seriesApiPath={`/api/studio/schedule/${cancelClassId ?? ""}/series`}
        onClose={() => setCancelClassId(null)}
        onCancelled={() => {
          setCancelClassId(null)
          void fetchSchedule()
        }}
      />
      <BulkClassCancelDialog
        open={showBulkCancel}
        classIds={Array.from(selectedClasses)}
        onClose={() => setShowBulkCancel(false)}
        onCancelled={() => {
          setShowBulkCancel(false)
          clearSelection()
          void fetchSchedule()
        }}
      />
      <Dialog open={showCopyWeekDialog} onOpenChange={setShowCopyWeekDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Copy this week</DialogTitle>
            <DialogDescription>
              Copies the {filteredClasses.length} class{filteredClasses.length === 1 ? "" : "es"} showing for {formatDateRange()} into later
              weeks, with the same times, teachers and locations.{hasActiveFilters ? " Only the classes matching your filters are copied." : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="copyWeekFirstDate">First week to fill</Label>
              <Input
                id="copyWeekFirstDate"
                type="date"
                value={copyWeekFirstDate}
                onChange={(e) => {
                  setCopyWeekFirstDate(e.target.value)
                  if (e.target.value && copyWeekUntil < e.target.value) setCopyWeekUntil(e.target.value)
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="copyWeekUntil">Keep repeating every week until</Label>
              <Input
                id="copyWeekUntil"
                type="date"
                value={copyWeekUntil}
                min={copyWeekFirstDate}
                onChange={(e) => setCopyWeekUntil(e.target.value)}
              />
              <p className="text-xs text-gray-500">Leave it in the same week to copy into just that one week.</p>
            </div>
            {copyWeekError ? (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{copyWeekError}</p>
            ) : copyWeekPreview ? (
              <div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-800">
                <p className="font-medium">
                  This will add {copyWeekPreview.willCreate} class{copyWeekPreview.willCreate === 1 ? "" : "es"} across {copyWeekPreview.weeks} week
                  {copyWeekPreview.weeks === 1 ? "" : "s"}.
                </p>
                {copyWeekPreview.skipped > 0 && (
                  <p className="mt-1 text-blue-700">
                    {copyWeekPreview.skipped} will be skipped so nothing is doubled up
                    {copyWeekPreview.skippedByReason.teacher_busy + copyWeekPreview.skippedByReason.location_busy > 0
                      ? ` (${copyWeekPreview.skippedByReason.teacher_busy + copyWeekPreview.skippedByReason.location_busy} already have a class at that time`
                      : " ("}
                    {copyWeekPreview.skippedByReason.teacher_blocked > 0
                      ? `${copyWeekPreview.skippedByReason.teacher_busy + copyWeekPreview.skippedByReason.location_busy > 0 ? ", " : ""}${copyWeekPreview.skippedByReason.teacher_blocked} teacher time off`
                      : ""}
                    {copyWeekPreview.skippedByReason.in_past > 0
                      ? `${copyWeekPreview.skipped - copyWeekPreview.skippedByReason.in_past > 0 ? ", " : ""}${copyWeekPreview.skippedByReason.in_past} in the past`
                      : ""}
                    ).
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm text-gray-500">Checking those dates…</p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setShowCopyWeekDialog(false)} disabled={copyWeekLoading}>
              Cancel
            </Button>
            <Button
              type="button"
              className="bg-violet-600 hover:bg-violet-700"
              onClick={() => void handleCopyWeek()}
              disabled={copyWeekLoading || !copyWeekPreview || copyWeekPreview.willCreate === 0 || Boolean(copyWeekError)}
            >
              {copyWeekLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                `Add ${copyWeekPreview?.willCreate ?? ""} classes`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reassign Modal */}
      {showReassignModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
          <Card className="w-[92vw] max-w-[400px] shadow-xl">
            <CardContent className="p-6">
              <h2 className="font-semibold text-lg text-gray-900 mb-4">
                Reassign {selectedClasses.size} Classes
              </h2>
              <p className="text-gray-500 mb-4">
                Select a new teacher for the selected classes:
              </p>
              <Select value={reassignTeacherId} onValueChange={setReassignTeacherId}>
                <SelectTrigger className="mb-4">
                  <SelectValue placeholder="Select teacher..." />
                </SelectTrigger>
                <SelectContent>
                  {teachers.map(teacher => (
                    <SelectItem key={teacher.id} value={teacher.id}>
                      {teacher.user.firstName} {teacher.user.lastName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    setShowReassignModal(false)
                    setReassignTeacherId("")
                  }}
                >
                  Cancel
                </Button>
                <Button
                  className="flex-1 bg-violet-600 hover:bg-violet-700"
                  onClick={handleBulkReassign}
                  disabled={!reassignTeacherId || bulkActionLoading}
                >
                  {bulkActionLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    "Reassign"
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Header */}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {selectedTeacher
              ? `${selectedTeacher.user.firstName}'s Schedule`
              : 'Schedule'}
          </h1>
          <p className="text-gray-500 mt-1">
            {selectedTeacher
              ? `Viewing classes taught by ${selectedTeacher.user.firstName} ${selectedTeacher.user.lastName}`
              : 'Manage your class schedule'}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
          <SettingsShortcuts links={[{ href: "/studio/schedule/settings", label: "Schedule settings" }]} className="col-span-2 [&_a]:h-10" />
          <Link href="/studio/schedule/new" className="w-full sm:w-auto">
            <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
              <Plus className="h-4 w-4 mr-2" />
              Add Class
            </Button>
          </Link>
          <Link href="/studio/schedule/new-event" className="w-full sm:w-auto">
            <Button variant="outline" className="w-full border-violet-200 text-violet-700 hover:bg-violet-50 sm:w-auto" title="Make a one-off pop-up or event and put it on the schedule in one step">
              <Sparkles className="h-4 w-4 mr-2" />
              Add pop-up / event
            </Button>
          </Link>
        </div>
      </div>

      <TimetableEndingBanner onCopyWeek={openCopyWeekDialog} />

      {(copiedClass || pasteNotice) && (
        <Card className="sticky top-2 z-20 mb-4 border-0 border-l-4 border-l-violet-500 bg-violet-50 shadow-md">
          <CardContent className="p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                {copiedClass && (
                  <>
                    <p className="flex items-center gap-2 text-sm font-semibold text-violet-900">
                      <Copy className="h-4 w-4 shrink-0" />
                      Copied: {copiedClass.classTypeName} · {copiedClass.time} · {copiedClass.teacherName} · {copiedClass.locationName}
                    </p>
                    <p className="mt-0.5 text-xs text-violet-700">
                      Press &ldquo;Paste&rdquo; on any day to add it there. Change week and keep pasting as many times as you need.
                    </p>
                  </>
                )}
                {pasteNotice && (
                  <p className={`text-sm font-medium ${copiedClass ? "mt-2" : ""} ${pasteNotice.tone === "success" ? "text-emerald-700" : "text-red-700"}`}>
                    {pasteNotice.text}
                  </p>
                )}
              </div>
              <Button variant="outline" size="sm" onClick={clearCopiedClass} className="w-full shrink-0 sm:w-auto">
                <X className="h-4 w-4 mr-1" />
                {copiedClass ? "Done pasting" : "Dismiss"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {swapRequests.length > 0 && (
        <Card className="mb-4 border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-gray-900">Pending Teacher Swap Requests</h2>
              <Badge className="bg-amber-100 text-amber-700">{swapRequests.length}</Badge>
            </div>
            <div className="space-y-3">
              {swapRequests.map((request) => (
                <div
                  key={request.id}
                  className="rounded-lg border border-gray-200 bg-gray-50 p-3"
                >
                  <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-gray-900">
                        {request.classSession.classType.name} at {request.classSession.location.name}
                      </p>
                      <p className="text-xs text-gray-500">
                        {formatDateInTimeZone(request.classSession.startTime, getSessionTimeZone(request.classSession), {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                        })}{" "}
                        {formatSessionTimeRange(request.classSession)}
                      </p>
                      <p className="text-xs text-gray-600">
                        {request.fromTeacher.user.firstName} {request.fromTeacher.user.lastName}{" "}
                        → {request.toTeacher.user.firstName} {request.toTeacher.user.lastName}
                      </p>
                      {request.notes ? (
                        <p className="text-xs text-gray-600">Note: {request.notes}</p>
                      ) : null}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-red-200 text-red-600 hover:bg-red-50"
                        disabled={updatingSwapRequestId === request.id}
                        onClick={() => void handleSwapRequestAction(request.id, "DECLINE")}
                      >
                        {updatingSwapRequestId === request.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          "Decline"
                        )}
                      </Button>
                      <Button
                        size="sm"
                        className="bg-emerald-600 hover:bg-emerald-700"
                        disabled={updatingSwapRequestId === request.id}
                        onClick={() => void handleSwapRequestAction(request.id, "APPROVE")}
                      >
                        {updatingSwapRequestId === request.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          "Approve"
                        )}
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Bulk Actions Bar */}
      {selectMode && selectedClasses.size > 0 && (
        <Card className="border-0 shadow-sm mb-4 bg-violet-50 border-l-4 border-l-violet-500">
          <CardContent className="p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center gap-3">
                <CheckSquare className="h-5 w-5 text-violet-600" />
                <span className="font-medium text-violet-900">
                  {selectedClasses.size} class{selectedClasses.size > 1 ? 'es' : ''} selected
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={selectAllClasses}
                  className="w-full sm:w-auto"
                >
                  Select All ({visibleClasses.length})
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full text-violet-600 border-violet-200 hover:bg-violet-100 sm:w-auto"
                  onClick={() => setShowReassignModal(true)}
                  disabled={bulkActionLoading}
                >
                  <UserCog className="h-4 w-4 mr-1" />
                  Reassign
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full text-red-600 border-red-200 hover:bg-red-50 sm:w-auto"
                  onClick={handleBulkDelete}
                  disabled={bulkActionLoading}
                >
                  {bulkActionLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <Trash2 className="h-4 w-4 mr-1" />
                      Delete
                    </>
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearSelection}
                  className="w-full sm:w-auto"
                >
                  <X className="h-4 w-4 mr-1" />
                  Clear
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Toolbar: view, location, filters and tools */}
      <Card className="border-0 shadow-sm mb-4">
        <CardContent className="space-y-3 p-3 sm:p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="inline-flex w-full rounded-lg border border-gray-200 bg-white p-1 sm:w-auto" role="tablist" aria-label="Schedule view">
              {([
                { value: "week", label: "Week", icon: Calendar },
                { value: "day", label: "Day", icon: CalendarDays },
                { value: "list", label: "List", icon: List },
              ] as const).map((option) => {
                const Icon = option.icon
                const active = viewMode === option.value
                return (
                  <Button
                    key={option.value}
                    variant="ghost"
                    size="sm"
                    role="tab"
                    aria-selected={active}
                    onClick={() => changeView(option.value)}
                    className={`flex-1 sm:flex-none ${active ? "bg-violet-100 text-violet-700 hover:bg-violet-100" : "text-gray-600"}`}
                  >
                    <Icon className="h-4 w-4 mr-1" />
                    {option.label}
                  </Button>
                )
              })}
            </div>
            <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:justify-end">
              <Button
                variant={selectMode ? "default" : "outline"}
                size="sm"
                onClick={() => {
                  if (selectMode) {
                    clearSelection()
                  } else {
                    setSelectMode(true)
                  }
                }}
                className={selectMode ? "bg-violet-600 hover:bg-violet-700" : "text-gray-600"}
              >
                <CheckSquare className="h-4 w-4 sm:mr-2" />
                <span className="ml-1 sm:ml-0">{selectMode ? "Cancel Select" : "Select Multiple"}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={openCopyWeekDialog}
                disabled={loading || filteredClasses.length === 0}
                className="text-gray-600"
                title="Copy every class in this week into later weeks"
              >
                <CopyPlus className="h-4 w-4 sm:mr-2" />
                <span className="ml-1 sm:ml-0">Copy week</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchSchedule()}
                className="text-gray-600"
                title="Refresh (the schedule also refreshes by itself every 30 seconds)"
              >
                <RefreshCw className="h-4 w-4 sm:mr-2" />
                <span className="ml-1 sm:ml-0">Refresh</span>
              </Button>
            </div>
          </div>

          {/* Locations: each studio location has its own schedule */}
          {hasMultipleLocations && (
            <div className="app-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Locations">
              {[{ id: "all", name: "All locations", dot: null as string | null }, ...activeLocations.map((location) => ({ id: location.id, name: location.name, dot: locationDotMap[location.id] }))].map((option) => {
                const active = filterLocation === option.id
                const count = option.id === "all" ? classes.length : classes.filter((cls) => cls.locationId === option.id).length
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => changeLocation(option.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition ${
                      active ? "border-violet-300 bg-violet-600 text-white" : "border-gray-200 bg-white text-gray-700 hover:border-violet-200 hover:bg-violet-50"
                    }`}
                  >
                    {option.dot ? <span className={`h-2 w-2 rounded-full ${option.dot} ${active ? "ring-2 ring-white/70" : ""}`} aria-hidden="true" /> : null}
                    {option.name}
                    <span className={`text-xs tabular-nums ${active ? "text-violet-100" : "text-gray-400"}`}>{count}</span>
                  </button>
                )
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="hidden items-center gap-1.5 text-sm text-gray-500 sm:flex">
              <Filter className="h-4 w-4" />
              <span className="font-medium">Filters</span>
            </div>

            {/* Teacher Filter */}
            <Select value={filterTeacher} onValueChange={setFilterTeacher}>
              <SelectTrigger className="h-9 w-full sm:w-44">
                <Users className="h-4 w-4 mr-2 text-gray-400" />
                <SelectValue placeholder="All Teachers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Teachers</SelectItem>
                {teachers.map(teacher => (
                  <SelectItem key={teacher.id} value={teacher.id}>
                    {teacher.user.firstName} {teacher.user.lastName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Class Type Filter */}
            <Select value={filterClassType} onValueChange={setFilterClassType}>
              <SelectTrigger className="h-9 w-full sm:w-44">
                <Calendar className="h-4 w-4 mr-2 text-gray-400" />
                <SelectValue placeholder="All Classes" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Classes</SelectItem>
                {classTypes.map(ct => (
                  <SelectItem key={ct.id} value={ct.id}>{ct.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Blocked Times Toggle */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowBlockedTimes(!showBlockedTimes)}
              className={`h-9 ${showBlockedTimes ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100" : "text-gray-600"}`}
              aria-pressed={showBlockedTimes}
            >
              <Ban className="h-4 w-4 mr-2" />
              Blocked Times
              {blockedTimes.length > 0 && (
                <Badge className="ml-2 bg-white text-red-600 h-5 min-w-5 px-1">
                  {blockedTimes.length}
                </Badge>
              )}
            </Button>

            {hasActiveFilters && (
              <Button variant="ghost" size="sm" onClick={clearFilters} className="text-gray-500">
                <X className="h-4 w-4 mr-1" />
                Clear Filters
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Week / day navigation */}
      <Card className="border-0 shadow-sm mb-4">
        <CardContent className="p-3 sm:p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center justify-between gap-2 sm:justify-start">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => (viewMode === "day" ? moveDay(-1) : setWeekOffset(prev => prev - 1))}
                aria-label={viewMode === "day" ? "Previous day" : "Previous week"}
              >
                <ChevronLeft className="h-5 w-5" />
                <span className="hidden sm:inline">Previous</span>
              </Button>
              <div className="text-center sm:text-left">
                <p className="font-semibold text-gray-900">
                  {viewMode === "day"
                    ? dayDate.toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
                    : formatDateRange()}
                </p>
                <p className="text-sm text-gray-500">
                  {weekOffset === 0 ? "This Week" : weekOffset > 0 ? `${weekOffset} week${weekOffset > 1 ? 's' : ''} ahead` : `${Math.abs(weekOffset)} week${Math.abs(weekOffset) > 1 ? 's' : ''} ago`}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => (viewMode === "day" ? moveDay(1) : setWeekOffset(prev => prev + 1))}
                aria-label={viewMode === "day" ? "Next day" : "Next week"}
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronRight className="h-5 w-5" />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <div className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium ${weeklyFillTone}`} title="How full this week's classes are">
                <Users className="h-4 w-4" />
                <span>{weeklyFillSummary.fillRate}% full</span>
                <span className="text-current/60">({weeklyFillSummary.booked}/{weeklyFillSummary.capacity})</span>
              </div>
              <Input
                type="date"
                aria-label="Jump to date"
                title="Jump to a date"
                value={weekOffset === 0 ? "" : weekStartKey}
                onChange={(e) => jumpToDate(e.target.value)}
                className="h-9 w-[150px]"
              />
              {(weekOffset !== 0 || (viewMode === "day" && dayIndex !== getMondayFirstDayIndex(new Date().getDay()))) && (
                <Button variant="outline" size="sm" onClick={goToToday}>
                  Today
                </Button>
              )}
            </div>
          </div>

          {viewMode === "day" && (
            <div className="mt-3 grid grid-cols-7 gap-1" role="tablist" aria-label="Day of the week">
              {weekDates.map((date, index) => {
                const active = index === dayIndex
                const isToday = new Date().toDateString() === date.toDateString()
                const count = (classesByDay[index] || []).length
                return (
                  <button
                    key={index}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setDayIndex(index)}
                    className={`rounded-lg px-1 py-1.5 text-center transition ${
                      active ? "bg-violet-600 text-white" : isToday ? "bg-violet-50 text-violet-700 hover:bg-violet-100" : "text-gray-600 hover:bg-gray-50"
                    }`}
                  >
                    <span className="block text-[10px] font-semibold uppercase tracking-wide">{dayNames[index]}</span>
                    <span className="block text-base font-bold leading-tight">{date.getDate()}</span>
                    <span className={`block text-[10px] ${active ? "text-violet-100" : "text-gray-400"}`}>{count}</span>
                  </button>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {viewMode === "list" && (
        <Card className="border-0 shadow-sm mb-4">
          <CardContent className="p-4">
            <div className="flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
              <div className="relative w-full md:max-w-md">
                <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={showBookedNames ? "Search class, instructor, location or client" : "Search class, instructor, or location"}
                  className="pl-9"
                />
              </div>
              <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1 self-start">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setTimeScope("upcoming")}
                  className={`flex-1 ${timeScope === "upcoming" ? "bg-violet-100 text-violet-700" : "text-gray-600"}`}
                >
                  Upcoming
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setTimeScope("past")}
                  className={`flex-1 ${timeScope === "past" ? "bg-violet-100 text-violet-700" : "text-gray-600"}`}
                >
                  Past
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Schedule */}
      <Card className="border-0 shadow-sm">
        <CardContent className="p-3 sm:p-4 lg:p-5">
          {loading ? (
            <div className="flex items-center justify-center py-20">
              <RefreshCw className="h-8 w-8 animate-spin text-violet-500" />
              <span className="ml-3 text-gray-500">Loading schedule...</span>
            </div>
          ) : (
            <>
              {viewMode === "week" && (
                <>
                  {/* Phone: one day under another */}
                  <div className="space-y-3 md:hidden">
                    {weekDates.map((date, index) => {
                      const isToday = new Date().toDateString() === date.toDateString()
                      const dayList = classesByDay[index] || []
                      const dayBlocked = blockedByDay[index] || []

                      return (
                        <div key={index} className={`rounded-xl border p-3 ${isToday ? "border-violet-200 bg-violet-50/60" : "border-gray-100 bg-white"}`}>
                          <div className="mb-2 flex items-center justify-between gap-3">
                            <div className="flex items-baseline gap-2">
                              <p className={`text-xs font-semibold ${isToday ? "text-violet-700" : "text-gray-500"}`}>{dayNames[index]}</p>
                              <p className={`text-lg font-bold ${isToday ? "text-violet-700" : "text-gray-900"}`}>
                                {formatLocalDate(date, { month: "short", day: "numeric" })}
                              </p>
                              <p className="text-xs text-gray-400">
                                {dayList.length} class{dayList.length !== 1 ? "es" : ""}
                              </p>
                            </div>
                            {renderDayAction(date)}
                          </div>
                          <div className="space-y-2">
                            {dayBlocked.map((bt) => renderBlockedTime(bt, false))}
                            {dayList.length > 0
                              ? dayList.map((cls) => renderClassCard(cls, "roomy"))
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
                        const isToday = new Date().toDateString() === date.toDateString()
                        const dayList = classesByDay[index] || []
                        const dayBlocked = blockedByDay[index] || []
                        return (
                          <div
                            key={`head-${index}`}
                            className={`flex items-center justify-between rounded-lg px-2.5 py-2 ${isToday ? "bg-violet-100" : "bg-gray-50"}`}
                          >
                            <button
                              type="button"
                              className="min-w-0 text-left"
                              title="Open this day"
                              onClick={() => {
                                setDayIndex(index)
                                changeView("day")
                              }}
                            >
                              <p className={`text-[11px] font-semibold tracking-wide ${isToday ? "text-violet-700" : "text-gray-500"}`}>
                                {dayNames[index]} <span className={`text-base font-bold ${isToday ? "text-violet-700" : "text-gray-900"}`}>{date.getDate()}</span>
                              </p>
                              <p className="text-[11px] text-gray-400">
                                {dayList.length} class{dayList.length !== 1 ? "es" : ""}
                                {dayBlocked.length > 0 ? <span className="text-red-500"> · {dayBlocked.length} blocked</span> : null}
                              </p>
                            </button>
                            {renderDayAction(date)}
                          </div>
                        )
                      })}

                      {weekDates.map((_, index) => {
                        const dayList = classesByDay[index] || []
                        const dayBlocked = blockedByDay[index] || []
                        return (
                          <div key={`day-${index}`} className="min-h-[360px] space-y-2">
                            {dayBlocked.map((bt) => renderBlockedTime(bt, true))}
                            {dayList.length > 0
                              ? dayList.map((cls) => renderClassCard(cls, "compact"))
                              : dayBlocked.length === 0 && <p className="pt-4 text-center text-xs text-gray-400">No classes</p>}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </>
              )}

              {viewMode === "day" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-gray-500">
                      {dayClasses.length} class{dayClasses.length === 1 ? "" : "es"}
                      {dayClasses.length > 0 ? ` · ${getFillSummary(dayClasses).booked} booked of ${getFillSummary(dayClasses).capacity} places` : ""}
                    </p>
                    {renderDayAction(dayDate)}
                  </div>

                  {(blockedByDay[dayIndex] || []).length > 0 && (
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {(blockedByDay[dayIndex] || []).map((bt) => renderBlockedTime(bt, true))}
                    </div>
                  )}

                  {dayClasses.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-gray-200 py-12 text-center">
                      <p className="font-medium text-gray-700">No classes on this day</p>
                      <p className="mt-1 text-sm text-gray-500">Use Add to put a class or an event on it.</p>
                    </div>
                  ) : (
                    <>
                      {/* Phone, or one location: a list by start time */}
                      <div className={`space-y-4 ${dayColumns ? "md:hidden" : ""}`}>
                        {dayTimeGroups.map((group) => (
                          <div key={group.key} className="grid grid-cols-[56px_1fr] gap-3 sm:grid-cols-[72px_1fr]">
                            <p className="pt-2 text-right text-xs font-semibold tabular-nums text-gray-500">{group.label}</p>
                            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                              {group.classes.map((cls) => renderClassCard(cls, "roomy"))}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Computer, whole studio: one column per location, rows by start time */}
                      {dayColumns && (
                        <div className="app-scrollbar hidden overflow-x-auto pb-1 md:block">
                          <div
                            className="grid gap-x-3 gap-y-2"
                            style={{ gridTemplateColumns: `64px repeat(${dayColumns.length}, minmax(200px, 1fr))`, minWidth: `${64 + dayColumns.length * 212}px` }}
                          >
                            <div />
                            {dayColumns.map((column) => {
                              const count = dayClasses.filter((cls) => cls.locationId === column.id).length
                              return (
                                <button
                                  key={column.id}
                                  type="button"
                                  onClick={() => changeLocation(column.id)}
                                  title={`Show only ${column.name}`}
                                  className="sticky top-0 flex items-center gap-1.5 rounded-lg bg-gray-50 px-3 py-2 text-left text-sm font-semibold text-gray-800 hover:bg-violet-50"
                                >
                                  <span className={`h-2 w-2 shrink-0 rounded-full ${column.dot}`} aria-hidden="true" />
                                  <span className="truncate">{column.name}</span>
                                  <span className="ml-auto text-xs font-normal text-gray-400">{count}</span>
                                </button>
                              )
                            })}
                            {dayTimeGroups.map((group) => (
                              <div key={group.key} className="contents">
                                <p className="pt-2 text-right text-xs font-semibold tabular-nums text-gray-500">{group.label}</p>
                                {dayColumns.map((column) => (
                                  <div key={`${group.key}-${column.id}`} className="space-y-2">
                                    {group.classes.filter((cls) => cls.locationId === column.id).map((cls) => renderClassCard(cls, "roomy", true))}
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {viewMode === "list" && (
                <div className="space-y-3">
                  <div className="space-y-2 md:hidden">
                    {listFilteredClasses.length === 0 ? (
                      <div className="rounded-lg border border-gray-100 bg-white px-4 py-8 text-center">
                        <p className="text-base font-medium text-gray-700">No classes match your filters.</p>
                        <p className="text-sm text-gray-500 mt-1">Try adjusting search, time scope, or filter selections.</p>
                      </div>
                    ) : (
                      listFilteredClasses.map((cls) => (
                        <div key={cls.id}>
                          <p className="mb-1 text-xs font-medium text-gray-500">{formatSessionDateLabel(cls)}</p>
                          {renderClassCard(cls, "roomy")}
                        </div>
                      ))
                    )}
                  </div>
                  <div className="hidden md:block overflow-x-auto rounded-lg border border-gray-100">
                    <div className="min-w-[820px]">
                      <div className="grid grid-cols-12 gap-3 px-4 py-3 text-xs uppercase tracking-wide text-gray-500 font-medium bg-white sticky top-0 z-10 border-b">
                        <div className="col-span-2">Date / Time</div>
                        <div className="col-span-3">Class</div>
                        <div className="col-span-2">Instructor</div>
                        <div className="col-span-2">Location</div>
                        <div className="col-span-2">Booked</div>
                        <div className="col-span-1 text-right">Actions</div>
                      </div>

                      {listFilteredClasses.length === 0 ? (
                        <div className="px-4 py-12 text-center bg-white">
                          <p className="text-base font-medium text-gray-700">No classes match your filters.</p>
                          <p className="text-sm text-gray-500 mt-1">Try adjusting search, time scope, or filter selections.</p>
                        </div>
                      ) : (
                        listFilteredClasses.map((cls) => {
                          const isSelected = selectedClasses.has(cls.id)
                          const rowClass = `grid grid-cols-12 gap-3 px-4 py-3 items-center border-b border-gray-100 bg-white hover:bg-violet-50/60 transition-colors`
                          const cells = (
                            <>
                              <div className="col-span-2 text-sm text-gray-700">
                                <p className="font-medium">{formatSessionDateLabel(cls)}</p>
                                <p className="text-xs text-gray-500">{formatSessionTimeRange(cls)}</p>
                              </div>
                              <div className="col-span-3 min-w-0">
                                <p className="flex items-center gap-1.5 font-medium text-gray-900">
                                  <span className="truncate">{cls.classType.name}</span>
                                  {cls.isEvent ? <span className="shrink-0 rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-semibold text-violet-700">Event</span> : null}
                                  {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-label="Client notes" />
                                  )}
                                </p>
                                {showBookedNames && cls._count.bookings > 0 ? (
                                  <div className="mt-1">
                                    <BookedFaces cls={cls} max={6} />
                                  </div>
                                ) : null}
                              </div>
                              <div className="col-span-2 truncate text-sm text-gray-700">{cls.teacher.user.firstName} {cls.teacher.user.lastName}</div>
                              <div className="col-span-2 flex min-w-0 items-center gap-1.5 text-sm text-gray-700">
                                <span className={`h-2 w-2 shrink-0 rounded-full ${locationDotMap[cls.locationId] || "bg-gray-300"}`} aria-hidden="true" />
                                <span className="truncate">{cls.location.name}</span>
                              </div>
                              <div className="col-span-2">
                                <ScheduleFillLine cls={cls} />
                              </div>
                            </>
                          )

                          if (selectMode) {
                            return (
                              <div
                                key={cls.id}
                                onClick={(e) => toggleSelectClass(cls.id, e)}
                                className={`${rowClass} cursor-pointer ${isSelected ? 'ring-2 ring-inset ring-violet-500 bg-violet-50' : ''}`}
                              >
                                <div className="col-span-11 grid grid-cols-11 gap-3 items-center">{cells}</div>
                                <div className="col-span-1 flex justify-end">
                                  {isSelected ? <CheckSquare className="h-4 w-4 text-violet-600" /> : <Square className="h-4 w-4 text-gray-300" />}
                                </div>
                              </div>
                            )
                          }

                          return (
                            <div key={cls.id} className={rowClass}>
                              <Link href={`/studio/schedule/${cls.id}`} className="col-span-11 grid grid-cols-11 gap-3 items-center">
                                {cells}
                              </Link>
                              <div className="col-span-1 flex justify-end">
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`More for ${cls.classType.name}`}>
                                      <MoreHorizontal className="h-4 w-4" />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    <DropdownMenuItem asChild>
                                      <Link href={`/studio/schedule/${cls.id}`} className="flex items-center gap-2">
                                        <Eye className="h-4 w-4" />
                                        View
                                      </Link>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                      <Link href={`/studio/schedule/${cls.id}`} className="flex items-center gap-2">
                                        <Pencil className="h-4 w-4" />
                                        Edit
                                      </Link>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => handleCopyClass(cls)}>
                                      <Copy className="h-4 w-4 mr-2" />
                                      Copy
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      className="text-red-600 focus:text-red-600"
                                      onClick={() => handleCancelClass(cls.id)}
                                    >
                                      <XCircle className="h-4 w-4 mr-2" />
                                      Cancel
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            </div>
                          )
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Summary */}
              <div className="mt-5 flex flex-col gap-2 border-t border-gray-100 pt-4 text-sm text-gray-500 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-6">
                  <span>
                    Showing <strong className="text-gray-900">{visibleClasses.length}</strong> classes
                    {hasActiveFilters && ` (filtered from ${classes.length})`}
                  </span>
                  <span>
                    Total bookings: <strong className="text-gray-900">{visibleClasses.reduce((sum, c) => sum + c._count.bookings, 0)}</strong>
                  </span>
                </div>
                <span className="flex items-center gap-3 text-xs text-gray-400">
                  <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />Busy</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" />Filling</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-rose-400" />Quiet</span>
                </span>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
