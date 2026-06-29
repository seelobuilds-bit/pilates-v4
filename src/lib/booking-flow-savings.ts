import {
  type BookingFlowIntroOffer,
  type BookingFlowPackOffer,
  type BookingFlowSubscriptionOffer,
  type StudioNormalBookingFlow,
  calculateBookingFlowPrice,
  resolveBookingFlowOffer,
} from "./booking-flow-config"

export function inferOfferClassCount(offer: { id: string; label: string; description?: string | null }, fallback = 1) {
  const text = `${offer.id} ${offer.label} ${offer.description || ""}`
  const match = text.match(/(?:^|[^\d])(\d{1,3})\s*(?:class|classes|pack|membership|credits?)/i)
  if (!match) return fallback
  const parsed = Number(match[1])
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function calculatePercentSaving(fullPrice: number, offerPrice: number) {
  if (!Number.isFinite(fullPrice) || fullPrice <= 0) return 0
  const saving = ((fullPrice - offerPrice) / fullPrice) * 100
  if (!Number.isFinite(saving) || saving <= 0) return 0
  return Math.round(saving)
}

export function calculateSingleBookingPrice(args: {
  basePrice: number
  flow: StudioNormalBookingFlow
  offerId?: string | null
}) {
  const selectedSingleOffer = resolveBookingFlowOffer(args.flow, "single", args.offerId)
  return calculateBookingFlowPrice({
    basePrice: args.basePrice,
    bookingType: "single",
    flow: args.flow,
    offerId: selectedSingleOffer?.id ?? null,
  })
}

export function calculateSubscriptionSavingPercent(args: {
  basePrice: number
  flow: StudioNormalBookingFlow
  offer: BookingFlowSubscriptionOffer
  singlePrice?: number
}) {
  const singlePrice = args.singlePrice ?? calculateSingleBookingPrice(args)
  const offerPrice = calculateBookingFlowPrice({
    basePrice: args.basePrice,
    bookingType: "recurring",
    flow: args.flow,
    offerId: args.offer.id,
  })
  return calculatePercentSaving(singlePrice * inferOfferClassCount(args.offer), offerPrice)
}

export function calculatePackSavingPercent(args: {
  basePrice: number
  flow: StudioNormalBookingFlow
  offer: BookingFlowPackOffer
  singlePrice?: number
}) {
  const singlePrice = args.singlePrice ?? calculateSingleBookingPrice(args)
  const offerPrice = calculateBookingFlowPrice({
    basePrice: args.basePrice,
    bookingType: "pack",
    flow: args.flow,
    offerId: args.offer.id,
  })
  return calculatePercentSaving(singlePrice * args.offer.packSize, offerPrice)
}

export function calculateIntroSavingPercent(args: {
  basePrice: number
  flow: StudioNormalBookingFlow
  offer: BookingFlowIntroOffer
  singlePrice?: number
}) {
  const singlePrice = args.singlePrice ?? calculateSingleBookingPrice(args)
  const offerPrice = calculateBookingFlowPrice({
    basePrice: args.basePrice,
    bookingType: "intro",
    flow: args.flow,
    offerId: args.offer.id,
  })
  return calculatePercentSaving(singlePrice * args.offer.packSize, offerPrice)
}

export function formatSavingLabel(value: number, prefix = "Save") {
  return value > 0 ? `${prefix} ${value}%` : "Fixed price"
}
