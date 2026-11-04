"use client"

import { useState, useEffect, use, useCallback } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { formatDateInTimeZone, formatTimeRangeInTimeZone, resolveClassSessionTimeZone } from "@/lib/timezone"
import { 
  ArrowLeft, 
  Calendar, 
  Clock, 
  MapPin, 
  Users, 
  UserPlus,
  Search,
  CreditCard,
  Banknote,
  Gift,
  Loader2,
  Mail,
  MessageSquare,
  Send,
  X,
  CheckCircle,
  AlertTriangle,
  RotateCcw,
  User,
  Trash2,
  UserX,
  Phone,
  ArrowRightLeft
} from "lucide-react"
import { MoveBookingDialog } from "@/components/schedule/move-booking-dialog"
import { phoneLinkTarget } from "@/lib/teacher-client-contact"

type BookingStatus = "CONFIRMED" | "COMPLETED" | "NO_SHOW"
type TeacherAddBookingMode =
  | "existing_external"
  | "existing_card"
  | "existing_credit"
  | "existing_comp"
  | "guest"
  | "create_client"
const MANUAL_PAYMENT_CURRENCIES = ["gbp", "eur", "usd"]

type TeacherClientSearchResult = {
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
  canManageClass: boolean
  classType: { id: string; name: string; price: number }
  location: { id: string; name: string; timezone?: string | null }
  teacher: {
    id: string
    user: { firstName: string; lastName: string }
  }
  bookings: { 
    id: string
    status: BookingStatus
    attendeeName?: string | null
    priorClassesAttended: number
    client: { 
      id: string
      firstName: string
      lastName: string
      email: string | null
      phone?: string | null
      healthIssues?: string | null
      classNotes?: string | null
    } 
  }[]
  _count: { bookings: number }
  clientAlertCount: number
  availableSwapTeachers: {
    id: string
    user: { firstName: string; lastName: string }
  }[]
  swapPolicy: {
    requiresApproval: boolean
  }
  latestSwapRequest: {
    id: string
    status: "PENDING" | "APPROVED" | "DECLINED" | "CANCELLED"
    createdAt: string
    toTeacher: {
      id: string
      user: { firstName: string; lastName: string }
    }
    adminNotes?: string | null
  } | null
  teacherInboxEnabled: boolean
  /** Features & rules > Timetable > "Instructors can cancel and move clients" (own classes only). */
  canChangeBookings?: boolean
}

function getBookingStatusLabel(status: BookingStatus) {
  if (status === "COMPLETED") return "Checked in"
  if (status === "NO_SHOW") return "No show"
  return "Confirmed"
}

function getBookingStatusBadgeClass(status: BookingStatus) {
  if (status === "COMPLETED") return "border-emerald-200 bg-emerald-50 text-emerald-700"
  if (status === "NO_SHOW") return "border-red-200 bg-red-50 text-red-700"
  return "border-blue-200 bg-blue-50 text-blue-700"
}

