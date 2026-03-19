"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { loadStripe } from "@stripe/stripe-js"
import { Elements, PaymentElement, ExpressCheckoutElement, useStripe, useElements } from "@stripe/react-stripe-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
import { resolveEmbedFontFamily, resolveEmbedFontGoogleHref, resolveEmbedFontKey } from "@/lib/embed-fonts"
import { startEmbedAutoResize } from "@/lib/embed-resize"
import {
  type BookingFlowMode,
  type StudioBookingFlowConfig,
  calculateBookingFlowPrice,
  describeSubscriptionCadence,
  resolveBookingFlowOffer,
  resolveClassBookingFlow,
} from "@/lib/booking-flow-config"
import { formatCurrency } from "@/lib/utils"
import { 
  MapPin, Link2, User, Calendar, CreditCard, ChevronLeft, ChevronRight, 
  Check, Clock, RefreshCw, Sparkles, Lock, LogOut, CheckCircle, Mail, CalendarCheck, Loader2, AlertCircle
} from "lucide-react"

const TRACKING_CODE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{5,127}$/

function normalizeTrackingCode(value: string | null) {
  if (!value) return null
  const trimmed = value.trim()
  if (!TRACKING_CODE_PATTERN.test(trimmed)) return null
  return trimmed
}

// Stripe Payment Wrapper - loads Stripe with connected account
function StripePaymentWrapper({
  clientSecret,
  connectedAccountId,
  subdomain,
  paymentId,
  trackingCode,
  amount,
  onSuccess,
  selectedSlot,
  selectedClass,
  selectedLocation,
  primaryColor,
  currencyCode,
}: {
  clientSecret: string
  connectedAccountId: string
  subdomain: string
  paymentId: string
  trackingCode: string | null
  amount: number
  onSuccess: (bookingData: BookingDetails) => void
  selectedSlot: TimeSlot | null
  selectedClass: ClassType | null
  selectedLocation: Location | null
  primaryColor: string
  currencyCode: string
}) {
  const stripePromise = useMemo(
    () =>
      loadStripe(
      process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "",
      { stripeAccount: connectedAccountId }
      ),
    [connectedAccountId]
  )

  if (!stripePromise) {
    return (
      <div className="text-center py-8">
        <Loader2 className="w-8 h-8 text-violet-600 animate-spin mx-auto mb-3" />
        <p className="text-gray-500">Loading payment form...</p>
      </div>
    )
  }

  return (
    <Elements 
      stripe={stripePromise} 
      options={{ 
        clientSecret,
        appearance: {
          theme: 'stripe',
          variables: {
            colorPrimary: primaryColor,
            borderRadius: '8px',
          },
        },
      }}
    >
      <EmbeddedPaymentForm 
        subdomain={subdomain}
        paymentId={paymentId}
        trackingCode={trackingCode}
        amount={amount}
        onSuccess={onSuccess}
        selectedSlot={selectedSlot}
        selectedClass={selectedClass}
        selectedLocation={selectedLocation}
        currencyCode={currencyCode}
      />
    </Elements>
  )
}

