"use client"

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CalendarDays, CheckCircle, Loader2, MapPin, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  ProviderEmbeddedCheckout,
  abandonProviderCheckout,
  type ProviderCheckoutEnvelope,
} from "@/components/payments/provider-embedded-checkout"
import { OfferStripePayment } from "@/components/booking/offer-stripe-payment"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
import { buildAdvanceBookingDateOptions } from "@/lib/booking-window"
import {
  clearExpiredClientSession,
  fetchFreshClientProfile,
  readStoredClientToken,
  storeClientToken,
  storedClientAuthHeaders,
} from "@/lib/client-browser-session"
import { buildSpecialOfferReturnTo } from "@/lib/gift-claim-return"
import { formatPublicAvailability } from "@/lib/public-booking-availability"
import { formatDateInTimeZone, formatTimeInTimeZone } from "@/lib/timezone"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import type { PublicAvailabilityDisplay } from "@/lib/booking-flow-config"

type OfferLocation = {
  id: string
  name: string
  address: string
  timezone: string | null
  price: { amountMinor: number; currency: string; label: string }
}

type OfferResponse = {
  offer: {
    name: string
    description: string | null
    credits: number
    validityDays: number | null
    classTypeIds: string[]
    sentToOnly: boolean
    state: "LIVE" | "SCHEDULED" | "ENDED" | "FULL"
    stateMessage: string | null
  }
  studio: { name: string; primaryColor: string | null; logoUrl: string | null; timezone: string | null }
  booking: {
    maxAdvanceBookingDays: number
    bookingStartDate: string | null
    publicAvailabilityDisplay: PublicAvailabilityDisplay
    lowAvailabilityThreshold: number
  }
  locations: OfferLocation[]
  viewer: { signedIn: true; canUse: boolean; reason: string | null } | null
}

type Profile = { firstName: string; lastName: string; email: string }

type Slot = {
  id: string
  startTime: string
  timezone: string | null
  teacher: { user: { firstName: string; lastName: string } }
  classType: { id: string; name: string }
  capacity: number
  spotsLeft: number
  isFull: boolean
}

type LegacyPayment = {
  clientSecret: string
  publishableKey: string
  connectedAccountId: string | null
  paymentId: string
  currency: string
}

function newAttemptId() {
  return globalThis.crypto?.randomUUID?.().replace(/-/g, "") || `${Date.now()}${Math.random().toString(36).slice(2)}`
}

function describeOffer(offer: OfferResponse["offer"]) {
  const classes = `${offer.credits} class${offer.credits === 1 ? "" : "es"}`
  return offer.validityDays ? `${classes} · use within ${offer.validityDays} days` : classes
}

