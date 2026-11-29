import {
  calculateBookingFlowPrice,
  getBookingFlowOffers,
  parseStudioBookingFlowConfig,
  resolveClassBookingFlowForLocation,
  type BookingFlowIntroOffer,
  type BookingFlowMode,
  type BookingFlowPackOffer,
  type BookingFlowSingleOffer,
  type BookingFlowSubscriptionOffer,
  type StudioNormalBookingFlow,
} from "./booking-flow-config"

// Products (29 Nov 2026): every membership, class pack, single class and welcome offer a studio
// sells, one row each, with what's in it, what it costs at each location and whether it's on sale.
// Read-only: each row is worked out with the same resolver and price rule the booking page, apps
// and checkout use, so the page can never show a price the checkout wouldn't charge.

export type ProductLocation = { id: string; name: string; currency: string }

export type ProductKindInfo = { mode: BookingFlowMode; title: string; one: string; blurb: string; addLabel: string }

/** The order and names on the Products page. */
export const PRODUCT_KINDS: readonly ProductKindInfo[] = [
  { mode: "recurring", title: "Memberships", one: "membership", blurb: "A set number of classes that renews by itself every week or month.", addLabel: "Add a membership" },
  { mode: "pack", title: "Class packs", one: "class pack", blurb: "A bundle of classes paid for up front.", addLabel: "Add a class pack" },
  { mode: "single", title: "Single classes", one: "single class option", blurb: "Paying for one class at a time.", addLabel: "Add a single class option" },
  { mode: "intro", title: "Welcome offer", one: "welcome offer", blurb: "A starter deal for first-timers.", addLabel: "Add a welcome offer" },
]

type AnyOffer = BookingFlowSingleOffer | BookingFlowSubscriptionOffer | BookingFlowPackOffer | BookingFlowIntroOffer

export type ProductPriceAtLocation = {
  locationId: string | null
  locationName: string | null
  /** "€150.00", "€24.00 to €75.00" (it follows the class price) or null when not sold there. */
  label: string | null
  onSale: boolean
}

