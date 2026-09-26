import {
  parseStudioBookingFlowConfig,
  resolveClassBookingFlowForLocation,
  type BookingFlowIntroOffer,
  type BookingFlowLocationOverride,
  type StudioBookingFlowConfig,
  type StudioNormalBookingFlow,
} from "./booking-flow-config"

// Marketing > Offers > Welcome offer: the studio's intro offer (bookingFlowConfig.normal.introOffers,
// with per-location prices in locationOverrides), edited in place. The rules match the Booking flow
// editor exactly, so both pages read and write the same settings.

export type WelcomeOfferLocation = { id: string; name: string; currency: string }

export type WelcomeOfferEdit =
  | { kind: "offer"; offerId: string; patch: Partial<Pick<BookingFlowIntroOffer, "label" | "description" | "packSize" | "fixedPrice" | "expiresAfterDays">> }
  | { kind: "locationPrice"; location: Pick<WelcomeOfferLocation, "id" | "name">; offerId: string; fixedPrice: number | null }

export function moneyInputValue(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : ""
}

/** Blank means "no fixed price" (null); anything unusable is undefined so the field keeps its value. */
export function parseMoneyInput(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed < 0) return undefined
  return Math.round(parsed * 100) / 100
}

export function parseOptionalDaysInput(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined
  return Math.round(parsed)
}

function matchesLocation(override: BookingFlowLocationOverride, location: Pick<WelcomeOfferLocation, "id" | "name">) {
  return (override.locationId && override.locationId === location.id) || (!override.locationId && override.locationName === location.name)
}

export function findLocationOverride(normal: StudioNormalBookingFlow, location: Pick<WelcomeOfferLocation, "id" | "name">) {
  return normal.locationOverrides?.find((override) => matchesLocation(override, location)) || null
}

function setLocationOverride(
  normal: StudioNormalBookingFlow,
  location: Pick<WelcomeOfferLocation, "id" | "name">,
  updater: (override: BookingFlowLocationOverride) => BookingFlowLocationOverride
): StudioNormalBookingFlow {
  const existing = findLocationOverride(normal, location)
  // A location's first override starts as a copy of the studio's options, as in the Booking flow editor.
  const base: BookingFlowLocationOverride = existing || {
    locationId: location.id,
    locationName: location.name,
    enabledModes: normal.enabledModes,
    defaultMode: normal.defaultMode,
    defaultSelection: normal.defaultSelection,
    introOffers: normal.introOffers,
    singleOffers: normal.singleOffers,
    subscriptionOffers: normal.subscriptionOffers,
    packOffers: normal.packOffers,
  }
  const next = updater({ ...base, locationId: location.id, locationName: location.name })
  return {
    ...normal,
    locationOverrides: [
      ...(normal.locationOverrides || []).filter((override) =>
        override.locationId ? override.locationId !== location.id : override.locationName !== location.name
      ),
      next,
    ],
  }
}

export function applyWelcomeOfferEdit(config: unknown, edit: WelcomeOfferEdit): StudioBookingFlowConfig {
  const parsed = parseStudioBookingFlowConfig(config)
  const normal = parsed.normal
  if (!normal.introOffers.some((offer) => offer.id === edit.offerId)) return parsed
  // Not parsed again here: a half-typed name stays as typed. The server parses on save.
  if (edit.kind === "offer") {
    return {
      ...parsed,
      normal: {
        ...normal,
        introOffers: normal.introOffers.map((offer) => (offer.id === edit.offerId ? { ...offer, ...edit.patch } : offer)),
      },
    }
  }
  return {
    ...parsed,
    normal: setLocationOverride(normal, edit.location, (override) => ({
      ...override,
      introOffers: normal.introOffers.map((baseOffer) => {
        const entry = override.introOffers?.find((existing) => existing.id === baseOffer.id) || baseOffer
        return entry.id === edit.offerId ? { ...entry, fixedPrice: edit.fixedPrice } : entry
      }),
    })),
  }
}

/** Replays edits made on the page onto the latest saved settings, so nothing else saved meanwhile is lost. */
export function applyWelcomeOfferEdits(config: unknown, edits: WelcomeOfferEdit[]) {
  return edits.reduce<StudioBookingFlowConfig>((current, edit) => applyWelcomeOfferEdit(current, edit), parseStudioBookingFlowConfig(config))
}

export type WelcomeOfferLocationSummary = {
  location: WelcomeOfferLocation
  onSale: boolean
  offers: Array<{
    id: string
    label: string
    packSize: number
    expiresAfterDays: number | null
    fixedPrice: number | null
    discountPercent: number
    // The price the location sets itself, if any (blank means it uses the studio price).
    locationFixedPrice: number | null
  }>
}

/** What each location sells as its welcome offer: included classes, price, and whether it's on sale there. */
export function summarizeWelcomeOffers(config: unknown, locations: WelcomeOfferLocation[]): WelcomeOfferLocationSummary[] {
  const parsed = parseStudioBookingFlowConfig(config)
  return locations.map((location) => {
    const flow = resolveClassBookingFlowForLocation({ studioConfig: parsed, locationId: location.id, locationName: location.name })
    const override = findLocationOverride(parsed.normal, location)
    return {
      location,
      onSale: flow.enabledModes.includes("intro") && flow.introOffers.length > 0,
      offers: flow.introOffers.map((offer) => ({
        id: offer.id,
        label: offer.label,
        packSize: offer.packSize,
        expiresAfterDays: offer.expiresAfterDays ?? null,
        fixedPrice: offer.fixedPrice ?? null,
        discountPercent: offer.discountPercent,
        locationFixedPrice: override?.introOffers?.find((entry) => entry.id === offer.id)?.fixedPrice ?? null,
      })),
    }
  })
}
