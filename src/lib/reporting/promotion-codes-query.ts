import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { freeClassPromotionBookingIds } from "@/lib/promotions"
import { isMissingSpecialOfferTable } from "@/lib/special-offers"
import { buildPromotionCodeReport, type PromotionReportUse } from "./promotion-codes"

type PaymentForReport = {
  amount: number
  currency: string
  status: string
  refundedAmount: number | null
  locationId: string | null
  bookingSettlementPlan: Prisma.JsonValue
  bookings: Array<{ status: string; classSession: { locationId: string } }>
} | null

const PAYMENT_SELECT = {
  amount: true,
  currency: true,
  status: true,
  refundedAmount: true,
  locationId: true,
  bookingSettlementPlan: true,
  bookings: { select: { status: true, classSession: { select: { locationId: true } } } },
} satisfies Prisma.PaymentSelect

function planLocationId(plan: Prisma.JsonValue) {
  return plan && typeof plan === "object" && !Array.isArray(plan) && typeof (plan as Record<string, unknown>).locationId === "string"
    ? ((plan as Record<string, unknown>).locationId as string)
    : null
}

function paymentFacts(payment: PaymentForReport, currency: string) {
  if (!payment) return { paidMinor: 0, refundedMinor: 0, fullyRefunded: false, bookings: 0, locationId: null as string | null }
  return {
    paidMinor: Math.round(payment.amount),
    refundedMinor: payment.refundedAmount ? toMinorCurrencyAmount(payment.refundedAmount, payment.currency || currency) : 0,
    fullyRefunded: payment.status === "REFUNDED",
    bookings: payment.bookings.filter((booking) => booking.status !== "CANCELLED").length,
    locationId: payment.bookings[0]?.classSession.locationId || payment.locationId || planLocationId(payment.bookingSettlementPlan),
  }
}

/** Every code and special offer use redeemed in the range, shaped into the report. */
export async function loadPromotionCodeReport(input: {
  studioId: string
  startDate: Date
  endDate: Date
  locationId?: string | null
}) {
  const redeemedAt = { gte: input.startDate, lt: input.endDate }
  const codeRedemptions = await db.promotionRedemption.findMany({
    where: { studioId: input.studioId, status: "REDEEMED", redeemedAt },
    select: {
      id: true,
      promotionId: true,
      codeSnapshot: true,
      nameSnapshot: true,
      currency: true,
      discountAmountMinor: true,
      metadata: true,
      payment: { select: PAYMENT_SELECT },
    },
  })
  const freeBookingIds = Array.from(new Set(codeRedemptions.flatMap((redemption) => freeClassPromotionBookingIds(redemption.metadata))))
  const freeBookings = freeBookingIds.length
    ? await db.booking.findMany({
        where: { id: { in: freeBookingIds }, studioId: input.studioId },
        select: { id: true, status: true, classSession: { select: { locationId: true } } },
      })
    : []
  const freeBookingById = new Map(freeBookings.map((booking) => [booking.id, booking]))

  const codeUses = codeRedemptions.map((redemption) => {
    const facts = paymentFacts(redemption.payment as PaymentForReport, redemption.currency)
    const ownBookings = freeClassPromotionBookingIds(redemption.metadata)
      .map((id) => freeBookingById.get(id))
      .filter((booking): booking is NonNullable<typeof booking> => Boolean(booking))
    const use: PromotionReportUse & { promotionId: string } = {
      id: redemption.id,
      promotionId: redemption.promotionId,
      code: redemption.codeSnapshot,
      name: redemption.nameSnapshot,
      currency: redemption.currency,
      discountMinor: redemption.discountAmountMinor,
      paidMinor: facts.paidMinor,
      refundedMinor: facts.refundedMinor,
      fullyRefunded: facts.fullyRefunded,
      bookings: facts.bookings + ownBookings.filter((booking) => booking.status !== "CANCELLED").length,
      locationId: facts.locationId || ownBookings[0]?.classSession.locationId || null,
    }
    return use
  })

  let offerUses: Array<PromotionReportUse & { offerId: string }> = []
  try {
    const offerRedemptions = await db.specialOfferRedemption.findMany({
      where: { studioId: input.studioId, status: "REDEEMED", redeemedAt },
      select: {
        id: true,
        offerId: true,
        nameSnapshot: true,
        currency: true,
        amountMinor: true,
        locationId: true,
        payment: { select: PAYMENT_SELECT },
      },
    })
    offerUses = offerRedemptions.map((redemption) => {
      const facts = paymentFacts(redemption.payment as PaymentForReport, redemption.currency)
      return {
        id: redemption.id,
        offerId: redemption.offerId,
        code: redemption.nameSnapshot,
        name: redemption.nameSnapshot,
        currency: redemption.currency,
        discountMinor: 0,
        paidMinor: redemption.payment ? facts.paidMinor : redemption.amountMinor,
        refundedMinor: facts.refundedMinor,
        fullyRefunded: facts.fullyRefunded,
        bookings: facts.bookings,
        locationId: redemption.locationId || facts.locationId,
      }
    })
  } catch (error) {
    if (!isMissingSpecialOfferTable(error)) throw error
  }

  return buildPromotionCodeReport({ codeUses, offerUses, locationId: input.locationId })
}
