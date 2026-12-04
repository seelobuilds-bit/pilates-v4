"use client"

import { useState, useEffect, useCallback, use, useRef } from "react"
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ClientHealthNotesCard } from "@/components/clients/client-health-notes-card"
import { ClientStorePurchasePanel } from "@/components/clients/client-store-purchase-panel"
import { ClientFormsPanel } from "@/components/clients/client-forms-panel"
import {
  ClientNotesPanel,
  type ClientLegacyNoteRecord,
  type ClientNoteRecord,
} from "@/components/clients/client-notes-panel"
import {
  ArrowLeft,
  Mail,
  MessageSquare,
  Phone,
  User,
  Calendar,
  Clock,
  Send,
  Loader2,
  UserPlus,
  CreditCard,
  Banknote,
  Gift,
  X,
} from "lucide-react"
import type { ClientCreditSnapshot } from "@/lib/client-credit-snapshot"
import { phoneLinkTarget } from "@/lib/teacher-client-contact"
import { describeStatus, friendlyErrorMessage } from "@/lib/plain-words"
import { formatLocalDate, formatLocalDateTime } from "@/lib/date-locale"

const MANUAL_PAYMENT_CURRENCIES = ["gbp", "eur", "usd"]
type TeacherProfileBookingMode = "existing_external" | "existing_card" | "existing_credit" | "existing_comp"

interface ClientDetail {
  id: string
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  healthIssues: string | null
  classNotes: string | null
  staffNotes: string | null
  credits: number
  creditSnapshot: ClientCreditSnapshot
  createdAt: string
  bookingsCount: number
  lastBooking: string | null
  upcomingBookings: {
    id: string
    date: string
    className: string
  }[]
  bookingPlans: {
    id: string
    kind: string
    status: string
    title: string
    autoRenew: boolean
    pricePerCycle: number | null
    currency: string
    nextChargeAt: string | null
    cancelledAt: string | null
    locationName: string | null
  }[]
}

interface Message {
  id: string
  channel: "CHAT" | "EMAIL" | "SMS"
  direction: "INBOUND" | "OUTBOUND"
  subject: string | null
  body: string
  fromName: string | null
  createdAt: string
  sentBy?: {
    firstName: string
    lastName: string
    role: string
  } | null
}

interface UpcomingTeacherClassOption {
  id: string
  startTime: string
  endTime: string
  capacity: number
  classType: { id: string; name: string; price: number }
  location: { id: string; name: string }
  _count: { bookings: number }
}

