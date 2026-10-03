import {
  normalizeIntroOfferEligibility,
  parseStudioBookingFlowConfig,
  resolveClassBookingFlowForLocation,
  type BookingFlowIntroOffer,
  type BookingFlowLocationOverride,
  type IntroOfferEligibility,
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
  // Who may buy it, studio-wide (see IntroOfferEligibility).
  | { kind: "eligibility"; value: IntroOfferEligibility }

export const INTRO_OFFER_ELIGIBILITY_OPTIONS: ReadonlyArray<{ value: IntroOfferEligibility; label: string; description: string }> = [
  {
    value: "not_bought_before",
    label: "Anyone who hasn't bought it before",
    description: "Including people who have already been to a drop-in class or bought a pack. Nobody can buy it twice.",
  },
  {
    value: "new_customers_only",
    label: "Only brand new customers",
    description: "Only before their first booking with you.",
  },
]

export function describeIntroOfferEligibility(value: unknown) {
  return normalizeIntroOfferEligibility(value) === "new_customers_only" ? "brand new customers" : "anyone who hasn't bought it before"
}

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
  // A location's first entry holds only its welcome offer price. Copying every plan (as the Booking
  // flow editor does for its own location prices) would stop later studio-wide changes to packs and
  // memberships from reaching that location.
  const base: BookingFlowLocationOverride = existing || {
    locationId: location.id,
    locationName: location.name,
    introOffers: normal.introOffers,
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

// What a studio-wide change to an intro offer also changes in each location's saved copy of it.
// Prices stay per location (fixed price and discount).
const INTRO_FIELDS_FOR_EVERY_LOCATION = ["label", "description", "packSize", "expiresAfterDays"] as const

/**
 * A change to one intro offer, made studio-wide. A location's saved copy of the offer wins over the
 * studio's, so the name, classes, days and description go into every copy too; each location keeps
 * its own price. Used by Marketing > Offers and the Booking flow editor alike.
 */
export function applyIntroOfferChangeEverywhere(
  normal: StudioNormalBookingFlow,
  offerId: string,
  patch: Partial<BookingFlowIntroOffer>
): StudioNormalBookingFlow {
  const everywhere: Partial<BookingFlowIntroOffer> = {}
  for (const field of INTRO_FIELDS_FOR_EVERY_LOCATION) {
    if (field in patch) Object.assign(everywhere, { [field]: patch[field] })
  }
  const reachesLocations = Object.keys(everywhere).length > 0
  return {
    ...normal,
    introOffers: normal.introOffers.map((offer) => (offer.id === offerId ? { ...offer, ...patch } : offer)),
    locationOverrides: reachesLocations
      ? normal.locationOverrides?.map((override) =>
          override.introOffers?.some((offer) => offer.id === offerId)
            ? {
                ...override,
                introOffers: override.introOffers.map((offer) => (offer.id === offerId ? { ...offer, ...everywhere } : offer)),
              }
            : override
        )
      : normal.locationOverrides,
  }
}

export function applyWelcomeOfferEdit(config: unknown, edit: WelcomeOfferEdit): StudioBookingFlowConfig {
  const parsed = parseStudioBookingFlowConfig(config)
  const normal = parsed.normal
  if (edit.kind === "eligibility") {
    return { ...parsed, normal: { ...normal, introOfferEligibility: normalizeIntroOfferEligibility(edit.value) } }
  }
  if (!normal.introOffers.some((offer) => offer.id === edit.offerId)) return parsed
  // Not parsed again here: a half-typed name stays as typed. The server parses on save.
  if (edit.kind === "offer") {
    return { ...parsed, normal: applyIntroOfferChangeEverywhere(normal, edit.offerId, edit.patch) }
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

/** Edits for a welcome offer that no longer exists (removed on the Booking flow page meanwhile). */
export function welcomeOfferEditsForMissingOffers(config: unknown, edits: WelcomeOfferEdit[]) {
  const ids = new Set(parseStudioBookingFlowConfig(config).normal.introOffers.map((offer) => offer.id))
  return edits.filter(
    (edit): edit is Exclude<WelcomeOfferEdit, { kind: "eligibility" }> => edit.kind !== "eligibility" && !ids.has(edit.offerId)
  )
}

/** Whether first-timers can buy a welcome offer anywhere (the intro offer is switched on somewhere). */
export function welcomeOfferOnSaleAnywhere(config: unknown, locations: WelcomeOfferLocation[]) {
  const parsed = parseStudioBookingFlowConfig(config)
  if (locations.length === 0) return parsed.normal.enabledModes.includes("intro") && parsed.normal.introOffers.length > 0
  return summarizeWelcomeOffers(parsed, locations).some((summary) => summary.onSale)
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
