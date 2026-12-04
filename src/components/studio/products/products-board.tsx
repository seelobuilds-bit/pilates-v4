"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { Check, ChevronDown, Copy, Loader2, Plus, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  parseStudioBookingFlowConfig,
  type BookingFlowMode,
  type BookingFlowPackOffer,
  type BookingFlowSingleOffer,
  type BookingFlowSubscriptionOffer,
  type StudioBookingFlowConfig,
  type StudioNormalBookingFlow,
} from "@/lib/booking-flow-config"
import * as editing from "@/lib/booking-flow-editing"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { buildProductBuyPath, buildVideoPlansPath } from "@/lib/product-links"
import {
  PRODUCT_KINDS,
  buildProductRows,
  buildVideoPlanRows,
  productKindOnSale,
  type ProductLocation,
  type ProductRow,
  type VideoPlanRow,
} from "@/lib/products-overview"
import { formatCurrency } from "@/lib/utils"
import { moneyInputValue, parseMoneyInput, parseOptionalDaysInput } from "@/lib/welcome-offer-config"
import { MoreOptions } from "@/components/studio/offers/more-options"

// Products (balance push, 29 Nov 2026): every membership, class pack, single class and video plan a
// studio sells on one page, each with its price, whether it's on sale, and a link to copy. A row
// opens to change the product; its location prices sit inside it. This page saves the same settings
// the Booking flow page always did (StudioAppConfig.bookingFlowConfig), through the same helpers.

type Message = { type: "success" | "error"; text: string }

function CopyLinkButton({ url, label = "Copy link", disabled, title }: { url: string; label?: string; disabled?: boolean; title?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled}
      title={title}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(url)
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1600)
        } catch {
          window.prompt("Copy this link", url)
        }
      }}
    >
      {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
      {copied ? "Copied" : label}
    </Button>
  )
}

function MoneyBox(props: { id: string; value: number | null | undefined; placeholder: string; disabled?: boolean; onChange: (value: number | null) => void }) {
  return (
    <Input
      id={props.id}
      type="number"
      min={0}
      step="0.01"
      value={moneyInputValue(props.value)}
      placeholder={props.placeholder}
      disabled={props.disabled}
      onChange={(event) => {
        const parsed = parseMoneyInput(event.target.value)
        if (parsed !== undefined) props.onChange(parsed)
      }}
    />
  )
}

