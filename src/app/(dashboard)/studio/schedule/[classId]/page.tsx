"use client"

import { useState, useEffect, use, useCallback } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { 
  ArrowLeft, 
  Calendar, 
  Clock, 
  MapPin, 
  Users, 
  Loader2,
  Save,
  Trash2,
  AlertTriangle,
  User,
  UserPlus,
  Search,
  CreditCard,
  Banknote,
  Gift,
  Repeat,
  Info,
  Copy,
  Mail,
  MessageSquare,
  Send,
  X,
  CheckCircle,
  RotateCcw,
  UserX
} from "lucide-react"
import {
  formatDateInTimeZone,
  formatTimeInTimeZone,
  formatTimeRangeInTimeZone,
  getDatePartsInTimeZone,
  resolveClassSessionTimeZone,
  toDateTimeLocalInputValue,
  zonedDateTimeToUtc,
} from "@/lib/timezone"

function formatClassDateTime(value: string | Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-IE", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  }).format(new Date(value))
}

const DAYS_OF_WEEK = [
  { id: 0, name: "Sun", fullName: "Sunday" },
  { id: 1, name: "Mon", fullName: "Monday" },
  { id: 2, name: "Tue", fullName: "Tuesday" },
  { id: 3, name: "Wed", fullName: "Wednesday" },
  { id: 4, name: "Thu", fullName: "Thursday" },
  { id: 5, name: "Fri", fullName: "Friday" },
  { id: 6, name: "Sat", fullName: "Saturday" },
]

const MANUAL_PAYMENT_CURRENCIES = ["gbp", "eur", "usd"]

type BookingStatus = "PENDING" | "CONFIRMED" | "COMPLETED" | "NO_SHOW"
type OwnerAddBookingMode =
  | "existing_external"
  | "existing_card"
  | "existing_credit"
  | "existing_comp"
  | "guest"
  | "create_client"

type OwnerClientSearchResult = {
  id: string
  firstName: string
  lastName: string
  email: string | null
  phone?: string | null
}

interface ClassSession {
  id: string
  startTime: string
  endTime: string
  timezone?: string | null
  paymentCurrency?: string | null
  capacity: number
  recurringGroupId?: string | null
  classType: { id: string; name: string; price: number }
  teacher: { id: string; user: { firstName: string; lastName: string } }
  location: { id: string; name: string; timezone?: string | null }
  bookings: {
    id: string
    status: BookingStatus
    attendeeName?: string | null
    priorClassesAttended?: number
    client: {
      id: string
      firstName: string
      lastName: string
      email: string
      phone?: string | null
      healthIssues?: string | null
      classNotes?: string | null
    }
  }[]
  cancelledBookings?: {
    id: string
    cancelledAt: string
    cancellationReason?: string | null
    attendeeName?: string | null
    client: {
      id: string
      firstName: string
      lastName: string
      email: string
    }
    refund: {
      status: "REFUNDED" | "PENDING" | "NOT_REFUNDED"
      label: string
      details: string[]
      refundedAt?: string | null
    }
  }[]
  waitlists?: {
    id: string
    position: number
    status: "WAITING" | "NOTIFIED"
    notifiedAt?: string | null
    createdAt: string
    client: {
      id: string
      firstName: string
      lastName: string
      email: string
      phone?: string | null
    }
  }[]
  _count: { bookings: number }
  healthAlertCount: number
  noteAlertCount: number
  clientAlertCount: number
}

function getBookingStatusLabel(status: BookingStatus) {
  if (status === "PENDING") return "Payment pending"
  if (status === "COMPLETED") return "Checked in"
  if (status === "NO_SHOW") return "No show"
  return "Confirmed"
}

function getBookingStatusBadgeClass(status: BookingStatus) {
  if (status === "PENDING") return "border-amber-200 bg-amber-50 text-amber-700"
  if (status === "COMPLETED") return "border-emerald-200 bg-emerald-50 text-emerald-700"
  if (status === "NO_SHOW") return "border-red-200 bg-red-50 text-red-700"
  return "border-blue-200 bg-blue-50 text-blue-700"
}

interface Teacher {
  id: string
  user: { firstName: string; lastName: string }
}

interface Location {
  id: string
  name: string
  timezone?: string | null
}

function getClassSessionTimeZone(
  classSession: Pick<ClassSession, "startTime" | "timezone" | "location">
) {
  return resolveClassSessionTimeZone({
    classSessionTimeZone: classSession.timezone,
    locationTimeZone: classSession.location?.timezone,
  })
}

function formatClassSessionTimeRange(classSession: Pick<ClassSession, "startTime" | "endTime" | "timezone" | "location">) {
  return formatTimeRangeInTimeZone(
    classSession.startTime,
    classSession.endTime,
    getClassSessionTimeZone(classSession)
  )
}

