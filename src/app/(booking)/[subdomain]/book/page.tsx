"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { loadStripe } from "@stripe/stripe-js"
import { Elements, PaymentElement, ExpressCheckoutElement, useStripe, useElements } from "@stripe/react-stripe-js"
import { Button } from "@/components/ui/button"
import {
  abandonProviderCheckout,
  ProviderEmbeddedCheckout,
  type ProviderCheckoutEnvelope,
} from "@/components/payments/provider-embedded-checkout"
import { CustomerSavedMethodConsent } from "@/components/payments/customer-saved-method-consent"
import { BookingCheckoutPanel } from "@/components/booking/booking-checkout-panel"
import { BookingAddOnsPanel } from "@/components/booking/booking-add-ons-panel"
import { BookingFlowChrome } from "@/components/booking/booking-flow-chrome"
import { BookingSelectionSteps } from "@/components/booking/booking-selection-steps"
import { resolveBrandPalette } from "@/components/booking/brand-contrast"
import { GiftCreditRecipientPanel, type GiftRecipientDetails } from "@/components/booking/gift-credit-recipient-panel"
import { BookingLocationFirstBar, BookingLocationFirstPicker } from "@/components/booking/booking-location-first"
import { BookingCreditChooser, type BookingCreditOption } from "@/components/booking/booking-credit-chooser"
import { BookingExtraPlacePanel } from "@/components/booking/booking-extra-place-panel"
import {
  SpecialOfferBanner,
  SpecialOfferCheckoutNotice,
  SpecialOfferUnavailable,
  specialOfferCheckoutNeedsNotice,
  useSpecialOfferBooking,
  useSpecialOfferStudioData,
} from "@/components/booking/special-offer-booking"
import {
  filterSpecialOfferSlots,
  specialOfferPaymentFields,
  withSpecialOfferReturnTo,
} from "@/lib/special-offer-flow"
import {
  BookingWaiverPanel,
  bookingWaiverAcceptancePayload,
  isBookingWaiverAgreementComplete,
  type BookingWaiverAgreement,
  type PublicBookingWaiver,
} from "@/components/booking/booking-waiver-panel"
import { glideElementIntoView } from "@/lib/booking-glide"
import { BookingEventsList } from "@/components/booking/booking-events-list"
import { NEW_CUSTOMERS_ONLY_NOTICE, classAccessRulesFromConfig } from "@/lib/class-access-rules"
import { classEventSettingsFromConfig, creditsMayPayFor, publicClassTypeDescription } from "@/lib/class-event-settings"
import { EventCheckoutSummary, eventAddressLine, eventPlacesLabel } from "@/components/booking/event-checkout-summary"
import { buildClassLinkReturnTo, withClientAuthReturnTo } from "@/lib/gift-claim-return"
import { classTypeOfferedAtLocation } from "@/lib/class-type-locations"
import {
  readRememberedBookingLocation,
  rememberBookingLocation,
  resolveInitialBookingLocation,
} from "@/lib/booking-location-memory"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
import { resolveEmbedFontFamily, resolveEmbedFontGoogleHref, resolveEmbedFontKey } from "@/lib/embed-fonts"
import { formatDateInTimeZone, formatTimeInTimeZone, resolveLocationTimeZone } from "@/lib/timezone"
import { buildAdvanceBookingDateOptions } from "@/lib/booking-window"
import {
  type BookingFlowIntroOffer,
  type BookingFlowMode,
  type BookingFlowPackOffer,
  type StudioBookingFlowConfig,
  applyClientBookingEligibility,
  calculateBookingFlowPrice,
  getBookingFlowOffers,
  parseStudioBookingFlowConfig,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import { parseProductBuyParam } from "@/lib/product-links"
import { formatCurrency } from "@/lib/utils"
import { toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import type { ClientCreditSnapshot } from "@/lib/client-credit-snapshot"
import type { GiftCreditConfig } from "@/lib/gift-credit-config"
import { MAX_SINGLE_CREDIT_PURCHASE_QUANTITY } from "@/lib/credit-purchase-quantity"
import { buildStripePaymentReturnUrl } from "@/lib/stripe-payment-return"
import { formatPublicAvailability } from "@/lib/public-booking-availability"
import { PROVIDER_RECURRING_CONSENT_VERSION } from "@/lib/payments/provider-recurring-consent"
import { PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION } from "@/lib/payments/provider-customer-saved-method-consent"
import { useWebsiteVisitLink } from "@/lib/website-analytics/use-website-visit-link"
import {
  clearExpiredClientSession,
  clearStoredClientToken,
  fetchFreshClientProfile,
  readStoredClientToken,
  storeClientToken,
  storedClientAuthHeaders,
} from "@/lib/client-browser-session"
import { 
  MapPin, CreditCard, Clock, Lock, LogOut, CheckCircle, Mail, CalendarCheck, Loader2, AlertCircle, CalendarDays, ShoppingBag, SlidersHorizontal, Minus, Plus, ChevronLeft, ChevronRight
} from "lucide-react"

const TRACKING_CODE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{5,127}$/

function normalizeTrackingCode(value: string | null) {
  if (!value) return null
  const trimmed = value.trim()
  if (!TRACKING_CODE_PATTERN.test(trimmed)) return null
  return trimmed
}

function normalizePromotionCodeFromQuery(value: string | null) {
  const code = (value || "").trim().toUpperCase()
  return /^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code) ? code : ""
}

function newPromotionAttemptId() {
  return globalThis.crypto?.randomUUID?.().replace(/-/g, "") ||
    `${Date.now()}${Math.random().toString(36).slice(2)}`
}

function getStoredClientAuthHeaders(subdomain: string): Record<string, string> {
  return storedClientAuthHeaders(subdomain)
}

interface SavedPaymentMethod {
  brand: string | null
  last4: string | null
  expMonth: number | null
  expYear: number | null
  isDefault: boolean
}

async function continueProviderBookingCheckout(
  initial: ProviderCheckoutEnvelope,
  allowedPurposes: readonly ProviderCheckoutEnvelope["purpose"][] = ["BOOKING"]
) {
  let checkout = initial
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (!allowedPurposes.includes(checkout.purpose)) {
      throw new Error("Payment checkout purpose is invalid")
    }
    if (checkout.presentation?.kind === "HOSTED_REDIRECT") {
      window.location.assign(checkout.presentation.url)
      return
    }
    if (checkout.status === "SUCCEEDED") {
      window.location.assign(checkout.completeUrl)
      return
    }
    if (["FAILED", "CANCELED", "MANUAL_REVIEW"].includes(checkout.status)) {
      throw new Error("Payment could not be completed safely. Please contact the studio before retrying.")
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1500))
    const response = await fetch(checkout.statusUrl, { cache: "no-store" })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || !data?.checkout) {
      throw new Error(data?.error || "Payment status could not be confirmed")
    }
    checkout = data.checkout as ProviderCheckoutEnvelope
  }
  window.location.assign(checkout.completeUrl)
}

