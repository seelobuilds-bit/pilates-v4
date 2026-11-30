"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ClientPersonalNotes } from "@/components/booking/client-personal-notes"
import {
  BookingWaiverPanel,
  bookingWaiverAcceptancePayload,
  isBookingWaiverAgreementComplete,
  type BookingWaiverAgreement,
  type PublicBookingWaiver,
} from "@/components/booking/booking-waiver-panel"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
import { resolveEmbedFontFamily, resolveEmbedFontGoogleHref, resolveEmbedFontKey } from "@/lib/embed-fonts"
import { startEmbedAutoResize } from "@/lib/embed-resize"
import type { ClientCreditSnapshot } from "@/lib/client-credit-snapshot"
import {
  clearExpiredClientSession,
  clearStoredClientToken,
  fetchFreshClientProfile,
  readStoredClientToken,
  storeClientToken,
} from "@/lib/client-browser-session"
import { LinkifiedText } from "@/components/ui/linkified-text"
import { CheckoutReturnNotice } from "@/components/booking/checkout-return-notice"
import {
  Calendar,
  MapPin,
  Clock,
  LogOut,
  ChevronLeft,
  CheckCircle,
  XCircle,
  Loader2,
} from "lucide-react"
import { friendlyErrorMessage } from "@/lib/plain-words"
import { formatLocalDate } from "@/lib/date-locale"

interface StudioData {
  name: string
  primaryColor: string | null
  bookingFontKey?: string | null
  bookingFeatures?: { waiver?: "off" | "signup" | "firstBooking" }
  waiver?: PublicBookingWaiver | null
}

interface Booking {
  id: string
  status: string
  createdAt: string
  // 25 Sep sprint: guest places, "Add a person" and which balance paid.
  attendeeName?: string | null
  paidWith?: { title: string; places: number } | null
  canAddPerson?: boolean
  cancellationInfo?: string
  cancellationPolicy?: { type: "FREE" | "LATE" | "NO_REFUND" } | null
  classSession: {
    id: string
    startTime: string
    endTime: string
    classType: {
      name: string
      duration: number
    }
    teacher: {
      user: {
        firstName: string
        lastName: string
      }
    }
    location: {
      name: string
      address?: string
    }
  }
}

interface Client {
  id: string
  firstName: string
  lastName: string
  email: string
  healthIssues?: string | null
  classNotes?: string | null
  credits?: number
  creditSnapshot: ClientCreditSnapshot
  token?: string
}

interface ClientInboxMessage {
  id: string
  channel: "CHAT" | "EMAIL" | "SMS"
  direction: "INBOUND" | "OUTBOUND"
  subject?: string | null
  body: string
  fromName?: string | null
  createdAt: string
}

interface WaitlistEntry {
  id: string
  position: number
  status: string
  notifiedAt?: string | null
  expiresAt?: string | null
  canClaim: boolean
  createdAt: string
  classSession: {
    id: string
    startTime: string
    endTime: string
    classType: string
    teacher: string
    location: string
  }
}

