"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { Loader2, Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  normalizeIntroOfferEligibility,
  parseStudioBookingFlowConfig,
  type StudioBookingFlowConfig,
} from "@/lib/booking-flow-config"
import { formatCurrency } from "@/lib/utils"
import {
  INTRO_OFFER_ELIGIBILITY_OPTIONS,
  applyWelcomeOfferEdits,
  describeIntroOfferEligibility,
  moneyInputValue,
  parseMoneyInput,
  parseOptionalDaysInput,
  summarizeWelcomeOffers,
  welcomeOfferEditsForMissingOffers,
  welcomeOfferOnSaleAnywhere,
  type WelcomeOfferEdit,
  type WelcomeOfferLocation,
} from "@/lib/welcome-offer-config"

// Marketing > Offers > Welcome offer: the intro offer first-time customers see at checkout, per
// location, editable here. It is the same setting as Booking flow > Intro offers.

function sameTarget(left: WelcomeOfferEdit, right: WelcomeOfferEdit) {
  if (left.kind === "eligibility" && right.kind === "eligibility") return true
  if (left.kind === "offer" && right.kind === "offer") {
    return left.offerId === right.offerId && Object.keys(left.patch).join() === Object.keys(right.patch).join()
  }
  if (left.kind === "locationPrice" && right.kind === "locationPrice") {
    return left.offerId === right.offerId && left.location.id === right.location.id
  }
  return false
}

function priceLabel(
  offer: { fixedPrice: number | null; discountPercent: number; packSize: number },
  currency: string
) {
  if (offer.fixedPrice !== null) return formatCurrency(offer.fixedPrice, currency)
  if (offer.discountPercent > 0) return `${offer.discountPercent}% off ${offer.packSize} classes`
  return `Class price × ${offer.packSize}`
}