// Embedded Payment Form Component
function EmbeddedPaymentForm({ 
  subdomain,
  paymentId,
  trackingCode,
  amount,
  onSuccess,
  selectedSlot,
  selectedClass,
  selectedLocation,
  currencyCode,
}: { 
  subdomain: string
  paymentId: string
  trackingCode: string | null
  amount: number
  onSuccess: (bookingData: BookingDetails) => void
  selectedSlot: TimeSlot | null
  selectedClass: ClassType | null
  selectedLocation: Location | null
  currencyCode: string
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Handle successful payment (shared between card and express checkout)
  async function handlePaymentSuccess(paymentIntentId: string) {
    try {
      const res = await fetch(`/api/booking/${subdomain}/confirm-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentIntentId,
          paymentId,
          trackingCode,
        })
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Failed to complete booking")
      }

      const data = await res.json()
      
      // Call success handler
      onSuccess({
        className: selectedClass?.name || data.booking.className,
        date: selectedSlot ? new Date(selectedSlot.startTime).toLocaleDateString("en-US", { 
          weekday: "long", 
          month: "long", 
          day: "numeric" 
        }) : "",
        time: selectedSlot ? new Date(selectedSlot.startTime).toLocaleTimeString([], { 
          hour: "numeric", 
          minute: "2-digit" 
        }) : "",
        location: selectedLocation?.name || data.booking.location,
        teacher: selectedSlot ? `${selectedSlot.teacher.user.firstName} ${selectedSlot.teacher.user.lastName}` : data.booking.teacher,
        price: amount,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to complete booking")
      setProcessing(false)
    }
  }

  // Handle Express Checkout (Apple Pay, Google Pay, Link)
  async function handleExpressCheckoutConfirm() {
    if (!stripe || !elements) return

    setProcessing(true)
    setError(null)

    const { error: submitError } = await elements.submit()
    if (submitError) {
      setError(submitError.message || "Payment failed")
      setProcessing(false)
      return
    }

    const { error: confirmError, paymentIntent } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
    })

    if (confirmError) {
      setError(confirmError.message || "Payment failed")
      setProcessing(false)
      return
    }

    if (paymentIntent && paymentIntent.status === "succeeded") {
      await handlePaymentSuccess(paymentIntent.id)
    }
  }

  // Handle regular card form submission
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!stripe || !elements) {
      return
    }

    setProcessing(true)
    setError(null)

    // Confirm the payment
    const { error: stripeError, paymentIntent } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
    })

    if (stripeError) {
      setError(stripeError.message || "Payment failed")
      setProcessing(false)
      return
    }

    if (paymentIntent && paymentIntent.status === "succeeded") {
      await handlePaymentSuccess(paymentIntent.id)
    } else {
      setProcessing(false)
    }
  }

  return (
    <div>
      {/* Express Checkout - Apple Pay, Google Pay, Link */}
      <div className="mb-4">
        <ExpressCheckoutElement 
          onConfirm={handleExpressCheckoutConfirm}
          options={{
            buttonType: {
              applePay: "book",
              googlePay: "book",
            },
            buttonTheme: {
              applePay: "black",
              googlePay: "black",
            },
            layout: {
              maxColumns: 2,
              maxRows: 1,
            },
          }}
        />
      </div>

      {/* Divider */}
      <div className="relative mb-4">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-gray-200" />
        </div>
        <div className="relative flex justify-center text-sm">
          <span className="px-3 bg-white text-gray-500">Or pay with card</span>
        </div>
      </div>

      {/* Card Form */}
      <form onSubmit={handleSubmit}>
        <div className="mb-4">
          <PaymentElement 
            options={{
              layout: "tabs",
            }}
          />
        </div>
        
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm">
            {error}
          </div>
        )}

        <Button
          type="submit"
          disabled={!stripe || processing}
          className="w-full h-12 bg-violet-600 hover:bg-violet-700 text-lg"
        >
          {processing ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Processing...
            </>
          ) : (
            <>
              <Lock className="w-4 h-4 mr-2" />
              Pay {formatCurrency(amount, currencyCode)}
            </>
          )}
        </Button>

        <div className="mt-3 flex items-center justify-center gap-2 text-xs text-gray-400">
          <Lock className="w-3 h-3" />
          <span>Secured by Stripe</span>
        </div>
      </form>
    </div>
  )
}

interface Location {
  id: string
  name: string
  address: string
  city: string
  state: string
}

interface ClassType {
  id: string
  name: string
  description: string
  duration: number
  price: number
  bookingFlowConfig?: unknown
}

interface Teacher {
  id: string
  bio?: string
  user: { firstName: string; lastName: string }
}

interface TimeSlot {
  id: string
  startTime: string
  endTime: string
  teacher: Teacher
  classType: ClassType
  location: Location
  spotsLeft: number
  isFull?: boolean
  waitlistCount?: number
  canJoinWaitlist?: boolean
}

interface WaitlistClaim {
  id: string
  status: string
  position: number
  notifiedAt?: string | null
  expiresAt?: string | null
  canClaim: boolean
  classSession: TimeSlot
}

interface WaitlistSuccess {
  position: number
  message: string
  classDetails: {
    name: string
    startTime: string
    location: string
    teacher: string
  }
}

interface StudioData {
  id: string
  name: string
  primaryColor: string
  bookingFontKey?: string | null
  stripeCurrency?: string | null
  bookingFlowConfig?: StudioBookingFlowConfig
  locations: Location[]
  classTypes: ClassType[]
  teachers: Teacher[]
  stripeEnabled: boolean
}

interface ClientInfo {
  id: string
  firstName: string
  lastName: string
  email: string
  phone?: string
  credits: number
  token?: string
}

type Step = "location" | "class" | "teacher" | "time" | "checkout"
const STEPS: Step[] = ["location", "class", "teacher", "time", "checkout"]

const stepIcons = {
  location: MapPin,
  class: Link2,
  teacher: User,
  time: Calendar,
  checkout: CreditCard
}

interface BookingDetails {
  className: string
  date: string
  time: string
  location: string
  teacher: string
  price: number
}

export default function BookingPage() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const subdomain = params.subdomain as string
  
  // Check for payment success/cancel from URL
  const paymentSuccess = searchParams.get("success") === "true"
  const paymentCanceled = searchParams.get("canceled") === "true"
  const sessionId = searchParams.get("session_id")
  const classSessionIdFromUrl = searchParams.get("classSessionId")
  const waitlistClaimIdFromUrl = searchParams.get("claim")
  const queryFontParam = searchParams.get("font")
  const trackingCodeFromUrl = normalizeTrackingCode(searchParams.get("sf_track"))

  const [step, setStep] = useState<Step>("location")
  const [studioData, setStudioData] = useState<StudioData | null>(null)
  const [loading, setLoading] = useState(true)
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [bookingComplete, setBookingComplete] = useState(false)
  const [bookingDetails, setBookingDetails] = useState<BookingDetails | null>(null)

  const embedFontKey = useMemo(
    () =>
      (queryFontParam ? resolveEmbedFontKey(queryFontParam) : null) ||
      (studioData?.bookingFontKey ? resolveEmbedFontKey(studioData.bookingFontKey) : null) ||
      "inter",
    [queryFontParam, studioData?.bookingFontKey]
  )
  const embedFontFamily = resolveEmbedFontFamily(embedFontKey)
  const embedFontHref = resolveEmbedFontGoogleHref(embedFontKey)

  const [selectedLocation, setSelectedLocation] = useState<Location | null>(null)
  const [selectedClass, setSelectedClass] = useState<ClassType | null>(null)
  const [selectedTeacher, setSelectedTeacher] = useState<Teacher | null>(null)
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null)
  const [selectedDate, setSelectedDate] = useState<string>("")
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([])
  const slotsRequestIdRef = useRef(0)
  const [dateOffset, setDateOffset] = useState(0)
  const [isCompactMobile, setIsCompactMobile] = useState(false)
  const [waitlistIntent, setWaitlistIntent] = useState(false)
  const [waitlistClaim, setWaitlistClaim] = useState<WaitlistClaim | null>(null)
  const [waitlistClaimLoading, setWaitlistClaimLoading] = useState(false)
  const [waitlistClaimError, setWaitlistClaimError] = useState<string | null>(null)
  const [joiningWaitlist, setJoiningWaitlist] = useState(false)
  const [waitlistSuccess, setWaitlistSuccess] = useState<WaitlistSuccess | null>(null)

  const [bookingType, setBookingType] = useState<BookingFlowMode>("single")
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null)
  const [packSize, setPackSize] = useState(5)
  const [autoRenew, setAutoRenew] = useState(false)
  const [useCredit, setUseCredit] = useState(false)

  const [client, setClient] = useState<ClientInfo | null>(null)
  const [embedClientToken, setEmbedClientToken] = useState<string | null>(null)
  const [authMode, setAuthMode] = useState<"login" | "register">("login")
  const [authForm, setAuthForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
    healthIssues: "",
    classNotes: "",
  })
  const [authError, setAuthError] = useState<string | null>(null)
  const [authLoading, setAuthLoading] = useState(false)
  const [bookingLoading, setBookingLoading] = useState(false)

  // Stripe embedded payment state
  const [clientSecret, setClientSecret] = useState<string | null>(null)
  const [paymentId, setPaymentId] = useState<string | null>(null)
  const [connectedAccountId, setConnectedAccountId] = useState<string | null>(null)
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const [creatingPaymentIntent, setCreatingPaymentIntent] = useState(false)
  const [storedTrackingCode, setStoredTrackingCode] = useState<string | null>(null)
  const activeTrackingCode = trackingCodeFromUrl || storedTrackingCode

  useEffect(() => {
    if (typeof window === "undefined") return
    const storageKey = `social_tracking_code:${subdomain}`
    if (trackingCodeFromUrl) {
      window.sessionStorage.setItem(storageKey, trackingCodeFromUrl)
      setStoredTrackingCode(trackingCodeFromUrl)
      return
    }
    setStoredTrackingCode(normalizeTrackingCode(window.sessionStorage.getItem(storageKey)))
  }, [subdomain, trackingCodeFromUrl])

  useEffect(() => {
    if (typeof window === "undefined") return
    const stored = window.localStorage.getItem(`embed_client_token:${subdomain}`)
    setEmbedClientToken(stored || null)
  }, [subdomain])

  const embedAuthHeaders = useMemo<Record<string, string>>(
    () => {
      if (!embedClientToken) return {} as Record<string, string>
      return { Authorization: `Bearer ${embedClientToken}` }
    },
    [embedClientToken]
  )

  useEffect(() => {
    if (!trackingCodeFromUrl || typeof window === "undefined") return
    const dedupeKey = `social_track_click:${subdomain}:${trackingCodeFromUrl}`
    if (window.sessionStorage.getItem(dedupeKey)) return
    window.sessionStorage.setItem(dedupeKey, "1")
    void fetch(`/api/booking/${subdomain}/track-link-click`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trackingCode: trackingCodeFromUrl })
    }).catch(() => {
      window.sessionStorage.removeItem(dedupeKey)
    })
  }, [subdomain, trackingCodeFromUrl])

  useEffect(() => {
    if (typeof window === "undefined") return
    const syncMobileState = () => setIsCompactMobile(window.innerWidth < 430)
    syncMobileState()
    window.addEventListener("resize", syncMobileState)
    return () => window.removeEventListener("resize", syncMobileState)
  }, [])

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

  useEffect(() => {
    if ((!bookingComplete && !paymentSuccess) || typeof window === "undefined") return
    window.sessionStorage.removeItem(`social_tracking_code:${subdomain}`)
  }, [bookingComplete, paymentSuccess, subdomain])

  useEffect(() => {
    async function fetchData() {
      try {
        const res = await fetch(`/api/booking/${subdomain}/data`, {
          cache: "no-store",
        })
        if (!res.ok) throw new Error("Studio not found")
        const data = await res.json()
        setStudioData(data)
      } catch {
        router.push("/")
      }
      setLoading(false)
    }
    fetchData()
  }, [subdomain, router])

  useEffect(() => startEmbedAutoResize(), [])

  useEffect(() => {
    async function checkAuth() {
      try {
        const res = await fetch(`/api/booking/${subdomain}/me`, {
          headers: embedAuthHeaders,
        })
        if (res.ok) {
          const data = await res.json()
          setClient(data)
        }
      } catch {}
    }
    checkAuth()
  }, [subdomain, embedAuthHeaders])

  // Handle payment success
  useEffect(() => {
    if (paymentSuccess && sessionId) {
      // Fetch booking details from session
      async function fetchBookingDetails() {
        try {
          const res = await fetch(`/api/booking/${subdomain}/session/${sessionId}`)
          if (res.ok) {
            const data = await res.json()
            setBookingDetails(data)
          }
        } catch (error) {
          console.error("Error fetching booking details:", error)
        }
        setBookingComplete(true)
      }
      fetchBookingDetails()
    }
  }, [paymentSuccess, sessionId, subdomain])

  useEffect(() => {
    if (step === "time" && selectedLocation && selectedClass && selectedDate) {
      fetchSlots()
    } else if (step === "time" && !selectedDate) {
      setTimeSlots([])
    }
  }, [step, selectedLocation, selectedClass, selectedTeacher, selectedDate])

  useEffect(() => {
    if (bookingType !== "single" && useCredit) {
      setUseCredit(false)
    }
  }, [bookingType, useCredit])

  const resolvedBookingFlow = useMemo(
    () =>
      resolveClassBookingFlow({
        studioConfig: studioData?.bookingFlowConfig,
        classOverride: selectedClass?.bookingFlowConfig,
      }),
    [selectedClass?.bookingFlowConfig, studioData?.bookingFlowConfig]
  )

  const selectedBookingOffer = useMemo(
    () => resolveBookingFlowOffer(resolvedBookingFlow, bookingType, selectedOfferId),
    [bookingType, resolvedBookingFlow, selectedOfferId]
  )

  const singleOffers = resolvedBookingFlow.singleOffers
  const subscriptionOffers = resolvedBookingFlow.subscriptionOffers
  const packOffers = resolvedBookingFlow.packOffers
  const selectedSubscriptionOffer =
    bookingType === "recurring" && selectedBookingOffer && "billingInterval" in selectedBookingOffer
      ? selectedBookingOffer
      : null
  const selectedPackOffer =
    bookingType === "pack" && selectedBookingOffer && "packSize" in selectedBookingOffer
      ? selectedBookingOffer
      : null
  const modeCardDefinitions = [
    {
      mode: "single" as const,
      title: "Single Session",
      description: singleOffers[0]?.description || "Choose a one-off booking option.",
      icon: Calendar,
    },
    {
      mode: "recurring" as const,
      title: "Subscription",
      description:
        subscriptionOffers.length > 1
          ? `Choose from ${subscriptionOffers.length} recurring plans.`
          : subscriptionOffers[0]?.description || "Reserve this class on a recurring schedule.",
      icon: RefreshCw,
    },
    {
      mode: "pack" as const,
      title: "Class Pack",
      description:
        packOffers.length > 1
          ? `Choose from ${packOffers.length} class packs.`
          : packOffers[0]?.description || "Buy credits for future bookings.",
      icon: Sparkles,
    },
  ].filter((entry) => {
    if (entry.mode === "single") {
      return resolvedBookingFlow.enabledModes.includes("single") && singleOffers.length > 0
    }
    if (entry.mode === "recurring") {
      return resolvedBookingFlow.enabledModes.includes("recurring") && subscriptionOffers.length > 0
    }
    return resolvedBookingFlow.enabledModes.includes("pack") && packOffers.length > 0
  })

  function selectBookingMode(mode: BookingFlowMode) {
    const offer = resolveBookingFlowOffer(resolvedBookingFlow, mode, null)
    setBookingType(mode)
    setSelectedOfferId(offer?.id ?? null)
    if (mode === "pack" && offer && "packSize" in offer) {
      setPackSize(offer.packSize)
      setAutoRenew(Boolean(offer.autoRenewEnabled))
    }
    if (mode !== "single") {
      setUseCredit(false)
    }
  }

  function applyBookingFlowDefaultsForClass(classType: ClassType | null) {
    const flow = resolveClassBookingFlow({
      studioConfig: studioData?.bookingFlowConfig,
      classOverride: classType?.bookingFlowConfig,
    })
    setBookingType(flow.defaultSelection.mode)
    setSelectedOfferId(flow.defaultSelection.offerId)
    const defaultOffer = resolveBookingFlowOffer(
      flow,
      flow.defaultSelection.mode,
      flow.defaultSelection.offerId
    )
    if (defaultOffer && "packSize" in defaultOffer) {
      setPackSize(defaultOffer.packSize)
      setAutoRenew(Boolean(defaultOffer.autoRenewEnabled))
    } else {
      setPackSize(flow.packSizes[0] || 1)
      setAutoRenew(false)
    }
  }

  useEffect(() => {
    if (!resolvedBookingFlow.enabledModes.includes(bookingType)) {
      setBookingType(resolvedBookingFlow.defaultSelection.mode)
    }
    const fallbackOffer = resolveBookingFlowOffer(
      resolvedBookingFlow,
      bookingType,
      selectedOfferId ?? resolvedBookingFlow.defaultSelection.offerId
    )
    if (fallbackOffer?.id !== selectedOfferId) {
      setSelectedOfferId(fallbackOffer?.id ?? null)
    }
    const nextPackSize =
      bookingType === "pack" && fallbackOffer && "packSize" in fallbackOffer
        ? fallbackOffer.packSize
        : resolvedBookingFlow.packSizes[0] || 1
    if (nextPackSize !== packSize) {
      setPackSize(nextPackSize)
    }
    const packAutoRenewEnabled =
      bookingType === "pack" && fallbackOffer && "autoRenewEnabled" in fallbackOffer
        ? fallbackOffer.autoRenewEnabled
        : resolvedBookingFlow.autoRenewPackEnabled
    if (!packAutoRenewEnabled && autoRenew) {
      setAutoRenew(false)
    }
  }, [autoRenew, bookingType, packSize, resolvedBookingFlow, selectedOfferId])

  useEffect(() => {
    if (bookingType !== "single") return
    if ((client?.credits || 0) > 0) {
      setUseCredit(true)
      return
    }
    setUseCredit(false)
  }, [bookingType, client?.credits])

  useEffect(() => {
    if (!classSessionIdFromUrl || !studioData || selectedSlot?.id === classSessionIdFromUrl) return
    const classSessionId = classSessionIdFromUrl

    let cancelled = false
    async function preselectClassSession() {
      try {
        const res = await fetch(
          `/api/booking/${subdomain}/slots?classSessionId=${encodeURIComponent(classSessionId)}`
        )
        if (!res.ok) return

        const slots: TimeSlot[] = await res.json()
        const slot = slots[0]
        if (!slot || cancelled) return

        setSelectedLocation(slot.location)
        setSelectedClass(slot.classType)
        applyBookingFlowDefaultsForClass(slot.classType)
        setSelectedTeacher(slot.teacher)
        setSelectedDate(slot.startTime.split("T")[0] || "")
        setSelectedSlot(slot)
        setWaitlistIntent(false)
        setWaitlistClaim(null)
        setWaitlistClaimError(null)
        setStep("checkout")
      } catch {
        // Leave normal booking flow intact if preselect fails.
      }
    }

    void preselectClassSession()
    return () => {
      cancelled = true
    }
  }, [classSessionIdFromUrl, selectedSlot?.id, studioData, subdomain])

  useEffect(() => {
    if (!waitlistClaimIdFromUrl || !studioData || !client) return
    const claimId = waitlistClaimIdFromUrl

    let cancelled = false
    async function fetchWaitlistClaim() {
      setWaitlistClaimLoading(true)
      setWaitlistClaimError(null)
      try {
        const res = await fetch(
          `/api/booking/${subdomain}/waitlist/${encodeURIComponent(claimId)}`,
          { headers: embedAuthHeaders }
        )
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data?.canClaim) {
          throw new Error(data?.error || "This waitlist claim is no longer available.")
        }
        if (cancelled) return

        const slot = data.classSession as TimeSlot
        setSelectedLocation(slot.location)
        setSelectedClass(slot.classType)
        applyBookingFlowDefaultsForClass(slot.classType)
        setSelectedTeacher(slot.teacher)
        setSelectedDate(slot.startTime.split("T")[0] || "")
        setSelectedSlot(slot)
        setWaitlistIntent(false)
        setWaitlistClaim(data as WaitlistClaim)
        setStep("checkout")
      } catch (error) {
        if (cancelled) return
        setWaitlistClaim(null)
        setWaitlistClaimError(error instanceof Error ? error.message : "This waitlist claim is no longer available.")
      } finally {
        if (!cancelled) {
          setWaitlistClaimLoading(false)
        }
      }
    }

    void fetchWaitlistClaim()
    return () => {
      cancelled = true
    }
  }, [waitlistClaimIdFromUrl, client?.id, studioData, subdomain, embedAuthHeaders])

  async function fetchSlots() {
    const requestId = ++slotsRequestIdRef.current
    setSlotsLoading(true)
    try {
      const searchParams = new URLSearchParams({
        locationId: selectedLocation!.id,
        classTypeId: selectedClass!.id,
        ...(selectedTeacher && { teacherId: selectedTeacher.id }),
        ...(selectedDate && { date: selectedDate })
      })
      const res = await fetch(`/api/booking/${subdomain}/slots?${searchParams}`, {
        cache: "no-store",
      })
      const data = await res.json()
      if (requestId !== slotsRequestIdRef.current) return
      setTimeSlots(data)
    } catch {
      if (requestId !== slotsRequestIdRef.current) return
      setTimeSlots([])
    }
    if (requestId === slotsRequestIdRef.current) {
      setSlotsLoading(false)
    }
  }

  function getAvailableDates() {
    const dates: { date: string; label: string; subLabel?: string; isToday: boolean; isTomorrow: boolean }[] = []
    const today = new Date()
    for (let i = 0; i < 14; i++) {
      const date = new Date(today)
      date.setDate(today.getDate() + i)
      const dateStr = date.toISOString().split("T")[0]
      const weekday = date.toLocaleDateString("en-US", { weekday: "short" })
      const monthDay = date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
      dates.push({
        date: dateStr,
        label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : `${weekday}, ${monthDay}`,
        subLabel: i <= 1 ? undefined : undefined,
        isToday: i === 0,
        isTomorrow: i === 1
      })
    }
    return dates
  }

  const availableDates = getAvailableDates()
  const tomorrowDate = availableDates.find((d) => d.isTomorrow)?.date ?? availableDates[0]?.date ?? ""
  const visibleDateCount = isCompactMobile ? 3 : 5
  const maxDateOffset = Math.max(0, availableDates.length - visibleDateCount)
  const visibleDates = availableDates.slice(dateOffset, dateOffset + visibleDateCount)

  useEffect(() => {
    if (dateOffset > maxDateOffset) {
      setDateOffset(maxDateOffset)
    }
  }, [dateOffset, maxDateOffset])

  useEffect(() => {
    if (step !== "time" || selectedDate || !tomorrowDate) return
    setSelectedDate(tomorrowDate)
    setDateOffset(0)
  }, [step, selectedDate, tomorrowDate])

  function selectLocationAndContinue(loc: Location) {
    setSelectedLocation(loc)
    setSelectedClass(null)
    setSelectedTeacher(null)
    setSelectedSlot(null)
    setSelectedDate("")
    setWaitlistIntent(false)
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setStep("class")
  }

  function selectClassAndContinue(ct: ClassType) {
    setSelectedClass(ct)
    applyBookingFlowDefaultsForClass(ct)
    setSelectedTeacher(null)
    setSelectedSlot(null)
    setSelectedDate("")
    setWaitlistIntent(false)
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setStep("teacher")
  }

  function selectTeacherAndContinue(t: Teacher | null) {
    setSelectedTeacher(t)
    setSelectedSlot(null)
    setSelectedDate((prev) => prev || tomorrowDate)
    setDateOffset(0)
    setWaitlistIntent(false)
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setStep("time")
  }

  function selectSlotAndContinue(slot: TimeSlot) {
    setSelectedSlot(slot)
    setWaitlistIntent(Boolean(slot.isFull && slot.canJoinWaitlist))
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setStep("checkout")
  }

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
        body: JSON.stringify(authForm)
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Authentication failed")
      }

      const data = await res.json()
      if (typeof data?.token === "string" && typeof window !== "undefined") {
        window.localStorage.setItem(`embed_client_token:${subdomain}`, data.token)
        setEmbedClientToken(data.token)
      }
      setClient(data)
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed")
    }
    setAuthLoading(false)
  }

  async function handleLogout() {
    await fetch(`/api/booking/${subdomain}/logout`, { method: "POST" })
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(`embed_client_token:${subdomain}`)
    }
    setEmbedClientToken(null)
    setClient(null)
  }

  // Create PaymentIntent when user is logged in and on checkout step with Stripe enabled
  useEffect(() => {
    async function createPaymentIntent() {
      if (step !== "checkout" || !client || !selectedSlot || !studioData?.stripeEnabled || clientSecret) return
      if (waitlistIntent) return
      if (bookingType === "single" && useCredit) return
      
      setCreatingPaymentIntent(true)
      setPaymentError(null)

      try {
        const res = await fetch(`/api/booking/${subdomain}/create-payment-intent`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            classSessionId: selectedSlot.id,
            clientEmail: client.email,
            clientFirstName: client.firstName,
            clientLastName: client.lastName,
            trackingCode: activeTrackingCode,
            bookingType,
            offerId: selectedBookingOffer?.id,
            packSize: bookingType === "pack" ? packSize : undefined,
            autoRenew: bookingType === "pack" ? autoRenew : undefined,
            waitlistClaimId: waitlistClaim?.id,
          })
        })

        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || "Failed to initialize payment")
        }

        const data = await res.json()
        setClientSecret(data.clientSecret)
        setPaymentId(data.paymentId)
        setConnectedAccountId(data.connectedAccountId)
      } catch (err) {
        setPaymentError(err instanceof Error ? err.message : "Failed to initialize payment")
      }
      setCreatingPaymentIntent(false)
    }

    createPaymentIntent()
  }, [
    step,
    client,
    selectedSlot,
    studioData?.stripeEnabled,
    subdomain,
    clientSecret,
    activeTrackingCode,
    bookingType,
    selectedBookingOffer?.id,
    packSize,
    autoRenew,
    useCredit,
    waitlistIntent,
    waitlistClaim?.id,
  ])

  useEffect(() => {
    if (step !== "checkout") return
    setClientSecret(null)
    setPaymentId(null)
    setConnectedAccountId(null)
    setPaymentError(null)
  }, [step, bookingType, selectedBookingOffer?.id, packSize, autoRenew, useCredit, selectedSlot?.id, waitlistIntent, waitlistClaim?.id])

  // Handle successful payment completion
  function handlePaymentSuccess(bookingData: BookingDetails) {
    setBookingDetails(bookingData)
    setBookingComplete(true)
  }

  async function handleConfirmBooking() {
    if (!selectedSlot || !client) return
    setBookingLoading(true)

    try {
      // Free booking (no Stripe) - payment handled by embedded form when Stripe is enabled
      const res = await fetch(`/api/booking/${subdomain}/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...embedAuthHeaders },
        body: JSON.stringify({
          classSessionId: selectedSlot.id,
          bookingType,
          offerId: selectedBookingOffer?.id,
          packSize: bookingType === "pack" ? packSize : undefined,
          autoRenew: bookingType === "pack" ? autoRenew : undefined,
          useCredit: bookingType === "single" ? useCredit : false,
          trackingCode: activeTrackingCode,
          waitlistClaimId: waitlistClaim?.id,
        })
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Booking failed")
      }

      router.push(`/${subdomain}/embed/account`)
    } catch (err) {
      alert(err instanceof Error ? err.message : "Booking failed")
    }
    setBookingLoading(false)
  }

  async function handleJoinWaitlist() {
    if (!selectedSlot || !client) return
    setJoiningWaitlist(true)
    setWaitlistClaimError(null)

    try {
      const res = await fetch(`/api/booking/${subdomain}/waitlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...embedAuthHeaders },
        body: JSON.stringify({ classSessionId: selectedSlot.id }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.error || "Failed to join waitlist")
      }

      setWaitlistSuccess({
        position: data.position,
        message: data.message,
        classDetails: data.classDetails,
      })
    } catch (error) {
      setWaitlistClaimError(error instanceof Error ? error.message : "Failed to join waitlist")
    } finally {
      setJoiningWaitlist(false)
    }
  }

  function calculatePrice() {
    if (!selectedClass) return 0
    return calculateBookingFlowPrice({
      basePrice: selectedClass.price,
      bookingType,
      flow: resolvedBookingFlow,
      packSize,
      offerId: selectedBookingOffer?.id,
    })
  }

  if (loading || !studioData) {
    return (
      <div
        className="booking-font-scope flex items-center justify-center bg-transparent py-10"
        style={{ "--booking-font-family": embedFontFamily } as React.CSSProperties}
      >
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-violet-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-gray-500">Loading...</p>
        </div>
      </div>
    )
  }

  // Show booking success screen
  if (bookingComplete || paymentSuccess) {
    return (
      <div
        className="booking-font-scope bg-transparent flex items-center justify-center p-4"
        style={{ "--booking-font-family": embedFontFamily } as React.CSSProperties}
      >
        <Card className="border-0 shadow-none bg-transparent max-w-md w-full">
          <CardContent className="p-8 text-center">
            {/* Success Icon */}
            <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <CheckCircle className="h-10 w-10 text-emerald-600" />
            </div>
            
            <h1 className="text-2xl font-bold text-gray-900 mb-2">Booking Confirmed!</h1>
            <p className="text-gray-500 mb-6">Your class has been booked successfully.</p>

            {/* Booking Details */}
            {bookingDetails ? (
              <div className="bg-gray-50 rounded-xl p-4 mb-6 text-left">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-violet-100 rounded-lg flex items-center justify-center">
                      <CalendarCheck className="h-5 w-5 text-violet-600" />
                    </div>
                    <div>
                      <p className="font-medium text-gray-900">{bookingDetails.className}</p>
                      <p className="text-sm text-gray-500">{bookingDetails.date} at {bookingDetails.time}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
                      <MapPin className="h-5 w-5 text-blue-600" />
                    </div>
                    <div>
                      <p className="font-medium text-gray-900">{bookingDetails.location}</p>
                      <p className="text-sm text-gray-500">with {bookingDetails.teacher}</p>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-gray-50 rounded-xl p-4 mb-6">
                <p className="text-gray-600">Your booking details have been sent to your email.</p>
              </div>
            )}

            {/* Email Confirmation Notice */}
            <div className="flex items-center gap-2 justify-center text-sm text-gray-500 mb-6">
              <Mail className="h-4 w-4" />
              <span>A confirmation email has been sent to you</span>
            </div>

            {/* Actions */}
            <div className="space-y-3">
              <Button 
                onClick={() => router.push(`/${subdomain}/embed/account`)}
                className="w-full bg-violet-600 hover:bg-violet-700"
              >
                View My Bookings
              </Button>
              <Button 
                variant="outline"
                onClick={() => {
                  setBookingComplete(false)
                  router.push(`/${subdomain}/embed`)
                }}
                className="w-full"
              >
                Book Another Class
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (waitlistSuccess) {
    return (
      <div
        className="booking-font-scope bg-transparent flex items-center justify-center p-4"
        style={{ "--booking-font-family": embedFontFamily } as React.CSSProperties}
      >
        <Card className="border-0 shadow-none bg-transparent max-w-md w-full">
          <CardContent className="p-8 text-center">
            <div className="w-20 h-20 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <Clock className="h-10 w-10 text-amber-600" />
            </div>

            <h1 className="text-2xl font-bold text-gray-900 mb-2">You&apos;re On The Waitlist</h1>
            <p className="text-gray-500 mb-6">{waitlistSuccess.message}</p>

            <div className="bg-white rounded-xl p-4 mb-6 text-left space-y-2">
              <p className="text-sm text-gray-500">Position</p>
              <p className="text-lg font-semibold text-gray-900">#{waitlistSuccess.position}</p>
              <div className="pt-3 border-t border-gray-200 space-y-1">
                <p className="font-medium text-gray-900">{waitlistSuccess.classDetails.name}</p>
                <p className="text-sm text-gray-500">
                  {new Date(waitlistSuccess.classDetails.startTime).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    weekday: "long",
                  })}{" "}
                  at{" "}
                  {new Date(waitlistSuccess.classDetails.startTime).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </p>
                <p className="text-sm text-gray-500">
                  {waitlistSuccess.classDetails.location} • {waitlistSuccess.classDetails.teacher}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <Button onClick={() => router.push(`/${subdomain}/embed/account`)} className="w-full bg-violet-600 hover:bg-violet-700">
                View My Account
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setWaitlistSuccess(null)
                  setSelectedSlot(null)
                  setWaitlistIntent(false)
                  router.push(`/${subdomain}/embed`)
                }}
                className="w-full"
              >
                Back To Classes
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Show payment canceled message
  if (paymentCanceled) {
    return (
      <div
        className="booking-font-scope bg-transparent flex items-center justify-center p-4"
        style={{ "--booking-font-family": embedFontFamily } as React.CSSProperties}
      >
        <Card className="border-0 shadow-none bg-transparent max-w-md w-full">
          <CardContent className="p-8 text-center">
            <div className="w-20 h-20 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <CreditCard className="h-10 w-10 text-amber-600" />
            </div>
            
            <h1 className="text-2xl font-bold text-gray-900 mb-2">Payment Canceled</h1>
            <p className="text-gray-500 mb-6">Your payment was canceled. No charges were made.</p>

            <Button 
              onClick={() => router.push(`/${subdomain}/embed`)}
              className="w-full bg-violet-600 hover:bg-violet-700"
            >
              Try Again
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (waitlistClaimIdFromUrl && waitlistClaimLoading && !selectedSlot) {
    return (
      <div
        className="booking-font-scope flex items-center justify-center bg-transparent py-10"
        style={{ "--booking-font-family": embedFontFamily } as React.CSSProperties}
      >
        <div className="text-center">
          <Loader2 className="w-8 h-8 text-violet-600 animate-spin mx-auto mb-4" />
          <p className="text-gray-500">Checking your waitlist claim...</p>
        </div>
      </div>
    )
  }

  if (step === "checkout" && waitlistIntent && selectedSlot) {
    return (
      <div
        className="booking-font-scope bg-transparent p-4"
        style={{ "--booking-font-family": embedFontFamily } as React.CSSProperties}
      >
        <div className="mx-auto max-w-lg space-y-4">
          <Card className="border-0 shadow-none bg-transparent">
            <CardContent className="p-4 sm:p-6 space-y-4">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-amber-600" />
                <h2 className="text-lg font-semibold text-gray-900">This class is full</h2>
              </div>
              <p className="text-sm text-gray-600">
                Join the waitlist and we&apos;ll email you as soon as a spot opens up.
              </p>

              <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-2">
                <p className="font-semibold text-gray-900">{selectedSlot.classType.name}</p>
                <p className="text-sm text-gray-500">
                  {new Date(selectedSlot.startTime).toLocaleDateString("en-US", {
                    weekday: "long",
                    month: "short",
                    day: "numeric",
                  })}{" "}
                  at{" "}
                  {new Date(selectedSlot.startTime).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </p>
                <p className="text-sm text-gray-500">
                  {selectedSlot.location.name} • {selectedSlot.teacher.user.firstName} {selectedSlot.teacher.user.lastName}
                </p>
                {selectedSlot.waitlistCount ? (
                  <p className="text-xs text-amber-700 font-medium">
                    {selectedSlot.waitlistCount} already waiting
                  </p>
                ) : null}
              </div>

              {waitlistClaimError ? (
                <div className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600">
                  {waitlistClaimError}
                </div>
              ) : null}
            </CardContent>
          </Card>

          {!client ? (
            <Card className="border-0 shadow-none bg-transparent">
              <CardContent className="p-4 sm:p-6">
                <p className="font-medium text-gray-900 mb-4">
                  {authMode === "login" ? "Sign in to join the waitlist" : "Create an account to join the waitlist"}
                </p>
                <form onSubmit={handleAuth} className="space-y-4">
                  {authError && <div className="p-3 text-sm text-red-600 bg-red-50 rounded-lg">{authError}</div>}
                  {authMode === "register" && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <Label>First Name</Label>
                          <Input value={authForm.firstName} onChange={(e) => setAuthForm({ ...authForm, firstName: e.target.value })} required />
                        </div>
                        <div>
                          <Label>Last Name</Label>
                          <Input value={authForm.lastName} onChange={(e) => setAuthForm({ ...authForm, lastName: e.target.value })} required />
                        </div>
                      </div>
                      <div>
                        <Label>Health Issues (Optional)</Label>
                        <Textarea
                          value={authForm.healthIssues}
                          onChange={(e) => setAuthForm({ ...authForm, healthIssues: e.target.value })}
                          rows={3}
                        />
                      </div>
                      <div>
                        <Label>Notes for Teachers (Optional)</Label>
                        <Textarea
                          value={authForm.classNotes}
                          onChange={(e) => setAuthForm({ ...authForm, classNotes: e.target.value })}
                          rows={3}
                        />
                      </div>
                    </div>
                  )}
                  <div>
                    <Label>Email</Label>
                    <Input type="email" value={authForm.email} onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })} required />
                  </div>
                  <div>
                    <Label>Password</Label>
                    <Input type="password" value={authForm.password} onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} required />
                  </div>
                  <Button type="submit" className="w-full bg-violet-600 hover:bg-violet-700" disabled={authLoading}>
                    {authLoading ? "Loading..." : authMode === "login" ? "Sign In" : "Create Account"}
                  </Button>
                  <p className="text-center text-sm text-gray-500">
                    {authMode === "login" ? (
                      <>Don&apos;t have an account? <button type="button" className="text-violet-600 hover:underline" onClick={() => setAuthMode("register")}>Sign up</button></>
                    ) : (
                      <>Already have an account? <button type="button" className="text-violet-600 hover:underline" onClick={() => setAuthMode("login")}>Sign in</button></>
                    )}
                  </p>
                </form>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-0 shadow-none bg-transparent">
              <CardContent className="p-4 sm:p-6 space-y-4">
                <div>
                  <p className="font-medium text-gray-900">Joining as</p>
                  <p className="text-sm text-violet-600 break-all">{client.email}</p>
                </div>
                <Button
                  onClick={handleJoinWaitlist}
                  disabled={joiningWaitlist}
                  className="w-full h-12 bg-violet-600 hover:bg-violet-700 text-lg"
                >
                  {joiningWaitlist ? "Joining waitlist..." : "Join Waitlist"}
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    )
  }

  const currentStepIndex = STEPS.indexOf(step)
  const primaryColor = resolveStudioPrimaryColor(studioData.primaryColor)
  const studioCurrency = (studioData.stripeCurrency || "usd").toLowerCase()
  const formatPrice = (amount: number) => formatCurrency(amount, studioCurrency)
  const accentBadgeStyle = {
    backgroundColor: primaryColor,
    color: "#ffffff",
    borderColor: primaryColor,
  }
  const accentTextStyle = { color: primaryColor }
  const totalPrice = bookingType === "single" && useCredit ? 0 : calculatePrice()

  return (
    <div
      className="booking-font-scope bg-transparent"
      style={
        {
          "--booking-font-family": embedFontFamily,
          background: "transparent",
        } as React.CSSProperties
      }
    >
      {/* Header */}
      <div
        className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pt-8 pb-6 text-center"
        style={{ background: "transparent" }}
      >
        <h1 className="text-2xl font-bold text-gray-900">Book a Class</h1>
        <p className="text-gray-500 mt-1">{studioData.name}</p>
      </div>

      {waitlistClaim ? (
        <div className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pb-4">
          <div className="rounded-2xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            Your waitlist spot is reserved until{" "}
            <strong>
              {waitlistClaim.expiresAt
                ? new Date(waitlistClaim.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
                : "soon"}
            </strong>
            . Complete your booking before it expires.
          </div>
        </div>
      ) : null}

      {!waitlistClaim && waitlistClaimError ? (
        <div className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pb-4">
          <div className="rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
            {waitlistClaimError}
          </div>
        </div>
      ) : null}

      {/* Progress Steps */}
      <div className="flex flex-wrap items-center justify-center gap-3 pb-6">
        {STEPS.map((s, i) => {
          const Icon = stepIcons[s]
          const isCompleted = i < currentStepIndex
          const isCurrent = i === currentStepIndex
          return (
            <div
              key={s}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${
                isCompleted
                  ? "bg-violet-600 text-white"
                  : isCurrent
                  ? "bg-violet-600 text-white"
                  : "bg-white border-2 border-gray-200 text-gray-400"
              }`}
            >
              {isCompleted ? <Check className="w-5 h-5" /> : <Icon className="w-5 h-5" />}
            </div>
          )
        })}
      </div>

      {/* Breadcrumb */}
      {(selectedLocation || selectedClass) && step !== "location" && (
        <div
          className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pb-4"
          style={{ background: "transparent" }}
        >
          <div className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-2.5 text-sm">
            {selectedLocation && (
              <span className="flex items-center gap-1.5 text-gray-500">
                <MapPin className="w-4 h-4" />
                {selectedLocation.name}
              </span>
            )}
            {selectedClass && (
              <span className="flex items-center gap-1.5 text-gray-500">
                <Link2 className="w-4 h-4" />
                {selectedClass.name}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Content */}
      <div
        className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 py-6"
        style={{ background: "transparent" }}
      >
        {/* Back Button */}
        {step !== "location" && (
          <button
            onClick={() => setStep(STEPS[currentStepIndex - 1])}
            className="flex items-center gap-1 text-gray-500 hover:text-gray-700 mb-5 text-sm"
          >
            <ChevronLeft className="w-4 h-4" />
            Back
          </button>
        )}

        {/* Location Step */}
        {step === "location" && (
          <Card className="border-0 shadow-none bg-transparent">
            <CardContent className="p-3 sm:p-6">
              <div className="flex items-center gap-2 mb-6">
                <MapPin className="w-5 h-5 text-violet-600" />
                <h2 className="text-lg font-semibold">Select Location</h2>
              </div>
              <div className="space-y-3">
                {studioData.locations.map((loc) => (
                  <button
                    key={loc.id}
                    onClick={() => selectLocationAndContinue(loc)}
                    className="w-full p-4 border border-gray-200 rounded-2xl bg-white hover:border-violet-300 hover:bg-violet-50/30 transition-all flex items-start sm:items-center justify-between gap-3 text-left"
                  >
                    <div>
                      <p className="font-medium text-gray-900">{loc.name}</p>
                      <p className="text-sm text-gray-500">{loc.address}, {loc.city}, {loc.state}</p>
                    </div>
                    <ChevronRight className="w-5 h-5 text-gray-300" />
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Class Step */}
        {step === "class" && (
          <Card className="border-0 shadow-none bg-transparent">
            <CardContent className="p-3 sm:p-6">
              <div className="flex items-center gap-2 mb-6">
                <Link2 className="w-5 h-5 text-violet-600" />
                <h2 className="text-lg font-semibold">Select Class Type</h2>
              </div>
              <div className="space-y-3">
                {studioData.classTypes.map((ct) => (
                  <button
                    key={ct.id}
                    onClick={() => selectClassAndContinue(ct)}
                    className="w-full p-4 border border-gray-200 rounded-2xl bg-white hover:border-violet-300 hover:bg-violet-50/30 transition-all text-left"
                  >
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <p className="font-medium text-gray-900">{ct.name}</p>
                        <p className="text-sm text-gray-500 mt-1">{ct.description}</p>
                        <div className="flex items-center gap-3 mt-2 text-sm text-gray-500">
                          <span className="flex items-center gap-1">
                            <Clock className="w-4 h-4" />
                            {ct.duration} min
                          </span>
                          <span className="font-medium text-gray-900">{formatPrice(ct.price)}</span>
                        </div>
                      </div>
                      <ChevronRight className="w-5 h-5 text-gray-300 mt-1" />
                    </div>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Teacher Step */}
        {step === "teacher" && (
          <Card className="border-0 shadow-none bg-transparent">
            <CardContent className="p-3 sm:p-6">
              <div className="flex items-center gap-2 mb-6">
                <User className="w-5 h-5 text-violet-600" />
                <h2 className="text-lg font-semibold">Select Teacher</h2>
              </div>
              <div className="space-y-3">
                <button
                  onClick={() => selectTeacherAndContinue(null)}
                  className="w-full p-4 border border-gray-200 rounded-2xl bg-white hover:border-violet-300 hover:bg-violet-50/30 transition-all flex items-start sm:items-center justify-between gap-3 text-left"
                >
                  <div>
                    <p className="font-medium text-gray-900">Any Available Teacher</p>
                    <p className="text-sm text-gray-500">Show all available time slots</p>
                  </div>
                  <ChevronRight className="w-5 h-5 text-gray-300" />
                </button>
                {studioData.teachers.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => selectTeacherAndContinue(t)}
                    className="w-full p-4 border border-gray-200 rounded-2xl bg-white hover:border-violet-300 hover:bg-violet-50/30 transition-all flex items-start sm:items-center justify-between gap-3 text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-violet-600 text-white flex items-center justify-center text-sm font-medium shrink-0">
                        {t.user.firstName[0]}{t.user.lastName[0]}
                      </div>
                      <div>
                        <p className="font-medium text-gray-900">{t.user.firstName} {t.user.lastName}</p>
                        <p className="text-sm text-gray-500">{t.bio || "Certified Pilates instructor."}</p>
                      </div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-gray-300" />
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Time Step */}
        {step === "time" && (
          <Card className="border-0 shadow-none bg-transparent">
            <CardContent className="p-3 sm:p-6">
              <div className="flex items-center gap-2 mb-6">
                <Calendar className="w-5 h-5 text-violet-600" />
                <h2 className="text-lg font-semibold">Select Date & Time</h2>
              </div>

              <div className="mb-6">
                <p className="text-sm font-medium text-gray-700 mb-3">Select Date</p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setDateOffset(Math.max(0, dateOffset - 1))}
                    disabled={dateOffset === 0}
                    className="p-1 disabled:opacity-20 transition-opacity"
                  >
                    <ChevronLeft className="w-5 h-5 text-gray-400" />
                  </button>
                  <div className="app-scrollbar flex-1 overflow-x-auto">
                    <div className="flex min-w-max gap-2 pr-1 sm:min-w-0 sm:pr-0">
                      {visibleDates.map((d) => {
                        const isSelected = selectedDate === d.date
                        const dateParts = d.label.split(", ")
                        const weekday = dateParts[0]
                        const monthDay = dateParts[1] || ""
                        const month = monthDay.split(" ")[0]
                        const day = monthDay.split(" ")[1]
                        return (
                          <button
                            key={d.date}
                            onClick={() => setSelectedDate(d.date)}
                            className={`min-h-[64px] min-w-[84px] rounded-xl px-2 py-2 text-center transition-all sm:min-w-0 sm:flex-1 ${
                              isSelected
                                ? "bg-violet-600 text-white"
                                : "bg-gray-100 hover:bg-gray-200 text-gray-700"
                            }`}
                          >
                            {d.isToday || d.isTomorrow ? (
                              <p className={`font-medium whitespace-nowrap ${isCompactMobile ? "text-xs" : "text-sm"}`}>{d.label}</p>
                            ) : (
                              <>
                                <p className="text-xs font-medium">{weekday}, {month}</p>
                                <p className={`${isCompactMobile ? "text-xs" : "text-sm"} font-semibold`}>{day}</p>
                              </>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <button
                    onClick={() => setDateOffset(Math.min(maxDateOffset, dateOffset + 1))}
                    disabled={dateOffset >= maxDateOffset}
                    className="p-1 disabled:opacity-20 transition-opacity"
                  >
                    <ChevronRight className="w-5 h-5 text-gray-400" />
                  </button>
                </div>
              </div>

              <div>
                <p className="text-sm font-medium text-gray-700 mb-3">Available Times</p>
                {slotsLoading ? (
                  <p className="text-gray-500 text-center py-8">Loading times...</p>
                ) : timeSlots.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {timeSlots.map((slot) => (
                      <button
                        key={slot.id}
                        onClick={() => selectSlotAndContinue(slot)}
                        className={`py-4 px-6 border rounded-2xl transition-all text-center ${
                          slot.isFull
                            ? "border-amber-200 bg-amber-50/70 hover:border-amber-300 hover:bg-amber-50"
                            : "border-gray-200 bg-white hover:border-violet-300 hover:bg-violet-50/30"
                        }`}
                      >
                        <p className="font-bold text-gray-900">
                          {new Date(slot.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                        </p>
                        <p className="text-sm text-gray-500">{slot.teacher.user.firstName}</p>
                        <p className={`text-sm ${slot.isFull ? "text-amber-700 font-medium" : "text-gray-400"}`}>
                          {slot.isFull ? "Class full" : `${slot.spotsLeft} spots`}
                        </p>
                        {slot.isFull ? (
                          <p className="text-xs text-amber-700 mt-1">
                            {slot.waitlistCount ? `${slot.waitlistCount} waiting` : "Join waitlist"}
                          </p>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-gray-500 text-center py-8">No classes available. Try another date.</p>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Checkout Step */}
        {step === "checkout" && (
          <div className="space-y-4">
            <Card className="border-0 shadow-none bg-transparent">
              <CardContent className="p-3 sm:p-6">
                <div className="flex items-center gap-2 mb-6">
                  <CreditCard className="w-5 h-5 text-violet-600" />
                  <h2 className="text-lg font-semibold">Complete Booking</h2>
                </div>

                {/* Plan Selection */}
                <div className="mb-6">
                  <p className="mb-3 text-sm font-medium text-gray-700">Choose Your Plan</p>
                  <div className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-3">
                      {modeCardDefinitions.map((modeOption) => {
                        const Icon = modeOption.icon
                        const selected = bookingType === modeOption.mode
                        return (
                          <button
                            key={modeOption.mode}
                            type="button"
                            onClick={() => selectBookingMode(modeOption.mode)}
                            className={`rounded-xl border bg-white p-4 text-left transition-all ${
                              selected ? "shadow-sm" : "hover:border-gray-300"
                            }`}
                            style={
                              selected
                                ? {
                                    borderColor: primaryColor,
                                    backgroundColor: `${primaryColor}10`,
                                  }
                                : undefined
                            }
                          >
                            <div className="flex items-start gap-3">
                              <div
                                className="flex h-10 w-10 items-center justify-center rounded-lg"
                                style={
                                  selected
                                    ? { backgroundColor: primaryColor, color: "#ffffff" }
                                    : { backgroundColor: "#f3f4f6", color: "#4b5563" }
                                }
                              >
                                <Icon className="h-5 w-5" />
                              </div>
                              <div className="min-w-0">
                                <p className="font-medium text-gray-900">{modeOption.title}</p>
                                <p className="mt-1 text-sm text-gray-500">{modeOption.description}</p>
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>

                    {bookingType === "single" && singleOffers.length > 0 ? (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-400">Single Session Options</p>
                        {singleOffers.map((offer) => {
                          const selected = selectedBookingOffer?.id === offer.id
                          const offerPrice = calculateBookingFlowPrice({
                            basePrice: selectedClass?.price || 0,
                            bookingType: "single",
                            flow: resolvedBookingFlow,
                            offerId: offer.id,
                          })
                          return (
                            <button
                              key={offer.id}
                              onClick={() => setSelectedOfferId(offer.id)}
                              className={`w-full rounded-xl border bg-white p-4 text-left transition-all ${
                                selected ? "shadow-sm" : "hover:border-gray-300"
                              }`}
                              style={
                                selected
                                  ? {
                                      borderColor: primaryColor,
                                      backgroundColor: `${primaryColor}10`,
                                    }
                                  : undefined
                              }
                            >
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex items-center gap-3">
                                  <div
                                    className="flex h-10 w-10 items-center justify-center rounded-lg"
                                    style={
                                      selected
                                        ? { backgroundColor: primaryColor, color: "#ffffff" }
                                        : { backgroundColor: "#f3f4f6", color: "#4b5563" }
                                    }
                                  >
                                    <Calendar className="h-5 w-5" />
                                  </div>
                                  <div>
                                    <p className="font-medium text-gray-900">{offer.label}</p>
                                    <p className="text-sm text-gray-500">{offer.description}</p>
                                  </div>
                                </div>
                                <p className="font-semibold text-gray-900">{formatPrice(offerPrice)}</p>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    ) : null}

                    {bookingType === "recurring" && subscriptionOffers.length > 0 ? (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-400">Subscription Options</p>
                        {subscriptionOffers.map((offer) => {
                          const selected = selectedBookingOffer?.id === offer.id
                          const offerPrice = calculateBookingFlowPrice({
                            basePrice: selectedClass?.price || 0,
                            bookingType: "recurring",
                            flow: resolvedBookingFlow,
                            offerId: offer.id,
                          })
                          return (
                            <button
                              key={offer.id}
                              onClick={() => {
                                setSelectedOfferId(offer.id)
                                setUseCredit(false)
                              }}
                              className={`w-full rounded-xl border bg-white p-4 text-left transition-all ${
                                selected ? "shadow-sm" : "hover:border-gray-300"
                              }`}
                              style={
                                selected
                                  ? {
                                      borderColor: primaryColor,
                                      backgroundColor: `${primaryColor}10`,
                                    }
                                  : undefined
                              }
                            >
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex items-center gap-3">
                                  <div
                                    className="flex h-10 w-10 items-center justify-center rounded-lg"
                                    style={
                                      selected
                                        ? { backgroundColor: primaryColor, color: "#ffffff" }
                                        : { backgroundColor: "#f3f4f6", color: "#4b5563" }
                                    }
                                  >
                                    <RefreshCw className="h-5 w-5" />
                                  </div>
                                  <div>
                                    <div className="flex items-center gap-2">
                                      <p className="font-medium text-gray-900">{offer.label}</p>
                                      <Badge className="border-0" style={accentBadgeStyle}>
                                        Save {offer.discountPercent}%
                                      </Badge>
                                    </div>
                                    <p className="text-sm text-gray-500">{offer.description}</p>
                                  </div>
                                </div>
                                <p className="font-semibold text-gray-900">
                                  {formatPrice(offerPrice)}
                                  <span className="text-sm font-normal text-gray-500">
                                    /{offer.intervalCount > 1 ? `${offer.intervalCount} ` : ""}
                                    {offer.billingInterval}
                                    {offer.intervalCount > 1 ? "s" : ""}
                                  </span>
                                </p>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    ) : null}

                    {bookingType === "pack" && packOffers.length > 0 ? (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-400">Choose Your Class Pack</p>
                        {packOffers.map((offer) => {
                          const selected = selectedBookingOffer?.id === offer.id
                          const offerPrice = calculateBookingFlowPrice({
                            basePrice: selectedClass?.price || 0,
                            bookingType: "pack",
                            flow: resolvedBookingFlow,
                            offerId: offer.id,
                          })
                          return (
                            <button
                              key={offer.id}
                              onClick={() => {
                                setSelectedOfferId(offer.id)
                                setPackSize(offer.packSize)
                                setAutoRenew(Boolean(offer.autoRenewEnabled))
                                setUseCredit(false)
                              }}
                              className={`w-full rounded-xl border bg-white p-4 text-left transition-all ${
                                selected ? "shadow-sm" : "hover:border-gray-300"
                              }`}
                              style={
                                selected
                                  ? {
                                      borderColor: primaryColor,
                                      backgroundColor: `${primaryColor}10`,
                                    }
                                  : undefined
                              }
                            >
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex items-center gap-3">
                                  <div
                                    className="flex h-10 w-10 items-center justify-center rounded-lg"
                                    style={
                                      selected
                                        ? { backgroundColor: primaryColor, color: "#ffffff" }
                                        : { backgroundColor: "#f3f4f6", color: "#4b5563" }
                                    }
                                  >
                                    <Sparkles className="h-5 w-5" />
                                  </div>
                                  <div>
                                    <div className="flex items-center gap-2">
                                      <p className="font-medium text-gray-900">{offer.label}</p>
                                      <Badge className="border-0" style={accentBadgeStyle}>
                                        {offer.discountPercent}% off
                                      </Badge>
                                    </div>
                                    <p className="text-sm text-gray-500">{offer.description}</p>
                                  </div>
                                </div>
                                <p className="font-semibold text-gray-900">{formatPrice(offerPrice)}</p>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    ) : null}
                  </div>
                </div>

                {bookingType === "recurring" && selectedSubscriptionOffer ? (
                  <div className="mb-6 rounded-xl bg-white p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <RefreshCw className="h-4 w-4 text-violet-600" />
                      <p className="font-medium text-gray-900">{selectedSubscriptionOffer.label}</p>
                    </div>
                    <div className="space-y-2 text-sm text-gray-600">
                      <p className="flex items-center gap-2">
                        <Check className="h-4 w-4 text-violet-600" />
                        Same class every {selectedSlot ? new Date(selectedSlot.startTime).toLocaleDateString("en-US", { weekday: "long" }) : "cycle"} at {selectedSlot ? new Date(selectedSlot.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}
                      </p>
                      <p className="flex items-center gap-2">
                        <Check className="h-4 w-4 text-violet-600" />
                        {describeSubscriptionCadence(selectedSubscriptionOffer)} billing - cancel anytime
                      </p>
                      <p className="flex items-center gap-2">
                        <Check className="h-4 w-4 text-violet-600" />
                        {selectedSubscriptionOffer.discountPercent}% discount on each renewal
                      </p>
                    </div>
                  </div>
                ) : null}

                {bookingType === "pack" && selectedPackOffer ? (
                  <div className="mb-6 rounded-xl bg-white p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-violet-600" />
                      <p className="font-medium text-gray-900">{selectedPackOffer.label}</p>
                    </div>
                    <div className="mb-4 space-y-2 text-sm text-gray-600">
                      <p>{selectedPackOffer.description}</p>
                      <p>
                        {selectedPackOffer.packSize} total credits with {selectedPackOffer.discountPercent}% off the normal class price.
                      </p>
                    </div>
                    <div className="flex flex-col gap-3 rounded-lg border bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-2 sm:items-center">
                        <RefreshCw className="h-4 w-4 text-gray-400" />
                        <div>
                          <p className="text-sm font-medium text-gray-900">Auto-renew pack</p>
                          <p className="text-xs text-gray-500">Automatically buy another when empty</p>
                        </div>
                      </div>
                      {selectedPackOffer.autoRenewEnabled ? (
                        <Switch
                          checked={autoRenew}
                          onCheckedChange={setAutoRenew}
                          className="data-[state=checked]:bg-[var(--studio-primary)] focus-visible:ring-[var(--studio-primary)]"
                          style={{ "--studio-primary": primaryColor } as React.CSSProperties}
                        />
                      ) : (
                        <Badge variant="outline" className="rounded-full border-gray-200 text-gray-500">
                          Disabled
                        </Badge>
                      )}
                    </div>
                    <p className="mt-3 text-xs text-gray-500">
                      Your selected class will be booked now, and the remaining {Math.max(selectedPackOffer.packSize - 1, 0)} credit{selectedPackOffer.packSize - 1 === 1 ? "" : "s"} will be added to your account for future bookings.
                      Book as normal after this and your credits will apply automatically when you choose to use one.
                    </p>
                  </div>
                ) : null}

                {/* Order Summary */}
                <div className="border-t pt-4">
                  <p className="font-medium text-gray-900 mb-3">Order Summary</p>
                  <div className="space-y-2 text-sm">
                    {selectedBookingOffer ? (
                      <div className="flex justify-between">
                        <span className="text-gray-500">Plan</span>
                        <span className="text-gray-900">{selectedBookingOffer.label}</span>
                      </div>
                    ) : null}
                    <div className="flex justify-between">
                      <span className="text-gray-500">Class</span>
                      <span className="text-gray-900">{selectedClass?.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Location</span>
                      <span className="text-gray-900">{selectedLocation?.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">{bookingType === "pack" ? "First Class" : "Date & Time"}</span>
                      <span className="text-gray-900">
                        {selectedSlot && new Date(selectedSlot.startTime).toLocaleDateString("en-US", { month: "short", day: "numeric" })} at {selectedSlot && new Date(selectedSlot.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                      </span>
                    </div>
                    {bookingType === "recurring" && (
                      <div className="flex justify-between">
                        <span className="text-gray-500">Schedule</span>
                        <span className="text-gray-900">
                          Every {selectedSlot && new Date(selectedSlot.startTime).toLocaleDateString("en-US", { weekday: "long" })}
                        </span>
                      </div>
                    )}
                    {bookingType === "pack" && (
                      <>
                        <div className="flex justify-between">
                          <span className="text-gray-500">Pack Size</span>
                          <span className="text-gray-900">{selectedPackOffer?.packSize ?? packSize} classes</span>
                        </div>
                        {autoRenew && selectedPackOffer?.autoRenewEnabled && (
                          <div className="flex justify-between">
                            <span className="text-gray-500">Auto-renew</span>
                            <span style={accentTextStyle}>Enabled</span>
                          </div>
                        )}
                      </>
                    )}
                    <div className="flex justify-between">
                      <span className="text-gray-500">Instructor</span>
                      <span className="text-gray-900">{selectedSlot?.teacher.user.firstName} {selectedSlot?.teacher.user.lastName}</span>
                    </div>
                    <div className="flex justify-between pt-2 border-t">
                      <span className="text-gray-500">
                        {bookingType === "recurring"
                          ? `${selectedSubscriptionOffer?.label ?? "Subscription"} Payment`
                          : bookingType === "pack"
                            ? `Total (${selectedPackOffer?.packSize ?? packSize} classes)`
                            : "Total"}
                      </span>
                      <span className="flex items-center gap-2">
                        {bookingType === "recurring" && (
                          <span className="text-gray-400 line-through">{formatPrice(selectedClass?.price ?? 0)}</span>
                        )}
                        <span
                          className="text-lg font-semibold"
                          style={bookingType === "recurring" ? accentTextStyle : undefined}
                        >
                          {formatPrice(totalPrice)}
                        </span>
                      </span>
                    </div>
                    {bookingType === "single" && useCredit && (
                      <p className="text-xs" style={accentTextStyle}>Using 1 class credit for this booking.</p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Auth / Booking */}
            {!client ? (
              <Card className="border-0 shadow-none bg-transparent">
                <CardContent className="p-6">
                  <p className="font-medium text-gray-900 mb-4">{authMode === "login" ? "Sign in to complete booking" : "Create an account"}</p>
                  <form onSubmit={handleAuth} className="space-y-4">
                    {authError && <div className="p-3 text-sm text-red-600 bg-red-50 rounded-lg">{authError}</div>}
                    {authMode === "register" && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <Label>First Name</Label>
                            <Input value={authForm.firstName} onChange={(e) => setAuthForm({ ...authForm, firstName: e.target.value })} required />
                          </div>
                          <div>
                            <Label>Last Name</Label>
                            <Input value={authForm.lastName} onChange={(e) => setAuthForm({ ...authForm, lastName: e.target.value })} required />
                          </div>
                        </div>
                        <div>
                          <Label>Health Issues (Optional)</Label>
                          <Textarea
                            value={authForm.healthIssues}
                            onChange={(e) => setAuthForm({ ...authForm, healthIssues: e.target.value })}
                            placeholder="Injuries, pregnancy, conditions, or movement limitations"
                            rows={3}
                          />
                        </div>
                        <div>
                          <Label>Notes for Teachers (Optional)</Label>
                          <Textarea
                            value={authForm.classNotes}
                            onChange={(e) => setAuthForm({ ...authForm, classNotes: e.target.value })}
                            placeholder="Anything your teachers should know before class"
                            rows={3}
                          />
                        </div>
                        <p className="text-xs text-gray-500">
                          These notes are visible to teachers before class.
                        </p>
                      </div>
                    )}
                    <div>
                      <Label>Email</Label>
                      <Input type="email" value={authForm.email} onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })} required />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <Label>Password</Label>
                        {authMode === "login" && (
                          <a href={`/${subdomain}/forgot-password`} className="text-xs text-violet-600 hover:underline">Forgot password?</a>
                        )}
                      </div>
                      <Input type="password" value={authForm.password} onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} required />
                    </div>
                    <Button type="submit" className="w-full bg-violet-600 hover:bg-violet-700" disabled={authLoading}>
                      {authLoading ? "Loading..." : authMode === "login" ? "Sign In" : "Create Account"}
                    </Button>
                    <p className="text-center text-sm text-gray-500">
                      {authMode === "login" ? (
                        <>Don&apos;t have an account? <button type="button" className="text-violet-600 hover:underline" onClick={() => setAuthMode("register")}>Sign up</button></>
                      ) : (
                        <>Already have an account? <button type="button" className="text-violet-600 hover:underline" onClick={() => setAuthMode("login")}>Sign in</button></>
                      )}
                    </p>
                  </form>
                </CardContent>
              </Card>
            ) : (
              <>
                {/* Booking As */}
                <Card className="border-0 shadow-none bg-transparent">
                  <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="font-medium text-gray-900">Booking as</p>
                      <p className="text-sm text-violet-600">{client.email}</p>
                      {typeof client.credits === "number" && (
                        <p className="text-xs text-gray-500 mt-1">{client.credits} credit{client.credits === 1 ? "" : "s"} available</p>
                      )}
                    </div>
                    <button onClick={handleLogout} className="text-sm text-gray-500 hover:text-gray-700 flex items-center gap-1">
                      <LogOut className="w-4 h-4" />
                      Change
                    </button>
                  </CardContent>
                </Card>

                {bookingType === "single" && (client.credits || 0) > 0 && (
                  <Card className="border-0 shadow-none bg-transparent">
                    <CardContent className="flex items-center justify-between gap-4 p-4">
                      <div>
                        <p className="text-sm font-medium text-gray-900">Use class credit</p>
                        <p className="text-xs text-gray-500">
                          Book this class using 1 credit instead of card payment. This is selected automatically when credits are available.
                        </p>
                      </div>
                      <Switch
                        checked={useCredit}
                        onCheckedChange={setUseCredit}
                        className="data-[state=checked]:bg-[var(--studio-primary)] focus-visible:ring-[var(--studio-primary)]"
                        style={{ "--studio-primary": primaryColor } as React.CSSProperties}
                      />
                    </CardContent>
                  </Card>
                )}

                {/* Payment */}
                <Card className="border-0 shadow-none bg-transparent">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 mb-4">
                      <CreditCard className="w-5 h-5 text-violet-600" />
                      <p className="font-medium text-gray-900">Payment Details</p>
                    </div>
                    {studioData?.stripeEnabled && !(bookingType === "single" && useCredit) ? (
                      creatingPaymentIntent ? (
                        <div className="text-center py-8">
                          <Loader2 className="w-8 h-8 text-violet-600 animate-spin mx-auto mb-3" />
                          <p className="text-gray-500">Initializing secure payment...</p>
                        </div>
                      ) : paymentError ? (
                        <div className="text-center py-4">
                          <p className="text-red-600 mb-2">{paymentError}</p>
                          <Button 
                            variant="outline" 
                            onClick={() => {
                              setClientSecret(null)
                              setPaymentError(null)
                            }}
                          >
                            Try Again
                          </Button>
                        </div>
                      ) : clientSecret && connectedAccountId ? (
                        <StripePaymentWrapper
                          clientSecret={clientSecret}
                          connectedAccountId={connectedAccountId}
                          subdomain={subdomain}
                          paymentId={paymentId!}
                          trackingCode={activeTrackingCode}
                          amount={calculatePrice()}
                          onSuccess={handlePaymentSuccess}
                          selectedSlot={selectedSlot}
                          selectedClass={selectedClass}
                          selectedLocation={selectedLocation}
                          primaryColor={primaryColor}
                          currencyCode={studioCurrency}
                        />
                      ) : (
                        <div className="text-center py-4">
                          <div className="w-16 h-16 bg-violet-100 rounded-full flex items-center justify-center mx-auto mb-3">
                            <Lock className="w-8 h-8 text-violet-600" />
                          </div>
                          <p className="text-gray-600 mb-2">Secure payment via Stripe</p>
                          <p className="text-sm text-gray-400">Card form will appear here</p>
                        </div>
                      )
                    ) : bookingType === "single" && useCredit ? (
                      <div className="text-center py-4">
                        <p className="text-emerald-700 font-medium mb-1">Credit booking selected</p>
                        <p className="text-sm text-gray-500">No card payment required for this class.</p>
                      </div>
                    ) : (
                      <div className="text-center py-4">
                        <p className="text-gray-600 mb-2">Payments not enabled</p>
                        <p className="text-sm text-gray-400">This studio hasn&apos;t set up payments yet. Your booking will be free.</p>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Confirm button for free/credit booking paths */}
                {(!studioData?.stripeEnabled || (bookingType === "single" && useCredit)) && (
                  <Button
                    onClick={handleConfirmBooking}
                    disabled={bookingLoading}
                    className="w-full h-12 bg-violet-600 hover:bg-violet-700 text-lg"
                  >
                    {bookingLoading ? "Processing..." : bookingType === "single" && useCredit ? "Use Credit & Confirm" : "Confirm Booking"}
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
