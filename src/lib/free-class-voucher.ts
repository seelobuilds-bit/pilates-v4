import type { Prisma } from "@prisma/client"
import { toMinorCurrencyAmount } from "./currency-minor-units"
import { PromotionError, reserveFreeClassPromotionInTransaction } from "./promotions"
import { resolveStudioLocationCurrency } from "./special-offers"

// Free-class vouchers (RF-CALL-01): a discount code worth at least the class price books a
// drop-in class with no payment. The direct booking route reserves and uses the code inside its
// own booking transaction, so a failed booking never keeps the use.

export function normalizeFreeClassVoucherAttemptId(value: unknown) {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return /^[A-Za-z0-9_-]{8,100}$/.test(normalized) ? normalized : null
}

export async function reserveFreeClassVoucherForBooking(
  tx: Prisma.TransactionClient,
  input: {
    studio: { id: string; stripeCurrency: string | null }
    clientId: string
    code: string
    attemptId: string
    location: { id: string; name: string; city?: string | null; state?: string | null; zipCode?: string | null; timezone?: string | null }
    classTypeId: string
    seats: Array<{ classSessionId: string; priceMajor: number; quantity: number }>
  }
) {
  // The route only sends one place in one class; the code's class type and location are then
  // checked against exactly that class when the use is reserved.
  if (input.seats.length !== 1 || input.seats[0].quantity !== 1) {
    throw new PromotionError("ONE_PLACE_ONLY", "A free-class code books one place in one class. Please book one class at a time with it.")
  }
  const stripeAccounts = await tx.studioStripeAccount.findMany({
    where: { studioId: input.studio.id, locationId: input.location.id },
    select: { locationId: true, currency: true, disabledAt: true, status: true },
  })
  const currency = resolveStudioLocationCurrency(
    { stripeCurrency: input.studio.stripeCurrency, stripeAccounts },
    input.location
  )
  const subtotalMinor = input.seats.reduce(
    (sum, seat) => sum + toMinorCurrencyAmount(Math.max(0, seat.priceMajor), currency) * seat.quantity,
    0
  )
  // A class that is already free needs no code; book it as a normal free class.
  if (subtotalMinor <= 0) return null
  return reserveFreeClassPromotionInTransaction(tx, {
    code: input.code,
    reservationKey: `free-class-promo:${input.studio.id}:${input.clientId}:${input.attemptId}`,
    studioId: input.studio.id,
    clientId: input.clientId,
    locationId: input.location.id,
    classTypeId: input.classTypeId,
    currency,
    subtotalMinor,
    metadata: {
      checkout: "free_class_booking",
      classSessionIds: input.seats.map((seat) => seat.classSessionId),
    },
  })
}