export default function TeacherClientDetailPage({ params }: { params: Promise<{ clientId: string }> }) {
  const { clientId } = use(params)
  
  const [client, setClient] = useState<ClientDetail | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [notes, setNotes] = useState<ClientNoteRecord[]>([])
  const [legacyStaffNotes, setLegacyStaffNotes] = useState<string | null>(null)
  const [teacherInboxEnabled, setTeacherInboxEnabled] = useState(true)
  const [formsEnabled, setFormsEnabled] = useState(true)
  const [storeEnabled, setStoreEnabled] = useState(true)
  const [loading, setLoading] = useState(true)
  const [updatingCredits, setUpdatingCredits] = useState(false)
  const [creditAdjustAmount, setCreditAdjustAmount] = useState("1")
  const [creditAdjustLocationId, setCreditAdjustLocationId] = useState("")
  const [savingHealthNotes, setSavingHealthNotes] = useState(false)
  const [showBookClientModal, setShowBookClientModal] = useState(false)
  const [profileBookingMode, setProfileBookingMode] = useState<TeacherProfileBookingMode>("existing_external")
  const [upcomingClasses, setUpcomingClasses] = useState<UpcomingTeacherClassOption[]>([])
  const [selectedClassSessionId, setSelectedClassSessionId] = useState("")
  const [profileBookingAmount, setProfileBookingAmount] = useState("")
  const [profileBookingSlotQuantity, setProfileBookingSlotQuantity] = useState("1")
  const [profileBookingCurrency, setProfileBookingCurrency] = useState("gbp")
  const [loadingUpcomingClasses, setLoadingUpcomingClasses] = useState(false)
  const [profileBookingSubmitting, setProfileBookingSubmitting] = useState(false)
  const [profileBookingError, setProfileBookingError] = useState<string | null>(null)
  const [cancellingPlanId, setCancellingPlanId] = useState<string | null>(null)
  
  // Message compose
  const [messageType, setMessageType] = useState<"chat" | "email" | "sms">("chat")
  const [emailSubject, setEmailSubject] = useState("")
  const [messageBody, setMessageBody] = useState("")
  const [sending, setSending] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const fetchClient = useCallback(async () => {
    try {
      const [res, moduleRes] = await Promise.all([
        fetch(`/api/teacher/clients/${clientId}`),
        fetch("/api/studio/module-access"),
      ])

      if (res.ok) {
        const data = await res.json()
        setClient(data.client)
        setCreditAdjustLocationId((current) => {
          const snapshot = data.client?.creditSnapshot as ClientCreditSnapshot | undefined
          if (!snapshot?.locationScoped) return ""
          if (snapshot.locations.some((location) => location.locationId === current)) return current
          return snapshot.locations[0]?.locationId || ""
        })
        setMessages(data.messages || [])
        setNotes(data.notes || [])
        setLegacyStaffNotes(typeof data.legacyStaffNotes === "string" ? data.legacyStaffNotes : null)
        setTeacherInboxEnabled(data.teacherInboxEnabled !== false)
      }
      if (moduleRes.ok) {
        const moduleData = await moduleRes.json()
        setFormsEnabled(moduleData?.formsEnabled !== false)
        setStoreEnabled(moduleData?.storeEnabled !== false)
      }
    } catch (error) {
      console.error("Failed to fetch client:", error)
    } finally {
      setLoading(false)
    }
  }, [clientId])

  useEffect(() => {
    fetchClient()
  }, [fetchClient])

  useEffect(() => {
    // Scroll to bottom of messages
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

  const sendMessage = async () => {
    if (!messageBody.trim()) return
    if (messageType === "email" && !emailSubject.trim()) return

    setSending(true)
    try {
      const res = await fetch("/api/teacher/communicate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: messageType,
          clientId,
          subject: emailSubject,
          message: messageBody
        })
      })

      if (res.ok) {
        setEmailSubject("")
        setMessageBody("")
        fetchClient() // Refresh to get new message
      }
    } catch (error) {
      console.error("Failed to send message:", error)
    } finally {
      setSending(false)
    }
  }

  const adjustCredits = async (delta: number) => {
    if (client?.creditSnapshot.locationScoped && !creditAdjustLocationId) return
    setUpdatingCredits(true)
    try {
      const res = await fetch(`/api/teacher/clients/${clientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          creditDelta: delta,
          operationId: crypto.randomUUID(),
          ...(client?.creditSnapshot.locationScoped
            ? { locationId: creditAdjustLocationId }
            : {}),
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || "Failed to update credits")
      }

      await fetchClient()
    } catch (error) {
      console.error("Failed to adjust credits:", error)
      window.alert(friendlyErrorMessage(error, "Failed to update credits"))
    } finally {
      setUpdatingCredits(false)
    }
  }

  const saveHealthNotes = async (nextHealthNotes: string) => {
    setSavingHealthNotes(true)
    try {
      const res = await fetch(`/api/teacher/clients/${clientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          healthIssues: nextHealthNotes,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || "Failed to update health notes")
      }

      const data = await res.json()
      setClient((prev) =>
        prev
          ? {
              ...prev,
              healthIssues: data.healthIssues,
            }
          : prev
      )
    } catch (error) {
      console.error("Failed to update health notes:", error)
    } finally {
      setSavingHealthNotes(false)
    }
  }

  const legacyNotes: ClientLegacyNoteRecord[] = [
    client?.classNotes?.trim()
      ? {
          label: "Client note for teachers",
          content: client.classNotes.trim(),
          editField: "classNotes",
        }
      : null,
    legacyStaffNotes?.trim()
      ? {
          label: "Imported team note",
          content: legacyStaffNotes.trim(),
        }
      : null,
  ].filter((note): note is ClientLegacyNoteRecord => note !== null)

  const selectedUpcomingClass = upcomingClasses.find((classOption) => classOption.id === selectedClassSessionId) || null

  function formatPlanPrice(plan: NonNullable<ClientDetail["bookingPlans"]>[number]) {
    if (plan.pricePerCycle === null) return "Included"
    return `${(plan.currency || "usd").toUpperCase()} ${plan.pricePerCycle.toFixed(2)}`
  }

  async function cancelBookingPlan(plan: NonNullable<ClientDetail["bookingPlans"]>[number]) {
    if (!client || !plan.autoRenew || plan.status === "cancelled") return

    const label = plan.kind === "MEMBERSHIP" ? "membership rebilling" : "class pack auto-renew"
    if (!confirm(`Cancel ${label} for ${client.firstName} ${client.lastName}? Current usable credits stay on the profile.`)) {
      return
    }

    setCancellingPlanId(plan.id)
    try {
      const res = await fetch(`/api/studio/clients/${clientId}/booking-plans/${plan.id}/cancel`, {
        method: "POST",
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to cancel plan")
      }
      await fetchClient()
    } catch (error) {
      console.error("Failed to cancel booking plan:", error)
      alert(friendlyErrorMessage(error, "Failed to cancel plan"))
    } finally {
      setCancellingPlanId(null)
    }
  }

  async function openBookClientModal() {
    setShowBookClientModal(true)
    setProfileBookingError(null)
    setProfileBookingMode("existing_credit")
    setProfileBookingSlotQuantity("1")
    setProfileBookingCurrency("gbp")
    setLoadingUpcomingClasses(true)
    try {
      const start = new Date()
      const end = new Date()
      end.setDate(end.getDate() + 60)
      const res = await fetch(
        `/api/teacher/schedule?start=${start.toISOString().slice(0, 10)}&end=${end.toISOString().slice(0, 10)}`
      )
      const data = await res.json().catch(() => [])
      const classes = Array.isArray(data) ? data : []
      setUpcomingClasses(classes)
      const firstClass = classes[0] as UpcomingTeacherClassOption | undefined
      setSelectedClassSessionId(firstClass?.id || "")
      setProfileBookingAmount(firstClass?.classType?.price ? String(firstClass.classType.price) : "0")
    } catch (error) {
      console.error("Failed to fetch upcoming classes:", error)
      setUpcomingClasses([])
      setProfileBookingError("Could not load upcoming classes")
    } finally {
      setLoadingUpcomingClasses(false)
    }
  }

  function closeBookClientModal() {
    if (profileBookingSubmitting) return
    setShowBookClientModal(false)
  }

  async function handleProfileBookingSubmit() {
    if (!selectedClassSessionId) {
      setProfileBookingError("Select a class")
      return
    }

    setProfileBookingSubmitting(true)
    setProfileBookingError(null)

    try {
      const res = await fetch(`/api/teacher/clients/${clientId}/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classSessionId: selectedClassSessionId,
          mode: profileBookingMode,
          amount: Number(profileBookingAmount || selectedUpcomingClass?.classType.price || 0),
          currency: profileBookingCurrency,
          quantity: Math.max(1, parseInt(profileBookingSlotQuantity, 10) || 1),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Failed to book client")
      }

      setShowBookClientModal(false)
      await fetchClient()
    } catch (error) {
      setProfileBookingError(friendlyErrorMessage(error, "Failed to book client"))
    } finally {
      setProfileBookingSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="h-full min-h-0 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!client) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
        <p>Client not found or you don&apos;t have access.</p>
        <Link href="/teacher/clients">
          <Button variant="outline" className="mt-4">Back to Clients</Button>
        </Link>
      </div>
    )
  }

  const selectedLocationCredits = client.creditSnapshot.locationScoped
    ? client.creditSnapshot.locations.find(
        (location) => location.locationId === creditAdjustLocationId
      )?.usableCredits || 0
    : client.creditSnapshot.totalUsableCredits
  const creditAdjustmentUnavailable =
    updatingCredits ||
    (client.creditSnapshot.locationScoped && !creditAdjustLocationId)

  return (
    <div className="h-full min-h-0 flex flex-col">
      {showBookClientModal && client && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 p-4">
          <Card className="mx-auto my-4 w-full max-w-[680px] shadow-xl sm:my-8">
            <CardContent className="p-4 sm:p-6">
              <div className="mb-5 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
                    <UserPlus className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-gray-900">Book Client Into Class</h2>
                    <p className="text-sm text-gray-500">
                      {client.firstName} {client.lastName}
                    </p>
                  </div>
                </div>
                <Button variant="ghost" size="sm" onClick={closeBookClientModal} disabled={profileBookingSubmitting}>
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="mb-4">
                <Label>Class</Label>
                {loadingUpcomingClasses ? (
                  <div className="mt-1 flex items-center gap-2 rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading upcoming classes...
                  </div>
                ) : (
                  <Select
                    value={selectedClassSessionId}
                    onValueChange={(value) => {
                      setSelectedClassSessionId(value)
                      const nextClass = upcomingClasses.find((classOption) => classOption.id === value)
                      const nextQuantity = Math.max(1, parseInt(profileBookingSlotQuantity, 10) || 1)
                      setProfileBookingAmount(nextClass?.classType.price ? String(nextClass.classType.price * nextQuantity) : "0")
                    }}
                  >
                    <SelectTrigger className="mt-1">
                      <SelectValue placeholder="Select an upcoming class" />
                    </SelectTrigger>
                    <SelectContent>
                      {upcomingClasses.map((classOption) => (
                        <SelectItem key={classOption.id} value={classOption.id}>
                          {formatLocalDate(new Date(classOption.startTime))}{" "}
                          {new Date(classOption.startTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          {" - "}
                          {classOption.classType.name} at {classOption.location.name}
                          {" ("}
                          {classOption._count.bookings}/{classOption.capacity}
                          {")"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              <div className="mb-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Slots to book</Label>
                  <Input
                    type="number"
                    min="1"
                    max={selectedUpcomingClass ? Math.max(1, selectedUpcomingClass.capacity - selectedUpcomingClass._count.bookings) : 20}
                    value={profileBookingSlotQuantity}
                    onChange={(event) => {
                      const nextQuantity = Math.max(1, parseInt(event.target.value, 10) || 1)
                      setProfileBookingSlotQuantity(String(nextQuantity))
                      setProfileBookingAmount(String((selectedUpcomingClass?.classType.price || 0) * nextQuantity))
                    }}
                    className="mt-1"
                  />
                  {selectedUpcomingClass ? (
                    <p className="mt-1 text-xs text-gray-500">
                      {Math.max(0, selectedUpcomingClass.capacity - selectedUpcomingClass._count.bookings)} spot{Math.max(0, selectedUpcomingClass.capacity - selectedUpcomingClass._count.bookings) === 1 ? "" : "s"} available
                    </p>
                  ) : null}
                </div>
                <div>
                  <Label>Currency</Label>
                  <Select value={profileBookingCurrency} onValueChange={setProfileBookingCurrency}>
                    <SelectTrigger className="mt-1">
                      <SelectValue placeholder="Currency" />
                    </SelectTrigger>
                    <SelectContent>
                      {MANUAL_PAYMENT_CURRENCIES.map((currencyOption) => (
                        <SelectItem key={currencyOption} value={currencyOption}>
                          {currencyOption.toUpperCase()}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="mt-1 text-xs text-gray-500">
                    Paid outside app records use this currency. Saved-card charges use the class account.
                  </p>
                </div>
              </div>

              <div className="mb-4 grid gap-2 sm:grid-cols-2">
                {[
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
                    icon: UserPlus,
                  },
                  {
                    mode: "existing_external" as const,
                    title: "Paid outside app",
                    text: "Record external payment",
                    icon: Banknote,
                  },
                  {
                    mode: "existing_card" as const,
                    title: "Charge saved card",
                    text: "Use the saved Stripe card",
                    icon: CreditCard,
                  },
                ].map((option) => {
                  const Icon = option.icon
                  const isSelected = profileBookingMode === option.mode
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
                        setProfileBookingMode(option.mode)
                        setProfileBookingError(null)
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

              {(profileBookingMode === "existing_external" || profileBookingMode === "existing_card") && (
                <div className="mb-4">
                  <Label>{profileBookingMode === "existing_card" ? "Amount to charge" : "Amount paid outside app"}</Label>
                  <div className="mt-1 flex overflow-hidden rounded-md border border-input bg-white focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
                    <div className="flex min-w-[76px] items-center justify-center border-r bg-gray-50 px-3 text-sm font-semibold uppercase text-gray-600">
                      {profileBookingCurrency}
                    </div>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={profileBookingAmount}
                      onChange={(event) => setProfileBookingAmount(event.target.value)}
                      className="mt-0 border-0 focus-visible:ring-0 focus-visible:ring-offset-0"
                    />
                  </div>
                </div>
              )}

              {profileBookingError ? (
                <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  {profileBookingError}
                </div>
              ) : null}

              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="outline" className="w-full flex-1" onClick={closeBookClientModal} disabled={profileBookingSubmitting}>
                  Cancel
                </Button>
                <Button
                  className="w-full flex-1 bg-violet-600 hover:bg-violet-700"
                  onClick={handleProfileBookingSubmit}
                  disabled={profileBookingSubmitting || loadingUpcomingClasses || !selectedClassSessionId}
                >
                  {profileBookingSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <UserPlus className="mr-2 h-4 w-4" />
                      Book client
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Header */}
      <div className="p-4 sm:p-6 bg-white border-b">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <Link href="/teacher/clients">
            <Button variant="ghost" size="icon">
              <ArrowLeft className="h-5 w-5" />
            </Button>
          </Link>
          <div className="w-12 h-12 bg-violet-100 rounded-full flex items-center justify-center text-lg font-medium text-violet-700">
            {client.firstName[0]}{client.lastName[0]}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg sm:text-xl font-bold text-gray-900 truncate">{client.firstName} {client.lastName}</h1>
            <div className="mt-1 flex flex-col gap-1 text-sm text-gray-500 sm:flex-row sm:items-center sm:gap-4">
              {teacherInboxEnabled && client.email && (
              <span className="flex items-center gap-1 min-w-0">
                <Mail className="h-4 w-4" />
                <span className="truncate">{client.email}</span>
              </span>
              )}
              {client.phone && (
                <span className="flex items-center gap-1">
                  <Phone className="h-4 w-4" />
                  {phoneLinkTarget(client.phone) ? (
                    <a href={`tel:${phoneLinkTarget(client.phone)}`} className="text-violet-700 hover:underline">
                      {client.phone}
                    </a>
                  ) : (
                    client.phone
                  )}
                </span>
              )}
            </div>
          </div>
          <div className="ml-auto text-right">
            <p className="text-2xl font-bold text-violet-600">{client.bookingsCount}</p>
            <p className="text-sm text-gray-500">classes with you</p>
          </div>
          <Button
            size="sm"
            className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
            onClick={() => void openBookClientModal()}
          >
            <UserPlus className="mr-2 h-4 w-4" />
            Book Into Class
          </Button>
        </div>
      </div>

      {/* Content */}
      <div className={`flex-1 ${teacherInboxEnabled ? "flex overflow-hidden" : "overflow-y-auto bg-gray-50"}`}>
        {/* Left - Conversation */}
        {teacherInboxEnabled && (
        <div className="flex-1 flex flex-col bg-gray-50">
          {/* Mobile client snapshot */}
          <div className="lg:hidden p-4 bg-white border-b">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                <div>
                  <p className="text-gray-500">Credits</p>
                  <p className="font-medium text-gray-900">{client.creditSnapshot.totalUsableCredits}</p>
                  {client.creditSnapshot.locationScoped ? (
                    <div className="mt-1 space-y-0.5 text-xs text-gray-500">
                      {client.creditSnapshot.locations.map((location) => (
                        <p key={location.locationId}>{location.locationName}: {location.usableCredits}</p>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div>
                  <p className="text-gray-500">Member since</p>
                  <p className="font-medium text-gray-900">{formatLocalDate(new Date(client.createdAt))}</p>
                </div>
              {client.lastBooking && (
                <div>
                  <p className="text-gray-500">Last class</p>
                  <p className="font-medium text-gray-900">{formatLocalDate(new Date(client.lastBooking))}</p>
                </div>
              )}
            </div>
            {client.healthIssues?.trim() && (
              <div className="mt-3 space-y-2">
                <p className="rounded-md bg-red-50 px-2 py-1 text-xs text-red-700">
                  <span className="font-semibold">Health:</span> {client.healthIssues}
                </p>
              </div>
            )}
            <div className="mt-3 flex flex-col items-center gap-3">
              {client.creditSnapshot.locationScoped ? (
                <div className="w-full max-w-[240px]">
                  <Label htmlFor="teacherCreditLocationMobile" className="text-xs text-gray-500">Credit location</Label>
                  <Select value={creditAdjustLocationId} onValueChange={setCreditAdjustLocationId}>
                    <SelectTrigger id="teacherCreditLocationMobile" className="mt-1 h-9">
                      <SelectValue placeholder="Select location" />
                    </SelectTrigger>
                    <SelectContent>
                      {client.creditSnapshot.locations.map((location) => (
                        <SelectItem key={location.locationId} value={location.locationId}>
                          {location.locationName} ({location.usableCredits})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <div className="w-full max-w-[180px]">
                <Label htmlFor="teacherCreditAdjustMobile" className="text-xs text-gray-500">Adjust credits by</Label>
                <Input
                  id="teacherCreditAdjustMobile"
                  type="number"
                  min="1"
                  value={creditAdjustAmount}
                  onChange={(e) => setCreditAdjustAmount(e.target.value)}
                  className="mt-1 h-9 text-center"
                />
              </div>
              <div className="flex w-full justify-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={creditAdjustmentUnavailable}
                onClick={() => void adjustCredits(Math.max(1, parseInt(creditAdjustAmount, 10) || 1))}
              >
                Add
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={creditAdjustmentUnavailable || selectedLocationCredits <= 0}
                onClick={() => void adjustCredits(-Math.max(1, parseInt(creditAdjustAmount, 10) || 1))}
              >
                Remove
              </Button>
              </div>
            </div>
            <div className="mt-3">
              <ClientNotesPanel
                endpointBase={`/api/teacher/clients/${clientId}`}
                notes={notes}
                legacyNotes={legacyNotes}
                placeholder="Shared notes for teachers and studio admins"
              />
            </div>
          </div>

          <>
          {/* Message Type Toggle */}
          <div className="p-4 bg-white border-b flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
            <span className="text-sm font-medium text-gray-700">Send via:</span>
            <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto">
              <Button
                size="sm"
                variant={messageType === "chat" ? "default" : "outline"}
                onClick={() => setMessageType("chat")}
                className={messageType === "chat" ? "bg-violet-600 hover:bg-violet-700" : ""}
              >
                <MessageSquare className="h-4 w-4 mr-1" />
                Chat
              </Button>
              <Button
                size="sm"
                variant={messageType === "email" ? "default" : "outline"}
                onClick={() => setMessageType("email")}
                className={messageType === "email" ? "bg-emerald-600 hover:bg-emerald-700" : ""}
              >
                <Mail className="h-4 w-4 mr-1" />
                Email
              </Button>
              <Button
                size="sm"
                variant={messageType === "sms" ? "default" : "outline"}
                onClick={() => setMessageType("sms")}
                disabled={!client.phone}
                className={messageType === "sms" ? "bg-blue-600 hover:bg-blue-700" : ""}
              >
                <MessageSquare className="h-4 w-4 mr-1" />
                SMS
              </Button>
            </div>
            {!client.phone && (
              <span className="text-xs text-gray-400">(No phone number)</span>
            )}
          </div>

          {/* Messages Thread */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 ? (
              <div className="text-center py-12 text-gray-500">
                <MessageSquare className="h-12 w-12 mx-auto mb-3 opacity-30" />
                <p>No messages yet</p>
                <p className="text-sm">Start the conversation below</p>
              </div>
            ) : (
              <>
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex ${msg.direction === "OUTBOUND" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[85%] sm:max-w-[70%] rounded-2xl px-4 py-3 ${
                        msg.direction === "OUTBOUND"
                          ? msg.channel === "EMAIL"
                            ? "bg-emerald-600 text-white rounded-br-md"
                            : msg.channel === "SMS"
                              ? "bg-blue-600 text-white rounded-br-md"
                              : "bg-violet-600 text-white rounded-br-md"
                          : "bg-white shadow-sm rounded-bl-md"
                      }`}
                    >
                      {/* Channel Badge & Sender */}
                      <div className={`flex items-center gap-2 mb-1 text-xs ${
                        msg.direction === "OUTBOUND" ? "text-white/70" : "text-gray-500"
                      }`}>
                        <Badge variant="outline" className={`text-xs ${
                          msg.direction === "OUTBOUND" ? "border-white/30 text-white/80" : ""
                        }`}>
                          {msg.channel === "EMAIL" ? (
                            <><Mail className="h-3 w-3 mr-1" /> Email</>
                          ) : msg.channel === "SMS" ? (
                            <><MessageSquare className="h-3 w-3 mr-1" /> SMS</>
                          ) : (
                            <><MessageSquare className="h-3 w-3 mr-1" /> Chat</>
                          )}
                        </Badge>
                        {msg.sentBy && (
                          <span>
                            by {msg.sentBy.firstName} {msg.sentBy.lastName}
                            {msg.sentBy.role !== "TEACHER" && (
                              <span className="opacity-70"> ({msg.sentBy.role})</span>
                            )}
                          </span>
                        )}
                      </div>
                      
                      {/* Subject for emails */}
                      {msg.channel === "EMAIL" && msg.subject && (
                        <p className={`font-medium text-sm mb-1 ${
                          msg.direction === "OUTBOUND" ? "text-white" : "text-gray-900"
                        }`}>
                          {msg.subject}
                        </p>
                      )}
                      
                      {/* Body */}
                      <p className="text-sm whitespace-pre-wrap">{msg.body}</p>
                      
                      {/* Timestamp */}
                      <p className={`text-xs mt-2 ${
                        msg.direction === "OUTBOUND" ? "text-white/60" : "text-gray-400"
                      }`}>
                        {formatLocalDateTime(new Date(msg.createdAt))}
                      </p>
                    </div>
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </>
            )}
          </div>

          {/* Compose */}
          <div className="p-4 pb-24 lg:pb-4 lg:pr-24 bg-white border-t space-y-3">
            {messageType === "email" && (
              <Input
                placeholder="Subject"
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
              />
            )}
            <div className="flex items-end gap-3">
              <Textarea
                placeholder={
                  messageType === "chat"
                    ? "Write a chat message..."
                    : messageType === "email"
                      ? "Write your email..."
                      : "Write your SMS..."
                }
                value={messageBody}
                onChange={(e) => setMessageBody(e.target.value)}
                rows={3}
                className="flex-1 resize-none"
              />
              <Button
                onClick={sendMessage}
                disabled={sending || !messageBody.trim() || (messageType === "email" && !emailSubject.trim())}
                className={`shrink-0 ${
                  messageType === "chat"
                    ? "bg-violet-600 hover:bg-violet-700"
                    : messageType === "email"
                      ? "bg-emerald-600 hover:bg-emerald-700"
                      : "bg-blue-600 hover:bg-blue-700"
                }`}
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </div>
            <p className="text-xs text-gray-400">
              {messageType === "chat"
                ? "Chat stays inside the shared inbox thread. Email and SMS also appear here after sending."
                : "All messages are shared - HQ and other teachers can see this conversation"}
            </p>
          </div>
          </>
        </div>
        )}

        {/* Right - Client Info */}
        <div className={teacherInboxEnabled ? "hidden lg:block w-80 border-l bg-white overflow-y-auto" : "w-full overflow-y-auto bg-gray-50"}>
          <div className={teacherInboxEnabled ? "p-4 space-y-4" : "mx-auto grid max-w-6xl gap-4 p-4 sm:p-6 lg:grid-cols-2 xl:grid-cols-3"}>
            {/* Client Info */}
            <Card className={`border-0 shadow-sm ${teacherInboxEnabled ? "" : "xl:col-span-2"}`}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <User className="h-4 w-4" />
                  Client Info
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {teacherInboxEnabled && client.email && (
                  <div>
                    <Label className="text-xs text-gray-500">Email</Label>
                    <p>{client.email}</p>
                  </div>
                )}
                {client.phone && (
                  <div>
                    <Label className="text-xs text-gray-500">Phone</Label>
                    <p>{client.phone}</p>
                  </div>
                )}
                <div>
                  <Label className="text-xs text-gray-500">Member Since</Label>
                  <p>{formatLocalDate(new Date(client.createdAt))}</p>
                </div>
                <div>
                  <Label className="text-xs text-gray-500">Credits</Label>
                  <p>{client.creditSnapshot.totalUsableCredits}</p>
                  {client.creditSnapshot.locationScoped ? (
                    <div className="mt-1 space-y-0.5 text-xs text-gray-500">
                      {client.creditSnapshot.locations.map((location) => (
                        <p key={location.locationId}>{location.locationName}: {location.usableCredits}</p>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="space-y-3 pt-2">
                  {client.creditSnapshot.locationScoped ? (
                    <div>
                      <Label htmlFor="teacherCreditLocationDesktop" className="text-xs text-gray-500">Credit location</Label>
                      <Select value={creditAdjustLocationId} onValueChange={setCreditAdjustLocationId}>
                        <SelectTrigger id="teacherCreditLocationDesktop" className="mt-1">
                          <SelectValue placeholder="Select location" />
                        </SelectTrigger>
                        <SelectContent>
                          {client.creditSnapshot.locations.map((location) => (
                            <SelectItem key={location.locationId} value={location.locationId}>
                              {location.locationName} ({location.usableCredits})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}
                  <div>
                    <Label htmlFor="teacherCreditAdjustDesktop" className="text-xs text-gray-500">Adjust credits by</Label>
                    <Input
                      id="teacherCreditAdjustDesktop"
                      type="number"
                      min="1"
                      value={creditAdjustAmount}
                      onChange={(e) => setCreditAdjustAmount(e.target.value)}
                      className="mt-1 text-center"
                    />
                  </div>
                  <div className="flex justify-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      disabled={creditAdjustmentUnavailable}
                      onClick={() => void adjustCredits(Math.max(1, parseInt(creditAdjustAmount, 10) || 1))}
                    >
                      Add
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      disabled={creditAdjustmentUnavailable || selectedLocationCredits <= 0}
                      onClick={() => void adjustCredits(-Math.max(1, parseInt(creditAdjustAmount, 10) || 1))}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            {client.bookingPlans?.length > 0 ? (
              <Card className="border-0 shadow-sm">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <CreditCard className="h-4 w-4" />
                    Memberships & Packs
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {client.bookingPlans.slice(0, 4).map((plan) => (
                    <div key={plan.id} className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-gray-900">{plan.title}</p>
                          <p className="text-xs text-gray-500">
                            {plan.kind === "MEMBERSHIP" ? "Membership" : "Class pack"} • {plan.autoRenew ? "Auto-renews" : "Manual"}
                          </p>
                          {plan.locationName ? <p className="text-xs text-gray-500">{plan.locationName}</p> : null}
                        </div>
                        <Badge variant={plan.status === "active" ? "success" : "secondary"}>{describeStatus("membership", plan.status)}</Badge>
                      </div>
                      <div className="mt-2 grid gap-2 text-xs text-gray-600">
                        <div className="flex justify-between gap-2">
                          <span>Price</span>
                          <span className="font-medium text-gray-900">{formatPlanPrice(plan)}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>{plan.kind === "MEMBERSHIP" ? "Next rebill" : "Next charge"}</span>
                          <span className="font-medium text-gray-900">
                            {!plan.autoRenew
                              ? "Not renewing"
                              : plan.nextChargeAt
                                ? formatLocalDate(new Date(plan.nextChargeAt))
                                : "Not scheduled"}
                          </span>
                        </div>
                      </div>
                      {plan.cancelledAt ? (
                        <p className="mt-2 text-xs text-gray-500">Cancelled {formatLocalDateTime(new Date(plan.cancelledAt))}</p>
                      ) : null}
                      {plan.autoRenew && plan.status !== "cancelled" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="mt-3 w-full border-red-200 text-red-600 hover:bg-red-50"
                          disabled={cancellingPlanId === plan.id}
                          onClick={() => void cancelBookingPlan(plan)}
                        >
                          {cancellingPlanId === plan.id ? (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          ) : (
                            <X className="mr-2 h-4 w-4" />
                          )}
                          {plan.kind === "MEMBERSHIP" ? "Cancel Membership" : "Cancel Auto-Renew"}
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : null}

            {/* Booking Stats */}
            <Card className="border-0 shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Calendar className="h-4 w-4" />
                  Your Classes Together
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-500">Total Classes</span>
                  <span className="font-medium">{client.bookingsCount}</span>
                </div>
                {client.lastBooking && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Last Class</span>
                    <span className="font-medium">{formatLocalDate(new Date(client.lastBooking))}</span>
                  </div>
                )}
              </CardContent>
            </Card>

            <ClientHealthNotesCard
              compact
              value={client.healthIssues}
              saving={savingHealthNotes}
              onSave={saveHealthNotes}
            />

            {storeEnabled ? (
              <ClientStorePurchasePanel
                endpointBase={`/api/studio/clients/${clientId}/store-purchases`}
                clientName={`${client.firstName} ${client.lastName}`.trim()}
                mode="teacher"
              />
            ) : null}

            {formsEnabled ? (
              <ClientFormsPanel endpointBase={`/api/teacher/clients/${clientId}`} mode="teacher" />
            ) : null}

            <div className={teacherInboxEnabled ? "" : "lg:col-span-2 xl:col-span-3"}>
              <ClientNotesPanel
                endpointBase={`/api/teacher/clients/${clientId}`}
                notes={notes}
                legacyNotes={legacyNotes}
                placeholder="Shared notes for teachers and studio admins"
              />
            </div>

            {/* Upcoming */}
            {client.upcomingBookings && client.upcomingBookings.length > 0 && (
              <Card className={`border-0 shadow-sm ${teacherInboxEnabled ? "" : "lg:col-span-2 xl:col-span-3"}`}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Clock className="h-4 w-4" />
                    Upcoming Classes
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {client.upcomingBookings.map((booking) => (
                      <div key={booking.id} className="flex items-center justify-between text-sm p-2 bg-violet-50 rounded-lg">
                        <span className="font-medium">{booking.className}</span>
                        <span className="text-gray-500">{formatLocalDate(new Date(booking.date))}</span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
