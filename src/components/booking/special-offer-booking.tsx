"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type React from "react"
import { Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"
import {
  applySpecialOfferToStudioData,
  describeSpecialOfferTerms,
  specialOfferPriceSummary,
  type SpecialOfferBookingView,
} from "@/lib/special-offer-flow"

// Offer mode for the booking page (/{subdomain}/book?offer={token}): the normal steps, with the
// offer as the only thing on sale. The page keeps its own flow; this file loads the offer, narrows
// the studio data to it, and draws the offer's banner and messages.

type PublicSpecialOfferLocation = {
  id: string
  name: string
  address: string
  timezone: string | null
  price: { amountMinor: number; currency: string; label: string }
}

type PublicSpecialOffer = {
  offer: {
    id: string
    name: string
    description: string | null
    credits: number
    validityDays: number | null
    unlimited?: boolean
    classTypeIds: string[]
    creditsOnly?: boolean
    sentToOnly: boolean
    /** Only customers who have never booked with the studio. */
    newClientsOnly?: boolean
    state: "LIVE" | "SCHEDULED" | "ENDED" | "FULL"
    stateMessage: string | null
  }
  locations: PublicSpecialOfferLocation[]
  viewer: { signedIn: true; canUse: boolean; reason: string | null } | null
}

const LOAD_ERROR = "This offer could not be loaded. Please try again."

function toBookingView(data: PublicSpecialOffer): SpecialOfferBookingView {
  return {
    id: data.offer.id,
    name: data.offer.name,
    description: data.offer.description,
    credits: data.offer.credits,
    validityDays: data.offer.validityDays,
    unlimited: data.offer.unlimited === true,
    classTypeIds: data.offer.classTypeIds,
    creditsOnly: data.offer.creditsOnly === true,
    prices: data.locations.map((location) => ({
      locationId: location.id,
      amountMinor: location.price.amountMinor,
      currency: location.price.currency,
    })),
  }
}

export function useSpecialOfferBooking({
  subdomain,
  token,
  clientId,
}: {
  subdomain: string
  token: string | null
  clientId: string | null
}) {
  const [data, setData] = useState<PublicSpecialOffer | null>(null)
  // Kept apart from the signed-in customer's answer, so signing in doesn't reshape the page.
  const [view, setView] = useState<{ key: string; value: SpecialOfferBookingView } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checkedFor, setCheckedFor] = useState<string | null>(null)
  // Checking again after sign-in can fail on a bad connection: that shouldn't replace the whole
  // page with an error, so checkout offers "Try again" instead.
  const [recheckFailed, setRecheckFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const loadedRef = useRef(false)
  const viewerKey = clientId || ""

  useEffect(() => {
    if (!token) return
    let active = true
    const failed = (message: string, offerGone = false) => {
      if (!active) return
      if (loadedRef.current && !offerGone) setRecheckFailed(true)
      else setError(message)
    }
    fetch(`/api/booking/${subdomain}/offers/${encodeURIComponent(token)}`, {
      headers: storedClientAuthHeaders(subdomain),
      cache: "no-store",
    })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!active) return
        if (!response.ok || !body?.offer?.id) {
          failed(typeof body?.error === "string" ? body.error : LOAD_ERROR, response.status === 404)
          return
        }
        const next = body as PublicSpecialOffer
        const key = JSON.stringify([next.offer.id, next.offer.credits, next.offer.validityDays, next.offer.classTypeIds, next.offer.creditsOnly, next.locations])
        loadedRef.current = true
        setData(next)
        setView((current) => (current?.key === key ? current : { key, value: toBookingView(next) }))
        setError(null)
        setRecheckFailed(false)
      })
      .catch(() => failed(LOAD_ERROR))
      .finally(() => {
        if (active) setCheckedFor(viewerKey)
      })
    return () => {
      active = false
    }
  }, [subdomain, token, viewerKey, attempt])

  // The offer's link is in this page's address; other sites only get the origin, never the token.
  // (The server already sends this header for offer pages; this covers moving here inside the app.)
  useEffect(() => {
    if (!token || typeof document === "undefined") return
    const meta = document.createElement("meta")
    meta.name = "referrer"
    meta.content = "strict-origin-when-cross-origin"
    document.head.appendChild(meta)
    return () => meta.remove()
  }, [token])

  const unavailableMessage = !token
    ? null
    : error
      ? error
      : data && data.offer.state !== "LIVE"
        ? data.offer.stateMessage || "This offer isn't available right now."
        : data && data.locations.length === 0
          ? "This offer isn't on sale at any location right now. Please contact the studio."
          : null

  return {
    active: Boolean(token),
    token,
    data,
    view: view?.value ?? null,
    error,
    unavailableMessage,
    viewerChecked: Boolean(data) && checkedFor === viewerKey && !recheckFailed,
    recheckFailed,
    retryCheck: () => {
      setRecheckFailed(false)
      setCheckedFor(null)
      setAttempt((value) => value + 1)
    },
  }
}

export type SpecialOfferBooking = ReturnType<typeof useSpecialOfferBooking>