export default function ClassSessionDetailPage({
  params,
}: {
  params: Promise<{ classId: string }>
}) {
  const resolvedParams = use(params)
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [classSession, setClassSession] = useState<ClassSession | null>(null)
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [locations, setLocations] = useState<Location[]>([])
  const [studioTimeZone, setStudioTimeZone] = useState("Europe/Dublin")
  const [showCancelDialog, setShowCancelDialog] = useState(false)
  const [classTypes, setClassTypes] = useState<{ id: string; name: string; isActive: boolean }[]>([])
  const [selectedClassType, setSelectedClassType] = useState("")
  const [classTypeScope, setClassTypeScope] = useState<"single" | "future">("single")
  const [changingClassType, setChangingClassType] = useState(false)
  const [classTypeFeedback, setClassTypeFeedback] = useState<{ error: boolean; message: string } | null>(null)
  
  // Form state
  const [startTime, setStartTime] = useState("")
  const [endTime, setEndTime] = useState("")
  const [capacity, setCapacity] = useState(10)
  const [selectedTeacher, setSelectedTeacher] = useState("")
  const [selectedLocation, setSelectedLocation] = useState("")

  // Recurring state
  const [showRecurring, setShowRecurring] = useState(false)
  const [recurringDays, setRecurringDays] = useState<number[]>([])
  const [recurringEndDate, setRecurringEndDate] = useState("")
  const [creatingRecurring, setCreatingRecurring] = useState(false)
  const [recurringCreatedCount, setRecurringCreatedCount] = useState<number | null>(null)

  // Message all state
  const [showMessageModal, setShowMessageModal] = useState(false)
  const [messageType, setMessageType] = useState<"email" | "sms">("email")
  const [messageSubject, setMessageSubject] = useState("")
  const [messageBody, setMessageBody] = useState("")
  const [sendingMessage, setSendingMessage] = useState(false)
  const [messageSent, setMessageSent] = useState(false)
  const [updatingBookingId, setUpdatingBookingId] = useState<string | null>(null)
  const [showAddBookingModal, setShowAddBookingModal] = useState(false)
  const [addBookingMode, setAddBookingMode] = useState<OwnerAddBookingMode>("existing_external")
  const [clientSearch, setClientSearch] = useState("")
  const [clientResults, setClientResults] = useState<OwnerClientSearchResult[]>([])
  const [selectedClient, setSelectedClient] = useState<OwnerClientSearchResult | null>(null)
  const [clientSearchLoading, setClientSearchLoading] = useState(false)
  const [guestName, setGuestName] = useState("")
  const [newClientName, setNewClientName] = useState("")
  const [newClientEmail, setNewClientEmail] = useState("")
  const [newClientPhone, setNewClientPhone] = useState("")
  const [paymentAmount, setPaymentAmount] = useState("")
  const [bookingSlotQuantity, setBookingSlotQuantity] = useState("1")
  const [manualPaymentCurrency, setManualPaymentCurrency] = useState("gbp")
  const [addBookingSubmitting, setAddBookingSubmitting] = useState(false)
  const [addBookingError, setAddBookingError] = useState<string | null>(null)
  
  // Recurring series management
  const [showRecurringActions, setShowRecurringActions] = useState(false)
  const [recurringActionLoading, setRecurringActionLoading] = useState(false)
  const [recurringClassCount, setRecurringClassCount] = useState<number | null>(null)
  const [showReassignSeriesModal, setShowReassignSeriesModal] = useState(false)
  const [reassignSeriesTeacherId, setReassignSeriesTeacherId] = useState("")

  const fetchData = useCallback(async () => {
    try {
      const [classRes, settingsRes] = await Promise.all([
        fetch(`/api/studio/schedule/${resolvedParams.classId}`, { cache: "no-store" }),
        fetch("/api/studio/settings"),
      ])
      let nextStudioTimeZone = studioTimeZone
      if (settingsRes.ok) {
        const settings = await settingsRes.json()
        nextStudioTimeZone = settings.timezone || "Europe/Dublin"
        setStudioTimeZone(nextStudioTimeZone)
      }
      if (classRes.ok) {
        const data = await classRes.json()
        setClassSession(data)
        setSelectedClassType(data.classType.id)
        const sessionTimeZone = data.timezone || data.location?.timezone || nextStudioTimeZone
        setStartTime(toDateTimeLocalInputValue(data.startTime, sessionTimeZone))
        setEndTime(toDateTimeLocalInputValue(data.endTime, sessionTimeZone))
        setCapacity(data.capacity)
        setSelectedTeacher(data.teacher.id)
        setSelectedLocation(data.location.id)
      }

      const teacherRes = await fetch('/api/studio/teachers')
      if (teacherRes.ok) {
        setTeachers(await teacherRes.json())
      }

      const locationRes = await fetch('/api/studio/locations')
      if (locationRes.ok) {
        setLocations(await locationRes.json())
      }
      const classTypesRes = await fetch('/api/studio/class-types')
      if (classTypesRes.ok) setClassTypes(await classTypesRes.json())
    } catch (error) {
      console.error("Failed to fetch class session:", error)
    }
    setLoading(false)
  }, [resolvedParams.classId, studioTimeZone])

  useEffect(() => {
    void fetchData()
  }, [fetchData])

  useEffect(() => {
    if (!showAddBookingModal) return
    if (addBookingMode !== "existing_external" && addBookingMode !== "existing_card" && addBookingMode !== "existing_credit" && addBookingMode !== "existing_comp") return

    const search = clientSearch.trim()
    if (search.length < 2) {
      setClientResults([])
      return
    }

    let cancelled = false
    const timeout = window.setTimeout(async () => {
      setClientSearchLoading(true)
      try {
        const res = await fetch(`/api/studio/clients/search?search=${encodeURIComponent(search)}`)
        if (!res.ok) throw new Error("Search failed")
        const data = await res.json()
        if (!cancelled) {
          setClientResults(data.clients || [])
        }
      } catch {
        if (!cancelled) {
          setClientResults([])
        }
      } finally {
        if (!cancelled) {
          setClientSearchLoading(false)
        }
      }
    }, 250)

    return () => {
      cancelled = true
      window.clearTimeout(timeout)
    }
  }, [addBookingMode, clientSearch, showAddBookingModal])

  // Initialize recurring days when showing recurring panel
  useEffect(() => {
    if (showRecurring && classSession && recurringDays.length === 0) {
      const classDate = new Date(classSession.startTime)
      setRecurringDays([classDate.getDay()])
      // Default end date to 4 weeks from the class date
      const defaultEnd = new Date(classDate)
      defaultEnd.setDate(defaultEnd.getDate() + 28)
      setRecurringEndDate(defaultEnd.toISOString().split("T")[0])
    }
  }, [showRecurring, classSession, recurringDays.length])
  
  // Fetch recurring series count if this class is part of a series
  useEffect(() => {
    async function fetchRecurringCount() {
      if (!classSession?.recurringGroupId) return
      
      try {
        const res = await fetch(`/api/studio/schedule?recurringGroupId=${classSession.recurringGroupId}&futureOnly=true`)
        if (res.ok) {
          const data = await res.json()
          setRecurringClassCount(Array.isArray(data) ? data.length : 0)
        }
      } catch (error) {
        console.error("Failed to fetch recurring count:", error)
      }
    }
    fetchRecurringCount()
  }, [classSession?.recurringGroupId])
  
  // Delete all future classes in the recurring series
  const handleDeleteRecurringSeries = async () => {
    if (!classSession?.recurringGroupId) return
    
    if (!confirm(`Cancel all ${recurringClassCount || ""} future classes in this recurring series? Booked clients will be notified. The current and past occurrences will not be changed.`)) return
    
    setRecurringActionLoading(true)
    try {
      const res = await fetch('/api/studio/schedule', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          recurringGroupId: classSession.recurringGroupId,
          futureOnly: true
        })
      })
      
      if (res.ok) {
        const data = await res.json()
        alert(`Cancelled ${data.deleted} future classes from the recurring series`)
        router.push("/studio/schedule")
      } else {
        const data = await res.json()
        alert(data.message || data.error || 'Failed to delete classes')
      }
    } catch (error) {
      console.error('Failed to delete recurring series:', error)
      alert('Failed to delete recurring series')
    } finally {
      setRecurringActionLoading(false)
    }
  }
  
  // Reassign all future classes in the recurring series
  const handleReassignRecurringSeries = async () => {
    if (!classSession?.recurringGroupId || !reassignSeriesTeacherId) return
    
    setRecurringActionLoading(true)
    try {
      const res = await fetch('/api/studio/schedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          recurringGroupId: classSession.recurringGroupId,
          futureOnly: true,
          teacherId: reassignSeriesTeacherId
        })
      })
      
      if (res.ok) {
        const data = await res.json()
        alert(`Reassigned ${data.updated} classes in the recurring series`)
        router.push("/studio/schedule")
      } else {
        const data = await res.json()
        alert(data.message || data.error || 'Failed to reassign classes')
      }
    } catch (error) {
      console.error('Failed to reassign recurring series:', error)
      alert('Failed to reassign recurring series')
    } finally {
      setRecurringActionLoading(false)
      setShowReassignSeriesModal(false)
    }
  }

  const toggleRecurringDay = (dayId: number) => {
    setRecurringDays(prev => 
      prev.includes(dayId) 
        ? prev.filter(d => d !== dayId)
        : [...prev, dayId].sort((a, b) => a - b)
    )
  }

  const calculateRecurringCount = () => {
    if (!classSession || !recurringEndDate || recurringDays.length === 0) return 0
    
    const classDate = new Date(classSession.startTime)
    const start = new Date(classDate)
    start.setDate(start.getDate() + 1) // Start from the day after the original class
    start.setHours(0, 0, 0, 0)
    const end = new Date(recurringEndDate + "T23:59:59")
    let count = 0
    
    const current = new Date(start)
    while (current <= end) {
      if (recurringDays.includes(current.getDay())) {
        count++
      }
      current.setDate(current.getDate() + 1)
    }
    
    return count
  }

  const handleCreateRecurring = async () => {
    if (!classSession || recurringDays.length === 0 || !recurringEndDate) return
    
    setCreatingRecurring(true)
    setRecurringCreatedCount(null)
    
    try {
      const effectiveTimeZone =
        locations.find((location) => location.id === selectedLocation)?.timezone ||
        classSession.timezone ||
        classSession.location.timezone ||
        studioTimeZone
      const classDate = new Date(classSession.startTime)
      const classTime = getDatePartsInTimeZone(classDate, effectiveTimeZone).time
      const duration = Math.round((new Date(classSession.endTime).getTime() - classDate.getTime()) / 60000)
      
      const res = await fetch("/api/studio/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classTypeId: classSession.classType.id,
          teacherId: selectedTeacher,
          locationId: selectedLocation,
          startTime: classDate.toISOString(),
          endTime: classSession.endTime,
          timeZone: effectiveTimeZone,
          capacity: capacity,
          recurring: {
            days: recurringDays,
            endDate: recurringEndDate,
            time: classTime,
            timeZone: effectiveTimeZone,
            duration: duration,
            skipFirst: true // Skip the first occurrence since we already have this class
          }
        })
      })
      
      if (res.ok) {
        const data = await res.json()
        setRecurringCreatedCount(data.count || 0)
        setTimeout(() => {
          router.push("/studio/schedule")
        }, 2000)
      } else {
        const data = await res.json()
        alert(data.error || "Failed to create recurring classes")
      }
    } catch (error) {
      console.error("Error creating recurring classes:", error)
      alert("Failed to create recurring classes")
    } finally {
      setCreatingRecurring(false)
    }
  }

  const expectedRecurringCount = calculateRecurringCount()

  const handleClassTypeChange = async () => {
    if (!selectedClassType || !classSession) return
    setChangingClassType(true)
    setClassTypeFeedback(null)
    try {
      const res = await fetch(`/api/studio/schedule/${classSession.id}/class-type`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classTypeId: selectedClassType, scope: classTypeScope }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Could not change the class type")
      const fresh = await fetch(`/api/studio/schedule/${classSession.id}`, { cache: "no-store" })
      if (fresh.ok) {
        const updated = await fresh.json()
        // Keep unsaved time, teacher and capacity fields intact.
        setClassSession(updated)
        setSelectedClassType(updated.classType.id)
      }
      setClassTypeFeedback({ error: false, message: `${data.updated} class${data.updated === 1 ? "" : "es"} changed to ${data.classType.name}. Existing bookings have been kept.` })
    } catch (error) {
      setClassTypeFeedback({ error: true, message: error instanceof Error ? error.message : "Could not change the class type" })
    } finally {
      setChangingClassType(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const effectiveTimeZone =
        locations.find((location) => location.id === selectedLocation)?.timezone ||
        classSession?.timezone ||
        classSession?.location.timezone ||
        studioTimeZone
      const res = await fetch(`/api/studio/schedule/${resolvedParams.classId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startTime: zonedDateTimeToUtc({
            date: startTime.slice(0, 10),
            time: startTime.slice(11, 16),
            timeZone: effectiveTimeZone,
          }).toISOString(),
          endTime: zonedDateTimeToUtc({
            date: endTime.slice(0, 10),
            time: endTime.slice(11, 16),
            timeZone: effectiveTimeZone,
          }).toISOString(),
          capacity,
          teacherId: selectedTeacher,
          locationId: selectedLocation,
          timeZone: effectiveTimeZone,
        })
      })
      if (res.ok) {
        router.push("/studio/schedule")
      }
    } catch (error) {
      console.error("Failed to save:", error)
    }
    setSaving(false)
  }

  const handleCancel = async () => {
    setSaving(true)
    try {
      const res = await fetch(`/api/studio/schedule/${resolvedParams.classId}`, {
        method: "DELETE"
      })
      
      if (res.ok) {
        const data = await res.json()
        setShowCancelDialog(false)
        alert(`Class cancelled. ${data.notifiedClients || 0} client(s) have been notified.`)
        router.push("/studio/schedule")
      } else {
        const errorData = await res.json()
        alert(errorData.error || "Failed to cancel class. Please try again.")
      }
    } catch (error) {
      console.error("Failed to cancel class:", error)
      alert("Failed to cancel class. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  const handleQuickReassign = async (newTeacherId: string) => {
    setSaving(true)
    try {
      const res = await fetch(`/api/studio/schedule/${resolvedParams.classId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teacherId: newTeacherId })
      })
      
      if (res.ok) {
        setSelectedTeacher(newTeacherId)
        await fetchData()
        alert("Teacher reassigned successfully!")
      } else {
        const errorData = await res.json()
        alert(errorData.error || "Failed to reassign teacher")
      }
    } catch (error) {
      console.error("Failed to reassign:", error)
      alert("Failed to reassign teacher")
    } finally {
      setSaving(false)
    }
  }

  const resetAddBookingForm = () => {
    setAddBookingMode("existing_external")
    setClientSearch("")
    setClientResults([])
    setSelectedClient(null)
    setGuestName("")
    setNewClientName("")
    setNewClientEmail("")
    setNewClientPhone("")
    setPaymentAmount(classSession?.classType.price ? String(classSession.classType.price) : "0")
    setBookingSlotQuantity("1")
    setManualPaymentCurrency(classSession?.paymentCurrency || "gbp")
    setAddBookingError(null)
  }

  const openAddBookingModal = () => {
    resetAddBookingForm()
    setShowAddBookingModal(true)
  }

  const closeAddBookingModal = () => {
    if (addBookingSubmitting) return
    setShowAddBookingModal(false)
  }

  const handleAddBooking = async () => {
    if (!classSession) return

    setAddBookingSubmitting(true)
    setAddBookingError(null)

    try {
      const body: Record<string, unknown> = {
        mode: addBookingMode,
        amount: Number(paymentAmount || classSession.classType.price || 0),
        currency: addBookingMode === "existing_card" ? classSession.paymentCurrency : manualPaymentCurrency,
        quantity: Math.max(1, parseInt(bookingSlotQuantity, 10) || 1),
      }

      if (
        addBookingMode === "existing_external" ||
        addBookingMode === "existing_card" ||
        addBookingMode === "existing_credit" ||
        addBookingMode === "existing_comp"
      ) {
        if (!selectedClient) {
          throw new Error("Select a client first")
        }
        body.clientId = selectedClient.id
      }

      if (addBookingMode === "guest") {
        if (!guestName.trim()) {
          throw new Error("Enter the attendee name")
        }
        body.guestName = guestName.trim()
      }

      if (addBookingMode === "create_client") {
        if (!newClientName.trim() || !newClientEmail.trim()) {
          throw new Error("Enter the client's name and email")
        }
        body.clientName = newClientName.trim()
        body.clientEmail = newClientEmail.trim()
        body.clientPhone = newClientPhone.trim()
      }

      const res = await fetch(`/api/studio/schedule/${classSession.id}/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Failed to add booking")
      }

      setShowAddBookingModal(false)
      await fetchData()
    } catch (error) {
      setAddBookingError(error instanceof Error ? error.message : "Failed to add booking")
    } finally {
      setAddBookingSubmitting(false)
    }
  }

  const handleSendMessageToAll = async () => {
    if (!classSession || !messageBody.trim()) return
    if (messageType === "email" && !messageSubject.trim()) return

    setSendingMessage(true)
    try {
      const clientIds = Array.from(new Set(classSession.bookings.map(b => b.client.id)))
      const res = await fetch('/api/studio/messages/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientIds,
          channel: messageType.toUpperCase(),
          subject: messageType === "email" ? messageSubject : undefined,
          message: messageBody,
          classId: classSession.id
        })
      })

      if (res.ok) {
        setMessageSent(true)
        setTimeout(() => {
          setShowMessageModal(false)
          setMessageSent(false)
          setMessageSubject("")
          setMessageBody("")
        }, 2000)
      }
    } catch (error) {
      console.error("Failed to send messages:", error)
    } finally {
      setSendingMessage(false)
    }
  }

  const openMessageModal = () => {
    if (classSession) {
      setMessageSubject(
        `Update: ${classSession.classType.name} - ${formatDateInTimeZone(
          classSession.startTime,
          getClassSessionTimeZone(classSession)
        )}`
      )
    }
    setShowMessageModal(true)
  }

  const handleBookingStatusChange = async (bookingId: string, status: BookingStatus) => {
    if (!classSession) return

    setUpdatingBookingId(bookingId)
    try {
      const res = await fetch(`/api/studio/schedule/${classSession.id}/bookings/${bookingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to update attendance")
      }

      setClassSession((current) =>
        current
          ? {
              ...current,
              bookings: current.bookings.map((booking) => (booking.id === bookingId ? data : booking)),
            }
          : current
      )
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to update attendance")
    } finally {
      setUpdatingBookingId(null)
    }
  }

  const handleCancelBooking = async (bookingId: string, clientName: string) => {
    if (!classSession) return
    if (!confirm(`Cancel ${clientName}'s booking for this class?`)) return

    setUpdatingBookingId(bookingId)
    try {
      const res = await fetch(`/api/studio/schedule/${classSession.id}/bookings/${bookingId}`, {
        method: "DELETE",
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to cancel booking")
      }

      setClassSession((current) =>
        current
          ? {
              ...current,
              bookings: current.bookings.filter((booking) => booking.id !== bookingId),
              _count: {
                ...current._count,
                bookings: Math.max(0, current._count.bookings - 1),
              },
            }
          : current
      )
      void fetchData()
      if (data?.restoredCredit) {
        alert("Booking cancelled and the client credit was restored.")
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to cancel booking")
    } finally {
      setUpdatingBookingId(null)
    }
  }

  if (loading) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!classSession) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
        <div className="text-center py-12">
          <p className="text-gray-500 mb-4">Class not found</p>
          <Link href="/studio/schedule">
            <Button variant="outline">Back to Schedule</Button>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {/* Cancel Confirmation Dialog */}
      {showCancelDialog && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
          <Card className="w-[92vw] max-w-md shadow-xl">
            <CardContent className="p-6">
              <div className="flex items-center gap-3 text-amber-600 mb-4">
                <AlertTriangle className="h-6 w-6" />
                <h2 className="font-semibold text-lg">Cancel this class occurrence?</h2>
              </div>
              <p className="text-gray-600 mb-2">
                This will cancel the class and notify all {classSession._count.bookings} booked clients.
              </p>
              <p className="text-sm text-gray-500 mb-6">
                This affects this occurrence only. Other future classes in the recurring series remain scheduled.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button 
                  variant="outline" 
                  className="flex-1"
                  onClick={() => setShowCancelDialog(false)}
                >
                  Keep Class
                </Button>
                <Button 
                  variant="destructive" 
                  className="flex-1"
                  onClick={handleCancel}
                  disabled={saving}
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Cancel this class only"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Message All Modal */}
      {showMessageModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
          <Card className="w-[92vw] max-w-lg shadow-xl">
            <CardContent className="p-6">
              <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                    <Send className="h-5 w-5 text-violet-600" />
                  </div>
                  <div>
                    <h2 className="font-semibold text-lg text-gray-900">Message All Attendees</h2>
                    <p className="text-sm text-gray-500">
                      Send to {classSession.bookings.length} client{classSession.bookings.length !== 1 ? 's' : ''}
                    </p>
                  </div>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setShowMessageModal(false)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>

              {messageSent ? (
                <div className="py-8 text-center">
                  <div className="w-16 h-16 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-4">
                    <Send className="h-8 w-8 text-emerald-600" />
                  </div>
                  <h3 className="text-lg font-semibold text-gray-900 mb-2">Messages Sent!</h3>
                  <p className="text-gray-500">
                    Successfully sent to {classSession.bookings.length} client{classSession.bookings.length !== 1 ? 's' : ''}
                  </p>
                </div>
              ) : (
                <>
                  {/* Message Type Toggle */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-1 bg-gray-100 rounded-lg mb-4">
                    <button
                      onClick={() => setMessageType("email")}
                      className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-md transition-colors ${
                        messageType === "email" 
                          ? "bg-white text-blue-600 shadow-sm font-medium" 
                          : "text-gray-500 hover:text-gray-900"
                      }`}
                    >
                      <Mail className="h-4 w-4" />
                      <span>Email</span>
                    </button>
                    <button
                      onClick={() => setMessageType("sms")}
                      className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-md transition-colors ${
                        messageType === "sms" 
                          ? "bg-white text-green-600 shadow-sm font-medium" 
                          : "text-gray-500 hover:text-gray-900"
                      }`}
                    >
                      <MessageSquare className="h-4 w-4" />
                      <span>SMS</span>
                    </button>
                  </div>

                  {/* Recipients Preview */}
                  <div className="p-3 bg-gray-50 rounded-lg mb-4">
                    <p className="text-sm text-gray-600 mb-2 font-medium">Recipients:</p>
                    <div className="flex flex-wrap gap-2">
                      {classSession.bookings.slice(0, 5).map(b => (
                        <Badge key={b.id} variant="secondary" className="text-xs">
                          {b.client.firstName} {b.client.lastName[0]}.
                        </Badge>
                      ))}
                      {classSession.bookings.length > 5 && (
                        <Badge variant="secondary" className="text-xs">
                          +{classSession.bookings.length - 5} more
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Subject (email only) */}
                  {messageType === "email" && (
                    <div className="mb-4">
                      <Label>Subject</Label>
                      <Input
                        value={messageSubject}
                        onChange={(e) => setMessageSubject(e.target.value)}
                        placeholder="Email subject..."
                        className="mt-1"
                      />
                    </div>
                  )}

                  {/* Message Body */}
                  <div className="mb-4">
                    <Label>Message</Label>
                    <Textarea
                      value={messageBody}
                      onChange={(e) => setMessageBody(e.target.value)}
                      placeholder={`Write your ${messageType === 'email' ? 'email' : 'SMS'} message...`}
                      rows={5}
                      className="mt-1"
                    />
                    {messageType === "sms" && (
                      <p className="text-xs text-gray-400 mt-1">{messageBody.length}/160 characters</p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Button 
                      variant="outline" 
                      className="flex-1"
                      onClick={() => setShowMessageModal(false)}
                    >
                      Cancel
                    </Button>
                    <Button 
                      className={`flex-1 ${messageType === 'email' ? 'bg-blue-600 hover:bg-blue-700' : 'bg-green-600 hover:bg-green-700'}`}
                      onClick={handleSendMessageToAll}
                      disabled={sendingMessage || !messageBody.trim() || (messageType === "email" && !messageSubject.trim())}
                    >
                      {sendingMessage ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <Send className="h-4 w-4 mr-2" />
                          Send to All
                        </>
                      )}
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {showAddBookingModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 p-4">
          <Card className="mx-auto my-4 w-full max-w-[680px] shadow-xl sm:my-8">
            <CardContent className="p-4 sm:p-6">
              <div className="mb-5 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100">
                    <UserPlus className="h-5 w-5 text-violet-600" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-gray-900">Add Booking</h2>
                    <p className="text-sm text-gray-500">
                      Add someone to {classSession.classType.name}
                    </p>
                  </div>
                </div>
                <Button variant="ghost" size="sm" onClick={closeAddBookingModal} disabled={addBookingSubmitting}>
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="mb-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  {
                    mode: "existing_external" as const,
                    title: "Existing client",
                    text: "Payment made outside app",
                    icon: Banknote,
                  },
                  {
                    mode: "existing_card" as const,
                    title: "Existing client",
                    text: "Charge saved card",
                    icon: CreditCard,
                  },
                  {
                    mode: "existing_credit" as const,
                    title: "Use credit",
                    text: "Debit one class credit",
                    icon: Gift,
                  },
                  {
                    mode: "existing_comp" as const,
                    title: "No charge",
                    text: "Book without payment or credit",
                    icon: User,
                  },
                  {
                    mode: "guest" as const,
                    title: "Walk-in",
                    text: "Name only, no account",
                    icon: Users,
                  },
                  {
                    mode: "create_client" as const,
                    title: "New client",
                    text: "Create account and book",
                    icon: UserPlus,
                  },
                ].map((option) => {
                  const Icon = option.icon
                  const isSelected = addBookingMode === option.mode
                  return (
                    <button
                      key={option.mode}
                      type="button"
                      className={`rounded-lg border p-3 text-left transition ${
                        isSelected
                          ? "border-violet-300 bg-violet-50 text-violet-900"
                          : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                      }`}
                      onClick={() => {
                        setAddBookingMode(option.mode)
                        setSelectedClient(null)
                        setClientSearch("")
                        setClientResults([])
                        setAddBookingError(null)
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <Icon className="h-4 w-4" />
                        <span className="font-medium">{option.title}</span>
                      </div>
                      <p className="mt-1 text-xs opacity-80">{option.text}</p>
                    </button>
                  )
                })}
              </div>

              {(addBookingMode === "existing_external" ||
                addBookingMode === "existing_card" ||
                addBookingMode === "existing_credit" ||
                addBookingMode === "existing_comp") && (
                <div className="mb-4 space-y-3">
                  <div>
                    <Label>Find client</Label>
                    <div className="relative mt-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                      <Input
                        value={clientSearch}
                        onChange={(event) => {
                          setClientSearch(event.target.value)
                          setSelectedClient(null)
                        }}
                        placeholder="Search name or email"
                        className="pl-9"
                      />
                    </div>
                  </div>

                  {selectedClient ? (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                      Selected: {selectedClient.firstName} {selectedClient.lastName}
                      {selectedClient.email ? ` (${selectedClient.email})` : ""}
                    </div>
                  ) : null}

                  {!selectedClient && (clientSearchLoading || clientResults.length > 0) ? (
                    <div className="max-h-48 overflow-y-auto rounded-lg border border-gray-200 bg-white">
                      {clientSearchLoading ? (
                        <div className="flex items-center gap-2 p-3 text-sm text-gray-500">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Searching...
                        </div>
                      ) : (
                        clientResults.map((client) => (
                          <button
                            key={client.id}
                            type="button"
                            className="block w-full border-b border-gray-100 p-3 text-left text-sm last:border-b-0 hover:bg-gray-50"
                            onClick={() => {
                              setSelectedClient(client)
                              setClientSearch(`${client.firstName} ${client.lastName}`)
                            }}
                          >
                            <span className="font-medium text-gray-900">
                              {client.firstName} {client.lastName}
                            </span>
                            {client.email ? <span className="ml-2 text-gray-500">{client.email}</span> : null}
                          </button>
                        ))
                      )}
                    </div>
                  ) : null}
                </div>
              )}

              {addBookingMode === "guest" && (
                <div className="mb-4">
                  <Label>Attendee name</Label>
                  <Input
                    value={guestName}
                    onChange={(event) => setGuestName(event.target.value)}
                    placeholder="Name to show on the class list"
                    className="mt-1"
                  />
                </div>
              )}

              {addBookingMode === "create_client" && (
                <div className="mb-4 grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Label>Client name</Label>
                    <Input
                      value={newClientName}
                      onChange={(event) => setNewClientName(event.target.value)}
                      placeholder="First and last name"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label>Email</Label>
                    <Input
                      type="email"
                      value={newClientEmail}
                      onChange={(event) => setNewClientEmail(event.target.value)}
                      placeholder="client@example.com"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label>Phone optional</Label>
                    <Input
                      value={newClientPhone}
                      onChange={(event) => setNewClientPhone(event.target.value)}
                      placeholder="Phone number"
                      className="mt-1"
                    />
                  </div>
                </div>
              )}

              <div className="mb-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Slots to book</Label>
                  <Input
                    type="number"
                    min="1"
                    max={Math.max(1, classSession.capacity - classSession._count.bookings)}
                    value={bookingSlotQuantity}
                    onChange={(event) => {
                      const nextQuantity = Math.max(1, parseInt(event.target.value, 10) || 1)
                      setBookingSlotQuantity(String(nextQuantity))
                      if (
                        addBookingMode === "existing_external" ||
                        addBookingMode === "existing_card" ||
                        addBookingMode === "guest" ||
                        addBookingMode === "create_client"
                      ) {
                        setPaymentAmount(String((classSession.classType.price || 0) * nextQuantity))
                      }
                    }}
                    className="mt-1"
                  />
                  <p className="mt-1 text-xs text-gray-500">
                    {Math.max(0, classSession.capacity - classSession._count.bookings)} spot{Math.max(0, classSession.capacity - classSession._count.bookings) === 1 ? "" : "s"} available
                  </p>
                </div>
                {addBookingMode !== "existing_card" ? (
                  <div>
                    <Label>Currency</Label>
                    <Select value={manualPaymentCurrency} onValueChange={setManualPaymentCurrency}>
                      <SelectTrigger className="mt-1">
                        <SelectValue placeholder="Currency" />
                      </SelectTrigger>
                      <SelectContent>
                        {Array.from(new Set([classSession.paymentCurrency || "gbp", ...MANUAL_PAYMENT_CURRENCIES])).map((currencyOption) => (
                          <SelectItem key={currencyOption} value={currencyOption}>
                            {currencyOption.toUpperCase()}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="mt-1 text-xs text-gray-500">
                      Used for paid outside app records.
                    </p>
                  </div>
                ) : (
                  <div>
                    <Label>Currency</Label>
                    <div className="mt-1 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-semibold uppercase text-gray-600">
                      {classSession.paymentCurrency || "usd"}
                    </div>
                    <p className="mt-1 text-xs text-gray-500">
                      Saved-card charges use the class location account.
                    </p>
                  </div>
                )}
              </div>

              {(addBookingMode === "existing_external" ||
                addBookingMode === "existing_card" ||
                addBookingMode === "guest" ||
                addBookingMode === "create_client") && (
                <div className="mb-4">
                  <Label>{addBookingMode === "existing_card" ? "Amount to charge" : "Amount paid outside app"}</Label>
                  <div className="mt-1 flex overflow-hidden rounded-md border border-input bg-white focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
                    <div className="flex min-w-[76px] items-center justify-center border-r bg-gray-50 px-3 text-sm font-semibold uppercase text-gray-600">
                      {addBookingMode === "existing_card" ? classSession.paymentCurrency || "usd" : manualPaymentCurrency}
                    </div>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={paymentAmount}
                      onChange={(event) => setPaymentAmount(event.target.value)}
                      className="mt-0 border-0 focus-visible:ring-0 focus-visible:ring-offset-0"
                    />
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    Currency follows this class&apos;s location/payment account.
                  </p>
                </div>
              )}

              {addBookingError ? (
                <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  {addBookingError}
                </div>
              ) : null}

              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="outline" className="w-full flex-1" onClick={closeAddBookingModal} disabled={addBookingSubmitting}>
                  Cancel
                </Button>
                <Button
                  className="w-full flex-1 bg-violet-600 hover:bg-violet-700"
                  onClick={handleAddBooking}
                  disabled={addBookingSubmitting}
                >
                  {addBookingSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <UserPlus className="mr-2 h-4 w-4" />
                      Add booking
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Header */}
      <div className="mb-8">
        <Link href="/studio/schedule" className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900 mb-4">
          <ArrowLeft className="h-4 w-4" />
          Back to Schedule
        </Link>
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{classSession.classType.name}</h1>
            <p className="text-gray-500 mt-1 flex items-center gap-2">
              <Calendar className="h-4 w-4" />
              {formatDateInTimeZone(classSession.startTime, getClassSessionTimeZone(classSession), { 
                weekday: "long",
                month: "long", 
                day: "numeric",
                year: "numeric"
              })}
            </p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
            {/* Quick Reassign Dropdown */}
            <Select
              value={selectedTeacher}
              onValueChange={(value) => {
                if (value !== selectedTeacher) {
                  if (confirm(`Reassign this class to ${teachers.find(t => t.id === value)?.user.firstName} ${teachers.find(t => t.id === value)?.user.lastName}?`)) {
                    handleQuickReassign(value)
                  }
                }
              }}
            >
              <SelectTrigger className="w-full sm:w-[180px]">
                <Users className="h-4 w-4 mr-2 text-gray-500" />
                <SelectValue placeholder="Reassign..." />
              </SelectTrigger>
              <SelectContent>
                {teachers.map((teacher) => (
                  <SelectItem key={teacher.id} value={teacher.id}>
                    {teacher.user.firstName} {teacher.user.lastName}
                    {teacher.id === selectedTeacher && " (current)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            
            <Button 
              variant="outline" 
              className="w-full sm:w-auto text-red-600 border-red-200 hover:bg-red-50"
              onClick={() => setShowCancelDialog(true)}
              disabled={saving}
            >
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Trash2 className="h-4 w-4 mr-2" />}
              Cancel this class only
            </Button>
            <Button 
              className="w-full sm:w-auto bg-violet-600 hover:bg-violet-700"
              onClick={handleSave}
              disabled={saving}
            >
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
              Save Changes
            </Button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Edit Form */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-4 p-6">
              <h2 className="font-semibold text-gray-900">Change class type</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="scheduled-class-type">Class type</Label>
                  <Select value={selectedClassType} onValueChange={setSelectedClassType} disabled={changingClassType}>
                    <SelectTrigger id="scheduled-class-type"><SelectValue placeholder="Choose class type" /></SelectTrigger>
                    <SelectContent>
                      {!classTypes.some((type) => type.id === classSession.classType.id && type.isActive) && (
                        <SelectItem value={classSession.classType.id} disabled>{classSession.classType.name} (current)</SelectItem>
                      )}
                      {classTypes.filter((type) => type.isActive).map((type) => (
                        <SelectItem key={type.id} value={type.id}>{type.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {classSession.recurringGroupId && (
                  <div className="space-y-2">
                    <Label htmlFor="class-type-scope">Apply to</Label>
                    <Select value={classTypeScope} onValueChange={(value) => setClassTypeScope(value as "single" | "future")} disabled={changingClassType}>
                      <SelectTrigger id="class-type-scope"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="single">This class only</SelectItem>
                        <SelectItem value="future">All upcoming classes in this series</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <p className="text-sm text-gray-500">
                Existing bookings, times and spaces stay the same. New bookings use the selected class type&apos;s pricing.
                {classTypeScope === "future" && " This applies to every class in this series that has not started yet. Past and cancelled classes stay unchanged."}
              </p>
              {classTypeFeedback && (
                <p role={classTypeFeedback.error ? "alert" : "status"} className={`text-sm ${classTypeFeedback.error ? "text-red-700" : "text-emerald-700"}`}>
                  {classTypeFeedback.message}
                </p>
              )}
              <Button
                type="button"
                onClick={handleClassTypeChange}
                disabled={changingClassType || saving || !selectedClassType || (classTypeScope === "single" && selectedClassType === classSession.classType.id)}
                className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
              >
                {changingClassType && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {classTypeScope === "future" ? "Update series class type" : "Update class type"}
              </Button>
            </CardContent>
          </Card>
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <h2 className="font-semibold text-gray-900 mb-4">Class Details</h2>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label>Start Time</Label>
                  <Input
                    type="datetime-local"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label>End Time</Label>
                  <Input
                    type="datetime-local"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="mt-1"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                <div>
                  <Label>Instructor</Label>
                  <Select value={selectedTeacher} onValueChange={setSelectedTeacher}>
                    <SelectTrigger className="mt-1">
                      <SelectValue placeholder="Select instructor" />
                    </SelectTrigger>
                    <SelectContent>
                      {teachers.map(teacher => (
                        <SelectItem key={teacher.id} value={teacher.id}>
                          {teacher.user.firstName} {teacher.user.lastName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Location</Label>
                  <Select value={selectedLocation} onValueChange={setSelectedLocation}>
                    <SelectTrigger className="mt-1">
                      <SelectValue placeholder="Select location" />
                    </SelectTrigger>
                    <SelectContent>
                      {locations.map(location => (
                        <SelectItem key={location.id} value={location.id}>
                          {location.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="mt-4">
                <Label>Capacity</Label>
                <Input
                  type="number"
                  value={capacity}
                  onChange={(e) => setCapacity(parseInt(e.target.value) || 0)}
                  min={classSession._count.bookings}
                  className="mt-1 w-full sm:w-32"
                />
                <p className="text-xs text-gray-500 mt-1">
                  Minimum: {classSession._count.bookings} (current bookings)
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Make Recurring */}
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              {/* Success Message */}
              {recurringCreatedCount !== null && (
                <div className="mb-4 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                  <p className="text-emerald-800 font-medium">
                    ✓ Successfully created {recurringCreatedCount} additional class{recurringCreatedCount > 1 ? "es" : ""}!
                  </p>
                  <p className="text-emerald-600 text-sm mt-1">Redirecting to schedule...</p>
                </div>
              )}

              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                    <Repeat className="h-5 w-5 text-violet-600" />
                  </div>
                  <div>
                    <h2 className="font-semibold text-gray-900">Make Recurring</h2>
                    <p className="text-sm text-gray-500">Create copies of this class on other days</p>
                  </div>
                </div>
                <Switch
                  checked={showRecurring}
                  onCheckedChange={(checked) => {
                    setShowRecurring(checked)
                    if (!checked) {
                      setRecurringDays([])
                      setRecurringEndDate("")
                      setRecurringCreatedCount(null)
                    }
                  }}
                />
              </div>

              {showRecurring && (
                <div className="space-y-4 p-4 bg-gray-50 rounded-xl border border-gray-100">
                  {/* Days of Week */}
                  <div className="space-y-2">
                    <Label>Repeat on</Label>
                    <div className="flex flex-wrap gap-2">
                      {DAYS_OF_WEEK.map((day) => (
                        <button
                          key={day.id}
                          type="button"
                          onClick={() => toggleRecurringDay(day.id)}
                          className={`w-10 h-10 rounded-lg text-sm font-medium transition-all ${
                            recurringDays.includes(day.id)
                              ? "bg-violet-600 text-white"
                              : "bg-white border border-gray-200 text-gray-600 hover:border-violet-300"
                          }`}
                          title={day.fullName}
                        >
                          {day.name}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-gray-500">Select which days to create this class</p>
                  </div>

                  {/* End Date */}
                  <div className="space-y-2">
                    <Label htmlFor="recurringEndDate">Repeat until</Label>
                    <div className="relative">
                      <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                      <Input
                        id="recurringEndDate"
                        type="date"
                        value={recurringEndDate}
                        onChange={(e) => setRecurringEndDate(e.target.value)}
                        min={classSession ? new Date(classSession.startTime).toISOString().split("T")[0] : ""}
                        className="pl-10"
                      />
                    </div>
                  </div>

                  {/* Preview */}
                  {expectedRecurringCount > 0 && classSession && (
                    <div className="flex items-start gap-2 p-3 bg-blue-50 rounded-lg">
                      <Info className="h-4 w-4 text-blue-600 mt-0.5 shrink-0" />
                      <div className="text-sm">
                        <p className="text-blue-800 font-medium">
                          This will create {expectedRecurringCount} additional class{expectedRecurringCount > 1 ? "es" : ""}
                        </p>
                        <p className="text-blue-600">
                          Every {recurringDays.map(d => DAYS_OF_WEEK.find(day => day.id === d)?.fullName).join(", ")}
                          {" "}at {formatTimeInTimeZone(classSession.startTime, getClassSessionTimeZone(classSession))}
                          {" "}until {new Date(recurringEndDate + "T00:00:00").toLocaleDateString("en-IE", { month: "short", day: "numeric", year: "numeric" })}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Create Button */}
                  <Button
                    onClick={handleCreateRecurring}
                    disabled={creatingRecurring || recurringDays.length === 0 || !recurringEndDate || expectedRecurringCount === 0}
                    className="w-full bg-violet-600 hover:bg-violet-700"
                  >
                    {creatingRecurring ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        Creating...
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4 mr-2" />
                        Create {expectedRecurringCount} Classes
                      </>
                    )}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Recurring Series Management (if part of a series) */}
          {classSession.recurringGroupId && (
            <Card className="border-0 shadow-sm border-l-4 border-l-blue-500">
              <CardContent className="p-6">
                {/* Reassign Series Modal */}
                {showReassignSeriesModal && (
                  <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
                    <Card className="w-[92vw] max-w-md shadow-xl">
                      <CardContent className="p-6">
                        <h2 className="font-semibold text-lg text-gray-900 mb-4">
                          Reassign Recurring Series
                        </h2>
                        <p className="text-gray-500 mb-4">
                          Select a new teacher for all {recurringClassCount || 0} future classes in this series:
                        </p>
                        <Select value={reassignSeriesTeacherId} onValueChange={setReassignSeriesTeacherId}>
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
                              setShowReassignSeriesModal(false)
                              setReassignSeriesTeacherId("")
                            }}
                          >
                            Cancel
                          </Button>
                          <Button 
                            className="flex-1 bg-violet-600 hover:bg-violet-700"
                            onClick={handleReassignRecurringSeries}
                            disabled={!reassignSeriesTeacherId || recurringActionLoading}
                          >
                            {recurringActionLoading ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              "Reassign All"
                            )}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                )}

                <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                      <Repeat className="h-5 w-5 text-blue-600" />
                    </div>
                    <div>
                      <h2 className="font-semibold text-gray-900">Part of Recurring Series</h2>
                      <p className="text-sm text-gray-500">
                        {recurringClassCount !== null 
                          ? `${recurringClassCount} future classes in this series`
                          : 'Loading...'}
                      </p>
                    </div>
                  </div>
                  <Button 
                    variant="outline" 
                    size="sm"
                    onClick={() => setShowRecurringActions(!showRecurringActions)}
                  >
                    {showRecurringActions ? 'Hide' : 'Manage Series'}
                  </Button>
                </div>

                {showRecurringActions && recurringClassCount !== null && recurringClassCount > 0 && (
                  <div className="space-y-3 p-4 bg-gray-50 rounded-xl border border-gray-100">
                    <p className="text-sm text-gray-600">
                      Perform actions on all <strong>{recurringClassCount}</strong> future classes in this series:
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Button 
                        variant="outline"
                        className="flex-1 text-violet-600 border-violet-200 hover:bg-violet-50"
                        onClick={() => setShowReassignSeriesModal(true)}
                        disabled={recurringActionLoading}
                      >
                        <Users className="h-4 w-4 mr-2" />
                        Reassign All
                      </Button>
                      <Button 
                        variant="outline"
                        className="flex-1 text-red-600 border-red-200 hover:bg-red-50"
                        onClick={handleDeleteRecurringSeries}
                        disabled={recurringActionLoading}
                      >
                        {recurringActionLoading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <Trash2 className="h-4 w-4 mr-2" />
                            Cancel all future
                          </>
                        )}
                      </Button>
                    </div>
                    <p className="text-xs text-gray-400">
                      This cancels future occurrences only. The class you are viewing and all past classes remain unchanged.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Booked Clients */}
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="font-semibold text-gray-900">Booked Clients</h2>
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                  <Button
                    type="button"
                    size="sm"
                    className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                    onClick={openAddBookingModal}
                  >
                    <UserPlus className="mr-1 h-4 w-4" />
                    Add client
                  </Button>
                  {classSession.bookings.length > 0 && (
                    <Button 
                      size="sm" 
                      variant="outline"
                      onClick={openMessageModal}
                      className="w-full sm:w-auto text-violet-600 border-violet-200 hover:bg-violet-50"
                    >
                      <Send className="h-4 w-4 mr-1" />
                      Message All
                    </Button>
                  )}
                  {classSession.clientAlertCount > 0 && (
                    <Badge variant="destructive" className="w-full gap-1 sm:w-fit">
                      <AlertTriangle className="h-3 w-3" />
                      {classSession.clientAlertCount} client alert{classSession.clientAlertCount === 1 ? "" : "s"}
                    </Badge>
                  )}
                  <Badge variant={classSession._count.bookings >= capacity ? "destructive" : "secondary"}>
                    {classSession._count.bookings}/{capacity} spots
                  </Badge>
                </div>
              </div>
              
              {classSession.bookings && classSession.bookings.length > 0 ? (
                <div className="space-y-2">
                  {classSession.bookings.map((booking) => {
                    const healthIssues = booking.client.healthIssues?.trim()
                    const classNotes = booking.client.classNotes?.trim()
                    const hasClientAlerts = Boolean(healthIssues || classNotes)
                    const attendeeName = booking.attendeeName?.trim()
                    const accountHolderName = `${booking.client.firstName} ${booking.client.lastName}`

                    return (
                    <div key={booking.id} className="flex flex-col gap-3 rounded-lg bg-gray-50 p-3 transition-colors hover:bg-gray-100 sm:flex-row sm:items-center sm:justify-between">
                      <Link href={`/studio/clients/${booking.client.id}`} className="min-w-0 flex-1">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-violet-100 flex items-center justify-center text-violet-700 text-sm font-medium">
                            {(attendeeName || booking.client.firstName)[0]}{attendeeName ? "" : booking.client.lastName[0]}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-medium text-gray-900 truncate">{attendeeName || accountHolderName}</p>
                              <Badge
                                variant="outline"
                                className={(booking.priorClassesAttended || 0) === 0 ? "border-violet-200 bg-violet-50 text-violet-700" : "border-gray-200 bg-white text-gray-600"}
                              >
                                {(booking.priorClassesAttended || 0) === 0
                                  ? "First class"
                                  : `${booking.priorClassesAttended} prior class${booking.priorClassesAttended === 1 ? "" : "es"}`}
                              </Badge>
                            </div>
                            {attendeeName ? (
                              <p className="text-xs text-gray-500">Booked by {accountHolderName}</p>
                            ) : null}
                            <p className="text-sm text-gray-500 truncate">{booking.client.email}</p>
                            {hasClientAlerts && (
                              <div className="mt-2 space-y-1">
                                {healthIssues && (
                                  <p className="flex items-start gap-1 rounded-md bg-red-50 px-2 py-1 text-xs text-red-700">
                                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                    <span className="font-semibold">Health:</span> {healthIssues}
                                  </p>
                                )}
                                {classNotes && (
                                  <p className="flex items-start gap-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-700">
                                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                    <span className="font-semibold">Notes:</span> {classNotes}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </Link>
                      <div className="flex flex-col gap-2 sm:items-end">
                        <Badge variant="outline" className={`w-fit ${getBookingStatusBadgeClass(booking.status)}`}>
                          {getBookingStatusLabel(booking.status)}
                        </Badge>
                        <div className="flex flex-wrap gap-2">
                          {booking.status !== "COMPLETED" ? (
                            <Button
                              type="button"
                              size="sm"
                              className="bg-emerald-600 hover:bg-emerald-700"
                              disabled={updatingBookingId === booking.id}
                              onClick={() => handleBookingStatusChange(booking.id, "COMPLETED")}
                            >
                              {updatingBookingId === booking.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4 mr-1" />}
                              Check in
                            </Button>
                          ) : null}
                          {booking.status !== "NO_SHOW" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="border-red-200 text-red-600 hover:bg-red-50"
                              disabled={updatingBookingId === booking.id}
                              onClick={() => handleBookingStatusChange(booking.id, "NO_SHOW")}
                            >
                              <UserX className="h-4 w-4 mr-1" />
                              No show
                            </Button>
                          ) : null}
                          {booking.status !== "CONFIRMED" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={updatingBookingId === booking.id}
                              onClick={() => handleBookingStatusChange(booking.id, "CONFIRMED")}
                            >
                              <RotateCcw className="h-4 w-4 mr-1" />
                              Reset
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="border-red-200 text-red-600 hover:bg-red-50"
                            disabled={updatingBookingId === booking.id}
                            onClick={() => handleCancelBooking(booking.id, `${booking.client.firstName} ${booking.client.lastName}`)}
                          >
                            <Trash2 className="h-4 w-4 mr-1" />
                            Cancel
                          </Button>
                        </div>
                      </div>
                    </div>
                  )})}
                </div>
              ) : (
                <div className="text-center py-8 text-gray-500">
                  <Users className="h-12 w-12 mx-auto mb-3 opacity-30" />
                  <p>No bookings yet</p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-gray-900">Waiting list</h2>
                  <p className="text-sm text-gray-500">Clients currently waiting for this class.</p>
                </div>
                <Badge variant="secondary">{(classSession.waitlists || []).length} waiting</Badge>
              </div>
              {(classSession.waitlists || []).length > 0 ? (
                <div className="space-y-2">
                  {(classSession.waitlists || []).map((entry) => (
                    <div key={entry.id} className="flex flex-col gap-2 rounded-lg border border-gray-100 bg-gray-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <Link href={`/studio/clients/${entry.client.id}`} className="min-w-0">
                        <p className="font-medium text-gray-900">#{entry.position} {entry.client.firstName} {entry.client.lastName}</p>
                        <p className="truncate text-sm text-gray-500">{entry.client.email}{entry.client.phone ? ` · ${entry.client.phone}` : ""}</p>
                        <p className="text-xs text-gray-400">
                          Joined {formatClassDateTime(entry.createdAt, getClassSessionTimeZone(classSession))}
                        </p>
                      </Link>
                      <Badge variant="outline" className={entry.status === "NOTIFIED" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-700"}>
                        {entry.status === "NOTIFIED" ? "Spot offered" : "Waiting"}
                      </Badge>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-5 text-center text-sm text-gray-500">No clients are waiting.</p>
              )}
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-gray-900">Cancelled bookings</h2>
                  <p className="text-sm text-gray-500">Cancellation time and refund outcome for this class.</p>
                </div>
                <Badge variant="secondary">{(classSession.cancelledBookings || []).length} cancelled</Badge>
              </div>
              {(classSession.cancelledBookings || []).length > 0 ? (
                <div className="space-y-2">
                  {(classSession.cancelledBookings || []).map((booking) => {
                    const clientName = `${booking.client.firstName} ${booking.client.lastName}`
                    return (
                      <div key={booking.id} className="flex flex-col gap-2 rounded-lg border border-red-100 bg-red-50/50 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <Link href={`/studio/clients/${booking.client.id}`} className="min-w-0">
                          <p className="font-medium text-gray-900">{booking.attendeeName || clientName}</p>
                          {booking.attendeeName ? <p className="text-xs text-gray-500">Booked by {clientName}</p> : null}
                          <p className="text-sm text-gray-600">
                            Cancelled {formatClassDateTime(booking.cancelledAt, getClassSessionTimeZone(classSession))}
                          </p>
                          {booking.cancellationReason ? <p className="mt-1 text-xs text-gray-500">{booking.cancellationReason}</p> : null}
                        </Link>
                        <div className="sm:text-right">
                          <Badge
                            variant="outline"
                            className={
                              booking.refund.status === "REFUNDED"
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : booking.refund.status === "PENDING"
                                  ? "border-amber-200 bg-amber-50 text-amber-700"
                                  : "border-red-200 bg-white text-red-700"
                            }
                          >
                            {booking.refund.label}
                          </Badge>
                          {booking.refund.details.length > 0 ? (
                            <p className="mt-1 text-xs text-gray-500">{booking.refund.details.join(" · ")}</p>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-5 text-center text-sm text-gray-500">No cancelled bookings for this class.</p>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Summary Sidebar */}
        <div className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <h3 className="font-semibold text-gray-900 mb-4">Class Summary</h3>
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                    <Calendar className="h-5 w-5 text-violet-600" />
                  </div>
                  <div>
                    <p className="text-sm text-gray-500">Class Type</p>
                    <p className="font-medium text-gray-900">{classSession.classType.name}</p>
                  </div>
                </div>
                
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                    <Clock className="h-5 w-5 text-blue-600" />
                  </div>
                  <div>
                    <p className="text-sm text-gray-500">Time</p>
                    <p className="font-medium text-gray-900">
                      {formatClassSessionTimeRange(classSession)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-emerald-100 flex items-center justify-center">
                    <User className="h-5 w-5 text-emerald-600" />
                  </div>
                  <div>
                    <p className="text-sm text-gray-500">Instructor</p>
                    <p className="font-medium text-gray-900">
                      {classSession.teacher.user.firstName} {classSession.teacher.user.lastName}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
                    <MapPin className="h-5 w-5 text-amber-600" />
                  </div>
                  <div>
                    <p className="text-sm text-gray-500">Location</p>
                    <p className="font-medium text-gray-900">{classSession.location.name}</p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-pink-100 flex items-center justify-center">
                    <Users className="h-5 w-5 text-pink-600" />
                  </div>
                  <div>
                    <p className="text-sm text-gray-500">Bookings</p>
                    <p className={`font-medium ${
                      classSession._count.bookings >= capacity ? 'text-red-600' : 'text-gray-900'
                    }`}>
                      {classSession._count.bookings} / {capacity}
                      {classSession._count.bookings >= capacity && " (Full)"}
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
