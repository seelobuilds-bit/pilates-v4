// "X of Y booked from this email".
//
// A recipient counts as booked when they booked from the campaign by the shared rule in
// email-attribution.ts: they used its offer or code, or clicked a link in it and booked within
// EMAIL_ATTRIBUTION_DAYS of the click. A booking that merely happened after the send does not count.

import { EMAIL_ATTRIBUTION_DAYS, type EmailCopy } from "./email-attribution"

export const CAMPAIGN_CONVERSION_WINDOW_DAYS = EMAIL_ATTRIBUTION_DAYS

// Campaign statuses whose rows show delivery stats in the campaign list.
const CAMPAIGN_CONVERSION_LIST_STATUSES = new Set(["SENT", "SENDING"])

export type CampaignConversionDelivery = {
  campaignId: string
  clientId: string
  sentAt: Date | null
}

export type CampaignConversionSummary = {
  recipients: number
  booked: number
  windowDays: number
}

export function shouldListCampaignConversion(campaign: { status: string; sentCount: number }) {
  return CAMPAIGN_CONVERSION_LIST_STATUSES.has(campaign.status) && campaign.sentCount > 0
}

/**
 * Pure: per campaign, how many distinct sent-to recipients booked from it. Deliveries that were never
 * sent are ignored, and campaigns with no sent deliveries are absent from the result.
 */
export function summarizeCampaignConversions(
  deliveries: CampaignConversionDelivery[],
  bookedClientIdsByCampaign: ReadonlyMap<string, ReadonlySet<string>>
): Map<string, CampaignConversionSummary> {
  const recipientsByCampaign = new Map<string, Set<string>>()
  for (const delivery of deliveries) {
    if (!delivery.sentAt || !Number.isFinite(delivery.sentAt.getTime())) continue
    const recipients = recipientsByCampaign.get(delivery.campaignId) || new Set<string>()
    recipients.add(delivery.clientId)
    recipientsByCampaign.set(delivery.campaignId, recipients)
  }

  const summary = new Map<string, CampaignConversionSummary>()
  for (const [campaignId, recipients] of recipientsByCampaign) {
    const booked = bookedClientIdsByCampaign.get(campaignId)
    summary.set(campaignId, {
      recipients: recipients.size,
      booked: booked ? Array.from(booked).filter((clientId) => recipients.has(clientId)).length : 0,
      windowDays: CAMPAIGN_CONVERSION_WINDOW_DAYS,
    })
  }
  return summary
}

/** Loads conversions for many campaigns at once: one deliveries query, then the shared rule's loader. */
export async function loadCampaignConversions(
  studioId: string,
  campaignIds: string[]
): Promise<Map<string, CampaignConversionSummary>> {
  const uniqueCampaignIds = [...new Set(campaignIds.filter(Boolean))]
  if (uniqueCampaignIds.length === 0) return new Map()

  // Imported lazily so the pure summary above stays loadable without a database client
  // (the ts-node logic tests import this module directly).
  const [{ db }, { loadBookingsFromEmails }] = await Promise.all([import("@/lib/db"), import("./email-attribution")])

  const deliveries = await db.campaignDelivery.findMany({
    where: {
      studioId,
      campaignId: { in: uniqueCampaignIds },
      sentAt: { not: null },
    },
    select: { campaignId: true, clientId: true, sentAt: true },
  })
  if (deliveries.length === 0) return new Map()

  const copies: EmailCopy[] = deliveries.flatMap((delivery) =>
    delivery.sentAt ? [{ emailKey: `campaign:${delivery.campaignId}`, clientId: delivery.clientId, sentAt: delivery.sentAt }] : []
  )
  const booked = await loadBookingsFromEmails({ studioId, copies, until: new Date() })
  const bookedClientIdsByCampaign = new Map(
    Array.from(booked.entries()).map(([emailKey, entry]) => [emailKey.replace(/^campaign:/, ""), entry.clientIds])
  )
  return summarizeCampaignConversions(deliveries, bookedClientIdsByCampaign)
}