function getClassSessionTimeZone(classSession: Pick<ClassSession, "timezone" | "location">) {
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

export default function TeacherClassDetailPage({
  params,
}: {
  params: Promise<{ classId: string }>
}) {
  const resolvedParams = use(params)
  const [loading, setLoading] = useState(true)
  const [classSession, setClassSession] = useState<ClassSession | null>(null)

  // Message all state
  const [showMessageModal, setShowMessageModal] = useState(false)
  const [messageType, setMessageType] = useState<"email" | "sms">("email")
  const [messageSubject, setMessageSubject] = useState("")
  const [messageBody, setMessageBody] = useState("")
  const [sendingMessage, setSendingMessage] = useState(false)
  const [messageSent, setMessageSent] = useState(false)
  const [showAddBookingModal, setShowAddBookingModal] = useState(false)
  const [addBookingMode, setAddBookingMode] = useState<TeacherAddBookingMode>("existing_external")
  const [clientSearch, setClientSearch] = useState("")
  const [clientResults, setClientResults] = useState<TeacherClientSearchResult[]>([])
  const [selectedClient, setSelectedClient] = useState<TeacherClientSearchResult | null>(null)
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
  const [swapTeacherId, setSwapTeacherId] = useState("")
  const [swapNotes, setSwapNotes] = useState("")
  const [submittingSwap, setSubmittingSwap] = useState(false)
  const [swapFeedback, setSwapFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const [updatingBookingId, setUpdatingBookingId] = useState<string | null>(null)
  const [movingBooking, setMovingBooking] = useState<{ id: string; clientName: string } | null>(null)

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch(`/api/teacher/schedule/${resolvedParams.classId}`, { cache: "no-store" })
      if (res.ok) {
        const data = await res.json()
        setClassSession(data)
      }
    } catch (error) {
      console.error("Failed to fetch class:", error)
    } finally {
      setLoading(false)
    }
  }, [resolvedParams.classId])

  useEffect(() => {
    void fetchData()
  }, [fetchData])

  useEffect(() => {
    if (!showAddBookingModal) return
    if (
      addBookingMode !== "existing_external" &&
      addBookingMode !== "existing_card" &&
      addBookingMode !== "existing_credit" &&
      addBookingMode !== "existing_comp"
    ) return

    const search = clientSearch.trim()
    if (search.length < 2) {
      setClientResults([])
      return
    }

    let cancelled = false
    const timeout = window.setTimeout(async () => {
      setClientSearchLoading(true)
      try {
        const res = await fetch(`/api/teacher/clients/search?search=${encodeURIComponent(search)}`)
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

      const res = await fetch(`/api/teacher/schedule/${classSession.id}/bookings`, {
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
      const res = await fetch('/api/teacher/messages/bulk', {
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

  const handleSwapRequest = async () => {
    if (!classSession || !swapTeacherId) {
      setSwapFeedback({ type: "error", text: "Please select a teacher." })
      return
    }

    setSubmittingSwap(true)
    setSwapFeedback(null)
    try {
      const res = await fetch("/api/teacher/class-swaps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classSessionId: classSession.id,
          toTeacherId: swapTeacherId,
          notes: swapNotes,
        }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Failed to submit class swap")
      }

      setSwapTeacherId("")
      setSwapNotes("")
      setSwapFeedback({
        type: "success",
        text:
          data.mode === "AUTO_APPROVED"
            ? "Swap completed immediately."
            : "Swap request sent for admin approval.",
      })
      await fetchData()
    } catch (error) {
      setSwapFeedback({
        type: "error",
        text: error instanceof Error ? error.message : "Failed to submit class swap",
      })
    } finally {
      setSubmittingSwap(false)
    }
  }

  const handleBookingStatusChange = async (bookingId: string, status: BookingStatus) => {
    if (!classSession) return

    setUpdatingBookingId(bookingId)
    try {
      const res = await fetch(`/api/teacher/schedule/${classSession.id}/bookings/${bookingId}`, {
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
      const res = await fetch(`/api/teacher/schedule/${classSession.id}/bookings/${bookingId}`, {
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
      <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!classSession) {
    return (
      <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8">
        <div className="text-center py-12">
          <p className="text-gray-500 mb-4">Class not found</p>
          <Link href="/teacher/schedule">
            <Button variant="outline">Back to Schedule</Button>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8">
      {/* Message All Modal */}
      {showMessageModal && classSession.canManageClass && classSession.teacherInboxEnabled && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="max-h-[calc(100vh-2rem)] w-full max-w-[560px] overflow-y-auto shadow-xl">
            <CardContent className="p-4 sm:p-6">
              <div className="mb-6 flex items-start justify-between gap-3 sm:items-center">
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
                    <CheckCircle className="h-8 w-8 text-emerald-600" />
                  </div>
                  <h3 className="text-lg font-semibold text-gray-900 mb-2">Messages Sent!</h3>
                  <p className="text-gray-500">
                    Successfully sent to {classSession.bookings.length} client{classSession.bookings.length !== 1 ? 's' : ''}
                  </p>
                </div>
              ) : (
                <>
                  {/* Message Type Toggle */}
                  <div className="mb-4 grid grid-cols-2 gap-2 rounded-lg bg-gray-100 p-1">
                    <button
                      onClick={() => setMessageType("email")}
                      className={`flex items-center justify-center gap-2 rounded-md py-2 transition-colors ${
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
                      className={`flex items-center justify-center gap-2 rounded-md py-2 transition-colors ${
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

                  {/* Shared inbox note */}
                  <div className="p-3 bg-blue-50 rounded-lg mb-4">
                    <p className="text-sm text-blue-700">
                      Messages also show in each client&apos;s shared inbox thread.
                    </p>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Button 
                      variant="outline" 
                      className="w-full flex-1"
                      onClick={() => setShowMessageModal(false)}
                    >
                      Cancel
                    </Button>
                    <Button 
                      className={`w-full flex-1 ${messageType === 'email' ? 'bg-blue-600 hover:bg-blue-700' : 'bg-green-600 hover:bg-green-700'}`}
                      onClick={handleSendMessageToAll}
                      disabled={sendingMessage || !messageBody.trim() || (messageType === "email" && !messageSubject.trim())}
                    >
                      {sendingMessage ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <Send className="h-4 w-4 mr-2" />
                          Send update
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

      {movingBooking && classSession.canManageClass && classSession.canChangeBookings && (
        <MoveBookingDialog
          classId={classSession.id}
          bookingId={movingBooking.id}
          clientName={movingBooking.clientName}
          timeZone={getClassSessionTimeZone(classSession)}
          onClose={() => setMovingBooking(null)}
          onMoved={(message) => {
            setMovingBooking(null)
            void fetchData()
            alert(message)
          }}
        />
      )}

      {showAddBookingModal && classSession.canManageClass && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 p-4">
          <Card className="mx-auto my-4 w-full max-w-[640px] shadow-xl sm:my-8">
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

              <div className="mb-5 grid gap-2 sm:grid-cols-2">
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
                    text: "Debit class credits",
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
                      setPaymentAmount(String((classSession.classType.price || 0) * nextQuantity))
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
                    {addBookingMode === "existing_external" ? (
                      <p className="mt-1 text-xs text-gray-500">
                        Used for paid outside app records.
                      </p>
                    ) : null}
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

              {(addBookingMode === "existing_external" || addBookingMode === "existing_card" || addBookingMode === "guest" || addBookingMode === "create_client") && (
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
        <Link href="/teacher/schedule" className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900 mb-4">
          <ArrowLeft className="h-4 w-4" />
          Back to Schedule
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{classSession.classType.name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-gray-500">
              <Calendar className="h-4 w-4" />
              {formatDateInTimeZone(classSession.startTime, getClassSessionTimeZone(classSession), { 
                weekday: "long",
                month: "long", 
                day: "numeric",
                year: "numeric"
              })}
            </p>
            <p className="mt-1 text-sm text-gray-600">
              Instructor: {classSession.teacher.user.firstName} {classSession.teacher.user.lastName}
            </p>
            {!classSession.canManageClass ? (
              <Badge variant="outline" className="mt-2 border-blue-200 bg-blue-50 text-blue-700">View only</Badge>
            ) : null}
          </div>
          {classSession.canManageClass && classSession.teacherInboxEnabled && classSession.bookings.length > 0 && (
            <Button 
              onClick={openMessageModal}
              className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
            >
              <Send className="h-4 w-4 mr-2" />
              Message All Attendees
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Booked Clients */}
        <div className="lg:col-span-2">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="font-semibold text-gray-900">Booked Clients</h2>
                <div className="flex flex-wrap items-center gap-2">
                  {classSession.canManageClass ? (
                    <Button
                      type="button"
                      size="sm"
                      className="bg-violet-600 hover:bg-violet-700"
                      onClick={openAddBookingModal}
                    >
                      <UserPlus className="mr-1 h-4 w-4" />
                      Add client
                    </Button>
                  ) : null}
                  {classSession.clientAlertCount > 0 && (
                    <Badge variant="destructive" className="w-fit gap-1">
                      <AlertTriangle className="h-3 w-3" />
                      {classSession.clientAlertCount} client alert{classSession.clientAlertCount === 1 ? "" : "s"}
                    </Badge>
                  )}
                  <Badge className="w-fit" variant={classSession._count.bookings >= classSession.capacity ? "destructive" : "secondary"}>
                    {classSession._count.bookings}/{classSession.capacity} spots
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
                    const clientSummary = (
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-violet-100 flex items-center justify-center text-violet-700 text-sm font-medium">
                          {(attendeeName || booking.client.firstName)[0]}{attendeeName ? "" : booking.client.lastName[0]}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium text-gray-900">{attendeeName || accountHolderName}</p>
                            <Badge
                              variant="outline"
                              className={booking.priorClassesAttended === 0 ? "border-violet-200 bg-violet-50 text-violet-700" : "border-gray-200 bg-white text-gray-600"}
                            >
                              {booking.priorClassesAttended === 0
                                ? "First class"
                                : `${booking.priorClassesAttended} prior class${booking.priorClassesAttended === 1 ? "" : "es"}`}
                            </Badge>
                          </div>
                          {attendeeName ? <p className="text-xs text-gray-500">Booked by {accountHolderName}</p> : null}
                          {classSession.teacherInboxEnabled && booking.client.email && (
                            <p className="text-sm text-gray-500">{booking.client.email}</p>
                          )}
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
                    )

                    return (
                    <div key={booking.id} className="flex flex-col gap-3 rounded-lg bg-gray-50 p-3 transition-colors hover:bg-gray-100 sm:flex-row sm:items-center sm:justify-between">
                      {classSession.canManageClass ? (
                        <Link href={`/teacher/clients/${booking.client.id}`} className="min-w-0 flex-1">{clientSummary}</Link>
                      ) : (
                        <div className="min-w-0 flex-1">{clientSummary}</div>
                      )}
                      <div className="flex flex-col gap-2 sm:items-end">
                        {booking.client.phone ? (
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            {phoneLinkTarget(booking.client.phone) ? (
                              <>
                                <a
                                  href={`tel:${phoneLinkTarget(booking.client.phone)}`}
                                  className="inline-flex items-center gap-1 font-medium text-violet-700 hover:underline"
                                  aria-label={`Call ${attendeeName || accountHolderName}`}
                                >
                                  <Phone className="h-3.5 w-3.5" />
                                  {booking.client.phone}
                                </a>
                                <a
                                  href={`sms:${phoneLinkTarget(booking.client.phone)}`}
                                  className="text-xs text-gray-500 hover:underline"
                                  aria-label={`Text ${attendeeName || accountHolderName}`}
                                >
                                  Text
                                </a>
                              </>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-gray-600">
                                <Phone className="h-3.5 w-3.5" />
                                {booking.client.phone}
                              </span>
                            )}
                          </div>
                        ) : null}
                        <Badge variant="outline" className={`w-fit ${getBookingStatusBadgeClass(booking.status)}`}>
                          {getBookingStatusLabel(booking.status)}
                        </Badge>
                        {classSession.canManageClass ? <div className="flex flex-wrap gap-2">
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
                          {classSession.canChangeBookings && booking.status === "CONFIRMED" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={updatingBookingId === booking.id}
                              onClick={() => setMovingBooking({ id: booking.id, clientName: attendeeName || accountHolderName })}
                            >
                              <ArrowRightLeft className="h-4 w-4 mr-1" />
                              Move
                            </Button>
                          ) : null}
                          {classSession.canChangeBookings ? (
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
                          ) : null}
                        </div> : null}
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
        </div>

        {/* Class Summary */}
        <div className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <h3 className="font-semibold text-gray-900 mb-4">Class Details</h3>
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
                      classSession._count.bookings >= classSession.capacity ? 'text-red-600' : 'text-gray-900'
                    }`}>
                      {classSession._count.bookings} / {classSession.capacity}
                      {classSession._count.bookings >= classSession.capacity && " (Full)"}
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Quick Actions */}
          {classSession.canManageClass && classSession.bookings.length > 0 && (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h3 className="font-semibold text-gray-900 mb-4">Quick Actions</h3>
                <div className="space-y-2">
                  <Button 
                    variant="outline" 
                    className="w-full justify-start"
                    onClick={openMessageModal}
                  >
                    <Mail className="h-4 w-4 mr-2 text-blue-600" />
                    Email All ({classSession.bookings.length})
                  </Button>
                  <Button 
                    variant="outline" 
                    className="w-full justify-start"
                    onClick={() => {
                      setMessageType("sms")
                      openMessageModal()
                    }}
                  >
                    <MessageSquare className="h-4 w-4 mr-2 text-green-600" />
                    SMS All ({classSession.bookings.filter(b => b.client.phone).length})
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {classSession.canManageClass ? <Card className="border-0 shadow-sm">
            <CardContent className="p-6 space-y-4">
              <div>
                <h3 className="font-semibold text-gray-900">Swap This Class</h3>
                <p className="mt-1 text-xs text-gray-500">
                  {classSession.swapPolicy.requiresApproval
                    ? "Owner approval is required before the teacher change is applied."
                    : "Owner approval is off. This swap will apply immediately."}
                </p>
              </div>

              {classSession.latestSwapRequest && (
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
                  <p className="font-medium text-gray-900">
                    Latest request: {classSession.latestSwapRequest.status}
                  </p>
                  <p className="text-gray-600">
                    To {classSession.latestSwapRequest.toTeacher.user.firstName}{" "}
                    {classSession.latestSwapRequest.toTeacher.user.lastName}
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="swapTeacher">Swap to</Label>
                <select
                  id="swapTeacher"
                  value={swapTeacherId}
                  onChange={(event) => setSwapTeacherId(event.target.value)}
                  className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm"
                >
                  <option value="">Select teacher</option>
                  {classSession.availableSwapTeachers.map((teacher) => (
                    <option key={teacher.id} value={teacher.id}>
                      {teacher.user.firstName} {teacher.user.lastName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="swapNotes">Reason (optional)</Label>
                <Textarea
                  id="swapNotes"
                  value={swapNotes}
                  onChange={(event) => setSwapNotes(event.target.value)}
                  rows={3}
                  placeholder="Add context for this swap request."
                />
              </div>

              {swapFeedback && (
                <p className={`text-sm ${swapFeedback.type === "success" ? "text-emerald-600" : "text-red-600"}`}>
                  {swapFeedback.text}
                </p>
              )}

              <Button
                onClick={handleSwapRequest}
                disabled={submittingSwap || !swapTeacherId}
                className="w-full bg-violet-600 hover:bg-violet-700"
              >
                {submittingSwap ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Submit Swap"
                )}
              </Button>
            </CardContent>
          </Card> : null}
        </div>
      </div>
    </div>
  )
}
