import { db } from "./db"
import { previewPromotionForCheckout, promotionPurchaseTypeFromBookingType } from "./promotions"

// "Apply" on a discount code: checks the code against what is about to be bought and returns the
// discount, without holding it. Shared by the booking page (api/booking/[subdomain]/promotions/validate)
// and the phone apps' Shop (api/mobile/promotions/preview). The hold and the charge happen later in
// the checkout routes, which check the code again.

export class PromotionPreviewRequestError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message)
  }
}

export async function previewPromotionForRequest(raw: unknown, input: { studioId: string; clientId: string }) {
  if (!raw || typeof raw !== "object") throw new PromotionPreviewRequestError("Invalid discount request")
  const body = raw as Record<string, unknown>
  const locationId = typeof body.locationId === "string" ? body.locationId : ""
  const classTypeId = typeof body.classTypeId === "string" ? body.classTypeId : ""
  const subtotalMinor = Number(body.subtotalMinor)
  const currency = typeof body.currency === "string" ? body.currency : ""
  if (!locationId || !classTypeId || !Number.isSafeInteger(subtotalMinor) || subtotalMinor <= 0) {
    throw new PromotionPreviewRequestError("Complete the checkout selection before applying a discount")
  }
  const [location, classType] = await Promise.all([
    db.location.findFirst({ where: { id: locationId, studioId: input.studioId }, select: { id: true } }),
    db.classType.findFirst({ where: { id: classTypeId, studioId: input.studioId }, select: { id: true } }),
  ])
  if (!location || !classType) throw new PromotionPreviewRequestError("The selected checkout scope is invalid")
  return previewPromotionForCheckout(body.code, {
    studioId: input.studioId,
    clientId: input.clientId,
    bookingType: promotionPurchaseTypeFromBookingType(body.bookingType),
    locationId,
    classTypeId,
    currency,
    subtotalMinor,
    // Only one place in one class can be made free by a code; buying credits always needs a payment.
    allowFreeClass: body.checkout === "booking" && Number(body.places) === 1,
  })
}