/** The studio data the booking page works with: narrowed to the offer on an offer link. */
export function useSpecialOfferStudioData<T extends Parameters<typeof applySpecialOfferToStudioData>[0]>(
  studioData: T | null,
  specialOffer: SpecialOfferBooking
): T | null {
  const { active, view, error } = specialOffer
  return useMemo(() => {
    if (!active || !studioData) return studioData
    if (view) return applySpecialOfferToStudioData(studioData, view)
    // Wait for the offer; if it can't load, the page shows why instead of the timetable.
    return error ? studioData : null
  }, [active, error, studioData, view])
}

export function SpecialOfferBanner({
  specialOffer,
  selectedLocationId,
  atCheckout,
  primaryColor,
}: {
  specialOffer: SpecialOfferBooking
  selectedLocationId?: string | null
  atCheckout?: boolean
  primaryColor: string
}) {
  const data = specialOffer.data
  if (!specialOffer.active || !data || specialOffer.unavailableMessage) return null
  const price = specialOfferPriceSummary(data.locations, selectedLocationId)
  return (
    <div
      className="mb-5 rounded-2xl border p-4"
      style={{ backgroundColor: `${primaryColor}14`, borderColor: `${primaryColor}55` }}
      data-testid="special-offer-banner"
    >
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0" style={{ color: primaryColor }} />
        <div className="min-w-0">
          <p className="font-semibold text-gray-900">
            Special offer: {data.offer.name}
            {price ? ` · ${price}` : ""}
          </p>
          <p className="mt-1 text-sm text-gray-600">
            {describeSpecialOfferTerms(data.offer)}.
            {data.offer.newClientsOnly ? " For new customers only." : ""}
            {atCheckout ? (data.offer.creditsOnly ? " Book your classes whenever you like after paying." : "") : " Pick your first class below."}
          </p>
          {data.offer.description ? <p className="mt-1 text-sm text-gray-500">{data.offer.description}</p> : null}
        </div>
      </div>
    </div>
  )
}

/** Whether checkout shows SpecialOfferCheckoutNotice in place of payment. */
export function specialOfferCheckoutNeedsNotice(specialOffer: SpecialOfferBooking, paymentsEnabled: boolean) {
  if (!specialOffer.active) return false
  if (!paymentsEnabled || !specialOffer.viewerChecked) return true
  const viewer = specialOffer.data?.viewer
  return Boolean(viewer && !viewer.canUse)
}

/**
 * Shown at checkout in place of payment when the offer can't be bought: payments are off, the
 * signed-in account can't use it, or its answer is still loading. Nothing when all is well.
 */
export function SpecialOfferCheckoutNotice({
  specialOffer,
  paymentsEnabled,
  primaryButtonStyle,
  onUseDifferentAccount,
}: {
  specialOffer: SpecialOfferBooking
  paymentsEnabled: boolean
  primaryButtonStyle: React.CSSProperties
  onUseDifferentAccount: () => void
}) {
  if (!specialOfferCheckoutNeedsNotice(specialOffer, paymentsEnabled)) return null
  if (!paymentsEnabled) {
    return (
      <Card className="border border-amber-200 bg-amber-50 shadow-none">
        <CardContent className="p-4 text-sm text-amber-900">
          This offer can&apos;t be bought online right now. Please contact the studio.
        </CardContent>
      </Card>
    )
  }
  if (specialOffer.recheckFailed) {
    return (
      <Card className="border border-amber-200 bg-amber-50 shadow-none">
        <CardContent className="space-y-3 p-4">
          <p className="text-sm text-amber-900">We couldn&apos;t check the offer for your account. Please try again.</p>
          <Button type="button" variant="outline" className="w-full bg-white" onClick={specialOffer.retryCheck}>
            Try again
          </Button>
        </CardContent>
      </Card>
    )
  }
  if (!specialOffer.viewerChecked) {
    return (
      <div className="flex items-center justify-center gap-2 py-6 text-sm text-gray-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        Checking the offer for your account...
      </div>
    )
  }
  const viewer = specialOffer.data?.viewer
  return (
    <Card className="border border-amber-200 bg-amber-50 shadow-none" data-testid="special-offer-not-eligible">
      <CardContent className="space-y-3 p-4">
        <p className="text-sm font-medium text-amber-900">You can&apos;t use this offer with this account</p>
        <p className="text-sm text-amber-800">{viewer?.reason}</p>
        <Button type="button" className="w-full" style={primaryButtonStyle} onClick={onUseDifferentAccount}>
          Use a different account
        </Button>
      </CardContent>
    </Card>
  )
}

export function SpecialOfferUnavailable({
  message,
  subdomain,
  studioName,
}: {
  message: string
  subdomain: string
  studioName: string
}) {
  return (
    <div className="booking-font-scope flex items-center justify-center bg-transparent p-4">
      <Card className="w-full max-w-md border-0 bg-transparent shadow-none">
        <CardContent className="p-8 text-center">
          <Sparkles className="mx-auto mb-4 h-10 w-10 text-gray-400" />
          <h1 className="mb-2 text-xl font-bold text-gray-900">{studioName}</h1>
          <p className="text-gray-600">{message}</p>
          <a href={`/${subdomain}/book`} className="mt-6 inline-block text-sm font-medium text-gray-900 underline">
            See the timetable
          </a>
        </CardContent>
      </Card>
    </div>
  )
}
