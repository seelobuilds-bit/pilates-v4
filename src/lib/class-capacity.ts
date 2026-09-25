import type { BookingStatus } from "@prisma/client"

// Every booking that holds a place in a class. Only a cancelled booking frees one.
// Staff can tick someone as attended or no-show before the class starts (early
// check-in, or the wrong day's class opened by mistake); that person still has
// their place, so every "is it full?" check must count them. Counting only
// PENDING and CONFIRMED let a 6-place class take a 7th booking on 28 Aug 2026.
export const PLACE_HOLDING_BOOKING_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "COMPLETED",
  "NO_SHOW",
] as const satisfies readonly BookingStatus[]

export type PlaceHoldingBookingStatus = (typeof PLACE_HOLDING_BOOKING_STATUSES)[number]

export function bookingHoldsPlace(status: string): status is PlaceHoldingBookingStatus {
  return (PLACE_HOLDING_BOOKING_STATUSES as readonly string[]).includes(status)
}

export function placesLeft(capacity: number, placesTaken: number) {
  return Math.max(0, capacity - placesTaken)
}
