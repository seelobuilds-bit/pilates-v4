"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { loadStripe } from "@stripe/stripe-js"
import { Elements, PaymentElement, ExpressCheckoutElement, useStripe, useElements } from "@stripe/react-stripe-js"
import { Button } from "@/components/ui/button"
import { BookingCheckoutPanel } from "@/components/booking/booking-checkout-panel"
import { BookingAddOnsPanel } from "@/components/booking/booking-add-ons-panel"
import { BookingFlowChrome } from "@/components/booking/booking-flow-chrome"
import { BookingSelectionSteps } from "@/components/booking/booking-selection-steps"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
import { resolveEmbedFontFamily, resolveEmbedFontGoogleHref, resolveEmbedFontKey } from "@/lib/embed-fonts"
import { startEmbedAutoResize } from "@/lib/embed-resize"
import { formatDateInTimeZone, formatTimeInTimeZone, getDatePartsInTimeZone, resolveLocationTimeZone } from "@/lib/timezone"
import {
  type BookingFlowIntroOffer,
  type BookingFlowMode,
  type BookingFlowPackOffer,
  type StudioBookingFlowConfig,
  calculateBookingFlowPrice,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import { formatCurrency } from "@/lib/utils"
import { 
  MapPin, CreditCard, Clock, Lock, LogOut, CheckCircle, Mail, CalendarCheck, Loader2, AlertCircle
} from "lucide-react"

const TRACKING_CODE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{5,127}$/

function normalizeTrackingCode(value: string | null) {
  if (!value) return null
  const trimmed = value.trim()
  if (!TRACKING_CODE_PATTERN.test(trimmed)) return null
  return trimmed
}

interface SavedPaymentMethod {
  brand: string | null
  last4: string | null
  expMonth: number | null
  expYear: number | null
  isDefault: boolean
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
  savedPaymentMethod,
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
  savedPaymentMethod: SavedPaymentMethod | null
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
        savedPaymentMethod={savedPaymentMethod}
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
  savedPaymentMethod,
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
  savedPaymentMethod: SavedPaymentMethod | null
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savedCardLabel = savedPaymentMethod?.last4
    ? `${savedPaymentMethod.brand ? `${savedPaymentMethod.brand[0].toUpperCase()}${savedPaymentMethod.brand.slice(1)} ` : "Card "}ending ${savedPaymentMethod.last4}`
    : null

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
      const slotTimeZone = resolveSlotTimeZone(selectedSlot, null)
      onSuccess({
        className: selectedClass?.name || data.booking.className,
        date: selectedSlot ? formatDateInTimeZone(selectedSlot.startTime, slotTimeZone, {
          weekday: "long",
          month: "long",
          day: "numeric",
        }) : "",
        time: selectedSlot ? formatTimeInTimeZone(selectedSlot.startTime, slotTimeZone) : "",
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

  async function handleSavedCardPayment() {
    if (!savedPaymentMethod) return

    setProcessing(true)
    setError(null)

    try {
      const res = await fetch(`/api/booking/${subdomain}/charge-saved-card`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Saved card payment failed")
      }

      const data = await res.json()
      if (!data.paymentIntentId) {
        throw new Error("Saved card payment did not return a payment reference")
      }

      await handlePaymentSuccess(data.paymentIntentId)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Saved card payment failed")
      setProcessing(false)
    }
  }

  return (
    <div>
      {savedCardLabel && (
        <div className="mb-4 rounded-lg border border-gray-200 bg-white p-3">
          <Button
            type="button"
            className="w-full"
            disabled={processing}
            onClick={handleSavedCardPayment}
          >
            {processing ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Processing...
              </>
            ) : (
              <>
                <CreditCard className="mr-2 h-4 w-4" />
                Pay with {savedCardLabel}
              </>
            )}
          </Button>
        </div>
      )}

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
  timezone?: string | null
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
  timezone?: string | null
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
    timeZone?: string | null
    location: string
    teacher: string
  }
}

interface StudioData {
  id: string
  name: string
  primaryColor: string
  timezone?: string | null
  bookingFontKey?: string | null
  stripeCurrency?: string | null
  defaultCurrency?: string | null
  paymentCurrencies?: string[]
  locationCurrencies?: Array<{ locationId: string; currency: string }>
  bookingFlowConfig?: StudioBookingFlowConfig
  locations: Location[]
  classTypes: ClassType[]
  teachers: Teacher[]
  stripeEnabled: boolean
}

function normalizeCurrencyCode(currency?: string | null) {
  const normalized = String(currency || "").trim().toLowerCase()
  return /^[a-z]{3}$/.test(normalized) ? normalized : "usd"
}

function resolveDisplayCurrency(studioData: StudioData | null, locationId?: string | null) {
  const locationCurrency = locationId
    ? studioData?.locationCurrencies?.find((entry) => entry.locationId === locationId)?.currency
    : null
  return normalizeCurrencyCode(locationCurrency || studioData?.stripeCurrency || studioData?.defaultCurrency)
}

interface ClientInfo {
  id: string
  firstName: string
  lastName: string
  email: string
  phone?: string
  marketingEmailOptIn?: boolean
  marketingSmsOptIn?: boolean
  credits: number
  token?: string
  locationScopedCreditsEnabled?: boolean
  creditBalances?: Array<{
    locationId: string
    locationName: string
    credits: number
  }>
  futureMembershipCreditPlans?: Array<{
    id: string
    title: string
    locationId: string | null
    locationName: string | null
    creditsPerInterval: number | null
    currentIntervalEnd: string | null
    nextChargeAt: string | null
    nextIntervalEnd: string | null
  }>
}

function resolveFutureMembershipCreditPlan(client: ClientInfo | null, slot: TimeSlot | null, locationId?: string | null) {
  if (!client || !slot) return null
  const slotStart = new Date(slot.startTime)
  return (
    client.futureMembershipCreditPlans?.find((plan) => {
      if (!plan.nextChargeAt) return false
      if (plan.nextIntervalEnd && slotStart >= new Date(plan.nextIntervalEnd)) return false
      if (plan.locationId && locationId && plan.locationId !== locationId) return false
      if (plan.locationId && !locationId) return false
      return slotStart >= new Date(plan.nextChargeAt)
    }) || null
  )
}

type Step = "location" | "class" | "teacher" | "time" | "checkout"
const STEPS: Step[] = ["location", "class", "teacher", "time", "checkout"]
interface BookingDetails {
  className: string
  date: string
  time: string
  location: string
  teacher: string
  price: number
}

function resolveSlotTimeZone(slot: TimeSlot | null, studioTimeZone?: string | null) {
  if (!slot) return studioTimeZone || "UTC"
  return resolveLocationTimeZone({
    locationTimeZone: slot.timezone || slot.location.timezone,
    studioTimeZone,
  })
}

function formatSlotDate(slot: TimeSlot | null, studioTimeZone?: string | null, options: Intl.DateTimeFormatOptions = {}) {
  if (!slot) return ""
  return formatDateInTimeZone(slot.startTime, resolveSlotTimeZone(slot, studioTimeZone), options)
}

function formatSlotTime(slot: TimeSlot | null, studioTimeZone?: string | null, options: Intl.DateTimeFormatOptions = {}) {
  if (!slot) return ""
  return formatTimeInTimeZone(slot.startTime, resolveSlotTimeZone(slot, studioTimeZone), options)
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
  const seamless = searchParams.get("seamless") === "true"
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
  const [seatQuantity, setSeatQuantity] = useState(1)

  const [client, setClient] = useState<ClientInfo | null>(null)
  const [embedClientToken, setEmbedClientToken] = useState<string | null>(null)
  const [authMode, setAuthMode] = useState<"login" | "register" | "forgot">("login")
  const [authForm, setAuthForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
    phone: "",
    healthIssues: "",
    classNotes: "",
    marketingEmailOptIn: false,
    marketingSmsOptIn: false,
  })
  const [authError, setAuthError] = useState<string | null>(null)
  const [authLoading, setAuthLoading] = useState(false)
  const [forgotPasswordSubmitted, setForgotPasswordSubmitted] = useState(false)
  const [bookingLoading, setBookingLoading] = useState(false)

  // Stripe embedded payment state
  const [clientSecret, setClientSecret] = useState<string | null>(null)
  const [paymentId, setPaymentId] = useState<string | null>(null)
  const [connectedAccountId, setConnectedAccountId] = useState<string | null>(null)
  const [paymentCurrency, setPaymentCurrency] = useState<string | null>(null)
  const [savedPaymentMethod, setSavedPaymentMethod] = useState<SavedPaymentMethod | null>(null)
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const [creatingPaymentIntent, setCreatingPaymentIntent] = useState(false)
  const [paymentIntentRequested, setPaymentIntentRequested] = useState(false)
  const [storedTrackingCode, setStoredTrackingCode] = useState<string | null>(null)
  const activeTrackingCode = trackingCodeFromUrl || storedTrackingCode
  const selectedPaymentLocationId = selectedSlot?.location.id || selectedLocation?.id || null
  const selectedDisplayCurrency = resolveDisplayCurrency(studioData, selectedPaymentLocationId)
  const selectedCreditLocationId = selectedPaymentLocationId
  const selectedLocationCredits =
    client?.locationScopedCreditsEnabled && selectedCreditLocationId
      ? client.creditBalances?.find((balance) => balance.locationId === selectedCreditLocationId)?.credits || 0
      : client?.credits || 0
  const otherLocationCreditBalances =
    client?.locationScopedCreditsEnabled && selectedCreditLocationId
      ? client.creditBalances?.filter(
          (balance) => balance.locationId !== selectedCreditLocationId && balance.credits > 0
        ) || []
      : []
  const selectedFutureMembershipPlan = resolveFutureMembershipCreditPlan(client, selectedSlot, selectedCreditLocationId)
  const canUseAnyMembershipCredit = selectedLocationCredits > 0 || Boolean(selectedFutureMembershipPlan)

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
        const data = await res.json() as StudioData
        setStudioData(data)
      } catch {
        router.push("/")
      } finally {
        setLoading(false)
      }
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
      resolveClassBookingFlowForLocation({
        studioConfig: studioData?.bookingFlowConfig,
        classOverride: selectedClass?.bookingFlowConfig,
        locationId: selectedLocation?.id,
        locationName: selectedLocation?.name,
      }),
    [selectedClass?.bookingFlowConfig, selectedLocation?.id, selectedLocation?.name, studioData?.bookingFlowConfig]
  )

  const selectedBookingOffer = useMemo(
    () => resolveBookingFlowOffer(resolvedBookingFlow, bookingType, selectedOfferId),
    [bookingType, resolvedBookingFlow, selectedOfferId]
  )

  const selectedSubscriptionOffer =
    bookingType === "recurring" && selectedBookingOffer && "billingInterval" in selectedBookingOffer
      ? selectedBookingOffer
      : null
  const selectedIntroOffer =
    bookingType === "intro" && selectedBookingOffer && "packSize" in selectedBookingOffer
      ? selectedBookingOffer as BookingFlowIntroOffer
      : null
  const selectedPackOffer =
    bookingType === "pack" && selectedBookingOffer && "autoRenewEnabled" in selectedBookingOffer
      ? selectedBookingOffer as BookingFlowPackOffer
      : null

  function getClassSelectionPrice(classType: ClassType) {
    const flow = resolveClassBookingFlowForLocation({
      studioConfig: studioData?.bookingFlowConfig,
      classOverride: classType.bookingFlowConfig,
      locationId: selectedLocation?.id,
      locationName: selectedLocation?.name,
    })
    return calculateBookingFlowPrice({
      basePrice: classType.price,
      bookingType: "single",
      flow,
      offerId: flow.defaultSelection.mode === "single" ? flow.defaultSelection.offerId : undefined,
    })
  }

  function applyBookingFlowDefaultsForClass(classType: ClassType | null) {
    const flow = resolveClassBookingFlowForLocation({
      studioConfig: studioData?.bookingFlowConfig,
      classOverride: classType?.bookingFlowConfig,
      locationId: selectedLocation?.id,
      locationName: selectedLocation?.name,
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
      setAutoRenew("autoRenewEnabled" in defaultOffer ? Boolean(defaultOffer.autoRenewEnabled) : false)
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
      (bookingType === "pack" || bookingType === "intro") && fallbackOffer && "packSize" in fallbackOffer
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
    if (canUseAnyMembershipCredit) {
      setUseCredit(true)
      return
    }
    setUseCredit(false)
  }, [bookingType, canUseAnyMembershipCredit])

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
    const calendarTimeZone =
      selectedLocation?.timezone ||
      studioData?.timezone ||
      "UTC"
    const maxAdvanceBookingDays = studioData?.bookingFlowConfig?.normal.maxAdvanceBookingDays ?? 14
    for (let i = 0; i < maxAdvanceBookingDays; i++) {
      const date = new Date(today)
      date.setDate(today.getDate() + i)
      const dateStr = getDatePartsInTimeZone(date, calendarTimeZone).date
      const weekday = formatDateInTimeZone(date, calendarTimeZone, { weekday: "short" })
      const monthDay = formatDateInTimeZone(date, calendarTimeZone, { month: "short", day: "numeric" })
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
    setSeatQuantity(1)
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
    setSeatQuantity(1)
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
    setSeatQuantity(1)
    setStep("time")
  }

  function selectSlotAndContinue(slot: TimeSlot) {
    setSelectedSlot(slot)
    setWaitlistIntent(Boolean(slot.isFull && slot.canJoinWaitlist))
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setSeatQuantity(1)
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

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault()
    setAuthLoading(true)
    setAuthError(null)

    try {
      const res = await fetch(`/api/booking/${subdomain}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: authForm.email }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Failed to send reset link")
      }

      setForgotPasswordSubmitted(true)
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Failed to send reset link")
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
      if (!paymentIntentRequested) return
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
            packSize: bookingType === "pack" || bookingType === "intro" ? packSize : undefined,
            autoRenew: bookingType === "pack" ? autoRenew : undefined,
            waitlistClaimId: waitlistClaim?.id,
            quantity: seatQuantity,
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
        setPaymentCurrency(normalizeCurrencyCode(data.currency || selectedDisplayCurrency))
        setSavedPaymentMethod(data.savedPaymentMethod || null)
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
    paymentIntentRequested,
    activeTrackingCode,
    bookingType,
    selectedBookingOffer?.id,
    selectedDisplayCurrency,
    packSize,
    autoRenew,
    useCredit,
    waitlistIntent,
    waitlistClaim?.id,
    seatQuantity,
  ])

  useEffect(() => {
    if (step !== "checkout") return
    setClientSecret(null)
    setPaymentId(null)
    setConnectedAccountId(null)
    setPaymentCurrency(null)
    setSavedPaymentMethod(null)
    setPaymentError(null)
    setPaymentIntentRequested(false)
  }, [step, bookingType, selectedBookingOffer?.id, packSize, autoRenew, useCredit, selectedSlot?.id, waitlistIntent, waitlistClaim?.id, seatQuantity])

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
          packSize: bookingType === "pack" || bookingType === "intro" ? packSize : undefined,
          autoRenew: bookingType === "pack" ? autoRenew : undefined,
          useCredit: bookingType === "single" ? useCredit : false,
          trackingCode: activeTrackingCode,
          waitlistClaimId: waitlistClaim?.id,
          quantity: seatQuantity,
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
    const basePrice = calculateBookingFlowPrice({
      basePrice: selectedClass.price,
      bookingType,
      flow: resolvedBookingFlow,
      packSize,
      offerId: selectedBookingOffer?.id,
    })
    return bookingType === "single" ? basePrice * seatQuantity : basePrice
  }

  const maxSeatQuantity = (() => {
    if (!selectedSlot || waitlistClaim) return 1
    const spotsLeft = Math.max(1, selectedSlot.spotsLeft || 1)
    if (bookingType === "intro" && selectedIntroOffer) return Math.max(1, Math.min(spotsLeft, selectedIntroOffer.packSize))
    if (bookingType === "pack" && selectedPackOffer) return Math.max(1, Math.min(spotsLeft, selectedPackOffer.packSize))
    if (bookingType === "recurring" && selectedSubscriptionOffer) {
      return Math.max(1, Math.min(spotsLeft, selectedSubscriptionOffer.creditsPerInterval))
    }
    if (bookingType === "single" && useCredit) {
      const creditLimit = selectedLocationCredits > 0
        ? selectedLocationCredits
        : selectedFutureMembershipPlan?.creditsPerInterval || 1
      return Math.max(1, Math.min(spotsLeft, creditLimit))
    }
    return spotsLeft
  })()

  useEffect(() => {
    if (seatQuantity > maxSeatQuantity) {
      setSeatQuantity(maxSeatQuantity)
    }
  }, [maxSeatQuantity, seatQuantity])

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
                  {formatDateInTimeZone(waitlistSuccess.classDetails.startTime, waitlistSuccess.classDetails.timeZone || studioData.timezone || "UTC", {
                    month: "short",
                    day: "numeric",
                    weekday: "long",
                  })}{" "}
                  at{" "}
                  {formatTimeInTimeZone(waitlistSuccess.classDetails.startTime, waitlistSuccess.classDetails.timeZone || studioData.timezone || "UTC")}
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
        data-seamless={seamless || undefined}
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
                  {formatSlotDate(selectedSlot, studioData.timezone || "UTC", {
                    weekday: "long",
                    month: "short",
                    day: "numeric",
                  })}{" "}
                  at{" "}
                  {formatSlotTime(selectedSlot, studioData.timezone || "UTC")}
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
                        <Label>Phone (Optional)</Label>
                        <Input
                          type="tel"
                          value={authForm.phone}
                          onChange={(e) => setAuthForm({ ...authForm, phone: e.target.value })}
                          placeholder="For SMS updates"
                        />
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
                      <div className="space-y-3 rounded-lg border border-gray-200 p-3">
                        <p className="text-sm font-medium text-gray-900">Studio updates</p>
                        <label className="flex items-center justify-between gap-4">
                          <span className="text-sm text-gray-700">Email marketing</span>
                          <Switch
                            checked={authForm.marketingEmailOptIn}
                            onCheckedChange={(checked) => setAuthForm({ ...authForm, marketingEmailOptIn: checked })}
                          />
                        </label>
                        <label className="flex items-center justify-between gap-4">
                          <span className="text-sm text-gray-700">SMS marketing</span>
                          <Switch
                            checked={authForm.marketingSmsOptIn}
                            onCheckedChange={(checked) => setAuthForm({ ...authForm, marketingSmsOptIn: checked })}
                          />
                        </label>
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

  const primaryColor = resolveStudioPrimaryColor(studioData.primaryColor)
  const paymentFormCurrency = paymentCurrency || selectedDisplayCurrency
  const formatPrice = (amount: number) => formatCurrency(amount, selectedDisplayCurrency)
  const accentBadgeStyle = {
    backgroundColor: primaryColor,
    color: "#ffffff",
    borderColor: primaryColor,
  }
  const accentTextStyle = { color: primaryColor }
  const primaryButtonStyle = {
    backgroundColor: primaryColor,
    borderColor: primaryColor,
    color: "#ffffff",
  } satisfies React.CSSProperties
  const primarySurfaceStyle = {
    backgroundColor: `${primaryColor}14`,
    borderColor: `${primaryColor}55`,
  } satisfies React.CSSProperties
  const totalPrice = bookingType === "single" && useCredit ? 0 : calculatePrice()

  return (
    <div
      className="booking-font-scope bg-transparent"
      data-seamless={seamless || undefined}
      style={
        {
          "--booking-font-family": embedFontFamily,
          background: "transparent",
        } as React.CSSProperties
      }
    >
      {seamless ? (
        <style>{`
          [data-seamless] .bg-white:not(button[role="switch"] > span) { background-color: transparent !important; }
          [data-seamless] button[role="switch"] > span { background-color: #fff !important; }
          [data-seamless] .border-gray-200 { border-color: rgba(12,12,12,0.18) !important; }
          [data-seamless] .border { border-color: rgba(12,12,12,0.18); }
          [data-seamless] .bg-gray-100 { background-color: rgba(12,12,12,0.06) !important; }
          [data-seamless] .border-2.border-gray-200 { border-color: rgba(12,12,12,0.25) !important; }
          [data-seamless] button.rounded-xl > .flex-col {
            flex-direction: row !important;
            align-items: center !important;
            justify-content: space-between !important;
          }
          [data-seamless] .rounded-xl.p-3:not(button) { background-color: rgba(12,12,12,0.03) !important; }
          [data-seamless] button.rounded-lg.border { border-color: rgba(12,12,12,0.18) !important; }
          [data-seamless] button[role="switch"][data-state="unchecked"] {
            background-color: #9ca3af !important;
          }
          [data-seamless] button[role="switch"][data-state="checked"] {
            background-color: ${primaryColor} !important;
          }
        `}</style>
      ) : null}
      <BookingFlowChrome
        studioName={studioData.name}
        step={step}
        selectedLocationName={selectedLocation?.name}
        selectedClassName={selectedClass?.name}
        waitlistReservedUntil={waitlistClaim?.expiresAt ? formatTimeInTimeZone(waitlistClaim.expiresAt, resolveSlotTimeZone(waitlistClaim.classSession, studioData.timezone || "UTC")) : null}
        waitlistError={waitlistClaim ? null : waitlistClaimError}
        onBack={step !== "location" ? () => setStep(STEPS[Math.max(0, STEPS.indexOf(step) - 1)]) : null}
      >
        {step !== "checkout" ? (
          <BookingSelectionSteps
            step={step}
            locations={studioData.locations}
            classTypes={studioData.classTypes}
            teachers={studioData.teachers}
            visibleDates={visibleDates}
            selectedDate={selectedDate}
            isCompactMobile={isCompactMobile}
            dateOffset={dateOffset}
            maxDateOffset={maxDateOffset}
            slotsLoading={slotsLoading}
            timeSlots={timeSlots}
            formatPrice={formatPrice}
            formatSlotTime={(slot) => formatSlotTime(slot, studioData.timezone || "UTC")}
            getClassPrice={getClassSelectionPrice}
            onSelectLocation={selectLocationAndContinue}
            onSelectClass={selectClassAndContinue}
            onSelectTeacher={selectTeacherAndContinue}
            onSelectDate={setSelectedDate}
            onPrevDates={() => setDateOffset(Math.max(0, dateOffset - 1))}
            onNextDates={() => setDateOffset(Math.min(maxDateOffset, dateOffset + 1))}
            onSelectSlot={selectSlotAndContinue}
          />
        ) : null}

        {/* Checkout Step */}
        {step === "checkout" && (
          <div className="space-y-4">
            <BookingCheckoutPanel
              flow={resolvedBookingFlow}
              bookingType={bookingType}
              selectedOfferId={selectedOfferId}
              basePrice={selectedClass?.price || 0}
              formatPrice={formatPrice}
              accentBadgeStyle={accentBadgeStyle}
              primaryColor={primaryColor}
              accentTextStyle={accentTextStyle}
              onChoose={({ mode, offerId, packSize: nextPackSize }) => {
                setBookingType(mode)
                setSelectedOfferId(offerId)
                if (mode !== "single") {
                  setUseCredit(false)
                }
                if (mode === "pack" || mode === "intro") {
                  const nextOffer = resolveBookingFlowOffer(resolvedBookingFlow, mode, offerId)
                  setPackSize(nextPackSize ?? (nextOffer && "packSize" in nextOffer ? nextOffer.packSize : resolvedBookingFlow.packSizes[0] || 1))
                }
              }}
              selectedSubscriptionOffer={selectedSubscriptionOffer}
              recurringClassSummary={`Same class every ${selectedSlot ? formatSlotDate(selectedSlot, studioData.timezone || "UTC", { weekday: "long" }) : "cycle"} at ${selectedSlot ? formatSlotTime(selectedSlot, studioData.timezone || "UTC") : ""}`}
              selectedIntroOffer={selectedIntroOffer}
              selectedPackOffer={selectedPackOffer}
              autoRenew={autoRenew}
              onAutoRenewChange={setAutoRenew}
              className={selectedClass?.name}
              locationName={selectedLocation?.name}
              dateTimeLabel={bookingType === "pack" || bookingType === "intro" ? "First Class" : "Date & Time"}
              dateTimeValue={`${selectedSlot ? formatSlotDate(selectedSlot, studioData.timezone || "UTC", { month: "short", day: "numeric" }) : ""} at ${selectedSlot ? formatSlotTime(selectedSlot, studioData.timezone || "UTC") : ""}`}
              scheduleValue={bookingType === "recurring" ? `Every ${selectedSlot ? formatSlotDate(selectedSlot, studioData.timezone || "UTC", { weekday: "long" }) : ""}` : null}
              instructorName={`${selectedSlot?.teacher.user.firstName ?? ""} ${selectedSlot?.teacher.user.lastName ?? ""}`.trim()}
              totalLabel={
                bookingType === "recurring"
                  ? `${selectedSubscriptionOffer?.label ?? "Subscription"} Payment`
                  : bookingType === "intro"
                    ? `Total (${selectedIntroOffer?.packSize ?? packSize} intro credits)`
                  : bookingType === "pack"
                    ? `Total (${selectedPackOffer?.packSize ?? packSize} classes)`
                    : "Total"
              }
              totalPrice={formatPrice(totalPrice)}
              comparePrice={bookingType === "recurring" ? formatPrice(selectedClass?.price ?? 0) : null}
              useCreditNote={
                bookingType === "single" && useCredit
                  ? selectedLocationCredits > 0
                    ? `Using ${seatQuantity} class credit${seatQuantity === 1 ? "" : "s"} for this booking.`
                    : `Reserving ${seatQuantity} credit${seatQuantity === 1 ? "" : "s"} from your next membership period.`
                  : null
              }
              quantity={seatQuantity}
              maxQuantity={maxSeatQuantity}
              onQuantityChange={setSeatQuantity}
            />

            <BookingAddOnsPanel
              subdomain={subdomain}
              currency={selectedDisplayCurrency}
              primaryColor={primaryColor}
            />

            {/* Auth / Booking */}
            {!client ? (
              <Card className="border-0 shadow-none bg-transparent">
                <CardContent className="p-6">
                  <p className="font-medium text-gray-900 mb-4">
                    {authMode === "login"
                      ? "Sign in to complete booking"
                      : authMode === "register"
                        ? "Create an account"
                        : "Reset your password"}
                  </p>
                  <form onSubmit={authMode === "forgot" ? handleForgotPassword : handleAuth} className="space-y-4">
                    {authError && <div className="p-3 text-sm text-red-600 bg-red-50 rounded-lg">{authError}</div>}
                    {forgotPasswordSubmitted && authMode === "forgot" && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
                        If an account exists for this email, a reset link will arrive shortly.
                      </div>
                    )}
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
                          <Label>Phone (Optional)</Label>
                          <Input
                            type="tel"
                            value={authForm.phone}
                            onChange={(e) => setAuthForm({ ...authForm, phone: e.target.value })}
                            placeholder="For SMS updates"
                          />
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
                        <div className="space-y-3 rounded-lg border border-gray-200 p-3">
                          <p className="text-sm font-medium text-gray-900">Studio updates</p>
                          <label className="flex items-center justify-between gap-4">
                            <span className="text-sm text-gray-700">Email marketing</span>
                            <Switch
                              checked={authForm.marketingEmailOptIn}
                              onCheckedChange={(checked) => setAuthForm({ ...authForm, marketingEmailOptIn: checked })}
                            />
                          </label>
                          <label className="flex items-center justify-between gap-4">
                            <span className="text-sm text-gray-700">SMS marketing</span>
                            <Switch
                              checked={authForm.marketingSmsOptIn}
                              onCheckedChange={(checked) => setAuthForm({ ...authForm, marketingSmsOptIn: checked })}
                            />
                          </label>
                        </div>
	                      </div>
	                    )}
                    <div>
                      <Label>Email</Label>
                      <Input type="email" value={authForm.email} onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })} required />
                    </div>
                    {authMode !== "forgot" ? (
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <Label>Password</Label>
                          {authMode === "login" && (
                            <button
                              type="button"
                              className="text-xs hover:underline"
                              style={accentTextStyle}
                              onClick={() => {
                                setAuthMode("forgot")
                                setAuthError(null)
                                setForgotPasswordSubmitted(false)
                              }}
                            >
                              Forgot password?
                            </button>
                          )}
                        </div>
                        <Input type="password" value={authForm.password} onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} required />
                      </div>
                    ) : null}
                    <Button type="submit" className="w-full" style={primaryButtonStyle} disabled={authLoading}>
                      {authLoading
                        ? "Loading..."
                        : authMode === "login"
                          ? "Sign In"
                          : authMode === "register"
                            ? "Create Account"
                            : "Send Reset Link"}
                    </Button>
                    <p className="text-center text-sm text-gray-500">
                      {authMode === "login" ? (
                        <>Don&apos;t have an account? <button type="button" className="hover:underline" style={accentTextStyle} onClick={() => {
                          setAuthMode("register")
                          setAuthError(null)
                          setForgotPasswordSubmitted(false)
                        }}>Sign up</button></>
                      ) : authMode === "register" ? (
                        <>Already have an account? <button type="button" className="hover:underline" style={accentTextStyle} onClick={() => {
                          setAuthMode("login")
                          setAuthError(null)
                          setForgotPasswordSubmitted(false)
                        }}>Sign in</button></>
                      ) : (
                        <>Remembered your password? <button type="button" className="hover:underline" style={accentTextStyle} onClick={() => {
                          setAuthMode("login")
                          setAuthError(null)
                          setForgotPasswordSubmitted(false)
                        }}>Sign in</button></>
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
                      <p className="text-sm break-all" style={accentTextStyle}>{client.email}</p>
                      {typeof selectedLocationCredits === "number" && (
                        <p className="text-xs text-gray-500 mt-1">
                          {client.locationScopedCreditsEnabled && selectedLocation?.name
                            ? `${selectedLocation.name}: `
                            : ""}
                          {selectedLocationCredits} credit{selectedLocationCredits === 1 ? "" : "s"} available
                        </p>
                      )}
                    </div>
                    <button onClick={handleLogout} className="text-sm text-gray-500 hover:text-gray-700 flex items-center gap-1">
                      <LogOut className="w-4 h-4" />
                      Change
                    </button>
                  </CardContent>
                </Card>

                {bookingType === "single" && canUseAnyMembershipCredit && (
                  <Card className="border-0 shadow-none bg-transparent">
                    <CardContent className="flex items-center justify-between gap-4 p-4">
                      <div>
                        <p className="text-sm font-medium text-gray-900">
                          {selectedLocationCredits > 0 ? "Use class credit" : "Use next membership credit"}
                        </p>
                        <p className="text-xs text-gray-500">
                          {selectedLocationCredits > 0
                            ? `Book this class using ${seatQuantity} credit${seatQuantity === 1 ? "" : "s"} instead of card payment. This is selected automatically when credits are available.`
                            : `This class is after your next ${selectedFutureMembershipPlan?.title || "membership"} renewal, so it will reserve ${seatQuantity} credit${seatQuantity === 1 ? "" : "s"} from that next billing period. If the renewal payment still fails after retries, this booking will be released.`}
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

                {bookingType !== "single" && canUseAnyMembershipCredit && (
                  <Card className="border-0 bg-emerald-50 shadow-none">
                    <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-sm font-medium text-emerald-900">Credits available for this class</p>
                        <p className="text-xs text-emerald-700">
                          Switch to single class to book with your existing {selectedLocation?.name ? `${selectedLocation.name} ` : ""}credits.
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        className="bg-emerald-700 hover:bg-emerald-800"
                        onClick={() => {
                          setBookingType("single")
                          setSelectedOfferId(null)
                          setUseCredit(true)
                        }}
                      >
                        Use credits
                      </Button>
                    </CardContent>
                  </Card>
                )}

                {bookingType === "single" && selectedLocationCredits === 0 && otherLocationCreditBalances.length > 0 && (
                  <Card className="border-0 bg-amber-50 shadow-none">
                    <CardContent className="p-4">
                      <p className="text-sm font-medium text-amber-900">Credits are location specific</p>
                      <p className="mt-1 text-xs text-amber-800">
                        You have {otherLocationCreditBalances.map((balance) => `${balance.credits} at ${balance.locationName}`).join(", ")}.
                        Select that location to use those credits.
                      </p>
                    </CardContent>
                  </Card>
                )}

                {/* Payment */}
                <Card className="border-0 shadow-none bg-transparent">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 mb-4">
                      <CreditCard className="w-5 h-5" style={accentTextStyle} />
                      <p className="font-medium text-gray-900">Payment Details</p>
                    </div>
                    {studioData?.stripeEnabled && !(bookingType === "single" && useCredit) ? (
                      !paymentIntentRequested ? (
                        <div className="space-y-4">
                          <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <p className="text-sm font-semibold text-gray-900">Review before payment</p>
                            <p className="mt-1 text-sm text-gray-500">
                              We will only prepare the secure Stripe payment after you confirm this booking summary.
                            </p>
                          </div>
                          <Button
                            type="button"
                            className="w-full h-12 text-base"
                            style={primaryButtonStyle}
                            onClick={() => setPaymentIntentRequested(true)}
                          >
                            Confirm and continue to payment
                          </Button>
                        </div>
                      ) : creatingPaymentIntent ? (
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
                              setPaymentCurrency(null)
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
                          currencyCode={paymentFormCurrency}
                          savedPaymentMethod={savedPaymentMethod}
                        />
                      ) : (
                        <div className="text-center py-4">
                          <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-3" style={primarySurfaceStyle}>
                            <Lock className="w-8 h-8" style={accentTextStyle} />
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
                    className="w-full h-12 text-lg"
                    style={primaryButtonStyle}
                  >
                    {bookingLoading ? "Processing..." : bookingType === "single" && useCredit ? "Use Credit & Confirm" : "Confirm Booking"}
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </BookingFlowChrome>
    </div>
  )
}