export default function EmbedAccountPage() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const subdomain = params.subdomain as string
  const queryFontParam = searchParams.get("font")

  const [studio, setStudio] = useState<StudioData | null>(null)
  const [client, setClient] = useState<Client | null>(null)
  const [embedClientToken, setEmbedClientToken] = useState<string | null>(null)
  const [bookings, setBookings] = useState<Booking[]>([])
  const [signupWaiverAgreement, setSignupWaiverAgreement] = useState<BookingWaiverAgreement>({ accepted: false, signatureName: "" })
  const [waitlistEntries, setWaitlistEntries] = useState<WaitlistEntry[]>([])
  const [inboxMessages, setInboxMessages] = useState<ClientInboxMessage[]>([])
  const [inboxShortLinks, setInboxShortLinks] = useState(false)
  const [newInboxMessage, setNewInboxMessage] = useState("")
  const [inboxLoading, setInboxLoading] = useState(false)
  const [sendingInbox, setSendingInbox] = useState(false)
  const [inboxError, setInboxError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [authMode, setAuthMode] = useState<"login" | "register">("login")
  const [authForm, setAuthForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
    phone: "",
    healthIssues: "",
    classNotes: "",
    // Marketing opt-ins start on at every sign-up; the member can switch either off.
    marketingEmailOptIn: true,
    marketingSmsOptIn: true,
  })
  const [authLoading, setAuthLoading] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)
  const authRequestVersionRef = useRef(0)

  const embedFontKey = useMemo(
    () =>
      (queryFontParam ? resolveEmbedFontKey(queryFontParam) : null) ||
      (studio?.bookingFontKey ? resolveEmbedFontKey(studio.bookingFontKey) : null) ||
      "inter",
    [queryFontParam, studio?.bookingFontKey]
  )
  const embedFontFamily = resolveEmbedFontFamily(embedFontKey)
  const embedFontHref = resolveEmbedFontGoogleHref(embedFontKey)

  const primaryColor = useMemo(
    () => resolveStudioPrimaryColor(studio?.primaryColor),
    [studio?.primaryColor]
  )

  useEffect(() => {
    const stopResize = startEmbedAutoResize()
    setEmbedClientToken(readStoredClientToken(subdomain))
    void fetchStudio()
    return stopResize
  }, [subdomain])

  const embedAuthHeaders = useMemo<Record<string, string>>(
    () => {
      if (!embedClientToken) return {} as Record<string, string>
      return { Authorization: `Bearer ${embedClientToken}` }
    },
    [embedClientToken]
  )

  useEffect(() => {
    if (!embedFontHref || typeof window === "undefined" || typeof document === "undefined") return
    const existing = document.querySelector(`link[data-embed-font="${embedFontKey}"]`)
    if (existing) return
    const link = document.createElement("link")
    link.rel = "stylesheet"
    link.href = embedFontHref
    link.setAttribute("data-embed-font", embedFontKey)
    document.head.appendChild(link)
  }, [embedFontHref, embedFontKey])

  async function fetchStudio() {
    try {
      const res = await fetch(`/api/booking/${subdomain}/data`)
      if (!res.ok) return
      const data = await res.json()
      setStudio({
        name: data.name,
        primaryColor: data.primaryColor,
        bookingFeatures: data.bookingFeatures,
        waiver: data.waiver || null,
      })
    } catch (error) {
      console.error("Failed to fetch studio info:", error)
    }
  }

  const fetchClientAndBookings = useCallback(async (tokenOverride?: string | null) => {
    const requestVersion = ++authRequestVersionRef.current
    const activeToken = tokenOverride || embedClientToken
    const authHeaders: Record<string, string> = activeToken
      ? { Authorization: `Bearer ${activeToken}` }
      : {}
    try {
      const hadStoredToken = Boolean(activeToken || readStoredClientToken(subdomain))
      const meRes = await fetchFreshClientProfile(subdomain, activeToken)
      if (meRes.status === 401) {
        await clearExpiredClientSession(subdomain)
        if (requestVersion !== authRequestVersionRef.current) return
        setEmbedClientToken(null)
        setClient(null)
        setBookings([])
        setWaitlistEntries([])
        if (hadStoredToken) setAuthError("Your session expired. Please sign in again.")
        return
      }
      if (!meRes.ok) {
        if (requestVersion === authRequestVersionRef.current) {
          setAuthError("Your current account and credits could not be loaded. Please try again.")
        }
        return
      }
      const meData = await meRes.json()
      if (requestVersion !== authRequestVersionRef.current) return
      setClient(meData)

      const [bookingsRes, waitlistRes] = await Promise.all([
        fetch(`/api/booking/${subdomain}/my-bookings`, {
          headers: authHeaders,
          cache: "no-store",
        }),
        fetch(`/api/booking/${subdomain}/waitlist`, {
          headers: authHeaders,
          cache: "no-store",
        }),
      ])
      if (requestVersion !== authRequestVersionRef.current) return
      if (bookingsRes.ok) {
        const bookingsData = await bookingsRes.json()
        setBookings(bookingsData)
      }
      if (waitlistRes.ok) {
        const waitlistData = await waitlistRes.json()
        setWaitlistEntries(Array.isArray(waitlistData) ? waitlistData : [])
      }
    } catch (error) {
      console.error("Error fetching data:", error)
    } finally {
      setLoading(false)
    }
  }, [embedClientToken, subdomain])

  const fetchInbox = useCallback(async () => {
    if (!embedClientToken) {
      setInboxMessages([])
      setInboxError(null)
      return
    }

    setInboxLoading(true)
    try {
      const res = await fetch(`/api/booking/${subdomain}/inbox`, {
        headers: embedAuthHeaders,
      })
      if (!res.ok) {
        throw new Error("Failed to load inbox")
      }
      const data = await res.json()
      setInboxMessages(data.messages || [])
      setInboxShortLinks(data.display?.shortLinks === true)
      setInboxError(null)
    } catch (error) {
      console.error("Failed to fetch embed inbox:", error)
      setInboxError("Failed to load inbox")
    } finally {
      setInboxLoading(false)
    }
  }, [embedAuthHeaders, embedClientToken, subdomain])

  useEffect(() => {
    void fetchClientAndBookings()
  }, [fetchClientAndBookings])

  useEffect(() => {
    if (!client) return
    void fetchInbox()
    const interval = window.setInterval(() => {
      void fetchInbox()
    }, 5000)

    return () => window.clearInterval(interval)
  }, [client, fetchInbox])

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault()
    setAuthLoading(true)
    setAuthError(null)

    const endpoint = authMode === "login"
      ? `/api/booking/${subdomain}/login`
      : `/api/booking/${subdomain}/register`

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          authMode === "register" && studio?.bookingFeatures?.waiver === "signup" && studio.waiver
            ? { ...authForm, waiverAcceptance: bookingWaiverAcceptancePayload(studio.waiver, signupWaiverAgreement) }
            : authForm
        ),
      })

      if (!res.ok) {
        const data = await res.json()
        if ((data?.code === "WAIVER_CHANGED" || data?.code === "WAIVER_REQUIRED") && data.waiver) {
          // Show the waiver the server asked for, even if this page loaded before it was switched on.
          setStudio((current) =>
            current ? { ...current, waiver: data.waiver, bookingFeatures: { ...(current.bookingFeatures || {}), waiver: "signup" } } : current
          )
          setSignupWaiverAgreement((current) => ({ ...current, accepted: false }))
        }
        throw new Error(data.error || "Authentication failed")
      }

      const data = await res.json()
      if (authMode === "login" && data?.requiresPasswordReset && data?.redirectTo) {
        router.push(data.redirectTo)
        return
      }
      if (typeof data?.token !== "string") throw new Error("Failed to create session")
      storeClientToken(subdomain, data.token)
      setEmbedClientToken(data.token)

      setAuthForm({
        email: "",
        password: "",
        firstName: "",
        lastName: "",
        phone: "",
        healthIssues: "",
        classNotes: "",
        marketingEmailOptIn: true,
        marketingSmsOptIn: true,
      })
      await fetchClientAndBookings(data.token)
    } catch (error) {
      setAuthError(friendlyErrorMessage(error, "Authentication failed"))
    } finally {
      setAuthLoading(false)
    }
  }

  async function handleCancelBooking(booking: Booking) {
    if (
      !confirm(
        `Cancel this booking? ${booking.cancellationInfo || "This booking will be cancelled according to the studio cancellation policy."}`
      )
    ) return

    const bookingId = booking.id
    setCancellingId(bookingId)
    try {
      const shownCancellationType = booking.cancellationPolicy?.type
      const res = await fetch(
        `/api/booking/${subdomain}/my-bookings/${bookingId}${
          shownCancellationType ? `?expected=${shownCancellationType}` : ""
        }`,
        {
          method: "DELETE",
          headers: embedAuthHeaders,
        }
      )

      if (res.ok) {
        await fetchClientAndBookings()
      } else {
        const data = await res.json()
        if (data?.code === "CANCELLATION_OUTCOME_CHANGED") {
          // Nothing was cancelled. Reload so the next confirm shows the real outcome.
          await fetchClientAndBookings()
          alert(`${data.error} Your booking has NOT been cancelled. Press cancel again if you still want to.`)
        } else {
          alert(data.error || "Failed to cancel booking")
        }
      }
    } catch {
      alert("Failed to cancel booking")
    } finally {
      setCancellingId(null)
    }
  }

  async function handleLogout() {
    authRequestVersionRef.current += 1
    await fetch(`/api/booking/${subdomain}/logout`, { method: "POST" })
    clearStoredClientToken(subdomain)
    setEmbedClientToken(null)
    setClient(null)
    setBookings([])
    setWaitlistEntries([])
    setInboxMessages([])
  }

  async function handleSendInboxMessage(e: React.FormEvent) {
    e.preventDefault()
    if (!newInboxMessage.trim() || sendingInbox) return

    setSendingInbox(true)
    try {
      const res = await fetch(`/api/booking/${subdomain}/inbox`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...embedAuthHeaders,
        },
        body: JSON.stringify({
          message: newInboxMessage.trim(),
        }),
      })

      if (!res.ok) {
        throw new Error("Failed to send message")
      }

      setNewInboxMessage("")
      await fetchInbox()
    } catch (error) {
      console.error("Failed to send embed inbox message:", error)
      setInboxError("Failed to send message")
    } finally {
      setSendingInbox(false)
    }
  }

  async function handleLeaveWaitlist(waitlistId: string) {
    if (!confirm("Leave this waitlist?")) return

    try {
      const res = await fetch(`/api/booking/${subdomain}/waitlist?id=${encodeURIComponent(waitlistId)}`, {
        method: "DELETE",
        headers: embedAuthHeaders,
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data?.error || "Failed to leave waitlist")
      }

      await fetchClientAndBookings()
    } catch (error) {
      alert(friendlyErrorMessage(error, "Failed to leave waitlist"))
    }
  }

  const upcomingBookings = bookings.filter(
    (booking) => booking.status !== "CANCELLED" && new Date(booking.classSession.startTime) > new Date()
  )
  const pastBookings = bookings.filter(
    (booking) => booking.status === "CANCELLED" || new Date(booking.classSession.startTime) <= new Date()
  )

  if (loading) {
    return (
      <div
        className="booking-font-scope flex items-center justify-center p-4 bg-transparent py-10"
        style={{ "--booking-font-family": embedFontFamily } as React.CSSProperties}
      >
        <Loader2 className="w-8 h-8 animate-spin" style={{ color: primaryColor }} />
      </div>
    )
  }

  if (!client) {
    return (
      <div
        className="booking-font-scope bg-transparent p-4"
        style={{ "--booking-font-family": embedFontFamily } as React.CSSProperties}
      >
        <div className="mx-auto max-w-lg space-y-4">
          <div className="text-center pt-2">
            <p className="text-sm text-gray-500">{studio?.name || "Studio Account"}</p>
            <h1 className="text-xl font-semibold text-gray-900 mt-1">
              {authMode === "login" ? "Sign In" : "Create Account"}
            </h1>
          </div>
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4 sm:p-5">
              <form onSubmit={handleAuth} className="space-y-3">
                {authError && (
                  <div className="p-2 text-xs text-red-600 bg-red-50 border border-red-100 rounded">
                    {authError}
                  </div>
                )}
                {authMode === "register" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-xs">First Name</Label>
                        <Input
                          className="h-10"
                          value={authForm.firstName}
                          onChange={(e) => setAuthForm((prev) => ({ ...prev, firstName: e.target.value }))}
                          required
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Last Name</Label>
                        <Input
                          className="h-10"
                          value={authForm.lastName}
                          onChange={(e) => setAuthForm((prev) => ({ ...prev, lastName: e.target.value }))}
                          required
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Health Issues (Optional)</Label>
                      <Textarea
                        value={authForm.healthIssues}
                        onChange={(e) => setAuthForm((prev) => ({ ...prev, healthIssues: e.target.value }))}
                        placeholder="Injuries, pregnancy, conditions, or movement limitations"
                        rows={3}
                        className="text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Notes for Teachers (Optional)</Label>
                      <Textarea
                        value={authForm.classNotes}
                        onChange={(e) => setAuthForm((prev) => ({ ...prev, classNotes: e.target.value }))}
                        placeholder="Anything your teachers should know before class"
                        rows={3}
                        className="text-xs"
                      />
                    </div>
                    <p className="text-[11px] text-gray-500">
                      These notes are visible to teachers before class.
                    </p>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Phone (Optional)</Label>
                      <Input
                        className="h-10"
                        type="tel"
                        value={authForm.phone}
                        onChange={(e) => setAuthForm((prev) => ({ ...prev, phone: e.target.value }))}
                        placeholder="For SMS updates"
                      />
                    </div>
                    <div className="space-y-3 rounded-lg border border-gray-200 p-3">
                      <p className="text-sm font-medium text-gray-900">Studio updates</p>
                      <label className="flex items-center justify-between gap-4">
                        <span className="text-sm text-gray-700">Email marketing</span>
                        <Switch
                          checked={authForm.marketingEmailOptIn}
                          onCheckedChange={(checked) => setAuthForm((prev) => ({ ...prev, marketingEmailOptIn: checked }))}
                        />
                      </label>
                      <label className="flex items-center justify-between gap-4">
                        <span className="text-sm text-gray-700">SMS marketing</span>
                        <Switch
                          checked={authForm.marketingSmsOptIn}
                          onCheckedChange={(checked) => setAuthForm((prev) => ({ ...prev, marketingSmsOptIn: checked }))}
                        />
                      </label>
                      <p className="text-xs text-gray-500">You can switch these off now, or unsubscribe any time.</p>
                    </div>
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label className="text-xs">Email</Label>
                  <Input
                    className="h-10"
                    type="email"
                    value={authForm.email}
                    onChange={(e) => setAuthForm((prev) => ({ ...prev, email: e.target.value }))}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Password</Label>
                  <Input
                    className="h-10"
                    type="password"
                    value={authForm.password}
                    onChange={(e) => setAuthForm((prev) => ({ ...prev, password: e.target.value }))}
                    required
                  />
                </div>
                {authMode === "register" && studio?.bookingFeatures?.waiver === "signup" && studio.waiver ? (
                  <BookingWaiverPanel
                    waiver={studio.waiver}
                    agreement={signupWaiverAgreement}
                    onChange={setSignupWaiverAgreement}
                    idPrefix="embed-account-signup"
                  />
                ) : null}
                <Button
                  type="submit"
                  className="w-full h-10"
                  style={{ backgroundColor: primaryColor }}
                  disabled={
                    authLoading ||
                    (authMode === "register" &&
                      studio?.bookingFeatures?.waiver === "signup" &&
                      Boolean(studio.waiver) &&
                      !isBookingWaiverAgreementComplete(signupWaiverAgreement))
                  }
                >
                  {authLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Please wait...
                    </>
                  ) : authMode === "login" ? "Sign In" : "Create Account"}
                </Button>
                <p className="text-center text-xs text-gray-500">
                  {authMode === "login" ? (
                    <>
                      No account?{" "}
                      <button type="button" className="hover:underline" style={{ color: primaryColor }} onClick={() => setAuthMode("register")}>
                        Sign up
                      </button>
                    </>
                  ) : (
                    <>
                      Already have an account?{" "}
                      <button type="button" className="hover:underline" style={{ color: primaryColor }} onClick={() => setAuthMode("login")}>
                        Sign in
                      </button>
                    </>
                  )}
                </p>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  return (
    <div
      className="booking-font-scope bg-transparent p-4"
      style={{ "--booking-font-family": embedFontFamily } as React.CSSProperties}
    >
      <div className="mx-auto max-w-lg space-y-4">
        <CheckoutReturnNotice />
        <div className="flex items-center justify-between">
          <Link href={`/${subdomain}/embed`} className="flex items-center gap-1 text-gray-600 hover:text-gray-900">
            <ChevronLeft className="h-5 w-5" />
            <span className="text-sm">Book Class</span>
          </Link>
          <button
            onClick={handleLogout}
            className="flex items-center gap-1 text-gray-500 hover:text-gray-700 text-sm"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-sm text-gray-500">Signed in as</p>
                <p className="font-medium text-gray-900">{client.firstName} {client.lastName}</p>
                <p className="text-sm break-all" style={{ color: primaryColor }}>{client.email}</p>
              </div>
              <Badge variant="outline" className="w-fit text-xs">
                {client.creditSnapshot.totalUsableCredits} usable credit{client.creditSnapshot.totalUsableCredits === 1 ? "" : "s"}
              </Badge>
            </div>
            {client.creditSnapshot.locationScoped ? (
              <div className="mt-3 space-y-1 border-t border-gray-100 pt-3">
                {client.creditSnapshot.locations.map((location) => (
                  <p key={location.locationId} className="flex justify-between gap-3 text-xs text-gray-600">
                    <span>{location.locationName}</span>
                    <span className="font-medium text-gray-900">{location.usableCredits}</span>
                  </p>
                ))}
                <p className="pt-1 text-[11px] text-gray-500">Credits can only be used at the location shown.</p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <ClientPersonalNotes
          key={client.id}
          subdomain={subdomain}
          notes={client}
          authHeaders={() => embedAuthHeaders}
          primaryColor={primaryColor}
          onSaved={notes => setClient(prev => prev ? { ...prev, ...notes } : null)}
        />

        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-600" />
              <h2 className="text-sm font-semibold text-gray-900">Waitlist</h2>
            </div>

            {waitlistEntries.length > 0 ? (
              <div className="space-y-3">
                {waitlistEntries.map((entry) => (
                  <div key={entry.id} className="rounded-xl border bg-white p-3">
                    <p className="font-medium text-gray-900">{entry.classSession.classType}</p>
                    <p className="text-sm text-gray-500">
                      {formatLocalDate(new Date(entry.classSession.startTime), {
                        month: "short",
                        day: "numeric",
                        weekday: "short",
                      })}{" "}
                      at{" "}
                      {new Date(entry.classSession.startTime).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </p>
                    <p className="text-sm text-gray-500">
                      {entry.classSession.location} • {entry.classSession.teacher}
                    </p>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <Badge variant="outline" className="w-fit">
                        {entry.canClaim ? "Spot Available" : `Position #${entry.position}`}
                      </Badge>
                      <div className="flex gap-2">
                        {entry.canClaim ? (
                          <Link href={`/${subdomain}/embed?claim=${entry.id}`}>
                            <Button size="sm" style={{ backgroundColor: primaryColor }}>
                              Claim Spot
                            </Button>
                          </Link>
                        ) : null}
                        <Button variant="outline" size="sm" onClick={() => handleLeaveWaitlist(entry.id)}>
                          Leave
                        </Button>
                      </div>
                    </div>
                    {entry.canClaim && entry.expiresAt ? (
                      <p className="mt-2 text-xs text-amber-700">
                        Claim by{" "}
                        {new Date(entry.expiresAt).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-500">You&apos;re not currently on any waitlists.</p>
            )}
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-gray-900">Inbox</h2>
                <p className="text-xs text-gray-500">Message the studio directly here.</p>
              </div>
              <Badge variant="outline" className="text-xs">
                Chat only
              </Badge>
            </div>

            <div className="max-h-[320px] space-y-3 overflow-y-auto rounded-xl border bg-gray-50 p-3">
              {inboxLoading && inboxMessages.length === 0 ? (
                <div className="py-6 text-center text-sm text-gray-500">Loading inbox...</div>
              ) : inboxMessages.length === 0 ? (
                <div className="py-6 text-center text-sm text-gray-500">No messages yet. Start the conversation.</div>
              ) : (
                inboxMessages.map((message) => (
                  <div key={message.id} className={`flex ${message.direction === "INBOUND" ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`max-w-[88%] rounded-2xl px-3 py-2 text-sm ${
                        message.direction === "INBOUND" ? "text-white rounded-br-md" : "bg-white border rounded-bl-md"
                      }`}
                      style={message.direction === "INBOUND" ? { backgroundColor: primaryColor } : undefined}
                    >
                      <div className={`flex items-center gap-2 mb-1 text-[11px] ${message.direction === "INBOUND" ? "text-white/75" : "text-gray-500"}`}>
                        <span>{message.direction === "INBOUND" ? "You" : message.fromName || "Studio"}</span>
                        <span>{message.channel === "CHAT" ? "Chat" : message.channel}</span>
                      </div>
                      {message.subject ? <p className="font-medium mb-1">{message.subject}</p> : null}
                      <p className="whitespace-pre-wrap">
                        <LinkifiedText
                          text={message.body}
                          enabled={inboxShortLinks}
                          linkClassName={message.direction === "INBOUND" ? "text-white" : "text-gray-900"}
                        />
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>

            {inboxError ? <p className="text-xs text-red-600">{inboxError}</p> : null}

            <form onSubmit={handleSendInboxMessage} className="space-y-3">
              <Textarea
                value={newInboxMessage}
                onChange={(e) => setNewInboxMessage(e.target.value)}
                rows={3}
                className="text-sm"
                placeholder="Send the studio a message..."
              />
              <Button
                type="submit"
                className="w-full h-10"
                style={{ backgroundColor: primaryColor }}
                disabled={sendingInbox || !newInboxMessage.trim()}
              >
                {sendingInbox ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Sending...
                  </>
                ) : (
                  "Send"
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div>
          <h2 className="mb-3 text-lg font-semibold text-gray-900">Upcoming Classes</h2>
          {upcomingBookings.length === 0 ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6 text-center">
                <Calendar className="h-10 w-10 text-gray-300 mx-auto mb-3" />
                <p className="text-gray-500">No upcoming bookings</p>
                <Link href={`/${subdomain}/embed`}>
                  <Button variant="outline" className="mt-4">Book a Class</Button>
                </Link>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {upcomingBookings.map((booking) => (
                <Card key={booking.id} className="border-0 shadow-sm">
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between mb-3 gap-3">
                      <div>
                        <Link
                          href={`/${subdomain}/book?classSessionId=${booking.classSession.id}`}
                          className="font-medium text-gray-900 hover:underline"
                        >
                          {booking.classSession.classType.name}
                        </Link>
                        <p className="text-sm text-gray-500">
                          with {booking.classSession.teacher.user.firstName} {booking.classSession.teacher.user.lastName}
                        </p>
                        {booking.attendeeName || booking.paidWith ? (
                          <p className="text-xs text-gray-500">
                            {booking.attendeeName ? <span className="font-medium text-gray-700">Place for {booking.attendeeName}</span> : null}
                            {booking.attendeeName && booking.paidWith ? " · " : null}
                            {booking.paidWith ? `Paid with ${booking.paidWith.title}` : null}
                          </p>
                        ) : null}
                      </div>
                      <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                        <CheckCircle className="h-3 w-3 mr-1" />
                        Confirmed
                      </Badge>
                    </div>

                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2 text-gray-600">
                        <Calendar className="h-4 w-4" />
                        {formatLocalDate(new Date(booking.classSession.startTime), {
                          weekday: "long",
                          month: "long",
                          day: "numeric",
                        })}
                      </div>
                      <div className="flex items-center gap-2 text-gray-600">
                        <Clock className="h-4 w-4" />
                        {new Date(booking.classSession.startTime).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })} - {new Date(booking.classSession.endTime).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </div>
                      <div className="flex items-center gap-2 text-gray-600">
                        <MapPin className="h-4 w-4" />
                        {booking.classSession.location.name}
                      </div>
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3 text-red-600 border-red-200 hover:bg-red-50"
                      onClick={() => handleCancelBooking(booking)}
                      disabled={cancellingId === booking.id}
                    >
                      {cancellingId === booking.id ? (
                        <Loader2 className="h-4 w-4 animate-spin mr-1" />
                      ) : (
                        <XCircle className="h-4 w-4 mr-1" />
                      )}
                      Cancel Booking
                    </Button>
                    {booking.canAddPerson ? (
                      <Link
                        href={`/${subdomain}/embed?classSessionId=${encodeURIComponent(booking.classSession.id)}`}
                        className="mt-3 ml-2 inline-flex h-8 items-center rounded-md border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-800 hover:border-gray-300"
                      >
                        + Add a person
                      </Link>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>

        {pastBookings.length > 0 && (
          <div>
            <h2 className="text-lg font-semibold text-gray-900 mb-3">Past Classes</h2>
            <div className="space-y-3">
              {pastBookings.slice(0, 5).map((booking) => (
                <Card key={booking.id} className="border-0 shadow-sm opacity-75">
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <Link
                          href={`/${subdomain}/book?classSessionId=${booking.classSession.id}`}
                          className="font-medium text-gray-700 hover:underline"
                        >
                          {booking.classSession.classType.name}
                        </Link>
                        <p className="text-sm text-gray-500">
                          {formatLocalDate(new Date(booking.classSession.startTime), {
                            month: "short",
                            day: "numeric",
                          })} at {new Date(booking.classSession.startTime).toLocaleTimeString([], {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                      <Badge
                        variant="outline"
                        className={booking.status === "CANCELLED"
                          ? "bg-red-50 text-red-700 border-red-200"
                          : "bg-gray-50 text-gray-600 border-gray-200"}
                      >
                        {booking.status === "CANCELLED" ? "Cancelled" : "Completed"}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
