import {
  BOOKING_FLOW_MODES,
  type BookingFlowIntroOffer,
  type BookingFlowLocationOverride,
  type BookingFlowMode,
  type BookingFlowPackOffer,
  type BookingFlowSingleOffer,
  type BookingFlowSubscriptionOffer,
  type StudioNormalBookingFlow,
} from "./booking-flow-config"

// Every change a studio can make to what it sells (Studio.bookingFlowConfig.normal), as plain
// functions. They were written inline in the Booking flow editor; Products, Offers > Welcome offer
// and Booking page settings all use these same functions now, so each screen changes the settings
// in exactly the same way the one long page always did.

export type EditingLocation = { id: string; name: string }

type OfferLists = Pick<StudioNormalBookingFlow, "introOffers" | "singleOffers" | "subscriptionOffers" | "packOffers">

/** The first offer of a kind, used whenever the preselected option has to move. */
export function firstOfferIdForMode(offers: OfferLists, mode: BookingFlowMode) {
  if (mode === "intro") return offers.introOffers[0]?.id ?? null
  if (mode === "single") return offers.singleOffers[0]?.id ?? null
  if (mode === "recurring") return offers.subscriptionOffers[0]?.id ?? null
  return offers.packOffers[0]?.id ?? null
}

/** Which option is already picked when a customer reaches checkout; every location follows. */
export function setDefaultSelection(
  normal: StudioNormalBookingFlow,
  mode: BookingFlowMode,
  offerId: string | null
): StudioNormalBookingFlow {
  return {
    ...normal,
    defaultSelection: { mode, offerId },
    defaultMode: mode,
    locationOverrides: normal.locationOverrides?.map((override) => ({
      ...override,
      defaultSelection: { mode, offerId },
      defaultMode: mode,
    })),
  }
}

/**
 * Puts a kind of product (intro offer, single class, membership, class pack) on or off sale.
 * The last kind left can't be switched off. Each location's saved copy follows, and if the
 * preselected option was of the kind switched off it moves to the first kind still on sale.
 */
export function toggleMode(normal: StudioNormalBookingFlow, mode: BookingFlowMode, checked: boolean): StudioNormalBookingFlow {
  const enabledModes = checked
    ? Array.from(new Set([...normal.enabledModes, mode]))
    : normal.enabledModes.filter((entry) => entry !== mode)
  const safeModes = enabledModes.length > 0 ? enabledModes : [mode]
  const defaultMode = safeModes.includes(normal.defaultSelection.mode) ? normal.defaultSelection.mode : safeModes[0]
  const defaultOfferId = firstOfferIdForMode(normal, defaultMode)

  return {
    ...normal,
    enabledModes: safeModes,
    defaultMode,
    defaultSelection: {
      mode: defaultMode,
      offerId: defaultOfferId,
    },
    locationOverrides: normal.locationOverrides?.map((override) => ({
      ...override,
      enabledModes: checked
        ? Array.from(new Set([...(override.enabledModes || normal.enabledModes), mode]))
        : (override.enabledModes || normal.enabledModes).filter((entry) => entry !== mode),
      defaultMode: override.defaultMode && safeModes.includes(override.defaultMode) ? override.defaultMode : defaultMode,
      defaultSelection:
        override.defaultSelection && safeModes.includes(override.defaultSelection.mode)
          ? override.defaultSelection
          : { mode: defaultMode, offerId: defaultOfferId },
    })),
  }
}

// What a studio-wide change to an intro offer also changes in each location's saved copy of it.
// Prices stay per location (fixed price and discount).
const INTRO_FIELDS_FOR_EVERY_LOCATION = ["label", "description", "packSize", "expiresAfterDays"] as const

/**
 * A change to one intro offer, made studio-wide. A location's saved copy of the offer wins over the
 * studio's, so the name, classes, days and description go into every copy too; each location keeps
 * its own price. Used by Marketing > Offers, Products and the Booking flow editor alike.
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

export function updateSingleOffer(
  normal: StudioNormalBookingFlow,
  offerId: string,
  patch: Partial<BookingFlowSingleOffer>
): StudioNormalBookingFlow {
  return {
    ...normal,
    singleOffers: normal.singleOffers.map((offer) => (offer.id === offerId ? { ...offer, ...patch } : offer)),
  }
}

/**
 * Name, credits, days and description also reach each location's saved copy (prices stay per
 * location), the same as the welcome offer in Marketing > Offers.
 */