export function WelcomeOfferSection() {
  const { data: session } = useSession()
  const readOnly = session?.user?.isDemoSession === true
  const [saved, setSaved] = useState<StudioBookingFlowConfig | null>(null)
  const [edits, setEdits] = useState<WelcomeOfferEdit[]>([])
  const [locations, setLocations] = useState<WelcomeOfferLocation[]>([])
  const [currency, setCurrency] = useState("eur")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const settingsRes = await fetch("/api/studio/settings", { cache: "no-store" })
        if (!settingsRes.ok) throw new Error()
        const settings = await settingsRes.json()
        const studioCurrency = String(settings.stripeCurrency || "usd").toLowerCase()
        const [locationsRes, routesRes] = await Promise.all([
          fetch("/api/studio/locations", { cache: "no-store" }),
          fetch("/api/studio/payment-providers/routes", { cache: "no-store" }),
        ])
        const locationsData = locationsRes.ok ? await locationsRes.json().catch(() => []) : []
        const routesData = routesRes.ok ? await routesRes.json().catch(() => null) : null
        // Each location charges in its active card route's currency, as on the Booking flow page.
        const currencyByLocation = new Map<string, string>()
        for (const route of Array.isArray(routesData?.routes) ? routesData.routes : []) {
          if (route?.locationId && route?.currency && route.purpose === "ON_SESSION" && route.status === "ACTIVE") {
            currencyByLocation.set(String(route.locationId), String(route.currency).toLowerCase())
          }
        }
        if (!active) return
        setCurrency(studioCurrency)
        setSaved(parseStudioBookingFlowConfig(settings.appConfig?.bookingFlowConfig))
        setLocations(
          (Array.isArray(locationsData) ? locationsData : [])
            .filter((location) => location?.isActive !== false)
            .map((location) => ({
              id: String(location.id),
              name: String(location.name || "Location"),
              currency: currencyByLocation.get(String(location.id)) || studioCurrency,
            }))
        )
      } catch {
        if (active) setMessage({ type: "error", text: "The welcome offer could not be loaded. Please refresh the page." })
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [])

  const current = useMemo(() => (saved ? applyWelcomeOfferEdits(saved, edits) : null), [saved, edits])
  const summaries = useMemo(() => (current ? summarizeWelcomeOffers(current, locations) : []), [current, locations])

  function edit(next: WelcomeOfferEdit) {
    setMessage(null)
    // Typing in one box replaces that box's last change rather than piling up.
    setEdits((existing) =>
      existing.length > 0 && sameTarget(existing[existing.length - 1], next)
        ? [...existing.slice(0, -1), next]
        : [...existing, next]
    )
  }

  async function save() {
    if (readOnly || edits.length === 0) return
    setSaving(true)
    setMessage(null)
    try {
      // Start from what's saved now, so a change made on the Booking flow page meanwhile isn't lost.
      // If it's saved again between reading and writing, the server refuses; read again and retry.
      let response: Response | null = null
      let data: { error?: string; code?: string; appConfig?: { bookingFlowConfig?: unknown } } | null = null
      let next: StudioBookingFlowConfig | null = null
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const latestRes = await fetch("/api/studio/settings", { cache: "no-store" })
        if (!latestRes.ok) throw new Error("The welcome offer could not be saved. Please try again.")
        const latest = await latestRes.json()
        // Changes to a welcome offer that was removed on the Booking flow page meanwhile can't be
        // saved: show the latest settings and say so, rather than dropping them quietly.
        const lost = welcomeOfferEditsForMissingOffers(latest.appConfig?.bookingFlowConfig, edits)
        if (lost.length > 0) {
          setSaved(parseStudioBookingFlowConfig(latest.appConfig?.bookingFlowConfig))
          setEdits((current) => current.filter((edit) => !(lost as WelcomeOfferEdit[]).includes(edit)))
          throw new Error("That welcome offer was removed on the Booking flow page, so your changes to it weren't saved. The latest settings are shown now.")
        }
        next = applyWelcomeOfferEdits(latest.appConfig?.bookingFlowConfig, edits)
        response = await fetch("/api/studio/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appConfig: { bookingFlowConfig: next, bookingFlowConfigVersion: latest.bookingFlowConfigVersion } }),
        })
        data = await response.json().catch(() => null)
        if (response.status !== 409 || data?.code !== "BOOKING_FLOW_CHANGED") break
      }
      if (!response?.ok) throw new Error(data?.error || "The welcome offer could not be saved. Please try again.")
      setSaved(parseStudioBookingFlowConfig(data?.appConfig?.bookingFlowConfig ?? next))
      setEdits([])
      setMessage({ type: "success", text: "Welcome offer saved." })
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "The welcome offer could not be saved. Please try again." })
    } finally {
      setSaving(false)
    }
  }

  const offers = current?.normal.introOffers || []
  const eligibility = normalizeIntroOfferEligibility(current?.normal.introOfferEligibility)
  const whoCanBuy = describeIntroOfferEligibility(eligibility)
  const disabled = readOnly || saving
  // The settings always hold at least one intro offer, so "switched off" is the real empty state.
  const onSaleAnywhere = current ? welcomeOfferOnSaleAnywhere(current, locations) : true

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Welcome offer</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Your intro offer, bought at checkout. It&apos;s the same setting as the intro offer on the Booking flow page, so a change here shows there too.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {message ? (
            <span className={`text-sm ${message.type === "success" ? "text-emerald-600" : "text-red-600"}`}>{message.text}</span>
          ) : null}
          <Button type="button" onClick={() => void save()} disabled={disabled || edits.length === 0}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save welcome offer
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="py-8 text-center text-gray-500"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading…</div>
      ) : !current ? null : offers.length === 0 ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="p-6 text-sm text-gray-500">
            You don&apos;t have a welcome offer yet. Add one on the{" "}
            <Link href="/studio/booking-flow" className="font-medium text-gray-900 underline">Booking flow</Link> page.
          </CardContent>
        </Card>
      ) : (
        <>
        {!onSaleAnywhere ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" data-testid="welcome-offer-off">
            The welcome offer is switched off, so first-timers don&apos;t see it at checkout. Switch it on in{" "}
            <Link href="/studio/booking-flow" className="font-medium underline">Booking flow</Link> (Intro offer).
          </div>
        ) : null}
        <Card className="border-0 shadow-sm" data-testid="welcome-offer-eligibility">
          <CardContent className="space-y-3 p-5 sm:p-6">
            <div>
              <p className="font-semibold text-gray-900">Who can buy it</p>
              <p className="text-sm text-gray-500">Checked everywhere the intro offer is sold: your booking page, website and app.</p>
            </div>
            <div className="grid gap-3 md:grid-cols-2" role="radiogroup" aria-label="Who can buy the welcome offer">
              {INTRO_OFFER_ELIGIBILITY_OPTIONS.map((option) => {
                const selected = eligibility === option.value
                return (
                  <label
                    key={option.value}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                      selected ? "border-violet-400 bg-violet-50" : "border-gray-200 bg-white hover:border-gray-300"
                    } ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
                  >
                    <input
                      type="radio"
                      name="welcome-offer-eligibility"
                      value={option.value}
                      checked={selected}
                      disabled={disabled}
                      onChange={() => edit({ kind: "eligibility", value: option.value })}
                      className="mt-1 h-4 w-4 accent-violet-600"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-gray-900">
                        {option.label}
                        {option.value === "not_bought_before" ? <span className="ml-2 text-xs font-normal text-gray-500">Recommended</span> : null}
                      </span>
                      <span className="block text-xs text-gray-500">{option.description}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </CardContent>
        </Card>
        {offers.map((offer) => (
          <Card key={offer.id} className="border-0 shadow-sm" data-testid="welcome-offer-card">
            <CardContent className="space-y-6 p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-100">
                  <Sparkles className="h-5 w-5 text-violet-700" />
                </div>
                <div>
                  <p className="font-semibold text-gray-900">{offer.label}</p>
                  <p className="text-sm text-gray-500">Who can buy it: {whoCanBuy}.</p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <div className="space-y-2 xl:col-span-2">
                  <Label htmlFor={`welcome-name-${offer.id}`}>Name</Label>
                  <Input
                    id={`welcome-name-${offer.id}`}
                    value={offer.label}
                    disabled={disabled}
                    onChange={(event) => edit({ kind: "offer", offerId: offer.id, patch: { label: event.target.value } })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`welcome-classes-${offer.id}`}>Classes included</Label>
                  <Input
                    id={`welcome-classes-${offer.id}`}
                    type="number"
                    min={1}
                    max={100}
                    step="1"
                    value={offer.packSize}
                    disabled={disabled}
                    onChange={(event) => edit({ kind: "offer", offerId: offer.id, patch: { packSize: Number(event.target.value || 1) } })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`welcome-days-${offer.id}`}>Use within (days)</Label>
                  <Input
                    id={`welcome-days-${offer.id}`}
                    type="number"
                    min={1}
                    step="1"
                    value={offer.expiresAfterDays ? String(offer.expiresAfterDays) : ""}
                    placeholder="No expiry"
                    disabled={disabled}
                    onChange={(event) => {
                      const expiresAfterDays = parseOptionalDaysInput(event.target.value)
                      if (expiresAfterDays !== undefined) edit({ kind: "offer", offerId: offer.id, patch: { expiresAfterDays } })
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`welcome-price-${offer.id}`}>Price everywhere ({currency.toUpperCase()})</Label>
                  <Input
                    id={`welcome-price-${offer.id}`}
                    type="number"
                    min={0}
                    step="0.01"
                    value={moneyInputValue(offer.fixedPrice)}
                    placeholder={offer.discountPercent > 0 ? `${offer.discountPercent}% off` : "Class price"}
                    disabled={disabled}
                    onChange={(event) => {
                      const fixedPrice = parseMoneyInput(event.target.value)
                      if (fixedPrice !== undefined) edit({ kind: "offer", offerId: offer.id, patch: { fixedPrice } })
                    }}
                  />
                </div>
                <div className="space-y-2 md:col-span-2 xl:col-span-3">
                  <Label htmlFor={`welcome-description-${offer.id}`}>Description</Label>
                  <Input
                    id={`welcome-description-${offer.id}`}
                    value={offer.description}
                    disabled={disabled}
                    onChange={(event) => edit({ kind: "offer", offerId: offer.id, patch: { description: event.target.value } })}
                  />
                </div>
              </div>

              {summaries.length > 0 ? (
                <div className="space-y-3">
                  <p className="text-xs font-semibold uppercase text-gray-500">By location</p>
                  <div className="divide-y divide-gray-100 rounded-xl border border-gray-200">
                    {summaries.map((summary) => {
                      const entry = summary.offers.find((candidate) => candidate.id === offer.id)
                      const locationCurrency = summary.location.currency
                      return (
                        <div key={summary.location.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-medium text-gray-900">{summary.location.name}</p>
                              <Badge variant={summary.onSale && entry ? "default" : "outline"}>
                                {summary.onSale && entry ? "On sale" : "Not on sale here"}
                              </Badge>
                            </div>
                            <p className="mt-1 text-sm text-gray-500">
                              {entry
                                ? `${entry.packSize} class${entry.packSize === 1 ? "" : "es"}${entry.expiresAfterDays ? `, use within ${entry.expiresAfterDays} days` : ""} · ${priceLabel(entry, locationCurrency)}`
                                : "Not offered at this location"}
                            </p>
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`welcome-location-${offer.id}-${summary.location.id}`} className="text-xs text-gray-500">
                              Price here ({locationCurrency.toUpperCase()})
                            </Label>
                            <Input
                              id={`welcome-location-${offer.id}-${summary.location.id}`}
                              type="number"
                              min={0}
                              step="0.01"
                              value={moneyInputValue(entry?.locationFixedPrice)}
                              placeholder="Same as everywhere"
                              disabled={disabled || !entry}
                              onChange={(event) => {
                                const fixedPrice = parseMoneyInput(event.target.value)
                                if (fixedPrice !== undefined) {
                                  edit({ kind: "locationPrice", location: summary.location, offerId: offer.id, fixedPrice })
                                }
                              }}
                            />
                          </div>
                          <p className="text-sm text-gray-500">Who can buy: {whoCanBuy}</p>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
        </>
      )}

      <p className="text-sm text-gray-500">
        To switch the welcome offer on or off, or add another, use the{" "}
        <Link href="/studio/booking-flow" className="font-medium text-gray-900 underline">Booking flow</Link> page.
      </p>
    </div>
  )
}