export function ProductsBoard() {
  const { data: session } = useSession()
  const readOnly = session?.user?.isDemoSession === true
  const [config, setConfig] = useState<StudioBookingFlowConfig | null>(null)
  const [version, setVersion] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [subdomain, setSubdomain] = useState("")
  const [currency, setCurrency] = useState("eur")
  const [locations, setLocations] = useState<ProductLocation[]>([])
  const [classPrices, setClassPrices] = useState<number[]>([])
  const [videoPlans, setVideoPlans] = useState<VideoPlanRow[] | null>(null)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [newKeys, setNewKeys] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<Message | null>(null)
  const [origin, setOrigin] = useState("")
  const [savedCount, setSavedCount] = useState(0)

  useEffect(() => {
    setOrigin(window.location.origin)
    let active = true
    async function load() {
      try {
        const settingsRes = await fetch("/api/studio/settings", { cache: "no-store" })
        if (!settingsRes.ok) throw new Error()
        const settings = await settingsRes.json()
        const studioCurrency = String(settings.stripeCurrency || "eur").toLowerCase()
        const [locationsRes, routesRes, classTypesRes, plansRes] = await Promise.all([
          fetch("/api/studio/locations", { cache: "no-store" }),
          fetch("/api/studio/payment-providers/routes", { cache: "no-store" }),
          fetch("/api/studio/class-types", { cache: "no-store" }),
          fetch("/api/vault/subscription", { cache: "no-store" }),
        ])
        const locationsData = locationsRes.ok ? await locationsRes.json().catch(() => []) : []
        const routesData = routesRes.ok ? await routesRes.json().catch(() => null) : null
        const classTypesData = classTypesRes.ok ? await classTypesRes.json().catch(() => []) : []
        const plansData = plansRes.ok ? await plansRes.json().catch(() => null) : null
        // Each location charges in its active card route's currency, as on the old Booking flow page.
        const currencyByLocation = new Map<string, string>()
        for (const route of Array.isArray(routesData?.routes) ? routesData.routes : []) {
          if (route?.locationId && route?.currency && route.purpose === "ON_SESSION" && route.status === "ACTIVE") {
            currencyByLocation.set(String(route.locationId), String(route.currency).toLowerCase())
          }
        }
        if (!active) return
        setSubdomain(String(settings.subdomain || ""))
        setCurrency(studioCurrency)
        setConfig(parseStudioBookingFlowConfig(settings.appConfig?.bookingFlowConfig))
        setVersion(typeof settings.bookingFlowConfigVersion === "string" ? settings.bookingFlowConfigVersion : null)
        setLocations(
          (Array.isArray(locationsData) ? locationsData : [])
            .filter((location) => location?.isActive !== false)
            .map((location) => ({
              id: String(location.id),
              name: String(location.name || "Location"),
              currency: currencyByLocation.get(String(location.id)) || studioCurrency,
            }))
        )
        setClassPrices(
          (Array.isArray(classTypesData) ? classTypesData : [])
            // Events are sold at their own price, never through these products.
            .filter((classType) => classType?.isActive !== false && !classEventSettingsFromConfig(classType?.bookingFlowConfig).isEvent)
            .map((classType) => Number(classType.price))
            .filter((price) => Number.isFinite(price) && price >= 0)
        )
        setVideoPlans(
          Array.isArray(plansData?.plans)
            ? buildVideoPlanRows({ plans: plansData.plans, fallbackCurrency: plansData.currency || studioCurrency, format: formatCurrency })
            : null
        )
      } catch {
        if (active) setMessage({ type: "error", text: "Your products could not be loaded. Please refresh the page." })
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [])

  const rows = useMemo(
    () => (config ? buildProductRows({ config, locations, classPrices, studioCurrency: currency, format: formatCurrency }) : null),
    [config, locations, classPrices, currency]
  )
  const disabled = readOnly || saving

  function change(updater: (normal: StudioNormalBookingFlow) => StudioNormalBookingFlow) {
    setMessage(null)
    setDirty(true)
    setConfig((current) => (current ? { ...current, normal: updater(current.normal) } : current))
  }

  async function save() {
    if (!config || readOnly) return
    setSaving(true)
    setMessage(null)
    try {
      const response = await fetch("/api/studio/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appConfig: { bookingFlowConfig: config, bookingFlowConfigVersion: version } }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        // BOOKING_FLOW_CHANGED: saved in another window since this page opened. Nothing was overwritten.
        setMessage({
          type: "error",
          text:
            data?.code === "BOOKING_FLOW_CHANGED"
              ? "These settings were changed in another window since you opened this page, so nothing was saved. Refresh the page and make your change again."
              : data?.error || "Your products could not be saved. Please try again.",
        })
        return
      }
      setConfig(parseStudioBookingFlowConfig(data?.appConfig?.bookingFlowConfig ?? config))
      setVersion(typeof data?.bookingFlowConfigVersion === "string" ? data.bookingFlowConfigVersion : version)
      setDirty(false)
      setNewKeys([])
      setSavedCount((count) => count + 1)
      setMessage({ type: "success", text: "Products saved." })
    } catch {
      setMessage({ type: "error", text: "Your products could not be saved. Please try again." })
    } finally {
      setSaving(false)
    }
  }

  function add(mode: BookingFlowMode) {
    const id = editing.createOfferId(mode === "recurring" ? "subscription" : mode)
    change((normal) =>
      mode === "recurring"
        ? editing.addSubscriptionOffer(normal, id)
        : mode === "pack"
          ? editing.addPackOffer(normal, id)
          : mode === "single"
            ? editing.addSingleOffer(normal, id)
            : editing.addIntroOffer(normal, id)
    )
    setNewKeys((current) => [...current, `${mode}:${id}`])
    setOpenKey(`${mode}:${id}`)
  }

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
      </div>
    )
  }
  if (!config || !rows) {
    return <p className="p-6 text-sm text-red-600">{message?.text || "Your products could not be loaded."}</p>
  }

  const linksWork = config.normal.buyCreditsOnlyEnabled !== false
  const bookingUrl = subdomain ? `${origin}/${encodeURIComponent(subdomain)}/book` : ""

  return (
    <div className="min-h-screen max-w-6xl space-y-8 px-3 pb-16 pt-4 sm:px-4 sm:pt-5 lg:p-8 lg:pb-16" data-testid="products-board">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Products</h1>
          <p className="mt-1 text-gray-500">Everything you sell. Open one to change it, or copy its link to share.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {message ? (
            <span className={`max-w-sm text-sm ${message.type === "success" ? "text-emerald-600" : "text-red-600"}`} data-testid="products-message">{message.text}</span>
          ) : dirty ? (
            <span className="text-sm text-amber-700">You have changes that aren&apos;t saved yet.</span>
          ) : null}
          <Button type="button" onClick={() => void save()} disabled={disabled || !dirty} data-testid="products-save">
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save changes
          </Button>
        </div>
      </div>

      {!linksWork ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Product links open your normal booking page for now, because &quot;Buy without picking a class&quot; is switched off.{" "}
          <Link href="/studio/booking-flow" className="font-medium underline">Switch it on in Booking page</Link> to make each link open its product.
        </p>
      ) : null}

      {PRODUCT_KINDS.map((kind) => {
        const kindRows = rows[kind.mode]
        const onSale = productKindOnSale(config, locations, kind.mode)
        const isWelcome = kind.mode === "intro"
        const lastKindOnSale = onSale && config.normal.enabledModes.length <= 1
        return (
          <section key={kind.mode} className="space-y-3" data-testid={`products-kind-${kind.mode}`}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-gray-900">{kind.title}</h2>
                  <Badge variant={onSale ? "default" : "outline"}>{onSale ? "On sale" : "Not on sale"}</Badge>
                </div>
                <p className="mt-1 text-sm text-gray-500">{kind.blurb}</p>
              </div>
              {isWelcome ? (
                <Button asChild variant="outline" size="sm">
                  <Link href="/studio/offers?section=welcome">Set up in Offers</Link>
                </Button>
              ) : (
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <Switch
                      checked={onSale}
                      disabled={disabled || lastKindOnSale}
                      aria-label={`${kind.title} on sale`}
                      data-testid={`products-on-sale-${kind.mode}`}
                      onCheckedChange={(checked) => change((normal) => editing.toggleMode(normal, kind.mode, checked))}
                    />
                    On sale
                  </label>
                  <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => add(kind.mode)} data-testid={`products-add-${kind.mode}`}>
                    <Plus className="mr-2 h-4 w-4" />{kind.addLabel}
                  </Button>
                </div>
              )}
            </div>

            <Card className="border-0 shadow-sm">
              <CardContent className="divide-y divide-gray-100 p-0">
                {kindRows.length === 0 ? <p className="p-5 text-sm text-gray-500">Nothing here yet.</p> : null}
                {kindRows.map((row) => {
                  const open = openKey === row.key
                  const unsaved = newKeys.includes(row.key)
                  const url = subdomain ? origin + buildProductBuyPath({ subdomain, mode: row.mode, offerId: row.id }) : ""
                  const editable = !isWelcome && !row.onlyAtLocations
                  return (
                    <div key={row.key} data-testid={`product-row-${row.key}`}>
                      <div className="flex flex-col gap-3 p-5 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-gray-900">{row.name}</p>
                            {onSale && !row.onSale ? <Badge variant="outline">Not on sale</Badge> : null}
                            {row.pickedFirst ? <Badge variant="outline">Picked first at checkout</Badge> : null}
                            {row.onlyAtLocations ? <Badge variant="outline">Only at {row.onlyAtLocations.join(", ")}</Badge> : null}
                            {unsaved ? <Badge variant="outline">New, not saved yet</Badge> : null}
                          </div>
                          <p className="mt-1 text-sm text-gray-500">{row.detail}</p>
                          <p className="mt-1 text-sm font-medium text-gray-900" data-testid={`product-price-${row.key}`}>{row.priceSummary}</p>
                          {row.priceSummary.includes(" to ") && editable ? (
                            <p className="text-xs text-gray-500">Its price follows the class. Open it to set a fixed price.</p>
                          ) : null}
                          {row.notSoldAt.length > 0 ? <p className="text-xs text-gray-500">Not sold at {row.notSoldAt.join(", ")}</p> : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <CopyLinkButton
                            url={url}
                            disabled={!url || unsaved}
                            title={unsaved ? "Save your changes first, then copy the link" : undefined}
                          />
                          {editable ? (
                            <Button type="button" variant="outline" size="sm" onClick={() => setOpenKey(open ? null : row.key)} aria-expanded={open} data-testid={`product-edit-${row.key}`}>
                              {open ? "Close" : "Edit"}
                              <ChevronDown className={`ml-2 h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {row.onlyAtLocations ? (
                        <p className="px-5 pb-5 text-xs text-gray-500">
                          This one is left over in that location&apos;s own saved prices and is still on sale there. It can&apos;t be changed here yet; ask us if you&apos;d like it removed.
                        </p>
                      ) : null}
                      {open && editable ? (
                        <ProductEditor
                          row={row}
                          normal={config.normal}
                          locations={locations}
                          currency={currency}
                          origin={origin}
                          subdomain={subdomain}
                          disabled={disabled}
                          unsaved={unsaved}
                          canRemove={kindRows.filter((entry) => !entry.onlyAtLocations).length > 1}
                          dirty={dirty}
                          savedCount={savedCount}
                          change={change}
                          onRemoved={() => setOpenKey(null)}
                        />
                      ) : null}
                    </div>
                  )
                })}
              </CardContent>
            </Card>
          </section>
        )
      })}

      {videoPlans && videoPlans.length > 0 ? (
        <section className="space-y-3" data-testid="products-kind-video">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Video subscriptions</h2>
              <p className="mt-1 text-sm text-gray-500">Monthly or yearly access to your video library.</p>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/studio/vault">Change in Vault</Link>
            </Button>
          </div>
          <Card className="border-0 shadow-sm">
            <CardContent className="divide-y divide-gray-100 p-0">
              {videoPlans.map((plan) => (
                <div key={plan.id} className="flex flex-col gap-3 p-5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-gray-900">{plan.name}</p>
                      <Badge variant={plan.active ? "default" : "outline"}>{plan.active ? "On sale" : "Not on sale"}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-gray-500">{plan.subscribers} subscriber{plan.subscribers === 1 ? "" : "s"}</p>
                    <p className="mt-1 text-sm font-medium text-gray-900">{plan.priceSummary}</p>
                  </div>
                  <CopyLinkButton url={subdomain ? origin + buildVideoPlansPath(subdomain) : ""} disabled={!subdomain} />
                </div>
              ))}
            </CardContent>
          </Card>
        </section>
      ) : null}

      <p className="text-sm text-gray-500">
        Your whole booking page is at{" "}
        {bookingUrl ? <a href={bookingUrl} target="_blank" rel="noreferrer" className="font-medium text-gray-900 underline">{bookingUrl.replace(/^https?:\/\//, "")}</a> : "your booking link"}.
        Discounts, special offers and gift vouchers are in{" "}
        <Link href="/studio/offers" className="font-medium text-gray-900 underline">Offers</Link>; how booking works is in{" "}
        <Link href="/studio/booking-flow" className="font-medium text-gray-900 underline">Booking page</Link>.
      </p>
    </div>
  )
}

function ProductEditor({
  row,
  normal,
  locations,
  currency,
  origin,
  subdomain,
  disabled,
  unsaved,
  canRemove,
  dirty,
  savedCount,
  change,
  onRemoved,
}: {
  row: ProductRow
  normal: StudioNormalBookingFlow
  locations: ProductLocation[]
  currency: string
  origin: string
  subdomain: string
  disabled: boolean
  unsaved: boolean
  canRemove: boolean
  dirty: boolean
  savedCount: number
  change: (updater: (normal: StudioNormalBookingFlow) => StudioNormalBookingFlow) => void
  onRemoved: () => void
}) {
  const id = row.id
  const single = row.mode === "single" ? normal.singleOffers.find((offer) => offer.id === id) : null
  const plan = row.mode === "recurring" ? normal.subscriptionOffers.find((offer) => offer.id === id) : null
  const pack = row.mode === "pack" ? normal.packOffers.find((offer) => offer.id === id) : null
  const offer = single || plan || pack
  if (!offer) return null

  const patchSingle = (patch: Partial<BookingFlowSingleOffer>) => change((current) => editing.updateSingleOffer(current, id, patch))
  const patchPlan = (patch: Partial<BookingFlowSubscriptionOffer>) => change((current) => editing.updateSubscriptionOffer(current, id, patch))
  const patchPack = (patch: Partial<BookingFlowPackOffer>) => change((current) => editing.updatePackOffer(current, id, patch))
  const rename = (label: string) => (single ? patchSingle({ label }) : plan ? patchPlan({ label }) : patchPack({ label }))
  const describe = (description: string) => (single ? patchSingle({ description }) : plan ? patchPlan({ description }) : patchPack({ description }))

  // What a location has typed as its own price (blank = the price above).
  const locationPrice = (location: ProductLocation) => {
    const override = editing.getLocationOverride(normal, location)
    const list = single ? override?.singleOffers : plan ? override?.subscriptionOffers : override?.packOffers
    const entry = list?.find((candidate) => candidate.id === id)
    if (!entry) return null
    if (single) return (entry as BookingFlowSingleOffer).pricingMode === "fixedPrice" ? entry.fixedPrice ?? null : null
    return entry.fixedPrice ?? null
  }
  const setLocationPrice = (location: ProductLocation, fixedPrice: number | null) =>
    change((current) =>
      single
        ? editing.setLocationSinglePrice(current, location, id, fixedPrice)
        : plan
          ? editing.setLocationSubscriptionPrice(current, location, id, fixedPrice)
          : editing.setLocationPackPrice(current, location, id, fixedPrice)
    )

  const discountInUse = single ? single.pricingMode === "discountPercent" : (plan || pack)?.fixedPrice == null && ((plan || pack)?.discountPercent || 0) > 0
  const field = (name: string) => `product-${row.key}-${name}`

  return (
    <div className="space-y-5 border-t border-gray-100 bg-gray-50/60 p-5" data-testid={`product-editor-${row.key}`}>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="space-y-2 xl:col-span-2">
          <Label htmlFor={field("name")}>Name</Label>
          <Input id={field("name")} value={offer.label} disabled={disabled} onChange={(event) => rename(event.target.value)} />
        </div>

        {pack ? (
          <>
            <div className="space-y-2">
              <Label htmlFor={field("classes")}>Classes included</Label>
              <Input id={field("classes")} type="number" min={1} max={100} step="1" value={pack.packSize} disabled={disabled} onChange={(event) => patchPack({ packSize: Number(event.target.value || 1) })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor={field("days")}>Use within (days)</Label>
              <Input
                id={field("days")}
                type="number"
                min={1}
                step="1"
                value={pack.expiresAfterDays ? String(pack.expiresAfterDays) : ""}
                placeholder="No time limit"
                disabled={disabled}
                onChange={(event) => {
                  const expiresAfterDays = parseOptionalDaysInput(event.target.value)
                  if (expiresAfterDays !== undefined) patchPack({ expiresAfterDays })
                }}
              />
            </div>
          </>
        ) : null}

        {plan ? (
          <>
            <div className="space-y-2">
              <Label htmlFor={field("credits")}>Classes each time it renews</Label>
              <Input id={field("credits")} type="number" min={1} max={1000} step="1" value={plan.creditsPerInterval} disabled={disabled} onChange={(event) => patchPlan({ creditsPerInterval: Number(event.target.value || 1) })} />
            </div>
            <div className="space-y-2">
              <Label>Renews every</Label>
              <div className="flex gap-2">
                <Input aria-label="How many weeks or months" type="number" min={1} max={12} step="1" className="w-20" value={plan.intervalCount} disabled={disabled} onChange={(event) => patchPlan({ intervalCount: Number(event.target.value || 1) })} />
                <Select value={plan.billingInterval} onValueChange={(billingInterval) => patchPlan({ billingInterval: billingInterval as BookingFlowSubscriptionOffer["billingInterval"] })} disabled={disabled}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="week">{plan.intervalCount === 1 ? "week" : "weeks"}</SelectItem>
                    <SelectItem value="month">{plan.intervalCount === 1 ? "month" : "months"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </>
        ) : null}

        {single ? (
          <div className="space-y-2 xl:col-span-2">
            <Label>Price</Label>
            <Select value={single.pricingMode} onValueChange={(pricingMode) => patchSingle({ pricingMode: pricingMode as BookingFlowSingleOffer["pricingMode"] })} disabled={disabled}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="classPrice">Each class&apos;s own price</SelectItem>
                <SelectItem value="fixedPrice">One fixed price</SelectItem>
                <SelectItem value="discountPercent">A % off each class&apos;s price</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {single && single.pricingMode === "fixedPrice" ? (
          <div className="space-y-2">
            <Label htmlFor={field("price")}>Price ({currency.toUpperCase()})</Label>
            <MoneyBox id={field("price")} value={single.fixedPrice} placeholder="0.00" disabled={disabled} onChange={(fixedPrice) => patchSingle({ fixedPrice })} />
          </div>
        ) : null}
        {single && single.pricingMode === "discountPercent" ? (
          <div className="space-y-2">
            <Label htmlFor={field("percent")}>% off</Label>
            <Input id={field("percent")} type="number" min={0} max={100} step="0.5" value={single.discountPercent ?? 0} disabled={disabled} onChange={(event) => patchSingle({ discountPercent: Number(event.target.value || 0) })} />
          </div>
        ) : null}

        {plan || pack ? (
          <div className="space-y-2">
            <Label htmlFor={field("price")}>Price ({currency.toUpperCase()})</Label>
            <MoneyBox
              id={field("price")}
              value={(plan || pack)?.fixedPrice}
              placeholder={((plan || pack)?.discountPercent || 0) > 0 ? `${(plan || pack)?.discountPercent}% off` : "Follows the class price"}
              disabled={disabled}
              onChange={(fixedPrice) => (plan ? patchPlan({ fixedPrice }) : patchPack({ fixedPrice }))}
            />
          </div>
        ) : null}
      </div>

      {locations.length > 1 || locations.some((location) => locationPrice(location) !== null) ? (
        <div className="space-y-2">
          <p className="text-sm font-medium text-gray-900">Price at each location</p>
          <p className="text-xs text-gray-500">Leave a box empty to charge the price above there. Each price is in that location&apos;s currency.</p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {locations.map((location) => (
              <div key={location.id} className="space-y-1">
                <Label htmlFor={field(`location-${location.id}`)} className="text-xs text-gray-600">
                  {location.name} ({location.currency.toUpperCase()})
                </Label>
                <MoneyBox
                  id={field(`location-${location.id}`)}
                  value={locationPrice(location)}
                  placeholder="Same as above"
                  disabled={disabled}
                  onChange={(fixedPrice) => setLocationPrice(location, fixedPrice)}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {plan && !unsaved ? <MembersAlreadyOn offerId={id} dirty={dirty} savedCount={savedCount} disabled={disabled} /> : null}

      <MoreOptions
        hint="Description, a % off instead of a fixed price, picked first at checkout, links for each location, remove"
        startOpen={Boolean(discountInUse && !single)}
        testId={`product-more-${row.key}`}
      >
        <div className="space-y-2">
          <Label htmlFor={field("description")}>Description (customers see this)</Label>
          <Input id={field("description")} value={offer.description} disabled={disabled} onChange={(event) => describe(event.target.value)} />
        </div>

        {plan || pack ? (
          <div className="max-w-xs space-y-2">
            <Label htmlFor={field("percent")}>% off the class price</Label>
            <Input
              id={field("percent")}
              type="number"
              min={0}
              max={100}
              step="0.5"
              value={(plan || pack)?.discountPercent ?? 0}
              disabled={disabled}
              onChange={(event) => (plan ? patchPlan({ discountPercent: Number(event.target.value || 0) }) : patchPack({ discountPercent: Number(event.target.value || 0) }))}
            />
            <p className="text-xs text-gray-500">Only used where no price is typed: the product then costs the class price{pack ? " × the classes included" : ""}, less this.</p>
          </div>
        ) : null}

        {pack ? (
          <label className="flex items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4">
            <span>
              <span className="block text-sm font-medium text-gray-900">Customers can set it to refill by itself</span>
              <span className="block text-xs text-gray-500">When the pack runs out, it&apos;s bought again automatically if the customer chose that.</span>
            </span>
            <Switch checked={pack.autoRenewEnabled} disabled={disabled} onCheckedChange={(autoRenewEnabled) => patchPack({ autoRenewEnabled })} />
          </label>
        ) : null}

        {locations.length > 1 && subdomain ? (
          <div className="space-y-2">
            <p className="text-sm font-medium text-gray-900">A link for one location</p>
            <div className="flex flex-wrap gap-2">
              {locations.map((location) => (
                <CopyLinkButton
                  key={location.id}
                  label={location.name}
                  url={origin + buildProductBuyPath({ subdomain, mode: row.mode, offerId: id, locationId: location.id })}
                  disabled={unsaved}
                />
              ))}
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" disabled={disabled || row.pickedFirst} onClick={() => change((current) => editing.setDefaultSelection(current, row.mode, id))}>
            {row.pickedFirst ? "Picked first at checkout" : "Pick this first at checkout"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="text-red-600 hover:text-red-700"
            disabled={disabled || !canRemove}
            title={canRemove ? undefined : "This is the last one of its kind. Switch the group off instead."}
            onClick={() => {
              change((current) => editing.removeOfferEverywhere(current, row.mode, id))
              onRemoved()
            }}
          >
            <Trash2 className="mr-2 h-4 w-4" />Remove
          </Button>
        </div>
        <p className="text-xs text-gray-500">
          &quot;Picked first&quot; is the option already selected when a customer reaches checkout. Removing a product stops new sales{plan ? "; if members are on this membership, ask us before removing it" : " and people who already bought it keep their classes"}.
        </p>
      </MoreOptions>
    </div>
  )
}

type MembershipPriceLocation = {
  locationId: string
  locationName: string
  currency: string
  price: number | null
  paysMore: Array<{ name: string; price: number }>
  renewingNow: number
  paysLess: number
  samePrice: number
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`
}

// Members already on a membership keep the price they joined at. When the owner lowers the
// price, this lists who still pays more and moves them down on purpose (from their next
// renewal). Raising a price never touches them, so they stay on their old price.
function MembersAlreadyOn({ offerId, dirty, savedCount, disabled }: { offerId: string; dirty: boolean; savedCount: number; disabled: boolean }) {
  const [locations, setLocations] = useState<MembershipPriceLocation[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, Message>>({})
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    let active = true
    setLoadError(false)
    fetch(`/api/studio/products/membership-prices?offerId=${encodeURIComponent(offerId)}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (active) setLocations(Array.isArray(data?.locations) ? data.locations : [])
      })
      .catch(() => {
        if (active) setLoadError(true)
      })
    return () => {
      active = false
    }
  }, [offerId, savedCount, reloadCount])

  async function move(location: MembershipPriceLocation) {
    if (location.price === null) return
    setMoving(location.locationId)
    try {
      const response = await fetch("/api/studio/products/membership-prices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offerId, locationId: location.locationId, expectedPrice: location.price }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setNotes((current) => ({ ...current, [location.locationId]: { type: "error", text: data?.error || "Members could not be moved. Please try again." } }))
        return
      }
      const price = formatCurrency(location.price, location.currency, "en-IE")
      const moved = Number(data?.moved || 0)
      const later = Number(data?.skippedRenewingNow || 0)
      setNotes((current) => ({
        ...current,
        [location.locationId]: {
          type: "success",
          text:
            `Done. ${plural(moved, "member now pays", "members now pay")} ${price} from their next renewal.` +
            (later > 0 ? ` ${plural(later, "member was", "members were")} renewing at that moment; try again in an hour for them.` : ""),
        },
      }))
      setConfirming(null)
      setReloadCount((count) => count + 1)
    } catch {
      setNotes((current) => ({ ...current, [location.locationId]: { type: "error", text: "Members could not be moved. Please try again." } }))
    } finally {
      setMoving(null)
    }
  }

  const shown = (locations || []).filter((location) => location.price !== null)
  const anyone = shown.some((location) => location.paysMore.length + location.renewingNow + location.paysLess + location.samePrice > 0)

  return (
    <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4" data-testid={`membership-members-${offerId}`}>
      <div>
        <p className="text-sm font-medium text-gray-900">Members already on this membership</p>
        <p className="text-xs text-gray-500">
          They keep the price they joined at. Raise the price and they stay on their old one. Lower it and you can move them down here.
        </p>
      </div>
      {dirty ? (
        <p className="text-sm text-amber-700">Save your changes first, then you&apos;ll see who is on the new price.</p>
      ) : loadError ? (
        <p className="text-sm text-red-600">Members could not be loaded. Refresh the page to try again.</p>
      ) : locations === null ? (
        <p className="text-sm text-gray-500">Loading members...</p>
      ) : !anyone ? (
        <p className="text-sm text-gray-500">No one is on this membership yet.</p>
      ) : (
        shown.map((location) => {
          const price = formatCurrency(location.price as number, location.currency, "en-IE")
          const count = location.paysMore.length
          const note = notes[location.locationId]
          const total = count + location.renewingNow + location.paysLess + location.samePrice
          if (total === 0 && !note) return null
          return (
            <div key={location.locationId} className="space-y-2 border-t border-gray-100 pt-3 first:border-t-0 first:pt-0" data-testid={`membership-members-${offerId}-${location.locationId}`}>
              <p className="text-sm font-medium text-gray-900">{location.locationName}: today&apos;s price {price}</p>
              {count > 0 ? (
                <p className="text-sm text-gray-700">
                  {plural(count, "member pays", "members pay")} more:{" "}
                  {location.paysMore.map((member) => `${member.name} (${formatCurrency(member.price, location.currency, "en-IE")})`).join(", ")}.
                </p>
              ) : null}
              {location.samePrice > 0 ? <p className="text-sm text-gray-500">{plural(location.samePrice, "member pays", "members pay")} {price}.</p> : null}
              {location.paysLess > 0 ? <p className="text-sm text-gray-500">{plural(location.paysLess, "member pays", "members pay")} less and keeps their price.</p> : null}
              {location.renewingNow > 0 ? (
                <p className="text-sm text-gray-500">{plural(location.renewingNow, "member is", "members are")} renewing right now; check back in an hour.</p>
              ) : null}
              {count > 0 && confirming !== location.locationId ? (
                <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setConfirming(location.locationId)} data-testid={`membership-move-${offerId}-${location.locationId}`}>
                  Move {count === 1 ? "them" : `all ${count}`} to {price}
                </Button>
              ) : null}
              {count > 0 && confirming === location.locationId ? (
                <div className="space-y-2 rounded-lg bg-gray-50 p-3">
                  <p className="text-sm text-gray-900">
                    Move {plural(count, "member", "members")} to {price}? It starts at their next renewal. Nothing is charged or refunded now, and a note goes on each member&apos;s profile.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" disabled={disabled || moving !== null} onClick={() => void move(location)} data-testid={`membership-move-confirm-${offerId}-${location.locationId}`}>
                      {moving === location.locationId ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                      Yes, move them
                    </Button>
                    <Button type="button" size="sm" variant="ghost" disabled={moving !== null} onClick={() => setConfirming(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
              {note ? <p className={`text-sm ${note.type === "success" ? "text-emerald-600" : "text-red-600"}`}>{note.text}</p> : null}
            </div>
          )
        })
      )}
    </div>
  )
}