export function updateIntroOffer(
  normal: StudioNormalBookingFlow,
  offerId: string,
  patch: Partial<BookingFlowIntroOffer>
): StudioNormalBookingFlow {
  return applyIntroOfferChangeEverywhere(normal, offerId, patch)
}

export function updateSubscriptionOffer(
  normal: StudioNormalBookingFlow,
  offerId: string,
  patch: Partial<BookingFlowSubscriptionOffer>
): StudioNormalBookingFlow {
  return {
    ...normal,
    subscriptionOffers: normal.subscriptionOffers.map((offer) => (offer.id === offerId ? { ...offer, ...patch } : offer)),
  }
}

export function updatePackOffer(
  normal: StudioNormalBookingFlow,
  offerId: string,
  patch: Partial<BookingFlowPackOffer>
): StudioNormalBookingFlow {
  return {
    ...normal,
    packOffers: normal.packOffers.map((offer) => (offer.id === offerId ? { ...offer, ...patch } : offer)),
  }
}

function sameLocation(override: BookingFlowLocationOverride, location: EditingLocation) {
  return (override.locationId && override.locationId === location.id) || (!override.locationId && override.locationName === location.name)
}

export function getLocationOverride(normal: StudioNormalBookingFlow, location: EditingLocation) {
  return normal.locationOverrides?.find((override) => sameLocation(override, location)) || null
}

/**
 * Changes one location's saved copy of the products. A location's first entry is a full copy of
 * the studio's products, exactly as the Booking flow editor has always made it.
 */
