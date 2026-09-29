import { db } from "../db"
import { freeClassPromotionBookingIds } from "../promotions"
import { extractSpecialOfferLinkTokens, isMissingSpecialOfferTable } from "../special-offers"
import { countCampaignOfferBookings, type CampaignOfferRedemption } from "./campaign-offer-bookings"

const LIVE_BOOKING_STATUSES = ["CONFIRMED", "COMPLETED", "NO_SHOW"] as const

type RawRedemption = Omit<CampaignOfferRedemption, "bookingIds"> & {
  paymentId: string | null
  freeBookingIds: string[]
}

/** Loads what countCampaignOfferBookings needs: the offers and codes each campaign carried, and their uses. */
export async function loadCampaignOfferBookings(input: {
  studioId: string
  reportEndDate: Date
  campaigns: Array<{ id: string; body: string | null; htmlBody: string | null; promotionId: string | null }>
  firstSentAtByCampaignId: Map<string, Map<string, Date>>
}) {
  const { studioId, reportEndDate } = input
  const tokensByCampaignId = new Map(
    input.campaigns.map((campaign) => [campaign.id, extractSpecialOfferLinkTokens(campaign.body, campaign.htmlBody)])
  )
  const tokens = Array.from(new Set(Array.from(tokensByCampaignId.values()).flat()))
  const promotionIds = Array.from(
    new Set(input.campaigns.map((campaign) => campaign.promotionId).filter((id): id is string => Boolean(id)))
  )
  if (tokens.length === 0 && promotionIds.length === 0) return new Map<string, number>()

  let offers: Array<{ id: string; linkToken: string }> = []
  let offerRedemptions: Array<{ offerId: string; clientId: string; createdAt: Date; paymentId: string | null }> = []
  if (tokens.length > 0) {
    try {
      offers = await db.specialOffer.findMany({
        where: { studioId, linkToken: { in: tokens } },
        select: { id: true, linkToken: true },
      })
      offerRedemptions = offers.length
        ? await db.specialOfferRedemption.findMany({
            where: {
              studioId,
              offerId: { in: offers.map((offer) => offer.id) },
              status: "REDEEMED",
              createdAt: { lt: reportEndDate },
            },
            select: { offerId: true, clientId: true, createdAt: true, paymentId: true },
          })
        : []
    } catch (error) {
      if (!isMissingSpecialOfferTable(error)) throw error
    }
  }
  const codeRedemptions = promotionIds.length
    ? await db.promotionRedemption.findMany({
        where: { studioId, promotionId: { in: promotionIds }, status: "REDEEMED", createdAt: { lt: reportEndDate } },
        select: { promotionId: true, clientId: true, createdAt: true, paymentId: true, metadata: true },
      })
    : []

  const recipientIds = new Set(
    Array.from(input.firstSentAtByCampaignId.values()).flatMap((sentAtByClientId) => Array.from(sentAtByClientId.keys()))
  )
  const rawRedemptions: RawRedemption[] = [
    ...offerRedemptions.map((redemption) => ({
      offerId: redemption.offerId,
      promotionId: null,
      clientId: redemption.clientId,
      createdAt: redemption.createdAt,
      paymentId: redemption.paymentId,
      freeBookingIds: [],
    })),
    ...codeRedemptions.map((redemption) => ({
      offerId: null,
      promotionId: redemption.promotionId,
      clientId: redemption.clientId,
      createdAt: redemption.createdAt,
      paymentId: redemption.paymentId,
      freeBookingIds: freeClassPromotionBookingIds(redemption.metadata),
    })),
  ].filter((redemption) => recipientIds.has(redemption.clientId))

  const paymentIds = Array.from(
    new Set(rawRedemptions.map((redemption) => redemption.paymentId).filter((id): id is string => Boolean(id)))
  )
  const paymentIdSet = new Set(paymentIds)
  const freeBookingIds = rawRedemptions.flatMap((redemption) => redemption.freeBookingIds)

  // Classes booked later with the credits a purchase gave.
  const creditBookings = paymentIds.length
    ? await db.clientCreditLedger.findMany({
        where: {
          studioId,
          delta: { lt: 0 },
          bookingId: { not: null },
          OR: [{ paymentId: { in: paymentIds } }, { clientCreditGrant: { paymentId: { in: paymentIds } } }],
        },
        select: { bookingId: true, paymentId: true, clientCreditGrant: { select: { paymentId: true } } },
      })
    : []
  const creditBookingIds = creditBookings.map((row) => row.bookingId).filter((id): id is string => Boolean(id))

  const liveBookings =
    paymentIds.length || creditBookingIds.length || freeBookingIds.length
      ? await db.booking.findMany({
          where: {
            studioId,
            status: { in: [...LIVE_BOOKING_STATUSES] },
            createdAt: { lt: reportEndDate },
            OR: [{ paymentId: { in: paymentIds } }, { id: { in: [...creditBookingIds, ...freeBookingIds] } }],
          },
          select: { id: true, paymentId: true },
        })
      : []
  const liveBookingIds = new Set(liveBookings.map((booking) => booking.id))

  const bookingIdsByPaymentId = new Map<string, Set<string>>()
  const addBooking = (paymentId: string | null | undefined, bookingId: string | null) => {
    if (!paymentId || !paymentIdSet.has(paymentId) || !bookingId || !liveBookingIds.has(bookingId)) return
    const bookingIds = bookingIdsByPaymentId.get(paymentId) || new Set<string>()
    bookingIds.add(bookingId)
    bookingIdsByPaymentId.set(paymentId, bookingIds)
  }
  for (const booking of liveBookings) addBooking(booking.paymentId, booking.id)
  for (const row of creditBookings) {
    addBooking(row.clientCreditGrant?.paymentId, row.bookingId)
    addBooking(row.paymentId, row.bookingId)
  }

  const offerIdByToken = new Map(offers.map((offer) => [offer.linkToken, offer.id]))
  return countCampaignOfferBookings({
    links: input.campaigns.map((campaign) => ({
      campaignId: campaign.id,
      offerIds: (tokensByCampaignId.get(campaign.id) || [])
        .map((token) => offerIdByToken.get(token))
        .filter((id): id is string => Boolean(id)),
      promotionId: campaign.promotionId,
    })),
    firstSentAtByCampaignId: input.firstSentAtByCampaignId,
    redemptions: rawRedemptions.map(({ paymentId, freeBookingIds: ownBookingIds, ...redemption }) => ({
      ...redemption,
      bookingIds: [
        ...Array.from((paymentId && bookingIdsByPaymentId.get(paymentId)) || []),
        ...ownBookingIds.filter((id) => liveBookingIds.has(id)),
      ],
    })),
  })
}
