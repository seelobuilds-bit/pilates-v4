import type { Prisma } from "@prisma/client"

// "Add another person to an existing booking" (switch "booking.addPersonLater").
// A customer already booked into a class adds one more place for someone else. The extra place is
// its own booking row (so it can be cancelled on its own), marked as a guest place of the customer.

export const MAX_PLACES_PER_CUSTOMER_PER_CLASS = 10
export const EXTRA_PLACE_DEFAULT_NAME = "Guest"
const GUEST_NAME_MAX_LENGTH = 60

const ACTIVE_PLACE_STATUSES = ["CONFIRMED", "PENDING"] as const

export function normalizeGuestName(value: unknown) {
  if (typeof value !== "string") return null
  const name = value.replace(/\s+/g, " ").trim().slice(0, GUEST_NAME_MAX_LENGTH).trim()
  return name.length > 0 ? name : null
}

export function extraPlaceAttendeeName(guestName: string | null | undefined) {
  return normalizeGuestName(guestName) || EXTRA_PLACE_DEFAULT_NAME
}

export function nextExtraPlaceSeatNumber(existingSeatNumbers: readonly (number | null | undefined)[]) {
  const highest = existingSeatNumbers.reduce<number>(
    (max, seat) => (typeof seat === "number" && Number.isFinite(seat) ? Math.max(max, seat) : max),
    existingSeatNumbers.length > 0 ? 1 : 0
  )
  return Math.max(highest, existingSeatNumbers.length) + 1
}

export type ExtraPlaceRequest = { guestName: string | null }

/** Reads { addPerson: true, guestName } from a booking request body. */
export function parseExtraPlaceRequest(body: unknown): ExtraPlaceRequest | null {
  if (!body || typeof body !== "object") return null
  const record = body as Record<string, unknown>
  if (record.addPerson !== true) return null
  return { guestName: normalizeGuestName(record.guestName) }
}

export type ExtraPlaceDecision =
  | { ok: true; seatNumber: number; attendeeName: string }
  | { ok: false; error: string }

/**
 * The rules for one extra place: the switch is on, the customer already has a place in this one
 * class, they are adding exactly one place, and they stay within the per-class limit.
 */
export function decideExtraPlace(input: {
  enabled: boolean
  classSessionIds: readonly string[]
  totalSeats: number
  existingSeatNumbers: readonly (number | null | undefined)[]
  guestName: string | null
}): ExtraPlaceDecision {
  if (!input.enabled) return { ok: false, error: "Adding another person is not available for this studio" }
  if (new Set(input.classSessionIds).size !== 1 || input.totalSeats !== 1) {
    return { ok: false, error: "Add one extra place at a time" }
  }
  if (input.existingSeatNumbers.length === 0) {
    return { ok: false, error: "Book your own place first, then add another person" }
  }
  if (input.existingSeatNumbers.length >= MAX_PLACES_PER_CUSTOMER_PER_CLASS) {
    return { ok: false, error: `You can book up to ${MAX_PLACES_PER_CUSTOMER_PER_CLASS} places in one class` }
  }
  return {
    ok: true,
    seatNumber: nextExtraPlaceSeatNumber(input.existingSeatNumbers),
    attendeeName: extraPlaceAttendeeName(input.guestName),
  }
}

type PlacesTx = Pick<Prisma.TransactionClient, "booking">

export async function loadClientPlacesInClass(
  tx: PlacesTx,
  input: { clientId: string; classSessionId: string; excludePaymentId?: string | null }
) {
  const bookings = await tx.booking.findMany({
    where: {
      clientId: input.clientId,
      classSessionId: input.classSessionId,
      status: { in: [...ACTIVE_PLACE_STATUSES] },
      // A plain "paymentId not X" would also drop places with no payment (credit or free places).
      ...(input.excludePaymentId
        ? { OR: [{ paymentId: null }, { paymentId: { not: input.excludePaymentId } }] }
        : {}),
    },
    select: { id: true, seatNumber: true },
  })
  return bookings.map((booking) => booking.seatNumber)
}
