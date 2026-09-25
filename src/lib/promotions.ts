import { Prisma } from "@prisma/client"
import { db } from "./db"
import { normalizeCurrencyCode } from "./currency-minor-units"

export const PROMOTION_RESERVATION_MINUTES = 30
export const MIN_PROMOTION_PAYMENT_MINOR = 50
export const PROMOTION_PURCHASE_TYPES = ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] as const

export type PromotionPurchaseType = (typeof PROMOTION_PURCHASE_TYPES)[number]
export type PromotionDiscountType = "PERCENT_OFF" | "AMOUNT_OFF"

export type PromotionEligibilityInput = {
  studioId: string
  clientId: string
  bookingType: PromotionPurchaseType
  locationId: string
  classTypeId: string
  currency: string
  subtotalMinor: number
  // A code worth the whole price may make a class booking free (never a pack, membership or
  // credit purchase). Only the class booking checkout sets this.
  allowFreeClass?: boolean
}

type PromotionRecord = {
  id: string
  studioId: string
  name: string
  code: string
  normalizedCode: string
  active: boolean
  discountType: PromotionDiscountType
  percentOff: number | null
  amountOffMinor: number | null
  currency: string | null
  minimumSubtotalMinor: number | null
  startsAt: Date | null
  endsAt: Date | null
  maxRedemptions: number | null
  maxRedemptionsPerClient: number
  newClientsOnly: boolean
  appliesTo: PromotionPurchaseType[]
  locationIds: string[]
  classTypeIds: string[]
}

export class PromotionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400
  ) {
    super(message)
  }
}

export function normalizePromotionCode(value: unknown) {
  if (typeof value !== "string") return ""
  return value.trim().toUpperCase()
}

export function validatePromotionCode(value: unknown) {
  const code = normalizePromotionCode(value)
  if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code)) {
    throw new PromotionError(
      "INVALID_CODE",
      "Discount codes must be 3-32 characters using letters, numbers, hyphens, or underscores."
    )
  }
  return code
}

export function promotionPurchaseTypeFromBookingType(value: unknown): PromotionPurchaseType {
  if (value === "single") return "SINGLE"
  if (value === "intro") return "INTRO"
  if (value === "pack") return "PACK"
  if (value === "recurring") return "MEMBERSHIP"
  throw new PromotionError("INVALID_PURCHASE_TYPE", "This purchase type cannot use a discount code.")
}

export function calculatePromotionDiscount(input: {
  subtotalMinor: number
  discountType: PromotionDiscountType
  percentOff: number | null
  amountOffMinor: number | null
  allowFree?: boolean
}) {
  if (!Number.isSafeInteger(input.subtotalMinor) || input.subtotalMinor <= 1) {
    throw new PromotionError("INVALID_SUBTOTAL", "This checkout does not have an amount that can be discounted.")
  }

  const requested = input.discountType === "PERCENT_OFF"
    ? Math.round(input.subtotalMinor * Number(input.percentOff || 0) / 100)
    : Number(input.amountOffMinor || 0)
  if (!Number.isSafeInteger(requested) || requested <= 0) {
    throw new PromotionError("INVALID_DISCOUNT", "This discount code has an invalid value.")
  }

  // A voucher worth at least the class price makes the class free: the discount is capped at the
  // price and nothing is charged.
  if (input.allowFree && requested >= input.subtotalMinor) {
    return {
      discountAmountMinor: input.subtotalMinor,
      finalAmountMinor: 0,
    }
  }

  const finalAmountMinor = input.subtotalMinor - requested
  if (finalAmountMinor < MIN_PROMOTION_PAYMENT_MINOR) {
    throw new PromotionError(
      "DISCOUNT_TOO_LARGE",
      "This code would bring the price below the minimum card payment, so it can't be used on this purchase."
    )
  }
  return {
    discountAmountMinor: requested,
    finalAmountMinor,
  }
}

