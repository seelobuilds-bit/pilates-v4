import { BOOKING_FLOW_MODES, type BookingFlowMode } from "./booking-flow-config"

// A "buy this" link for one product (Products page, 29 Nov 2026):
//   /{studio}/book?buy=pack:pack-10            a class pack
//   /{studio}/book?buy=recurring:sub-8         a membership
//   /{studio}/book?buy=single:single-drop-in   single class credits
//   ...&location={locationId}                  at one location (optional)
// It opens the booking page's own "buy without picking a class" checkout with that product picked.
// Nothing else is new: the customer signs in and pays exactly as if they had pressed "Buy credits"
// and chosen it themselves, and if the product isn't on sale they see the normal booking page.

export type ProductBuyLink = { mode: BookingFlowMode; offerId: string }

export function parseProductBuyParam(value: string | null | undefined): ProductBuyLink | null {
  if (!value) return null
  const separator = value.indexOf(":")
  if (separator <= 0) return null
  const mode = BOOKING_FLOW_MODES.find((entry) => entry === value.slice(0, separator))
  const offerId = value.slice(separator + 1).trim()
  if (!mode || !offerId || offerId.length > 80) return null
  return { mode, offerId }
}

export function buildProductBuyPath(input: { subdomain: string; mode: BookingFlowMode; offerId: string; locationId?: string | null }) {
  const params = new URLSearchParams({ buy: `${input.mode}:${input.offerId}` })
  if (input.locationId) params.set("location", input.locationId)
  return `/${encodeURIComponent(input.subdomain)}/book?${params.toString()}`
}

/** Where a customer subscribes to the studio's video library plans. */
export function buildVideoPlansPath(subdomain: string) {
  return `/${encodeURIComponent(subdomain)}/account?tab=subscriptions`
}
