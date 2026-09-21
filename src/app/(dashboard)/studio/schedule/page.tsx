"use client"

import { useState, useEffect, useMemo } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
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
import { ChevronLeft, ChevronRight, Calendar, Clock, Plus, MapPin, Filter, X, Users, RefreshCw, Ban, CheckSquare, Square, Trash2, UserCog, Loader2, List, Search, MoreHorizontal, Eye, Pencil, XCircle, AlertTriangle, Copy, ClipboardPaste, CopyPlus } from "lucide-react"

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
  bookings?: {
    id: string
    status: string
    client: {
      id: string
      firstName: string
      lastName: string
    }
  }[]
  _count: { bookings: number }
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

const dayNames = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]

const locationColors: Record<number, string> = {
  0: "bg-violet-100 text-violet-700",
  1: "bg-blue-100 text-blue-700",
  2: "bg-emerald-100 text-emerald-700",
  3: "bg-amber-100 text-amber-700",
  4: "bg-pink-100 text-pink-700",
  5: "bg-teal-100 text-teal-700"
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
  const weekday = new Date(cls.startTime).toLocaleDateString("en-US", {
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

function getClassFillRate(cls: Pick<ClassSession, "capacity" | "_count">) {
  if (cls.capacity <= 0) return 0
  return Math.min(100, Math.round((cls._count.bookings / cls.capacity) * 100))
}

function getFillToneFromRate(fillRate: number) {
  if (fillRate >= 85) return "text-emerald-700 bg-emerald-50 border-emerald-100"
  if (fillRate >= 40) return "text-amber-700 bg-amber-50 border-amber-100"
  return "text-red-700 bg-red-50 border-red-100"
}

function getFillBorderFromRate(fillRate: number) {
  if (fillRate >= 85) return "border-l-emerald-500"
  if (fillRate >= 40) return "border-l-amber-500"
  return "border-l-red-500"
}

function getClassFillTone(cls: Pick<ClassSession, "capacity" | "_count">) {
  return getFillToneFromRate(getClassFillRate(cls))
}

function getClassFillBorder(cls: Pick<ClassSession, "capacity" | "_count">) {
  return getFillBorderFromRate(getClassFillRate(cls))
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

function ClassFillRate({ cls, compact = false }: { cls: ClassSession; compact?: boolean }) {
  const fillRate = getClassFillRate(cls)
  const tone = getClassFillTone(cls)

  return (
    <div className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-medium ${tone} ${compact ? "text-[11px]" : "text-xs"}`}>
      <span>{cls._count.bookings}/{cls.capacity}</span>
      <span className="text-current/70">·</span>
      <span>{fillRate}%</span>
    </div>
  )
}

function getRosterNames(cls: ClassSession) {
  return (cls.bookings || [])
    .map((booking) => `${booking.client.firstName} ${booking.client.lastName}`.trim())
    .filter(Boolean)
}

function RosterPreview({ cls, compact = false }: { cls: ClassSession; compact?: boolean }) {
  const names = getRosterNames(cls)

  if (names.length === 0) {
    return <p className={`mt-2 ${compact ? "text-[11px]" : "text-xs"} text-gray-400`}>No clients booked yet</p>
  }

  return (
    <div className={`mt-2 flex flex-wrap ${compact ? "gap-1" : "gap-1.5"}`}>
      <p className="w-full text-[11px] font-medium uppercase text-gray-400">Booked</p>
      {names.map((name, index) => (
        <span
          key={`${cls.id}-${name}-${index}`}
          className={`rounded-full bg-gray-50 font-medium text-gray-700 ${
            compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs"
          }`}
        >
          {name}
        </span>
      ))}
    </div>
  )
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
  
  // Filters
  const [filterLocation, setFilterLocation] = useState<string>("all")
  const [filterTeacher, setFilterTeacher] = useState<string>(initialTeacher || "all")
  const [filterClassType, setFilterClassType] = useState<string>("all")
  const [showBlockedTimes, setShowBlockedTimes] = useState<boolean>(true)
  const [viewMode, setViewMode] = useState<"calendar" | "list">("calendar")
  const [searchQuery, setSearchQuery] = useState("")
  const [timeScope, setTimeScope] = useState<"upcoming" | "past">("upcoming")
  
  // Multi-select state
  const [selectMode, setSelectMode] = useState(false)
  const [selectedClasses, setSelectedClasses] = useState<Set<string>>(new Set())
  const [bulkActionLoading, setBulkActionLoading] = useState(false)
  const [showReassignModal, setShowReassignModal] = useState(false)
  const [reassignTeacherId, setReassignTeacherId] = useState<string>("")
  const [updatingSwapRequestId, setUpdatingSwapRequestId] = useState<string | null>(null)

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

  const jumpToDate = (value: string) => {
    const offset = weekOffsetFromDateKey(value)
    if (offset !== null) setWeekOffset(offset)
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
    setViewMode("calendar")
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
    const visibleClasses = viewMode === "list" ? listFilteredClasses : filteredClasses
    setSelectedClasses(new Set(visibleClasses.map(c => c.id)))
  }
  
  // Clear selection
  const clearSelection = () => {
    setSelectedClasses(new Set())
    setSelectMode(false)
  }
  
  // Bulk delete selected classes
  const handleBulkDelete = async () => {
    if (selectedClasses.size === 0) return
    
    const hasBookings = filteredClasses
      .filter(c => selectedClasses.has(c.id))
      .some(c => c._count.bookings > 0)
    
    const confirmMsg = hasBookings
      ? `Some of the ${selectedClasses.size} selected classes have bookings. Are you sure you want to delete them? Clients will need to be notified.`
      : `Are you sure you want to delete ${selectedClasses.size} classes? This cannot be undone.`
    
    if (!confirm(confirmMsg)) return
    
    setBulkActionLoading(true)
    try {
      const res = await fetch('/api/studio/schedule', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classIds: Array.from(selectedClasses) })
      })
      
      if (res.ok) {
        const data = await res.json()
        alert(`Successfully deleted ${data.deleted} classes`)
        setClasses(classes.filter(c => !selectedClasses.has(c.id)))
        clearSelection()
      } else {
        const data = await res.json()
        alert(data.message || data.error || 'Failed to delete classes')
      }
    } catch (error) {
      console.error('Failed to delete classes:', error)
      alert('Failed to delete classes')
    } finally {
      setBulkActionLoading(false)
    }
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

  // Create location color map
  const locationColorMap: Record<string, string> = {}
  locations.forEach((loc, index) => {
    locationColorMap[loc.id] = locationColors[index % Object.keys(locationColors).length]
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
          const locData = await locRes.json()
          setLocations(locData)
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
        const roster = getRosterNames(cls).join(" ").toLowerCase()
        return (
          cls.classType.name.toLowerCase().includes(query) ||
          instructor.includes(query) ||
          cls.location.name.toLowerCase().includes(query) ||
          roster.includes(query)
        )
      })
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
  }, [filteredClasses, searchQuery, timeScope])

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
    return `${weekDates[0].toLocaleDateString('en-US', options)} - ${weekDates[6].toLocaleDateString('en-US', options)}`
  }

  const hasMultipleLocations = locations.length > 1
  const hasActiveFilters = filterLocation !== "all" || filterTeacher !== "all" || filterClassType !== "all"
  const weeklyFillSummary = getFillSummary(filteredClasses)
  const weeklyFillTone = getFillToneFromRate(weeklyFillSummary.fillRate)

  const clearFilters = () => {
    setFilterLocation("all")
    setFilterTeacher("all")
    setFilterClassType("all")
  }

  const handleViewChipSelect = (nextView: "calendar" | "list") => {
    setViewMode(nextView)
  }

  const renderCopyButton = (cls: ClassSession, alwaysVisible = false) => (
    <button
      type="button"
      onClick={(e) => handleCopyClass(cls, e)}
      title="Copy this class so you can paste it onto another day"
      aria-label={`Copy ${cls.classType.name}`}
      className={`shrink-0 rounded-md p-1 text-gray-400 transition hover:bg-violet-100 hover:text-violet-700 focus:opacity-100 ${
        alwaysVisible || copiedClass?.sourceClassId === cls.id ? "opacity-100" : "opacity-0 group-hover:opacity-100"
      }`}
    >
      <Copy className="h-3.5 w-3.5" />
    </button>
  )

  // Under each day: "Paste" while a class is copied, otherwise a shortcut to add a class on that date.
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
      <Link
        href={`/studio/schedule/new?date=${dateKey}`}
        title="Add a class on this day"
        className="inline-flex h-7 items-center rounded-md px-2 text-xs font-medium text-gray-500 transition hover:bg-white hover:text-violet-700"
      >
        <Plus className="mr-0.5 h-3.5 w-3.5" />
        Add
      </Link>
    )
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

  const handleCancelClass = async (classId: string) => {
    const selectedClass = classes.find((cls) => cls.id === classId)
    if (!selectedClass) return

    const hasBookings = selectedClass._count.bookings > 0
    const confirmMessage = hasBookings
      ? `Cancel this class and notify ${selectedClass._count.bookings} booked client${selectedClass._count.bookings > 1 ? "s" : ""}?`
      : "Cancel this class?"

    if (!confirm(confirmMessage)) return

    try {
      const response = await fetch(`/api/studio/schedule/${classId}`, {
        method: "DELETE",
      })

      if (!response.ok) {
        const errorData = await response.json()
        alert(errorData.error || "Failed to cancel class")
        return
      }

      const data = await response.json()
      if (typeof data.notifiedClients === "number") {
        alert(
          `Class cancelled. ${data.notifiedClients} client(s) notified.${
            data.creditsNotRestored > 0
              ? `\n\n${data.creditsNotRestored} credit(s) could not be returned automatically. Open those customers' activity to check and add a credit by hand if needed.`
              : ""
          }`
        )
      }
      setClasses((prev) => prev.filter((cls) => cls.id !== classId))
    } catch (error) {
      console.error("Failed to cancel class:", error)
      alert("Failed to cancel class")
    }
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

  // Get selected teacher name for header
  const selectedTeacher = teachers.find(t => t.id === filterTeacher)

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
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
      <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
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
        <div className="flex w-full flex-wrap gap-2 lg:w-auto lg:justify-end">
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleViewChipSelect("calendar")}
                className={viewMode === "calendar" ? "bg-violet-100 text-violet-700" : "text-gray-600"}
              >
              <Calendar className="h-4 w-4 mr-1" />
              Calendar
            </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleViewChipSelect("list")}
                className={viewMode === "list" ? "bg-violet-100 text-violet-700" : "text-gray-600"}
              >
              <List className="h-4 w-4 mr-1" />
              List
            </Button>
          </div>
          <Button 
            variant={selectMode ? "default" : "outline"}
            onClick={() => {
              if (selectMode) {
                clearSelection()
              } else {
                setSelectMode(true)
              }
            }}
            className={`w-full sm:w-auto ${selectMode ? "bg-violet-600 hover:bg-violet-700" : ""}`}
          >
            <CheckSquare className="h-4 w-4 mr-2" />
            {selectMode ? "Cancel Select" : "Select Multiple"}
          </Button>
          <Button 
            variant="outline" 
            onClick={() => fetchSchedule()}
            className="w-full text-gray-600 sm:w-auto"
          >
            <RefreshCw className="h-4 w-4 mr-2" />
            Refresh
          </Button>
          <Button
            variant="outline"
            onClick={openCopyWeekDialog}
            disabled={loading || filteredClasses.length === 0}
            className="w-full text-gray-600 sm:w-auto"
            title="Copy every class in this week into later weeks"
          >
            <CopyPlus className="h-4 w-4 mr-2" />
            Copy week
          </Button>
          <Link href="/studio/schedule/new" className="w-full sm:w-auto">
            <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
              <Plus className="h-4 w-4 mr-2" />
              Add Class
            </Button>
          </Link>
        </div>
      </div>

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
                  Select All ({viewMode === "list" ? listFilteredClasses.length : filteredClasses.length})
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

      {/* Filters Bar */}
      <Card className="border-0 shadow-sm mb-6">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <Filter className="h-4 w-4" />
              <span className="font-medium">Filters:</span>
            </div>
            
            {/* Location Filter */}
            <Select value={filterLocation} onValueChange={setFilterLocation}>
              <SelectTrigger className="w-full sm:w-40">
                <MapPin className="h-4 w-4 mr-2 text-gray-400" />
                <SelectValue placeholder="All Locations" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Locations</SelectItem>
                {locations.map(loc => (
                  <SelectItem key={loc.id} value={loc.id}>{loc.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Teacher Filter */}
            <Select value={filterTeacher} onValueChange={setFilterTeacher}>
              <SelectTrigger className="w-full sm:w-44">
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
              <SelectTrigger className="w-full sm:w-40">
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
              variant={showBlockedTimes ? "default" : "outline"} 
              size="sm"
              onClick={() => setShowBlockedTimes(!showBlockedTimes)}
              className={showBlockedTimes ? "bg-red-600 hover:bg-red-700" : "text-red-600 border-red-200 hover:bg-red-50"}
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

            {/* Location Legend */}
            {hasMultipleLocations && filterLocation === "all" && (
              <div className="flex w-full items-center gap-2 pt-1 sm:ml-auto sm:w-auto sm:pt-0">
                {locations.map((location) => (
                  <Badge
                    key={location.id}
                    variant="secondary"
                    className={`${locationColorMap[location.id]} border-0 cursor-pointer hover:opacity-80`}
                    onClick={() => setFilterLocation(location.id)}
                  >
                    {location.name}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Week Navigation */}
      <Card className="border-0 shadow-sm mb-6">
        <CardContent className="p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Button 
              variant="ghost" 
              size="sm"
              onClick={() => setWeekOffset(prev => prev - 1)}
              className="w-full justify-start sm:w-auto"
            >
              <ChevronLeft className="h-5 w-5" />
              Previous
            </Button>
            <div className="text-center sm:flex-1">
              <p className="font-semibold text-gray-900">{formatDateRange()}</p>
              <p className="text-sm text-gray-500">
                {weekOffset === 0 ? "This Week" : weekOffset > 0 ? `${weekOffset} week${weekOffset > 1 ? 's' : ''} ahead` : `${Math.abs(weekOffset)} week${Math.abs(weekOffset) > 1 ? 's' : ''} ago`}
              </p>
              <div className={`mx-auto mt-3 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium ${weeklyFillTone}`}>
                <Users className="h-4 w-4" />
                <span>Weekly fill rate</span>
                <span>{weeklyFillSummary.fillRate}%</span>
                <span className="text-current/60">({weeklyFillSummary.booked}/{weeklyFillSummary.capacity})</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="date"
                aria-label="Jump to date"
                title="Jump to a date"
                value={weekOffset === 0 ? "" : weekStartKey}
                onChange={(e) => jumpToDate(e.target.value)}
                className="h-9 w-full sm:w-[150px]"
              />
              {weekOffset !== 0 && (
                <Button variant="outline" size="sm" onClick={() => setWeekOffset(0)} className="w-full sm:w-auto">
                  Today
                </Button>
              )}
              <Button 
                variant="ghost" 
                size="sm"
                onClick={() => setWeekOffset(prev => prev + 1)}
                className="w-full justify-end sm:w-auto"
              >
                Next
                <ChevronRight className="h-5 w-5" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {viewMode === "list" && (
        <Card className="border-0 shadow-sm mb-6">
          <CardContent className="p-4">
            <div className="flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
              <div className="relative w-full md:max-w-md">
                <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search class, instructor, or location"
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

      {/* Weekly View */}
      <Card className="border-0 shadow-sm">
        <CardContent className="p-6">
          {loading ? (
            <div className="flex items-center justify-center py-20">
              <RefreshCw className="h-8 w-8 animate-spin text-violet-500" />
              <span className="ml-3 text-gray-500">Loading schedule...</span>
            </div>
          ) : (
            <>
              {/* Calendar Grid */}
              {viewMode === "calendar" ? (
                <>
                  {/* Mobile Calendar */}
                  <div className="space-y-3 md:hidden">
                    {weekDates.map((date, dayIndex) => {
                      const isToday = new Date().toDateString() === date.toDateString()
                      const dayClasses = classesByDay[dayIndex] || []
                      const dayBlocked = blockedByDay[dayIndex] || []
                      const hasBlockedTime = showBlockedTimes && dayBlocked.length > 0

                      return (
                        <div key={dayIndex} className={`rounded-xl border p-3 ${isToday ? "border-violet-300 bg-violet-50" : "border-gray-100 bg-white"}`}>
                          <div className="mb-3 flex items-start justify-between gap-3">
                            <div>
                              <p className={`text-xs font-semibold ${isToday ? "text-violet-700" : "text-gray-500"}`}>
                                {date.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase()}
                              </p>
                              <p className={`text-lg font-bold ${isToday ? "text-violet-700" : "text-gray-900"}`}>
                                {date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              {renderDayAction(date)}
                              <Badge variant="secondary" className="bg-gray-100 text-gray-700">
                                {dayClasses.length} class{dayClasses.length !== 1 ? "es" : ""}
                              </Badge>
                              {hasBlockedTime && (
                                <Badge variant="secondary" className="bg-red-100 text-red-700">
                                  <Ban className="mr-1 h-3 w-3" />
                                  {dayBlocked.length}
                                </Badge>
                              )}
                            </div>
                          </div>

                          <div className="space-y-2">
                            {showBlockedTimes && dayBlocked.map((bt) => (
                              <div
                                key={bt.id}
                                className="rounded-lg border-l-4 border-l-red-500 bg-red-50 p-3 shadow-sm"
                              >
                                <div className="flex items-center gap-1 text-red-600">
                                  <Ban className="h-3 w-3" />
                                  <span className="text-xs font-medium">Blocked</span>
                                </div>
                                <p className="mt-1 flex items-center gap-1 text-xs text-red-700">
                                  <Clock className="h-3 w-3" />
                                  {new Date(bt.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true })} -{" "}
                                  {new Date(bt.endTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true })}
                                </p>
                                <p className="mt-1 text-xs text-red-500">
                                  {bt.teacher.user.firstName} {bt.teacher.user.lastName[0]}.
                                </p>
                              </div>
                            ))}

                            {dayClasses.length > 0 ? (
                              dayClasses.map((cls) => {
                                const isSelected = selectedClasses.has(cls.id)
                                const classCard = (
                                  <div
                                    className={`rounded-lg border-l-4 p-3 shadow-sm transition-all ${getClassFillBorder(cls)} ${
                                      selectMode
                                        ? isSelected
                                          ? "bg-violet-100 ring-2 ring-violet-500"
                                          : "bg-white"
                                        : "cursor-pointer bg-white hover:bg-violet-50 hover:shadow-md"
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="min-w-0">
                                        <p className="truncate text-sm font-medium text-gray-900">{cls.classType.name}</p>
                                        <p className="mt-1 flex items-center gap-1 text-xs text-gray-500">
                                          <Clock className="h-3 w-3" />
                                          {formatSessionTimeRange(cls)}
                                        </p>
                                      </div>
                                      {selectMode ? (
                                        isSelected ? (
                                          <CheckSquare className="h-4 w-4 shrink-0 text-violet-600" />
                                        ) : (
                                          <Square className="h-4 w-4 shrink-0 text-gray-300" />
                                        )
                                      ) : (
                                        renderCopyButton(cls, true)
                                      )}
                                    </div>
                                    <p className="mt-1 text-xs text-gray-500">
                                      {cls.teacher.user.firstName} {cls.teacher.user.lastName}
                                    </p>
                                    <div className="mt-1 flex items-center justify-between gap-2">
                                      <p className="text-xs text-gray-500">{cls.location.name}</p>
                                      <ClassFillRate cls={cls} compact />
                                    </div>
                                    <RosterPreview cls={cls} compact />
                                    {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                                      <div className="mt-2 flex flex-wrap items-center gap-1">{renderAlertBadges(cls, true)}</div>
                                    )}
                                  </div>
                                )

                                if (selectMode) {
                                  return (
                                    <div key={cls.id} onClick={(e) => toggleSelectClass(cls.id, e)}>
                                      {classCard}
                                    </div>
                                  )
                                }

                                return (
                                  <Link key={cls.id} href={`/studio/schedule/${cls.id}`}>
                                    {classCard}
                                  </Link>
                                )
                              })
                            ) : !hasBlockedTime ? (
                              <p className="py-2 text-center text-xs text-gray-400">No classes</p>
                            ) : null}
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Desktop Calendar */}
                  <div className="app-scrollbar hidden overflow-x-auto pb-1 md:block">
                    <div className="grid min-w-[920px] grid-cols-7 gap-4">
                      {/* Day Headers */}
                      {weekDates.map((date, i) => {
                        const isToday = new Date().toDateString() === date.toDateString()
                        const dayClasses = classesByDay[i] || []
                        const dayBlocked = blockedByDay[i] || []
                        const hasBlockedTime = showBlockedTimes && dayBlocked.length > 0
                        return (
                          <div 
                            key={i}
                            className={`rounded-xl p-3 text-center ${
                              isToday ? "bg-violet-100" : hasBlockedTime ? "bg-red-50" : "bg-gray-50"
                            }`}
                          >
                            <p className={`text-xs font-medium ${
                              isToday ? "text-violet-600" : hasBlockedTime ? "text-red-600" : "text-gray-500"
                            }`}>
                              {dayNames[i]}
                            </p>
                            <p className={`text-xl font-bold ${
                              isToday ? "text-violet-600" : hasBlockedTime ? "text-red-600" : "text-gray-900"
                            }`}>
                              {date.getDate()}
                            </p>
                            <p className="mt-1 text-xs text-gray-400">
                              {dayClasses.length} class{dayClasses.length !== 1 ? "es" : ""}
                            </p>
                            {hasBlockedTime && (
                              <Badge variant="secondary" className="mt-1 bg-red-100 text-xs text-red-700">
                                <Ban className="mr-1 h-2.5 w-2.5" />
                                {dayBlocked.length} blocked
                              </Badge>
                            )}
                            <div className="mt-2 flex justify-center">{renderDayAction(date)}</div>
                          </div>
                        )
                      })}

                      {/* Classes and Blocked Times for each day */}
                      {weekDates.map((_, dayIndex) => (
                        <div key={dayIndex} className="min-h-[400px] space-y-2">
                          {/* Blocked Times */}
                          {showBlockedTimes && (blockedByDay[dayIndex] || []).map((bt) => (
                            <div
                              key={bt.id}
                              className="rounded-lg border-l-4 border-l-red-500 bg-red-50 p-3 shadow-sm"
                            >
                              <div className="flex items-center gap-1 text-red-600">
                                <Ban className="h-3 w-3" />
                                <span className="text-xs font-medium">Blocked</span>
                              </div>
                              <p className="mt-1 flex items-center gap-1 text-xs text-red-700">
                                <Clock className="h-3 w-3" />
                                {new Date(bt.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true })} -
                                {new Date(bt.endTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true })}
                              </p>
                              <p className="mt-1 text-xs text-red-500">
                                {bt.teacher.user.firstName} {bt.teacher.user.lastName[0]}.
                              </p>
                              {bt.reason && (
                                <p className="mt-1 truncate text-xs text-red-400">{bt.reason}</p>
                              )}
                            </div>
                          ))}
                          
                          {/* Classes */}
                          {(classesByDay[dayIndex] || []).length > 0 ? (
                            (classesByDay[dayIndex] || []).map((cls) => {
                              const isSelected = selectedClasses.has(cls.id)
                              
                              if (selectMode) {
                                return (
                                  <div
                                    key={cls.id}
                                    onClick={(e) => toggleSelectClass(cls.id, e)}
                                    className={`cursor-pointer rounded-lg border-l-4 p-3 shadow-sm transition-all ${getClassFillBorder(cls)} ${
                                      isSelected 
                                        ? "bg-violet-100 ring-2 ring-violet-500" 
                                        : "bg-white hover:bg-violet-50"
                                    }`}
                                  >
                                    <div className="flex items-start justify-between">
                                      <p className="flex-1 truncate text-sm font-medium text-gray-900">{cls.classType.name}</p>
                                      {isSelected ? (
                                        <CheckSquare className="h-4 w-4 shrink-0 text-violet-600" />
                                      ) : (
                                        <Square className="h-4 w-4 shrink-0 text-gray-300" />
                                      )}
                                    </div>
                                    <p className="mt-1 flex items-center gap-1 text-xs text-gray-500">
                                      <Clock className="h-3 w-3" />
                                      {formatSessionTimeRange(cls)}
                                    </p>
                                    <p className="mt-1 text-xs text-gray-400">
                                      {cls.teacher.user.firstName} {cls.teacher.user.lastName[0]}.
                                    </p>
                                    {hasMultipleLocations && filterLocation === "all" && (
                                      <Badge 
                                        variant="secondary" 
                                        className={`mt-1.5 border-0 text-xs ${locationColorMap[cls.locationId]}`}
                                      >
                                        <MapPin className="mr-1 h-2.5 w-2.5" />
                                        {cls.location.name}
                                      </Badge>
                                    )}
                                    <div className="mt-1">
                                      <ClassFillRate cls={cls} compact />
                                    </div>
                                    <RosterPreview cls={cls} compact />
                                    {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                                      <div className="mt-2 flex flex-wrap items-center gap-1">{renderAlertBadges(cls, true)}</div>
                                    )}
                                  </div>
                                )
                              }
                              
                              return (
                                <Link key={cls.id} href={`/studio/schedule/${cls.id}`}>
                                  <div
                                    className={`group cursor-pointer rounded-lg border-l-4 p-3 shadow-sm transition-all hover:bg-violet-50 hover:shadow-md ${getClassFillBorder(cls)} ${
                                      copiedClass?.sourceClassId === cls.id ? "bg-violet-50 ring-2 ring-violet-400" : "bg-white"
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-1">
                                      <p className="truncate text-sm font-medium text-gray-900">{cls.classType.name}</p>
                                      {renderCopyButton(cls)}
                                    </div>
                                    <p className="mt-1 flex items-center gap-1 text-xs text-gray-500">
                                      <Clock className="h-3 w-3" />
                                      {formatSessionTimeRange(cls)}
                                    </p>
                                    <p className="mt-1 text-xs text-gray-400">
                                      {cls.teacher.user.firstName} {cls.teacher.user.lastName[0]}.
                                    </p>
                                    {hasMultipleLocations && filterLocation === "all" && (
                                      <Badge 
                                        variant="secondary" 
                                        className={`mt-1.5 border-0 text-xs ${locationColorMap[cls.locationId]}`}
                                      >
                                        <MapPin className="mr-1 h-2.5 w-2.5" />
                                        {cls.location.name}
                                      </Badge>
                                    )}
                                    <div className="mt-1">
                                      <ClassFillRate cls={cls} compact />
                                    </div>
                                    <RosterPreview cls={cls} compact />
                                    {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                                      <div className="mt-2 flex flex-wrap items-center gap-1">{renderAlertBadges(cls, true)}</div>
                                    )}
                                  </div>
                                </Link>
                              )
                            })
                          ) : (blockedByDay[dayIndex] || []).length === 0 ? (
                            <p className="pt-4 text-center text-xs text-gray-400">No classes</p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-2 md:hidden">
                    {listFilteredClasses.length === 0 ? (
                      <div className="rounded-lg border border-gray-100 bg-white px-4 py-8 text-center">
                        <p className="text-base font-medium text-gray-700">No classes match your filters.</p>
                        <p className="text-sm text-gray-500 mt-1">Try adjusting search, time scope, or filter selections.</p>
                      </div>
                    ) : (
                      listFilteredClasses.map((cls) => {
                        const isSelected = selectedClasses.has(cls.id)
                        const cardClass = `rounded-lg border border-gray-100 bg-white p-4 ${
                          selectMode ? "cursor-pointer" : ""
                        } ${isSelected ? "ring-2 ring-violet-500 bg-violet-50" : ""}`
                        const content = (
                          <div className={cardClass}>
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="font-medium text-gray-900 truncate">{cls.classType.name}</p>
                                <p className="text-xs text-gray-500 mt-0.5">
                                  {formatSessionDateLabel(cls)}
                                </p>
                              </div>
                              <ClassFillRate cls={cls} />
                            </div>
                            {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                              <div className="mt-3 flex flex-wrap items-center gap-1">{renderAlertBadges(cls)}</div>
                            )}
                            <div className="mt-3 space-y-1 text-sm text-gray-600">
                              <p>
                                {formatSessionTimeRange(cls)}
                              </p>
                              <p>{cls.teacher.user.firstName} {cls.teacher.user.lastName}</p>
                              <p>{cls.location.name}</p>
                            </div>
                            <RosterPreview cls={cls} />
                          </div>
                        )

                        if (selectMode) {
                          return (
                            <div key={cls.id} onClick={(e) => toggleSelectClass(cls.id, e)}>
                              {content}
                            </div>
                          )
                        }

                        return (
                          <Link key={cls.id} href={`/studio/schedule/${cls.id}`}>
                            {content}
                          </Link>
                        )
                      })
                    )}
                  </div>
                  <div className="hidden md:block overflow-x-auto rounded-lg border border-gray-100">
                    <div className="min-w-[820px]">
                      <div className="grid grid-cols-12 gap-3 px-4 py-3 text-xs uppercase tracking-wide text-gray-500 font-medium bg-white sticky top-0 z-10 border-b">
                        <div className="col-span-3">Date / Time</div>
                        <div className="col-span-3">Class</div>
                        <div className="col-span-2">Instructor</div>
                        <div className="col-span-2">Location</div>
                        <div className="col-span-1">Fill</div>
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
                          const rowClass = `grid grid-cols-12 gap-3 px-4 py-3 items-center border-b border-gray-100 bg-white hover:bg-violet-50 transition-colors`

                          if (selectMode) {
                            return (
                              <div
                                key={cls.id}
                                onClick={(e) => toggleSelectClass(cls.id, e)}
                                className={`${rowClass} cursor-pointer ${isSelected ? 'ring-2 ring-violet-500 bg-violet-50' : ''}`}
                              >
                                <div className="col-span-3 text-sm text-gray-700">
                                  <p className="font-medium">{formatSessionDateLabel(cls)}</p>
                                  <p className="text-xs text-gray-500">{formatSessionTimeRange(cls)}</p>
                                </div>
                                <div className="col-span-3">
                                  <p className="font-medium text-gray-900">{cls.classType.name}</p>
                                  <RosterPreview cls={cls} compact />
                                </div>
                                <div className="col-span-2 text-sm text-gray-700">{cls.teacher.user.firstName} {cls.teacher.user.lastName}</div>
                                <div className="col-span-2 text-sm text-gray-700">{cls.location.name}</div>
                                <div className="col-span-1 flex items-center gap-2">
                                  <ClassFillRate cls={cls} compact />
                                  {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                                  )}
                                </div>
                                <div className="col-span-1 flex justify-end">
                                  {isSelected ? <CheckSquare className="h-4 w-4 text-violet-600" /> : <Square className="h-4 w-4 text-gray-300" />}
                                </div>
                              </div>
                            )
                          }

                          return (
                            <div key={cls.id} className={rowClass}>
                              <Link href={`/studio/schedule/${cls.id}`} className="col-span-11 grid grid-cols-11 gap-3 items-center">
                                <div className="col-span-3 text-sm text-gray-700">
                                  <p className="font-medium">{formatSessionDateLabel(cls)}</p>
                                  <p className="text-xs text-gray-500">{formatSessionTimeRange(cls)}</p>
                                </div>
                                <div className="col-span-3">
                                  <p className="font-medium text-gray-900">{cls.classType.name}</p>
                                  <RosterPreview cls={cls} compact />
                                </div>
                                <div className="col-span-2 text-sm text-gray-700">{cls.teacher.user.firstName} {cls.teacher.user.lastName}</div>
                                <div className="col-span-2 text-sm text-gray-700">{cls.location.name}</div>
                                <div className="col-span-1 flex items-center gap-2">
                                  <ClassFillRate cls={cls} compact />
                                  {(cls.healthAlertCount > 0 || cls.noteAlertCount > 0) && (
                                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                                  )}
                                </div>
                              </Link>
                              <div className="col-span-1 flex justify-end">
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button variant="ghost" size="icon" className="h-8 w-8">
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
              <div className="mt-6 pt-6 border-t border-gray-100">
                <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-6">
                    <span className="text-gray-500">
                      Showing <strong className="text-gray-900">{viewMode === "list" ? listFilteredClasses.length : filteredClasses.length}</strong> classes
                      {hasActiveFilters && ` (filtered from ${classes.length})`}
                    </span>
                    <span className="text-gray-500">
                      Total bookings: <strong className="text-gray-900">{(viewMode === "list" ? listFilteredClasses : filteredClasses).reduce((sum, c) => sum + c._count.bookings, 0)}</strong>
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Location Stats */}
      {hasMultipleLocations && filterLocation === "all" && !loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mt-6">
          {locations.map((location) => {
            const locationClasses = filteredClasses.filter(c => c.locationId === location.id)
            const totalBookings = locationClasses.reduce((acc, c) => acc + c._count.bookings, 0)
            return (
              <Card 
                key={location.id} 
                className={`border-0 shadow-sm cursor-pointer hover:shadow-md transition-shadow ${
                  filterLocation === location.id ? 'ring-2 ring-violet-500' : ''
                }`}
                onClick={() => setFilterLocation(filterLocation === location.id ? "all" : location.id)}
              >
                <CardContent className="p-4">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${locationColorMap[location.id]}`}>
                      <MapPin className="h-5 w-5" />
                    </div>
                    <div className="flex-1">
                      <p className="font-medium text-gray-900">{location.name}</p>
                      <p className="text-sm text-gray-500">
                        {locationClasses.length} classes • {totalBookings} bookings
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