function assertPromotionEligibility(
  promotion: PromotionRecord,
  input: PromotionEligibilityInput,
  now: Date
) {
  if (!promotion.active) {
    throw new PromotionError("INACTIVE", "This discount code is no longer active.")
  }
  if (promotion.startsAt && promotion.startsAt > now) {
    throw new PromotionError("NOT_STARTED", "This discount code is not active yet.")
  }
  if (promotion.endsAt && promotion.endsAt <= now) {
    throw new PromotionError("EXPIRED", "This discount code has expired.")
  }
  if (!promotion.appliesTo.includes(input.bookingType)) {
    throw new PromotionError("NOT_APPLICABLE", "This discount code does not apply to the selected purchase.")
  }
  if (promotion.locationIds.length > 0 && !promotion.locationIds.includes(input.locationId)) {
    throw new PromotionError("LOCATION_RESTRICTED", "This discount code is not available at the selected location.")
  }
  if (promotion.classTypeIds.length > 0 && !promotion.classTypeIds.includes(input.classTypeId)) {
    throw new PromotionError("CLASS_RESTRICTED", "This discount code does not apply to the selected class type.")
  }
  const currency = normalizeCurrencyCode(input.currency)
  if (promotion.discountType === "AMOUNT_OFF" && normalizeCurrencyCode(promotion.currency) !== currency) {
    throw new PromotionError("CURRENCY_MISMATCH", "This fixed discount is for a different currency.")
  }
  if (promotion.minimumSubtotalMinor && input.subtotalMinor < promotion.minimumSubtotalMinor) {
    throw new PromotionError("MINIMUM_NOT_MET", "This checkout does not meet the discount code minimum spend.")
  }
}

async function assertUsageEligibility(
  tx: Prisma.TransactionClient,
  promotion: PromotionRecord,
  input: PromotionEligibilityInput,
  now: Date
) {
  const activeReservationWhere = {
    OR: [
      { status: "REDEEMED" as const },
      { status: "RESERVED" as const, reservationExpiresAt: { gt: now } },
    ],
  }
  const [totalUsage, clientUsage, priorBookings] = await Promise.all([
    tx.promotionRedemption.count({
      where: { promotionId: promotion.id, ...activeReservationWhere },
    }),
    tx.promotionRedemption.count({
      where: { promotionId: promotion.id, clientId: input.clientId, ...activeReservationWhere },
    }),
    promotion.newClientsOnly
      ? tx.booking.count({
          where: {
            studioId: input.studioId,
            clientId: input.clientId,
            status: { not: "CANCELLED" },
          },
        })
      : Promise.resolve(0),
  ])

  if (promotion.maxRedemptions !== null && totalUsage >= promotion.maxRedemptions) {
    throw new PromotionError("LIMIT_REACHED", "This discount code has reached its redemption limit.")
  }
  if (clientUsage >= promotion.maxRedemptionsPerClient) {
    throw new PromotionError("CLIENT_LIMIT_REACHED", "You have already used this discount code.")
  }
  if (promotion.newClientsOnly && priorBookings > 0) {
    throw new PromotionError("NEW_CLIENTS_ONLY", "This discount code is only available before your first booking.")
  }
}

function allowsFreeClass(input: Pick<PromotionEligibilityInput, "allowFreeClass" | "bookingType">) {
  return input.allowFreeClass === true && input.bookingType === "SINGLE"
}

function promotionResult(promotion: PromotionRecord, subtotalMinor: number, allowFree = false) {
  const pricing = calculatePromotionDiscount({
    subtotalMinor,
    discountType: promotion.discountType,
    percentOff: promotion.percentOff,
    amountOffMinor: promotion.amountOffMinor,
    allowFree,
  })
  return {
    promotionId: promotion.id,
    name: promotion.name,
    code: promotion.code,
    discountType: promotion.discountType,
    ...pricing,
  }
}

export async function previewPromotionForCheckout(
  codeValue: unknown,
  input: PromotionEligibilityInput
) {
  const normalizedCode = validatePromotionCode(codeValue)
  return db.$transaction(async (tx) => {
    const promotion = await tx.promotion.findUnique({
      where: { studioId_normalizedCode: { studioId: input.studioId, normalizedCode } },
    }) as PromotionRecord | null
    if (!promotion) throw new PromotionError("NOT_FOUND", "Discount code not found.", 404)
    const now = new Date()
    assertPromotionEligibility(promotion, input, now)
    await assertUsageEligibility(tx, promotion, input, now)
    return promotionResult(promotion, input.subtotalMinor, allowsFreeClass(input))
  })
}