export type ProductRow = {
  key: string
  mode: BookingFlowMode
  id: string
  name: string
  /** "10 classes · use within 90 days", "8 classes every month", "One class". */
  detail: string
  prices: ProductPriceAtLocation[]
  /** One line for the row: a single price when every location charges the same, else one per location. */
  priceSummary: string
  /** On sale at one location or more. */
  onSale: boolean
  /** Locations where it isn't on sale, when it is on sale at others. */
  notSoldAt: string[]
  pickedFirst: boolean
  /** Sold at these locations only, from a location's own saved copy; not in the studio's list. */
  onlyAtLocations: string[] | null
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

export function describeProduct(mode: BookingFlowMode, offer: AnyOffer) {
  if (mode === "recurring") {
    const plan = offer as BookingFlowSubscriptionOffer
    const unit = plan.billingInterval === "week" ? "week" : "month"
    const every = plan.intervalCount > 1 ? `every ${plan.intervalCount} ${unit}s` : `every ${unit}`
    return `${plural(plan.creditsPerInterval, "class", "classes")} ${every}`
  }
  if (mode === "pack" || mode === "intro") {
    const pack = offer as BookingFlowPackOffer | BookingFlowIntroOffer
    if ("daysFromFirstClass" in pack && pack.daysFromFirstClass) return `Unlimited classes for ${pack.daysFromFirstClass} days from the first class`
    const days = pack.expiresAfterDays ? ` · use within ${pack.expiresAfterDays} days` : ""
    const refill = mode === "pack" && (pack as BookingFlowPackOffer).autoRenewEnabled ? " · can refill by itself" : ""
    return `${plural(pack.packSize, "class", "classes")}${days}${refill}`
  }
  return "One class"
}

function priceLabel(input: {
  flow: StudioNormalBookingFlow
  mode: BookingFlowMode
  offer: AnyOffer
  classPrices: readonly number[]
  format: (amount: number, currency: string) => string
  currency: string
}) {
  const price = (basePrice: number) =>
    calculateBookingFlowPrice({ basePrice, bookingType: input.mode, flow: input.flow, offerId: input.offer.id })
  // A product with no fixed price follows the price of the class it's bought with.
  const basePrices = input.classPrices.length > 0 ? input.classPrices : [0]
  const amounts = basePrices.map(price)
  const low = Math.min(...amounts)
  const high = Math.max(...amounts)
  if (input.classPrices.length === 0 && typeof (input.offer as { fixedPrice?: number | null }).fixedPrice !== "number") return "Follows the class price"
  return low === high ? input.format(low, input.currency) : `${input.format(low, input.currency)} to ${input.format(high, input.currency)}`
}

/**
 * One row per product, per kind. `classPrices` are the prices of the studio's active, non-event
 * class types (products without a fixed price cost a different amount with each class).
 */
export function buildProductRows(input: {
  config: unknown
  locations: readonly ProductLocation[]
  classPrices: readonly number[]
  studioCurrency: string
  format: (amount: number, currency: string) => string
}): Record<BookingFlowMode, ProductRow[]> {
  const parsed = parseStudioBookingFlowConfig(input.config)
  const normal = parsed.normal
  // A studio with no locations yet is shown as one place.
  const places: Array<ProductLocation | null> = input.locations.length > 0 ? [...input.locations] : [null]
  const flows = places.map((place) => ({
    place,
    flow: place
      ? resolveClassBookingFlowForLocation({ studioConfig: parsed, locationId: place.id, locationName: place.name })
      : normal,
  }))
  const result: Record<BookingFlowMode, ProductRow[]> = { intro: [], single: [], recurring: [], pack: [] }

  for (const mode of ["recurring", "pack", "single", "intro"] as const) {
    const studioOffers = getBookingFlowOffers(normal, mode) as AnyOffer[]
    const studioIds = new Set(studioOffers.map((offer) => offer.id))
    // Products that exist only in one location's saved copy are still on sale there: list them too.
    const locationOnly = new Map<string, { offer: AnyOffer; at: string[] }>()
    for (const { place, flow } of flows) {
      if (!place) continue
      for (const offer of getBookingFlowOffers(flow, mode) as AnyOffer[]) {
        if (studioIds.has(offer.id)) continue
        const entry = locationOnly.get(offer.id) || { offer, at: [] }
        entry.at.push(place.name)
        locationOnly.set(offer.id, entry)
      }
    }
    const all: Array<{ offer: AnyOffer; onlyAt: string[] | null }> = [
      ...studioOffers.map((offer) => ({ offer, onlyAt: null })),
      ...[...locationOnly.values()].map((entry) => ({ offer: entry.offer, onlyAt: entry.at })),
    ]

    for (const { offer, onlyAt } of all) {
      const prices: ProductPriceAtLocation[] = flows.map(({ place, flow }) => {
        const here = (getBookingFlowOffers(flow, mode) as AnyOffer[]).find((entry) => entry.id === offer.id) || null
        const onSale = Boolean(here) && flow.enabledModes.includes(mode)
        return {
          locationId: place?.id ?? null,
          locationName: place?.name ?? null,
          label: here
            ? priceLabel({ flow, mode, offer: here, classPrices: input.classPrices, format: input.format, currency: place?.currency || input.studioCurrency })
            : null,
          onSale,
        }
      })
      const sold = prices.filter((price) => price.onSale)
      const shown = (sold.length > 0 ? sold : prices).filter((price) => price.label)
      const labels = new Set(shown.map((price) => price.label))
      const priceSummary =
        shown.length === 0
          ? "No price"
          : labels.size === 1
            ? (shown[0].label as string)
            : shown.map((price) => `${price.label} ${price.locationName}`).join(" · ")
      result[mode].push({
        key: `${mode}:${offer.id}`,
        mode,
        id: offer.id,
        name: offer.label,
        detail: describeProduct(mode, offer),
        prices,
        priceSummary,
        onSale: sold.length > 0,
        notSoldAt: sold.length > 0 ? prices.filter((price) => !price.onSale && price.locationName).map((price) => price.locationName as string) : [],
        pickedFirst: normal.defaultSelection.mode === mode && normal.defaultSelection.offerId === offer.id,
        onlyAtLocations: onlyAt,
      })
    }
  }
  return result
}

/** Whether a kind of product is on sale anywhere (the switch on each group of the Products page). */
export function productKindOnSale(config: unknown, locations: readonly ProductLocation[], mode: BookingFlowMode) {
  const parsed = parseStudioBookingFlowConfig(config)
  if (locations.length === 0) return parsed.normal.enabledModes.includes(mode)
  return locations.some((place) =>
    resolveClassBookingFlowForLocation({ studioConfig: parsed, locationId: place.id, locationName: place.name }).enabledModes.includes(mode)
  )
}

export type VideoPlanRow = { id: string; name: string; priceSummary: string; active: boolean; subscribers: number }

/** The video library (Vault) plans, as rows for the same page. */
export function buildVideoPlanRows(input: {
  plans: ReadonlyArray<{
    id: string
    name: string
    monthlyPrice: number
    quarterlyPrice?: number | null
    yearlyPrice?: number | null
    currency?: string | null
    isActive: boolean
    audience?: string | null
    _count?: { subscribers?: number } | null
  }>
  fallbackCurrency: string
  format: (amount: number, currency: string) => string
}): VideoPlanRow[] {
  return input.plans
    // Plans for teachers aren't sold to customers.
    .filter((plan) => !plan.audience || plan.audience === "CLIENTS" || plan.audience === "ALL")
    .map((plan) => {
      const currency = (plan.currency || input.fallbackCurrency).toLowerCase()
      const parts = [`${input.format(plan.monthlyPrice, currency)} a month`]
      if (typeof plan.yearlyPrice === "number" && plan.yearlyPrice > 0) parts.push(`${input.format(plan.yearlyPrice, currency)} a year`)
      return { id: plan.id, name: plan.name, priceSummary: parts.join(" · "), active: plan.isActive, subscribers: plan._count?.subscribers || 0 }
    })
}