// Stripe Payment Wrapper - loads Stripe with the processor selected by the server
function StripePaymentWrapper({
  clientSecret,
  publishableKey,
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
  checkoutIntent,
  onBusyChange,
}: {
  clientSecret: string
  publishableKey: string
  connectedAccountId: string | null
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
  checkoutIntent: CheckoutIntent
  onBusyChange?: (busy: boolean) => void
}) {
  const stripePromise = useMemo(
    () =>
      loadStripe(
        publishableKey,
        connectedAccountId ? { stripeAccount: connectedAccountId } : undefined
      ),
    [publishableKey, connectedAccountId]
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
      key={`${publishableKey}:${connectedAccountId || "direct"}:${clientSecret}`}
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
        checkoutIntent={checkoutIntent}
        onBusyChange={onBusyChange}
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
  checkoutIntent,
  onBusyChange,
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
  checkoutIntent: CheckoutIntent
  onBusyChange?: (busy: boolean) => void
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [processing, setProcessing] = useState(false)
  useEffect(() => {
    onBusyChange?.(processing)
  }, [onBusyChange, processing])
  const [error, setError] = useState<string | null>(null)
  const savedCardLabel = savedPaymentMethod?.last4
    ? `${savedPaymentMethod.brand ? `${savedPaymentMethod.brand[0].toUpperCase()}${savedPaymentMethod.brand.slice(1)} ` : "Card "}ending ${savedPaymentMethod.last4}`
    : null

  // Handle successful payment (shared between card and express checkout)
  async function handlePaymentSuccess(paymentIntentId: string) {
    try {
      const res = await fetch(
        checkoutIntent === "credits"
          ? `/api/booking/${subdomain}/confirm-credit-purchase`
          : `/api/booking/${subdomain}/confirm-payment`,
        {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getStoredClientAuthHeaders(subdomain),
        },
        body: JSON.stringify({
          paymentIntentId,
          paymentId,
          trackingCode,
        })
        }
      )

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Failed to complete booking")
      }

      const data = await res.json()
      
      // Call success handler
      if (checkoutIntent === "credits") {
        const isGift = data.kind === "giftPurchase"
        onSuccess({
          kind: isGift ? "giftPurchase" : "creditPurchase",
          className: data.offerLabel || selectedClass?.name || "Credits",
          date: isGift
            ? `${data.creditsPurchased || 1} credit${data.creditsPurchased === 1 ? "" : "s"} ready to claim`
            : `${data.creditsPurchased || 1} credit${data.creditsPurchased === 1 ? "" : "s"} added`,
          time: "",
          location: data.locationName || selectedLocation?.name || "",
          teacher: "Use later",
          price: amount,
          creditsPurchased: data.creditsPurchased || 1,
          purchaseLabel: data.offerLabel || "Credits",
          recipientEmail: data.recipientEmail || undefined,
          giftDelivered: isGift ? data.delivered === true : undefined,
        })
        return
      }

      const slotTimeZone = resolveSlotTimeZone(selectedSlot, null)
      onSuccess({
        kind: "booking",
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
      confirmParams: {
        return_url: buildStripePaymentReturnUrl({
          origin: window.location.origin,
          subdomain,
          paymentId,
          kind: checkoutIntent,
          source: "book",
        }),
      },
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
      confirmParams: {
        return_url: buildStripePaymentReturnUrl({
          origin: window.location.origin,
          subdomain,
          paymentId,
          kind: checkoutIntent,
          source: "book",
        }),
      },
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
        headers: {
          "Content-Type": "application/json",
          ...getStoredClientAuthHeaders(subdomain),
        },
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
  /** Shown only with the studio's full look switched on. */
  imageUrl?: string | null
}

interface ClassType {
  id: string
  name: string
  description: string
  duration: number
  price: number
  bookingFlowConfig?: unknown
  /** Shown only with the studio's full look switched on. */
  imageUrl?: string | null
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
  capacity?: number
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
  paymentRouteProviders?: Array<{
    locationId: string | null
    currency: string
    provider: string
    customerSavedMethodCheckout: boolean
    // false: the processor takes one-off payments only (memberships paid once)
    renewals?: boolean
  }>
  bookingFlowConfig?: StudioBookingFlowConfig
  giftCreditConfig?: GiftCreditConfig
  // 25 Sep sprint switches (Features & rules) this page needs, plus the studio's waiver when asked for.
  bookingFeatures?: {
    locationFirst: boolean
    scrollToConfirm: boolean
    chooseCredits: boolean
    addPersonLater: boolean
    waiver: "off" | "signup" | "firstBooking"
    studioBranding?: boolean
  }
  waiver?: PublicBookingWaiver | null
  creditPurchaseClassTypeIds?: Record<string, string>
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

function selectedPaymentRouteProvider(
  studioData: StudioData | null,
  locationId: string | null,
  currency: string
) {
  const routes = studioData?.paymentRouteProviders || []
  const normalizedCurrency = normalizeCurrencyCode(currency)
  return (
    routes.find(
      (route) =>
        route.locationId === locationId &&
        normalizeCurrencyCode(route.currency) === normalizedCurrency
    ) ||
    routes.find(
      (route) =>
        route.locationId === null &&
        normalizeCurrencyCode(route.currency) === normalizedCurrency
    )
  )
}

function customerSavedMethodCheckoutAvailable(
  studioData: StudioData | null,
  locationId: string | null,
  currency: string,
  provider?: string
) {
  const routes = studioData?.paymentRouteProviders || []
  const normalizedCurrency = normalizeCurrencyCode(currency)
  const exact = routes.find(
    (route) =>
      route.locationId === locationId &&
      normalizeCurrencyCode(route.currency) === normalizedCurrency
  )
  const fallback = routes.find(
    (route) =>
      route.locationId === null &&
      normalizeCurrencyCode(route.currency) === normalizedCurrency
  )
  const route = exact || fallback
  return route?.customerSavedMethodCheckout === true && (!provider || route.provider === provider)
}

function clientHasMembershipBookingWindowAccess(client: ClientInfo | null, locationId?: string | null) {
  if (!client?.activeMemberships?.length) return false
  return client.activeMemberships.some((membership) => {
    if (!membership.locationId) return true
    if (!locationId) return true
    return membership.locationId === locationId
  })
}

function resolveClientMaxAdvanceBookingDays(
  studioData: StudioData | null,
  client: ClientInfo | null,
  locationId?: string | null
) {
  const normalWindow = studioData?.bookingFlowConfig?.normal.maxAdvanceBookingDays ?? 14
  if (!clientHasMembershipBookingWindowAccess(client, locationId)) return normalWindow
  return Math.max(normalWindow, studioData?.bookingFlowConfig?.normal.memberMaxAdvanceBookingDays ?? normalWindow)
}

interface ClientInfo {
  id: string
  firstName: string
  lastName: string
  email: string
  marketingEmailOptIn?: boolean
  marketingSmsOptIn?: boolean
  credits: number
  creditSnapshot: ClientCreditSnapshot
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
    reservedCredits: number
    remainingFutureCredits: number
  }>
  activeMemberships?: Array<{
    id: string
    status?: string | null
    locationId: string | null
    locationName: string | null
  }>
  hasPreviousBooking?: boolean
  introEligible?: boolean
}

function resolveFutureMembershipCreditPlan(client: ClientInfo | null, slot: TimeSlot | null, locationId?: string | null) {
  if (!client || !slot) return null
  const slotStart = new Date(slot.startTime)
  return (
    client.futureMembershipCreditPlans?.find((plan) => {
      if (!plan.nextChargeAt) return false
      if (plan.remainingFutureCredits <= 0) return false
      if (plan.nextIntervalEnd && slotStart >= new Date(plan.nextIntervalEnd)) return false
      if (plan.locationId && locationId && plan.locationId !== locationId) return false
      if (plan.locationId && !locationId) return false
      return slotStart >= new Date(plan.nextChargeAt)
    }) || null
  )
}

type FutureMembershipCreditPlan = NonNullable<ClientInfo["futureMembershipCreditPlans"]>[number]

function resolveFutureMembershipCreditSelection(input: {
  client: ClientInfo | null
  slots: TimeSlot[]
  locationId?: string | null
  seatCount: number
  currentCredits: number
}) {
  if (input.currentCredits > 0) {
    return { plan: null, candidate: null, requiresSeparateBooking: false }
  }
  const matches = input.slots.map((slot) =>
    resolveFutureMembershipCreditPlan(input.client, slot, input.locationId)
  )
  const candidate = matches.find(
    (plan): plan is FutureMembershipCreditPlan => Boolean(plan)
  ) || null
  const hasFuturePeriodSelection = matches.some(Boolean)
  const allUseSameFuturePlan = Boolean(
    candidate && matches.every((plan) => plan?.id === candidate.id)
  )
  const plan =
    candidate &&
    allUseSameFuturePlan &&
    candidate.remainingFutureCredits >= input.seatCount
      ? candidate
      : null

  return {
    plan,
    candidate: allUseSameFuturePlan ? candidate : null,
    requiresSeparateBooking: hasFuturePeriodSelection && !plan,
  }
}

function resolveSlotSingleBookingPrice(slot: TimeSlot, studioData: StudioData | null) {
  const flow = resolveClassBookingFlowForLocation({
    studioConfig: studioData?.bookingFlowConfig,
    classOverride: slot.classType.bookingFlowConfig,
    locationId: slot.location.id,
    locationName: slot.location.name,
  })
  const offer = resolveBookingFlowOffer(
    flow,
    "single",
    flow.defaultSelection.mode === "single" ? flow.defaultSelection.offerId : null
  )
  return calculateBookingFlowPrice({
    basePrice: slot.classType.price,
    bookingType: "single",
    flow,
    offerId: offer?.id,
  })
}

type Step = "location" | "class" | "teacher" | "time" | "checkout"
const STEPS: Step[] = ["location", "class", "teacher", "time", "checkout"]

interface BookingDetails {
  kind?: "booking" | "creditPurchase" | "giftPurchase"
  className: string
  date: string
  time: string
  location: string
  teacher: string
  price: number
  creditsPurchased?: number
  purchaseLabel?: string
  recipientEmail?: string
  giftDelivered?: boolean
  paidWith?: string | null
  note?: string | null
}

type BookingView = "guided" | "schedule"
type CheckoutIntent = "booking" | "credits"

type AppliedPromotion = {
  promotionId: string
  name: string
  code: string
  discountAmountMinor: number
  finalAmountMinor: number
  // The checkout amount the code was checked against. The discount only holds
  // while the checkout still costs exactly this.
  subtotalMinor: number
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
  // A special offer link (/{subdomain}/offer/{token}) lands here with ?offer=: the offer is then the
  // only thing on sale. Codes, a class picked in the link and waitlist claims don't apply, because
  // they would load the class's own plans and prices instead of the offer's.
  const offerTokenFromUrl = searchParams.get("offer")?.trim() || null
  const classSessionIdFromUrl = offerTokenFromUrl ? null : searchParams.get("classSessionId")
  const mobileBookingTypeFromUrl =
    searchParams.get("source") === "mobile" &&
    (["single", "intro", "recurring", "pack"].includes(searchParams.get("bookingType") || ""))
      ? (searchParams.get("bookingType") as BookingFlowMode)
      : null
  const mobileQuantityFromUrl = searchParams.get("source") === "mobile"
    ? Math.min(10, Math.max(1, Math.trunc(Number(searchParams.get("quantity")) || 1)))
    : 1
  const mobileOfferIdFromUrl =
    searchParams.get("source") === "mobile"
      ? searchParams.get("offerId")
      : null
  const mobileAutoRenewFromUrl =
    searchParams.get("source") === "mobile" &&
    searchParams.get("autoRenew") === "true"
  const waitlistClaimIdFromUrl = offerTokenFromUrl ? null : searchParams.get("claim")
  const queryFontParam = searchParams.get("font")
  const trackingCodeFromUrl = normalizeTrackingCode(searchParams.get("sf_track"))
  // A member's refer a friend code, kept in the address by their invite link (/r/CODE).
  const referralCodeFromUrl = (searchParams.get("ref") || "").trim().slice(0, 40)
  const promotionCodeFromUrl = offerTokenFromUrl ? "" : normalizePromotionCodeFromQuery(searchParams.get("promo"))
  const providerCheckoutId = searchParams.get("provider_checkout_id")
  const providerCheckoutStatus = searchParams.get("provider_checkout_status")
  const providerCheckoutPurpose = searchParams.get("provider_checkout_purpose")
  const locationFromUrl = searchParams.get("location")
  const giftFromUrl = searchParams.get("gift") === "1"
  // ?buy=pack:pack-10 (a product's own link from the Products page): see src/lib/product-links.ts.
  const buyFromUrl = offerTokenFromUrl || classSessionIdFromUrl || giftFromUrl ? null : parseProductBuyParam(searchParams.get("buy"))
  // Opened from the events box on a studio's website: Back returns to the events list.
  const cameFromEventsBox = searchParams.get("from") === "events"
  const bookingLinkCodeFromUrl = searchParams.get("link")

  const [step, setStep] = useState<Step>("location")
  const [bookingView, setBookingView] = useState<BookingView>("guided")
  const [bookingViewInitialized, setBookingViewInitialized] = useState(false)
  const [checkoutIntent, setCheckoutIntent] = useState<CheckoutIntent>("booking")
  const [purchaseFor, setPurchaseFor] = useState<"self" | "gift">("self")
  const [giftRecipient, setGiftRecipient] = useState<GiftRecipientDetails>({
    firstName: "",
    lastName: "",
    email: "",
    message: "",
  })
  const [loadedStudioData, setStudioData] = useState<StudioData | null>(null)
  const [loading, setLoading] = useState(true)
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [bookingComplete, setBookingComplete] = useState(false)
  const [bookingDetails, setBookingDetails] = useState<BookingDetails | null>(null)

  const [selectedLocation, setSelectedLocation] = useState<Location | null>(null)
  const [selectedClass, setSelectedClass] = useState<ClassType | null>(null)
  const [selectedTeacher, setSelectedTeacher] = useState<Teacher | null>(null)
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null)
  const [selectedDate, setSelectedDate] = useState<string>("")
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([])
  const slotsRequestIdRef = useRef(0)
  // A class opened from a link (or Upcoming events) that the customer went Back from: not reopened.
  const dismissedUrlClassSessionIdRef = useRef<string | null>(null)
  const previousUrlClassSessionIdRef = useRef<string | null>(null)
  const scheduleSlotsRequestIdRef = useRef(0)
  const authRequestVersionRef = useRef(0)
  const creditPurchaseAttemptIdRef = useRef<string | null>(null)
  const bookingPaymentAttemptIdRef = useRef<string | null>(null)
  const paymentIntentCreationInFlightRef = useRef(false)
  const paymentIntentRequestVersionRef = useRef(0)
  const providerCreditReturnHandledRef = useRef<string | null>(null)
  const [scheduleSlots, setScheduleSlots] = useState<TimeSlot[]>([])
  const [scheduleSlotsLoading, setScheduleSlotsLoading] = useState(false)
  const [scheduleDate, setScheduleDate] = useState("")
  const [scheduleLocationId, setScheduleLocationId] = useState<string>("all")
  const [scheduleClassTypeId, setScheduleClassTypeId] = useState<string>("all")
  const [scheduleTeacherId, setScheduleTeacherId] = useState<string>("all")
  const [scheduleFiltersOpen, setScheduleFiltersOpen] = useState(false)
  const [selectedScheduleSlots, setSelectedScheduleSlots] = useState<TimeSlot[]>([])
  const [selectedScheduleQuantities, setSelectedScheduleQuantities] = useState<Record<string, number>>({})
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
  const [creditQuantity, setCreditQuantity] = useState(1)
  const [locationFirstReady, setLocationFirstReady] = useState(false)
  const [creditOptions, setCreditOptions] = useState<BookingCreditOption[]>([])
  const [selectedCreditGrantId, setSelectedCreditGrantId] = useState<string | null>(null)
  const [extraPlaceState, setExtraPlaceState] = useState<{ bookedPlaces: number; canAdd: boolean; canJoinWaitlist: boolean } | null>(null)
  const [guestName, setGuestName] = useState("")
  const [checkoutWaiver, setCheckoutWaiver] = useState<PublicBookingWaiver | null>(null)
  const [waiverAgreement, setWaiverAgreement] = useState<BookingWaiverAgreement>({ accepted: false, signatureName: "" })
  const [signupWaiverAgreement, setSignupWaiverAgreement] = useState<BookingWaiverAgreement>({ accepted: false, signatureName: "" })
  const [waiverSaving, setWaiverSaving] = useState(false)
  const [waiverError, setWaiverError] = useState<string | null>(null)
  const [bookingOptionsRefreshKey, setBookingOptionsRefreshKey] = useState(0)
  const [lastPickedScheduleSlotId, setLastPickedScheduleSlotId] = useState<string | null>(null)
  const pendingGlideRef = useRef(false)
  const pendingInlineGlideRef = useRef(false)
  const [bookingOptionsSettledKey, setBookingOptionsSettledKey] = useState<string | null>(null)
  const confirmAreaRef = useRef<HTMLDivElement | null>(null)
  const bookingOptionsRequestRef = useRef(0)

  const [client, setClient] = useState<ClientInfo | null>(null)
  const specialOffer = useSpecialOfferBooking({ subdomain, token: offerTokenFromUrl, clientId: client?.id ?? null })
  const specialOfferView = specialOffer.view
  // Credits bookings to the studio-website visit whose link opened this page (Website report).
  useWebsiteVisitLink({ subdomain, clientId: client?.id })
  const studioData = useSpecialOfferStudioData(loadedStudioData, specialOffer)
  // "Buy without picking a class" offer links go straight to paying for the offer.
  const offerCreditsOnly = Boolean(specialOffer.active && specialOfferView?.creditsOnly)
  const offerCheckoutStartedRef = useRef(false)
  const giftCheckoutStartedRef = useRef(false)
  const buyCheckoutStartedRef = useRef(false)

  useEffect(() => {
    if (purchaseFor !== "gift") return
    if (bookingType !== "single" && bookingType !== "pack") {
      setBookingType("single")
      setSelectedOfferId(null)
    }
    if (autoRenew) setAutoRenew(false)
  }, [autoRenew, bookingType, purchaseFor])
  const selectedCreditLocationId = selectedSlot?.location.id || selectedLocation?.id || null
  const selectedLocationCredits =
    client?.creditSnapshot.locationScoped && selectedCreditLocationId
      ? client.creditSnapshot.locations.find((balance) => balance.locationId === selectedCreditLocationId)?.usableCredits || 0
      : client?.creditSnapshot.totalUsableCredits || 0
  const otherLocationCreditBalances =
    client?.creditSnapshot.locationScoped && selectedCreditLocationId
      ? client.creditSnapshot.locations.filter(
          (balance) => balance.locationId !== selectedCreditLocationId && balance.usableCredits > 0
        ) || []
      : []
  const selectedCreditSlots =
    selectedScheduleSlots.length > 0
      ? selectedScheduleSlots
      : selectedSlot
        ? [selectedSlot]
        : []
  const selectedCreditSeatCount =
    selectedScheduleSlots.length > 0
      ? selectedScheduleSlots.reduce(
          (sum, slot) => sum + Math.max(1, selectedScheduleQuantities[slot.id] || 1),
          0
        )
      : seatQuantity
  const futureMembershipCreditSelection = resolveFutureMembershipCreditSelection({
    client,
    slots: selectedCreditSlots,
    locationId: selectedCreditLocationId,
    seatCount: selectedCreditSeatCount,
    currentCredits: selectedLocationCredits,
  })
  const selectedFutureMembershipPlan = futureMembershipCreditSelection.plan
  const allSelectedCreditSlotsRequirePayment =
    selectedCreditSlots.length > 0 &&
    selectedCreditSlots.every(
      (slot) => resolveSlotSingleBookingPrice(slot, studioData) > 0
    )
  const allSelectedCreditSlotsAreFree =
    selectedCreditSlots.length > 0 &&
    selectedCreditSlots.every(
      (slot) => resolveSlotSingleBookingPrice(slot, studioData) <= 0
    )
  const eventCreditsAllowed = creditsMayPayFor(
    selectedCreditSlots.map((slot) => classEventSettingsFromConfig(slot.classType.bookingFlowConfig))
  )
  const canUseAnyMembershipCredit =
    eventCreditsAllowed &&
    allSelectedCreditSlotsRequirePayment &&
    !futureMembershipCreditSelection.requiresSeparateBooking &&
    (selectedLocationCredits > 0 || Boolean(selectedFutureMembershipPlan))
  const effectiveUseCredit =
    useCredit &&
    eventCreditsAllowed &&
    allSelectedCreditSlotsRequirePayment &&
    !futureMembershipCreditSelection.requiresSeparateBooking
  const [authMode, setAuthMode] = useState<"login" | "register">("login")
  const [authForm, setAuthForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
    phone: "",
    healthIssues: "",
    classNotes: "",
    // Marketing opt-ins start switched on at sign-up; the member can switch either off before creating the account.
    marketingEmailOptIn: true,
    marketingSmsOptIn: true,
  })
  const [authError, setAuthError] = useState<string | null>(null)
  const [authLoading, setAuthLoading] = useState(false)
  const [bookingLoading, setBookingLoading] = useState(false)

  // Stripe embedded payment state
  const [clientSecret, setClientSecret] = useState<string | null>(null)
  const [providerCheckout, setProviderCheckout] = useState<ProviderCheckoutEnvelope | null>(null)
  const [stripePublishableKey, setStripePublishableKey] = useState<string | null>(null)
  const [paymentId, setPaymentId] = useState<string | null>(null)
  const [connectedAccountId, setConnectedAccountId] = useState<string | null>(null)
  const [paymentCurrency, setPaymentCurrency] = useState<string | null>(null)
  const [savedPaymentMethod, setSavedPaymentMethod] = useState<SavedPaymentMethod | null>(null)
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const [creatingPaymentIntent, setCreatingPaymentIntent] = useState(false)
  const [paymentFormBusy, setPaymentFormBusy] = useState(false)
  const [changingCheckoutOption, setChangingCheckoutOption] = useState(false)
  const [changeCheckoutOptionError, setChangeCheckoutOptionError] = useState<string | null>(null)
  const [paymentIntentRequested, setPaymentIntentRequested] = useState(false)
  const [paymentIntentRetryKey, setPaymentIntentRetryKey] = useState(0)
  const [promotionCode, setPromotionCode] = useState(promotionCodeFromUrl)
  const [appliedPromotion, setAppliedPromotion] = useState<AppliedPromotion | null>(null)
  const [promotionLoading, setPromotionLoading] = useState(false)
  const [promotionError, setPromotionError] = useState<string | null>(null)
  const promotionAttemptIdRef = useRef("")
  const promotionAutoApplyKeyRef = useRef("")
  // Set when the customer removes a code that came from their link, so it is
  // not put straight back; applying a code again clears it.
  const promotionLinkDismissedRef = useRef(false)
  const promotionRequestIdRef = useRef(0)
  const [storedTrackingCode, setStoredTrackingCode] = useState<string | null>(null)
  const [bookingFontFamily, setBookingFontFamily] = useState(resolveEmbedFontFamily("inter"))
  const [bookingFontHref, setBookingFontHref] = useState<string | null>(null)
  const activeTrackingCode = trackingCodeFromUrl || storedTrackingCode
  const selectedPaymentLocationId = selectedSlot?.location.id || selectedLocation?.id || null
  const selectedDisplayCurrency = resolveDisplayCurrency(studioData, selectedPaymentLocationId)
  // SumUp can only keep a card that was typed in, never an Apple Pay or Google Pay
  // payment. There is no "save my card" choice: a typed card is always kept (the
  // consent line says so) and the secure form still offers the wallets.
  const walletsNotSaved =
    selectedPaymentRouteProvider(studioData, selectedPaymentLocationId, selectedDisplayCurrency)
      ?.provider === "SUMUP"
  // One-off-only processor: no card saving, no renewals, memberships paid once.
  const paidOnce =
    selectedPaymentRouteProvider(studioData, selectedPaymentLocationId, selectedDisplayCurrency)
      ?.renewals === false
  const shouldSaveNewCard = !paidOnce
  const paymentConfigurationLocked =
    paymentIntentRequested && !paymentError

  useEffect(() => {
    if (!paymentConfigurationLocked) setChangeCheckoutOptionError(null)
  }, [paymentConfigurationLocked])

  useEffect(() => {
    if (!promotionCodeFromUrl) return
    setPromotionCode(promotionCodeFromUrl)
    promotionAutoApplyKeyRef.current = ""
    promotionLinkDismissedRef.current = false
  }, [promotionCodeFromUrl])

  useEffect(() => {
    if (typeof window === "undefined") return
    const stored = window.localStorage.getItem(`embed-font:${subdomain}`)
    const fontKey =
      (queryFontParam ? resolveEmbedFontKey(queryFontParam) : null) ||
      (studioData?.bookingFontKey ? resolveEmbedFontKey(studioData.bookingFontKey) : null) ||
      (stored ? resolveEmbedFontKey(stored) : null) ||
      "inter"
    setBookingFontFamily(resolveEmbedFontFamily(fontKey))
    setBookingFontHref(resolveEmbedFontGoogleHref(fontKey))
  }, [queryFontParam, studioData?.bookingFontKey, subdomain])

  useEffect(() => {
    if (!bookingFontHref || typeof document === "undefined") return
    const existing = document.querySelector(`link[data-booking-font-href="${bookingFontHref}"]`)
    if (existing) return

    const link = document.createElement("link")
    link.rel = "stylesheet"
    link.href = bookingFontHref
    link.setAttribute("data-booking-font-href", bookingFontHref)
    document.head.appendChild(link)
  }, [bookingFontHref])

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

  // Refer a friend: a forwarded page (or one reopened in another browser) has the member's code in
  // its address but no invite cookie, so the server is asked to remember the member. Once per visit.
  useEffect(() => {
    if (!referralCodeFromUrl || typeof window === "undefined") return
    const dedupeKey = `referral_friend_open:${subdomain}:${referralCodeFromUrl}`
    try {
      if (window.sessionStorage.getItem(dedupeKey)) return
      window.sessionStorage.setItem(dedupeKey, "1")
    } catch {}
    void fetch(`/api/booking/${subdomain}/referral/friend`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ code: referralCodeFromUrl }),
    }).catch(() => {
      try {
        window.sessionStorage.removeItem(dedupeKey)
      } catch {}
    })
  }, [subdomain, referralCodeFromUrl])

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
    const syncMobileState = () => setIsCompactMobile(window.innerWidth < 640)
    syncMobileState()
    window.addEventListener("resize", syncMobileState)
    return () => window.removeEventListener("resize", syncMobileState)
  }, [])

  useEffect(() => {
    if (!studioData?.bookingFlowConfig || bookingViewInitialized || classSessionIdFromUrl || waitlistClaimIdFromUrl) return
    const defaultPublicView = studioData.bookingFlowConfig.normal.defaultPublicView
    setBookingView(defaultPublicView === "schedule" ? "schedule" : "guided")
    setBookingViewInitialized(true)
  }, [bookingViewInitialized, classSessionIdFromUrl, studioData?.bookingFlowConfig, waitlistClaimIdFromUrl])

  const bookingFeatures = studioData?.bookingFeatures
  const locationFirstEnabled = bookingFeatures?.locationFirst === true && (studioData?.locations.length || 0) > 1
  const scrollToConfirmEnabled = bookingFeatures?.scrollToConfirm === true
  // Event-only checkout: the event's own drop-in price (places and discount codes allowed).
  const eventCheckout =
    checkoutIntent === "booking" && classEventSettingsFromConfig(selectedSlot?.classType.bookingFlowConfig).isEvent
  useEffect(() => {
    if (eventCheckout && bookingType !== "single") setBookingType("single")
  }, [bookingType, eventCheckout])

  function openEventCheckout(eventId: string) {
    dismissedUrlClassSessionIdRef.current = null
    const url = new URL(window.location.href)
    // An event is booked at its own price, never on an offer.
    url.searchParams.delete("offer")
    url.searchParams.set("classSessionId", eventId)
    router.push(`${url.pathname}?${url.searchParams.toString()}`)
  }

  function backToEventsBox() {
    const next = new URLSearchParams()
    const font = searchParams.get("font")
    if (font) next.set("font", font)
    const eventsSession = searchParams.get("eventsSession")
    if (eventsSession) next.set("classSessionId", eventsSession)
    const eventsType = searchParams.get("eventsType")
    if (eventsType) next.set("classTypeId", eventsType)
    const query = next.toString()
    router.push(`/${subdomain}/embed/events${query ? `?${query}` : ""}`)
  }

  // "Choose the location first": open on the location from the link, else the remembered one.
  useEffect(() => {
    if (!studioData || locationFirstReady) return
    setLocationFirstReady(true)
    if (!(studioData.bookingFeatures?.locationFirst === true && studioData.locations.length > 1)) return
    const initialLocationId = resolveInitialBookingLocation({
      locationIds: studioData.locations.map((location) => location.id),
      fromUrl: locationFromUrl,
      remembered: readRememberedBookingLocation(subdomain),
    })
    if (!initialLocationId) return
    if (initialLocationId === locationFromUrl && !offerTokenFromUrl) rememberBookingLocation(subdomain, initialLocationId)
    setScheduleLocationId(initialLocationId)
  }, [locationFirstReady, locationFromUrl, offerTokenFromUrl, studioData, subdomain])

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

  useEffect(() => {
    const requestVersion = ++authRequestVersionRef.current
    let active = true

    async function checkAuth() {
      try {
        const hadStoredToken = Boolean(readStoredClientToken(subdomain))
        const res = await fetchFreshClientProfile(subdomain)
        if (res.status === 401) {
          await clearExpiredClientSession(subdomain)
          if (!active || requestVersion !== authRequestVersionRef.current) return
          setClient(null)
          if (hadStoredToken) setAuthError("Your session expired. Please sign in again.")
          return
        }
        if (
          res.ok &&
          active &&
          requestVersion === authRequestVersionRef.current
        ) {
          const data = await res.json()
          if (!active || requestVersion !== authRequestVersionRef.current) return
          setClient(data)
        }
      } catch {}
    }
    void checkAuth()
    return () => {
      active = false
    }
  }, [subdomain, step])

  useEffect(() => {
    if (
      !providerCheckoutId ||
      providerCheckoutStatus !== "SUCCEEDED" ||
      (providerCheckoutPurpose !== "CREDIT_PURCHASE" &&
        providerCheckoutPurpose !== "GIFT_CREDIT_PURCHASE") ||
      providerCreditReturnHandledRef.current === providerCheckoutId
    ) {
      return
    }
    providerCreditReturnHandledRef.current = providerCheckoutId
    let active = true
    let settled = false
    async function loadSettledCreditPurchase() {
      try {
        const response = await fetch(
          `/api/booking/${subdomain}/confirm-credit-purchase`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...getStoredClientAuthHeaders(subdomain),
            },
            body: JSON.stringify({ checkoutId: providerCheckoutId }),
          }
        )
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || "Credit purchase could not be verified")
        if (!active) return
        const isGift = data.kind === "giftPurchase"
        setBookingDetails({
          kind: isGift ? "giftPurchase" : "creditPurchase",
          className: data.offerLabel || "Credits",
          date: isGift
            ? `${data.creditsPurchased || 1} credit${data.creditsPurchased === 1 ? "" : "s"} ready to claim`
            : `${data.creditsPurchased || 1} credit${data.creditsPurchased === 1 ? "" : "s"} added`,
          time: "",
          location: data.locationName || "",
          teacher: "Use later",
          price: 0,
          creditsPurchased: data.creditsPurchased || 1,
          purchaseLabel: data.offerLabel || "Credits",
          recipientEmail: data.recipientEmail || undefined,
          giftDelivered: isGift ? data.delivered === true : undefined,
        })
        setBookingComplete(true)
        const cleanUrl = new URL(window.location.href)
        cleanUrl.searchParams.delete("provider_checkout_id")
        cleanUrl.searchParams.delete("provider_checkout_status")
        cleanUrl.searchParams.delete("provider_checkout_purpose")
        window.history.replaceState({}, "", cleanUrl.toString())
        const refreshed = await fetchFreshClientProfile(subdomain)
        if (refreshed.ok) setClient(await refreshed.json())
      } catch (error) {
        if (active) {
          setPaymentError(
            error instanceof Error
              ? error.message
              : "Credit purchase could not be verified"
          )
        }
      }
    }
    void loadSettledCreditPurchase().finally(() => {
      settled = true
    })
    return () => {
      active = false
      // A remount before the answer arrives (React dev mode runs effects twice)
      // must be able to ask again, or the confirmation screen never shows.
      if (!settled) providerCreditReturnHandledRef.current = null
    }
  }, [providerCheckoutId, providerCheckoutPurpose, providerCheckoutStatus, subdomain])

  // Handle payment success
  useEffect(() => {
    if (paymentSuccess && sessionId) {
      // Fetch booking details from session
      async function fetchBookingDetails() {
        try {
          const res = await fetch(`/api/booking/${subdomain}/session/${sessionId}`, {
            headers: getStoredClientAuthHeaders(subdomain),
            cache: "no-store",
          })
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
      applyClientBookingEligibility(resolveClassBookingFlowForLocation({
        studioConfig: studioData?.bookingFlowConfig,
        classOverride: selectedClass?.bookingFlowConfig,
        locationId: selectedLocation?.id,
        locationName: selectedLocation?.name,
      }), { introEligible: typeof client?.introEligible === "boolean" ? client.introEligible : client?.hasPreviousBooking !== true }),
    [client?.hasPreviousBooking, client?.introEligible, selectedClass?.bookingFlowConfig, selectedLocation?.id, selectedLocation?.name, studioData?.bookingFlowConfig]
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

  function applyBookingFlowDefaultsForClass(
    classType: ClassType | null,
    locationOverride?: Location | null,
    preferredSelection?: {
      bookingType: BookingFlowMode | null
      offerId: string | null
      autoRenew: boolean
    }
  ) {
    const flowLocation = locationOverride === undefined ? selectedLocation : locationOverride
    const flow = resolveClassBookingFlowForLocation({
      studioConfig: studioData?.bookingFlowConfig,
      classOverride: classType?.bookingFlowConfig,
      locationId: flowLocation?.id,
      locationName: flowLocation?.name,
    })
    const preferredMode =
      preferredSelection?.bookingType &&
      flow.enabledModes.includes(preferredSelection.bookingType)
        ? preferredSelection.bookingType
        : null
    const preferredOffer = preferredMode
      ? resolveBookingFlowOffer(
          flow,
          preferredMode,
          preferredSelection?.offerId || null
        )
      : null
    const selectedMode = preferredMode && preferredOffer
      ? preferredMode
      : flow.defaultSelection.mode
    const selectedOffer = preferredMode && preferredOffer
      ? preferredOffer
      : resolveBookingFlowOffer(
          flow,
          flow.defaultSelection.mode,
          flow.defaultSelection.offerId
        )
    setBookingType(selectedMode)
    setSelectedOfferId(selectedOffer?.id || flow.defaultSelection.offerId)
    if (selectedOffer && "packSize" in selectedOffer) {
      setPackSize(selectedOffer.packSize)
      setAutoRenew(
        selectedMode === "pack" &&
          "autoRenewEnabled" in selectedOffer &&
          Boolean(selectedOffer.autoRenewEnabled) &&
          (preferredSelection ? preferredSelection.autoRenew : true)
      )
    } else {
      setPackSize(flow.packSizes[0] || 1)
      setAutoRenew(false)
    }
  }

  function applyCreditPurchaseDefaultsForClass(
    classType: ClassType,
    locationOverride: Location,
    // A product link's choice: used when that product is on sale here, otherwise the usual default.
    preferred?: { mode: BookingFlowMode; offerId: string } | null
  ) {
    const flow = resolveClassBookingFlowForLocation({
      studioConfig: studioData?.bookingFlowConfig,
      classOverride: classType.bookingFlowConfig,
      locationId: locationOverride.id,
      locationName: locationOverride.name,
    })
    const preferredOffer =
      preferred && flow.enabledModes.includes(preferred.mode)
        ? getBookingFlowOffers(flow, preferred.mode).find((offer) => offer.id === preferred.offerId) || null
        : null
    const selectedMode = preferredOffer && preferred
      ? preferred.mode
      : flow.enabledModes.includes(flow.defaultSelection.mode)
        ? flow.defaultSelection.mode
        : flow.enabledModes[0]
    if (!selectedMode) return false

    const selectedOffer = preferredOffer || resolveBookingFlowOffer(
      flow,
      selectedMode,
      selectedMode === flow.defaultSelection.mode
        ? flow.defaultSelection.offerId
        : null
    )
    setBookingType(selectedMode)
    setSelectedOfferId(selectedOffer?.id || null)
    if (selectedOffer && "packSize" in selectedOffer) {
      setPackSize(selectedOffer.packSize)
      setAutoRenew(
        selectedMode === "pack" &&
          "autoRenewEnabled" in selectedOffer &&
          Boolean(selectedOffer.autoRenewEnabled)
      )
    } else {
      setPackSize(flow.packSizes[0] || 1)
      setAutoRenew(false)
    }
    return true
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
  }, [autoRenew, bookingType, checkoutIntent, packSize, resolvedBookingFlow, selectedOfferId])

  useEffect(() => {
    const canUseCreditsForSelection =
      selectedScheduleSlots.length > 0
        ? selectedLocationCredits > 0 || Boolean(selectedFutureMembershipPlan)
        : canUseAnyMembershipCredit
    if (bookingType !== "single") {
      setUseCredit(false)
      return
    }
    if (canUseCreditsForSelection) {
      setUseCredit(true)
      return
    }
    setUseCredit(false)
  }, [bookingType, canUseAnyMembershipCredit, selectedFutureMembershipPlan, selectedLocationCredits, selectedScheduleSlots.length, selectedScheduleQuantities, seatQuantity])

  // The browser's own Back after opening a class by ?classSessionId= (for example an event from
  // Upcoming events) removes it from the address: leave that checkout too, like the page's Back.
  useEffect(() => {
    const previous = previousUrlClassSessionIdRef.current
    previousUrlClassSessionIdRef.current = classSessionIdFromUrl
    if (!previous || classSessionIdFromUrl || selectedSlot?.id !== previous || step !== "checkout") return
    setSelectedSlot(null)
    setWaitlistIntent(false)
    setStep("location")
  }, [classSessionIdFromUrl, selectedSlot?.id, step])

  useEffect(() => {
    if (!classSessionIdFromUrl || !studioData || selectedSlot?.id === classSessionIdFromUrl) return
    if (dismissedUrlClassSessionIdRef.current === classSessionIdFromUrl) return
    const classSessionId = classSessionIdFromUrl

    let cancelled = false
    async function preselectClassSession() {
      try {
        const res = await fetch(
          `/api/booking/${subdomain}/slots?classSessionId=${encodeURIComponent(classSessionId)}${bookingLinkCodeFromUrl ? `&link=${encodeURIComponent(bookingLinkCodeFromUrl)}` : ""}`,
          {
            headers: getStoredClientAuthHeaders(subdomain),
            cache: "no-store",
          }
        )
        if (!res.ok) return

        const slots: TimeSlot[] = await res.json()
        const slot = slots[0]
        if (!slot || cancelled) return

        setSelectedLocation(slot.location)
        setSelectedClass(slot.classType)
        applyBookingFlowDefaultsForClass(slot.classType, slot.location, {
          bookingType: mobileBookingTypeFromUrl,
          offerId: mobileOfferIdFromUrl,
          autoRenew: mobileAutoRenewFromUrl,
        })
        setSelectedTeacher(slot.teacher)
        setSelectedDate(slot.startTime.split("T")[0] || "")
        setSelectedSlot(slot)
        setSeatQuantity(Math.min(mobileQuantityFromUrl, Math.max(1, slot.spotsLeft)))
        // A link to a full class (an event link, or "Add a person") offers the waitlist.
        setWaitlistIntent(Boolean(slot.isFull && slot.canJoinWaitlist))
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
  }, [
    bookingLinkCodeFromUrl,
    classSessionIdFromUrl,
    mobileAutoRenewFromUrl,
    mobileQuantityFromUrl,
    mobileBookingTypeFromUrl,
    mobileOfferIdFromUrl,
    selectedSlot?.id,
    studioData,
    subdomain,
  ])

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
          { headers: getStoredClientAuthHeaders(subdomain) }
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
        setSeatQuantity(1)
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
  }, [waitlistClaimIdFromUrl, client?.id, studioData, subdomain])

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
        headers: getStoredClientAuthHeaders(subdomain),
        cache: "no-store",
      })
      const data = await res.json()
      if (requestId !== slotsRequestIdRef.current) return
      setTimeSlots(specialOfferView ? filterSpecialOfferSlots<TimeSlot>(data, specialOfferView) : data)
    } catch {
      if (requestId !== slotsRequestIdRef.current) return
      setTimeSlots([])
    }
    if (requestId === slotsRequestIdRef.current) {
      setSlotsLoading(false)
    }
  }

  async function fetchScheduleSlots() {
    const requestId = ++scheduleSlotsRequestIdRef.current
    setScheduleSlotsLoading(true)
    try {
      const searchParams = new URLSearchParams({
        date: scheduleDate,
        ...(scheduleLocationId !== "all" ? { locationId: scheduleLocationId } : {}),
        ...(scheduleClassTypeId !== "all" ? { classTypeId: scheduleClassTypeId } : {}),
        ...(scheduleTeacherId !== "all" ? { teacherId: scheduleTeacherId } : {}),
      })
      const res = await fetch(`/api/booking/${subdomain}/slots?${searchParams}`, {
        headers: getStoredClientAuthHeaders(subdomain),
        cache: "no-store",
      })
      const data = await res.json()
      if (requestId !== scheduleSlotsRequestIdRef.current) return
      setScheduleSlots(
        specialOfferView ? filterSpecialOfferSlots<TimeSlot>(data, specialOfferView) : Array.isArray(data) ? data : []
      )
    } catch {
      if (requestId !== scheduleSlotsRequestIdRef.current) return
      setScheduleSlots([])
    }
    if (requestId === scheduleSlotsRequestIdRef.current) {
      setScheduleSlotsLoading(false)
    }
  }

  function getAvailableDates() {
    const calendarTimeZone =
      selectedLocation?.timezone ||
      studioData?.timezone ||
      "UTC"
    const bookingWindowLocationId =
      bookingView === "schedule" && scheduleLocationId !== "all"
        ? scheduleLocationId
        : selectedLocation?.id || null
    const maxAdvanceBookingDays = resolveClientMaxAdvanceBookingDays(studioData, client, bookingWindowLocationId)
    return buildAdvanceBookingDateOptions({
      timeZone: calendarTimeZone,
      maxAdvanceBookingDays,
      bookingStartDate: studioData?.bookingFlowConfig?.normal.bookingStartDate,
    })
  }

  const availableDates = getAvailableDates()
  const preferredInitialDate = availableDates.find((d) => d.isTomorrow)?.date ?? availableDates[0]?.date ?? ""
  const scheduleDateIsAvailable = availableDates.some((date) => date.date === scheduleDate)
  const selectedDateIsAvailable = availableDates.some((date) => date.date === selectedDate)
  const visibleDateCount = isCompactMobile ? 3 : 5
  const maxDateOffset = Math.max(0, availableDates.length - visibleDateCount)
  const visibleDates = availableDates.slice(dateOffset, dateOffset + visibleDateCount)

  useEffect(() => {
    if (bookingView !== "schedule" || step === "checkout" || !preferredInitialDate) return
    if (scheduleDateIsAvailable) return
    setScheduleDate(preferredInitialDate)
  }, [bookingView, preferredInitialDate, scheduleDateIsAvailable, step])

  useEffect(() => {
    if (bookingView !== "schedule" || step === "checkout" || !scheduleDate) return
    fetchScheduleSlots()
  }, [bookingView, step, scheduleDate, scheduleLocationId, scheduleClassTypeId, scheduleTeacherId])

  useEffect(() => {
    if (dateOffset > maxDateOffset) {
      setDateOffset(maxDateOffset)
    }
  }, [dateOffset, maxDateOffset])

  useEffect(() => {
    if (step !== "time" || !preferredInitialDate) return
    if (selectedDateIsAvailable) return
    setSelectedDate(preferredInitialDate)
    setDateOffset(0)
  }, [preferredInitialDate, selectedDateIsAvailable, step])

  function selectLocationAndContinue(loc: Location) {
    setCheckoutIntent("booking")
    setSelectedScheduleSlots([])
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
    setCheckoutIntent("booking")
    setSelectedScheduleSlots([])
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
    setCheckoutIntent("booking")
    setSelectedScheduleSlots([])
    setSelectedTeacher(t)
    setSelectedSlot(null)
    setSelectedDate((prev) => prev || preferredInitialDate)
    setDateOffset(0)
    setWaitlistIntent(false)
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setSeatQuantity(1)
    setStep("time")
  }

  function selectSlotAndContinue(slot: TimeSlot) {
    if (specialOffer.active && slot.isFull) return
    pendingGlideRef.current = true
    setCheckoutIntent("booking")
    setSelectedScheduleSlots([])
    setSelectedSlot(slot)
    setWaitlistIntent(Boolean(slot.isFull && slot.canJoinWaitlist))
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setSeatQuantity(1)
    setStep("checkout")
  }

  function selectScheduleSlotAndContinue(slot: TimeSlot) {
    pendingGlideRef.current = true
    setCheckoutIntent("booking")
    setSelectedScheduleSlots([slot])
    setSelectedScheduleQuantities({ [slot.id]: 1 })
    setSelectedLocation(slot.location)
    setSelectedClass(slot.classType)
    applyBookingFlowDefaultsForClass(slot.classType, slot.location)
    setSelectedTeacher(slot.teacher)
    setSelectedDate(slot.startTime.split("T")[0] || scheduleDate)
    setSelectedSlot(slot)
    setWaitlistIntent(Boolean(slot.isFull && slot.canJoinWaitlist))
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setSeatQuantity(1)
    setStep("checkout")
  }

  function canAddScheduleSlot(slot: TimeSlot, current = selectedScheduleSlots) {
    if (current.length === 0) return true
    const firstSlot = current[0]
    return firstSlot.location.id === slot.location.id
  }

  function getScheduleSlotQuantity(slotId: string) {
    return Math.max(1, selectedScheduleQuantities[slotId] || 1)
  }

  function getScheduleSlotMaxQuantity(slot: TimeSlot) {
    return Math.max(1, Math.min(10, slot.spotsLeft || 1))
  }

  function getSelectedScheduleSeatCount(slots = selectedScheduleSlots) {
    return slots.reduce((sum, slot) => sum + getScheduleSlotQuantity(slot.id), 0)
  }

  function clearScheduleSelection() {
    setSelectedScheduleSlots([])
    setSelectedScheduleQuantities({})
  }

  function chooseLocationFirst(location: Location) {
    if (!offerTokenFromUrl) rememberBookingLocation(subdomain, location.id)
    setScheduleLocationId(location.id)
    clearScheduleSelection()
  }

  function toggleScheduleSlot(slot: TimeSlot) {
    // An offer books one place in one class, so picking a class goes straight to checkout. A full
    // class can't be picked on an offer (no waitlist).
    if (specialOffer.active) {
      if (!slot.isFull) selectScheduleSlotAndContinue(slot)
      return
    }
    if (slot.isFull) {
      selectScheduleSlotAndContinue(slot)
      return
    }
    setSelectedScheduleSlots((current) => {
      if (current.some((entry) => entry.id === slot.id)) {
        setSelectedScheduleQuantities((quantities) => {
          const next = { ...quantities }
          delete next[slot.id]
          return next
        })
        return current.filter((entry) => entry.id !== slot.id)
      }
      if (!canAddScheduleSlot(slot, current)) {
        return current
      }
      setLastPickedScheduleSlotId(slot.id)
      pendingInlineGlideRef.current = true
      setSelectedScheduleQuantities((quantities) => ({ ...quantities, [slot.id]: quantities[slot.id] || 1 }))
      return [...current, slot].sort((left, right) => new Date(left.startTime).getTime() - new Date(right.startTime).getTime())
    })
  }

  function adjustScheduleSlotQuantity(slot: TimeSlot, delta: number) {
    setSelectedScheduleQuantities((current) => {
      const currentQuantity = Math.max(1, current[slot.id] || 1)
      const nextQuantity = Math.max(1, Math.min(getScheduleSlotMaxQuantity(slot), currentQuantity + delta))
      return { ...current, [slot.id]: nextQuantity }
    })
  }

  function continueWithScheduleSelection() {
    const firstSlot = selectedScheduleSlots[0]
    if (!firstSlot) return
    pendingGlideRef.current = true
    setCheckoutIntent("booking")
    setSelectedLocation(firstSlot.location)
    setSelectedClass(firstSlot.classType)
    applyBookingFlowDefaultsForClass(firstSlot.classType, firstSlot.location)
    setSelectedTeacher(firstSlot.teacher)
    setSelectedDate(firstSlot.startTime.split("T")[0] || scheduleDate)
    setSelectedSlot(firstSlot)
    setWaitlistIntent(false)
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setSeatQuantity(1)
    setStep("checkout")
  }

  function startCreditPurchase(link?: { product: { mode: BookingFlowMode; offerId: string }; locationId: string | null }) {
    const nextLocation =
      (link?.locationId ? studioData?.locations.find((location) => location.id === link.locationId) : null) ||
      selectedLocation ||
      (scheduleLocationId !== "all" ? studioData?.locations.find((location) => location.id === scheduleLocationId) : null) ||
      studioData?.locations[0] ||
      null
    const standardCreditClass = nextLocation
      ? studioData?.classTypes.find((classType) => classType.id === studioData?.creditPurchaseClassTypeIds?.[nextLocation.id])
      : null
    const nextClass =
      standardCreditClass ||
      selectedClass ||
      (scheduleClassTypeId !== "all" ? studioData?.classTypes.find((classType) => classType.id === scheduleClassTypeId) : null) ||
      studioData?.classTypes[0] ||
      null

    if (!nextLocation || !nextClass) return

    if (!applyCreditPurchaseDefaultsForClass(nextClass, nextLocation, link?.product)) return

    setCheckoutIntent("credits")
    clearScheduleSelection()
    setSelectedLocation(nextLocation)
    setSelectedClass(nextClass)
    setSelectedTeacher(null)
    setSelectedSlot(null)
    setSelectedDate("")
    setWaitlistIntent(false)
    setWaitlistClaim(null)
    setWaitlistClaimError(null)
    setUseCredit(false)
    setSeatQuantity(1)
    setStep("checkout")
  }

  // Opens the credits checkout for a "buy without picking a class" offer: the offer is the only
  // thing on sale (the page's studio data is already narrowed to it), at the first location that
  // sells it. The customer can still change the location at checkout.
  useEffect(() => {
    if (!offerCreditsOnly || !studioData || offerCheckoutStartedRef.current) return
    if (studioData.locations.length === 0) return
    offerCheckoutStartedRef.current = true
    startCreditPurchase()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offerCreditsOnly, studioData])

  // ?gift=1 (the apps' "Gift vouchers" button, or a studio's own Christmas post) opens the credits
  // checkout already set to "As a gift", when the studio sells gift vouchers. Otherwise the page
  // stays as normal.
  useEffect(() => {
    if (!giftFromUrl || offerTokenFromUrl || !studioData || giftCheckoutStartedRef.current) return
    const gifts = studioData.giftCreditConfig
    if (!gifts?.enabled || !(gifts.allowSingleCredits || gifts.allowClassPacks)) return
    if (studioData.locations.length === 0) return
    giftCheckoutStartedRef.current = true
    startCreditPurchase()
    setPurchaseFor("gift")
    if (!gifts.allowSingleCredits) {
      setBookingType("pack")
      setSelectedOfferId(null)
    }
  }, [giftFromUrl, offerTokenFromUrl, studioData])

  // ?buy=pack:pack-10 (a product's own link from the Products page) opens the same credits checkout
  // with that product picked, when the studio lets people buy without picking a class. If the
  // product isn't on sale (or was removed), the checkout opens on the studio's usual first choice.
  useEffect(() => {
    if (!buyFromUrl || !studioData || buyCheckoutStartedRef.current) return
    if (parseStudioBookingFlowConfig(studioData.bookingFlowConfig).normal.buyCreditsOnlyEnabled === false) return
    if (studioData.locations.length === 0) return
    buyCheckoutStartedRef.current = true
    startCreditPurchase({ product: buyFromUrl, locationId: locationFromUrl })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyFromUrl?.mode, buyFromUrl?.offerId, studioData])

  // Going Back from a class opened by ?classSessionId= must not reopen it, so the link is dropped.
  function forgetLinkedClassSession() {
    if (!classSessionIdFromUrl) return
    dismissedUrlClassSessionIdRef.current = classSessionIdFromUrl
    const next = new URLSearchParams(searchParams.toString())
    next.delete("classSessionId")
    next.delete("link")
    const query = next.toString()
    router.replace(`${window.location.pathname}${query ? `?${query}` : ""}`, { scroll: false })
  }

  function handleChromeBack() {
    // Leaving the payment step: close its checkout unless a payment is going through right now.
    if (step === "checkout" && !paymentFormBusy) abandonOpenProviderCheckout()
    if (step === "checkout" && checkoutIntent === "credits") {
      setCheckoutIntent("booking")
      setSelectedSlot(null)
      setStep("location")
      return
    }
    if (step === "checkout" && (bookingView === "schedule" || eventCheckout)) {
      forgetLinkedClassSession()
      setSelectedSlot(null)
      setWaitlistIntent(false)
      setStep("location")
      return
    }
    setStep(STEPS[Math.max(0, STEPS.indexOf(step) - 1)])
  }

  // A member with no password yet (every imported member) who signs in on a class or event checkout
  // sets one and comes straight back to that checkout, not to their account page.
  const classLinkReturnTo =
    !offerTokenFromUrl && step === "checkout" && checkoutIntent === "booking" && selectedSlot && selectedScheduleSlots.length === 0
      ? buildClassLinkReturnTo(subdomain, {
          classSessionId: selectedSlot.id,
          linkCode: classSessionIdFromUrl === selectedSlot.id ? bookingLinkCodeFromUrl : null,
          embed: false,
          fromEvents: cameFromEventsBox,
        })
      : null

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault()
    authRequestVersionRef.current += 1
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
          authMode === "register" && studioData?.bookingFeatures?.waiver === "signup" && studioData.waiver
            ? { ...authForm, waiverAcceptance: bookingWaiverAcceptancePayload(studioData.waiver, signupWaiverAgreement) }
            : authForm
        )
      })

      if (!res.ok) {
        const data = await res.json()
        if ((data?.code === "WAIVER_CHANGED" || data?.code === "WAIVER_REQUIRED") && data.waiver) {
          // Show the waiver the server asked for, even if this page loaded before it was switched on.
          setStudioData((current) =>
            current
              ? {
                  ...current,
                  waiver: data.waiver,
                  bookingFeatures: {
                    ...(current.bookingFeatures || { locationFirst: false, scrollToConfirm: false, chooseCredits: false, addPersonLater: false }),
                    waiver: "signup",
                  },
                }
              : current
          )
          setSignupWaiverAgreement((current) => ({ ...current, accepted: false }))
        }
        throw new Error(data.error || "Authentication failed")
      }

      const data = await res.json()
      if (authMode === "login" && data?.requiresPasswordReset && data?.redirectTo) {
        setAuthLoading(false)
        router.push(offerTokenFromUrl ? withSpecialOfferReturnTo(data.redirectTo, subdomain, offerTokenFromUrl) : withClientAuthReturnTo(data.redirectTo, classLinkReturnTo))
        return
      }
      if (typeof data?.token !== "string") throw new Error("Failed to create session")
      storeClientToken(subdomain, data.token)
      // A step change can start another /me request while login is in flight.
      // Invalidate that request, then reload the canonical profile using the
      // exact token just returned rather than displaying login response data.
      const requestVersion = ++authRequestVersionRef.current
      const profileRes = await fetchFreshClientProfile(subdomain, data.token)
      if (profileRes.status === 401) {
        await clearExpiredClientSession(subdomain)
        throw new Error("Your session expired. Please sign in again.")
      }
      if (!profileRes.ok) {
        throw new Error("Signed in, but your current credits could not be loaded. Please try again.")
      }
      const profile = await profileRes.json()
      if (step === "checkout") pendingGlideRef.current = true
      if (requestVersion === authRequestVersionRef.current) setClient(profile)
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed")
    }
    setAuthLoading(false)
  }

  async function handleLogout() {
    authRequestVersionRef.current += 1
    try {
      await fetch(`/api/booking/${subdomain}/logout`, { method: "POST" })
    } finally {
      // Invalidate any /me request that began while the logout request was in
      // flight, then clear both browser identities together.
      authRequestVersionRef.current += 1
      clearStoredClientToken(subdomain)
      setClient(null)
    }
  }

  function resetPaymentIntentForPromotionChange() {
    creditPurchaseAttemptIdRef.current = null
    setClientSecret(null)
    setProviderCheckout(null)
    setStripePublishableKey(null)
    setPaymentId(null)
    setConnectedAccountId(null)
    setPaymentCurrency(null)
    setSavedPaymentMethod(null)
    setPaymentError(null)
    setPaymentIntentRequested(false)
  }

  function cancelPendingPromotionCheck() {
    promotionRequestIdRef.current += 1
    setPromotionLoading(false)
  }

  async function handleApplyPromotion(codeOverride?: string) {
    const code = normalizePromotionCodeFromQuery(codeOverride ?? promotionCode)
    if (!code) {
      setPromotionError("Enter a valid discount code.")
      return
    }
    if (!client) {
      setPromotionError("Sign in before applying a discount code.")
      return
    }
    if (checkoutIntent === "credits" && purchaseFor === "gift") {
      setPromotionError("Discount codes are not available for gift purchases.")
      return
    }
    if (checkoutIntent === "booking" && bookingType === "single" && effectiveUseCredit) {
      setPromotionError("Turn off class credits before applying a discount code.")
      return
    }
    const locationId = selectedSlot?.location.id || selectedLocation?.id
    const classTypeId = selectedSlot?.classType.id || selectedClass?.id
    const subtotalMinor = toMinorCurrencyAmount(calculatePrice(), selectedDisplayCurrency)
    if (!locationId || !classTypeId || subtotalMinor <= 0) {
      setPromotionError("Complete the checkout selection before applying a discount.")
      return
    }

    const requestId = ++promotionRequestIdRef.current
    setPromotionLoading(true)
    setPromotionError(null)
    try {
      const response = await fetch(`/api/booking/${subdomain}/promotions/validate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getStoredClientAuthHeaders(subdomain),
        },
        body: JSON.stringify({
          code,
          bookingType,
          locationId,
          classTypeId,
          currency: selectedDisplayCurrency,
          subtotalMinor,
          checkout: checkoutIntent,
          places: creditUseCount,
        }),
      })
      const data = await response.json().catch(() => ({}))
      // The checkout changed while the code was being checked, so this answer
      // is for a different price. A newer check (or none) owns the result.
      if (requestId !== promotionRequestIdRef.current) return
      if (!response.ok || !data?.promotion) {
        throw new Error(data?.error || "This discount code could not be applied.")
      }
      const promotion = data.promotion as Omit<AppliedPromotion, "subtotalMinor">
      if (
        typeof promotion.promotionId !== "string" ||
        typeof promotion.code !== "string" ||
        !Number.isSafeInteger(promotion.discountAmountMinor) ||
        !Number.isSafeInteger(promotion.finalAmountMinor)
      ) {
        throw new Error("The discount response was invalid. Please try again.")
      }
      setPromotionCode(promotion.code)
      setAppliedPromotion({ ...promotion, subtotalMinor })
      promotionAttemptIdRef.current = newPromotionAttemptId()
      resetPaymentIntentForPromotionChange()
    } catch (error) {
      if (requestId !== promotionRequestIdRef.current) return
      setAppliedPromotion(null)
      promotionAttemptIdRef.current = ""
      setPromotionError(error instanceof Error ? error.message : "This discount code could not be applied.")
    } finally {
      if (requestId === promotionRequestIdRef.current) setPromotionLoading(false)
    }
  }

  // Leave the payment step without paying so a different option can be
  // chosen. A cancelled checkout gives its discount code hold back, so the
  // next payment needs a fresh hold for the code.
  function reopenCheckoutOptions() {
    paymentIntentRequestVersionRef.current += 1
    paymentIntentCreationInFlightRef.current = false
    bookingPaymentAttemptIdRef.current = null
    setCreatingPaymentIntent(false)
    setPaymentFormBusy(false)
    if (appliedPromotion) promotionAttemptIdRef.current = newPromotionAttemptId()
    resetPaymentIntentForPromotionChange()
  }

  // The checkout on screen, for closing it when the page throws it away (Back, a new selection, a
  // different account). A closed checkout can't be paid, and it gives back any code or offer it held
  // straight away instead of after 30 minutes.
  const providerCheckoutRef = useRef<ProviderCheckoutEnvelope | null>(null)
  const paymentFormBusyRef = useRef(false)
  useEffect(() => {
    providerCheckoutRef.current = providerCheckout
  }, [providerCheckout])
  useEffect(() => {
    paymentFormBusyRef.current = paymentFormBusy
  }, [paymentFormBusy])

  function abandonOpenProviderCheckout() {
    const open = providerCheckoutRef.current
    // Never while a payment is going through: a 3D Secure check or a PayPal or wallet window keeps
    // the checkout open until the provider captures what the customer approved.
    if (!open || paymentFormBusyRef.current) return
    providerCheckoutRef.current = null
    void abandonProviderCheckout(open).catch(() => undefined)
  }

  // A checkout belongs to the account that started it. After "Change" or signing in as someone
  // else, start the payment over so the new account can never pay the previous account's checkout.
  const checkoutClientIdRef = useRef<string | null>(null)
  useEffect(() => {
    const previous = checkoutClientIdRef.current
    const current = client?.id ?? null
    checkoutClientIdRef.current = current
    if (!previous || previous === current) return
    abandonOpenProviderCheckout()
    reopenCheckoutOptions()
    cancelPendingPromotionCheck()
    setAppliedPromotion(null)
    setPromotionError(null)
    promotionAttemptIdRef.current = ""
    promotionAutoApplyKeyRef.current = ""
  }, [client?.id])

  async function handleChangeCheckoutOption() {
    setChangingCheckoutOption(true)
    setChangeCheckoutOptionError(null)
    try {
      // The older direct Stripe card form has no checkout to close here; its
      // unpaid payment is cancelled with Stripe when the next one starts.
      if (providerCheckout) await abandonProviderCheckout(providerCheckout)
      reopenCheckoutOptions()
    } catch (error) {
      setChangeCheckoutOptionError(
        error instanceof Error ? error.message : "This payment could not be cancelled. Please try again."
      )
    } finally {
      setChangingCheckoutOption(false)
    }
  }

  function handleRemovePromotion() {
    cancelPendingPromotionCheck()
    promotionLinkDismissedRef.current = true
    setAppliedPromotion(null)
    setPromotionError(null)
    promotionAttemptIdRef.current = ""
    promotionAutoApplyKeyRef.current = ""
    resetPaymentIntentForPromotionChange()
  }

  // Sprint switches at checkout: which balances could pay, whether this adds a person, and
  // whether the customer still has to agree to the studio's waiver.
  const checkoutOptionsClassId =
    step === "checkout" && checkoutIntent === "booking" && selectedSlot ? selectedSlot.id : null
  const bookingOptionsNeeded = Boolean(
    client &&
      checkoutOptionsClassId &&
      studioData?.bookingFeatures &&
      (studioData.bookingFeatures.chooseCredits ||
        studioData.bookingFeatures.addPersonLater ||
        studioData.bookingFeatures.waiver !== "off")
  )
  const bookingOptionsKey = bookingOptionsNeeded
    ? `${client?.id}:${checkoutOptionsClassId}:${bookingOptionsRefreshKey}`
    : null
  const bookingOptionsSettled = !bookingOptionsKey || bookingOptionsSettledKey === bookingOptionsKey
  useEffect(() => {
    const features = studioData?.bookingFeatures
    if (
      !client ||
      !checkoutOptionsClassId ||
      !features ||
      !(features.chooseCredits || features.addPersonLater || features.waiver !== "off")
    ) {
      setCreditOptions([])
      setExtraPlaceState(null)
      setCheckoutWaiver(null)
      return
    }
    const requestId = ++bookingOptionsRequestRef.current
    const settledKey = `${client.id}:${checkoutOptionsClassId}:${bookingOptionsRefreshKey}`
    void fetch(
      `/api/booking/${subdomain}/booking-options?classSessionId=${encodeURIComponent(checkoutOptionsClassId)}`,
      { headers: getStoredClientAuthHeaders(subdomain), cache: "no-store" }
    )
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!data || requestId !== bookingOptionsRequestRef.current) return
        const options: BookingCreditOption[] = Array.isArray(data.creditChoice?.options) ? data.creditChoice.options : []
        setCreditOptions(options)
        setSelectedCreditGrantId((current) =>
          options.some((option) => option.grantId === current) ? current : options[0]?.grantId || null
        )
        setExtraPlaceState(data.extraPlace && data.extraPlace.bookedPlaces > 0 ? data.extraPlace : null)
        setCheckoutWaiver(data.waiver?.needsAcceptance && data.waiver.template ? data.waiver.template : null)
      })
      .catch(() => undefined)
      .finally(() => {
        if (requestId === bookingOptionsRequestRef.current) setBookingOptionsSettledKey(settledKey)
      })
  }, [client?.id, checkoutOptionsClassId, studioData?.bookingFeatures, subdomain, bookingOptionsRefreshKey])

  const extraPlaceMode = Boolean(extraPlaceState) && selectedScheduleSlots.length <= 1 && !waitlistClaim && checkoutIntent === "booking"
  const chosenCreditGrantIdForRequest =
    creditOptions.length > 1 && bookingType === "single" && effectiveUseCredit ? selectedCreditGrantId : null

  // An extra place is always one place, however many were picked on the timetable.
  useEffect(() => {
    if (!extraPlaceMode) return
    if (bookingType !== "single") setBookingType("single")
    if (seatQuantity !== 1) setSeatQuantity(1)
    const onlyScheduleSlot = selectedScheduleSlots.length === 1 ? selectedScheduleSlots[0] : null
    if (onlyScheduleSlot && (selectedScheduleQuantities[onlyScheduleSlot.id] || 1) !== 1) {
      setSelectedScheduleQuantities({ [onlyScheduleSlot.id]: 1 })
    }
  }, [bookingType, extraPlaceMode, seatQuantity, selectedScheduleQuantities, selectedScheduleSlots])

  // "Bring the Confirm button into view": once per class picked, on phones only, after the
  // checkout has finished loading so nothing pushes the button away again.
  useEffect(() => {
    if (!scrollToConfirmEnabled || step !== "checkout" || !pendingGlideRef.current || !bookingOptionsSettled) return
    pendingGlideRef.current = false
    const timer = window.setTimeout(() => {
      glideElementIntoView(confirmAreaRef.current, client ? "end" : "start")
    }, 250)
    return () => window.clearTimeout(timer)
  }, [bookingOptionsSettled, client, scrollToConfirmEnabled, step])

  async function handleAcceptCheckoutWaiver() {
    if (!checkoutWaiver || !isBookingWaiverAgreementComplete(waiverAgreement)) return
    setWaiverSaving(true)
    setWaiverError(null)
    try {
      const response = await fetch(`/api/booking/${subdomain}/waiver`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getStoredClientAuthHeaders(subdomain) },
        body: JSON.stringify(bookingWaiverAcceptancePayload(checkoutWaiver, waiverAgreement)),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 409 && data?.template) {
        setCheckoutWaiver(data.template)
        setWaiverAgreement((current) => ({ ...current, accepted: false }))
      }
      if (!response.ok) throw new Error(data?.error || "Your agreement could not be saved. Please try again.")
      setCheckoutWaiver(null)
      pendingGlideRef.current = true
    } catch (error) {
      setWaiverError(error instanceof Error ? error.message : "Your agreement could not be saved. Please try again.")
    } finally {
      setWaiverSaving(false)
    }
  }

  // Create PaymentIntent when user is logged in and on checkout step with Stripe enabled
  useEffect(() => {
    async function createPaymentIntent() {
      if (step !== "checkout" || !client || !studioData?.stripeEnabled || clientSecret || providerCheckout) return
      if (!paymentIntentRequested) return
      const selectedClassSessionIds = selectedScheduleSlots.length > 0
        ? selectedScheduleSlots.map((slot) => slot.id)
        : selectedSlot
          ? [selectedSlot.id]
          : []
      const selectedClassSessionQuantities = selectedScheduleSlots.length > 0
        ? selectedScheduleSlots.map((slot) => ({
            classSessionId: slot.id,
            quantity: getScheduleSlotQuantity(slot.id),
          }))
        : selectedSlot
          ? [{ classSessionId: selectedSlot.id, quantity: seatQuantity }]
          : []
      if (checkoutIntent === "booking") {
        if (!selectedSlot) return
        if (waitlistIntent) return
        if (bookingType === "single" && allSelectedCreditSlotsAreFree) return
        const selectedSeatCount = selectedScheduleSlots.length > 0 ? getSelectedScheduleSeatCount() : seatQuantity
        const isFullCreditCheckout =
          bookingType === "single" &&
          effectiveUseCredit &&
          (selectedLocationCredits >= selectedSeatCount ||
            (Boolean(selectedFutureMembershipPlan) &&
              (selectedFutureMembershipPlan?.remainingFutureCredits || 0) >= selectedSeatCount))
        if (isFullCreditCheckout) return
      }
      if (checkoutIntent === "credits" && (!selectedLocation || !selectedClass)) return
      if (paymentIntentCreationInFlightRef.current) return
      paymentIntentCreationInFlightRef.current = true
      const requestVersion = paymentIntentRequestVersionRef.current
      const requestIsCurrent = () =>
        requestVersion === paymentIntentRequestVersionRef.current
      
      setCreatingPaymentIntent(true)
      setPaymentError(null)

      try {
        const res = await fetch(
          checkoutIntent === "credits"
            ? `/api/booking/${subdomain}/create-credit-purchase-intent`
            : `/api/booking/${subdomain}/create-payment-intent`,
          {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getStoredClientAuthHeaders(subdomain),
          },
          body: JSON.stringify(
            checkoutIntent === "credits"
              ? {
                  locationId: selectedLocation?.id,
                  classTypeId: selectedClass?.id,
                  purchaseAttemptId:
                    creditPurchaseAttemptIdRef.current ||
                    (creditPurchaseAttemptIdRef.current = crypto.randomUUID()),
                  bookingType,
                  offerId: selectedBookingOffer?.id,
                  packSize: bookingType === "pack" || bookingType === "intro" ? packSize : undefined,
                  autoRenew: bookingType === "pack" ? autoRenew && !paidOnce : undefined,
                  creditQuantity: bookingType === "single" ? creditQuantity : undefined,
                  purchaseFor: isGiftPurchase ? "gift" : "self",
                  currency: selectedDisplayCurrency,
                  ...(offerCreditsOnly && offerTokenFromUrl ? { specialOfferToken: offerTokenFromUrl } : {}),
                  returnSource: "book",
                  checkoutPresentation: "EMBEDDED_WEB",
                  recurringConsent:
                    !paidOnce &&
                    (bookingType === "recurring" ||
                      (bookingType === "pack" && autoRenew))
                      ? {
                          accepted: true,
                          version: PROVIDER_RECURRING_CONSENT_VERSION,
                        }
                      : undefined,
                  customerSavedMethodConsent:
                    shouldSaveNewCard &&
                    bookingType !== "recurring" &&
                    !(bookingType === "pack" && autoRenew)
                      ? {
                          accepted: true,
                          version:
                            PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
                        }
                      : undefined,
                  giftRecipient: isGiftPurchase ? giftRecipient : undefined,
                  promotionCode: appliedPromotion?.code,
                  promotionAttemptId: appliedPromotion ? promotionAttemptIdRef.current : undefined,
                }
              : {
                  classSessionId: selectedSlot!.id,
                  classSessionIds: selectedClassSessionIds,
                  classSessionQuantities: selectedClassSessionQuantities,
                  clientEmail: client.email,
                  clientFirstName: client.firstName,
                  clientLastName: client.lastName,
                  trackingCode: activeTrackingCode,
                  bookingType,
                  offerId: selectedBookingOffer?.id,
                  packSize: bookingType === "pack" || bookingType === "intro" ? packSize : undefined,
                  autoRenew: bookingType === "pack" ? autoRenew && !paidOnce : undefined,
                  currency: selectedDisplayCurrency,
                  returnSource: "book",
                  checkoutPresentation: "EMBEDDED_WEB",
                  recurringConsent:
                    !paidOnce &&
                    (bookingType === "recurring" ||
                      (bookingType === "pack" && autoRenew))
                      ? {
                          accepted: true,
                          version: PROVIDER_RECURRING_CONSENT_VERSION,
                        }
                      : undefined,
                  customerSavedMethodConsent:
                    shouldSaveNewCard &&
                    bookingType !== "recurring" &&
                    !(bookingType === "pack" && autoRenew)
                      ? {
                          accepted: true,
                          version:
                            PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_VERSION,
                        }
                      : undefined,
                  useCredit: bookingType === "single" ? effectiveUseCredit : undefined,
                  futureMembershipPlanId:
                    bookingType === "single" && effectiveUseCredit
                      ? selectedFutureMembershipPlan?.id || null
                      : null,
                  waitlistClaimId: waitlistClaim?.id,
                  quantity: selectedScheduleSlots.length > 0 ? 1 : seatQuantity,
                  creditGrantId: chosenCreditGrantIdForRequest || undefined,
                  addPerson: extraPlaceMode ? true : undefined,
                  guestName: extraPlaceMode ? guestName : undefined,
                  bookingLinkCode: bookingLinkCodeFromUrl || undefined,
                  promotionCode: appliedPromotion?.code,
                  promotionAttemptId: appliedPromotion ? promotionAttemptIdRef.current : undefined,
                  paymentAttemptId:
                    bookingPaymentAttemptIdRef.current ||
                    (bookingPaymentAttemptIdRef.current = crypto.randomUUID()),
                  ...(offerTokenFromUrl && specialOfferView
                    ? specialOfferPaymentFields({ token: offerTokenFromUrl, view: specialOfferView, classSessionId: selectedSlot!.id })
                    : {}),
                }
          )
          }
        )

        const data = await res.json().catch(() => ({}))
        // A provider response belongs only to the exact selection that
        // created it. If the checkout configuration changed while the
        // network request was running, never mount that older payment form.
        // Close an already-created stale checkout so it cannot be reused.
        if (!requestIsCurrent()) {
          if (data.checkout) {
            await abandonProviderCheckout(
              data.checkout as ProviderCheckoutEnvelope
            ).catch(() => undefined)
          }
          return
        }
        if (!res.ok) {
          if (res.status === 401 && data.code === "CLIENT_SESSION_REQUIRED") {
            // The member's sign-in ran out while checkout was open: show the sign-in form again.
            await clearExpiredClientSession(subdomain)
            setClient(null)
            setPaymentIntentRequested(false)
            throw new Error("Your session expired. Please sign in again.")
          }
          if (data.code === "WAIVER_REQUIRED") {
            // Show the waiver step instead of a payment error; payment starts again once agreed.
            setBookingOptionsRefreshKey((key) => key + 1)
            setPaymentIntentRequested(false)
            return
          }
          if (
            checkoutIntent === "credits" &&
            data.code === "CREDIT_PURCHASE_ATTEMPT_MISMATCH"
          ) {
            creditPurchaseAttemptIdRef.current = null
          }
          throw new Error(data.error || "Failed to initialize payment")
        }

        if (data.checkout) {
          const checkout = data.checkout as ProviderCheckoutEnvelope
          if (checkout.presentation?.kind === "EMBEDDED_WEB") {
            setProviderCheckout(checkout)
            return
          }
          await continueProviderBookingCheckout(
            checkout,
            checkoutIntent === "credits"
              ? ["CREDIT_PURCHASE", "GIFT_CREDIT_PURCHASE"]
              : ["BOOKING"]
          )
          return
        }
        setClientSecret(data.clientSecret)
        setStripePublishableKey(data.publishableKey)
        setPaymentId(data.paymentId)
        setConnectedAccountId(data.connectedAccountId)
        setPaymentCurrency(normalizeCurrencyCode(data.currency || selectedDisplayCurrency))
        setSavedPaymentMethod(data.savedPaymentMethod || data.savedCard || null)
      } catch (err) {
        if (requestIsCurrent()) {
          setPaymentError(err instanceof Error ? err.message : "Failed to initialize payment")
        }
      } finally {
        if (requestIsCurrent()) {
          paymentIntentCreationInFlightRef.current = false
          setCreatingPaymentIntent(false)
        }
      }
    }

    createPaymentIntent()
  }, [
    step,
    client,
    checkoutIntent,
    selectedSlot,
    selectedLocation,
    selectedClass,
    selectedScheduleSlots,
    studioData?.stripeEnabled,
    subdomain,
    clientSecret,
    providerCheckout,
    paymentIntentRequested,
    shouldSaveNewCard,
    paymentIntentRetryKey,
    activeTrackingCode,
    bookingType,
    selectedBookingOffer?.id,
    selectedDisplayCurrency,
    packSize,
    autoRenew,
    purchaseFor,
    giftRecipient,
    useCredit,
    selectedLocationCredits,
    canUseAnyMembershipCredit,
    allSelectedCreditSlotsAreFree,
    waitlistIntent,
    waitlistClaim?.id,
    seatQuantity,
    creditQuantity,
    selectedScheduleQuantities,
    appliedPromotion?.code,
    chosenCreditGrantIdForRequest,
    extraPlaceMode,
    guestName,
  ])

  useEffect(() => {
    if (step !== "checkout") return
    abandonOpenProviderCheckout()
    paymentIntentRequestVersionRef.current += 1
    paymentIntentCreationInFlightRef.current = false
    setCreatingPaymentIntent(false)
    setClientSecret(null)
    setProviderCheckout(null)
    setStripePublishableKey(null)
    setPaymentId(null)
    setConnectedAccountId(null)
    setPaymentCurrency(null)
    setSavedPaymentMethod(null)
    setPaymentError(null)
    setPaymentIntentRequested(false)
    cancelPendingPromotionCheck()
    setAppliedPromotion(null)
    setPromotionError(null)
    promotionAttemptIdRef.current = ""
    creditPurchaseAttemptIdRef.current = null
    bookingPaymentAttemptIdRef.current = null
  }, [step, checkoutIntent, bookingType, selectedBookingOffer?.id, packSize, autoRenew, useCredit, purchaseFor, giftRecipient.firstName, giftRecipient.lastName, giftRecipient.email, giftRecipient.message, selectedSlot?.id, selectedScheduleSlots.map((slot) => slot.id).join("|"), JSON.stringify(selectedScheduleQuantities), selectedLocation?.id, selectedClass?.id, waitlistIntent, waitlistClaim?.id, seatQuantity, creditQuantity, chosenCreditGrantIdForRequest, extraPlaceMode, guestName])

  useEffect(() => {
    if (!appliedPromotion || checkoutIntent !== "booking" || bookingType !== "single" || !effectiveUseCredit) return
    cancelPendingPromotionCheck()
    setAppliedPromotion(null)
    setPromotionError(null)
    promotionAttemptIdRef.current = ""
    promotionAutoApplyKeyRef.current = ""
    resetPaymentIntentForPromotionChange()
  }, [appliedPromotion, bookingType, checkoutIntent, effectiveUseCredit])

  useEffect(() => {
    if (!promotionCodeFromUrl || !client || step !== "checkout" || appliedPromotion || promotionLoading) return
    if (promotionLinkDismissedRef.current) return
    if (checkoutIntent === "credits" && purchaseFor === "gift") return
    if (checkoutIntent === "booking" && bookingType === "single" && effectiveUseCredit) return
    const locationId = selectedSlot?.location.id || selectedLocation?.id
    const classTypeId = selectedSlot?.classType.id || selectedClass?.id
    const subtotalMinor = toMinorCurrencyAmount(calculatePrice(), selectedDisplayCurrency)
    if (!locationId || !classTypeId || subtotalMinor <= 0) return
    const autoApplyKey = [client.id, checkoutIntent, bookingType, locationId, classTypeId, subtotalMinor, promotionCodeFromUrl].join(":")
    if (promotionAutoApplyKeyRef.current === autoApplyKey) return
    promotionAutoApplyKeyRef.current = autoApplyKey
    void handleApplyPromotion(promotionCodeFromUrl)
  }, [promotionCodeFromUrl, client?.id, step, checkoutIntent, purchaseFor, bookingType, selectedSlot?.id, selectedLocation?.id, selectedClass?.id, selectedScheduleSlots, selectedScheduleQuantities, seatQuantity, creditQuantity, selectedOfferId, packSize, autoRenew, useCredit, effectiveUseCredit, selectedDisplayCurrency, appliedPromotion, promotionLoading])
  // Handle successful payment completion
  function handlePaymentSuccess(bookingData: BookingDetails) {
    setBookingDetails(bookingData)
    setBookingComplete(true)
  }

  async function handleConfirmBooking() {
    if (!selectedSlot || !client) return
    const classSessionIds = selectedScheduleSlots.length > 0
      ? selectedScheduleSlots.map((slot) => slot.id)
      : [selectedSlot.id]
    const classSessionQuantities = selectedScheduleSlots.length > 0
      ? selectedScheduleSlots.map((slot) => ({
          classSessionId: slot.id,
          quantity: getScheduleSlotQuantity(slot.id),
        }))
      : [{ classSessionId: selectedSlot.id, quantity: seatQuantity }]
    setBookingLoading(true)

    try {
      // Free or fully credit-funded booking; paid bookings use the payment checkout above.
      const res = await fetch(`/api/booking/${subdomain}/book`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getStoredClientAuthHeaders(subdomain),
        },
        body: JSON.stringify({
          classSessionId: selectedSlot.id,
          classSessionIds,
          classSessionQuantities,
          bookingType,
          offerId: selectedBookingOffer?.id,
          packSize: bookingType === "pack" || bookingType === "intro" ? packSize : undefined,
          autoRenew: bookingType === "pack" ? autoRenew : undefined,
          useCredit: bookingType === "single" ? effectiveUseCredit : false,
          futureMembershipPlanId:
            bookingType === "single" && effectiveUseCredit
              ? selectedFutureMembershipPlan?.id || null
              : null,
          trackingCode: activeTrackingCode,
          waitlistClaimId: waitlistClaim?.id,
          quantity: selectedScheduleSlots.length > 0 ? 1 : seatQuantity,
          creditGrantId: chosenCreditGrantIdForRequest || undefined,
          addPerson: extraPlaceMode ? true : undefined,
          guestName: extraPlaceMode ? guestName : undefined,
          bookingLinkCode: bookingLinkCodeFromUrl || undefined,
          promotionCode: freeWithPromotionCode ? appliedPromotion?.code : undefined,
          promotionAttemptId: freeWithPromotionCode ? promotionAttemptIdRef.current : undefined,
        })
      })

      if (!res.ok) {
        const data = await res.json()
        if (data?.code === "WAIVER_REQUIRED") setBookingOptionsRefreshKey((key) => key + 1)
        throw new Error(data.error || "Booking failed")
      }

      const result = await res.json().catch(() => ({}))
      const paidWith = Array.isArray(result?.paidWith) && result.paidWith.length > 0
        ? result.paidWith
            .map((source: { title: string; places: number }) =>
              result.paidWith.length > 1 || source.places > 1 ? `${source.title} (${source.places})` : source.title
            )
            .join(", ")
        : null
      if (paidWith || extraPlaceMode) {
        const slotTimeZone = resolveSlotTimeZone(selectedSlot, studioData?.timezone)
        setBookingDetails({
          kind: "booking",
          className: selectedSlot.classType.name,
          date: formatDateInTimeZone(selectedSlot.startTime, slotTimeZone, { weekday: "long", month: "long", day: "numeric" }),
          time: formatTimeInTimeZone(selectedSlot.startTime, slotTimeZone),
          location: selectedSlot.location.name,
          teacher: `${selectedSlot.teacher.user.firstName} ${selectedSlot.teacher.user.lastName}`,
          price: 0,
          paidWith,
          note: extraPlaceMode ? `Extra place added${guestName.trim() ? ` for ${guestName.trim()}` : ""}` : null,
        })
        setBookingComplete(true)
        setBookingLoading(false)
        return
      }

      router.push(`/${subdomain}/account`)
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
        headers: {
          "Content-Type": "application/json",
          ...getStoredClientAuthHeaders(subdomain),
        },
        body: JSON.stringify({ classSessionId: selectedSlot.id, bookingLinkCode: bookingLinkCodeFromUrl || undefined }),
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

  function getSelectedScheduleSinglePrices() {
    const slots = selectedScheduleSlots.length > 0 ? selectedScheduleSlots : selectedSlot ? [selectedSlot] : []
    return slots.flatMap((slot) => {
      const slotFlow = resolveClassBookingFlowForLocation({
        studioConfig: studioData?.bookingFlowConfig,
        classOverride: slot.classType.bookingFlowConfig,
        locationId: slot.location.id,
        locationName: slot.location.name,
      })
      const slotOffer = resolveBookingFlowOffer(
        slotFlow,
        "single",
        slotFlow.defaultSelection.mode === "single" ? slotFlow.defaultSelection.offerId : null
      )
      const price = calculateBookingFlowPrice({
        basePrice: slot.classType.price,
        bookingType: "single",
        flow: slotFlow,
        offerId: slotOffer?.id,
      })
      const quantity = selectedScheduleSlots.length > 0 ? getScheduleSlotQuantity(slot.id) : seatQuantity
      return Array.from({ length: quantity }, () => price)
    })
  }

  function calculateCheckoutPriceFor(mode: BookingFlowMode, offerId?: string | null, packSizeOverride?: number) {
    if (!selectedClass) return 0
    const singlePrices = getSelectedScheduleSinglePrices()
    const selectedSeatCount = selectedScheduleSlots.length > 0 ? getSelectedScheduleSeatCount() : seatQuantity
    const shouldApplySingleCredits =
      mode === "single" &&
      (bookingType === "single"
        ? effectiveUseCredit
        : canUseAnyMembershipCredit)
    if (mode === "single" && selectedScheduleSlots.length > 0) {
      const creditsApplied = shouldApplySingleCredits
        ? selectedFutureMembershipPlan
          ? Math.min(selectedFutureMembershipPlan.remainingFutureCredits, singlePrices.length)
          : Math.min(selectedLocationCredits, singlePrices.length)
        : 0
      return singlePrices.slice(creditsApplied).reduce((sum, price) => sum + price, 0)
    }
    const sessionCount = selectedScheduleSlots.length > 0 ? selectedSeatCount : 1
    const offer = resolveBookingFlowOffer(resolvedBookingFlow, mode, offerId ?? selectedOfferId)
    const resolvedPackSize =
      (mode === "pack" || mode === "intro") && offer && "packSize" in offer
        ? offer.packSize
        : packSizeOverride ?? packSize
    const basePrice = calculateBookingFlowPrice({
      basePrice: selectedClass.price,
      bookingType: mode,
      flow: resolvedBookingFlow,
      packSize: resolvedPackSize,
      offerId: offer?.id ?? offerId ?? selectedBookingOffer?.id,
    })
    if (checkoutIntent === "credits" && mode === "single") {
      return basePrice * creditQuantity
    }
    if (mode === "single") {
      const total = basePrice * seatQuantity * sessionCount
      if (!shouldApplySingleCredits) return total
      if (
        selectedScheduleSlots.length === 0 &&
        selectedFutureMembershipPlan &&
        selectedFutureMembershipPlan.remainingFutureCredits >= seatQuantity * sessionCount
      ) {
        return 0
      }
      if (selectedLocationCredits > 0) {
        return Math.max(0, total - basePrice * Math.min(selectedLocationCredits, seatQuantity * sessionCount))
      }
      return 0
    }
    if (selectedScheduleSlots.length === 0 || selectedSeatCount <= 1) return basePrice
    const includedCredits =
      mode === "recurring" && offer && "creditsPerInterval" in offer
        ? offer.creditsPerInterval
        : (mode === "pack" || mode === "intro") && offer && "packSize" in offer
          ? offer.packSize
          : 0
    const existingCreditsApplied = Math.min(selectedLocationCredits, Math.max(0, singlePrices.length - includedCredits))
    const extraDropIns = singlePrices
      .slice(Math.max(0, includedCredits + existingCreditsApplied))
      .reduce((sum, price) => sum + price, 0)
    return basePrice + extraDropIns
  }

  function getExistingCreditsAppliedForCheckout(mode: BookingFlowMode, offerId?: string | null, packSizeOverride?: number) {
    const singlePrices = getSelectedScheduleSinglePrices()
    if (mode === "single") {
      if (selectedFutureMembershipPlan) return 0
      return effectiveUseCredit ? Math.min(selectedLocationCredits, singlePrices.length) : 0
    }
    if (selectedScheduleSlots.length === 0) return 0
    const offer = resolveBookingFlowOffer(resolvedBookingFlow, mode, offerId ?? selectedOfferId)
    const includedCredits =
      mode === "recurring" && offer && "creditsPerInterval" in offer
        ? offer.creditsPerInterval
        : (mode === "pack" || mode === "intro") && offer && "packSize" in offer
          ? offer.packSize
          : (mode === "pack" || mode === "intro" ? packSizeOverride ?? packSize : 0)
    return Math.min(selectedLocationCredits, Math.max(0, singlePrices.length - includedCredits))
  }

  function getCheckoutPricingBreakdown() {
    if (isCreditCheckout || selectedScheduleSlots.length === 0) return []

    const singlePrices = getSelectedScheduleSinglePrices()
    const selectedSeatCount = singlePrices.length
    if (selectedSeatCount <= 1) return []

    if (bookingType === "single") {
      if (effectiveUseCredit) {
        const creditsApplied = selectedFutureMembershipPlan
          ? Math.min(selectedFutureMembershipPlan.remainingFutureCredits, selectedSeatCount)
          : Math.min(selectedLocationCredits, selectedSeatCount)
        const paidSpotCount = Math.max(0, selectedSeatCount - creditsApplied)
        const paidAmount = singlePrices.slice(creditsApplied).reduce((sum, price) => sum + price, 0)
        const breakdown = [{
          label: selectedFutureMembershipPlan ? "Next membership credits reserved" : "Existing credits used",
          detail: selectedFutureMembershipPlan
            ? `${creditsApplied} of ${selectedSeatCount} selected spot${selectedSeatCount === 1 ? "" : "s"} reserved from the next membership period`
            : `${creditsApplied} of ${selectedSeatCount} selected spot${selectedSeatCount === 1 ? "" : "s"} covered from your current balance`,
          amount: formatPrice(0),
        }]
        if (paidSpotCount > 0) {
          breakdown.push({
            label: eventCheckout ? "Remaining event places" : "Remaining drop-in classes",
            detail: `${paidSpotCount} selected spot${paidSpotCount === 1 ? "" : "s"} charged at single-class price`,
            amount: formatPrice(paidAmount),
          })
        }
        return breakdown
      }
      return [{
        label: eventCheckout ? "Event places" : "Drop-in classes",
        detail: `${selectedSeatCount} selected spot${selectedSeatCount === 1 ? "" : "s"}`,
        amount: formatPrice(singlePrices.reduce((sum, price) => sum + price, 0)),
      }]
    }

    const offer = selectedBookingOffer
    const includedCredits =
      bookingType === "recurring" && selectedSubscriptionOffer
        ? selectedSubscriptionOffer.creditsPerInterval
        : bookingType === "intro" && selectedIntroOffer
          ? selectedIntroOffer.packSize
          : bookingType === "pack" && selectedPackOffer
            ? selectedPackOffer.packSize
            : 0
    const basePrice = calculateBookingFlowPrice({
      basePrice: selectedClass?.price || 0,
      bookingType,
      flow: resolvedBookingFlow,
      packSize,
      offerId: offer?.id,
    })
    const includedApplied = Math.min(includedCredits, selectedSeatCount)
    const existingCreditsApplied = Math.min(selectedLocationCredits, Math.max(0, selectedSeatCount - includedCredits))
    const extraStartIndex = includedCredits + existingCreditsApplied
    const extraPrices = singlePrices.slice(Math.max(0, extraStartIndex))
    const extraAmount = extraPrices.reduce((sum, price) => sum + price, 0)
    const includedRemaining = Math.max(0, includedCredits - includedApplied)
    const uncoveredAfterOffer = Math.max(0, selectedSeatCount - includedCredits)
    const breakdown = [{
      label: offer?.label || (bookingType === "recurring" ? "Membership" : bookingType === "intro" ? "Intro offer" : "Class pack"),
      detail:
        `${includedApplied} of ${selectedSeatCount} selected spot${selectedSeatCount === 1 ? "" : "s"} covered by this ${bookingType === "recurring" ? "membership" : bookingType === "intro" ? "intro offer" : "pack"}` +
        (includedRemaining > 0 ? `, ${includedRemaining} credit${includedRemaining === 1 ? "" : "s"} added for later` : "") +
        (uncoveredAfterOffer > 0 ? `, ${uncoveredAfterOffer} extra spot${uncoveredAfterOffer === 1 ? "" : "s"} still need${uncoveredAfterOffer === 1 ? "s" : ""} covering` : ""),
      amount: formatPrice(basePrice),
    }]

    if (existingCreditsApplied > 0) {
      breakdown.push({
        label: "Existing credits used",
        detail: `${existingCreditsApplied} extra selected spot${existingCreditsApplied === 1 ? "" : "s"} covered from your current balance before charging card`,
        amount: formatPrice(0),
      })
    }

    if (extraPrices.length > 0) {
      const uniquePrices = Array.from(new Set(extraPrices))
      breakdown.push({
        label: "Extra drop-in classes",
        detail:
          uniquePrices.length === 1
            ? `${extraPrices.length} extra spot${extraPrices.length === 1 ? "" : "s"} x ${formatPrice(uniquePrices[0])}`
            : `${extraPrices.length} extra selected spot${extraPrices.length === 1 ? "" : "s"} at single-class prices`,
        amount: formatPrice(extraAmount),
      })
    }

    return breakdown
  }

  function calculatePrice() {
    return calculateCheckoutPriceFor(bookingType, selectedBookingOffer?.id, packSize)
  }

  const checkoutSubtotalMinor = toMinorCurrencyAmount(calculatePrice(), selectedDisplayCurrency)

  // Never keep a discount worked out on a different price. If the checkout
  // amount moved after the code was checked, drop it; a code from the link is
  // then checked again against the real price.
  useEffect(() => {
    if (!appliedPromotion || appliedPromotion.subtotalMinor === checkoutSubtotalMinor) return
    setAppliedPromotion(null)
    promotionAttemptIdRef.current = ""
    promotionAutoApplyKeyRef.current = ""
    resetPaymentIntentForPromotionChange()
  }, [appliedPromotion, checkoutSubtotalMinor])

  const maxSeatQuantity = (() => {
    if (selectedScheduleSlots.length > 0) return 1
    if (!selectedSlot || waitlistClaim) return 1
    const spotsLeft = Math.max(1, selectedSlot.spotsLeft || 1)
    if (bookingType === "intro" && selectedIntroOffer) return Math.max(1, Math.min(spotsLeft, selectedIntroOffer.packSize))
    if (bookingType === "pack" && selectedPackOffer) return Math.max(1, Math.min(spotsLeft, selectedPackOffer.packSize))
    if (bookingType === "recurring" && selectedSubscriptionOffer) {
      return Math.max(1, Math.min(spotsLeft, selectedSubscriptionOffer.creditsPerInterval))
    }
    if (bookingType === "single" && effectiveUseCredit) {
      const creditLimit = selectedFutureMembershipPlan
        ? selectedFutureMembershipPlan.remainingFutureCredits
        : selectedLocationCredits > 0
          ? selectedLocationCredits
          : 1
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
        style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
      >
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-violet-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-gray-500">Loading...</p>
        </div>
      </div>
    )
  }

  if (
    providerCheckoutId &&
    (providerCheckoutPurpose === "CREDIT_PURCHASE" ||
      providerCheckoutPurpose === "GIFT_CREDIT_PURCHASE") &&
    providerCheckoutStatus &&
    providerCheckoutStatus !== "SUCCEEDED"
  ) {
    const manualReview = providerCheckoutStatus === "MANUAL_REVIEW"
    const processing = providerCheckoutStatus === "PROCESSING"
    return (
      <div className="booking-font-scope bg-transparent flex items-center justify-center p-4">
        <Card className="border-0 shadow-none bg-transparent max-w-md w-full">
          <CardContent className="p-8 text-center">
            <AlertCircle className="h-12 w-12 text-amber-600 mx-auto mb-4" />
            <h1 className="text-xl font-bold text-gray-900 mb-2">
              {processing
                ? "Payment is still being confirmed"
                : manualReview
                  ? "Payment needs a safety review"
                  : "Payment was not completed"}
            </h1>
            <p className="text-gray-600">
              {processing || manualReview
                ? "Do not start another payment. Your credits have not been issued yet; contact the studio so they can check the processor safely."
                : "No credits were issued. You can return to the booking page and start a new purchase."}
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Show booking success screen
  if (bookingComplete || paymentSuccess) {
    const isCreditPurchase = bookingDetails?.kind === "creditPurchase"
    const isGiftPurchaseComplete = bookingDetails?.kind === "giftPurchase"
    return (
      <div
        className="booking-font-scope bg-transparent flex items-center justify-center p-4"
        style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
      >
        <Card className="border-0 shadow-none bg-transparent max-w-md w-full">
          <CardContent className="p-8 text-center">
            {/* Success Icon */}
            <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <CheckCircle className="h-10 w-10 text-emerald-600" />
            </div>
            
            <h1 className="text-2xl font-bold text-gray-900 mb-2">
              {isGiftPurchaseComplete ? "Gift Sent!" : isCreditPurchase ? "Credits Added!" : "Booking Confirmed!"}
            </h1>
            <p className="text-gray-500 mb-6">
              {isGiftPurchaseComplete
                ? `The gift is ready for ${bookingDetails?.recipientEmail || "the recipient"} to claim.`
                : isCreditPurchase
                ? "Your credits are ready to use for future bookings."
                : "Your class has been booked successfully."}
            </p>

            {/* Booking Details */}
            {bookingDetails ? (
              <div className="bg-gray-50 rounded-xl p-4 mb-6 text-left">
                <div className="space-y-3">
	                  <div className="flex items-center gap-3">
	                    <div className="w-10 h-10 bg-violet-100 rounded-lg flex items-center justify-center">
	                      {isCreditPurchase || isGiftPurchaseComplete ? <ShoppingBag className="h-5 w-5 text-violet-600" /> : <CalendarCheck className="h-5 w-5 text-violet-600" />}
                    </div>
                    <div>
	                      <p className="font-medium text-gray-900">{bookingDetails.className}</p>
	                      <p className="text-sm text-gray-500">
                          {isCreditPurchase || isGiftPurchaseComplete ? bookingDetails.date : `${bookingDetails.date} at ${bookingDetails.time}`}
                        </p>
	                    </div>
                  </div>
	                  <div className="flex items-center gap-3">
	                    <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
	                      <MapPin className="h-5 w-5 text-blue-600" />
                    </div>
                    <div>
	                      <p className="font-medium text-gray-900">{bookingDetails.location}</p>
	                      <p className="text-sm text-gray-500">
                          {isGiftPurchaseComplete ? `Sent to ${bookingDetails.recipientEmail}` : isCreditPurchase ? "Available in your account" : `with ${bookingDetails.teacher}`}
                        </p>
	                    </div>
                  </div>
                  {bookingDetails.note ? (
                    <p className="text-sm font-medium text-gray-900">{bookingDetails.note}</p>
                  ) : null}
                  {bookingDetails.paidWith ? (
                    <p className="text-sm text-gray-500">Paid with {bookingDetails.paidWith}</p>
                  ) : null}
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
              <span>{isGiftPurchaseComplete ? bookingDetails?.giftDelivered ? "The recipient has been emailed a secure claim link" : "Payment succeeded, but the studio may need to resend the gift email" : isCreditPurchase ? "Your account balance has been updated" : "A confirmation email has been sent to you"}</span>
            </div>

            {/* Actions */}
            <div className="space-y-3">
              <Button 
                onClick={() => router.push(`/${subdomain}/account`)}
                className="w-full bg-violet-600 hover:bg-violet-700"
              >
                {isGiftPurchaseComplete ? "View My Account" : isCreditPurchase ? "View My Account" : "View My Bookings"}
              </Button>
              <Button 
                variant="outline"
                onClick={() => {
                  globalThis.location.assign(`/${subdomain}/book`)
                }}
                className="w-full"
              >
                {isGiftPurchaseComplete ? "Buy Another Gift" : isCreditPurchase ? "Book A Class" : "Book Another Class"}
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
        style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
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
              <Button onClick={() => router.push(`/${subdomain}/account`)} className="w-full bg-violet-600 hover:bg-violet-700">
                View My Account
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setWaitlistSuccess(null)
                  setSelectedSlot(null)
                  setWaitlistIntent(false)
                  router.push(`/${subdomain}/book`)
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
        style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
      >
        <Card className="border-0 shadow-none bg-transparent max-w-md w-full">
          <CardContent className="p-8 text-center">
            <div className="w-20 h-20 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <CreditCard className="h-10 w-10 text-amber-600" />
            </div>
            
            <h1 className="text-2xl font-bold text-gray-900 mb-2">Payment Canceled</h1>
            <p className="text-gray-500 mb-6">Your payment was canceled. No charges were made.</p>

            <Button 
              onClick={() => router.push(`/${subdomain}/book`)}
              className="w-full bg-violet-600 hover:bg-violet-700"
            >
              Try Again
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const signupWaiver = studioData.bookingFeatures?.waiver === "signup" ? studioData.waiver || null : null
  const signupWaiverBlocking =
    authMode === "register" && Boolean(signupWaiver) && !isBookingWaiverAgreementComplete(signupWaiverAgreement)
  const signupWaiverPanel = authMode === "register" && signupWaiver ? (
    <BookingWaiverPanel
      waiver={signupWaiver}
      agreement={signupWaiverAgreement}
      onChange={setSignupWaiverAgreement}
      idPrefix="signup"
    />
  ) : null

  if (waitlistClaimIdFromUrl && waitlistClaimLoading && !selectedSlot) {
    return (
      <div
        className="booking-font-scope flex items-center justify-center bg-transparent py-10"
        style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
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
        style={{ "--booking-font-family": bookingFontFamily } as React.CSSProperties}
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
                        <p className="text-xs text-gray-500">You can switch these off now, or unsubscribe any time.</p>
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
                  {signupWaiverPanel}
                  <Button type="submit" className="w-full bg-violet-600 hover:bg-violet-700" disabled={authLoading || signupWaiverBlocking}>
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

  if (specialOffer.unavailableMessage) {
    return <SpecialOfferUnavailable message={specialOffer.unavailableMessage} subdomain={subdomain} studioName={studioData.name} />
  }

  const primaryColor = resolveStudioPrimaryColor(studioData.primaryColor)
  const studioTimeZone = studioData.timezone || "UTC"
  const paymentFormCurrency = paymentCurrency || selectedDisplayCurrency
  const formatPrice = (amount: number) => formatCurrency(amount, selectedDisplayCurrency)
  // Studio's full look switched on: text on the studio colour and the studio colour as text are
  // made readable (pale colours get dark text; brand text uses the readable second colour).
  const fullStudioBranding = studioData.bookingFeatures?.studioBranding === true
  const onPrimaryColor = fullStudioBranding ? resolveBrandPalette(primaryColor).onPrimary : "#ffffff"
  const brandTextColor = fullStudioBranding ? "var(--studio-ink)" : primaryColor
  // Studio photos show only with the full look on, and each kind only unless the studio chose
  // "no photos" for it in Booking page settings (all shown by default).
  const photoDisplay = studioData.bookingFlowConfig?.normal.photoDisplay
  const showLocationPhotos = fullStudioBranding && photoDisplay?.locations !== false
  const showClassPhotos = fullStudioBranding && photoDisplay?.classTypes !== false
  const showEventPhotos = fullStudioBranding && photoDisplay?.events !== false
  const accentBadgeStyle = {
    backgroundColor: primaryColor,
    color: onPrimaryColor,
    borderColor: primaryColor,
  }
  const accentTextStyle = { color: brandTextColor }
  const primaryButtonStyle = {
    backgroundColor: primaryColor,
    borderColor: primaryColor,
    color: onPrimaryColor,
  } satisfies React.CSSProperties
  const specialOfferNotice = specialOfferCheckoutNeedsNotice(specialOffer, studioData.stripeEnabled) ? (
    <SpecialOfferCheckoutNotice
      specialOffer={specialOffer}
      paymentsEnabled={studioData.stripeEnabled}
      primaryButtonStyle={primaryButtonStyle}
      onUseDifferentAccount={() => void handleLogout()}
    />
  ) : null
  const primarySurfaceStyle = {
    backgroundColor: `${primaryColor}14`,
    borderColor: `${primaryColor}55`,
  } satisfies React.CSSProperties
  const isCreditCheckout = checkoutIntent === "credits"
  const giftConfig = studioData.giftCreditConfig
  const isGiftPurchase = isCreditCheckout && purchaseFor === "gift"
  const giftRecipientComplete = Boolean(
    giftRecipient.firstName.trim() &&
      giftRecipient.lastName.trim() &&
      /^\S+@\S+\.\S+$/.test(giftRecipient.email.trim())
  )
  const giftEnabledModes = resolvedBookingFlow.enabledModes.filter(
    (mode) =>
      (mode === "single" && giftConfig?.allowSingleCredits) ||
      (mode === "pack" && giftConfig?.allowClassPacks)
  )
  const creditEnabledModes = resolvedBookingFlow.enabledModes
  const creditDefaultMode = creditEnabledModes.includes(resolvedBookingFlow.defaultMode)
    ? resolvedBookingFlow.defaultMode
    : creditEnabledModes[0] || "single"
  const personalCreditBookingFlow = isCreditCheckout
    ? {
        ...resolvedBookingFlow,
        enabledModes: creditEnabledModes,
        defaultMode: creditDefaultMode,
      }
    : resolvedBookingFlow
  const baseCheckoutBookingFlow = isGiftPurchase
    ? {
        ...resolvedBookingFlow,
        enabledModes: giftEnabledModes,
        defaultMode: giftEnabledModes[0] || "single",
        autoRenewPackEnabled: false,
        packOffers: resolvedBookingFlow.packOffers.map((offer) => ({ ...offer, autoRenewEnabled: false })),
      }
    : extraPlaceMode || eventCheckout
      ? {
          ...personalCreditBookingFlow,
          enabledModes: personalCreditBookingFlow.enabledModes.filter((mode) => mode === "single"),
          defaultMode: "single" as const,
        }
      : personalCreditBookingFlow
  const checkoutBookingFlow = paidOnce
    ? {
        ...baseCheckoutBookingFlow,
        autoRenewPackEnabled: false,
        packOffers: baseCheckoutBookingFlow.packOffers.map((offer) => ({ ...offer, autoRenewEnabled: false })),
      }
    : baseCheckoutBookingFlow
  const selectedBookingSlots = !isCreditCheckout && selectedScheduleSlots.length > 0 ? selectedScheduleSlots : selectedSlot ? [selectedSlot] : []
  const bookedClassCount = Math.max(
    1,
    !isCreditCheckout && selectedScheduleSlots.length > 0 ? getSelectedScheduleSeatCount() : selectedBookingSlots.length
  )
  const isMultiClassCheckout = bookedClassCount > 1
  const creditUseCount = isMultiClassCheckout ? bookedClassCount : seatQuantity
  const canUseCreditForCheckout =
    bookingType === "single" && canUseAnyMembershipCredit
  const existingCreditsAppliedForCheckout = getExistingCreditsAppliedForCheckout(bookingType, selectedBookingOffer?.id, packSize)
  const totalPrice = calculatePrice()
  // A discount code worth the whole class price books it with no payment (free-class vouchers).
  const freeWithPromotionCode =
    checkoutIntent === "booking" && !effectiveUseCredit && creditUseCount === 1 && appliedPromotion?.finalAmountMinor === 0
  const isNoPaymentSingleBooking =
    bookingType === "single" &&
    (allSelectedCreditSlotsAreFree || (effectiveUseCredit && totalPrice <= 0) || freeWithPromotionCode)
  const customerSavedMethodConsentAvailable =
    Boolean(client) &&
    bookingType !== "recurring" &&
    !(bookingType === "pack" && autoRenew) &&
    customerSavedMethodCheckoutAvailable(
      studioData,
      selectedPaymentLocationId,
      selectedDisplayCurrency
    ) &&
    (isCreditCheckout || !isNoPaymentSingleBooking)
  const displayedPromotion =
    appliedPromotion?.subtotalMinor === checkoutSubtotalMinor &&
    !(checkoutIntent === "booking" && bookingType === "single" && effectiveUseCredit)
      ? appliedPromotion
      : null
  const discountedTotalPrice = displayedPromotion
    ? toMajorCurrencyAmount(displayedPromotion.finalAmountMinor, selectedDisplayCurrency)
    : totalPrice
  const scheduleDateOptions = visibleDates
  const bookingFlowSettings = studioData.bookingFlowConfig?.normal
  const publicViewToggleEnabled = bookingFlowSettings?.publicViewToggleEnabled !== false
  const buyCreditsOnlyEnabled = bookingFlowSettings?.buyCreditsOnlyEnabled !== false
  const publicAvailabilityDisplay = bookingFlowSettings?.publicAvailabilityDisplay || "exact"
  const lowAvailabilityThreshold = bookingFlowSettings?.lowAvailabilityThreshold || 2
  // The price of one place, as the event checkout charges it (its own drop-in price).
  const eventPlacePrice =
    eventCheckout && selectedClass
      ? calculateBookingFlowPrice({
          basePrice: selectedClass.price,
          bookingType: "single",
          flow: resolvedBookingFlow,
          offerId: selectedBookingOffer?.id,
        })
      : null

  const viewToolbar = step !== "checkout" ? (
    <div className="mb-5 space-y-3">
      {publicViewToggleEnabled ? (
        <div className="grid grid-cols-2 rounded-xl border border-gray-200 bg-white p-1">
          <button
            type="button"
            onClick={() => {
              setBookingView("guided")
              setStep("location")
            }}
            className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
              bookingView === "guided" ? "text-white" : "text-gray-600 hover:text-gray-900"
            }`}
            style={bookingView === "guided" ? primaryButtonStyle : undefined}
          >
            Guided Flow
          </button>
          <button
            type="button"
            onClick={() => {
              setBookingView("schedule")
              setStep("location")
            }}
            className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
              bookingView === "schedule" ? "text-white" : "text-gray-600 hover:text-gray-900"
            }`}
            style={bookingView === "schedule" ? primaryButtonStyle : undefined}
          >
            Schedule
          </button>
        </div>
      ) : null}
      {step === "location" && buyCreditsOnlyEnabled ? (
        <button
          type="button"
          onClick={() => startCreditPurchase()}
          className="flex w-full items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-3 text-left transition hover:border-gray-300"
        >
          <span className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg" style={primarySurfaceStyle}>
              <ShoppingBag className="h-4 w-4" style={accentTextStyle} />
            </span>
            <span>
              <span className="block text-sm font-semibold text-gray-900">Buy credits only</span>
              <span className="block text-xs text-gray-500">Purchase a single credit, class pack, or membership to use later.</span>
            </span>
          </span>
          <span className="text-sm font-medium" style={accentTextStyle}>Buy</span>
        </button>
      ) : null}
    </div>
  ) : null

  const selectedScheduleLocation =
    locationFirstEnabled && scheduleLocationId !== "all"
      ? studioData.locations.find((location) => location.id === scheduleLocationId) || null
      : null
  const scheduleView = locationFirstEnabled && !selectedScheduleLocation ? (
    <BookingLocationFirstPicker
      locations={studioData.locations}
      currencyForLocation={(locationId) => resolveDisplayCurrency(studioData, locationId)}
      accentTextStyle={accentTextStyle}
      onSelect={chooseLocationFirst}
      showPhotos={showLocationPhotos}
    />
  ) : (
    <Card className="border-0 shadow-none bg-transparent">
      <CardContent className="p-3 sm:p-6">
        {selectedScheduleLocation ? (
          <BookingLocationFirstBar
            locationName={selectedScheduleLocation.name}
            accentTextStyle={accentTextStyle}
            onChange={() => {
              setScheduleLocationId("all")
              clearScheduleSelection()
            }}
          />
        ) : null}
        <div className="mb-5 flex items-center gap-2">
          <CalendarDays className="h-5 w-5" style={accentTextStyle} />
          <h2 className="text-lg font-semibold text-gray-900">Choose A Class</h2>
        </div>

        <div className="mb-4 space-y-3 rounded-2xl border border-gray-200 bg-white p-3">
          <div className="flex justify-start">
            <button
              type="button"
              onClick={() => setScheduleFiltersOpen((open) => !open)}
              className="flex h-10 items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700"
            >
              <SlidersHorizontal className="h-4 w-4" />
              Filters
            </button>
          </div>
          {scheduleFiltersOpen ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {locationFirstEnabled ? null : (
              <select
                value={scheduleLocationId}
                onChange={(event) => {
                  setScheduleLocationId(event.target.value)
                  clearScheduleSelection()
                }}
                className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700"
              >
                <option value="all">All locations</option>
                {studioData.locations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
              )}
              <select
                value={scheduleClassTypeId}
                onChange={(event) => {
                  setScheduleClassTypeId(event.target.value)
                  clearScheduleSelection()
                }}
                className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700"
              >
                <option value="all">All classes</option>
                {studioData.classTypes.map((classType) => (
                  <option key={classType.id} value={classType.id}>{classType.name}</option>
                ))}
              </select>
              <select
                value={scheduleTeacherId}
                onChange={(event) => {
                  setScheduleTeacherId(event.target.value)
                  clearScheduleSelection()
                }}
                className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700"
              >
                <option value="all">All teachers</option>
                {studioData.teachers.map((teacher) => (
                  <option key={teacher.id} value={teacher.id}>
                    {teacher.user.firstName} {teacher.user.lastName}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        {selectedScheduleSlots.length > 0 ? (
          <div className="mb-4 rounded-2xl border border-gray-200 bg-white p-3">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-gray-900">
                  {bookedClassCount} spot{bookedClassCount === 1 ? "" : "s"} selected
                </p>
                <p className="text-xs text-gray-500">Select more classes at {selectedScheduleSlots[0]?.location.name} or continue to choose your plan.</p>
              </div>
              <button
                type="button"
                onClick={clearScheduleSelection}
                className="text-xs font-medium text-gray-500 hover:text-gray-900"
              >
                Clear
              </button>
            </div>
            <div className="space-y-2">
              {selectedScheduleSlots.map((slot) => {
                const quantity = getScheduleSlotQuantity(slot.id)
                const maxQuantity = getScheduleSlotMaxQuantity(slot)
                return (
                <div key={slot.id} className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-900">{slot.classType.name}</p>
                    <p className="text-xs text-gray-500">
                      {formatDateInTimeZone(slot.startTime, resolveSlotTimeZone(slot, studioTimeZone), { weekday: "short", month: "short", day: "numeric" })} at {formatTimeInTimeZone(slot.startTime, resolveSlotTimeZone(slot, studioTimeZone))} · {slot.location.name}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <div className="flex h-9 items-center overflow-hidden rounded-lg border border-gray-200 bg-white">
                      <button
                        type="button"
                        onClick={() => adjustScheduleSlotQuantity(slot, -1)}
                        disabled={quantity <= 1}
                        className="flex h-9 w-9 items-center justify-center text-gray-500 transition hover:bg-gray-50 disabled:opacity-35"
                        aria-label="Reduce spots"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="min-w-12 px-2 text-center text-xs font-semibold text-gray-900">
                        {quantity} spot{quantity === 1 ? "" : "s"}
                      </span>
                      <button
                        type="button"
                        onClick={() => adjustScheduleSlotQuantity(slot, 1)}
                        disabled={quantity >= maxQuantity}
                        className="flex h-9 w-9 items-center justify-center text-gray-500 transition hover:bg-gray-50 disabled:opacity-35"
                        aria-label="Add spots"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedScheduleSlots((current) => current.filter((entry) => entry.id !== slot.id))
                        setSelectedScheduleQuantities((quantities) => {
                          const next = { ...quantities }
                          delete next[slot.id]
                          return next
                        })
                      }}
                      className="text-xs font-medium text-gray-500 hover:text-gray-900"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )})}
            </div>
            <button
              type="button"
              onClick={continueWithScheduleSelection}
              className="mt-3 w-full rounded-xl px-4 py-3 text-sm font-semibold text-white"
              style={primaryButtonStyle}
            >
              Continue With Selection
            </button>
          </div>
        ) : null}

        <div className="mb-5">
          <p className="mb-3 text-sm font-medium text-gray-700">Select Date</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDateOffset(Math.max(0, dateOffset - 1))}
              disabled={dateOffset === 0}
              className="p-1 transition-opacity disabled:opacity-20"
              aria-label="Previous dates"
            >
              <ChevronLeft className="h-5 w-5 text-gray-400" />
            </button>
            <div className="app-scrollbar flex-1 overflow-x-auto">
              <div className="flex gap-2 justify-center">
                {scheduleDateOptions.map((dateOption) => {
                  const isSelected = scheduleDate === dateOption.date
                  const dateParts = dateOption.label.split(", ")
                  const weekday = dateParts[0]
                  const monthDay = dateParts[1] || ""
                  const month = monthDay.split(" ")[0]
                  const day = monthDay.split(" ")[1]
                  return (
                    <button
                      key={dateOption.date}
                      type="button"
                      onClick={() => setScheduleDate(dateOption.date)}
                      className={`min-h-[64px] min-w-0 flex-1 rounded-xl px-2 py-2 text-center transition-all ${
                        isSelected ? "text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                      }`}
                      style={isSelected ? primaryButtonStyle : undefined}
                    >
                      {dateOption.isToday || dateOption.isTomorrow ? (
                        <p className={`font-medium whitespace-nowrap ${isCompactMobile ? "text-xs" : "text-sm"}`}>{dateOption.label}</p>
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
              type="button"
              onClick={() => setDateOffset(Math.min(maxDateOffset, dateOffset + 1))}
              disabled={dateOffset >= maxDateOffset}
              className="p-1 transition-opacity disabled:opacity-20"
              aria-label="Next dates"
            >
              <ChevronRight className="h-5 w-5 text-gray-400" />
            </button>
          </div>
        </div>

        {scheduleSlotsLoading ? (
          <div className="py-10 text-center">
            <Loader2 className="mx-auto mb-3 h-7 w-7 animate-spin" style={accentTextStyle} />
            <p className="text-sm text-gray-500">Loading classes...</p>
          </div>
        ) : scheduleSlots.length > 0 ? (
          <div className="space-y-3">
            {scheduleSlots.map((slot) => {
              const slotTimeZone = resolveSlotTimeZone(slot, studioTimeZone)
              const isSelected = selectedScheduleSlots.some((entry) => entry.id === slot.id)
              const canAdd = canAddScheduleSlot(slot)
              const showInlineContinue =
                scrollToConfirmEnabled && isCompactMobile && isSelected && slot.id === lastPickedScheduleSlotId
              return (
                <div key={slot.id} className="space-y-2">
                <button
                  type="button"
                  onClick={() => toggleScheduleSlot(slot)}
                  disabled={(specialOffer.active && slot.isFull) || (!slot.isFull && !isSelected && !canAdd)}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    isSelected
                      ? "border-gray-900 bg-gray-50"
                    : specialOffer.active && slot.isFull
                      ? "border-gray-100 bg-gray-50 opacity-60"
                    : slot.isFull
                      ? "border-amber-200 bg-amber-50 hover:border-amber-300"
                      : !canAdd
                        ? "border-gray-100 bg-gray-50 opacity-50"
                      : "border-gray-200 bg-white hover:border-gray-300"
                  }`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                    {(classEventSettingsFromConfig(slot.classType.bookingFlowConfig).isEvent ? showEventPhotos : showClassPhotos) && slot.classType.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- studio photos live on their own hosts
                      <img src={slot.classType.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
                    ) : null}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-gray-900">{slot.classType.name}</p>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${slot.isFull ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-700"}`}>
                          {formatPublicAvailability({
                            isFull: slot.isFull,
                            spotsLeft: slot.spotsLeft,
                            capacity: slot.capacity,
                            display: publicAvailabilityDisplay,
                            lowAvailabilityThreshold,
                            fullLabel: specialOffer.active ? "Full" : "Waitlist",
                          })}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-gray-500">
                        {formatTimeInTimeZone(slot.startTime, slotTimeZone)} · {slot.location.name}
                      </p>
                      <p className="mt-1 text-xs text-gray-500">
                        {slot.teacher.user.firstName} {slot.teacher.user.lastName}
                      </p>
                    </div>
                    </div>
                    <span className="rounded-lg px-3 py-2 text-sm font-semibold text-white" style={primaryButtonStyle}>
                      {slot.isFull ? (specialOffer.active ? "Full" : "Join waitlist") : isSelected ? "Selected" : "Select"}
                    </span>
                  </div>
                </button>
                {showInlineContinue ? (
                  <button
                    type="button"
                    ref={(element) => {
                      if (!element || !pendingInlineGlideRef.current) return
                      pendingInlineGlideRef.current = false
                      window.setTimeout(() => glideElementIntoView(element, "nearest"), 50)
                    }}
                    onClick={continueWithScheduleSelection}
                    className="flex w-full scroll-mb-6 items-center justify-between rounded-2xl border-2 bg-white px-4 py-3 text-sm font-semibold text-gray-900"
                    style={{ borderColor: primaryColor }}
                  >
                    <span>
                      {bookedClassCount} spot{bookedClassCount === 1 ? "" : "s"} chosen
                    </span>
                    <span className="rounded-lg px-3 py-2 text-white" style={primaryButtonStyle}>
                      Continue →
                    </span>
                  </button>
                ) : null}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-10 text-center">
            <p className="font-medium text-gray-900">No classes found</p>
            <p className="mt-1 text-sm text-gray-500">Try another date or clear a filter.</p>
          </div>
        )}
      </CardContent>
    </Card>
  )

  return (
    <div
      className="booking-font-scope min-h-screen bg-transparent"
      style={
        {
          "--booking-font-family": bookingFontFamily,
          background: "transparent",
        } as React.CSSProperties
      }
    >
      <BookingFlowChrome
        studioName={studioData.name}
        step={step}
        selectedLocationName={selectedLocation?.name}
        selectedClassName={offerCreditsOnly ? specialOfferView?.name : checkoutIntent === "credits" ? "Buy credits" : selectedClass?.name}
        waitlistReservedUntil={waitlistClaim?.expiresAt ? formatTimeInTimeZone(waitlistClaim.expiresAt, resolveSlotTimeZone(waitlistClaim.classSession, studioTimeZone)) : null}
        waitlistError={waitlistClaim ? null : waitlistClaimError}
        onBack={offerCreditsOnly ? null : step !== "location" ? (cameFromEventsBox && eventCheckout ? backToEventsBox : handleChromeBack) : null}
        heading={eventCheckout && step === "checkout" ? "Book this event" : offerCreditsOnly ? "Buy the offer" : undefined}
        hideSteps={(eventCheckout && step === "checkout") || offerCreditsOnly}
      >
        <SpecialOfferBanner
          specialOffer={specialOffer}
          selectedLocationId={selectedSlot?.location.id || selectedLocation?.id || (scheduleLocationId !== "all" ? scheduleLocationId : null)}
          atCheckout={step === "checkout"}
          primaryColor={primaryColor}
        />
        {viewToolbar}
        {/* Offer links sell the offer only: no events there. */}
        {step === "location" && !offerTokenFromUrl ? (
          <div className="mb-6">
            <BookingEventsList
              subdomain={subdomain}
              scope="booking-page"
              heading="Upcoming events"
              primaryColor={primaryColor}
              onPrimaryColor={onPrimaryColor}
              accentColor={brandTextColor}
              hideWhenEmpty
              onBook={(event) => openEventCheckout(event.id)}
            />
          </div>
        ) : null}
        {step !== "checkout" ? (
          bookingView === "schedule" ? (
            scheduleView
          ) : (
            <BookingSelectionSteps
              step={step}
              locations={studioData.locations}
              classTypes={studioData.classTypes.filter((classType) =>
                classTypeOfferedAtLocation(
                  classType.bookingFlowConfig,
                  selectedLocation?.id,
                  studioData.locations.map((location) => location.id)
                )
              )}
              teachers={studioData.teachers}
              visibleDates={visibleDates}
              selectedDate={selectedDate}
              isCompactMobile={isCompactMobile}
              dateOffset={dateOffset}
              maxDateOffset={maxDateOffset}
              slotsLoading={slotsLoading}
              timeSlots={timeSlots}
              formatPrice={specialOffer.active ? () => "Included in the offer" : formatPrice}
              formatSlotTime={(slot) => formatSlotTime(slot, studioTimeZone)}
              getClassPrice={getClassSelectionPrice}
              availabilityDisplay={publicAvailabilityDisplay}
              lowAvailabilityThreshold={lowAvailabilityThreshold}
              onSelectLocation={selectLocationAndContinue}
              onSelectClass={selectClassAndContinue}
              onSelectTeacher={selectTeacherAndContinue}
              onSelectDate={setSelectedDate}
              onPrevDates={() => setDateOffset(Math.max(0, dateOffset - 1))}
              onNextDates={() => setDateOffset(Math.min(maxDateOffset, dateOffset + 1))}
              onSelectSlot={selectSlotAndContinue}
              fullSlotsUnavailable={specialOffer.active}
              showLocationPhotos={showLocationPhotos}
              showClassPhotos={showClassPhotos}
            />
          )
        ) : null}

        {/* Checkout Step */}
        {step === "checkout" && (
          <div className="space-y-4">
            {/* An event's own page: what, when, where, price, places left and its description. */}
            {eventCheckout && selectedSlot ? (
              <EventCheckoutSummary
                name={selectedSlot.classType.name}
                description={publicClassTypeDescription(selectedSlot.classType)}
                imageUrl={showEventPhotos ? selectedSlot.classType.imageUrl : null}
                startTime={selectedSlot.startTime}
                endTime={selectedSlot.endTime}
                timeZone={resolveSlotTimeZone(selectedSlot, studioTimeZone)}
                locationName={selectedSlot.location.name}
                address={eventAddressLine(selectedSlot.location)}
                priceLabel={eventPlacePrice !== null ? formatPrice(eventPlacePrice) : null}
                placesLabel={eventPlacesLabel({
                  spotsLeft: selectedSlot.spotsLeft,
                  isFull: selectedSlot.isFull,
                  canJoinWaitlist: selectedSlot.canJoinWaitlist,
                  display: publicAvailabilityDisplay,
                  lowAvailabilityThreshold,
                })}
                isFull={Boolean(selectedSlot.isFull || selectedSlot.spotsLeft <= 0)}
                primaryColor={brandTextColor}
              />
            ) : null}
            <fieldset disabled={paymentConfigurationLocked} className="contents">
            {isCreditCheckout ? (
              <Card className="border-0 shadow-none bg-transparent">
                <CardContent className="space-y-4 p-3 sm:p-6">
                  <div className="flex items-center gap-2">
                    <ShoppingBag className="h-5 w-5" style={accentTextStyle} />
                    <h2 className="text-lg font-semibold text-gray-900">{offerCreditsOnly ? specialOfferView?.name || "Buy the offer" : "Buy Credits"}</h2>
                  </div>
                  <p className="text-sm text-gray-500">
                    {offerCreditsOnly
                      ? "Choose the location you'll use these classes at. No class is booked now: book them whenever you like."
                      : "Choose where these credits can be used. No class will be booked right now."}
                  </p>
                  <div className="grid grid-cols-1 gap-3">
                    <div>
                      <Label>Location</Label>
                      <select
                        value={selectedLocation?.id || ""}
                        onChange={(event) => {
                          const nextLocation = studioData.locations.find((location) => location.id === event.target.value) || null
                          setSelectedLocation(nextLocation)
                          const standardCreditClass = nextLocation
                            ? studioData.classTypes.find((classType) => classType.id === studioData.creditPurchaseClassTypeIds?.[nextLocation.id])
                            : null
                          const fallbackClass = standardCreditClass || selectedClass || studioData.classTypes[0] || null
                          if (fallbackClass && nextLocation) {
                            setSelectedClass(fallbackClass)
                            applyCreditPurchaseDefaultsForClass(fallbackClass, nextLocation)
                          }
                        }}
                        className="mt-1 h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm"
                      >
                        {studioData.locations.map((location) => (
                          <option key={location.id} value={location.id}>{location.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : null}

            {isCreditCheckout && !offerCreditsOnly && giftConfig?.enabled && (giftConfig.allowSingleCredits || giftConfig.allowClassPacks) ? (
              <GiftCreditRecipientPanel
                purchaseFor={purchaseFor}
                onPurchaseForChange={(next) => {
                  setPurchaseFor(next)
                  if (next === "gift") {
                    const singleAllowed = giftConfig.allowSingleCredits
                    const packAllowed = giftConfig.allowClassPacks
                    if ((bookingType === "single" && !singleAllowed) || (bookingType === "pack" && !packAllowed) || (bookingType !== "single" && bookingType !== "pack")) {
                      setBookingType(singleAllowed ? "single" : "pack")
                      setSelectedOfferId(null)
                    }
                    setAutoRenew(false)
                  }
                }}
                recipient={giftRecipient}
                onRecipientChange={setGiftRecipient}
                allowPersonalMessage={giftConfig.allowPersonalMessage}
                primaryColor={primaryColor}
              />
            ) : null}

            {extraPlaceMode && extraPlaceState ? (
              <BookingExtraPlacePanel
                bookedPlaces={extraPlaceState.bookedPlaces}
                guestName={guestName}
                onGuestNameChange={setGuestName}
                accentTextStyle={accentTextStyle}
              />
            ) : null}

            <BookingCheckoutPanel
              flow={checkoutBookingFlow}
              bookingType={bookingType}
              selectedOfferId={selectedOfferId}
              basePrice={selectedClass?.price || 0}
              formatPrice={formatPrice}
              accentBadgeStyle={accentBadgeStyle}
              primaryColor={primaryColor}
              hasUsableBookingCredits={canUseAnyMembershipCredit}
              eventName={eventCheckout ? selectedClass?.name : null}
              notice={
                checkoutIntent === "booking" && classAccessRulesFromConfig(selectedSlot?.classType.bookingFlowConfig).newCustomersOnly
                  ? NEW_CUSTOMERS_ONLY_NOTICE
                  : null
              }
              accentTextStyle={accentTextStyle}
              onChoose={({ mode, offerId, packSize: nextPackSize }) => {
                setBookingType(mode)
                setSelectedOfferId(offerId)
                if (mode !== "single") {
                  setUseCredit(false)
                }
                if (mode === "pack" || mode === "intro") {
                  const nextOffer = resolveBookingFlowOffer(checkoutBookingFlow, mode, offerId)
                  setPackSize(nextPackSize ?? (nextOffer && "packSize" in nextOffer ? nextOffer.packSize : resolvedBookingFlow.packSizes[0] || 1))
                }
              }}
              selectedSubscriptionOffer={selectedSubscriptionOffer}
              recurringClassSummary={`Same class every ${selectedSlot ? formatSlotDate(selectedSlot, studioTimeZone, { weekday: "long" }) : "cycle"} at ${selectedSlot ? formatSlotTime(selectedSlot, studioTimeZone) : ""}`}
              selectedIntroOffer={selectedIntroOffer}
              selectedPackOffer={selectedPackOffer}
              autoRenew={autoRenew}
              onAutoRenewChange={setAutoRenew}
              className={isMultiClassCheckout ? `${bookedClassCount} ${selectedClass?.name || "classes"}` : selectedClass?.name}
              locationName={selectedLocation?.name}
              dateTimeLabel={isCreditCheckout ? "Use" : isMultiClassCheckout ? "Selected" : bookingType === "pack" || bookingType === "intro" ? "First Class" : "Date & Time"}
              dateTimeValue={
                isCreditCheckout
                  ? "Book classes later"
                  : isMultiClassCheckout
                    ? `${bookedClassCount} spot${bookedClassCount === 1 ? "" : "s"}`
                    : `${selectedSlot ? formatSlotDate(selectedSlot, studioTimeZone, { month: "short", day: "numeric" }) : ""} at ${selectedSlot ? formatSlotTime(selectedSlot, studioTimeZone) : ""}`
              }
              scheduleValue={
                isCreditCheckout
                  ? null
                  : isMultiClassCheckout
                    ? selectedBookingSlots
                        .map((slot) => {
                          const quantity = getScheduleSlotQuantity(slot.id)
                          const suffix = quantity > 1 ? ` x ${quantity}` : ""
                          return `${formatDateInTimeZone(slot.startTime, resolveSlotTimeZone(slot, studioTimeZone), { weekday: "short", month: "short", day: "numeric" })} ${formatTimeInTimeZone(slot.startTime, resolveSlotTimeZone(slot, studioTimeZone))}${suffix}`
                        })
                        .join(", ")
                    : bookingType === "recurring" ? `Every ${selectedSlot ? formatSlotDate(selectedSlot, studioTimeZone, { weekday: "long" }) : ""}` : null
              }
              instructorName={isCreditCheckout ? "" : `${selectedSlot?.teacher.user.firstName ?? ""} ${selectedSlot?.teacher.user.lastName ?? ""}`.trim()}
              totalLabel={
                isCreditCheckout && bookingType === "single"
                  ? `Total (${creditQuantity} credit${creditQuantity === 1 ? "" : "s"})`
                  : bookingType === "recurring"
                  ? `${selectedSubscriptionOffer?.label ?? "Subscription"} Payment`
                  : bookingType === "intro"
                    ? `Total (${selectedIntroOffer?.packSize ?? packSize} intro credits)`
                  : bookingType === "pack"
                    ? `Total (${selectedPackOffer?.packSize ?? packSize} classes)`
                    : "Total"
              }
              totalPrice={formatPrice(discountedTotalPrice)}
              comparePrice={
                displayedPromotion
                  ? formatPrice(totalPrice)
                  : bookingType === "recurring"
                    ? formatPrice(selectedClass?.price ?? 0)
                    : null
              }
              useCreditNote={
                !isCreditCheckout && bookingType === "single" && effectiveUseCredit
                  ? selectedFutureMembershipPlan
                    ? `Reserving ${creditUseCount} credit${creditUseCount === 1 ? "" : "s"} from your next membership period.`
                    : `Using ${existingCreditsAppliedForCheckout} class credit${existingCreditsAppliedForCheckout === 1 ? "" : "s"} for this booking.`
                  : !isCreditCheckout && bookingType !== "single" && existingCreditsAppliedForCheckout > 0
                    ? `Using ${existingCreditsAppliedForCheckout} existing credit${existingCreditsAppliedForCheckout === 1 ? "" : "s"} for the extra selected spot${existingCreditsAppliedForCheckout === 1 ? "" : "s"}.`
                  : null
              }
              quantity={isCreditCheckout ? creditQuantity : seatQuantity}
              maxQuantity={isCreditCheckout ? MAX_SINGLE_CREDIT_PURCHASE_QUANTITY : maxSeatQuantity}
              onQuantityChange={isCreditCheckout ? setCreditQuantity : setSeatQuantity}
              creditsOnly={isCreditCheckout}
              giftPurchase={isCreditCheckout && purchaseFor === "gift"}
              paidOnce={paidOnce}
              hideQuantitySelector={isMultiClassCheckout || extraPlaceMode || specialOffer.active}
              hideAutoRenew={specialOffer.active}
              reservedClassCount={isMultiClassCheckout ? bookedClassCount : seatQuantity}
              getTotalPrice={(mode, offerId, nextPackSize) => calculateCheckoutPriceFor(mode, offerId, nextPackSize)}
              pricingBreakdown={getCheckoutPricingBreakdown()}
              promotion={specialOffer.active || (checkoutIntent === "booking" && bookingType === "single" && effectiveUseCredit) ? undefined : {
                code: promotionCode,
                onCodeChange: (code) => {
                  setPromotionCode(code)
                  setPromotionError(null)
                },
                onApply: () => {
                  promotionLinkDismissedRef.current = false
                  void handleApplyPromotion()
                },
                onRemove: handleRemovePromotion,
                loading: promotionLoading,
                error: promotionError,
                applied: displayedPromotion
                  ? {
                      code: displayedPromotion.code,
                      name: displayedPromotion.name,
                      discountAmount: formatPrice(
                        toMajorCurrencyAmount(displayedPromotion.discountAmountMinor, selectedDisplayCurrency)
                      ),
                    }
                  : null,
                disabled: isGiftPurchase,
              }}
            />
            </fieldset>

            {paymentConfigurationLocked ? (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p>Your option and price are locked while you pay. To choose something else, change your option first.</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0 bg-white"
                    disabled={changingCheckoutOption || paymentFormBusy}
                    onClick={() => void handleChangeCheckoutOption()}
                  >
                    {changingCheckoutOption ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Change option
                  </Button>
                </div>
                {changeCheckoutOptionError ? <p className="mt-2 text-red-700">{changeCheckoutOptionError}</p> : null}
              </div>
            ) : null}

            <BookingAddOnsPanel
              subdomain={subdomain}
              currency={selectedDisplayCurrency}
              primaryColor={primaryColor}
            />

            {/* Auth / Booking */}
            {!client ? (
              <div ref={confirmAreaRef} className="scroll-mb-6 scroll-mt-4">
              <Card className="border-0 shadow-none bg-transparent">
                <CardContent className="p-6">
                  <p className="font-medium text-gray-900 mb-4">
                    {authMode === "login"
                      ? isCreditCheckout ? "Sign in to buy credits" : "Sign in to complete booking"
                      : "Create an account"}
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
                          <p className="text-xs text-gray-500">You can switch these off now, or unsubscribe any time.</p>
                        </div>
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
                          <a
                            href={offerTokenFromUrl ? withSpecialOfferReturnTo(`/${subdomain}/forgot-password`, subdomain, offerTokenFromUrl) : withClientAuthReturnTo(`/${subdomain}/forgot-password`, classLinkReturnTo)}
                            className="text-xs hover:underline"
                            style={accentTextStyle}
                          >
                            Forgot password?
                          </a>
                        )}
                      </div>
                      <Input type="password" value={authForm.password} onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} required />
                    </div>
                    {signupWaiverPanel}
                    <Button type="submit" className="w-full" style={primaryButtonStyle} disabled={authLoading || signupWaiverBlocking}>
                      {authLoading ? "Loading..." : authMode === "login" ? "Sign In" : "Create Account"}
                    </Button>
                    <p className="text-center text-sm text-gray-500">
                      {authMode === "login" ? (
                        <>Don&apos;t have an account? <button type="button" className="hover:underline" style={accentTextStyle} onClick={() => setAuthMode("register")}>Sign up</button></>
                      ) : (
                        <>Already have an account? <button type="button" className="hover:underline" style={accentTextStyle} onClick={() => setAuthMode("login")}>Sign in</button></>
                      )}
                    </p>
                  </form>
                </CardContent>
              </Card>
              </div>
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
                          {client.creditSnapshot.locationScoped && selectedLocation?.name
                            ? `${selectedLocation.name}: `
                            : ""}
                          {selectedLocationCredits} credit{selectedLocationCredits === 1 ? "" : "s"} available
                        </p>
                      )}
                    </div>
                    <button
                      onClick={handleLogout}
                      disabled={paymentFormBusy}
                      className="text-sm text-gray-500 hover:text-gray-700 flex items-center gap-1 disabled:opacity-40"
                    >
                      <LogOut className="w-4 h-4" />
                      Change
                    </button>
                  </CardContent>
                </Card>

                {bookingType === "single" && futureMembershipCreditSelection.requiresSeparateBooking ? (
                  <Card className="border border-amber-200 bg-amber-50 shadow-none">
                    <CardContent className="p-4">
                      <p className="text-sm font-medium text-amber-900">Book these classes separately to use next membership credits</p>
                      <p className="mt-1 text-xs text-amber-800">
                        {futureMembershipCreditSelection.candidate
                          ? `You selected ${selectedCreditSeatCount} spots, but ${futureMembershipCreditSelection.candidate.remainingFutureCredits} next-period membership credit${futureMembershipCreditSelection.candidate.remainingFutureCredits === 1 ? " is" : "s are"} available. Reduce this checkout to that number or fewer; otherwise this checkout will use card payment and will not take goodwill credits.`
                          : "The selected classes fall across different membership periods. Complete one membership period at a time so the correct credits are reserved."}
                      </p>
                    </CardContent>
                  </Card>
                ) : null}

                {canUseCreditForCheckout && (
                  <Card className="border-0 shadow-none bg-transparent">
                    <CardContent className="flex items-center justify-between gap-4 p-4">
                      <div>
                        <p className="text-sm font-medium text-gray-900">
                          {selectedFutureMembershipPlan ? "Use next membership credit" : "Use class credits"}
                        </p>
                        <p className="text-xs text-gray-500">
                          {selectedFutureMembershipPlan
                            ? `This class is after your next ${selectedFutureMembershipPlan.title || "membership"} renewal, so it will reserve ${creditUseCount} of ${selectedFutureMembershipPlan.remainingFutureCredits} available credit${selectedFutureMembershipPlan.remainingFutureCredits === 1 ? "" : "s"} from that next billing period. If the renewal payment still fails after retries, this booking will be released.`
                            : `Use up to ${Math.min(selectedLocationCredits, creditUseCount)} ${client.creditSnapshot.locationScoped && selectedLocation?.name ? `${selectedLocation.name} ` : ""}credit${Math.min(selectedLocationCredits, creditUseCount) === 1 ? "" : "s"} first${selectedLocationCredits < creditUseCount ? ", then pay for the remaining selected spots." : " instead of card payment."}`}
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

                {canUseCreditForCheckout && effectiveUseCredit && !selectedFutureMembershipPlan ? (
                  <BookingCreditChooser
                    options={creditOptions}
                    selectedGrantId={selectedCreditGrantId}
                    onSelect={setSelectedCreditGrantId}
                    timeZone={resolveSlotTimeZone(selectedSlot, studioTimeZone)}
                    primaryColor={primaryColor}
                    accentTextStyle={accentTextStyle}
                  />
                ) : null}

                {bookingType === "single" && selectedLocationCredits === 0 && otherLocationCreditBalances.length > 0 && (
                  <Card className="border-0 bg-amber-50 shadow-none">
                    <CardContent className="p-4">
                      <p className="text-sm font-medium text-amber-900">Credits are location specific</p>
                      <p className="mt-1 text-xs text-amber-800">
                        You have {otherLocationCreditBalances.map((balance) => `${balance.usableCredits} at ${balance.locationName}`).join(", ")}.
                        Select that location to use those credits.
                      </p>
                    </CardContent>
                  </Card>
                )}

                <div ref={confirmAreaRef} className="scroll-mb-6 scroll-mt-4">
                {specialOfferNotice ? specialOfferNotice : checkoutWaiver ? (
                  <Card className="border-0 shadow-none bg-transparent">
                    <CardContent className="space-y-3 p-4 sm:p-6">
                      <p className="text-sm text-gray-600">Before your first booking, please agree to the studio&apos;s Terms &amp; Conditions and Waiver.</p>
                      <BookingWaiverPanel
                        waiver={checkoutWaiver}
                        agreement={waiverAgreement}
                        onChange={setWaiverAgreement}
                        idPrefix="checkout"
                        accentTextStyle={accentTextStyle}
                        footer={
                          <>
                            {waiverError ? <p className="text-sm text-red-600">{waiverError}</p> : null}
                            <Button
                              type="button"
                              className="h-12 w-full text-base"
                              style={primaryButtonStyle}
                              disabled={waiverSaving || !isBookingWaiverAgreementComplete(waiverAgreement)}
                              onClick={() => void handleAcceptCheckoutWaiver()}
                            >
                              {waiverSaving ? "Saving..." : "Agree and continue"}
                            </Button>
                          </>
                        }
                      />
                    </CardContent>
                  </Card>
                ) : (
                <>
                {/* Payment */}
                <Card className="border-0 shadow-none bg-transparent">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 mb-4">
                      <CreditCard className="w-5 h-5" style={accentTextStyle} />
                      <p className="font-medium text-gray-900">Payment Details</p>
                    </div>
                    {customerSavedMethodConsentAvailable ? (
                      <div className="mb-4">
                        <CustomerSavedMethodConsent
                          accentColor={primaryColor}
                          walletsNotSaved={walletsNotSaved}
                          disabled={paymentConfigurationLocked}
                        />
                      </div>
                    ) : null}
                    {studioData?.stripeEnabled && (isCreditCheckout || !isNoPaymentSingleBooking) ? (
                      !paymentIntentRequested ? (
                        <div className="space-y-4">
                          <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <p className="text-sm font-semibold text-gray-900">Review before payment</p>
                            <p className="mt-1 text-sm text-gray-500">
                              {isGiftPurchase
                                ? "The recipient will receive a secure claim link after your payment succeeds."
                                : "We will only prepare the secure payment after you confirm this booking summary."}
                            </p>
                          </div>
                          <Button
                            type="button"
                            className="w-full h-12 text-base"
                            style={primaryButtonStyle}
                            onClick={() => setPaymentIntentRequested(true)}
                            disabled={isGiftPurchase && !giftRecipientComplete}
                          >
                            {!paidOnce &&
                            (bookingType === "recurring" ||
                              (bookingType === "pack" && autoRenew))
                              ? "Authorise and continue to payment"
                              : customerSavedMethodConsentAvailable && shouldSaveNewCard
                                ? "Save card and continue to payment"
                              : "Confirm and continue to payment"}
                          </Button>
                          {isGiftPurchase && !giftRecipientComplete ? <p className="text-center text-xs text-amber-700">Add the recipient&apos;s name and valid email to continue.</p> : null}
                        </div>
                      ) : creatingPaymentIntent ? (
                        <div className="text-center py-8">
                          <Loader2 className="w-8 h-8 text-violet-600 animate-spin mx-auto mb-3" />
                          <p className="text-gray-500">Initializing secure payment...</p>
                          <Button
                            type="button"
                            variant="outline"
                            className="mt-4"
                            onClick={() => {
                              paymentIntentRequestVersionRef.current += 1
                              paymentIntentCreationInFlightRef.current = false
                              bookingPaymentAttemptIdRef.current = null
                              creditPurchaseAttemptIdRef.current = null
                              setCreatingPaymentIntent(false)
                              setPaymentIntentRequested(false)
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : paymentError ? (
                        <div className="text-center py-4">
                          <p className="text-red-600 mb-2">{paymentError}</p>
                          <Button 
                            variant="outline" 
                            onClick={() => {
                              setClientSecret(null)
                              setProviderCheckout(null)
                              setStripePublishableKey(null)
                              setPaymentError(null)
                              setPaymentCurrency(null)
                              setPaymentIntentRetryKey((attempt) => attempt + 1)
                            }}
                          >
                            Try Again
                          </Button>
                        </div>
                      ) : providerCheckout?.presentation?.kind === "EMBEDDED_WEB" ? (
                        <ProviderEmbeddedCheckout
                          checkout={providerCheckout}
                          onRestart={() => {
                            if (checkoutIntent === "credits") {
                              creditPurchaseAttemptIdRef.current = null
                            } else {
                              bookingPaymentAttemptIdRef.current = null
                            }
                            setProviderCheckout(null)
                            setPaymentError(null)
                            setPaymentIntentRequested(true)
                            setPaymentIntentRetryKey((attempt) => attempt + 1)
                          }}
                          onCancel={() => {
                            if (checkoutIntent === "credits") {
                              creditPurchaseAttemptIdRef.current = null
                            } else {
                              bookingPaymentAttemptIdRef.current = null
                            }
                            if (appliedPromotion) promotionAttemptIdRef.current = newPromotionAttemptId()
                            setPaymentFormBusy(false)
                            setProviderCheckout(null)
                            setPaymentIntentRequested(false)
                          }}
                          onBusyChange={setPaymentFormBusy}
                        />
                      ) : clientSecret && stripePublishableKey ? (
                        <StripePaymentWrapper
                          clientSecret={clientSecret}
                          publishableKey={stripePublishableKey}
                          connectedAccountId={connectedAccountId}
                          subdomain={subdomain}
                          paymentId={paymentId!}
                          trackingCode={activeTrackingCode}
                          amount={discountedTotalPrice}
                          onSuccess={handlePaymentSuccess}
                          selectedSlot={selectedSlot}
                          selectedClass={selectedClass}
                          selectedLocation={selectedLocation}
                          primaryColor={primaryColor}
                          currencyCode={paymentFormCurrency}
                          savedPaymentMethod={savedPaymentMethod}
                          checkoutIntent={checkoutIntent}
                          onBusyChange={setPaymentFormBusy}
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
                    ) : !isCreditCheckout && isNoPaymentSingleBooking ? (
                      <div className="text-center py-4">
                        <p className="text-emerald-700 font-medium mb-1">
                          {effectiveUseCredit ? "Credit booking selected" : freeWithPromotionCode ? `Free with code ${appliedPromotion?.code}` : "Free booking"}
                        </p>
                        <p className="text-sm text-gray-500">
                          {effectiveUseCredit
                            ? "No card payment required for this booking."
                            : "No card payment or class credit is required."}
                        </p>
                      </div>
                    ) : (
                      <div className="text-center py-4">
                        <p className="text-gray-600 mb-2">Payments not enabled</p>
                        <p className="text-sm text-gray-400">
                          {isCreditCheckout
                            ? "This studio needs payments enabled before credits can be purchased online."
                            : "This studio hasn't set up payments yet. Your booking will be free."}
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Confirm button for free/credit booking paths */}
                {!isCreditCheckout && (!studioData?.stripeEnabled || isNoPaymentSingleBooking) && (
                  <Button
                    onClick={handleConfirmBooking}
                    disabled={bookingLoading}
                    className="w-full h-12 text-lg"
                    style={primaryButtonStyle}
                  >
                    {bookingLoading ? "Processing..." : bookingType === "single" && effectiveUseCredit ? "Use Credit & Confirm" : "Confirm Booking"}
                  </Button>
                )}
                </>
                )}
                </div>
              </>
            )}
          </div>
        )}
      </BookingFlowChrome>
    </div>
  )
}