type PromotionReservationInput = PromotionEligibilityInput & {
  code: unknown
  reservationKey: string
  metadata?: Prisma.InputJsonValue
}

export async function reservePromotionForCheckout(input: PromotionReservationInput) {
  return db.$transaction(
    (tx) => reservePromotionInTransaction(tx, input),
    { maxWait: 10_000, timeout: 30_000 }
  )
}

/** Holds one use of the code inside the caller's transaction, so a booking can reserve and use it atomically. */
export async function reservePromotionInTransaction(
  tx: Prisma.TransactionClient,
  input: PromotionReservationInput
) {
  const normalizedCode = validatePromotionCode(input.code)
  if (!/^[A-Za-z0-9:_-]{8,180}$/.test(input.reservationKey)) {
    throw new PromotionError("INVALID_RESERVATION", "The discount checkout attempt is invalid.")
  }
  const allowFree = allowsFreeClass(input)

  const existing = await tx.promotionRedemption.findUnique({
    where: { reservationKey: input.reservationKey },
    include: { promotion: true },
  })
  if (existing) {
    if (
      existing.status !== "RESERVED" ||
      existing.reservationExpiresAt <= new Date() ||
      existing.studioId !== input.studioId ||
      existing.clientId !== input.clientId ||
      existing.codeSnapshot !== normalizedCode ||
      existing.bookingType !== input.bookingType ||
      existing.subtotalMinor !== input.subtotalMinor ||
      normalizeCurrencyCode(existing.currency) !== normalizeCurrencyCode(input.currency)
    ) {
      throw new PromotionError("RESERVATION_CONFLICT", "This checkout changed after the discount was applied. Apply the code again.", 409)
    }
    return {
      redemptionId: existing.id,
      ...promotionResult(existing.promotion as PromotionRecord, input.subtotalMinor, allowFree),
    }
  }

  const promotion = await tx.promotion.findUnique({
    where: { studioId_normalizedCode: { studioId: input.studioId, normalizedCode } },
  }) as PromotionRecord | null
  if (!promotion) throw new PromotionError("NOT_FOUND", "Discount code not found.", 404)

  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Promotion" WHERE id = ${promotion.id} FOR UPDATE`)
  const lockedPromotion = await tx.promotion.findUnique({ where: { id: promotion.id } }) as PromotionRecord | null
  if (!lockedPromotion) throw new PromotionError("NOT_FOUND", "Discount code not found.", 404)

  const now = new Date()
  await tx.promotionRedemption.updateMany({
    where: {
      promotionId: lockedPromotion.id,
      status: "RESERVED",
      reservationExpiresAt: { lte: now },
    },
    data: { status: "EXPIRED", releasedAt: now },
  })
  assertPromotionEligibility(lockedPromotion, input, now)
  await assertUsageEligibility(tx, lockedPromotion, input, now)
  const calculated = promotionResult(lockedPromotion, input.subtotalMinor, allowFree)
  const reservationExpiresAt = new Date(now.getTime() + PROMOTION_RESERVATION_MINUTES * 60_000)
  const redemption = await tx.promotionRedemption.create({
    data: {
      promotionId: lockedPromotion.id,
      studioId: input.studioId,
      clientId: input.clientId,
      reservationKey: input.reservationKey,
      codeSnapshot: lockedPromotion.code,
      nameSnapshot: lockedPromotion.name,
      bookingType: input.bookingType,
      subtotalMinor: input.subtotalMinor,
      discountAmountMinor: calculated.discountAmountMinor,
      currency: normalizeCurrencyCode(input.currency),
      reservationExpiresAt,
      metadata: input.metadata,
    },
  })
  return { redemptionId: redemption.id, ...calculated }
}

export async function releasePromotionReservation(redemptionId: string | null | undefined) {
  if (!redemptionId) return
  await db.promotionRedemption.updateMany({
    where: { id: redemptionId, status: "RESERVED", paymentId: null },
    data: { status: "RELEASED", releasedAt: new Date() },
  })
}

export async function redeemPromotionForPayment(
  tx: Prisma.TransactionClient,
  paymentId: string
) {
  await tx.promotionRedemption.updateMany({
    where: { paymentId, status: "RESERVED" },
    data: { status: "REDEEMED", redeemedAt: new Date() },
  })
}

