// A campaign's "Bookings" figure: classes booked with the offer or discount code the email carried, by
// people it was sent to, bought after the email reached them. Bookings made any other way, or before
// the email, are not the email's doing and are not counted.

export type CampaignOfferLinks = {
  campaignId: string
  offerIds: string[]
  promotionId: string | null
}

export type CampaignOfferRedemption = {
  offerId: string | null
  promotionId: string | null
  clientId: string
  createdAt: Date
  // Live bookings made with this purchase: the class booked in the checkout, classes booked later
  // with its credits, and the class a free-class code was used on.
  bookingIds: string[]
}

/** Bookings per campaign. Campaigns with no offer or code are left out, so the report shows "—". */
export function countCampaignOfferBookings({
  links,
  firstSentAtByCampaignId,
  redemptions,
}: {
  links: CampaignOfferLinks[]
  firstSentAtByCampaignId: Map<string, Map<string, Date>>
  redemptions: CampaignOfferRedemption[]
}) {
  const counts = new Map<string, number>()
  for (const link of links) {
    const offerIds = new Set(link.offerIds)
    if (offerIds.size === 0 && !link.promotionId) continue
    const sentAtByClientId = firstSentAtByCampaignId.get(link.campaignId)
    const bookingIds = new Set<string>()
    for (const redemption of redemptions) {
      const carriedByEmail =
        (redemption.offerId !== null && offerIds.has(redemption.offerId)) ||
        (redemption.promotionId !== null && redemption.promotionId === link.promotionId)
      if (!carriedByEmail) continue
      const sentAt = sentAtByClientId?.get(redemption.clientId)
      if (!sentAt || redemption.createdAt.getTime() < sentAt.getTime()) continue
      for (const bookingId of redemption.bookingIds) bookingIds.add(bookingId)
    }
    counts.set(link.campaignId, bookingIds.size)
  }
  return counts
}