export default function OfferPageClient({ subdomain, token }: { subdomain: string; token: string }) {
  const router = useRouter()
  const offerPath = buildSpecialOfferReturnTo(subdomain, token)
  const [data, setData] = useState<OfferResponse | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [authMode, setAuthMode] = useState<"login" | "register">("login")
  const [authWorking, setAuthWorking] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)
  // Marketing opt-ins start on at every sign-up; the member can switch either off.
  const [form, setForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
    phone: "",
    marketingEmailOptIn: true,
    marketingSmsOptIn: true,
  })
  const [locationId, setLocationId] = useState<string | null>(null)
  const [date, setDate] = useState<string | null>(null)
  const [slots, setSlots] = useState<Slot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slot, setSlot] = useState<Slot | null>(null)
  const [paying, setPaying] = useState(false)
  const [payError, setPayError] = useState<string | null>(null)
  const [providerCheckout, setProviderCheckout] = useState<ProviderCheckoutEnvelope | null>(null)
  const [legacyPayment, setLegacyPayment] = useState<LegacyPayment | null>(null)
  const [paid, setPaid] = useState(false)
  const paymentAttemptIdRef = useRef<string>("")
  // Closing an unfinished checkout lets its hold on the offer go before a new one starts.
  const abandonRef = useRef<Promise<unknown> | null>(null)

  const load = useCallback(async (authToken?: string | null) => {
    const activeToken = authToken ?? readStoredClientToken(subdomain)
    const response = await fetch(`/api/booking/${subdomain}/offers/${encodeURIComponent(token)}`, {
      headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : {},
      cache: "no-store",
    })
    const next = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(next.error || "This offer could not be loaded.")
    const offerData = next as OfferResponse
    setData(offerData)
    if (activeToken && !offerData.viewer) {
      // The saved sign-in has expired.
      await clearExpiredClientSession(subdomain)
      setProfile(null)
    } else if (offerData.viewer) {
      const me = await fetchFreshClientProfile(subdomain, activeToken)
      if (me.ok) {
        const person = await me.json()
        setProfile({ firstName: person.firstName, lastName: person.lastName, email: person.email })
      }
    }
    if (offerData.locations.length === 1) setLocationId((current) => current || offerData.locations[0].id)
    return offerData
  }, [subdomain, token])

  useEffect(() => {
    load().catch((reason) => setLoadError(reason instanceof Error ? reason.message : "This offer could not be loaded."))
  }, [load])

  const location = data?.locations.find((entry) => entry.id === locationId) || null
  const timeZone = location?.timezone || data?.studio.timezone || "Europe/London"
  const primaryColor = resolveStudioPrimaryColor(data?.studio.primaryColor)
  const buttonStyle = { backgroundColor: primaryColor, borderColor: primaryColor, color: "#ffffff" }
  const dateOptions = useMemo(
    () =>
      data
        ? buildAdvanceBookingDateOptions({
            timeZone,
            maxAdvanceBookingDays: data.booking.maxAdvanceBookingDays,
            bookingStartDate: data.booking.bookingStartDate,
          })
        : [],
    [data, timeZone]
  )

  useEffect(() => {
    if (!date && dateOptions.length > 0) setDate(dateOptions[0].date)
  }, [date, dateOptions])

  useEffect(() => {
    if (!data || !locationId || !date || !profile) return
    let cancelled = false
    setSlotsLoading(true)
    const params = new URLSearchParams({ locationId, date })
    fetch(`/api/booking/${subdomain}/slots?${params}`, { headers: storedClientAuthHeaders(subdomain), cache: "no-store" })
      .then((response) => (response.ok ? response.json() : []))
      .then((rows: Slot[]) => {
        if (cancelled) return
        const allowed = data.offer.classTypeIds
        setSlots(
          (Array.isArray(rows) ? rows : []).filter(
            (row) =>
              !row.id.startsWith("demo-synthetic-") &&
              new Date(row.startTime).getTime() > Date.now() &&
              (allowed.length === 0 || allowed.includes(row.classType.id))
          )
        )
      })
      .catch(() => !cancelled && setSlots([]))
      .finally(() => !cancelled && setSlotsLoading(false))
    return () => {
      cancelled = true
    }
  }, [data, locationId, date, profile, subdomain])

  function resetPayment() {
    if (providerCheckout) abandonRef.current = abandonProviderCheckout(providerCheckout).catch(() => undefined)
    setProviderCheckout(null)
    setLegacyPayment(null)
    setPayError(null)
    paymentAttemptIdRef.current = ""
  }

  async function handleAuth(event: FormEvent) {
    event.preventDefault()
    setAuthWorking(true)
    setAuthError(null)
    try {
      const response = await fetch(`/api/booking/${subdomain}/${authMode === "register" ? "register" : "login"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(authMode === "register" ? form : { email: form.email, password: form.password }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (authMode === "register" && /already exists/i.test(result.error || "")) {
          setAuthMode("login")
          throw new Error("You already have an account with this email. Sign in, or use Forgot password if you've never set a password.")
        }
        if (authMode === "login" && response.status === 401) {
          throw new Error("That email and password don't match. If you've never set a password with us, use Forgot password: it brings you back here.")
        }
        throw new Error(result.error || "Could not sign in. Please try again.")
      }
      if (result.requiresPasswordReset && typeof result.redirectTo === "string") {
        router.push(`${result.redirectTo}&returnTo=${encodeURIComponent(offerPath)}`)
        return
      }
      if (typeof result.token !== "string") throw new Error("Could not sign in. Please try again.")
      storeClientToken(subdomain, result.token)
      await load(result.token)
    } catch (reason) {
      setAuthError(reason instanceof Error ? reason.message : "Could not sign in. Please try again.")
    } finally {
      setAuthWorking(false)
    }
  }

  async function signOut() {
    resetPayment()
    await clearExpiredClientSession(subdomain)
    setProfile(null)
    setSlot(null)
    await load(null).catch(() => undefined)
  }

  async function startPayment() {
    if (!data || !location || !slot || !profile) return
    setPaying(true)
    setPayError(null)
    await abandonRef.current
    abandonRef.current = null
    if (!paymentAttemptIdRef.current) paymentAttemptIdRef.current = newAttemptId()
    try {
      const response = await fetch(`/api/booking/${subdomain}/create-payment-intent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...storedClientAuthHeaders(subdomain) },
        body: JSON.stringify({
          classSessionId: slot.id,
          clientEmail: profile.email,
          clientFirstName: profile.firstName,
          clientLastName: profile.lastName,
          bookingType: "pack",
          specialOfferToken: token,
          quantity: 1,
          currency: location.price.currency,
          returnSource: "account",
          checkoutPresentation: "EMBEDDED_WEB",
          paymentAttemptId: paymentAttemptIdRef.current,
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || "The payment could not be started. Please try again.")
      if (result.checkout) {
        const checkout = result.checkout as ProviderCheckoutEnvelope
        if (checkout.presentation?.kind === "HOSTED_REDIRECT") {
          window.location.assign(checkout.presentation.url)
          return
        }
        setProviderCheckout(checkout)
        return
      }
      setLegacyPayment({
        clientSecret: result.clientSecret,
        publishableKey: result.publishableKey,
        connectedAccountId: result.connectedAccountId || null,
        paymentId: result.paymentId,
        currency: result.currency || location.price.currency,
      })
    } catch (reason) {
      setPayError(reason instanceof Error ? reason.message : "The payment could not be started. Please try again.")
    } finally {
      setPaying(false)
    }
  }

  if (loadError) {
    return (
      <OfferShell>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-6 text-center text-gray-700">{loadError}</CardContent>
        </Card>
      </OfferShell>
    )
  }
  if (!data) {
    return (
      <OfferShell>
        <div className="flex justify-center py-16 text-gray-500">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </OfferShell>
    )
  }

  const offer = data.offer
  const canBuy = offer.state === "LIVE" && Boolean(profile) && data.viewer?.canUse === true
  const slotTimeZone = slot?.timezone || timeZone

  return (
    <OfferShell studioName={data.studio.name} logoUrl={data.studio.logoUrl}>
      <Card className="border-0 shadow-sm" style={{ boxShadow: `inset 0 0 0 1px ${primaryColor}40` }}>
        <CardContent className="space-y-2 p-5">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
            style={{ backgroundColor: `${primaryColor}14`, color: primaryColor }}
          >
            <Sparkles className="h-3.5 w-3.5" /> Special offer
          </span>
          <h1 className="text-2xl font-bold text-gray-900">{offer.name}</h1>
          {offer.description ? <p className="whitespace-pre-line text-gray-600">{offer.description}</p> : null}
          <p className="text-sm font-medium text-gray-700">{describeOffer(offer)}</p>
          {data.locations.length > 0 ? (
            <p className="text-sm text-gray-500">
              {data.locations.map((entry) => `${entry.price.label} at ${entry.name}`).join(" · ")}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {offer.state !== "LIVE" ? (
        <Notice>{offer.stateMessage || "This offer isn't available right now."}</Notice>
      ) : paid ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="space-y-3 p-6 text-center">
            <CheckCircle className="mx-auto h-10 w-10 text-emerald-600" />
            <h2 className="text-xl font-semibold text-gray-900">You&apos;re booked!</h2>
            {slot ? (
              <p className="text-gray-600">
                {slot.classType.name} on {formatDateInTimeZone(slot.startTime, slotTimeZone, { weekday: "long", month: "long", day: "numeric" })} at{" "}
                {formatTimeInTimeZone(slot.startTime, slotTimeZone)}, {location?.name}.
              </p>
            ) : null}
            {offer.credits > 1 ? (
              <p className="text-gray-600">
                Your other {offer.credits - 1} class{offer.credits - 1 === 1 ? " is" : "es are"} in your account
                {offer.validityDays ? ` to use within ${offer.validityDays} days` : ""}.
              </p>
            ) : null}
            <Button asChild className="h-11 w-full" style={buttonStyle}>
              <Link href={`/${subdomain}/account`}>See my bookings</Link>
            </Button>
          </CardContent>
        </Card>
      ) : !profile ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="p-5">
            <h2 className="text-lg font-semibold text-gray-900">
              {authMode === "login" ? "Sign in to get this offer" : "Create your account"}
            </h2>
            {offer.sentToOnly ? (
              <p className="mt-1 text-sm text-gray-500">This offer was sent to selected customers. Sign in with the email it was sent to.</p>
            ) : null}
            <form onSubmit={handleAuth} className="mt-4 space-y-3">
              {authMode === "register" ? (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="offer-first-name">First name</Label>
                    <Input id="offer-first-name" required value={form.firstName} onChange={(event) => setForm({ ...form, firstName: event.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="offer-last-name">Last name</Label>
                    <Input id="offer-last-name" required value={form.lastName} onChange={(event) => setForm({ ...form, lastName: event.target.value })} />
                  </div>
                </div>
              ) : null}
              <div className="space-y-1">
                <Label htmlFor="offer-email">Email</Label>
                <Input id="offer-email" type="email" autoComplete="email" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="offer-password">Password</Label>
                <Input
                  id="offer-password"
                  type="password"
                  autoComplete={authMode === "login" ? "current-password" : "new-password"}
                  required
                  value={form.password}
                  onChange={(event) => setForm({ ...form, password: event.target.value })}
                />
              </div>
              {authMode === "register" ? (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="offer-phone">Phone (optional)</Label>
                    <Input id="offer-phone" type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
                  </div>
                  <label className="flex items-center justify-between gap-3 text-sm text-gray-700">
                    Email me news and offers
                    <Switch checked={form.marketingEmailOptIn} onCheckedChange={(checked) => setForm({ ...form, marketingEmailOptIn: checked })} />
                  </label>
                  <label className="flex items-center justify-between gap-3 text-sm text-gray-700">
                    Text me news and offers
                    <Switch checked={form.marketingSmsOptIn} onCheckedChange={(checked) => setForm({ ...form, marketingSmsOptIn: checked })} />
                  </label>
                </>
              ) : null}
              {authError ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{authError}</p> : null}
              <Button type="submit" disabled={authWorking} className="h-11 w-full" style={buttonStyle}>
                {authWorking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {authMode === "login" ? "Sign in" : "Create account"}
              </Button>
            </form>
            <div className="mt-4 flex items-center justify-between text-sm">
              <Link href={`/${subdomain}/forgot-password?returnTo=${encodeURIComponent(offerPath)}`} style={{ color: primaryColor }}>
                Forgot password?
              </Link>
              <button type="button" onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setAuthError(null) }} style={{ color: primaryColor }}>
                {authMode === "login" ? "New here? Create an account" : "Have an account? Sign in"}
              </button>
            </div>
          </CardContent>
        </Card>
      ) : data.viewer && !data.viewer.canUse ? (
        <>
          <Notice>{data.viewer.reason}</Notice>
          <p className="text-center text-sm text-gray-500">
            Signed in as {profile.email}.{" "}
            <button type="button" className="underline" onClick={() => void signOut()}>Use a different account</button>
          </p>
        </>
      ) : (
        <>
          <p className="text-center text-sm text-gray-500">
            Signed in as {profile.firstName} ({profile.email}).{" "}
            <button type="button" className="underline" onClick={() => void signOut()}>Not you?</button>
          </p>

          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-3 p-5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
                <MapPin className="h-4 w-4" /> 1. Choose your location
              </h2>
              {data.locations.length === 0 ? (
                <p className="text-sm text-gray-600">This offer isn&apos;t available at any location right now. Please contact the studio.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {data.locations.map((entry) => {
                    const selected = entry.id === locationId
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => {
                          resetPayment()
                          setLocationId(entry.id)
                          setSlot(null)
                        }}
                        className="flex items-center justify-between rounded-xl border bg-white px-4 py-3 text-left transition"
                        style={selected ? { borderColor: primaryColor, boxShadow: `0 0 0 2px ${primaryColor}33` } : undefined}
                      >
                        <span>
                          <span className="block font-semibold text-gray-900">{entry.name}</span>
                          {entry.address ? <span className="block text-xs text-gray-500">{entry.address}</span> : null}
                        </span>
                        <span className="font-semibold text-gray-900">{entry.price.label}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {location ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="space-y-3 p-5">
                <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
                  <CalendarDays className="h-4 w-4" /> 2. Pick your first class
                </h2>
                <div className="app-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                  {dateOptions.map((option) => {
                    const selected = option.date === date
                    return (
                      <button
                        key={option.date}
                        type="button"
                        onClick={() => {
                          resetPayment()
                          setDate(option.date)
                          setSlot(null)
                        }}
                        className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium"
                        style={selected ? { ...buttonStyle } : { backgroundColor: "#ffffff" }}
                      >
                        {option.label}
                      </button>
                    )
                  })}
                </div>
                {slotsLoading ? (
                  <div className="flex justify-center py-6 text-gray-400"><Loader2 className="h-5 w-5 animate-spin" /></div>
                ) : slots.length === 0 ? (
                  <p className="py-4 text-center text-sm text-gray-500">No classes for this offer on this day. Try another day.</p>
                ) : (
                  <div className="space-y-2">
                    {slots.map((entry) => {
                      const selected = entry.id === slot?.id
                      const entryTimeZone = entry.timezone || timeZone
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          disabled={entry.isFull}
                          onClick={() => {
                            resetPayment()
                            setSlot(entry)
                          }}
                          className="flex w-full items-center justify-between rounded-xl border bg-white px-4 py-3 text-left disabled:opacity-50"
                          style={selected ? { borderColor: primaryColor, boxShadow: `0 0 0 2px ${primaryColor}33` } : undefined}
                        >
                          <span>
                            <span className="block font-semibold text-gray-900">
                              {formatTimeInTimeZone(entry.startTime, entryTimeZone)} · {entry.classType.name}
                            </span>
                            <span className="block text-xs text-gray-500">
                              {`${entry.teacher.user.firstName} ${entry.teacher.user.lastName}`.trim()}
                            </span>
                          </span>
                          <span className="text-xs text-gray-500">
                            {formatPublicAvailability({
                              isFull: entry.isFull,
                              spotsLeft: entry.spotsLeft,
                              capacity: entry.capacity,
                              display: data.booking.publicAvailabilityDisplay,
                              lowAvailabilityThreshold: data.booking.lowAvailabilityThreshold,
                            })}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          ) : null}

          {location && slot && canBuy ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="space-y-4 p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-semibold text-gray-900">{offer.name}</p>
                    <p className="text-sm text-gray-500">
                      Books {slot.classType.name}, {formatDateInTimeZone(slot.startTime, slotTimeZone, { weekday: "short", month: "short", day: "numeric" })} at{" "}
                      {formatTimeInTimeZone(slot.startTime, slotTimeZone)}.
                      {offer.credits > 1
                        ? ` The other ${offer.credits - 1} class${offer.credits - 1 === 1 ? " stays" : "es stay"} in your account${offer.validityDays ? ` for ${offer.validityDays} days` : ""}.`
                        : ""}
                    </p>
                  </div>
                  <p className="text-lg font-bold text-gray-900">{location.price.label}</p>
                </div>
                {payError ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{payError}</p> : null}
                {providerCheckout ? (
                  <ProviderEmbeddedCheckout
                    checkout={providerCheckout}
                    onCancel={() => resetPayment()}
                    onRestart={() => {
                      resetPayment()
                      void startPayment()
                    }}
                  />
                ) : legacyPayment ? (
                  <OfferStripePayment
                    subdomain={subdomain}
                    clientSecret={legacyPayment.clientSecret}
                    publishableKey={legacyPayment.publishableKey}
                    connectedAccountId={legacyPayment.connectedAccountId}
                    paymentId={legacyPayment.paymentId}
                    amountMajor={toMajorCurrencyAmount(location.price.amountMinor, location.price.currency)}
                    currency={legacyPayment.currency}
                    primaryColor={primaryColor}
                    onPaid={() => setPaid(true)}
                  />
                ) : (
                  <Button type="button" disabled={paying} onClick={() => void startPayment()} className="h-12 w-full text-base" style={buttonStyle}>
                    {paying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Continue to payment · {location.price.label}
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </OfferShell>
  )
}

function OfferShell({ children, studioName, logoUrl }: { children: React.ReactNode; studioName?: string; logoUrl?: string | null }) {
  return (
    <div className="booking-font-scope min-h-screen bg-gray-50">
      <div className="mx-auto w-full max-w-xl space-y-4 px-4 py-8">
        {studioName ? (
          <div className="flex items-center justify-center gap-3 pb-2">
            {logoUrl ? <img src={logoUrl} alt="" className="h-9 w-auto" /> : null}
            <p className="text-sm font-medium text-gray-500">{studioName}</p>
          </div>
        ) : null}
        {children}
      </div>
    </div>
  )
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-5 text-center text-gray-700">{children}</CardContent>
    </Card>
  )
}