// ---------------------------------------------------------------------------
// Free-class vouchers: a code worth at least the class price books the class with no payment.

type FreeClassPromotionInput = Omit<PromotionReservationInput, "bookingType" | "allowFreeClass">

/** Reserves the code inside the booking transaction and insists it covers the whole price. */
export async function reserveFreeClassPromotionInTransaction(
  tx: Prisma.TransactionClient,
  input: FreeClassPromotionInput
) {
  const reservation = await reservePromotionInTransaction(tx, {
    ...input,
    bookingType: "SINGLE",
    allowFreeClass: true,
  })
  if (reservation.finalAmountMinor !== 0) {
    throw new PromotionError(
      "PAYMENT_STILL_DUE",
      "This code doesn't cover the whole price, so the rest needs a card payment. Refresh the page and try again."
    )
  }
  return reservation
}

function jsonObject(value: Prisma.JsonValue | null | undefined): Record<string, Prisma.JsonValue> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Prisma.JsonValue>)
    : {}
}

export function freeClassPromotionBookingIds(metadata: Prisma.JsonValue | null | undefined) {
  const record = jsonObject(metadata)
  if (record.freeClass !== true || !Array.isArray(record.bookingIds)) return []
  return record.bookingIds.filter((entry): entry is string => typeof entry === "string")
}

/** Marks the reserved code as used by these bookings, in the same transaction that created them. */
export async function redeemFreeClassPromotion(
  tx: Prisma.TransactionClient,
  input: { redemptionId: string; bookingIds: string[] }
) {
  const current = await tx.promotionRedemption.findUnique({
    where: { id: input.redemptionId },
    select: { metadata: true },
  })
  const updated = await tx.promotionRedemption.updateMany({
    where: { id: input.redemptionId, status: "RESERVED", paymentId: null },
    data: {
      status: "REDEEMED",
      redeemedAt: new Date(),
      metadata: {
        ...jsonObject(current?.metadata),
        freeClass: true,
        bookingIds: input.bookingIds,
      },
    },
  })
  if (updated.count !== 1) {
    throw new PromotionError("RESERVATION_CONFLICT", "This discount code changed while booking. Apply the code again.", 409)
  }
}

export type FreeClassCancellationKind = "CLIENT" | "STAFF" | "CLASS_CANCELLED"

/**
 * Gives a free-class code use back when its booking is cancelled. A customer's own cancellation
 * only counts when it is in time and the code allows it; the studio removing them or cancelling the
 * class always gives it back. A code that covered several places comes back once none is left.
 */
export async function releaseFreeClassPromotionForCancelledBooking(
  tx: Prisma.TransactionClient,
  input: { studioId: string; bookingId: string; kind: FreeClassCancellationKind; cancelledInTime: boolean }
) {
  const redemptions = await tx.promotionRedemption.findMany({
    where: {
      studioId: input.studioId,
      status: "REDEEMED",
      paymentId: null,
      metadata: { path: ["bookingIds"], array_contains: [input.bookingId] },
    },
    select: {
      id: true,
      metadata: true,
      codeSnapshot: true,
      promotion: { select: { releaseOnFreeCancel: true } },
    },
  })
  const releasedCodes: string[] = []
  for (const redemption of redemptions) {
    const bookingIds = freeClassPromotionBookingIds(redemption.metadata)
    if (!bookingIds.includes(input.bookingId)) continue
    if (input.kind === "CLIENT" && (!input.cancelledInTime || !redemption.promotion.releaseOnFreeCancel)) continue
    const otherPlaces = bookingIds.filter((id) => id !== input.bookingId)
    const stillBooked = otherPlaces.length > 0
      ? await tx.booking.count({ where: { id: { in: otherPlaces }, status: { not: "CANCELLED" } } })
      : 0
    if (stillBooked > 0) continue
    const released = await tx.promotionRedemption.updateMany({
      where: { id: redemption.id, status: "REDEEMED" },
      data: { status: "RELEASED", releasedAt: new Date() },
    })
    if (released.count === 1) releasedCodes.push(redemption.codeSnapshot)
  }
  return { releasedCodes }
}

export function promotionErrorResponse(error: unknown) {
  if (error instanceof PromotionError) {
    return { error: error.message, code: error.code, status: error.status }
  }
  return null
}