export function setLocationOverride(
  normal: StudioNormalBookingFlow,
  location: EditingLocation,
  updater: (override: BookingFlowLocationOverride) => BookingFlowLocationOverride
): StudioNormalBookingFlow {
  const existing = getLocationOverride(normal, location)
  const baseOverride: BookingFlowLocationOverride = existing || {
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
  const nextOverride = updater({
    ...baseOverride,
    locationId: location.id,
    locationName: location.name,
  })

  return {
    ...normal,
    locationOverrides: [
      ...(normal.locationOverrides || []).filter((override) =>
        override.locationId ? override.locationId !== location.id : override.locationName !== location.name
      ),
      nextOverride,
    ],
  }
}

/** A single class's price at one location. Blank (null) goes back to the class's own price. */
export function setLocationSinglePrice(
  normal: StudioNormalBookingFlow,
  location: EditingLocation,
  offerId: string,
  fixedPrice: number | null
): StudioNormalBookingFlow {
  return setLocationOverride(normal, location, (override) => ({
    ...override,
    singleOffers: normal.singleOffers.map((baseOffer) => {
      const entry = override.singleOffers?.find((existing) => existing.id === baseOffer.id) || baseOffer
      return entry.id === offerId
        ? {
            ...entry,
            pricingMode: fixedPrice === null ? "classPrice" : "fixedPrice",
            fixedPrice,
            discountPercent: fixedPrice === null ? entry.discountPercent : null,
          }
        : entry
    }),
  }))
}

export function setLocationIntroPrice(
  normal: StudioNormalBookingFlow,
  location: EditingLocation,
  offerId: string,
  fixedPrice: number | null
): StudioNormalBookingFlow {
  return setLocationOverride(normal, location, (override) => ({
    ...override,
    introOffers: normal.introOffers.map((baseOffer) => {
      const entry = override.introOffers?.find((existing) => existing.id === baseOffer.id) || baseOffer
      return entry.id === offerId ? { ...entry, fixedPrice } : entry
    }),
  }))
}

export function setLocationSubscriptionPrice(
  normal: StudioNormalBookingFlow,
  location: EditingLocation,
  offerId: string,
  fixedPrice: number | null
): StudioNormalBookingFlow {
  return setLocationOverride(normal, location, (override) => ({
    ...override,
    subscriptionOffers: normal.subscriptionOffers.map((baseOffer) => {
      const entry = override.subscriptionOffers?.find((existing) => existing.id === baseOffer.id) || baseOffer
      return entry.id === offerId ? { ...entry, fixedPrice } : entry
    }),
  }))
}

export function setLocationPackPrice(
  normal: StudioNormalBookingFlow,
  location: EditingLocation,
  offerId: string,
  fixedPrice: number | null
): StudioNormalBookingFlow {
  return setLocationOverride(normal, location, (override) => ({
    ...override,
    packOffers: normal.packOffers.map((baseOffer) => {
      const entry = override.packOffers?.find((existing) => existing.id === baseOffer.id) || baseOffer
      return entry.id === offerId ? { ...entry, fixedPrice } : entry
    }),
  }))
}

/**
 * Removes one product. A kind with nothing left goes off sale, and if the removed product was the
 * preselected option, the next one of its kind (or the first kind that still has something) is.
 */
export function removeOffer(normal: StudioNormalBookingFlow, mode: BookingFlowMode, offerId: string): StudioNormalBookingFlow {
  const nextSingleOffers = mode === "single" ? normal.singleOffers.filter((offer) => offer.id !== offerId) : normal.singleOffers
  const nextIntroOffers = mode === "intro" ? normal.introOffers.filter((offer) => offer.id !== offerId) : normal.introOffers
  const nextSubscriptionOffers =
    mode === "recurring" ? normal.subscriptionOffers.filter((offer) => offer.id !== offerId) : normal.subscriptionOffers
  const nextPackOffers = mode === "pack" ? normal.packOffers.filter((offer) => offer.id !== offerId) : normal.packOffers
  const nextDefaultMode =
    normal.defaultSelection.mode === mode && normal.defaultSelection.offerId === offerId
      ? mode === "intro" && nextIntroOffers[0]
        ? "intro"
        : mode === "single" && nextSingleOffers[0]
          ? "single"
          : mode === "recurring" && nextSubscriptionOffers[0]
            ? "recurring"
            : mode === "pack" && nextPackOffers[0]
              ? "pack"
              : BOOKING_FLOW_MODES.find((entry) => {
                  if (entry === "intro") return nextIntroOffers.length > 0
                  if (entry === "single") return nextSingleOffers.length > 0
                  if (entry === "recurring") return nextSubscriptionOffers.length > 0
                  if (entry === "pack") return nextPackOffers.length > 0
                  return false
                }) || "single"
      : normal.defaultSelection.mode

  const nextDefaultOfferId = firstOfferIdForMode(
    {
      introOffers: nextIntroOffers,
      singleOffers: nextSingleOffers,
      subscriptionOffers: nextSubscriptionOffers,
      packOffers: nextPackOffers,
    },
    nextDefaultMode
  )

  return {
    ...normal,
    enabledModes: normal.enabledModes.filter((entry) => {
      if (entry === "single") return nextSingleOffers.length > 0
      if (entry === "intro") return nextIntroOffers.length > 0
      if (entry === "recurring") return nextSubscriptionOffers.length > 0
      if (entry === "pack") return nextPackOffers.length > 0
      return true
    }),
    introOffers: nextIntroOffers,
    singleOffers: nextSingleOffers,
    subscriptionOffers: nextSubscriptionOffers,
    packOffers: nextPackOffers,
    defaultMode: nextDefaultMode,
    defaultSelection: {
      mode: nextDefaultMode,
      offerId: nextDefaultOfferId,
    },
  }
}

/**
 * Removes one product for good: from the studio's list and from every location's saved copy.
 * (removeOffer alone leaves a location's copy behind, and a location's copy of a product the
 * studio no longer lists stays on sale at that location.)
 */
export function removeOfferEverywhere(normal: StudioNormalBookingFlow, mode: BookingFlowMode, offerId: string): StudioNormalBookingFlow {
  const removed = removeOffer(normal, mode, offerId)
  const strip = <T extends { id: string }>(offers: T[] | null | undefined) => (offers ? offers.filter((offer) => offer.id !== offerId) : offers)
  return {
    ...removed,
    locationOverrides: removed.locationOverrides?.map((override) => {
      const next = { ...override }
      if (mode === "intro") next.introOffers = strip(override.introOffers)
      if (mode === "single") next.singleOffers = strip(override.singleOffers)
      if (mode === "recurring") next.subscriptionOffers = strip(override.subscriptionOffers)
      if (mode === "pack") next.packOffers = strip(override.packOffers)
      // A location that had this product picked first follows the studio's pick.
      if (next.defaultSelection?.mode === mode && next.defaultSelection.offerId === offerId) {
        next.defaultSelection = removed.defaultSelection
        next.defaultMode = removed.defaultMode
      }
      return next
    }),
  }
}

// Adding a product also puts its kind on sale. `id` comes from the screen (a random suffix).

export function addSingleOffer(normal: StudioNormalBookingFlow, id: string): StudioNormalBookingFlow {
  return {
    ...normal,
    enabledModes: Array.from(new Set<BookingFlowMode>([...normal.enabledModes, "single"])),
    singleOffers: [
      ...normal.singleOffers,
      {
        id,
        label: `Single Session ${normal.singleOffers.length + 1}`,
        description: "A one-off class booking option.",
        pricingMode: "classPrice",
        fixedPrice: null,
        discountPercent: null,
      },
    ],
  }
}

export function addIntroOffer(normal: StudioNormalBookingFlow, id: string): StudioNormalBookingFlow {
  return {
    ...normal,
    enabledModes: Array.from(new Set<BookingFlowMode>([...normal.enabledModes, "intro"])),
    introOffers: [
      ...normal.introOffers,
      {
        id,
        label: `Intro Offer ${normal.introOffers.length + 1}`,
        description: "First-time client starter credits.",
        packSize: 4,
        discountPercent: 0,
        fixedPrice: null,
        expiresAfterDays: null,
      },
    ],
  }
}

export function addSubscriptionOffer(normal: StudioNormalBookingFlow, id: string): StudioNormalBookingFlow {
  return {
    ...normal,
    enabledModes: Array.from(new Set<BookingFlowMode>([...normal.enabledModes, "recurring"])),
    subscriptionOffers: [
      ...normal.subscriptionOffers,
      {
        id,
        label: `Membership ${normal.subscriptionOffers.length + 1}`,
        description: "Recurring access to this class.",
        billingInterval: "week",
        intervalCount: 1,
        creditsPerInterval: 1,
        discountPercent: 10,
      },
    ],
  }
}

export function addPackOffer(normal: StudioNormalBookingFlow, id: string): StudioNormalBookingFlow {
  return {
    ...normal,
    enabledModes: Array.from(new Set<BookingFlowMode>([...normal.enabledModes, "pack"])),
    packOffers: [
      ...normal.packOffers,
      {
        id,
        label: `Class Pack ${normal.packOffers.length + 1}`,
        description: "Credit bundle for future bookings.",
        packSize: 8,
        discountPercent: 15,
        autoRenewEnabled: true,
        expiresAfterDays: null,
      },
    ],
  }
}

export function setClassTypeHidden(normal: StudioNormalBookingFlow, classTypeId: string, hidden: boolean): StudioNormalBookingFlow {
  return {
    ...normal,
    hiddenClassTypeIds: hidden
      ? Array.from(new Set([...(normal.hiddenClassTypeIds || []), classTypeId]))
      : (normal.hiddenClassTypeIds || []).filter((id) => id !== classTypeId),
  }
}

export function setTeacherHidden(normal: StudioNormalBookingFlow, teacherId: string, hidden: boolean): StudioNormalBookingFlow {
  return {
    ...normal,
    hiddenTeacherIds: hidden
      ? Array.from(new Set([...(normal.hiddenTeacherIds || []), teacherId]))
      : (normal.hiddenTeacherIds || []).filter((id) => id !== teacherId),
  }
}

/** An id for a new product, like the editor has always made them ("pack-1a2b3c4d"). */
export function createOfferId(prefix: string) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}
