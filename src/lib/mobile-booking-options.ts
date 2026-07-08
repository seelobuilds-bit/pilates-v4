import {
  type BookingFlowMode,
  calculateBookingFlowPrice,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"

type MobileBookingOptionStudio = {
  stripeCurrency?: string | null
  appConfig?: unknown
}

type MobileBookingOptionSession = {
  locationId?: string | null
  location: { id: string; name: string }
  classType: {
    price: number
    bookingFlowConfig?: unknown
  }
}

export function buildMobileBookingOptions(args: {
  studio: MobileBookingOptionStudio
  classSession: MobileBookingOptionSession
}) {
  const flow = resolveClassBookingFlowForLocation({
    studioConfig: getBookingFlowConfig(args.studio.appConfig),
    classOverride: args.classSession.classType.bookingFlowConfig,
    locationId: args.classSession.locationId || args.classSession.location.id,
    locationName: args.classSession.location.name,
  })
  const currency = normalizeCurrencyCode(args.studio.stripeCurrency)
  const options: Array<{
    id: string
    mode: Exclude<BookingFlowMode, "intro">
    offerId: string
    label: string
    description: string
    totalPrice: number
    currency: string
    credits: number
    packSize?: number
    autoRenewAvailable?: boolean
    billingInterval?: string
    intervalCount?: number
    defaultSelected: boolean
  }> = []

  if (flow.enabledModes.includes("single")) {
    for (const offer of flow.singleOffers) {
      options.push({
        id: `single:${offer.id}`,
        mode: "single",
        offerId: offer.id,
        label: offer.label,
        description: offer.description || "Book this class as a one-off.",
        totalPrice: calculateBookingFlowPrice({
          basePrice: args.classSession.classType.price,
          bookingType: "single",
          flow,
          offerId: offer.id,
        }),
        currency,
        credits: 1,
        defaultSelected: flow.defaultSelection.mode === "single" && flow.defaultSelection.offerId === offer.id,
      })
    }
  }

  if (flow.enabledModes.includes("recurring")) {
    for (const offer of flow.subscriptionOffers) {
      options.push({
        id: `recurring:${offer.id}`,
        mode: "recurring",
        offerId: offer.id,
        label: offer.label,
        description: offer.description || "Start a recurring membership for this class.",
        totalPrice: calculateBookingFlowPrice({
          basePrice: args.classSession.classType.price,
          bookingType: "recurring",
          flow,
          offerId: offer.id,
        }),
        currency,
        credits: offer.creditsPerInterval || 1,
        billingInterval: offer.billingInterval,
        intervalCount: offer.intervalCount,
        defaultSelected: flow.defaultSelection.mode === "recurring" && flow.defaultSelection.offerId === offer.id,
      })
    }
  }

  if (flow.enabledModes.includes("pack")) {
    for (const offer of flow.packOffers) {
      options.push({
        id: `pack:${offer.id}`,
        mode: "pack",
        offerId: offer.id,
        label: offer.label,
        description: offer.description || `Buy ${offer.packSize} credits to use across future classes.`,
        totalPrice: calculateBookingFlowPrice({
          basePrice: args.classSession.classType.price,
          bookingType: "pack",
          flow,
          packSize: offer.packSize,
          offerId: offer.id,
        }),
        currency,
        credits: offer.packSize,
        packSize: offer.packSize,
        autoRenewAvailable: offer.autoRenewEnabled,
        defaultSelected: flow.defaultSelection.mode === "pack" && flow.defaultSelection.offerId === offer.id,
      })
    }
  }

  return options
}

function getBookingFlowConfig(appConfig: unknown) {
  if (!appConfig || typeof appConfig !== "object" || !("bookingFlowConfig" in appConfig)) {
    return undefined
  }
  return (appConfig as { bookingFlowConfig?: unknown }).bookingFlowConfig
}
